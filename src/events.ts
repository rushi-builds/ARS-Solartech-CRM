// ---------------------------------------------------------------- event mail
/**
 * Which facts deserve a mail of their own, who hears about them, and how often.
 *
 * The briefing answers "what is on me today". This answers "something just
 * happened". They are different jobs, and mixing them produced the two things
 * people hate about work mail: an event that waits until tomorrow morning, and
 * a stream of notifications that repeats itself.
 *
 * Every rule below is a decision, not a rendering: it says nothing about how a
 * mail looks. That is deliberate - the decisions are the part that can be wrong
 * in a way nobody notices, so they live here as plain functions a test can
 * pin, and `mail.ts` only draws what they decided.
 *
 * Three streams come out of it:
 *
 *   · **security** - an account created, a role changed, a password changed, an
 *     account removed, repeated wrong passwords, a sign-in refused by access
 *     control, someone asking for access. Goes to the people who run the system
 *     (the admin, not the owner), never to the person who did it.
 *   · **sales** - a new order. Goes to the sales owner of that order, else to
 *     Sales. Batched, because five orders entered in a row are one fact.
 *   · **turn** - a step became somebody's to do. Goes to that one person and
 *     to nobody else, because a department-wide copy is not their turn.
 *
 * The volume rules are the promise: nothing here repeats, and no rule can
 * produce an unbounded number of envelopes.
 */

/** A security-relevant thing that happened, in words an owner can act on. */
export type SecurityFact = {
  /** Stable name of the kind of fact; also part of the dedupe key. */
  type: SecurityFactType;
  /** 'high' is mailed at once. 'normal' rides an hourly round-up. */
  severity: 'high' | 'normal';
  /** A short title, e.g. "Role changed". */
  label: string;
  /** Who or what it is about, e.g. "Rahul Verma · Design". */
  about: string;
  /** The audit line, already written by the code that did the thing. */
  detail: string;
  /** The audit row this came from, so a retry mails the same thing once. */
  id: number;
  at: string;
};

export type SecurityFactType =
  | 'account_created'
  | 'role_changed'
  | 'password_changed'
  | 'account_removed'
  | 'account_edited'
  | 'signin_refused'
  | 'signin_failures'
  | 'sessions_revoked'
  | 'access_requested'
  | 'access_decided'
  | 'access_changed'
  | 'system_error';

type AuditRow = {
  id: number;
  at: string;
  actor_sub?: string | null;
  actor_name?: string | null;
  entity: string | null;
  entity_id?: string | null;
  action: string;
  detail?: string | null;
};

const SECURITY_LABEL: Record<SecurityFactType, string> = {
  account_created: 'New account created',
  role_changed: 'Role changed',
  password_changed: 'Password changed',
  account_removed: 'Account removed',
  account_edited: 'Account edited',
  signin_refused: 'Sign-in refused',
  signin_failures: 'Repeated wrong passwords',
  sessions_revoked: 'Sessions signed out',
  access_requested: 'Access requested',
  access_decided: 'Access request decided',
  access_changed: 'Access control changed',
  system_error: 'Something broke on the server',
};

/**
 * How urgent each kind is.
 *
 * "High" means a person reading it today can still prevent something: an
 * account nobody asked for, a password changed on a Friday evening, or a
 * password being guessed. "Normal" is history: somebody asked for access, a
 * session was signed out, a setting was saved. High goes out alone and at once,
 * normal rides an hourly round-up, because turning every settings save into its
 * own envelope is how an admin learns to filter the sender.
 */
const SECURITY_SEVERITY: Record<SecurityFactType, 'high' | 'normal'> = {
  account_created: 'high',
  role_changed: 'high',
  password_changed: 'high',
  account_removed: 'high',
  account_edited: 'normal',
  signin_refused: 'normal',
  signin_failures: 'high',
  sessions_revoked: 'normal',
  access_requested: 'normal',
  access_decided: 'normal',
  access_changed: 'high',
  // The server itself failing is never history: it is happening right now, and
  // the person who can restart a binding, roll a deploy back or free a database
  // is reading the mail within the hour.
  system_error: 'high',
};

/**
 * The audit vocabulary, mapped to the facts above.
 *
 * Returns null for everything that is ordinary work - an order edited, a stage
 * marked done, a photograph uploaded. Those are somebody's job, not an
 * incident, and mailing the admin about them is the "faltu mail" this whole
 * system exists to avoid.
 */
