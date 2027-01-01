// ARS Solartech - email + password auth for a plain Cloudflare deployment.
// Passwords are PBKDF2-SHA256 (WebCrypto), sessions are random opaque tokens
// stored hashed in D1 and sent as an HttpOnly cookie. No third-party identity
// provider, so the app runs entirely inside one Cloudflare account.

import type { Env } from './env';
import { siteOrigin } from './cron';
import {
  can, createSession, dashboard, departmentsOf, findUserByEmail, getSettings, isRootAdmin, logEvent, loginAllowed, touchSignIn,
} from './db';
import type { User } from './db';
import { WELCOME_WORDS, buildWelcomeMail } from './mail';
import { addr, logMail, secretHint, sendMail, senderFor } from './mail-send';
import { todayISO } from './plan';
import type { Settings } from './plan';
import { snapshot } from './snapshot';
// @ts-ignore - the package uses export=; the bundler's interop supplies the default.
import QRCode from 'qrcode-generator';

export const SESSION_COOKIE = 'ars_session';
/**
 * Thirty days was a month of a forgotten browser staying useful. Seven is long
 * enough that a normal employee signs in about once a week, and short enough
 * that a copied cookie - or a phone left in a cab - stops working on its own.
 * This is an absolute lifetime: expiry signs the person out and never touches
 * their password.
 */
export const SESSION_DAYS = 7;
// Cloudflare Workers' WebCrypto rejects PBKDF2 iteration counts above 100,000
// ("Pbkdf2 failed: iteration counts above 100000 are not supported").
const ITERATIONS = 100_000;
const MAX_ITERATIONS = 100_000;

