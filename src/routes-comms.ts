/**
 * Comms routes: the office broadcast and alert/escalation runs,
 * the mail console (test, today, logs, previews, welcome batch),
 * digests, and the notification inbox.
 *
 * Extracted from worker.ts (routes slice R6). Each register
 * function is called from worker.ts at exactly the position its
 * handlers used to occupy, so global route registration order is
 * unchanged. Handlers are verbatim.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import { hashPassword, sendWelcome, standardPassword } from './auth';
import { mailOrigin, runAlertSweep, runDigest, runEventSweep } from './cron';
import {
  can, clearAlerts, clearReadOutbox, departmentsOf, dismissAlert, enrich, getNotificationStatus, getSettings, isDeptSuperAdmin, isRootAdmin, listAlerts, listDispatchRows, listFailedNotifications, listNotifications, listOrderRows, listStageRows, listUsers, logEvent, markAlertsRead, markNotificationsRead, readNotificationIds, resetNotification, saveSettings, setPassword, setWelcomePending, unreadAlertCount,
} from './db';
import type { User } from './db';
import { shortHash } from './events';
import { str } from './helpers';
import { guard, jsonBody } from './http-helpers';
import { WELCOME_WORDS, buildDigest, buildEventMail, buildWelcomeMail } from './mail';
import { claimMail, logMail, replyAddress, secretHint, sendMail, senderFor } from './mail-send';
import { deliverOne, notifyUser } from './notify';
import { digestIsDue, foldDept, sameDept, todayISO } from './plan';
import type { Settings } from './plan';
import { receipt } from './receipt';
import { registerWelcomeRoute } from './routes-identity';
import { deptRoster, derivedData, escalations, headsFrom } from './roster';
import type { Escalation } from './roster';

export function registerBroadcastRoutes(app: Hono<Ctx>) {
/**
 * One message from the office, to everybody (or one department).
 *
 * The admin's own channel, and deliberately a separate route from the briefing:
 * a person writing to the team is not a scheduled job, and the two must not share
 * a claim or a counter. Three properties matter more than the feature:
 *
 *   · **not a repeat machine** - the claim key is a hash of the sender, the
 *     subject, the message and the day, so pressing Send twice, or the browser

 *     retrying, produces one envelope per person, not two;
 *   · **not a way around a mute** - somebody who switched mail off does not get
 *     it, because "off" has to mean off everywhere;
 *   · **not silent when mail is paused** - with the master switch off this refuses
 *     and says so, rather than reporting a send that never left.
 */
app.post('/api/mail/broadcast', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as any));
  const subject = String(str(body?.subject, 120) || '').trim().slice(0, 110) || 'A message from the office';
  const message = String(body?.message ?? '').replace(/\r/g, '').trim().slice(0, 1500);
  if (message.length < 5) {
    return c.json({ error: 'bad_request', message: 'Write the message first - a subject alone is not a message.' }, 400);
  }
  const dept = String(str(body?.dept, 60) || '').trim();
  const settings = await getSettings(c.env.DB);
  if (!settings.notify.email) {
    return c.json({ error: 'mail_off', message: 'Mail is paused. Switch the system on before sending to the team.' }, 400);
  }
  const users = await listUsers(c.env.DB);
  const muted = new Set((settings.notify.mailMute || []).map(String));
  const targets = users.filter((u) => u.active && u.email && !muted.has(String(u.sub)) &&
    (!dept || departmentsOf(u).some((d) => sameDept(d, dept))));
  if (!targets.length) {
    return c.json({ error: 'nobody', message: dept ? `Nobody in ${dept} has an address that takes mail.` : 'Nobody has an address that takes mail.' }, 400);
  }
  const today = todayISO();
  const id = shortHash(`${me.sub}|${dept}|${subject}|${message}|${today}`);
  const out = { sent: 0, failed: 0, skipped: 0, people: targets.length, today };
  for (const u of targets) {
    const payload = buildEventMail(u, settings, {
      kind: 'message',
      label: 'From the office',
      subject,
      title: subject,
      items: [],
      note: message,
      // Who wrote it, so a message carries the same accountability as any other
      // mail that leaves the building.
      foot: `Sent by ${me.name || me.email || 'an admin'} from Settings.`,
      origin: mailOrigin(c.env, c),
    });
    if (!payload) continue;
    const claimKind = `bc:${id}`;
    const claimed = await claimMail(c.env.DB, { sub: u.sub, day: today, kind: claimKind, to: payload.to });
    if (!claimed) { out.skipped += 1; continue; }
    const r = await sendMail(c.env, settings, payload, `bc:${id}:${u.sub}`, undefined, {
      sub: u.sub, kind: 'admin', day: today,
    });
    await logMail(c.env.DB, {
      sub: u.sub, day: today, kind: claimKind, to: payload.to,
      subject: payload.subject, status: r.status, error: r.error,
    });
    if (r.status === 'sent') out.sent += 1; else out.failed += 1;
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'broadcast',
    `Message to ${dept || 'everyone'}: ${subject.slice(0, 60)} - ${out.sent} sent, ${out.failed} failed`);
  return c.json({ ok: true, ...out, ...await receipt(c) });
});

