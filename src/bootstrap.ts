/**
 * Who is allowed to create the very first account.
 *
 * `/api/auth/setup` exists because a brand-new database has nobody in it, and
 * somebody has to become the owner. It is correctly closed the moment one user
 * exists - but between `wrangler deploy` finishing and the real owner typing
 * their email, the endpoint will make an owner out of whoever asks. The hostname
 * is not a secret: it is in DNS, in certificate transparency logs, and in any
 * link ever shared.
 *
 * So: set `BOOTSTRAP_TOKEN` before the first deploy, and the setup form must
 * carry it. Leave it unset and nothing changes, which keeps every existing
 * deployment and every smoke test that creates a first account working exactly
 * as before.
 *
 * This is a one-time door. Once an owner exists, worker.ts refuses setup on its
 * own and the token stops mattering - it can be deleted after the first login.
 */

export const BOOTSTRAP_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS bootstrap_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    ip TEXT,
    outcome TEXT NOT NULL,
    detail TEXT
  )`,
];

/** True when this deployment requires a token for first-owner setup. */
export function bootstrapProtected(env: { BOOTSTRAP_TOKEN?: string } | undefined): boolean {
  return String(env?.BOOTSTRAP_TOKEN || '').trim().length > 0;
}

/**
 * Constant-time comparison.
 *
 * `a === b` returns at the first differing byte, so the time it takes is a
 * measurement of how much of the token the caller already has. Both sides are
 * hashed to a fixed length first, so the loop below is the same length whatever
 * is passed in.
 */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Whether this setup request carries the right token. */
export async function bootstrapAllowed(
  env: { BOOTSTRAP_TOKEN?: string } | undefined,
  supplied: string,
): Promise<boolean> {
  const expected = String(env?.BOOTSTRAP_TOKEN || '').trim();
  if (!expected) return true;
  const given = String(supplied || '').trim();
  if (!given) return false;
  return safeEqual(given, expected);
}

/**
 * Record that somebody tried. On a fresh deployment this is the only trace a
 * takeover attempt would leave: the audit trail needs a user to attribute an
 * event to, and at this point there are none.
 */
export async function noteBootstrapAttempt(
  db: D1Database,
  outcome: 'allowed' | 'refused' | 'closed',
  ip: string | null,
  detail?: string,
): Promise<void> {
  try {
    await db.batch(BOOTSTRAP_DDL.map((sql) => db.prepare(sql)));
    await db
      .prepare('INSERT INTO bootstrap_attempts (at, ip, outcome, detail) VALUES (?, ?, ?, ?)')
      .bind(new Date().toISOString(), ip, outcome, detail ? String(detail).slice(0, 200) : null)
      .run();
  } catch {
    // Logging must never be the reason a legitimate setup fails.
  }
}
