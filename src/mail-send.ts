/**
 * The mail primitives: claiming, logging, counting and sending.
 *
 * Extracted verbatim from worker.ts (the pilot slice of the entry-file
 * split): the outbox claim/log helpers, the sender/reply-to resolution
 * and the `sendMail` wrapper every route and cron sweep sends through.
 * Nothing here knows about HTTP or routing; callers pass `env`, `db` and
 * the workspace `settings` in. `sendWelcome` deliberately stayed in
 * worker.ts for now - it belongs with the account routes that use it.
 */
import type { Env } from './env';
import { can } from './db';

import { DEFAULT_SETTINGS, iso } from './plan';
import type { Settings } from './plan';

/**
 * `fetch` with a hard deadline.
 *
 * A bare `fetch` has no ceiling: if the provider accepts the connection and then
 * says nothing, whatever is awaiting it never finishes, and a `setTimeout`-based
 * race would leave a live timer (and an open socket) behind after the request
 * that created it ended - the exact shape the runtime reports as "a promise was
 * created by a request that has since ended". `AbortSignal.timeout` is enforced
 * by the runtime, so when the deadline passes the request is aborted there and
 * then; nothing is left over to settle in a later request.
 */
export function timedFetch(input: RequestInfo | URL, init: RequestInit = {}, ms = 15000): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(ms) });
}

/**
 * The command that turns a missing secret on.
 *
 * A channel is optional by design - no mail key means the outbox still records
 * the alert and the bell still rings - which is also why a missing secret used to
 * be quiet: a shop switches WhatsApp on in Settings, the sends fail one at a
 * time, and the reason is the same sentence every time. It is now said with the
 * line that ends it, at the moment it matters, in the outbox row the shop reads.
 * Nothing is cached and nothing is remembered between requests: this is a pure
 * string built from what the Worker was given.
 */