app.post('/api/mail/events/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const result = await runEventSweep(c.env, c.env.DB, { force: true });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'event_sweep',
    `${result.security} security, ${result.sales} new-order, ${result.turn} hand-off mail(s) - ${result.failed} failed`);
  return c.json({ ok: true, ...result, ...await receipt(c) });
});

app.post('/api/alerts/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as any));
  // A plain HTTP request has no ExecutionContext in every runner, so only pass
  // it on when it exists; the sweep awaits its own sends either way.
  let ctx: ExecutionContext | undefined;
  try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
  const result = await runAlertSweep(c.env, c.env.DB, { dryRun: body?.dryRun === true, ctx });
  if (!body?.dryRun) {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'sweep',
      `${result.raised} alert(s) raised, ${result.delivered} message(s) sent`);
  }
  return c.json({ ok: true, ...result });
});

// ---------------------------------------------------------------- escalations + alerts
// Raises alerts to the department super admins (or the management team when a
// department has none) for every stage that crossed the escalation window.
app.post('/api/escalations/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const data = await derivedData(c.env.DB);
  const list = data.escalations as Escalation[];
  const users = data.users as User[];
  const fallback = users.filter((u) => u.active && ['owner', 'admin', 'manager'].includes(u.role));
  const deptAdmins = new Map<string, User[]>();
  for (const u of users) {
    if (!u.active || !isDeptSuperAdmin(u)) continue;
    for (const dept of departmentsOf(u)) {
      const key = foldDept(dept);
      deptAdmins.set(key, [...(deptAdmins.get(key) || []), u]);
    }
  }
  const seen = new Set<string>();
  let alerts = 0;
  for (const e of list) {
    const people = deptAdmins.get(foldDept(e.dept)) || fallback;
    for (const p of people) {
      const key = p.sub + '|' + e.id;
      if (seen.has(key)) continue;
      seen.add(key);
      alerts += await notifyUser(
        c,
        p,
        `${e.level}: ${e.customer}`,
        `${e.stage} is ${e.days} day${e.days === 1 ? '' : 's'} overdue${e.assignee ? ' with ' + e.assignee : ''} on ${e.id}.`,
        e.id,
      );
    }
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'escalation',
    `${list.length} overdue order(s) checked, ${alerts} alert(s) queued`);
  return c.json({ ok: true, orders: list.length, alerts, ...await receipt(c) });
});
}

export function registerMailConsoleRoutes(app: Hono<Ctx>) {
// Send one alert to yourself to prove the channels work.
/**
 * Send today's briefing now, to everybody or to one person, whatever the clock
 * says. This is the button that makes the feature testable: nobody should have
 * to wait until 09:00 tomorrow to find out whether their mail is broken.
 */
/**
 * What the cron does, exposed as a route so it can be tested without waiting an
 * hour. It honours the same rules: nothing if the briefing is off, nothing if
 * this person already had theirs today.
 */
app.post('/api/digest/cron', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const settings = await getSettings(c.env.DB);
  const due = digestIsDue(settings);
  if (!settings.notify.digest) return c.json({ ok: false, skipped: 'briefing is off' });
  const result = await runDigest(c.env, c.env.DB);
  return c.json({ ok: true, due, ...result });
});

