/**
 * Scheduled work: the daily digest, the alert sweep, the event-mail
 * sweep and the admin report, plus the small helpers only they use
 * (the AI answer cache, recent-notice lines, sweep cursors, the sales
 * recipients). `siteOrigin`/`mailOrigin` sit here because a cron has
 * no request to read its links from.
 *
 * Extracted verbatim from worker.ts (split slice 4). The tick itself
 * - the `scheduled` handler - stays in the entry file and calls in.
 */
import type { Env } from './env';
import { 
  can, capabilities, dashboard, departmentsOf, enrich, getSettings, isDeptSuperAdmin, listCustomers, listDeptPeople, listDispatchRows, listDispatchesForOrders, listOrderRows, listStageRows, listStagesForOrders, listUsers, raiseAlert, scrubOrderDates,
 } from './db';
import type {Action, User } from './db';
import { 
  SALES_MAX_PER_DAY, SALES_MAX_RECIPIENTS, TURN_MAX_PER_DAY, bucketKey, salesMailKey, securityFactOf, securityMailKey, securityRecipients, securityRoundupKey, shortHash, systemRecipients, turnIsWorthMailing, turnMailKey,
 } from './events';
import type {SecurityFact } from './events';
import { date } from './helpers';
import { forceHttpsUrl, isHttpsRequest } from './https';
import { buildAdminReport, buildDigest, buildEventMail, buildUrgentMail, digestIndex } from './mail';
import type {AdminFacts } from './mail';
import { 
  briefedToday, claimMail, logMail, mailCountToday, mailEverSent, sendMail, urgentAlreadySent,
 } from './mail-send';
import type {MailKind } from './mail-send';
import { mailSilent, notifyUser } from './notify';
import { deptRoster, headsFrom, rosterFrom } from './roster';
import { 
  CHASE_MODES, DEFAULT_SETTINGS, STAGE_META, chaseEveryHours, digestOffReason, foldDept, noticeFor, noticeSignature, sameDept, todayISO, zonedNow,
 } from './plan';
import type {ChaseMode, Settings } from './plan';
import type {RevisionRow } from './schema';
import { aiFocus, aiReady, checkLine } from './wording';
import type {AiEnv } from './wording';

// APP_ORIGIN is set on managed hosting; a plain Cloudflare deploy derives it
// from the request so cookies and the origin guard still work out of the box.
export const siteOrigin = (c: any): string => {
  const fixed = String(c.env.APP_ORIGIN || '').replace(/\/+$/, '');
  if (fixed) return fixed;
  const url = new URL(c.req.url);
  // Behind a proxy that terminated TLS the URL arrives as http, but the browser
  // is on https: the cookie must be Secure and the origin guard must compare
  // against the address the person actually sees.
  if (isHttpsRequest(c.req.raw)) url.protocol = 'https:';
  return url.origin;
};

/**
 * The address a mail's links point at.
 *
 * A cron has no request, so it has no origin to read - and a link built from
 * nothing is a dead button in somebody's inbox. `MAIL_ORIGIN` is set in
 * wrangler.jsonc for that reason, and the request origin is the fallback for a
 * workspace that has not set one yet.
 */
export const mailOrigin = (env: Env, c?: any): string =>
  // A link in an inbox, or in a PDF a customer opens, is never http - whatever
  // the fallback was. Only the dev server's loopback origin is exempt, which
  // `forceHttpsUrl` knows about.
  forceHttpsUrl(String(env.MAIL_ORIGIN || env.APP_ORIGIN || (c ? siteOrigin(c) : '')));

/**
 * The morning briefing for everyone who has an address.
 *
 * Each person gets exactly one: their own work with a countdown on every step,
 * their department's whole board (leadership gets every department), and one
 * line per live order. Runs from the hourly cron and only fires once the local
 * clock in the workspace timezone has reached the configured hour, so the same
 * deploy works in any timezone.
 */