export function securityFactOf(row: AuditRow): SecurityFact | null {
  if (!row || !row.action) return null;
  const entity = String(row.entity || '').toLowerCase();
  const action = String(row.action || '').toLowerCase();
  const detail = String(row.detail || '');
  const about = auditAbout(row);

  let type: SecurityFactType | null = null;
  if (entity === 'user') {
    if (action === 'create') type = 'account_created';
    else if (action === 'role') type = 'role_changed';
    else if (action === 'password') type = 'password_changed';
    else if (action === 'delete') type = 'account_removed';
    else if (action === 'update') type = 'account_edited';
    // `user` with action `signin` is the sign-in that access control refused:
    // the successful ones are filed under `session` and are not an incident.
    else if (action === 'signin' && /turned away|no login access/i.test(detail)) type = 'signin_refused';
  } else if (entity === 'session') {
    if (action === 'signin_fail') type = 'signin_failures';
    else if (action === 'revoke' || action === 'revoke_others') type = 'sessions_revoked';
  } else if (entity === 'system') {
    // Written by the last-resort error handler, one row per request that died
    // with a 500. The path is the signature, so an endpoint that keeps failing
    // is one fact that repeats rather than a hundred facts.
    if (action === 'error') type = 'system_error';
  } else if (entity === 'access') {
    if (action === 'request') type = 'access_requested';
    else if (action === 'approved' || action === 'denied') type = 'access_decided';
    // Who may do what is the one setting that can hand somebody the power to
    // delete orders, so a change to the matrix is a high fact. Ordinary settings
    // saves are deliberately not facts at all: the planning numbers change every
    // week, and mailing the owners about each save is noise with no decision in
    // it.
    else if (action === 'access-changed') type = 'access_changed';
  }
  if (!type) return null;

  return {
    type,
    severity: SECURITY_SEVERITY[type],
    label: SECURITY_LABEL[type],
    about,
    detail: detail || SECURITY_LABEL[type],
    id: Number(row.id) || 0,
    at: String(row.at || ''),
  };
}

function auditAbout(row: AuditRow): string {
  const who = String(row.actor_name || '').trim();
  const what = String(row.entity_id || '').trim();
  // A value that looks like an opaque id (a sub) adds nothing to the line.
  const whatShown = what && !/^[0-9a-f]{8,}$/i.test(what) ? what : '';
  if (who && whatShown && whatShown !== who) return `${whatShown} · by ${who}`;
  if (whatShown) return whatShown;
  if (who) return `by ${who}`;
  return 'the system';
}

/**
 * The dedupe key for one security mail.
 *
 * One per fact per person per day. A script guessing a password produces the
 * same fact every few minutes; the person running the system should see one
 * warning that it is happening, not forty that it is still happening.
 */
export function securityMailKey(sub: string, day: string, fact: SecurityFact, bucket = ''): string {
  // Keyed by what happened and to whom - not by the audit row. A password being
  // guessed produces a fresh row every few minutes; the admin needs one warning
  // that it is happening, not one per attempt.
  const fingerprint = `${fact.type}:${fact.about}${bucket ? ':' + bucket : ''}`;
  return `evt:sec:${sub}:${day}:${shortHash(fingerprint)}`;
}

/**
 * The hourly round-up key for normal facts.
 *
 * `hour` is the local hour the round-up is being written in, so a quiet day
 * produces at most one normal-security mail an hour and usually none at all.
 */
export function securityRoundupKey(sub: string, day: string, hour: number): string {
  return `evt:secr:${sub}:${day}:${hour}`;
}

/**
 * A new order is a fact for Sales, not for the whole plant: everyone else's
 * version of it is the briefing, which already lists every live order.
 *
 * Recipients, in the order they are tried: the order's own sales owner; if
 * nobody is named, the head of Sales; if there is no head, Sales as a whole -
 * but never more than the first few, because "the whole department" is how one
 * new order becomes nine envelopes.
 */
export const SALES_MAX_RECIPIENTS = 3;

/**
 * Two sales mails a day is the ceiling for one person.
 *
 * Batch window is 30 minutes: five orders entered in one sitting become one
 * mail, and a single order still arrives while the customer is on the phone.
 */
export const SALES_WINDOW_MINUTES = 30;
export const SALES_MAX_PER_DAY = 2;

