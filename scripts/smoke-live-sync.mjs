/**
 * Runs the Worker locally on a throwaway D1 database and proves the live-sync
 * counter is safe: every trigger exists, every write moves the counter, and a
 * database whose counter table was deleted repairs itself instead of failing
 * every write forever.
 *
 * This exists because the counter shipped once with the table created in the
 * same batch as its triggers - a state where any failure leaves 51 triggers
 * pointing at a missing table and the app cannot recover.
 *
 * It runs on Windows, macOS and Linux. That is why it never calls `npx` (a shell
 * shim on Windows, which needs `npx.cmd` + shell quoting) and never uses
 * `process.kill(-pid)` (POSIX process groups do not exist on Windows, so a
 * detached `wrangler dev` would survive and hold the port). Wrangler is started
 * through `node` and its own CLI entry point, and stopped through its tree.
 */
import { spawn, spawnSync } from 'node:child_process';
import { build as esbuild } from 'esbuild';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';

// Wrangler's real entry point. Calling it with the running node binary means no
// shell, no `.cmd` shim and no quoting differences between platforms.
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const CONFIG = 'wrangler.dev.jsonc';

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => {
  failed++;
  console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`);
};

/** Runs one D1 statement against the local database and returns the first row. */
function sql(command) {
  const r = spawnSync(NODE, [WRANGLER, 'd1', 'execute', 'ars-oms-local', '--local', '--config', CONFIG, '--command', command, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    // Windows needs this to resolve the node binary path consistently; it is a
    // no-op on POSIX.
    shell: false,
  });
  const text = String(r.stdout || '');
  // Wrangler prints warnings (sometimes coloured, sometimes containing their own
  // brackets like "[warn]") before the JSON on some platforms, so the payload is
  // located by finding the last '[' that actually starts a parseable array -
  // not the first bracket in the output and not assuming a clean stdout.
  const tryParse = (from) => {
    const start = text.lastIndexOf('[', from);
    if (start === -1) return null;
    try {
      return JSON.parse(text.slice(start));
    } catch {
      return null;
    }
  };
  let parsed = null;
  // Wrangler's --json output is an array of result sets and is the last thing
  // printed, so walk back from the end until a candidate parses.
  for (let at = text.length; at > 0 && !parsed; ) {
    parsed = tryParse(at - 1);
    if (parsed) break;
    at = text.lastIndexOf('[', at - 2);
    if (at === -1) break;
  }
  if (!parsed) {
    return { results: [], error: (text + String(r.stderr || '')).slice(0, 300) };
  }
  return parsed[0] || { results: [] };
}

const firstRow = (command) => sql(command)?.results?.[0];

/** Waits until something answers on the port, or throws. */
async function waitForServer(tries = 90) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return res;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

/**
 * Stops a child and everything it started.
 *
 * `wrangler dev` spawns workerd as a grandchild, and the local server only stops
 * when the whole tree stops. POSIX uses the process group (which is why the
 * child is spawned detached there); Windows has no process groups, so taskkill
 * /T walks the tree instead.
 */
function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

function startServer() {
  return spawn(NODE, [WRANGLER, 'dev', '--config', CONFIG, '--port', String(PORT), '--ip', '127.0.0.1'], {
    cwd: ROOT,
    stdio: 'ignore',
    // A new process group on POSIX so stopTree can kill workerd with it.
    // On Windows a detached child would open its own console window, so it is
    // left attached and taskkill /T does the work.
    detached: !WIN,
  });
}

/** Waits for the port to be free before starting another server on it. */
async function waitForPortFree(seconds = 20) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      await fetch(`${BASE}/healthz`, { signal: AbortSignal.timeout(700) });
    } catch {
      return true; // nothing answered: the port is ours to take
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}
const token = async () => (await call('GET', '/api/revision')).json.token;

let server = null;

try {
  // A throwaway database per run, so the test never depends on leftover state.
  rmSync(join(ROOT, '.wrangler', 'state', 'v3', 'd1'), { recursive: true, force: true });

  server = startServer();
  const health = await waitForServer();
  if (health.status === 200) ok('cold start creates the schema');
  else bad('cold start creates the schema', `HTTP ${health.status}`);

  // An anonymous poll must be refused as unauthenticated, never as a 500 - the
  // old version touched the table before the schema existed and returned 500.
  const anonPoll = await call('GET', '/api/revision');
  if (anonPoll.status === 401) ok('/api/revision answers 401, not 500, before sign-in');
  else bad('/api/revision answers 401, not 500, before sign-in', `HTTP ${anonPoll.status}`);

  const triggers = firstRow(`SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'rev_%'`)?.n;
  // Three triggers per synced table. The document tables joined the list, so the
  // count moves with the schema; what matters is that every table has its three.
  // Three triggers per table the poll watches, and the list grows with the
  // features: it was 17 tables when this test was written. The shape is what
  // matters - exactly three per watched table, none orphaned - so the expected
  // count is read from the list rather than hard-coded a second time.
  // Read the watched-table list as text: no regex, because a regex written
  // through a shell once already turned its escapes into literal backslashes
  // and quietly counted the wrong number.
  const schemaSrc = readFileSync('src/schema.ts', 'utf8');
  const listAt = schemaSrc.indexOf('const REVISION_TABLES = [');
  const listEnd = schemaSrc.indexOf('] as const;', listAt);
  const watched = (schemaSrc.slice(listAt, listEnd).match(/'[a-z_]+'/g) || []).length;
  if (triggers === watched * 3) ok(`${watched * 3} triggers created`, `(${watched} tables x 3)`);
  else bad(`${watched * 3} triggers created`, `got ${triggers}, expected ${watched * 3}`);

  const settings = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Test' });
  if (settings.status === 200) ok('owner account created');
  else bad('owner account created', `HTTP ${settings.status}`);
  // Activity - and the backup it guards - is the Admin login's screen now, so
  // the shop's owner is given it from Access control: the flow the product
  // ships, done the way the screen does it.
  {
    const owner = cookie;
    const ownerSub = (await call('GET', '/api/bootstrap')).json.me.sub;
    await call('POST', '/api/users', { name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', role: 'admin', dept: 'Management', confirm: 'TestPass123!' });
    cookie = '';
    await call('POST', '/api/auth/login', { email: 'rita@ars.test', password: 'AdminPass123!' });
    const ac = cookie;
    const boot = (await call('GET', '/api/bootstrap')).json;
    await call('PUT', '/api/settings', { ...boot.settings,
      accessPeople: { ...(boot.settings.accessPeople || {}),
        [ownerSub]: [...new Set([...(boot.settings.access.owner || []), 'page_activity', 'page_sessions'])] } });
    cookie = owner;
  }

  const firstPoll = await call('GET', '/api/revision');
  if (firstPoll.status === 200) ok('/api/revision works on a fresh database', `token=${firstPoll.json.token}`);
  else bad('/api/revision works on a fresh database', `HTTP ${firstPoll.status} ${JSON.stringify(firstPoll.json)}`);

  const before = await token();
  const order = await call('POST', '/api/orders', { customer: 'Counter Co', conf_date: '2026-11-05' });
  const after = await token();
  if (order.status === 200 && before !== after) ok('order create bumps the counter', `${before} -> ${after}`);
  else bad('order create bumps the counter', `HTTP ${order.status}, ${before} -> ${after}`);

  // A table that reaches the browser but is not in the watched list would leave
  // one person's change invisible to everyone else's tab.
  for (const [label, method, path, body] of [
    ['customer create', 'POST', '/api/customers', { name: 'Cust Co' }],
    ['saved view create', 'POST', '/api/views', { name: 'V', scope: 'orders', filters: {} }],
  ]) {
    const b = await token();
    const res = await call(method, path, body);
    const a = await token();
    if (res.status === 200 && b !== a) ok(`${label} bumps the counter`);
    else bad(`${label} bumps the counter`, `HTTP ${res.status}, ${b} -> ${a}`);
  }

  // Your own row, on a real database.
  //
  // The endpoint is a whitelist: it takes a name and a phone number and nothing
  // else, because a `PATCH /api/me` that honoured `role` would be one typo away
  // from a promotion. The audit row is asserted too - the Activity screen is the
  // answer to "who changed this", and a self-service edit that skipped it would
  // be the one change nobody could trace.
  {
    const renamed = await call('PATCH', '/api/me', { name: 'Test Owner', phone: '+91 90000 00000', role: 'viewer', dept: 'Sales' });
    if (renamed.status === 200 && renamed.json?.user?.name === 'Test Owner') ok('a person can rename themselves');
    else bad('a person can rename themselves', `HTTP ${renamed.status} ${JSON.stringify(renamed.json?.user || renamed.json)}`);
    if (renamed.json?.user?.role === 'owner' && renamed.json?.user?.dept === null) {
      ok('and cannot promote or move themselves through the same request');
    } else {
      bad('and cannot promote or move themselves through the same request',
        `role=${renamed.json?.user?.role} dept=${JSON.stringify(renamed.json?.user?.dept)}`);
    }

    const boot = await call('GET', '/api/bootstrap');
    if (boot.json?.me?.name === 'Test Owner' && boot.json?.me?.phone === '+91 90000 00000') ok('the snapshot carries the new row');
    else bad('the snapshot carries the new row', JSON.stringify(boot.json?.me));

    const trail = await call('GET', '/api/activity?entity=user&limit=10');
    const rows = trail.json?.events || trail.json?.activity || [];
    if (rows.some((e) => /updated their profile/.test(String(e.detail || '')))) ok('and the change is on the activity log');
    else bad('and the change is on the activity log', JSON.stringify(rows.slice(0, 3)));
  }

  // The cursor contract, on a real database.
  //
  // `/api/bootstrap` must hand back the seat the client is in (`seq`), and a poll
  // that names it must come back as a delta with nothing in it. If bootstrap ever
  // stops sending `seq`, the first poll of every page load silently becomes a
  // full snapshot - 2,000 rows instead of one - which is exactly the kind of
  // quiet regression this file exists to catch.
  {
    const boot = await call('GET', '/api/bootstrap');
    const seq = Number(boot.json?.seq);
    const rev = String(boot.json?.revision ?? '');
    if (boot.status === 200 && Number.isFinite(seq) && seq > 0) ok('bootstrap carries the audit head', `seq=${seq} rev=${rev}`);
    else bad('bootstrap carries the audit head', `HTTP ${boot.status} seq=${boot.json?.seq} rev=${boot.json?.revision}`);

    const poll = await call('GET', `/api/delta?rev=${encodeURIComponent(rev)}&seq=${seq}`);
    const keys = Object.keys(poll.json?.changes || {});
    if (poll.status === 200 && poll.json?.note === 'delta' && keys.length === 0) {
      ok('a poll that is up to date is an empty delta, not a snapshot');
    } else {
      bad('a poll that is up to date is an empty delta, not a snapshot',
        `HTTP ${poll.status} note=${poll.json?.note} keys=${keys.join(',')}`);
    }

    // One write must move that head, or every other tab waits for a reload.
    await call('POST', '/api/orders', { customer: 'Cursor Co', conf_date: '2026-11-07' });
    const moved = await call('GET', `/api/delta?rev=${encodeURIComponent(rev)}&seq=${seq}`);
    if (moved.json?.note === 'delta' && Array.isArray(moved.json?.changes?.orders) && moved.json.changes.orders.length) {
      ok('the next poll after a save carries that order', String(moved.json.changes.orders.length));
    } else {
      bad('the next poll after a save carries that order', JSON.stringify(moved.json?.changes || moved.json?.note));
    }
    if (Number(moved.json?.seq) > seq) ok('and the head moved with it', `${seq} -> ${moved.json?.seq}`);
    else bad('and the head moved with it', `still ${moved.json?.seq}`);
  }

  // Now break it on purpose the way a bad migration would, and require recovery.
  //
  // This used to assert a 500 here, because the schema was memoised in a
  // module-level promise: the first request in an isolate built it, and a table
  // dropped afterwards stayed dropped until the next cold start. That cache is
  // gone - it was also the cause of the assistant's "promise was created by a
  // request that has since ended" failure - so the very next request rebuilds
  // the counter table on its own.
  //
  // A damaged database that heals itself on the next request is strictly better
  // than one that needs a restart. The assertion follows the behaviour instead
  // of the other way round.
  sql('DROP TABLE revision');
  const broken = await call('GET', '/api/revision');
  const healedNow = firstRow(`SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='revision'`)?.n === 1;
  if (broken.status === 200 && healedNow) ok('a dropped counter table is rebuilt by the next request');
  else bad('a dropped counter table is rebuilt by the next request', `HTTP ${broken.status}, table back: ${healedNow}`);

  // And a cold start still repairs it, which is what a deploy looks like.
  stopTree(server);
  server = null;
  if (!(await waitForPortFree())) bad('the old server released the port', `port ${PORT} still answering`);

  let repaired = false;
  for (let attempt = 0; attempt < 3 && !repaired; attempt++) {
    server = startServer();
    for (let i = 0; i < 60; i++) {
      try {
        await fetch(`${BASE}/healthz`);
        if (firstRow(`SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='revision'`)?.n === 1) {
          repaired = true;
          break;
        }
      } catch {
        /* still booting */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!repaired) {
      stopTree(server);
      server = null;
      await waitForPortFree();
    }
  }

  if (repaired) {
    const healed = await call('POST', '/api/orders', { customer: 'Healed Co', conf_date: '2026-11-06' });
    if (healed.status === 200) ok('a cold start repairs a deleted counter table');
    else bad('a cold start repairs a deleted counter table', `HTTP ${healed.status} ${JSON.stringify(healed.json).slice(0, 160)}`);
  } else {
    bad('a cold start repairs a deleted counter table', 'the counter table never came back');
  }

  /* ── a password reset with an emailed code ────────────────────────────────
     The whole path, on a real database: the code used once, the old password
     dead, every session gone.

     The code itself is minted here with the app's own hasher rather than read
     out of the mail, because the server never stores it in a readable form -
     which is the point. Inserting a row is exactly what the endpoint does after
     a successful send; everything after that is the real route. */
  {
    const reset = await call('POST', '/api/auth/forgot', { email: 'owner@test.local' });
    if (reset.status === 200 && typeof reset.json?.mail === 'string') {
      ok('asking for a code is answered without revealing whether the address exists', `mail=${reset.json.mail}`);
    } else {
      bad('asking for a code is answered without revealing whether the address exists', `HTTP ${reset.status}`);
    }
    const ghost = await call('POST', '/api/auth/forgot', { email: 'nobody@nowhere.test' });
    if (ghost.status === 200 && typeof ghost.json?.mail === 'string' && ghost.json.mail === reset.json?.mail) {
      ok('and an address that does not exist gets the same reply');
    } else {
      bad('and an address that does not exist gets the same reply', JSON.stringify(ghost.json));
    }

    const me = (await call('GET', '/api/bootstrap')).json?.me || {};
    const auth = await esbuild({
      entryPoints: ['src/auth.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
    });
    const mod = await import('data:text/javascript;base64,' + Buffer.from(auth.outputFiles[0].text).toString('base64'));
    const hash = await mod.hashPassword('123456');
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    sql(`INSERT INTO password_resets (id, sub, code_hash, created_at, expires_at, attempts, used_at)
         VALUES ('pr-test', '${me.sub}', '${hash}', '${now.toISOString()}', '${expires.toISOString()}', 0, NULL)`);

    const wrongCode = await call('POST', '/api/auth/reset', { email: 'owner@test.local', code: '000000', next: 'TestPass456!' });
    if (wrongCode.status === 400) ok('a wrong code is refused');
    else bad('a wrong code is refused', `HTTP ${wrongCode.status}`);

    const weak = await call('POST', '/api/auth/reset', { email: 'owner@test.local', code: '123456', next: 'short' });
    if (weak.status === 400) ok('and a weak new password is refused before the code is spent');
    else bad('and a weak new password is refused before the code is spent', `HTTP ${weak.status}`);

    const done = await call('POST', '/api/auth/reset', { email: 'owner@test.local', code: '123456', next: 'TestPass456!' });
    if (done.status === 200) ok('the right code with a strong password sets it');
    else bad('the right code with a strong password sets it', `HTTP ${done.status} ${JSON.stringify(done.json).slice(0, 160)}`);

    const oldPassword = await call('POST', '/api/auth/login', { email: 'owner@test.local', password: 'TestPass123!' });
    if (oldPassword.status === 401) ok('the old password no longer works');
    else bad('the old password no longer works', `HTTP ${oldPassword.status}`);

    const fresh = await call('POST', '/api/auth/login', { email: 'owner@test.local', password: 'TestPass456!' });
    if (fresh.status === 200) ok('and the new one signs in');
    else bad('and the new one signs in', `HTTP ${fresh.status} ${JSON.stringify(fresh.json).slice(0, 160)}`);

    const used = firstRow(`SELECT used_at FROM password_resets WHERE id = 'pr-test'`);
    if (used && used.used_at) ok('the code is spent after one use');
    else bad('the code is spent after one use', JSON.stringify(used));

    const again = await call('POST', '/api/auth/reset', { email: 'owner@test.local', code: '123456', next: 'TestPass789!' });
    if (again.status === 400) ok('and cannot be replayed');
    else bad('and cannot be replayed', `HTTP ${again.status}`);
  }

  /* ── a person switching their own mail off ────────────────────────────────
     Two halves: the switch really silences them, and it is not silent to the
     admins - an open request appears in Access control and their decision can
     put mail back on. */
  {
    const mine = await call('GET', '/api/me');
    const meSub = mine.json?.me?.sub;
    if (meSub) ok('signed in again after the reset', meSub);
    else bad('signed in again after the reset', JSON.stringify(mine.json).slice(0, 160));

    // Every one of these changes has to move the counter, or the other tabs
    // never hear about it and "live" means "when you reload".
    const revBefore = await token();
    const off = await call('PATCH', '/api/me', { mailOff: true, note: 'I read the dashboard' });
    const revAfter = await token();
    if (revBefore !== revAfter) ok('switching mail off moves the live counter', `${revBefore} -> ${revAfter}`);
    else bad('switching mail off moves the live counter', `${revBefore} -> ${revAfter}`);
    if (off.status === 200 && Number(off.json?.user?.mail_off) === 1) ok('a person can switch their own mail off');
    else bad('a person can switch their own mail off', `HTTP ${off.status} ${JSON.stringify(off.json).slice(0, 160)}`);

    if (off.json?.user?.mail_off_note === 'I read the dashboard') ok('and the reason is kept with it');
    else bad('and the reason is kept with it', String(off.json?.user?.mail_off_note));

    const reqRow = firstRow(`SELECT id, kind, status, note FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail'`);
    if (reqRow && reqRow.status === 'pending') ok('an admin has a request waiting, so it is not silent', JSON.stringify(reqRow).slice(0, 120));
    else bad('an admin has a request waiting, so it is not silent', JSON.stringify(reqRow));

    const event = firstRow(`SELECT action, detail FROM events WHERE entity = 'access' AND action = 'mail-off' ORDER BY id DESC`);
    if (event) ok('and the activity log records it', String(event.detail).slice(0, 80));
    else bad('and the activity log records it');

    const again = await call('PATCH', '/api/me', { mailOff: true, note: 'second time' });
    const dupes = firstRow(`SELECT COUNT(*) n FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail' AND status = 'pending'`)?.n;
    if (again.status === 200 && dupes === 1) ok('asking twice does not stack requests', `pending=${dupes}`);
    else bad('asking twice does not stack requests', `HTTP ${again.status}, pending=${dupes}`);

    const today = await call('GET', '/api/mail/today');
    const row = (today.json?.people || []).find((r) => String(r.sub) === String(meSub));
    if (row && row.status === 'self') ok('the delivery card says it was their own call', JSON.stringify(row).slice(0, 120));
    else bad('the delivery card says it was their own call', JSON.stringify(row));

    const keep = await call('POST', `/api/access-requests/${reqRow?.id}/decision`, { decision: 'approve' });
    const stillOff = firstRow(`SELECT mail_off FROM users WHERE sub = '${meSub}'`)?.mail_off;
    if (keep.status === 200 && Number(stillOff) === 1) ok('an admin can agree: mail stays off');
    else bad('an admin can agree: mail stays off', `HTTP ${keep.status}, mail_off=${stillOff}`);

    const backOn = await call('PATCH', '/api/me', { mailOff: true, note: 'once more' });
    const reopen = firstRow(`SELECT id FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail' AND status = 'pending'`);
    const deny = await call('POST', `/api/access-requests/${reopen?.id}/decision`, { decision: 'deny' });
    const afterDeny = firstRow(`SELECT mail_off FROM users WHERE sub = '${meSub}'`)?.mail_off;
    if (deny.status === 200 && Number(afterDeny) === 0) ok('and an admin can switch it back on', `HTTP ${deny.status}, mail_off=${afterDeny}`);
    else bad('and an admin can switch it back on', `HTTP ${deny.status}, mail_off=${afterDeny}`);

    // Turning it back on yourself closes your own open ask instead of leaving
    // an admin to decide something that no longer applies.
    await call('PATCH', '/api/me', { mailOff: true, note: 'last time' });
    const selfOn = await call('PATCH', '/api/me', { mailOff: false });
    const leftOpen = firstRow(`SELECT COUNT(*) n FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail' AND status = 'pending'`)?.n;
    const withdrawn = firstRow(`SELECT COUNT(*) n FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail' AND status = 'withdrawn'`)?.n;
    if (selfOn.status === 200 && leftOpen === 0 && withdrawn >= 1) ok('and switching it back on yourself withdraws the ask', `open=${leftOpen}, withdrawn=${withdrawn}`);
    else bad('and switching it back on yourself withdraws the ask', `HTTP ${selfOn.status}, open=${leftOpen}, withdrawn=${withdrawn}`);
  }

  /* ── a profile photo ──────────────────────────────────────────────────────
     The picture is stored once and served from its own URL so the browser can
     cache it; the interesting parts are that a browser never gets a stale face
     (ETag on photo_at) and that removing one really deletes the bytes. */
  {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const mine = await call('GET', '/api/me');
    const mySub = mine.json?.me?.sub;

    const revA = await token();
    const put = await call('PATCH', '/api/me', { photo: PNG });
    const revB = await token();
    if (revA !== revB) ok('a new photo moves the live counter too', `${revA} -> ${revB}`);
    else bad('a new photo moves the live counter too', `${revA} -> ${revB}`);
    if (put.status === 200 && put.json?.user?.photo_at) ok('a person can add a photo', String(put.json?.user?.photo_at).slice(0, 19));
    else bad('a person can add a photo', `HTTP ${put.status} ${JSON.stringify(put.json).slice(0, 160)}`);

    const avatar = async (sub, etag) => {
      const res = await fetch(`${BASE}/avatar/${sub}`, {
        headers: { ...(cookie ? { cookie } : {}), ...(etag ? { 'if-none-match': etag } : {}) },
      });
      return res;
    };
    const got = await avatar(mySub);
    const type = got.headers.get('content-type') || '';
    const body = new Uint8Array(await got.arrayBuffer());
    if (got.status === 200 && /^image\/png/.test(type) && body.length > 40) {
      ok('and it is served as a picture, not as JSON', `${type}, ${body.length} bytes`);
    } else {
      bad('and it is served as a picture, not as JSON', `HTTP ${got.status}, ${type}, ${body.length} bytes`);
    }
    if (/immutable/.test(got.headers.get('cache-control') || '')) ok('with a cache header, so six avatars are not six downloads a page');
    else bad('with a cache header, so six avatars are not six downloads a page', String(got.headers.get('cache-control')));

    const etag = got.headers.get('etag');
    const again = await avatar(mySub, etag);
    if (again.status === 304) ok('and an unchanged face is answered 304, not re-sent');
    else bad('and an unchanged face is answered 304, not re-sent', `HTTP ${again.status}`);

    const anon = await fetch(`${BASE}/avatar/${mySub}`);
    if (anon.status === 401) ok('nobody signed out can fetch a face');
    else bad('nobody signed out can fetch a face', `HTTP ${anon.status}`);

    const wrong = await call('PATCH', '/api/me', { photo: 'data:text/html;base64,PHNjcmlwdD4=' });
    if (wrong.status === 400) ok('a file that is not an image is refused');
    else bad('a file that is not an image is refused', `HTTP ${wrong.status}`);

    const huge = await call('PATCH', '/api/me', { photo: 'data:image/png;base64,' + 'A'.repeat(130000) });
    if (huge.status === 400) ok('and so is one too big for an avatar');
    else bad('and so is one too big for an avatar', `HTTP ${huge.status}`);

    const gone = await call('PATCH', '/api/me', { photo: null });
    const after = await avatar(mySub);
    if (gone.status === 200 && !gone.json?.user?.photo_at && after.status === 404) ok('removing it deletes the picture, not just the link');
    else bad('removing it deletes the picture, not just the link', `patch=${gone.status}, GET=${after.status}`);
  }

  /* ── the palette, on the account ──────────────────────────────────────────
     One column, but the point is that it is the account's and not a browser's:
     the row is what a second machine reads. */
  {
    const revL = await token();
    const dark = await call('PATCH', '/api/me', { theme: 'dark' });
    const revD = await token();
    if (revL !== revD) ok('so does a theme change', `${revL} -> ${revD}`);
    else bad('so does a theme change', `${revL} -> ${revD}`);
    if (dark.status === 200 && dark.json?.user?.theme === 'dark') ok('a person can choose the dark palette');
    else bad('a person can choose the dark palette', `HTTP ${dark.status} ${JSON.stringify(dark.json).slice(0, 160)}`);

    const snap = await call('GET', '/api/bootstrap');
    if (snap.json?.me?.theme === 'dark') ok('and it is in the snapshot, so the next machine opens dark');
    else bad('and it is in the snapshot, so the next machine opens dark', String(snap.json?.me?.theme));

    const silly = await call('PATCH', '/api/me', { theme: 'purple' });
    if (silly.status === 400) ok('a palette this app does not have is refused');
    else bad('a palette this app does not have is refused', `HTTP ${silly.status}`);

    const light = await call('PATCH', '/api/me', { theme: 'light' });
    if (light.status === 200 && light.json?.user?.theme === 'light') ok('and it can be set back to light');
    else bad('and it can be set back to light', `HTTP ${light.status}`);
  }

  /* ── switched off by an admin, asked for back ─────────────────────────────
     There are two switches for one mailbox. An admin unticking somebody in
     Settings used to be invisible on that person's own card - it said "on"
     while nothing arrived - and there was no path back except a phone call.
     Now their switch, turned on, files a request and the admin's answer takes
     them off the mute list. */
  {
    const snap = await call('GET', '/api/bootstrap');
    const meSub = snap.json?.me?.sub;
    const settingsNow = snap.json?.settings || {};
    settingsNow.notify = { ...(settingsNow.notify || {}), mailMute: [meSub] };
    const mute = await call('PUT', '/api/settings', settingsNow);
    if (mute.status === 200) ok('an admin can switch a person off in Settings');
    else bad('an admin can switch a person off in Settings', `HTTP ${mute.status} ${JSON.stringify(mute.json).slice(0, 120)}`);

    const today = await call('GET', '/api/mail/today');
    const row = (today.json?.people || []).find((r) => String(r.sub) === String(meSub));
    if (row && row.status === 'muted') ok('the delivery card says the admin did it', JSON.stringify(row).slice(0, 100));
    else bad('the delivery card says the admin did it', JSON.stringify(row));

    const revA = await token();
    const ask = await call('PATCH', '/api/me', { mailOff: false });
    const revB = await token();
    if (ask.status === 200) ok('the person can ask for it back with their own switch');
    else bad('the person can ask for it back with their own switch', `HTTP ${ask.status} ${JSON.stringify(ask.json).slice(0, 120)}`);
    if (revA !== revB) ok('asking moves the live counter', `${revA} -> ${revB}`);
    else bad('asking moves the live counter', `${revA} -> ${revB}`);

    const asked = firstRow(`SELECT id, kind, status, sub FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail-on' AND status = 'pending'`);
    if (asked) ok('and the ask is in Access control', JSON.stringify(asked).slice(0, 100));
    else bad('and the ask is in Access control', JSON.stringify(asked));

    const twice = await call('PATCH', '/api/me', { mailOff: false });
    const asks = firstRow(`SELECT COUNT(*) n FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail-on' AND status = 'pending'`)?.n;
    if (twice.status === 200 && asks === 1) ok('asking twice does not stack asks', `pending=${asks}`);
    else bad('asking twice does not stack asks', `HTTP ${twice.status}, pending=${asks}`);

    const yes = await call('POST', `/api/access-requests/${asked?.id}/decision`, { decision: 'approve' });
    const after = await call('GET', '/api/bootstrap');
    const stillMuted = ((after.json?.settings?.notify?.mailMute) || []).some((x) => String(x) === String(meSub));
    if (yes.status === 200 && !stillMuted) ok('an admin approving takes them off the mute list');
    else bad('an admin approving takes them off the mute list', `HTTP ${yes.status}, muted=${stillMuted}`);

    const delivered = await call('GET', '/api/mail/today');
    const back = (delivered.json?.people || []).find((r) => String(r.sub) === String(meSub));
    if (back && back.status !== 'muted' && back.status !== 'self') ok('and their mail is theirs again', JSON.stringify(back).slice(0, 100));
    else bad('and their mail is theirs again', JSON.stringify(back));

    // And the other direction: switched off by an admin, refused, they ask again.
    settingsNow.notify = { ...(settingsNow.notify || {}), mailMute: [meSub] };
    await call('PUT', '/api/settings', settingsNow);
    await call('PATCH', '/api/me', { mailOff: false });
    const again = firstRow(`SELECT id FROM access_requests WHERE sub = '${meSub}' AND kind = 'mail-on' AND status = 'pending'`);
    const no = await call('POST', `/api/access-requests/${again?.id}/decision`, { decision: 'deny' });
    const still = await call('GET', '/api/bootstrap');
    const keptOff = ((still.json?.settings?.notify?.mailMute) || []).some((x) => String(x) === String(meSub));
    if (no.status === 200 && keptOff) ok('and refusing leaves the mute in place, so the ask was real');
    else bad('and refusing leaves the mute in place, so the ask was real', `HTTP ${no.status}, muted=${keptOff}`);

    // Leave the workspace as the next check expects it.
    settingsNow.notify = { ...(settingsNow.notify || {}), mailMute: [] };
    await call('PUT', '/api/settings', settingsNow);
  }

  /* ── the admin's switch, from the directory ───────────────────────────────
     Users & roles now carries a switch per person, because a "mail off" badge
     that cannot say whose decision it was is not something an admin can act
     on. It has to write the admin's list and only the admin's list: a person
     who switched themselves off is not an admin's to switch back on. */
  {
    const snap = await call('GET', '/api/bootstrap');
    const meSub = snap.json?.me?.sub;

    const revBefore = await token();
    const off = await call('POST', `/api/users/${meSub}/mail`, { on: false });
    const revAfter = await token();
    const mutedNow = ((off.json?.settings?.notify?.mailMute) || []).some((x) => String(x) === String(meSub));
    if (off.status === 200 && mutedNow && off.json?.changed === true) ok('an admin can switch somebody off from the directory');
    else bad('an admin can switch somebody off from the directory', `HTTP ${off.status}, muted=${mutedNow}, changed=${off.json?.changed}`);

    // A settings write inside the request still has to move the counter, or the
    // other tabs keep their old chips until somebody reloads.
    if (revBefore !== revAfter) ok('the switch reaches the other tabs', `${revBefore} -> ${revAfter}`);
    else bad('the switch reaches the other tabs', `${revBefore} -> ${revAfter}`);

    const dir = await call('GET', '/api/mail/today');
    const row = (dir.json?.people || []).find((r) => String(r.sub) === String(meSub));
    if (row && row.status === 'muted') ok('and the delivery card says an admin did it', JSON.stringify(row).slice(0, 90));
    else bad('and the delivery card says an admin did it', JSON.stringify(row));

    const on = await call('POST', `/api/users/${meSub}/mail`, { on: true });
    const stillMuted = ((on.json?.settings?.notify?.mailMute) || []).some((x) => String(x) === String(meSub));
    if (on.status === 200 && !stillMuted && on.json?.changed === true) ok('and switch it back on the same way');
    else bad('and switch it back on the same way', `HTTP ${on.status}, muted=${stillMuted}, changed=${on.json?.changed}`);

    const twice = await call('POST', `/api/users/${meSub}/mail`, { on: true });
    if (twice.status === 200 && twice.json?.changed === false) ok('a second press changes nothing, and says so');
    else bad('a second press changes nothing, and says so', `HTTP ${twice.status}, changed=${twice.json?.changed}`);

    // Their own switch is not the admin's to reverse.
    await call('PATCH', '/api/me', { mailOff: true, note: 'testing' });
    const refuse = await call('POST', `/api/users/${meSub}/mail`, { on: true });
    const rowAfter = firstRow(`SELECT mail_off FROM users WHERE sub = '${meSub}'`);
    const muteAfter = ((await call('GET', '/api/bootstrap')).json?.settings?.notify?.mailMute) || [];
    if (refuse.status === 409 && refuse.json?.error === 'mail_self_off') ok("a person's own off switch cannot be overridden from the directory");
    else bad("a person's own off switch cannot be overridden from the directory", `HTTP ${refuse.status} ${JSON.stringify(refuse.json).slice(0, 90)}`);
    if (String(rowAfter?.mail_off) === '1' && !muteAfter.some((x) => String(x) === String(meSub))) ok('and the refusal touched neither list');
    else bad('and the refusal touched neither list', `mail_off=${rowAfter?.mail_off}, muted=${muteAfter.length}`);

    // Leave it as the next check expects it: on, and not on the mute list.
    await call('PATCH', '/api/me', { mailOff: false });
  }
} catch (e) {
  bad('test harness', String(e?.message || e));
} finally {
  stopTree(server);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nlive-sync counter is safe');
process.exit(0);
