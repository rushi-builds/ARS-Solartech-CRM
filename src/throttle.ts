/**
 * Sign-in throttling that survives an isolate being recycled.
 *
 * The first version of this lived in a `Map` inside the Worker module scope
 * (`LOGIN_FAILS` in worker.ts). That is fast and costs no queries, and it stops
 * a loop that hammers one isolate - but Cloudflare runs many isolates and
 * recycles them whenever it likes, so a guessing script that opens a new
 * connection every few seconds keeps meeting a counter that has just been reset
 * to zero. The ceiling of ten was real only for the unlucky attacker who stayed
 * on one isolate.
 *
 * Two things make that worth fixing here rather than leaving it:
 *
 *  - PBKDF2 at 100,000 iterations is deliberately expensive. Workers bill CPU
 *    milliseconds, so an unthrottled login endpoint is a bill as much as it is a
 *    password risk.
 *  - The whole point of a lockout is that it is the same lockout everywhere.
 *
 * The cost is one indexed read and one write per failed attempt, and a single
 * read on a successful one. A correct password is the common case and stays
 * cheap.
 *
 * Deliberately *not* here:
 *
 *  - No lockout of the account itself. Locking by email lets anyone lock a
 *    colleague out by typing their address wrong ten times, which on a shop
 *    floor is a denial of service with no attacker in it. What is held is the
 *    (email, address) pair and the address on its own.
 *  - No cleanup cron. Rows expire by time and are deleted opportunistically on
 *    write, so the table stays small without a second moving part.
 */

/** Window in which failures accumulate. */
const WINDOW_MS = 15 * 60_000;

/** Failures allowed from one address, across all accounts, inside the window. */
const MAX_PER_IP = 20;

/** Failures allowed against one account from one address inside the window. */
const MAX_PER_PAIR = 8;

/** How long a tripped key stays refused after the last failure. */
const LOCK_MS = 15 * 60_000;

/** Stop the table growing without bound if a sweep is ever missed. */
const SWEEP_EVERY = 50;

export const LOGIN_THROTTLE_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS login_attempts (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    PRIMARY KEY (scope, key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_attempts_last ON login_attempts(last_at)`,
];

export type ThrottleVerdict = {
  /** True when the caller must be refused before any password work happens. */
  blocked: boolean;
  /** Whole seconds until the caller may try again. Zero when not blocked. */
  retryAfter: number;
};

type Row = { n: number; first_at: number; last_at: number };

/**
 * A stable, non-reversible key. The email is lower-cased by the caller already;
 * hashing keeps a dump of this table from being a list of who uses the system.
 */
async function keyOf(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 12; i++) hex += out[i].toString(16).padStart(2, '0');
  return hex;
}

function limitFor(scope: string): number {
  return scope === 'ip' ? MAX_PER_IP : MAX_PER_PAIR;
}

/**
 * How long this key must wait. A key is refused once it has reached its limit,
 * and the wait is measured from the newest failure, so a loop that keeps trying
 * keeps extending its own lockout instead of riding out a fixed window.
 */
function waitFor(scope: string, row: Row | null, now: number): number {
  if (!row) return 0;
  if (now - row.first_at > WINDOW_MS && now - row.last_at > LOCK_MS) return 0;
  if (row.n < limitFor(scope)) return 0;
  const until = row.last_at + LOCK_MS;
  return until > now ? Math.ceil((until - now) / 1000) : 0;
}

/**
 * Ask whether this attempt may proceed. Call before verifying the password:
 * the whole point is to refuse before the expensive hash runs.
 *
 * `ip` may be null (a local run has no CF-Connecting-IP); the pair key still
 * applies, so the account is not left unprotected.
 */
export async function checkLogin(
  db: D1Database,
  email: string,
  ip: string | null,
): Promise<ThrottleVerdict> {
  const now = Date.now();
  const keys: [string, string][] = [['pair', await keyOf(`${email}|${ip || 'local'}`)]];
  if (ip) keys.push(['ip', await keyOf(ip)]);

  let retryAfter = 0;
  for (const [scope, key] of keys) {
    const row = await db
      .prepare('SELECT n, first_at, last_at FROM login_attempts WHERE scope = ? AND key = ?')
      .bind(scope, key)
      .first<Row>()
      .catch(() => null);
    retryAfter = Math.max(retryAfter, waitFor(scope, row, now));
  }
  return { blocked: retryAfter > 0, retryAfter };
}

/**
 * Record one wrong password. Counters outside the window restart at one rather
 * than accumulating forever, so a person who mistypes twice a month is never
 * anywhere near a lockout.
 */
export async function noteLoginFailure(
  db: D1Database,
  email: string,
  ip: string | null,
): Promise<void> {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const keys: [string, string][] = [['pair', await keyOf(`${email}|${ip || 'local'}`)]];
  if (ip) keys.push(['ip', await keyOf(ip)]);

  for (const [scope, key] of keys) {
    // One statement, so two requests racing cannot lose a count: the row is
    // inserted if missing, and the update restarts the window when the previous
    // first failure is older than the window.
    await db
      .prepare(
        `INSERT INTO login_attempts (scope, key, n, first_at, last_at)
         VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(scope, key) DO UPDATE SET
           n = CASE WHEN login_attempts.first_at < ? THEN 1 ELSE login_attempts.n + 1 END,
           first_at = CASE WHEN login_attempts.first_at < ? THEN ? ELSE login_attempts.first_at END,
           last_at = ?`,
      )
      .bind(scope, key, now, now, cutoff, cutoff, now, now)
      .run()
      .catch(() => undefined);
  }

  // Opportunistic tidy-up: roughly one run in fifty clears anything that can no
  // longer block anybody. Cheap, and it means no cron for this table.
  if (Math.floor(Math.random() * SWEEP_EVERY) === 0) {
    await db
      .prepare('DELETE FROM login_attempts WHERE last_at < ?')
      .bind(now - Math.max(WINDOW_MS, LOCK_MS) * 2)
      .run()
      .catch(() => undefined);
  }
}

/** A correct password clears the slate for that person and that address. */
export async function clearLoginFailures(
  db: D1Database,
  email: string,
  ip: string | null,
): Promise<void> {
  const keys: [string, string][] = [['pair', await keyOf(`${email}|${ip || 'local'}`)]];
  if (ip) keys.push(['ip', await keyOf(ip)]);
  for (const [scope, key] of keys) {
    await db
      .prepare('DELETE FROM login_attempts WHERE scope = ? AND key = ?')
      .bind(scope, key)
      .run()
      .catch(() => undefined);
  }
}

/** Plain words for the person who is locked out. */
export function throttleMessage(retryAfter: number): string {
  const mins = Math.ceil(retryAfter / 60);
  if (mins <= 1) return 'Too many sign-in attempts. Try again in about a minute.';
  return `Too many sign-in attempts. Try again in about ${mins} minutes.`;
}