export const secretHint = (...keys: string[]): string =>
  ` - set it with ${keys.map((k) => `\`wrangler secret put ${k}\``).join(' and ')}, then redeploy.`;

/** One address, or empty. Kept in one place so every mail field agrees. */
export function addr(v: unknown): string {
  const s = String(v ?? '').trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s.slice(0, 120) : '';
}

// ---------------------------------------------------------------- mail log
/**
 * Did this person already get today's briefing?
 *
 * Used to keep the two kinds of mail from stacking. If the briefing is in the
 * inbox it has already listed every late step by name, so a separate "Overdue"
 * mail a minute later is the second envelope of the same morning. Holding the
 * urgent mail until the briefing has gone means the day starts with one mail,
 * and anything that slips after that still gets its own.
 */
export async function briefedToday(db: D1Database, sub: string, day: string): Promise<boolean> {
  return mailAlreadySent(db, sub, day, 'digest');
}

/** Days between reminders, so a 20-day-late stage is not mailed every morning. */
const URGENT_REMIND_DAYS = 7;

/**
 * Has this exact fact already been mailed recently, rather than merely today?
 *
 * mail_log is keyed by day, which is right for the digest. An overdue stage is
 * one fact across many days, so this looks back over the reminder window and
 * only counts rows that actually left the building - a failed send must always
 * be retryable on the next hourly run.
 */
export async function urgentAlreadySent(
  db: D1Database,
  sub: string,
  stageKey: string,
  orderId: string,
  kind: string,
  today: string,
  everyHours?: number,
): Promise<boolean> {
  // A stage can be asked to remind every few hours (Settings -> Planning), which
  // a day-keyed ledger cannot answer. When it is, the mail log's own timestamp
  // decides: one mail per stage per person per window, however many ticks run.
  if (everyHours && everyHours < 24) {
    const cutoff = new Date(Date.now() - Math.max(1, everyHours) * 3600000).toISOString();
    const row = await db
      .prepare(
        `SELECT status FROM mail_log
          WHERE sub = ? AND sent_at >= ? AND kind = ?
            AND status != 'failed' LIMIT 1`,
      )
      .bind(sub, cutoff, `urgent:${stageKey}:${orderId}:${kind}`)
      .first<any>();
    return !!row;
  }
  const since = iso(new Date(new Date(today + 'T00:00:00Z').getTime() - (URGENT_REMIND_DAYS - 1) * 86400000));
  // A "due today" nudge is a different fact from the later overdue mail, so the
  // kind is part of the prefix and the two never mask each other.
  const prefix = `urgent:${stageKey}:${orderId}:${kind}`;
  const row = await db
    .prepare(
      `SELECT status FROM mail_log
        WHERE sub = ? AND day >= ? AND day <= ? AND kind = ? AND status != 'failed'
        LIMIT 1`,
    )
    .bind(sub, since, today, prefix)
    .first<{ status: string }>();
  return !!row;
}

/**
 * Has this person ever had a mail from the CRM?
 *
 * It decides one thing only: whether the "nothing to read" skip may silence
 * them. Somebody who has never received a single briefing gets the next one
 * whatever it says, because otherwise a new joiner in a quiet department learns
 * nothing for a week and nobody finds out that their address was wrong.
 */
export async function mailEverSent(db: D1Database, sub: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS one FROM mail_log WHERE sub = ? AND status = 'sent' LIMIT 1")
    .bind(sub)
    .first();
  return !!row;
}

async function mailAlreadySent(db: D1Database, sub: string, day: string, kind: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT status FROM mail_log WHERE sub = ? AND day = ? AND kind = ?')
    .bind(sub, day, kind)
    .first<{ status: string }>();
  return !!row && row.status !== 'failed';
}

/**
 * Claims the right to send one mail, before sending it.
 *
 * Checking first and writing afterwards lost a race that real cron overlaps and
 * double-clicks produce: four parallel runs each saw "not sent yet" and all four
 * posted, which turned three briefings into twenty-two on a local run. The
 * primary key on (sub, day, kind) makes this INSERT the lock - exactly one
 * caller can create the row, and everyone else is told to stand down.
 *
 * A row already marked failed is claimable again, because a failed send is not
 * a sent mail and the next hourly run must be free to retry it.
 */
export async function claimMail(db: D1Database, m: { sub: string; day: string; kind: string; to: string }): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO mail_log (sub, day, kind, to_addr, subject, status, sent_at)
       VALUES (?, ?, ?, ?, '', 'sending', ?)
       ON CONFLICT(sub, day, kind) DO UPDATE SET
         status = 'sending', sent_at = excluded.sent_at
       WHERE mail_log.status = 'failed'`,
    )
    .bind(m.sub, m.day, m.kind, m.to, new Date().toISOString())
    .run();
  return Number((res as any)?.meta?.changes ?? 0) > 0;
}