const enc = new TextEncoder();
const b64 = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const b64url = (buf: ArrayBuffer | Uint8Array): string =>
  b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function fromB64(s: string): Uint8Array {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** Returns `pbkdf2$<iterations>$<salt>$<hash>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

/** Constant-time-ish comparison of a candidate password with a stored hash. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]) || ITERATIONS;
  // Older hashes were stored with 150k iterations, which Workers cannot derive.
  if (iterations > MAX_ITERATIONS) return false;
  const salt = fromB64(parts[2]);
  const expected = fromB64(parts[3]);
  const actual = await pbkdf2(password, salt, iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/** Opaque session token + the SHA-256 hash that is stored in D1. */
export async function newSessionToken(): Promise<{ token: string; tokenHash: string }> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { token, tokenHash: await sha256(token) };
}

export async function sha256(value: string): Promise<string> {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(value)));
}

export function sessionExpiry(days = SESSION_DAYS): string {
  return new Date(Date.now() + days * 86400_000).toISOString();
}

/**
 * Does the request carry the optional bootstrap token?
 *
 * Both sides are digested before comparing, so the answer takes the same time
 * whether the first character was wrong or the last - and an unset secret means
 * `true`, because a workspace that never set one behaves exactly as before.
 */
export async function sameSecret(expected: unknown, given: unknown): Promise<boolean> {
  const want = String(expected ?? '').trim();
  if (!want) return true;
  const have = String(given ?? '').trim();
  if (!have) return false;
  const [a, b] = await Promise.all([sha256(want), sha256(have)]);
  return a === b;
}

export function readSessionToken(request: Request): string | null {
  const cookie = request.headers.get('Cookie') || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === SESSION_COOKIE) return rest.join('=') || null;
  }
  return null;
}

export function sessionCookie(token: string, origin: string): string {
  const secure = origin.startsWith('https://') ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

export function clearSessionCookie(origin: string): string {
  const secure = origin.startsWith('https://') ? '; Secure' : '';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** Basic same-origin guard for state-changing requests. */
export function sameOrigin(request: Request, expectedOrigin: string): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return request.headers.get('Sec-Fetch-Site') !== 'cross-site';
  try {
    return new URL(origin).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

export function validEmail(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 160 ? s : null;
}

/**
 * Passwords that turn up at the top of every breach list. Blocking these is the
 * single cheapest way to stop an account being guessed, and it costs the user
 * nothing because they are already told to pick something else.
 */
const WEAK_PASSWORDS = new Set([
  'password', 'password1', 'password123', 'passw0rd', '12345678', '123456789',
  '1234567890', 'qwerty123', 'qwertyuiop', 'abc12345', 'iloveyou', 'admin123',
  'welcome1', 'letmein1', 'changeme', 'arsolartech', 'solartech', 'solar1234',
  'india123', 'pune1234', 'sunshine1', 'football', 'baseball', 'superman',
]);

/**
 * The password every new account gets: first name, capital letter, @123.
 *
 * The shop's own rule, written down so nobody has to type a password into a
 * mail again: `Amit@123` for Amit Pawar, `Ktm@123` for ktm. It is derived from
 * the name the account already has, so it is the same word whichever screen or
 * button sends the welcome - and it is set on the account at the same moment it
 * is mailed, so the mail can never print a password that does not open the door.
 *
 * Deliberately not run through `passwordProblem`: the rule is the office's, and
 * a three-letter name ("Ktm@123") is shorter than the eight a typed password
 * would need to be.
 */
export function standardPassword(name?: string | null, email?: string | null): string {
  const source = String(name || '').trim() || String(email || '').split('@')[0] || '';
  const first = source.split(/[\s._-]+/).filter(Boolean)[0] || '';
  const letters = first.replace(/[^A-Za-z0-9]/g, '');
  const word = letters
    ? letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase()
    : 'User';
  return `${word}@123`;
}

export function passwordProblem(pw: unknown): string | null {
  const s = String(pw ?? '');
  if (s.length < 8) return 'Password must be at least 8 characters';
  if (s.length > 200) return 'Password is too long';
  if (WEAK_PASSWORDS.has(s.toLowerCase().trim())) {
    return 'That password is too common. Pick something only you would know.';
  }
  if (/^(.)\1+$/.test(s)) return 'A password cannot be one character repeated';
  return null;
}

/** 0-4, for the strength meter in the UI. Length matters more than symbols. */
/**
 * The check for a password somebody *typed*, on the one route that does not
 * need one.
 *
 * An account is created with the office rule when no password is given, so "no
 * password" is not a short password - it is the normal case. `passwordProblem`
 * reads `undefined` as `''` and calls it too short, which is how "Vishal@123",
 * eight-plus characters visible in the field, came back as "Password must be at
 * least 8 characters": the field held the rule's own word, the browser left it to
 * the server exactly as designed, and the server measured the empty string that
 * arrived instead of the rule it was about to apply.
 */
export function typedPasswordProblem(pw: unknown): string | null {
  const s = String(pw ?? '').trim();
  return s ? passwordProblem(s) : null;
}

export function passwordScore(pw: unknown): number {
  const s = String(pw ?? '');
  if (!s) return 0;
  let score = 0;
  if (s.length >= 8) score += 1;
  if (s.length >= 12) score += 1;
  if (s.length >= 16) score += 1;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  if (classes >= 2) score += 1;
  if (WEAK_PASSWORDS.has(s.toLowerCase().trim())) return Math.min(score, 1);
  return Math.min(4, score);
}

/** A short, human label for a session row: browser + OS, best effort. */
export function describeAgent(ua: string | null): string {
  const s = String(ua || '');
  if (!s) return 'Unknown device';
  const browser =
    /Edg\//.test(s) ? 'Edge'
    : /OPR\//.test(s) ? 'Opera'
    : /Chrome\//.test(s) ? 'Chrome'
    : /Firefox\//.test(s) ? 'Firefox'
    : /Safari\//.test(s) ? 'Safari'
    : /curl|node|wrangler/i.test(s) ? 'Script'
    : 'Browser';
  const os =
    /Windows/.test(s) ? 'Windows'
    : /Android/.test(s) ? 'Android'
    : /iPhone|iPad/.test(s) ? 'iOS'
    : /Mac OS X/.test(s) ? 'macOS'
    : /Linux/.test(s) ? 'Linux'
    : '';
  return os ? `${browser} on ${os}` : browser;
}

/* ── two-step sign-in (TOTP) ─────────────────────────────────
 * The code an authenticator app shows, computed here rather than in a
 * dependency: RFC 6238 is an HMAC over the time step, and the platform already
 * has HMAC. Twenty bytes of secret, base32 as every app displays it, six digits,
 * thirty seconds, and one step of slack either side for a phone whose clock is a
 * few seconds off.
 */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Base32, as an authenticator app prints it. Padding is dropped: it is noise. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Uint8Array {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** A new secret: 160 bits, the length RFC 4226 recommends for HMAC-SHA1. */
export function newTotpSecret(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32(bytes);
}

/** The six digits for one time step. */
export async function totpAt(secret: string, atMs = Date.now()): Promise<string> {
  const step = Math.floor(atMs / 30000);
  const msg = new Uint8Array(8);
  let n = step;
  for (let i = 7; i >= 0; i -= 1) {
    msg[i] = n & 0xff;
    n = Math.floor(n / 256);
  }
  const key = await crypto.subtle.importKey(
    'raw', fromBase32(secret) as unknown as ArrayBuffer, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg as unknown as ArrayBuffer));
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

/**
 * Does this code belong to this secret, now?
 *
 * Comparison is constant-time-ish by construction: both sides are six digits
 * and the loop does not stop early. One step of slack either side, which is what
 * every authenticator app documents and what a phone with a slow clock needs.
 */
export async function totpVerify(secret: string, code: unknown, window = 1): Promise<boolean> {
  const typed = String(code ?? '').replace(/\D/g, '');
  if (!secret || typed.length !== 6) return false;
  const now = Date.now();
  for (let d = -window; d <= window; d += 1) {
    const expected = await totpAt(secret, now + d * 30000);
    let diff = 0;
    for (let i = 0; i < 6; i += 1) diff |= expected.charCodeAt(i) ^ typed.charCodeAt(i);
    if (diff === 0) return true;
  }
  return false;
}

/** The name an authenticator app shows for this entry: just the company. */
const TWO_STEP_ISSUER = 'ARS Solartech';

/**
 * The otpauth:// URI an authenticator app understands, from a scanned QR.
 * Both halves of the label carry the company name on purpose: apps title an
 * entry by its account half or by the issuer, and either way the person
 * sees "ARS Solartech" - no CRM suffix and no email in front of it. The
 * secret is the credential; the label is only the display name.
 */
export function otpauthUrl(secret: string): string {
  const label = encodeURIComponent(`${TWO_STEP_ISSUER}:${TWO_STEP_ISSUER}`);
  const params = new URLSearchParams({ secret, issuer: TWO_STEP_ISSUER, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** The same URI as a scannable picture (SVG data URI), for the setup card. */
export async function otpauthQr(secret: string): Promise<string> {
  const qr = QRCode(0, 'M');
  qr.addData(otpauthUrl(secret));
  qr.make();
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.createSvgTag(8, 16));
}

/** A recovery code: eight characters, read aloud and typed once. */
export function newRecoveryCode(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const raw = base32(bytes).replace(/[01OI]/g, '').slice(0, 8).padEnd(8, 'X');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

// ------------------------------------------------------------ sign-in flow (from worker.ts)

/** The caller's address, best effort: Cloudflare sets CF-Connecting-IP. */
function clientIp(c: any): string | null {
  return (
    c.req.header('cf-connecting-ip') ||
    (c.req.header('x-forwarded-for') || '').split(',')[0].trim() ||
    null
  );
}

export async function startSession(c: any, user: User) {
  const { token, tokenHash } = await newSessionToken();
  await createSession(c.env.DB, user.sub, tokenHash, sessionExpiry(), {
    userAgent: c.req.header('user-agent') || null,
    ip: clientIp(c),
  });
  c.header('Set-Cookie', sessionCookie(token, siteOrigin(c)));
}

/**
 * Simple in-memory throttle for sign-in attempts. Ten wrong passwords for one
 * address inside five minutes and that address waits, before the password hash
 * is even computed. Per isolate, which is enough to stop a scripted guessing
 * loop without adding a table or a KV namespace to every deployment.
 *
 * The two keys are not equal on purpose. Ten wrong passwords for one email is
 * somebody guessing that account. Ten wrong passwords from one address can be
 * ten people in the same plant typing their own password badly - every one of
 * them behind the office's single public address - so the address gets a far
 * higher ceiling. Counting them the same way locks the whole office out over a
 * typo, which is the sort of "security" that gets switched off in a week.
 */
export const LOGIN_FAILS = new Map<string, { n: number; until: number }>();
export const LOGIN_WINDOW_MS = 5 * 60_000;
export const LOGIN_MAX_FAILS = 10;
const LOGIN_MAX_BY_KIND: Record<string, number> = { email: LOGIN_MAX_FAILS, ip: 60 };
const loginMax = (key: string) => LOGIN_MAX_BY_KIND[key.split(':')[0]] ?? LOGIN_MAX_FAILS;

export function loginBlocked(keys: string[]): number {
  const now = Date.now();
  let wait = 0;
  for (const k of keys) {
    const rec = LOGIN_FAILS.get(k);
    if (!rec) continue;
    if (rec.until && rec.until <= now) { LOGIN_FAILS.delete(k); continue; }
    if (rec.n >= loginMax(k)) wait = Math.max(wait, Math.ceil((rec.until - now) / 1000));
  }
  return wait;
}

export function loginFailCount(key: string): number {
  const rec = LOGIN_FAILS.get(key);
  return rec ? rec.n : 0;
}

/**
 * The last step of a sign-in, whichever door was used.
 *
 * One password, or a password and a code. Everything after that is the same:
 * a session, the account's own dates, one audit row saying how they came in,
 * and the snapshot the app boots from.
 */
// Preserve the configured root and the oldest account if it is still an Owner,
// not every Owner, department lead or user with matrix-editing permission.
export async function maySignIn(db: D1Database, user: User | null, settings: Settings, env: Env): Promise<boolean> {
  if (!user || !user.active) return false;
  if (loginAllowed(user, settings.access, settings.accessPeople, settings.accessCustom, settings.accessDept, settings.accessGrants)) return true;
  if (isRootAdmin(user, env)) return true;
  if (user.role !== 'owner') return false;
  const first = await db.prepare('SELECT sub FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1').first<{sub: string}>();
  return first?.sub === user.sub;
}

export async function completeSignIn(c: any, user: User, email: string, via = '') {
  const currentSettings = await getSettings(c.env.DB);
  if (!(await maySignIn(c.env.DB, user, currentSettings, c.env))) {
    return c.json({ error: 'login_access', message: 'Access denied.' }, 403);
  }
  const using = via ? ` (${via})` : '';
  await startSession(c, user);
  // The account's own two dates, before the audit row. Sessions come and go, so
  // this is the only honest answer to "when did they last sign in".
  await touchSignIn(c.env.DB, user.sub);
  // A sign-in is a session event, not a change to the person's account: filed
  // under `session`, "who was here and when" has its own filter in the audit log
  // instead of being mixed into edits of that person's row. The device and the
  // address come with it, so an unfamiliar sign-in can be recognised.
  await logEvent(c.env.DB, { sub: user.sub, name: user.name }, 'session', user.sub, 'signin',
    `${user.name || email} signed in${using} · ${describeAgent(c.req.header('user-agent') || null)}${clientIp(c) ? ' · ' + clientIp(c) : ''}`);
  c.set('user', user);
  return c.json({ ok: true, me: user, snapshot: await snapshot(c) });
}

// ------------------------------------------------------- forgotten passwords
/**
 * "I forgot my password", answered without telling anyone who has an account.
 *
 * The code is six digits, valid for ten minutes, hashed in the database exactly
 * like a password (a table of plaintext codes is a table of temporary passwords),
 * and limited to a handful of sends and a handful of tries. Every failure and
 * every success writes the same audit row the rest of the app writes, so "who
 * reset this" is answerable.
 *
 * `/api/auth/forgot` is deliberately indifferent: it says the same thing whether
 * or not the address exists. What it will admit is a fact about the workspace
 * rather than about a person - whether email is configured at all - because
 * otherwise the screen has no way to tell somebody to ring an admin instead.
 */
const RESET_TTL_MS = 10 * 60 * 1000;
export const RESET_MAX_SENDS_PER_HOUR = 5;
export const RESET_MAX_TRIES = 5;
// Per-isolate, so it is a speed bump rather than a wall; the database counters
// below are the ones that actually hold.
const RESET_ASKS = new Map<string, number[]>();

export function resetAskAllowed(key: string): boolean {
  const now = Date.now();
  const list = (RESET_ASKS.get(key) || []).filter((t) => now - t < RESET_TTL_MS);
  if (list.length >= RESET_MAX_SENDS_PER_HOUR) { RESET_ASKS.set(key, list); return false; }
  list.push(now);
  if (RESET_ASKS.size > 2000) RESET_ASKS.clear();
  RESET_ASKS.set(key, list);
  return true;
}

/** Tries a mailed sign-in code gets inside its own ticket. */
export const LOGIN_OTP_MAX_TRIES = 5;
/** Codes one account may ask for in an hour. */
export const LOGIN_OTP_MAX_SENDS = 5;
/** How long a mailed code lives. */
export const LOGIN_OTP_TTL_MS = 10 * 60 * 1000;

export function resetCode(): string {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  return String(n % 1_000_000).padStart(6, '0');
}

/**
 * Mints one six-digit code and stores its hash.
 *
 * Used by "Forgot your password?" and by every welcome mail that cannot carry a
 * password. Old rows for the person are cleared first: a code that has expired
 * or already been used is noise, and two live codes make "which one?" a
 * question the person typing has to answer.
 */
export async function issueResetCode(db: D1Database, sub: string): Promise<string> {
  const now = new Date();
  await db
    .prepare('DELETE FROM password_resets WHERE sub = ? AND (expires_at < ? OR used_at IS NOT NULL)')
    .bind(sub, now.toISOString())
    .run();
  const code = resetCode();
  await db
    .prepare(
      `INSERT INTO password_resets (id, sub, code_hash, created_at, expires_at, attempts, used_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL)`,
    )
    .bind('pr-' + crypto.randomUUID(), sub, await hashPassword(code), now.toISOString(),
      new Date(now.getTime() + RESET_TTL_MS).toISOString())
    .run();
  return code;
}

/**
 * Your own password, for the one change that hands out the keys.
 *
 * Granting Admin or Owner, or marking somebody a department super admin, is the
 * only edit in this app that can create a second person able to undo it. It asks
 * the person doing it to prove they are still themselves - here, on the server,
 * because the prompt in the browser used to be the whole control: a constant
 * inside a file every browser downloads, checked nowhere a request could not
 * skip. The old gate even shipped its default password in the source.
 *
 * Taking a power away is not asked: a demotion lowers risk, and demanding a
 * password for it would only train people to type without reading.
 */
export async function confirmPromotion(c: any, typed: unknown, what: string) {
  const me: User = c.get('user');
  const value = String(typed ?? '');
  if (!value) {
    return c.json(
      { error: 'password_required', message: `Type your password to make someone ${what}.` },
      400,
    );
  }
  const mine = await findUserByEmail(c.env.DB, me.email || '');
  if (!mine || !(await verifyPassword(value, mine.pass_hash))) {
    return c.json({ error: 'bad_password', message: 'That password is not right.' }, 403);
  }
  return null;
}

/**
 * The first mail a person gets, and the only one that carries credentials.
 *
 * The two shapes are decided here, once, so no caller can get it wrong: a brand
 * new account gets the password the admin typed (the only moment it is readable),
 * and an account that already exists gets a one-time code, because what the
 * database holds is a one-way hash. It goes out from the admin address with the
 * office inbox copied, and every link in it lands on the dashboard.
 *
 * Returns what happened instead of throwing: an account that was created but not
 * mailable is a fact the caller has to tell the operator, not a 500.
 */
export async function sendWelcome(
  env: Env,
  settings: Settings,
  user: { sub: string; email: string; name?: string | null; role: string; dept?: string | null },
  opts: {
    password?: string | null; origin: string; addedBy?: string; resend?: boolean;
    /**
     * An admin who typed the password themselves, on purpose, for an account
     * that already exists. A re-send never guesses a password, but this is not a
     * guess: somebody wrote down the word they set and asked for it to be posted.
     * It is still decided here, so a caller cannot make the mail lie about what
     * it is carrying.
     */
    typedPassword?: boolean;
  },
): Promise<{ status: 'sent' | 'failed' | 'off'; error: string | null; mode: 'password' | 'code'; code?: string }> {
  const db = env.DB;
  // Nothing is minted, and no code row is written, when there is no way to send:
  // a live code nobody received is a code that will be asked for again.
  if (!settings.notify.email || !env.RESEND_API_KEY) {
    return {
      status: 'off',
      error: !settings.notify.email
        ? 'email is switched off in Settings -> Email & AI Dispatch'
        : 'RESEND_API_KEY is not set on the Worker' + secretHint('RESEND_API_KEY'),
      mode: 'password',
    };
  }
  const typed = String(opts.password || '');
  const withPassword = !!typed
    && settings.notify.welcomePassword !== false
    && (!opts.resend || opts.typedPassword === true);
  let code: string | undefined;
  if (!withPassword) {
    code = await issueResetCode(db, user.sub);
  }
  const sender = senderFor(env, settings, 'admin');
  const cc = addr(settings.notify.welcomeCc) && addr(settings.notify.welcomeCc) !== user.email
    ? [addr(settings.notify.welcomeCc)]
    : [];
  const payload = buildWelcomeMail({
    to: user.email,
    name: String(user.name || user.email),
    email: user.email,
    role: user.role,
    dept: departmentsOf(user).join(' · '),
    origin: opts.origin,
    password: withPassword ? typed : null,
    code: code || null,
    codeMinutes: Math.round(RESET_TTL_MS / 60000),
    cc,
    sentBy: `${sender.name} <${sender.email}>`,
    addedBy: opts.addedBy || '',
    firm: settings.notify.fromName || 'ARS Solartech',
    subject: settings.notify.welcomeSubject,
    // The words are the product's own, from the one copy in mail.ts. The editor
    // is gone from Settings, so a stored draft of old words must not win: what a
    // person reads is what this release ships.
    message: WELCOME_WORDS,
    day: todayISO(),
  });
  const today = todayISO();
  const r = await sendMail(env, settings, payload, `welcome:${user.sub}:${Date.now()}`, `${sender.name} <${sender.email}>`, {
    // Ten seconds, not the usual twenty: somebody is waiting on a form for this
    // one, and a mail that is late is a mail the operator can send again.
    sub: user.sub, kind: 'accounts', day: today, bypassLimit: true, timeoutMs: 10000,
  });
  // Filed under `accounts`, which is a mail kind the rest of the app already
  // knows: a welcome is a stream, not a new vocabulary, and it must never claim
  // the digest's one-per-day slot.
  await logMail(db, {
    sub: user.sub, day: today, kind: 'accounts', to: payload.to,
    subject: payload.subject, status: r.status, error: r.error,
  }).catch(() => {});
  return { ...r, mode: withPassword ? 'password' : 'code', ...(code ? { code } : {}) };
}

// ------------------------------------------------------- appended from worker.ts (split slice 9)
export function noteLoginFail(keys: string[]) {
  const now = Date.now();
  if (LOGIN_FAILS.size > 5000) LOGIN_FAILS.clear();       // keep memory bounded
  for (const k of keys) {
    const rec = LOGIN_FAILS.get(k);
    if (!rec || (rec.until && rec.until <= now)) LOGIN_FAILS.set(k, { n: 1, until: now + LOGIN_WINDOW_MS });
    else rec.n += 1;
  }
}



// ------------------------------------------------------- appended from worker.ts (routes slice R3)
export function clearLoginFails(keys: string[]) {
  for (const k of keys) LOGIN_FAILS.delete(k);
}