app.post('/api/digest/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const result = await runDigest(c.env, c.env.DB, { force: true });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'digest',
    `${result.sent} briefing(s) sent, ${result.failed} failed`);
  return c.json({ ok: true, ...result });
});

/**
 * The exact email one person would receive, rendered and returned as HTML
 * instead of sent. Nothing leaves the building, so the layout can be checked
 * without spending a real message or trusting that the provider is configured.
 */
/**
 * "Send test" from the Settings card.
 *
 * Exactly one mail, to the person who clicked, and nobody else. It deliberately
 * bypasses the daily ceiling - a human is asking for one mail - but it does not
 * bypass the master switch, because a test that ignores the switch would prove
 * the provider works while the workspace is paused, which is the wrong thing to
 * prove. The result is returned inline so the button can report what happened
 * instead of leaving the operator to check an inbox.
 */
app.post('/api/mail/test', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can send a test mail' }, 403);
  }
  const db = c.env.DB;
  const [settings, orders, stages, dispatches, users] = await Promise.all([
    getSettings(db), listOrderRows(db), listStageRows(db), listDispatchRows(db), listUsers(db),
  ]);
  const today = todayISO();
  const roster = await deptRoster(db);
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  const payload = buildDigest(me, enriched, settings, users, today, { origin: mailOrigin(c.env, c) });
  if (!payload) {
    return c.json({ error: 'nothing_to_send', message: 'No briefing has anything in it today, so there is nothing to test with.' }, 200);
  }
  const testFrom = `${senderFor(c.env, settings, 'digest').name} <${senderFor(c.env, settings, 'digest').email}>`;
  const r = await sendMail(c.env, settings, payload, `test:${me.sub}:${today}:${Date.now()}`, testFrom, {
    sub: me.sub, kind: 'digest', day: today, bypassLimit: true,
  });
  return c.json({
    ok: r.status === 'sent',
    status: r.status,
    error: r.error,
    to: payload.to,
    subject: payload.subject,
    from: senderFor(c.env, settings, 'digest'),
    replyTo: replyAddress(c.env, settings),
  });
});

/**
 * Today's mail, one line per person.
 *
 * "His mail did not come" is answered from data rather than from the code: this
 * says, for each account, whether today's mail was sent, is still going, or
 * failed and with which provider error - and says nothing at all for a person
 * who was skipped because there was nothing to read.
 */