export async function logMail(
  db: D1Database,
  m: { sub: string; day: string; kind: string; to: string; subject: string; status: string; error?: string | null },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mail_log (sub, day, kind, to_addr, subject, status, error, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub, day, kind) DO UPDATE SET
         to_addr = excluded.to_addr, subject = excluded.subject,
         status = excluded.status, error = excluded.error, sent_at = excluded.sent_at`,
    )
    .bind(m.sub, m.day, m.kind, m.to, m.subject, m.status, m.error || null, new Date().toISOString())
    .run();
}

/**
 * Which of the two sender identities a mail goes out as.
 *
 * The briefing and the alerts use different mailboxes on the same verified
 * domain. The reason is recognition, not deliverability: a mail that starts
 * "ARS Solartech Alerts" is understood to be urgent before it is opened, while
 * a daily summary is understood to be a summary. Both share one reputation,
 * because the domain is the unit the receiving mail server scores.
 */
/**
 * Every kind of mail the Worker can send, named by what it is for.
 *
 * The kind decides two things and nothing else: which address it goes out from
 * (`senderFor`) and where a reply lands (`replyAddress`). `security` is grouped
 * with the admin stream because it is mail about running the system, and a
 * warning about a guessed password should come from the same place as the
 * report that would have mentioned it. `sales` and `turn` are event mail and
 * belong with alerts.
 */
export type MailKind = 'digest' | 'alert' | 'reset' | 'admin' | 'accounts' | 'security' | 'sales' | 'turn';

const DEFAULT_REPLY_TO = 'enquiry.arssolartech@gmail.com';

/**
 * The reply path. Always present, never empty.
 *
 * A mail with no Reply-To invites a reply to the From address, and that address
 * may be a mailbox nobody reads - or, with `noreply`, one that does not exist.
 * The reply then bounces and the reason a person was writing is lost. Settings
 * wins, then the Worker secret, then the company enquiry inbox: something a
 * human actually reads, in that order, on every single send.
 */
/**
 * Which row of the sending table a kind of mail belongs to.
 *
 * Kept as one function so the From address and the reply path can never
 * disagree about where a mail came from: both ask this.
 */
function streamFor(kind: MailKind): 'briefing' | 'alert' | 'admin' | 'accounts' {
  if (kind === 'digest' || kind === 'reset') return 'briefing';
  if (kind === 'admin' || kind === 'security') return 'admin';
  if (kind === 'accounts') return 'accounts';
  return 'alert';
}

export function replyAddress(env: Env, settings: Settings, kind: MailKind = 'digest'): string {
  const stream = streamFor(kind);
  const route = (settings.notify.routes || {} as any)[stream] || {};
  return addr(route.replyTo) || addr(settings.notify.replyTo) || addr(env.REPLY_TO) || DEFAULT_REPLY_TO;
}

/**
 * The From header for one kind of mail.
 *
 * Four streams, four addresses. `routes` is the table the operator edits; the
 * older `fromEmail` / `alertFromEmail` fields are still read underneath it so a
 * workspace that tuned them years ago keeps its sender. Nothing here is a
 * literal: a hardcoded sender is a setting that only looks like a setting.
 */
export function senderFor(env: Env, settings: Settings, kind: MailKind): { name: string; email: string } {
  const n = settings.notify;
  const base = String(n.fromName || 'ARS Solartech').trim() || 'ARS Solartech';
  const stream = streamFor(kind);
  const route = (n.routes || {} as any)[stream] || {};
  const pick = (want: string, ...rest: string[]) => addr(want) || rest.map(addr).find(Boolean) || '';
  if (kind === 'digest' || kind === 'reset') {
    return {
      name: base,
      email: pick(route.from, n.fromEmail || '', env.NOTIFY_FROM || '', DEFAULT_SETTINGS.notify.fromEmail),
    };
  }
  if (kind === 'admin' || kind === 'security') {
    return {
      name: `${base} Admin`,
      email: pick(route.from, DEFAULT_SETTINGS.notify.routes.admin.from),
    };
  }
  if (kind === 'accounts') {
    return {
      name: `${base} Accounts`,
      email: pick(route.from, DEFAULT_SETTINGS.notify.routes.accounts.from),
    };
  }
  return {
    name: `${base} Alerts`,
    email: pick(route.from, n.alertFromEmail || '', DEFAULT_SETTINGS.notify.alertFromEmail),
  };
}

/**
 * How many mails this person has already received today.
 *
 * A counter row rather than a COUNT over mail_log: the ceiling is read on every
 * send, and a count would scan a table that grows for as long as the company
 * exists. The increment is a single upsert, so two overlapping cron runs cannot
 * both read "2" and both send the third and fourth mail.
 */
export async function mailCountToday(db: D1Database, sub: string, day: string): Promise<number> {
  const row = await db
    .prepare('SELECT n FROM mail_counters WHERE sub = ? AND day = ?')
    .bind(sub, day)
    .first<{ n: number }>();
  return Number(row?.n) || 0;
}

async function bumpMailCount(db: D1Database, sub: string, day: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mail_counters (sub, day, n) VALUES (?, ?, 1)
       ON CONFLICT(sub, day) DO UPDATE SET n = n + 1`,
    )
    .bind(sub, day)
    .run();
}

