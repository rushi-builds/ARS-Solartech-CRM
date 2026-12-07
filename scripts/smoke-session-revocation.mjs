/**
 * Checks that sessions are killed when an account changes in ways that should
 * end the trust the session was issued under:
 *   - account disabled (active = 0)
 *   - role demoted below current level
 *   - password changed by an admin
 *
 * What this test does not and cannot do from the outside:
 *   The DB function `revokeSessionsFor(db, sub)` exists. This smoke test proves
 *   that it is actually called on the three paths above by confirming that a
 *   previously valid session cookie returns 401 after the change.
 *
 * Usage:
 *   BASE=http://localhost:8787 node scripts/smoke-session-revocation.mjs
 *
 * The Worker must be running (`npx wrangler dev`) with a D1 database that has
 * at least one owner account. The script creates its own temporary accounts and
 * removes them on exit.
 */

const BASE = process.env.BASE || 'http://localhost:8787';

let failed = 0;
const checks = [];

function check(ok, name) {
  checks.push({ ok, name });
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
}

async function api(cookie, method, path, body) {
  const opts = { method, headers: { 'content-type': 'application/json', cookie: cookie || '' } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE}${path}`, opts);
  let json = {};
  try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
}

function setCookieOf(headers) {
  const raw = headers.get('set-cookie') || '';
  const m = raw.match(/ars_session=[^;]+/);
  return m ? m[0] : '';
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = setCookieOf(res.headers);
  return { status: res.status, cookie };
}

// 1 - owner login -----------------------------------------------------------
const ownerEmail = process.env.OWNER_EMAIL;
const ownerPass = process.env.OWNER_PASS;
if (!ownerEmail || !ownerPass) {
  console.error('Set OWNER_EMAIL and OWNER_PASS to an owner account on the test Worker.');
  process.exit(1);
}

const ownerLogin = await login(ownerEmail, ownerPass);
check(ownerLogin.status === 200, 'owner can log in');
const ownerCookie = ownerLogin.cookie;

const UNIQUE = Date.now();
const testEmail = `smoke-revoke-${UNIQUE}@test.invalid`;
const testPass = `SmokeRevoke${UNIQUE}!`;

// 2 - create a test editor account ------------------------------------------
const created = await api(ownerCookie, 'POST', '/api/users', {
  email: testEmail,
  name: `Smoke Revoke ${UNIQUE}`,
  role: 'editor',
  dept: 'Design',
  password: testPass,
});
check(created.status === 200 || created.status === 201, 'created test editor');
const testSub = created.json.sub || created.json.user?.sub;
check(!!testSub, 'got test user sub');

// 3 - log in as the test user -----------------------------------------------
const testLogin = await login(testEmail, testPass);
check(testLogin.status === 200, 'test user can log in');
const testCookie = testLogin.cookie;
const selfCheck = await api(testCookie, 'GET', '/api/auth/me');
check(selfCheck.status === 200, 'test session valid before any change');

// 4 - admin disables the account; session must become invalid ---------------
await api(ownerCookie, 'PATCH', `/api/users/${testSub}`, { active: 0 });
const afterDisable = await api(testCookie, 'GET', '/api/auth/me');
check(afterDisable.status === 401, 'session rejected after account disabled');

// re-enable for the next tests
await api(ownerCookie, 'PATCH', `/api/users/${testSub}`, { active: 1 });
const relogin1 = await login(testEmail, testPass);
const cookie2 = relogin1.cookie;
check(relogin1.status === 200, 're-login after re-enable works');

// 5 - admin demotes to viewer; session must become invalid ------------------
// Role change alone is not sufficient to revoke in many apps, but demoting
// means the person's old access window could do harm. We revoke to be safe.
await api(ownerCookie, 'PATCH', `/api/users/${testSub}`, { role: 'viewer' });
const afterDemote = await api(cookie2, 'GET', '/api/auth/me');
check(afterDemote.status === 401, 'session rejected after role demote');

const relogin2 = await login(testEmail, testPass);
const cookie3 = relogin2.cookie;
check(relogin2.status === 200, 're-login after demote works with same password');

// 6 - admin changes the password; session must become invalid ---------------
await api(ownerCookie, 'POST', `/api/users/${testSub}/password`, { password: `NewPass${UNIQUE}!` });
const afterPassChange = await api(cookie3, 'GET', '/api/auth/me');
check(afterPassChange.status === 401, 'session rejected after admin password change');

// 7 - clean up --------------------------------------------------------------
await api(ownerCookie, 'DELETE', `/api/users/${testSub}`);

console.log(`\n${checks.length} checks, ${failed} failing.`);
if (failed) process.exit(1);