app.get('/api/mail/today', async (c) => {
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can read the mail log' }, 403);
  }
  const settings = await getSettings(c.env.DB);
  // The shop's day, the same one the sweep filed its rows under - not the
  // server's. Reading a different calendar here is how the card said "pending"
  // about a mail that had already gone out.
  const day = todayISO();
  const rows = await c.env.DB
    .prepare('SELECT sub, kind, to_addr, status, error, sent_at FROM mail_log WHERE day = ? ORDER BY sent_at DESC')
    .bind(day)
    .all();

  // A blank line in the log is not an answer. Somebody with no row today was
  // either switched off, skipped because there was nothing to read, or simply
  // not reached yet - and those three need three different fixes.
  //
  // This used to answer that by rebuilding every order, stage and dispatch the
  // plant has and running the whole briefing for each person, on a card that is
  // open for hours at a time: about 1,900 rows every five minutes per admin, to
  // learn three words. The sweep now records the skip it actually made (kind
  // `digest_quiet`), so the card reads the log and the roster and nothing else.
  const users = await listUsers(c.env.DB);
  const mute = new Set((settings.notify.mailMute || []).map(String));
  const bySub = new Map((rows.results || []).filter((r: any) => r.kind === 'digest').map((r: any) => [String(r.sub), r]));
  const quietSubs = new Set((rows.results || []).filter((r: any) => r.kind === 'digest_quiet').map((r: any) => String(r.sub)));
  const people = users
    .filter((u) => u.active && u.email)
    .map((u) => {
      const row: any = bySub.get(String(u.sub));
      let status = row ? String(row.status) : '';
      let error = row?.error || null;
      if (!status) {
        // Two different silences, two different fixes: an admin switched them
        // off, or they switched themselves off. Saying which is the difference
        // between a support call and a shrug.
        if (u.mail_off) status = 'self';
        else if (mute.has(String(u.sub))) status = 'muted';
        else if (quietSubs.has(String(u.sub))) status = 'quiet';
        else status = 'pending';
      }
      return { sub: u.sub, name: u.name || u.email, to: u.email, status, error, sent_at: row?.sent_at || null };
    })
    .sort((a, b) => ('sent,failed,sending,pending,quiet,muted'.indexOf(a.status) - 'sent,failed,sending,pending,quiet,muted'.indexOf(b.status))
      || String(a.name).localeCompare(String(b.name)));
  // The quiet marker is bookkeeping, not a mail: it must not show up in a list
  // of things that were sent.
  return c.json({ day, rows: (rows.results || []).filter((r: any) => r.kind !== 'digest_quiet'), people });
});

/**
 * The dispatch log: what actually left, when, to whom, as which sender, and
 * whether it worked. This is the data behind "View Dispatch Logs".
 *
 * Admin-only: it contains every recipient address and every provider error
 * message, which is more than a normal account needs to see.
 */
app.get('/api/mail/logs', async (c) => {
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can read the dispatch log' }, 403);
  }
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 50));
  const rows = await c.env.DB
    .prepare(
      `SELECT at, kind, to_addr, from_addr, reply_to, subject, status, error, detail
         FROM dispatch_logs ORDER BY id DESC LIMIT ?`,
    )
    .bind(limit)
    .all();
  const counts = await c.env.DB
    .prepare(
      `SELECT status, COUNT(*) AS n FROM (SELECT status FROM dispatch_logs ORDER BY id DESC LIMIT 500) GROUP BY status`,
    )
    .all();
  return c.json({
    logs: rows.results || [],
    summary: Object.fromEntries((counts.results || []).map((r: any) => [r.status, r.n])),
    limit,
  });
});

app.get('/api/digest/preview', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const wantSub = c.req.query('sub');
  if (wantSub && wantSub !== me.sub && !caps.users) {
    return c.json({ error: 'forbidden', message: 'You can only preview your own briefing' }, 403);
  }
  const [settings, orders, stages, dispatches, users] = await Promise.all([
    getSettings(c.env.DB),
    listOrderRows(c.env.DB),
    listStageRows(c.env.DB),
    listDispatchRows(c.env.DB),
    listUsers(c.env.DB),
  ]);
  const roster = await deptRoster(c.env.DB);
  const today = todayISO();
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  const who = wantSub ? users.find((u) => u.sub === wantSub) : users.find((u) => u.sub === me.sub) || me;
  if (!who) return c.json({ error: 'not_found' }, 404);
  const payload = buildDigest(who, enriched, settings, users, today, { origin: mailOrigin(c.env, c) });
  if (!payload) return c.json({ error: 'no_email', message: 'That account has no email address' }, 400);
  if (c.req.query('format') === 'text') return c.text(payload.text);
  if (c.req.query('format') === 'json') {
    return c.json({ subject: payload.subject, to: payload.to, ...payload.summary, text: payload.text });
  }
  return new Response(payload.html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
});

// Identity routes (registerWelcomeRoute) live in ./routes-identity (routes slice R3).
registerWelcomeRoute(app);


/**
 * What the welcome mail will look like, with the words as they are typed.
 *
 * A preview, not a send: no code is minted, nothing is logged, and the sample
 * person is clearly a sample. Without this the only way to see a template was to
 * mail somebody and ask them to read it back.
 */