/** Every send, one row, whatever happened. This is what View Dispatch Logs reads. */
async function logDispatch(
  db: D1Database,
  row: {
    kind: string; to: string; from: string; replyTo: string;
    subject: string; status: 'sent' | 'failed'; error?: string | null; detail?: string | null;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO dispatch_logs (at, kind, to_addr, from_addr, reply_to, subject, status, error, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        new Date().toISOString().slice(0, 19).replace('T', ' '),
        row.kind, row.to, row.from, row.replyTo, row.subject,
        row.status, row.error || null, row.detail || null,
      )
      .run();
  } catch (e) {
    // A log write must never be the reason a mail is reported as failed.
    console.error('dispatch log write failed', e);
  }
}

/**
 * Sends one already-rendered mail through the configured provider and records
 * the outcome. Unlike the outbox path this does not go through the notification
 * queue: a digest is not an alert, and it should not clutter the bell.
 *
 * Returns the status so a caller can tell "sent" from "the key is missing".
 */
export async function sendMail(
  env: Env,
  settings: Settings,
  mail: { to: string; subject: string; html: string; text: string; cc?: string[] },
  idempotencyKey?: string,
  fromOverride?: string,
  opts: { sub?: string; kind?: MailKind; day?: string; bypassLimit?: boolean; timeoutMs?: number } = {},
): Promise<{ status: 'sent' | 'failed'; error: string | null }> {
  const kind: MailKind = opts.kind || 'digest';
  const db = env.DB;

  const fail = async (error: string) => {
    if (db && opts.sub && opts.day) {
      await logDispatch(db, {
        kind, to: mail.to,
        from: fromOverride || senderFor(env, settings, kind).email,
        replyTo: replyAddress(env, settings, kind), subject: mail.subject, status: 'failed', error,
      });
    }
    return { status: 'failed' as const, error };
  };

  if (!settings.notify.email) return fail('email channel is off');
  if (!env.RESEND_API_KEY) return fail('RESEND_API_KEY is not set on the Worker' + secretHint('RESEND_API_KEY'));

  // The daily ceiling. It counts every mail, the briefing included, because the
  // limit is a promise about how many envelopes arrive - not about how many of
  // them happen to be urgent. Reserving a slot for the digest was tried and was
  // wrong: the digest usually lands first, so the reservation subtracted an
  // already-counted mail and blocked every alert on the day the briefing had
  // just gone out. `bypassLimit` is for an explicit "Send test", which is a
  // human asking for exactly one mail.
  if (!opts.bypassLimit && kind === 'alert' && settings.notify.mailLimit > 0 && opts.sub && opts.day) {
    const used = await mailCountToday(db, opts.sub, opts.day);
    if (used >= settings.notify.mailLimit) {
      return fail(`daily mail limit reached (${used}/${settings.notify.mailLimit})`);
    }
  }

  const sender = senderFor(env, settings, kind);
  const from = typeof fromOverride === 'string' && fromOverride.trim()
    ? fromOverride.trim()
    : `${sender.name} <${sender.email}>`;
  const replyTo = replyAddress(env, settings, kind);
  try {
    const res = await timedFetch(env.RESEND_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        // Resend keeps this key for 24h. If a send times out but the provider
        // had in fact accepted it, the retry gets the first result back
        // instead of putting a second copy in someone's inbox.
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({
        from,
        // A copy for the office rides in `to`, not in `cc`: every provider
        // accepts a second recipient, and an address that only exists in a `cc`
        // header is the kind of thing a filter quietly drops.
        to: [mail.to, ...(mail.cc || []).filter((a) => a && a !== mail.to)],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        // Reply-To is mandatory: a briefing or alert with no reply path is a
        // dead end for the customer. Settings first, then the Worker secret,
        // then the enquiry inbox as the last resort.
        reply_to: replyTo,
      }),
    }, opts.timeoutMs || 20000);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return fail(`provider ${res.status} ${detail.slice(0, 160)}`.trim());
    }
    if (db && opts.sub && opts.day) {
      await bumpMailCount(db, opts.sub, opts.day);
      await logDispatch(db, {
        kind, to: mail.to, from: sender.email, replyTo,
        subject: mail.subject, status: 'sent',
        detail: (mail.cc || []).length ? `copy to ${(mail.cc || []).join(', ')}` : null,
      });
    }
    return { status: 'sent', error: null };
  } catch (e) {
    return fail(String((e as Error)?.message || e));
  }
}
