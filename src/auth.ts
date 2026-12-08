// ARS Solartech - email + password auth for a plain Cloudflare deployment.
// Passwords are PBKDF2-SHA256 (WebCrypto), sessions are random opaque tokens
// stored hashed in D1 and sent as an HttpOnly cookie. No third-party identity
// provider, so the app runs entirely inside one Cloudflare account.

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

/** The otpauth:// URI an authenticator app understands, from a scanned QR. */
export function otpauthUrl(secret: string, account: string, issuer = 'ARS Solartech CRM'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** A recovery code: eight characters, read aloud and typed once. */
export function newRecoveryCode(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const raw = base32(bytes).replace(/[01OI]/g, '').slice(0, 8).padEnd(8, 'X');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