app.get('/api/mail/welcome/preview', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const settings = await getSettings(c.env.DB);
  const me: User = c.get('user');
  const sender = senderFor(c.env, settings, 'admin');
  const payload = buildWelcomeMail({
    to: 'amit.design@example.com',
    name: 'Amit Pawar',
    email: 'amit.design@example.com',
    role: 'Editor',
    dept: 'Design',
    origin: mailOrigin(c.env, c),
    password: standardPassword('Amit Pawar', 'amit.design@example.com'),
    cc: [],
    sentBy: `${sender.name} <${sender.email}>`,
    addedBy: me.name || me.email || '',
    firm: settings.notify.fromName || 'ARS Solartech',
    subject: settings.notify.welcomeSubject,
    message: WELCOME_WORDS,
    day: todayISO(),
  });
  return c.json({
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
    sample: {
      name: 'Amit Pawar',
      email: 'amit.design@example.com',
      password: standardPassword('Amit Pawar', 'amit.design@example.com'),
    },
  });
});

/**
 * A welcome to everybody at once.
 *
 * The reason this exists: a workspace that has been running for months has
 * accounts nobody was ever mailed about, and the shop wants each of those people
 * to have the same mail a new joiner gets - their own role, their own
 * department, and their own way to set a password.
 *
 * One mail per person, one code each, sent in order so the provider is not
 * flooded. Nothing is written when the master switch is off: the answer says so
 * instead of pretending eleven mails went out.
 */
app.post('/api/mail/welcome', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const me: User = c.get('user');
  const db = c.env.DB;
  const settings = await getSettings(c.env.DB);
  if (!c.env.RESEND_API_KEY) {
    return c.json({ error: 'no_key', message: 'RESEND_API_KEY is not set on the Worker - nothing can be mailed.' + secretHint('RESEND_API_KEY') }, 400);
  }
  if (!settings.notify.email) {
    return c.json({ error: 'mail_off', message: 'Email is switched off in Settings -> Email & AI Dispatch. Switch it on, then send.' }, 409);
  }
  const body = await jsonBody(c).catch(() => ({} as any));
  const only = Array.isArray(body?.subs) ? new Set(body.subs.map((v: any) => String(v))) : null;
  // `pending` is the honest batch: only the people who have not been told yet,
  // so pressing it twice does not mail the same person twice.
  const pendingOnly = body?.pending === true;
  const roster = await listUsers(db);
  const everyone = roster
    .filter((u) => u.email && u.active)
    .filter((u) => !only || only.has(u.sub))
    .filter((u) => !pendingOnly || !!u.welcome_pending);
  const origin = mailOrigin(c.env, c);
  const out: { to: string; name: string; status: string; error: string | null }[] = [];
  let sent = 0;
  let failed = 0;
  let skipped = roster.filter((u) => !u.email || !u.active).length;
  for (const u of everyone.slice(0, 100)) {
    // Everybody on the list is mailed, the owner's account included: "send the
    // welcome to everyone" cannot quietly mean "except him". The owner's stored
    // password is not touched - that login must not depend on a mailbox - so its
    // mail carries a set-password code instead of the office word.
    const root = isRootAdmin(u, c.env);
    const password = root ? '' : standardPassword(u.name, u.email);
    if (!root) await setPassword(db, u.sub, await hashPassword(password));
    const r = await sendWelcome(c.env, settings, u, {
      origin,
      addedBy: me.name || me.email || '',
      resend: true,
      password,
      typedPassword: !root,
    });
    if (r.status === 'sent') { sent += 1; await setWelcomePending(db, u.sub, false); }
    else {
      // Refused sends stay owed, so the strip on Users still names them and one
      // press reaches exactly those people.
      failed += 1;
      await setWelcomePending(db, u.sub, true);
    }
    out.push({ to: u.email, name: u.name || '', status: r.status, error: r.error });
  }
  // The batch prunes the same list: whoever it actually reached is no longer
  // waiting in Settings -> Mail either.
  const told = out.filter((p) => p.status === 'sent').map((p) => String(p.to || '').toLowerCase());
  const heldNow = settings.notify.welcomeHold || [];
  if (heldNow.length && told.length) {
    const gone = new Set(roster.filter((u) => told.includes(String(u.email || '').toLowerCase())).map((u) => u.sub));
    const left = heldNow.filter((x) => !gone.has(x));
    if (left.length !== heldNow.length) {
      const now = await getSettings(c.env.DB);
      now.notify = { ...now.notify, welcomeHold: left };
      await saveSettings(c.env.DB, now, me.sub);
    }
  }
  const waiting = pendingOnly ? Math.max(0, everyone.length - sent) : 0;
  await logEvent(db, { sub: me.sub, name: me.name }, 'notify', null, 'welcome-all',
    `Welcome mail to the team: ${sent} sent, ${failed} failed, ${skipped} skipped (no address or switched off)`);
  return c.json({
    ok: failed === 0,
    sent, failed, skipped,
    pending: waiting,
    total: everyone.length,
    // No codes and no passwords in this answer - it lands on an admin's screen,
    // and a credential that leaves one inbox belongs to nobody.
    people: out,
    ...await receipt(c),
  });
});

