/**
 * Who gets mail, and who is silenced.
 *
 * `mailSilent` is the one answer every channel asks - the briefing, the
 * alert sweep and the per-person delivery log all read through it - and
 * `muteInSettings`/`unmuteInSettings` are the two ways back from an
 * admin's mute list. `queueUserChannels` writes the outbox rows for one
 * person on every channel Settings enables.
 *
 * Extracted verbatim from worker.ts (split slice 3; delivery -
 * `emailHtml`, `deliverOne`, `notifyUser` - followed in slice 4).
 */
import type { Env } from './env';
import {finishNotification, getSettings, listUsers, queueNotification, raiseAlert, saveSettings} from './db';
import type {User} from './db';
import type {Settings} from './plan';
import {secretHint, timedFetch} from './mail-send';
import {mentionedSubs} from './mentions';

/**
 * Whether this person should get mail at all.
 *
 * Two people can silence somebody and both answers have to count: an admin
 * switching them off in Settings, and the person switching themselves off from
 * their own screen. Read through one function so the briefing, the alert sweep
 * and the per-person delivery log cannot disagree about who is on.
 */
export function mailSilent(settings: Settings, u: User, when: 'instant' | 'daily' = 'daily'): boolean {
  if (u.mail_off) return true;
  // 'Daily morning mail' is a real choice, not a decoration: the person still
  // gets the briefing and the slip alerts (kind 'daily'), and no copy of every
  // event as it happens (kind 'instant'). Somebody who wants one mail a morning
  // should not have to switch mail off completely to get it.
  if (when === 'instant' && String(u.mail_mode || '') === 'digest') return true;
  return (settings.notify.mailMute || []).some((x) => String(x) === String(u.sub));
}

/**
 * Takes one person off the admin's mute list in Settings.
 *
 * There are two ways to silence somebody and both had a switch: an admin can
 * untick them in Settings, and the person can switch themselves off. Only the
 * second one had a way back that did not involve asking a human - which is why
 * this exists: when a person asks for their mail back, the answer may be in the
 * settings JSON and not on their account row.
 *
 * Returns true when the list actually changed, so the caller can log a real
 * event rather than a hopeful one.
 */
export async function unmuteInSettings(db: D1Database, sub: string, by: string): Promise<boolean> {
  const s = await getSettings(db);
  const list = (s.notify.mailMute || []).map(String);
  if (!list.some((x) => x === String(sub))) return false;
  await saveSettings(
    db,
    { ...s, notify: { ...s.notify, mailMute: list.filter((x) => x !== String(sub)) } },
    by,
  );
  return true;
}

/**
 * The other direction, from the same place: an admin switching a person's mail
 * off in the directory instead of hunting for the row in Settings.
 *
 * It writes the same list `unmuteInSettings` reads - the admin's mute list in
 * the settings JSON, not the person's own `mail_off` column. Those are two
 * decisions with two owners, and the directory has to respect that split the
 * same way the rest of the app does.
 */
export async function muteInSettings(db: D1Database, sub: string, by: string): Promise<boolean> {
  const s = await getSettings(db);
  const list = (s.notify.mailMute || []).map(String);
  if (list.some((x) => x === String(sub))) return false;
  await saveSettings(
    db,
    { ...s, notify: { ...s.notify, mailMute: [...list, String(sub)].slice(0, 500) } },
    by,
  );
  return true;
}

export type QueuedChannel = { id: string; channel: string; target: string | null; title: string; body: string };

/**
 * Writes the outbox rows for one person and returns what has to be delivered.
 *
 * Kept separate from delivery so a note mention can save the bell row and the
 * outbox row before the request answers, while the mail provider's round trip
 * happens beside the response instead of holding the save open.
 */
export async function queueUserChannels(
  db: D1Database,
  settings: Settings,
  target: User,
  title: string,
  body: string,
  orderId: string | null,
): Promise<QueuedChannel[]> {
  // A person switched off in Settings gets nothing on any channel. The check is
  // here rather than at each call site because there are several - the sweep,
  // the escalation path, manual nudge - and missing one is how somebody who
  // asked for silence keeps getting mail.
  const muted = mailSilent(settings, target);
  const quietInstant = mailSilent(settings, target, 'instant');
  const channels: { channel: string; target: string | null }[] = [];
  if (!muted && !quietInstant && settings.notify.email && target.email) channels.push({ channel: 'email', target: target.email });
  if (settings.notify.whatsapp && target.phone) channels.push({ channel: 'whatsapp', target: target.phone });
  if (settings.notify.webhook) channels.push({ channel: 'webhook', target: target.phone || target.email || null });
  const rows: QueuedChannel[] = [];
  for (const ch of channels) {
    const id = crypto.randomUUID();
    await queueNotification(db, {
      id,
      channel: ch.channel,
      target: ch.target,
      title,
      body,
      sub: target.sub,
      orderId,
    });
    rows.push({ id, channel: ch.channel, target: ch.target, title, body });
  }
  return rows;
}

