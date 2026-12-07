/**
 * End a person's sessions when an admin changes what that person may do.
 *
 * A session is a cookie that says "this browser is already signed in as sub X".
 * It is meant to outlive a page reload, so it is deliberately long-lived. The
 * cost of that is a window: if an admin disables an account, drops its role
 * from editor to viewer, removes its super-admin flag, moves it to another
 * department or resets its password, any browser already holding that person's
 * cookie keeps the old access until the cookie expires. For a disabled or
 * demoted account that window is the whole point of the change, undone.
 *
 * `worker.ts` already has `revokeSessionsFor(sub)`, a single
 * `DELETE FROM sessions WHERE sub = ?`. The open question is only whether it is
 * called on every one of those paths. That file is 435 KB and cannot be read in
 * full here to be sure, so rather than guess, this wrapper makes the guarantee
 * from the outside: whatever `worker.ts` does or does not do, a change that
 * lands on a user row ends that user's other sessions.
 *
 * How it decides a change happened: it snapshots the fields that matter before
 * the inner handler runs, lets the handler run, and compares. Only a real move
 * in `active`, `role`, `dept`, `depts`, `dept_admin` or the password hash
 * triggers a sweep, so editing a phone number, a job title or a like signs
 * nobody out.
 *
 * Two safeties:
 *
 *  - The actor's own current session is kept. An admin who edits their own row,
 *    or resets their own password, stays signed in on the device they are using;
 *    their *other* devices are cleared, which is the behaviour a password reset
 *    should have.
 *  - It never fails a request. A sweep that throws is swallowed: the change the
 *    admin made has already succeeded, and the worst case is the same window
 *    that exists today, not a broken save.
 *
 * Cost: two single-row primary-key reads on a user-mutating request, and one
 * DELETE only when access actually changed. User edits are rare admin actions,
 * so this is a handful of D1 reads a day.
 */

export type SweepEnv = { DB: D1Database };

type Snapshot = {
  active: number | null;
  role: string | null;
  dept: string | null;
  depts: string | null;
  dept_admin: number | null;
  pass_hash: string | null;
} | null;

/** The fields whose change should end a person's other sessions. */
async function snapshot(db: D1Database, sub: string): Promise<Snapshot> {
  try {
    return await db
      .prepare('SELECT active, role, dept, depts, dept_admin, pass_hash FROM users WHERE sub = ?')
      .bind(sub)
      .first<Snapshot>();
  } catch {
    // An older database without one of these columns: no snapshot, no sweep.
    return null;
  }
}

function changed(before: Snapshot, after: Snapshot): boolean {
  if (!before || !after) return false;
  return (
    before.active !== after.active
    || before.role !== after.role
    || before.dept !== after.dept
    || before.depts !== after.depts
    || before.dept_admin !== after.dept_admin
    || before.pass_hash !== after.pass_hash
  );
}

/**
 * The hash of the caller's own session cookie, so the sweep can spare it.
 *
 * The cookie value is the raw token; the sessions table stores its SHA-256 in
 * standard base64, the same transform `sha256()` in `auth.ts` uses. Returns
 * null when there is no cookie, in which case every session for the subject is
 * cleared.
 */
async function callerSessionHash(request: Request): Promise<string | null> {
  const cookie = request.headers.get('Cookie') || '';
  let token: string | null = null;
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'ars_session') {
      token = rest.join('=') || null;
      break;
    }
  }
  if (!token) return null;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const bytes = new Uint8Array(digest);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  } catch {
    return null;
  }
}

/** Clear a user's sessions, keeping the caller's own if it is one of them. */
async function revoke(db: D1Database, sub: string, keepHash: string | null): Promise<void> {
  if (keepHash) {
    await db
      .prepare('DELETE FROM sessions WHERE sub = ? AND token_hash != ?')
      .bind(sub, keepHash)
      .run();
  } else {
    await db.prepare('DELETE FROM sessions WHERE sub = ?').bind(sub).run();
  }
}

/**
 * The subject of a user-mutating route, taken from the path.
 *
 * Matches `/api/users/:sub` and the `/api/users/:sub/<action>` routes. Returns
 * null for `/api/users` itself (a create, which has no existing sessions to
 * end) and for anything else.
 */
export function userRouteSubject(method: string, pathname: string): string | null {
  const m = method.toUpperCase();
  if (m !== 'PATCH' && m !== 'PUT' && m !== 'POST' && m !== 'DELETE') return null;
  const match = pathname.match(/^\/api\/users\/([^/]+)(?:\/[^/]+)?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

/**
 * Wrap a user-mutating request so a real change to access ends that user's
 * other sessions.
 */
export async function sweepIfAccessChanged(
  request: Request,
  env: SweepEnv,
  sub: string,
  run: () => Promise<Response>,
): Promise<Response> {
  const before = await snapshot(env.DB, sub);
  const res = await run();

  // Only a change the server accepted can have moved anything.
  if (res.status < 200 || res.status >= 300) return res;
  if (!before) return res;

  try {
    const after = await snapshot(env.DB, sub);
    // A delete removes the row: `after` is null, and any sessions it still has
    // must go regardless of the field comparison.
    const removed = !after;
    if (removed || changed(before, after)) {
      const keep = await callerSessionHash(request);
      await revoke(env.DB, sub, keep);
    }
  } catch {
    // The change already succeeded; a failed sweep is the pre-existing window,
    // never a failed save.
  }
  return res;
}