/** The lines the briefing has carried lately, so one does not come back weekly. */
async function recentNoticeLines(db: D1Database, today: string, days = 30): Promise<string[]> {
  const from = new Date(Date.parse(today + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  const { results } = await db
    .prepare('SELECT DISTINCT text FROM notice_used WHERE day >= ? AND day < ? ORDER BY day DESC LIMIT 200')
    .bind(from, today)
    .all<{ text: string }>();
  return (results || []).map((r) => String(r.text || '')).filter(Boolean);
}

async function recordNotice(db: D1Database, day: string, text: string): Promise<void> {
  if (!text) return;
  await db
    .prepare('INSERT INTO notice_used (day, sig, text) VALUES (?, ?, ?) ON CONFLICT(day, sig) DO NOTHING')
    .bind(day, noticeSignature(text).slice(0, 200), text.slice(0, 400))
    .run();
}

/**
 * Run the assistant once per fact, ever.
 *
 * A briefing line is written per person per day, and the cron retries. Without
 * a cache a provider that is having a bad morning turns one morning's mail into
 * a hundred calls; with it, the second tick pays nothing and the mail goes out
 * with the wording the first tick already had checked.
 */
async function aiCacheGet(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT text FROM ai_cache WHERE key = ?').bind(key).first<{ text: string }>();
  return row?.text ? String(row.text) : null;
}

async function aiCachePut(db: D1Database, key: string, text: string, model?: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ai_cache (key, text, model, at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET text = excluded.text, model = excluded.model, at = excluded.at`,
    )
    .bind(key, text.slice(0, 600), model || null, new Date().toISOString())
    .run();
}

/** Give back a briefing claim that was taken but produced no mail. */
async function releaseDigestClaim(db: D1Database, sub: string, day: string): Promise<void> {
  await db
    .prepare("DELETE FROM mail_log WHERE sub = ? AND day = ? AND kind = 'digest' AND status = 'sending'")
    .bind(sub, day)
    .run();
}

export async function runDigest(env: Env, db: D1Database, opts: { force?: boolean } = {}) {
  const [settings, orders, stages, dispatches, users] = await Promise.all([
    getSettings(db),
    listOrderRows(db),
    listStageRows(db),
    listDispatchRows(db),
    listUsers(db),
  ]);
  if (!settings.notify.email && !opts.force) {
    return { skipped: 'email channel is off', sent: 0, failed: 0, people: 0, day: '' };
  }
  const roster = await deptRoster(db);
  const zone = settings.notify.tz || 'Asia/Kolkata';
  // The hour is the configured zone's - that is what "09:00" means - but the
  // day is the shop's, the same day every other screen and every claim in the
  // app is filed under. Taking both from `zonedNow` gave a workspace on a
  // different zone two calendars, and the alert sweep then refused to mail
  // because "today's briefing" had been claimed under tomorrow's date.
  const { hour } = zonedNow(zone);
  const today = todayISO();
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);

  // Which weekday is it where the work is happening, not where the server is -
  // and is the shop even open. `digestOffReason` owns both answers so the
  // Settings copy and the send cannot disagree.
  const weekday = new Date(today + 'T12:00:00Z').getUTCDay();
  const dayOff = digestOffReason(settings, today);
  if (!opts.force && dayOff) {
    return { skipped: dayOff, sent: 0, failed: 0, people: 0, day: today, hour };
  }

  // Everyone who could get mail, minus the ones switched off. A muted person is
  // skipped here and in the alert loop, so "off" means off on both channels
  // rather than off for the summary and still on for the 6am slip.
  // The line today's briefing carries, if the admin wrote one for this weekday.
  // Lines used in the last month are passed in and skipped while a fresh one
  // exists: the same Friday line every week is how a light touch becomes noise.
  const recentNotices = await recentNoticeLines(db, today);
  const notice = noticeFor(settings, weekday, today, recentNotices);
  let noticeRecorded = false;
  const active = users.filter((u) => u.active && u.email && !mailSilent(settings, u));

  // People are counted, not just skipped, so the log can say why a briefing
  // went to four people instead of six.
  const quiet: string[] = [];
  const out = { skipped: '', sent: 0, failed: 0, people: active.length, quiet: 0, firsts: 0, day: today, hour, results: [] as any[] };
  const runIndex = digestIndex(enriched);
  for (const u of active) {
    // Claim first, then build. The cron ticks every five minutes and used to
    // rebuild the whole briefing for every person on every tick just to be told
    // the claim had already been taken - the most expensive no-op in the
    // Worker. The claim is the lock, so taking it before the work is the same
    // answer for less: `payload.to` is only ever `u.email`, which the active
    // filter above has already required.
    if (!opts.force) {
      const claimed = await claimMail(db, { sub: u.sub, day: today, kind: 'digest', to: String(u.email) });
      if (!claimed) {
        out.results.push({ sub: u.sub, to: u.email, status: 'already sent today' });
        continue;
      }
    }
    let payload = buildDigest(u, enriched, settings, users, today, { notice, origin: mailOrigin(env), index: runIndex });
    if (!payload) {
      // No address on the row (or nothing to write): release the claim so a
      // slot is not spent on a mail that was never built.
      if (!opts.force) await releaseDigestClaim(db, u.sub, today);
      continue;
    }
    // Their first briefing is written as one, and that flag has to survive the
    // rebuild below or the mail loses the sentence that explains itself.
    let isFirst = false;
    // A mail that opens with "nothing on you" teaches people to stop opening
    // it. Only people with something to read get one, unless the operator
    // turned that off. Forced runs ignore it - a test should always deliver.
    // The quiet skip is a normal outcome, not an error: counted so the log can
    // say why a briefing went to four people instead of six.
    if (!opts.force && settings.notify.digestOnlyWithWork !== false && !payload.hasWork) {
      // Their first mail is exempt: an address nobody has ever written to is
      // unproven, and a person who joins in a quiet week should still get one.
      // After that the rule applies as written.
      if (await mailEverSent(db, u.sub)) {
        quiet.push(payload.name);
        // The claim taken above is released: this is not a mail, so it must not
        // hold the one-per-day slot and stop a real briefing going out if work
        // arrives later in the day.
        if (!opts.force) await releaseDigestClaim(db, u.sub, today);
        // Recorded, because the card used to work this out by reading the whole
        // order book again on a five-minute timer. A separate kind, never
        // `digest`: this is not a mail, so it must not claim the one-per-day
        // slot or stop a real briefing going out if work arrives later.
        await logMail(db, {
          sub: u.sub, day: today, kind: 'digest_quiet', to: payload.to,
          subject: '', status: 'quiet',
        });
        continue;
      }
      // Their one silent-morning mail is written as a first briefing, so it does
      // not read like the "nothing on you" mail the rule exists to prevent.
      out.firsts++;
      isFirst = true;
      payload = buildDigest(u, enriched, settings, users, today, { first: true, notice, origin: mailOrigin(env), index: runIndex }) || payload;
    }

    // The opening line. Facts are the ones the mail already carries; the
    // assistant is only allowed to say them better. A line that does not match
    // the facts is thrown away by `checkLine` and the plain sentence stands, so
    // the mail is complete whether or not a model answered.
    if (settings.notify.aiWording && payload.focus && aiReady(env)) {
      const facts = payload.focus.facts;
      const cacheKey = `focus:${u.sub}:${today}:${shortHash(facts.join('|'))}`;
      let text = await aiCacheGet(db, cacheKey).catch(() => null);
      if (!text) {
        const got = await aiFocus(env as AiEnv, {
          facts,
          fallback: payload.focus.fallback,
          name: (u.name || u.email || '').split(/[\s@]/)[0],
        });
        if (got.by === 'ai') {
          text = got.text;
          await aiCachePut(db, cacheKey, text, env.AI_MODEL || '').catch(() => {});
        }
      }
      // The line is printed either way. The fallback is not a degraded mode, it
      // is the sentence the rules wrote - so switching the assistant off changes
      // the wording of one line and nothing else about the mail.
      payload = buildDigest(u, enriched, settings, users, today, {
        first: isFirst, notice, focus: text || payload.focus.fallback, origin: mailOrigin(env), index: runIndex,
      }) || payload;
    } else if (payload.focus) {
      // No assistant, by choice or for lack of a key: the same line, plainly.
      payload = buildDigest(u, enriched, settings, users, today, {
        first: isFirst, notice, focus: payload.focus.fallback, origin: mailOrigin(env), index: runIndex,
      }) || payload;
    }
    const r = await sendMail(env, settings, payload, `digest:${u.sub}:${today}`, undefined, { sub: u.sub, kind: 'digest', day: today });
    await logMail(db, {
      sub: u.sub, day: today, kind: 'digest', to: payload.to,
      subject: payload.subject, status: r.status, error: r.error,
    });
    if (r.status === 'sent') {
      out.sent++;
      // Remembered once, for the whole day: the picker then knows not to choose
      // this line again for a month, whoever else is on today's list.
      if (notice && !noticeRecorded) {
        noticeRecorded = true;
        await recordNotice(db, today, notice).catch(() => {});
      }
    } else out.failed++;
    out.results.push({ sub: u.sub, to: payload.to, status: r.status, error: r.error, subject: payload.subject, ...payload.summary });
  }
  out.quiet = quiet.length;
  return out;
}

// ---------------------------------------------------------------- the daily sweep
/**
 * When the five-minute tick may run the full alert sweep.
 *
 * The sweep loads every order, stage and user, so on the free plan its 7ms of
 * CPU sits close to the 10ms limit. Running it 288 times a day turned that into
 * Cloudflare's "Workers CPU limit exceeded" mail. The sweep's answer depends
 * only on the shop day and on the stored workspace (every watched table bumps
 * `revision.n`), so an unchanged workspace on the same day skips it. A change,
 * a new day, or an hour passing for a failed-mail retry runs it again.
 */
const ALERT_SWEEP_RETRY_MS = 60 * 60 * 1000;

export async function alertSweepDue(db: D1Database, rev: RevisionRow | null, day: string): Promise<boolean> {
  const { results } = await db
    .prepare("SELECT key, value FROM mail_cursor WHERE key IN ('sweep_day','sweep_rev','sweep_at')")
    .all<{ key: string; value: number }>();
  const seen = new Map<string, number>();
  for (const row of results || []) seen.set(String(row.key), Number(row.value) || 0);
  const dayKey = Number(String(day || '').replace(/-/g, ''));
  const revNow = Number(rev?.n ?? -1);
  const sameDay = dayKey > 0 && seen.get('sweep_day') === dayKey;
  const sameRev = seen.get('sweep_rev') === revNow;
  const lastAt = seen.get('sweep_at') || 0;
  if (sameDay && sameRev && Date.now() - lastAt < ALERT_SWEEP_RETRY_MS) return false;
  return true;
}

export async function markAlertSwept(db: D1Database, rev: number, day: string): Promise<void> {
  const dayKey = Number(String(day || '').replace(/-/g, '')) || 0;
  const at = new Date().toISOString();
  const upsert = db.prepare(
    'INSERT INTO mail_cursor (key, value, at) VALUES (?, ?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at',
  );
  await db.batch([
    upsert.bind('sweep_day', dayKey, at),
    upsert.bind('sweep_rev', Math.max(0, Math.round(Number(rev) || 0)), at),
    upsert.bind('sweep_at', Date.now(), at),
  ]);
}

/** True when an event stream has rows to read or a disabled cursor to move. */
export async function eventSweepNeedsRun(db: D1Database, settings: Settings): Promise<boolean> {
  if (!settings.notify.email) return false;
  const topRow = await db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM events').first<{ id: number }>();
  const topId = Number(topRow?.id) || 0;
  const { results } = await db
    .prepare("SELECT key, value FROM mail_cursor WHERE key IN ('security','sales','turn')")
    .all<{ key: string; value: number }>();
  const cur = new Map<string, number>();
  for (const row of results || []) cur.set(String(row.key), Number(row.value) || 0);
  const need = (key: string, on: boolean) => {
    if (!cur.has(key)) return true; // seed the stream on its first run
    const value = cur.get(key) || 0;
    return on ? value < topId : value !== topId;
  };
  return need('security', !!settings.notify.adminInstant)
    || need('sales', !!settings.notify.salesMail)
    || need('turn', !!settings.notify.turnMail);
}

/**
 * Works out who needs chasing today and raises exactly one alert per person per
 * order per day. Runs from the cron trigger, and can be run by hand from the
 * Settings screen so nobody has to wait for midnight to test it.
 *
 * Rules, in plain words:
 *   · a stage that is past its planned date  -> "overdue" alert to the assignee,
 *     and to the department super admin when nobody is assigned;
 *   · a stage whose planned date is today    -> "due_today" nudge;
 *   · the sales handover counts like any other stage. An order that has not been
 *     handed over by its confirmation date goes to Sales, which is the whole
 *     point of having the stage.
 */
export async function runAlertSweep(env: Env, db: D1Database, opts: { dryRun?: boolean; ctx?: ExecutionContext } = {}) {
  const [settings, orders, stages, dispatches, users, people] = await Promise.all([
    getSettings(db),
    listOrderRows(db),
    listStageRows(db),
    listDispatchRows(db),
    listUsers(db),
    listDeptPeople(db),
  ]);
  const roster = rosterFrom(people, users);
  const today = todayISO();
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  // Same mute list as the briefing: a person switched off in Settings should
  // not start getting 6am slip alerts instead.
  const active = users.filter((u) => u.active && !mailSilent(settings, u));

  const bySub = new Map(active.map((u) => [u.sub, u]));
  const deptAdmins = new Map<string, User[]>();
  for (const u of active) {
    if (isDeptSuperAdmin(u) && u.dept) {
      const key = foldDept(String(u.dept));
      deptAdmins.set(key, [...(deptAdmins.get(key) || []), u]);
    }
  }
  // A person's capabilities are the same for every order in this sweep, so they
  // are worked out once per person rather than once per unclaimed step: with a
  // full order book that was hundreds of capability maps per tick, each one
  // walking the whole access matrix forty times, for one answer. Per-sweep map
  // only - nothing survives the call. `head` is the variable name the access
  // test pins on the loop below.
  const capsBySub = new Map<string, Record<string, boolean>>();
  const capsFor = (head: User) => {
    const cached = capsBySub.get(String(head.sub));
    if (cached) return cached;
    const caps = capabilities(head, settings.access, settings.accessPeople,
      (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants);
    capsBySub.set(String(head.sub), caps);
    return caps;
  };

  const raised: { sub: string; kind: string; order: string; title: string; body: string; channel: string[] }[] = [];
  const queued: any[] = [];
  let urgentSent = 0;

  for (const o of enriched) {
    if (o.status !== 'open' || o.live.rag === 'CLOSED') continue;
    // A held order is not late, it is stopped. Chasing its people every morning
    // is the fastest way to make the alert list unreadable.
    if (o.live.held) continue;
    const meta = STAGE_META.find((m) => m.actual === o.live.stage) ||
      STAGE_META.find((m) => sameDept(m.dept, o.live.dept) && !(o.a as any)[m.key]);
    const stageKey = meta?.key;
    const days = o.live.daysLeft;
    if (days === null || days === undefined || !stageKey) continue;
    // A step on hold has already said why it is not moving: chasing the people
    // on it every morning for a delay the customer caused is how an alert list
    // stops being read at all.
    if (o.hold && o.hold[stageKey]) continue;

    const assigned = o.asg?.[stageKey]?.sub ? bySub.get(o.asg[stageKey]!.sub!) : null;

    const label = stageKey === 'sal' ? 'Sales handover' : meta?.label || o.live.stage;
    // How long this stage may sit, and how often it is chased - both come from
    // Settings -> Planning, per stage. The defaults (one day, every four hours
    // for the first mail of the day) are what the sweep did before there was a
    // setting, so an upgraded workspace chases exactly as it did.
    const sla = (settings.stageSla || (DEFAULT_SETTINGS.stageSla as any))?.[stageKey] || {};
    const grace = Math.max(0, Math.min(60, Number(sla.days ?? 0)));
    // How often the floor hears about this step:
    //   auto    the app's ladder - daily on day one, twice a day from day two,
    //           every six hours from day five;
    //   never   no chase mail; the bell and the dashboard still say it is late;
    //   custom  the two numbers as typed.
    const chase: ChaseMode = CHASE_MODES.includes(sla.chase) ? sla.chase : 'auto';
    const lateBy = days < 0 ? -days : 0;
    const everyHours = chaseEveryHours(chase, lateBy, Number(sla.mailEvery ?? 24));

    // A step nobody has taken. Every step has this window - a batch sitting with
    // no name on it is the one thing a head can still fix today - and its length
    // is the step's own accept window from Settings -> Planning. When it passes,
    // the people who hold that step's tick and are not already on the order hear
    // about it: for Design that is the TL, for the rest it is whoever the
    // department gave that stage to.
    const onIt = o.live?.stage === meta?.actual || (o.live?.stageNo === meta?.no && o.live?.dept === meta?.dept);
    if (!assigned && onIt) {
      const handed = String((o.a as any)?.sal || o.conf_date || '');
      const age = handed ? Math.floor((Date.now() - new Date(handed + 'T00:00:00Z').getTime()) / 86400000) : 0;
      if (age >= grace) {
        for (const head of active) {
          const caps = capsFor(head);
          if (!caps[stageKey as Action]) continue;
          const fresh = await raiseAlert(db, {
            sub: head.sub, orderId: o.id, kind: 'unclaimed',
            title: `${label} has nobody on it: ${o.customer || o.id}`,
            body: `${o.id} - nobody has accepted ${label} for ${age} day(s). Give it to somebody.`,
            stage: stageKey,
          });
          if (fresh) {
            // The bell is written for the same reason the overdue branches write
            // theirs, and the delivery below is in-app only: alert email is sent
            // once per fact from the chase loop above, so letting the outbox
            // mail it too would put two envelopes in one inbox for one fact.
            await notifyUser(
              { env, executionCtx: opts.ctx } as any,
              head,
              `${label} has nobody on it: ${o.customer || o.id}`,
              `${o.id} - nobody has accepted ${label} in ${age} day(s).`,
              o.id,
              { ...settings, notify: { ...settings.notify, email: false } },
            ).catch(() => {});
          }
        }
      }
    }
    let kind: 'overdue' | 'due_today' | null = null;
    if (days < 0) {
      if (-days < grace) continue;
      kind = 'overdue';
    } else if (days === 0) kind = 'due_today';
    if (!kind) continue;

    const late = kind === 'overdue';
    const title = late
      ? `${late ? 'Overdue' : 'Due today'}: ${o.customer || o.id}`
      : `Due today: ${o.customer || o.id}`;
    const body = late
      ? `${label} is ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue (was due ${o.live.stageDue || '-'}). ${o.id} · ${o.live.dept}`
      : `${label} is due today. ${o.id} · ${o.live.dept}${o.asg?.[stageKey]?.name ? ' · ' + o.asg[stageKey]!.name : ''}`;

    // Who hears about it: the person it is assigned to, else the department's
    // super admin, else the owners/managers. Never nobody.
    const targets: User[] = [];
    if (assigned) targets.push(assigned);
    else {
      const admins = deptAdmins.get(foldDept(String(o.live.dept))) || [];
      if (admins.length) targets.push(...admins);
      else targets.push(...active.filter((u) => ['owner', 'admin', 'manager'].includes(u.role)));
    }

    for (const t of targets) {
      if (!bySub.has(t.sub)) continue;
      const created = opts.dryRun
        ? true
        : await raiseAlert(db, {
            sub: t.sub, orderId: o.id, kind, title, body, dueOn: today, stage: stageKey,
          });
      // The bell is written before the mail decision and independently of it.
      // These used to be one branch, so an alert that already existed for today
      // (the hourly cron runs the sweep again) returned early and a mail that
      // had failed to send could never be retried until tomorrow.
      if (created) raised.push({ sub: t.sub, kind, order: o.id, title, body, channel: [] });

      // Email is the scarce thing. An overdue stage is not news every morning:
      // it is one mail when it slips and then at most one reminder a week,
      // which is what urgentAlreadySent enforces. Nothing here fires twice for
      // the same fact, and a failed send is always retried.
      if (chase !== 'never' && settings.notify.email && settings.notify.urgent && t.email) {
        const mail = buildUrgentMail(t, title, body, o.id, settings, kind, days, mailOrigin(env));
        if (!mail) continue;
        const urgentKind = `urgent:${stageKey}:${o.id}:${kind}`;
        // Wait for the briefing. It lists the same late step, so posting both
        // means two mails about one fact before the day has started.
        if (kind === 'overdue' && !opts.dryRun && !(await briefedToday(db, t.sub, today))) continue;
        if (!opts.dryRun) {
          // One claim per person per fact per reminder window. Asking the window
          // first and claiming after would let two overlapping cron runs both
          // answer "no mail yet" and both post.
          const recently = await urgentAlreadySent(db, t.sub, stageKey, o.id, kind, today, everyHours);
          if (recently) continue;
          const claimed = await claimMail(db, { sub: t.sub, day: today, kind: urgentKind, to: mail.to });
          if (!claimed) continue;
          const r = await sendMail(env, settings, mail, `urgent:${t.sub}:${today}:${stageKey}:${o.id}:${kind}`, undefined, { sub: t.sub, kind: 'alert', day: today });
          await logMail(db, {
            sub: t.sub, day: today, kind: `urgent:${stageKey}:${o.id}:${kind}`,
            to: mail.to, subject: mail.subject, status: r.status, error: r.error,
          });
          if (r.status === 'sent') urgentSent++;
        }
      }
      if (created) queued.push({ target: t, title, body, orderId: o.id, kind });
    }
  }

  // Deliver through the channels the workspace has turned on. In-app alerts are
  // always there; email/WhatsApp are additive and never block the sweep.
  // Notifications are queued and then sent. In a request we hand the work to
  // waitUntil; in a cron there is no request to end, so we hold the promises
  // and await them - otherwise "delivered" would count messages that never
  // left the building.
  let delivered = 0;
  if (!opts.dryRun) {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) };
    for (const q of queued) {
      // Email for alerts is handled above, once per day per reason. Letting the
      // outbox send it too would mail the same person twice for one fact.
      delivered += await notifyUser(
        { env, executionCtx: ctx } as any,
        q.target,
        q.title,
        q.body,
        q.orderId,
        { ...settings, notify: { ...settings.notify, email: false } },
      );
    }
    if (pending.length) await Promise.allSettled(pending);
  }

  return { today, orders: enriched.length, raised: raised.length, delivered, urgentMail: urgentSent, alerts: raised.slice(0, 40) };
}

async function cursorOf(db: D1Database, key: string): Promise<{ value: number; known: boolean }> {
  const row = await db.prepare('SELECT value FROM mail_cursor WHERE key = ?').bind(key).first<{ value: number }>();
  if (!row) return { value: 0, known: false };
  return { value: Number(row.value) || 0, known: true };
}

async function setCursor(db: D1Database, key: string, value: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mail_cursor (key, value, at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at`,
    )
    .bind(key, Math.max(0, Math.round(value)), new Date().toISOString())
    .run();
}

/** How many mails of one family this person has already had today. */
/** Today's mail counts for every person with a row of this family: one read for
 * the whole sweep instead of one per person per fact, which on a busy morning
 * was dozens of round trips for two numbers per mailbox. */
async function mailCountsByPrefix(db: D1Database, day: string, prefix: string): Promise<Map<string, number>> {
  const { results } = await db
    .prepare('SELECT sub, COUNT(*) AS n FROM mail_log WHERE day = ? AND kind LIKE ? GROUP BY sub')
    .bind(day, prefix.replace(/[%_]/g, '') + '%')
    .all<{ sub: string; n: number }>();
  const out = new Map<string, number>();
  for (const r of results || []) out.set(String(r.sub), Number(r.n) || 0);
  return out;
}

/** Claim, send, record. The one path every event mail takes. */
async function sendEventMail(
  env: Env,
  settings: Settings,
  user: { sub: string; email: string | null; name?: string | null },
  payload: { to: string; subject: string; html: string; text: string },
  claimKind: string,
  kind: MailKind,
  day: string,
): Promise<'sent' | 'failed' | 'claimed' | 'ceiling'> {
  if (!user.email || user.email !== payload.to) return 'failed';
  // The ceiling is a promise about envelopes arriving, so it is read here too -
  // except for security, which is checked by its own caller.
  if (kind !== 'security' && settings.notify.mailLimit > 0) {
    const used = await mailCountToday(env.DB, user.sub, day);
    if (used >= settings.notify.mailLimit) return 'ceiling';
  }
  const claimed = await claimMail(env.DB, { sub: user.sub, day, kind: claimKind, to: payload.to });
  if (!claimed) return 'claimed';
  const r = await sendMail(env, settings, payload as any, `${claimKind}:${day}`, undefined, {
    sub: user.sub, kind, day,
  });
  await logMail(env.DB, {
    sub: user.sub, day, kind: claimKind, to: payload.to,
    subject: payload.subject, status: r.status, error: r.error,
  });
  return r.status === 'sent' ? 'sent' : 'failed';
}

type EventSweepResult = {
  today: string;
  security: number;
  sales: number;
  turn: number;
  sent: number;
  failed: number;
  capped: number;
  seeded: string[];
  skipped: string;
};

/**
 * Reads the audit log and mails what cannot wait.
 *
 * `force` is the manual "run it now" button in Settings: it ignores the email
 * master switch so an operator can test the plumbing, but it still honours the
 * claim rules and the caps - a test button that posts four copies of the same
 * alert would be worse than no test button.
 */
export async function runEventSweep(env: Env, db: D1Database, opts: { force?: boolean } = {}): Promise<EventSweepResult> {
  const settings = await getSettings(db);
  const zone = settings.notify.tz || 'Asia/Kolkata';
  const { hour } = zonedNow(zone);
  const today = todayISO();
  const out: EventSweepResult = {
    today, security: 0, sales: 0, turn: 0, sent: 0, failed: 0, capped: 0, seeded: [], skipped: '',
  };
  if (!settings.notify.email && !opts.force) {
    out.skipped = 'email channel is off';
    return out;
  }
  const users = await listUsers(db);
  const bySub = new Map(users.filter((u) => u.active && u.email).map((u) => [String(u.sub), u]));
  const muted = new Set((settings.notify.mailMute || []).map(String));

  /**
   * The newest audit row, read once.
   *
   * A stream that is switched off still moves its cursor to here. Without that,
   * two weeks of quiet would be mailed the moment somebody turned the switch
   * back on - the one behaviour that makes an operator leave a switch off for
   * good. "Off" has to mean "from now on", never "from where I left off".
   */
  const topRow = await db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM events').first<{ id: number }>();
  const topId = Number(topRow?.id) || 0;

  // ── security ────────────────────────────────────────────────────────
  if (!settings.notify.adminInstant) {
    await setCursor(db, 'security', topId);
  } else {
    const cur = await cursorOf(db, 'security');
    const { results } = await db
      .prepare(
        `SELECT id, at, actor_sub, actor_name, entity, entity_id, action, detail
           FROM events
          WHERE id > ? AND entity IN ('user', 'session', 'access', 'settings', 'system')
          ORDER BY id LIMIT 200`,
      )
      .bind(cur.value)
      .all<any>();
    const rows = results || [];
    if (!cur.known) {
      // First run: learn where the log is, mail nothing. A deployment that
      // announces a week of old events is a deployment nobody trusts again.
      const top = rows.length ? Number(rows[rows.length - 1].id) || 0 : cur.value;
      await setCursor(db, 'security', top);
      out.seeded.push('security');
    } else {
      const roundup = new Map<string, { user: User; facts: SecurityFact[] }>();
      const failedBefore = out.failed;
      let lastOk = cur.value;
      // Read once, lazily: this tick's counts, updated as mails go out so the
      // fourth warning is the last one sent one-by-one.
      let secCounts: Map<string, number> | null = null;
      for (const row of rows) {
        const fact = securityFactOf(row);
        // An audit row that is not a security fact is ordinary work: skip it
        // and keep the cursor moving, or one uninteresting row would block the
        // stream for ever.
        if (!fact) { lastOk = Number(row.id) || lastOk; continue; }
        const recipients = securityRecipients(users, settings.notify.mailMute || [], fact.severity, row.actor_sub);
        if (!recipients.length) { lastOk = Number(row.id) || lastOk; continue; }
        for (const r of recipients) {
          const user = bySub.get(r.sub);
          if (!user) continue;
          // A busy day can produce a dozen real warnings. The first four go out
          // one by one - they are the ones that matter - and the rest are
          // collected into an hourly round-up so the mailbox stays readable.
          let highToday = 0;
          if (fact.severity === 'high') {
            if (!secCounts) secCounts = await mailCountsByPrefix(db, today, 'evt:sec:');
            highToday = secCounts.get(String(r.sub)) || 0;
          }
          if (fact.severity === 'high' && highToday < 4) {
            const isSystem = fact.type === 'system_error';
            const payload = buildEventMail(user, settings, {
              kind: 'security',
              // A broken server and a changed password are both the admin's mail,
              // but they are not both "Security": the label is what the person
              // scans before opening, and "System alert" is the one that says
              // the software is unwell rather than somebody misbehaving.
              label: isSystem ? 'System alert' : 'Security',
              // Never reworded by the assistant: a warning is read fastest in the
              // words the person who wrote the rule chose.
              subject: `${isSystem ? 'Caution' : fact.label} - ${fact.about}`,
              title: isSystem ? `Caution: ${fact.label.toLowerCase()}` : fact.label,
              // The audit line first: it is the one that names the account, the
              // role, or what was changed. `about` says who did it.
              items: [{ head: fact.detail, sub: fact.about }],
              note: fact.type === 'system_error'
                ? 'Nothing in your data was touched. This is the server, not the work - it goes to the admin only, and it repeats every two hours until it stops.'
                : 'This goes to the admin only. Nothing in ARS was changed by this mail.',
              foot: 'Activity has the full trail.',
            });
            if (!payload) continue;
            const status = await sendEventMail(env, settings, user, payload,
              securityMailKey(r.sub, today, fact, fact.type === 'system_error' ? bucketKey(String(fact.at), 120) : ''),
              'security', today);
            if (status === 'sent') { out.security++; out.sent++; if (secCounts) secCounts.set(String(r.sub), (secCounts.get(String(r.sub)) || 0) + 1); }
            else if (status === 'failed') { out.failed++; break; }
          } else {
            const key = securityRoundupKey(r.sub, today, hour);
            const slot = roundup.get(key) || { user, facts: [] };
            slot.facts.push(fact);
            roundup.set(key, slot);
          }
        }
        lastOk = Number(row.id) || lastOk;
      }
      for (const [key, slot] of roundup) {
        const title = slot.facts.length === 1
          ? slot.facts[0].label
          : `${slot.facts.length} system notices`;
        const payload = buildEventMail(slot.user, settings, {
          kind: 'security',
          label: 'Security',
          subject: title,
          title,
          items: slot.facts.slice(0, 8).map((f) => ({ head: `${f.label}: ${f.detail}`, sub: f.about })),
          note: 'Collected for the last hour, so a busy afternoon is one mail instead of twenty.',
          foot: 'Activity has the full trail.',
        });
        if (!payload) continue;
        const status = await sendEventMail(env, settings, slot.user, payload, key, 'security', today);
        if (status === 'sent') { out.security++; out.sent++; }
        else if (status === 'failed') out.failed++;
      }
      // Only advance past what was handled. A provider outage leaves the cursor
      // where it was, so the next tick retries the warning instead of swallowing
      // it - the failed claim is already re-claimable.
      if (out.failed === failedBefore) await setCursor(db, 'security', lastOk);
    }
  }

  // ── sales: a new order ──────────────────────────────────────────────
  if (!settings.notify.salesMail) {
    await setCursor(db, 'sales', topId);
  } else {
    const cur = await cursorOf(db, 'sales');
    const { results } = await db
      .prepare(
        `SELECT id, at, actor_sub, actor_name, entity_id FROM events
          WHERE id > ? AND entity = 'order' AND action = 'create'
          ORDER BY id LIMIT 100`,
      )
      .bind(cur.value)
      .all<any>();
    const rows = results || [];
    if (!cur.known) {
      await setCursor(db, 'sales', rows.length ? Number(rows[rows.length - 1].id) || 0 : cur.value);
      out.seeded.push('sales');
    } else {
      const ids = [...new Set(rows.map((r) => String(r.entity_id || '')).filter(Boolean))];
      const orders = ids.length
        ? (await db
            .prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`)
            .bind(...ids)
            .all<any>()).results || []
        : [];
      const failedBefore = out.failed;
      const orderById = new Map(orders.map((o: any) => [String(o.id), o]));
      // One mail per person per half hour: five orders entered in one sitting
      // are one fact about a good morning, not five separate announcements.
      const batches = new Map<string, { user: User; orders: any[] }>();
      for (const row of rows) {
        const order = orderById.get(String(row.entity_id || ''));
        if (!order || String(order.status) !== 'open') continue;
        for (const user of salesRecipients(order, users, row.actor_sub || order.created_by)) {
          if (!bySub.has(String(user.sub)) || muted.has(String(user.sub))) continue;
          const key = salesMailKey(String(user.sub), today, String(row.at || new Date().toISOString()));
          const slot = batches.get(key) || { user, orders: [] };
          if (!slot.orders.some((o) => o.id === order.id)) slot.orders.push(order);
          batches.set(key, slot);
        }
      }
      const salesCounts = batches.size ? await mailCountsByPrefix(env.DB, today, 'evt:sales:') : new Map<string, number>();
      for (const [key, slot] of batches) {
        const already = salesCounts.get(String(slot.user.sub)) || 0;
        if (already >= SALES_MAX_PER_DAY) { out.capped++; continue; }
        const one = slot.orders.length === 1 ? slot.orders[0] : null;
        const payload = buildEventMail(slot.user, settings, {
          kind: 'sales',
          label: 'New order',
          subject: one
            ? `New order: ${one.customer || one.id}`
            : `${slot.orders.length} new orders`,
          title: one ? `${one.customer || 'New order'} is in` : `${slot.orders.length} new orders came in`,
          items: slot.orders.slice(0, 8).map((o) => ({
            head: `${o.customer || o.id}${o.project ? ' - ' + o.project : ''}`,
            sub: salesOrderLine(o),
          })),
          note: 'Hand the order over when the confirmation is in - the plant plans from that date, not from the PO.',
          foot: 'It is on your Orders screen.',
        });
        if (!payload) continue;
        const status = await sendEventMail(env, settings, slot.user, payload, key, 'sales', today);
        if (status === 'sent') { out.sales++; out.sent++; salesCounts.set(String(slot.user.sub), already + 1); }
        else if (status === 'failed') out.failed++;
        else if (status === 'ceiling') out.capped++;
      }
      if (out.failed === failedBefore) {
        await setCursor(db, 'sales', rows.length ? Number(rows[rows.length - 1].id) || cur.value : cur.value);
      }
    }
  }

  // ── turn: a step became somebody's ──────────────────────────────────
  if (!settings.notify.turnMail) {
    await setCursor(db, 'turn', topId);
  } else {
    const cur = await cursorOf(db, 'turn');
    const { results } = await db
      .prepare(
        `SELECT id, at, actor_sub, entity_id, action FROM events
          WHERE id > ? AND entity = 'order' AND action IN ('assign', 'stage_done', 'approved', 'stage_reopen', 'dept_person')
          ORDER BY id LIMIT 120`,
      )
      .bind(cur.value)
      .all<any>();
    const rows = results || [];
    if (!cur.known) {
      await setCursor(db, 'turn', rows.length ? Number(rows[rows.length - 1].id) || 0 : cur.value);
      out.seeded.push('turn');
    } else {
      const failedBefore = out.failed;
      let turnCounts: Map<string, number> | null = null;
      const ids = [...new Set(rows.map((r) => String(r.entity_id || '')).filter(Boolean))];
      if (ids.length) {
        // Only the orders this stream is about, not the whole book: a single
        // "your turn" mail used to read every order, stage and lorry the shop
        // has. `enrich` is a pure function of an order's own rows, so these
        // produce the same answer for those orders.
        const orderRes = await db
          .prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`)
          .bind(...ids)
          .all<any>();
        const [stages, dispatches] = await Promise.all([
          listStagesForOrders(db, ids),
          listDispatchesForOrders(db, ids),
        ]);
        const roster = rosterFrom(await listDeptPeople(db), users);
        const enriched = enrich(
          (orderRes.results || []).map(scrubOrderDates), stages, dispatches, settings, headsFrom(roster), today,
        );
        for (const o of enriched) {
          if (o.status !== 'open' || o.live.rag === 'CLOSED') continue;
          const meta = STAGE_META.find((m) => m.actual === o.live.stage) ||
            STAGE_META.find((m) => sameDept(m.dept, o.live.dept) && !(o.a as any)[m.key]);
          const stageKey = meta?.key;
          if (!stageKey) continue;
          // Only a step with days left. A step that is late or due today has its
          // own alert; two envelopes about one fact on one morning is exactly
          // what this system is built to avoid.
          if (!turnIsWorthMailing(o.live.daysLeft)) continue;
          const sub = o.asg?.[stageKey]?.sub;
          const user = sub ? bySub.get(String(sub)) : null;
          if (!user) continue;
          // The person who moved the step is not told about their own action...
          const actor = rows.find((r) => String(r.entity_id || '') === o.id)?.actor_sub;
          if (actor && String(actor) === String(user.sub)) continue;
          if (!turnCounts) turnCounts = await mailCountsByPrefix(env.DB, today, 'evt:turn:');
          const used = turnCounts.get(String(user.sub)) || 0;
          if (used >= TURN_MAX_PER_DAY) { out.capped++; continue; }
          const late = o.live.stageDue ? o.live.stageDue : '';
          const days = o.live.daysLeft as number;
          const payload = buildEventMail(user, settings, {
            kind: 'turn',
            label: 'Your turn',
            subject: `${meta?.label || o.live.stage}: ${o.customer || o.id}`,
            title: `${meta?.label || o.live.stage} is yours`,
            items: [{
              head: `${o.customer || o.id}${o.project ? ' - ' + o.project : ''}`,
              sub: `${o.id} · ${days} day${days === 1 ? '' : 's'} left${late ? ` · due ${late}` : ''}`,
            }],
            note: 'The next step cannot start until this one is done. The briefing will keep it in front of you.',
            foot: 'Mark it done on the order.',
          });
          if (!payload) continue;
          const status = await sendEventMail(env, settings, user, payload, turnMailKey(String(user.sub), today, o.id, stageKey), 'turn', today);
          if (status === 'sent') { out.turn++; out.sent++; if (turnCounts) turnCounts.set(String(user.sub), used + 1); }
          else if (status === 'failed') out.failed++;
          else if (status === 'ceiling') out.capped++;
        }
      }
      // Only advance past events an honest attempt was made at. A provider
      // outage leaves the cursor where it was, so the next tick retries.
      if (out.failed === failedBefore) {
        await setCursor(db, 'turn', rows.length ? Number(rows[rows.length - 1].id) || cur.value : cur.value);
      }
    }
  }

  return out;
}

/** The one-line facts of an order, for a new-order mail. */
function salesOrderLine(o: any): string {
  const bits: string[] = [String(o.id || '')];
  if (Number(o.kwp) > 0) bits.push(`${Number(o.kwp)} kWp`);
  if (Number(o.mt) > 0) bits.push(`${Number(o.mt)} MT`);
  if (o.due_date) bits.push(`due ${o.due_date}`);
  if (o.conf_date) bits.push(`confirmed ${o.conf_date}`);
  return bits.filter(Boolean).join(' · ');
}

/**
 * Who hears that an order arrived.
 *
 * The order's own sales owner first - one person who knows the customer. If
 * nobody owns it, the head of Sales; if there is no head, Sales itself, capped:
 * nine envelopes for one order is how the ninth person stops reading.
 */
function salesRecipients(order: any, users: User[], excludeSub?: string | null): User[] {
  const active = users.filter((u) => u.active && u.email);
  const not = (u: User) => String(u.sub) !== String(excludeSub || '');
  const owner = String(order.sales_owner || '').trim().toLowerCase();
  const named = owner
    ? active.filter((u) => not(u) && (
        String(u.name || '').trim().toLowerCase() === owner ||
        String(u.email || '').toLowerCase() === owner ||
        String(u.email || '').toLowerCase().split('@')[0] === owner
      ))
    : [];
  if (named.length) return named.slice(0, SALES_MAX_RECIPIENTS);
  const sales = active.filter((u) => not(u) && departmentsOf(u).some((d) => sameDept(d, 'Sales')));
  const heads = sales.filter((u) => u.dept_admin || ['owner', 'admin', 'manager'].includes(String(u.role)));
  return (heads.length ? heads : sales).slice(0, SALES_MAX_RECIPIENTS);
}

/**
 * The daily report to the people who run the workspace.
 *
 * Everything in it is counted from what the app already stores: the audit trail
 * for sign-ins, `access_requests` for what is waiting on a decision,
 * `dispatch_logs` for what the mail provider refused, the planner for what is
 * late or unassigned, and the records themselves for the fields that would stop
 * a document from printing correctly.
 *
 * One mail per admin per day, claimed in mail_log exactly like the briefing, so
 * a tick that runs twice cannot send it twice. It is not sent to anybody else:
 * this is the only mail in the product that is about the system rather than the
 * work.
 */
export async function runAdminReport(env: Env, db: D1Database, opts: { force?: boolean } = {}) {
  // The master switch is checked before anything is read: a workspace with the
  // mail channel off was reading the whole order book, every stage and every
  // lorry to get as far as the line that says "email channel is off".
  const settings = await getSettings(db);
  if (!settings.notify.email && !opts.force) {
    return { skipped: 'email channel is off', sent: 0, failed: 0, people: 0 };
  }
  const [orders, stages, dispatches, users, customers] = await Promise.all([
    listOrderRows(db),
    listStageRows(db),
    listDispatchRows(db),
    listUsers(db),
    listCustomers(db),
  ]);
  const zone = settings.notify.tz || 'Asia/Kolkata';
  const { date: today } = zonedNow(zone);
  const roster = await deptRoster(db);
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  const since = new Date(Date.now() - 86400000).toISOString();

  const [signinRows, requestRows, mailRows, failRows, senderRows, volumeRow] = await Promise.all([
    db.prepare("SELECT actor_name, detail, at FROM events WHERE entity = 'session' AND action = 'signin' AND at > ? ORDER BY at DESC LIMIT 40")
      .bind(since).all<any>(),
    db.prepare("SELECT name, ask_role, ask_dept, created_at FROM access_requests WHERE status = 'pending' ORDER BY created_at LIMIT 20")
      .all<any>(),
    db.prepare('SELECT status, COUNT(*) AS n FROM dispatch_logs WHERE at > ? GROUP BY status')
      .bind(since).all<any>(),
    db.prepare("SELECT to_addr, subject, error FROM dispatch_logs WHERE status = 'failed' AND at > ? ORDER BY at DESC LIMIT 6")
      .bind(since).all<any>(),
    db.prepare('SELECT DISTINCT from_addr FROM dispatch_logs WHERE at > ? AND from_addr IS NOT NULL LIMIT 6')
      .bind(since).all<any>(),
    db.prepare(`SELECT
        (SELECT COUNT(*) FROM orders WHERE created_at > ?1) AS orders,
        (SELECT COUNT(*) FROM dispatches WHERE COALESCE(pdate, '') >= ?2) AS dispatches,
        (SELECT COUNT(*) FROM doc_sends WHERE sent_at > ?1 AND status IN ('sent', 'opened')) AS documents`)
      .bind(since, today).first<any>(),
  ]);

  const live = enriched.filter((o) => o.status === 'open' && o.live.rag !== 'CLOSED');
  let late = 0;
  let unassigned = 0;
  const worst: { customer: string; step: string; days: number | null }[] = [];
  for (const o of live) {
    const pending = STAGE_META.find((m: any) => m.key !== 'ps' && !(o.a as any)[m.key]);
    if (!pending) continue;
    const asg: any = (o.asg || {})[pending.key] || {};
    const days = (o.live.countdown || {})[pending.key] ?? null;
    const step = pending.key === 'sal' ? 'Order handed over' : pending.label;
    if (days !== null && days < 0) {
      late += 1;
      worst.push({ customer: o.customer || o.id, step, days });
    }
    if (!asg.sub) unassigned += 1;
  }
  worst.sort((a, b) => (a.days ?? 0) - (b.days ?? 0));

  const mail = { sent: 0, failed: 0, failures: [] as AdminFacts['mail']['failures'], senders: [] as string[] };
  for (const r of mailRows.results || []) {
    if (r.status === 'sent') mail.sent = Number(r.n);
    else if (r.status === 'failed') mail.failed = Number(r.n);
  }
  for (const f of failRows.results || []) mail.failures.push({ to: String(f.to_addr || ''), subject: String(f.subject || ''), error: String(f.error || 'refused') });
  for (const r of senderRows.results || []) if (r.from_addr) mail.senders.push(String(r.from_addr));

  const gaps = [
    { key: 'rate', label: 'Open orders with no rate', n: orders.filter((o: any) => o.status === 'open' && (o.rate === null || o.rate === undefined || Number(o.rate) <= 0)).length },
    { key: 'gstin', label: 'Customers with no GSTIN', n: customers.filter((c: any) => !c.gstin).length },
    { key: 'dept', label: 'People with no department', n: users.filter((u) => u.active && !u.dept).length },
    { key: 'email', label: 'People with no email address', n: users.filter((u) => u.active && !u.email).length },
  ];

  const facts: AdminFacts = {
    since,
    signins: (signinRows.results || []).map((r: any) => ({ name: String(r.actor_name || ''), detail: String(r.detail || ''), at: String(r.at || '') })),
    requests: (requestRows.results || []).map((r: any) => ({
      name: String(r.name || ''), at: String(r.created_at || ''),
      ask: [r.ask_role, r.ask_dept].filter(Boolean).join(' · ') || 'access',
    })),
    mail,
    risk: { late, unassigned, worst: worst.slice(0, 4) },
    gaps,
    volume: {
      orders: Number(volumeRow?.orders) || 0,
      dispatches: Number(volumeRow?.dispatches) || 0,
      documents: Number(volumeRow?.documents) || 0,
    },
    totals: {
      people: users.filter((u) => u.active).length,
      orders: orders.length,
      customers: customers.length,
      events: 0,
    },
  };

  const payload = buildAdminReport(settings, facts, today, mailOrigin(env));
  // The admin runs the workspace; the owner runs the company. This is a report
  // about the workspace - logins, refused mail, gaps in the data - so it goes to
  // the admin. The owner is a fallback only when there is no separate admin
  // account, because silence in that case would be worse than the wrong desk.
  const adminIds = systemRecipients(users, { muted: settings.notify.mailMute || [] });
  const adminSet = new Set(adminIds.map((r) => r.sub));
  const admins = users.filter((u) => u.active && u.email && adminSet.has(String(u.sub))
    && !mailSilent(settings, u));

  const out = { skipped: '', sent: 0, failed: 0, people: admins.length, subject: payload.subject, decisions: payload.decisions };
  for (const u of admins) {
    if (!opts.force) {
      const claimed = await claimMail(db, { sub: u.sub, day: today, kind: 'admin', to: u.email });
      if (!claimed) continue;
    }
    const r = await sendMail(env, settings, { to: u.email as string, subject: payload.subject, html: payload.html, text: payload.text },
      `admin:${u.sub}:${today}`, undefined, { sub: u.sub, kind: 'admin', day: today });
    await logMail(db, { sub: u.sub, day: today, kind: 'admin', to: u.email as string, subject: payload.subject, status: r.status, error: r.error });
    if (r.status === 'sent') out.sent += 1;
    else out.failed += 1;
  }
  return out;
}