export function salesMailKey(sub: string, day: string, at: string): string {
  return `evt:sales:${sub}:${day}:${bucketKey(at, SALES_WINDOW_MINUTES)}`;
}

/**
 * A step becoming somebody's turn is mailed to that person only, at most three
 * times a day. Beyond that the briefing is the honest channel: three mails in
 * an afternoon teach people to swipe, and the fourth one is the one they miss.
 */
export const TURN_MAX_PER_DAY = 3;

export function turnMailKey(sub: string, day: string, orderId: string, stageKey: string): string {
  return `evt:turn:${sub}:${day}:${orderId}:${stageKey}`;
}

/**
 * Only a step with time left is worth announcing.
 *
 * A step that is already late, or due today, has its own alert - with its own
 * wording, its own audience and its own weekly reminder. Mailing "your turn" as
 * well would be two envelopes about one fact on the same morning.
 */
export function turnIsWorthMailing(daysLeft: number | null | undefined): boolean {
  return typeof daysLeft === 'number' && Number.isFinite(daysLeft) && daysLeft > 0;
}

/** `2026-11-21T09:07:00Z` → `2026-11-21T09:00` for a 30-minute window. */
export function bucketKey(at: string, minutes: number): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const step = Math.max(1, Math.round(minutes));
  const ms = step * 60_000;
  return new Date(Math.floor(d.getTime() / ms) * ms).toISOString().slice(0, 16);
}

/** A short, stable hash - enough to key a claim, not a security boundary. */
export function shortHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Whether a fact is one the person who caused it should also be mailed about.
 *
 * Never: an admin who just created an account does not need an email telling
 * them they created it. The other admins still do, which is the point of the
 * rule - it keeps the warning meaningful instead of making it a receipt.
 */
export function isSelfAction(actorSub: string | null | undefined, recipientSub: string): boolean {
  return !!actorSub && String(actorSub) === String(recipientSub);
}

/**
 * Who runs the system, and therefore who hears about it.
 *
 * **The admin, not the owner.** They are two different jobs held by two
 * different people: the owner carries the company - orders, customers, money -
 * and the admin carries the workspace itself, the accounts and the mail. A
 * password being guessed or a role being changed is the admin's work, and
 * putting it in the owner's inbox every week is how the owner learns to filter
 * the mail that also carries his order alerts.
 *
 * The owner is a fallback, not a recipient: if a workspace has no separate admin
 * account at all, the person who runs everything is the owner, and silence would
 * be worse than the wrong address. Once an admin exists, the owner hears nothing
 * from this stream.
 *
 * Two exceptions, both deliberate:
 *   · a **high** fact ignores the mute list - a person may ask for less mail, but
 *     "somebody is guessing your password" is not the mail they are opting out of;
 *   · the person who did the thing is never mailed about it - an admin who created
 *     an account does not need an email telling them so, and the other admins do.
 */
export function systemRecipients(
  users: { sub: string; email?: string | null; role: string; active?: boolean | number }[],
  opts: { severity?: 'high' | 'normal'; actorSub?: string | null; muted?: string[] } = {},
): { sub: string; email: string }[] {
  const mute = new Set((opts.muted || []).map(String));
  const live = (users || []).filter((u) => u.active !== false && u.email && String(u.email).includes('@'));
  const role = (u: { role: string }) => String(u.role || '').toLowerCase();
  // The admin runs the machine; the owner runs the company. System and security
  // notices are about the machine, so they go to the admin and to nobody else -
  // no owner fallback, because an owner who receives every database hiccup stops
  // reading the sender, and the next warning that mattered goes with it. A
  // workspace with no admin account gets no system mail at all; the Settings
  // card says so, and that is a smaller failure than teaching the owner to
  // filter us.
  const pool = live.filter((u) => role(u) === 'admin');
  return pool
    .filter((u) => !isSelfAction(opts.actorSub, u.sub))
    .filter((u) => opts.severity === 'high' || !mute.has(String(u.sub)))
    .map((u) => ({ sub: String(u.sub), email: String(u.email) }));
}

/** Kept as the name the security stream reads, so the call site says what it is. */
export function securityRecipients(
  users: { sub: string; email?: string | null; role: string; active?: boolean | number }[],
  muted: string[],
  severity: 'high' | 'normal',
  actorSub?: string | null,
): { sub: string; email: string }[] {
  return systemRecipients(users, { severity, actorSub, muted });
}