/**
 * Delivers one alert through its channel. Missing secrets are recorded as a
 * failed row, never thrown, so the in-app notification is never lost.
 */
/**
 * The HTML version of an alert. Plain, dark-on-light, and readable in Outlook -
 * a chaser that arrives looking like a real message gets read; a wall of divs
 * with a logo does not.
 */
function emailHtml(title: string, body: string): string {
  const esc = (v: string) => String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e3e6ea;border-radius:10px">
    <tr><td style="padding:18px 22px;border-bottom:1px solid #eef0f3">
      <span style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;font-weight:700">ARS Solartech</span>
      <span style="font-size:12px;color:#9aa1ab"> &nbsp;·&nbsp; Order to Dispatch</span>
    </td></tr>
    <tr><td style="padding:22px">
      <h1 style="margin:0 0 10px;font-size:17px;line-height:1.35;color:#111827">${esc(title)}</h1>
      <p style="margin:0;font-size:14px;line-height:1.6;color:#374151">${esc(body)}</p>
    </td></tr>
    <tr><td style="padding:14px 22px;border-top:1px solid #eef0f3;background:#fafbfc;border-radius:0 0 10px 10px">
      <span style="font-size:12px;color:#6b7280">Open ARS for the full order, planned dates and who is on it.</span>
    </td></tr>
  </table>
  </body></html>`;
}

export async function deliverOne(
  env: Env,
  settings: Settings,
  n: { id: string; channel: string; target: string | null; title: string; body: string; html?: string },
): Promise<void> {
  let error: string | null = null;
  let waId: string | null = null;
  try {
    if (n.channel === 'email') {
      if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set on the Worker' + secretHint('RESEND_API_KEY'));
      const html = n.html || emailHtml(n.title, n.body);
      const res = await timedFetch(env.RESEND_URL || 'https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          // A verified domain sends as itself; without one, Resend only accepts
          // its own onboarding address, so the fallback is kept deliberate.
          from: 'ARS Solartech Alerts <alerts@arssolartech.co.in>',
          to: [n.target],
          subject: n.title,
          text: n.body,
          html,
          reply_to: settings.notify.replyTo || env.REPLY_TO || 'enquiry.arssolartech@gmail.com',
        }),
      });
      if (!res.ok) throw new Error(`email provider returned ${res.status}`);
    } else if (n.channel === 'whatsapp') {
      if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) {
        throw new Error('WHATSAPP_TOKEN / WHATSAPP_PHONE_ID are not set on the Worker' + secretHint('WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID'));
      }
      const to = String(n.target || '').replace(/[^0-9]/g, '');
      // A phone is a flaky thing to send to: one dropped connection is not a
      // reason to tell a fitter that nothing was sent. One retry, a second
      // later, and then the truth. Nothing becomes an email on its own - mail
      // is for what somebody chose to mail, not a copy of every message.
      const body = JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: `${n.title}\n${n.body}` },
      });
      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt) await new Promise((r) => setTimeout(r, 1200));
        res = await timedFetch(`${env.WHATSAPP_URL || 'https://graph.facebook.com/v20.0'}/${env.WHATSAPP_PHONE_ID}/messages`, {
          method: 'POST',
          headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
          body,
        }, 15000);
        if (res.ok) break;
        // 4xx is a decision about this message (a bad number, a rejected body):
        // asking again would only spend a second on the same answer.
        if (res.status >= 400 && res.status < 500) break;
      }
      if (!res || !res.ok) throw new Error(`WhatsApp returned ${res ? res.status : 'no response'} after 2 attempts`);
      // The provider's own id is what a delivery receipt will name later.
      try {
        const sent = await res.json() as any;
        waId = sent && (sent as any).messages && (sent as any).messages[0] ? String((sent as any).messages[0].id || '') : null;
      } catch { /* a gateway that answers 200 with no body */ }
    } else {
      const webhookUrl = settings.notify.webhook || '';
      if (!webhookUrl) throw new Error('Webhook URL is not set');
      // Microsoft Teams and Outlook incoming webhooks do not accept a bare JSON
      // object: they want a MessageCard (or an Adaptive Card) or they answer 400
      // with a page of HTML. Everything else - Slack works, n8n, a Zap, a shop's
      // own relay - keeps the plain {channel, to, title, text, at} contract this
      // app has always sent, so one channel gain does not break the others.
      const isTeams = /(^https:\/\/)?[a-z0-9-]+\.webhook\.office\.com\/|outlook\.office\.com\/webhook|office\.com\/webhook/i
        .test(webhookUrl);
      const webhookBody = isTeams
        ? {
          '@type': 'MessageCard',
          '@context': 'http://schema.org/extensions',
          summary: n.title,
          themeColor: '0078D4',
          title: n.title,
          text: String(n.body || '').replace(/\n/g, '\n\n'),
          sections: [{
            activityTitle: 'ARS Solartech CRM',
            activitySubtitle: n.channel ? String(n.channel) : '',
            facts: n.target ? [{ name: 'Channel / To', value: String(n.target) }] : [],
            markdown: true,
          }],
        }
        : {
          channel: n.channel,
          to: n.target,
          title: n.title,
          text: n.body,
          at: new Date().toISOString(),
        };
      const res = await timedFetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(webhookBody),
      }, 10000);
      if (!res.ok) throw new Error(`Webhook returned ${res.status}`);
    }
  } catch (e) {
    error = String((e as Error)?.message || e);
  }
  await finishNotification(env.DB, n.id, error ? 'failed' : 'sent', error, waId);
}

/** Queues an alert for one person on every channel enabled in Settings. */
export async function notifyUser(
  c: any,
  target: User,
  title: string,
  body: string,
  orderId: string | null,
  override?: Settings,
): Promise<number> {
  // The sweep passes the settings it already loaded, with email switched off,
  // because alert email is sent once per day per reason separately. Everything
  // else (WhatsApp, webhook) still goes through here.
  const settings = override || (await getSettings(c.env.DB));
  const rows = await queueUserChannels(c.env.DB, settings, target, title, body, orderId);
  for (const row of rows) {
    // Await the delivery instead of handing it to waitUntil: a promise that
    // settles after the request ends is dropped by the runtime, which silently
    // loses the email. Awaiting costs a little latency and guarantees the
    // notification actually leaves the building.
    await deliverOne(c.env, settings, row);
  }
  return rows.length;
}

/** A plain-text note excerpt, short enough for a bell row and a mail subject line. */
function noteExcerpt(text: string, limit = 240): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > limit ? clean.slice(0, limit - 1).trimEnd() + '…' : clean;
}

/**
 * Turns @name in a saved note into a bell row and, when the workspace has a
 * channel switched on, a message for each person named. Runs in the background
 * for delivery only: the alert is already written before the note route answers.
 */
export async function announceNoteMentions(
  c: any,
  input: { orderId: string; customer?: string | null; noteId: string; text: string; author: User },
): Promise<void> {
  if (!String(input.text || '').includes('@')) return;
  const people: User[] = await listUsers(c.env.DB);
  const mentioned = mentionedSubs(input.text, people).filter((sub) => sub !== input.author.sub);
  if (!mentioned.length) return;
  const bySub = new Map(people.map((p) => [String(p.sub), p]));
  const targets = mentioned
    .map((sub) => bySub.get(String(sub)))
    .filter((p): p is User => !!p && p.active !== 0 && (p.active as any) !== false);
  if (!targets.length) return;

  const settings = await getSettings(c.env.DB);
  const who = input.author.name || input.author.email || 'A team member';
  const title = `${who} mentioned you on ${input.orderId}`;
  const body = `${input.customer || input.orderId} · ${input.orderId}: ${noteExcerpt(input.text)}`;
  const outgoing: QueuedChannel[] = [];

  for (const target of targets.slice(0, 20)) {
    // The bell is written first and independently of mail: a missing key or a
    // switched-off channel must never lose the mention.
    await raiseAlert(c.env.DB, {
      sub: target.sub,
      orderId: input.orderId,
      kind: 'mention',
      title,
      body,
      // One alert per note. due_on carries the note id so two mentions on the
      // same order on the same day do not collide on the daily UNIQUE key.
      dueOn: input.noteId,
    }).catch(() => {});
    const rows = await queueUserChannels(c.env.DB, settings, target, title, body, input.orderId)
      .catch(() => [] as QueuedChannel[]);
    outgoing.push(...rows);
  }
  if (!outgoing.length) return;

  // The mail provider is a network call: keep the save and the live-sync nudge
  // fast, and let the runtime hold the delivery open alongside the response.
  const delivery = Promise.allSettled(outgoing.map((row) => deliverOne(c.env, settings, row)));
  let ctx: ExecutionContext | undefined;
  try { ctx = c.executionCtx; } catch { ctx = undefined; }
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(delivery);
  else await delivery;
}