/**
 * Try the failed sends again. Used after filling in a missing key or fixing a
 * phone number - the alert itself was never lost, only the delivery was.
 */
app.post('/api/notifications/retry', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const settings = await getSettings(c.env.DB);
  const rows = await listFailedNotifications(c.env.DB, me.sub);
  let sent = 0;
  let still = 0;
  for (const n of rows) {
    if (n.channel === 'email' && !settings.notify.email) { still++; continue; }
    if (n.channel === 'whatsapp' && !settings.notify.whatsapp) { still++; continue; }
    if (n.channel === 'webhook' && !settings.notify.webhook) { still++; continue; }
    await resetNotification(c.env.DB, n.id);
    await deliverOne(c.env, settings, n);
    const after = await getNotificationStatus(c.env.DB, n.id);
    if (after === 'sent') sent++; else still++;
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'retry',
    `${sent} message(s) re-sent, ${still} still failing`);
  return c.json({ ok: true, sent, still, ...await receipt(c) });
});

/**
 * Send one failed message again, by a channel a person chose.
 *
 * WhatsApp is the channel that fails on a real phone - a number that never
 * joined, a 24-hour window, a template Meta did not approve. The honest answer
 * to that is not "quietly mail a copy of everything": mail is for what somebody
 * decided to mail. So a failed row can be handed to email here, once, by the
 * person looking at it.
 *
 * The row keeps its history: `channel` becomes the channel that actually
 * carried it, and the failure it replaced stays in `error` on the audit row.
 */
app.post('/api/notifications/:id/resend', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as Record<string, any>));
  const channel = String((body && body.channel) || 'email');
  if (channel !== 'email') return c.json({ error: 'bad_channel', message: 'Only email can be chosen by hand today' }, 400);
  const settings = await getSettings(c.env.DB);
  if (!settings.notify.email) {
    return c.json({ error: 'email_off', message: 'Email is switched off in Settings -> Mail, so there is nowhere to send it.' }, 400);
  }
  if (!c.env.RESEND_API_KEY) {
    return c.json({ error: 'no_key', message: 'RESEND_API_KEY is not set on the Worker' + secretHint('RESEND_API_KEY') }, 400);
  }
  const id = c.req.param('id');
  const row = await c.env.DB
    .prepare('SELECT id, at, channel, target, title, body, status, error, sub, order_id, wa_id FROM notifications WHERE id = ?')
    .bind(id)
    .first<any>();
  if (!row) return c.json({ error: 'not_found', message: 'That message is not in the outbox' }, 404);
  // Where it goes: the account it was queued for, or the address in the row.
  let to = '';
  if (row.sub) {
    const u = (await listUsers(c.env.DB)).find((x) => String(x.sub) === String(row.sub));
    to = String((u && u.email) || '').trim();
  }
  if (!to && /^[^@\s]+@[^@\s]+$/.test(String(row.target || ''))) to = String(row.target).trim();
  if (!to) {
    return c.json({
      error: 'no_address',
      message: 'There is no email address for that message - the person has none on their account, and the row carries only a phone number.',
    }, 400);
  }
  // The email is the same words, with a line that says where it came from.
  const send = {
    ...row,
    channel: 'email',
    target: to,
    body: `${row.body || ''}\n\n(mailed instead of WhatsApp: ${row.error || 'the message did not go through'})`,
  };
  await c.env.DB.prepare("UPDATE notifications SET status = 'queued', channel = 'email', target = ? WHERE id = ?").bind(to, id).run();
  await deliverOne(c.env, settings, send);
  const after = await getNotificationStatus(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', row.order_id || null, 'resend',
    `${me.name || 'user'} sent message ${id} by email instead of ${row.channel}`);
  if (after !== 'sent') {
    return c.json({ error: 'send_failed', message: 'The mail provider refused it too - see the outbox row for the reason.' }, 502);
  }
  return c.json({ ok: true, channel: 'email', to, ...await receipt(c) });
});

