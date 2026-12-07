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
 * Set `BOOTSTRAP_TOKEN` before the first deploy, and the setup request must
 * carry it. Leave it unset and nothing changes, which keeps every existing
 * deployment and smoke test working exactly as before.
 */

export const BOOTSTRAP_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS bootstrap_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    ip TEXT,
    outcome TEXT NOT NULL
  )`,
];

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

export async function noteBootstrapAttempt(
  db: D1Database,
  outcome: 'allowed' | 'refused',
  ip: string | null,
): Promise<void> {
  try {
    await db.batch(BOOTSTRAP_DDL.map((sql) => db.prepare(sql)));
    await db
      .prepare('INSERT INTO bootstrap_attempts (at, ip, outcome) VALUES (?, ?, ?)')
      .bind(new Date().toISOString(), ip, outcome)
      .run();
  } catch {
    // Logging must never be the reason a legitimate setup fails.
  }
}