app.post('/api/notifications/test', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const settings = await getSettings(c.env.DB);
  const recipient = settings.notify.testRecipient || me.email;
  const testMe = recipient && recipient !== me.email ? { ...me, email: recipient } : me;
  const channels = await notifyUser(c, testMe, 'ARS test alert', 'If you received this, your notification channel is wired correctly.', null);
  return c.json({ ok: true, channels, ...await receipt(c) });
});
}

export function registerNotificationRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- notifications
/**
 * Everything in one person's bell. Deliberately per-account: the alerts table is
 * keyed by sub, the outbox is filtered by sub, and the read flags are per person,
 * so clearing your bell never touches anybody else's.
 */
app.get('/api/notifications', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const [alerts, outbox, readIds] = await Promise.all([
    listAlerts(c.env.DB, me.sub),
    listNotifications(c.env.DB, 40, caps.users ? undefined : me.sub),
    readNotificationIds(c.env.DB, me.sub),
  ]);
  return c.json({
    alerts: alerts.map((a) => ({ ...a, unread: !a.read_at })),
    // An admin can see the whole outbox, but a message addressed to someone else
    // is not "unread for me" - otherwise the bell would never go quiet.
    outbox: outbox.map((n) => ({ ...n, unread: n.sub === me.sub && !readIds.has(n.id), mine: n.sub === me.sub })),
    unread: alerts.filter((a) => !a.read_at).length + outbox.filter((n) => n.sub === me.sub && !readIds.has(n.id)).length,
  });
});

app.post('/api/notifications/read', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
  await markNotificationsRead(c.env.DB, me.sub, ids);
  await markAlertsRead(c.env.DB, me.sub, body.alertId ? String(body.alertId) : undefined);
  return c.json({ ok: true, unread: await unreadAlertCount(c.env.DB, me.sub) });
});

app.post('/api/notifications/clear', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  // Two different things people mean by "clear": tidy up what I have read
  // (safe default), or empty the whole bell (explicit).
  const everything = body.all === true;
  const removed = await clearAlerts(c.env.DB, me.sub, !everything);
  const reads = await clearReadOutbox(c.env.DB, me.sub, everything);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', me.sub, everything ? 'clear_all' : 'clear_read',
    `${me.name || me.email} cleared ${removed} alert(s) and ${reads} read receipt(s)`);
  return c.json({ ok: true, removed });
});

app.delete('/api/notifications/:id', async (c) => {
  const me: User = c.get('user');
  const removed = await dismissAlert(c.env.DB, me.sub, c.req.param('id'));
  // A receipt, like every other write: without it the browser has no revision to
  // fetch a delta against, so the only way to see the alert gone was to pull the
  // entire workspace again - all the orders, all the dispatches - to drop a row.
  return c.json({ ok: true, removed, ...await receipt(c) });
});
}

