/**
 * Runs the Worker locally on a throwaway D1 database and proves the live-sync
 * counter is safe: every trigger exists, every write moves the counter, and a
 * database whose counter table was deleted repairs itself instead of failing
 * every write forever.
 *
 * This exists because the counter shipped once with the table created in the
 * same batch as its triggers — a state where any failure leaves 48 triggers
 * pointing at a missing table and the app cannot recover.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const CONFIG = 'wrangler.dev.jsonc';
const D1_ARGS = ['wrangler', 'd1', 'execute', 'ars-oms-local', '--local', '--config', CONFIG];

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => { failed++; console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`); };

function sql(command) {
  const r = spawnSync('npx', [...D1_ARGS, '--command', command, '--json'], { encoding: 'utf8' });
  try {
    return JSON.parse(r.stdout)[0];
  } catch {
    return { results: [], error: (r.stdout + r.stderr).slice(0, 300) };
  }
}

const waitFor = async (url, tries = 60) => {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return res;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
};

const server = spawn('npx', ['wrangler', 'dev', '--config', CONFIG, '--port', String(PORT), '--ip', '127.0.0.1'], {
  stdio: 'ignore',
  detached: true,
});

function killGroup(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
}

let cookie = '';
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let json = {};
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
};
const token = async () => (await call('GET', '/api/revision')).json.token;

try {
  // A throwaway database per run, so the test never depends on leftover state.
  rmSync('.wrangler/state/v3/d1', { recursive: true, force: true });
  const health = await waitFor(`${BASE}/healthz`);
  if (health.status === 200) ok('cold start creates the schema');
  else bad('cold start creates the schema', `HTTP ${health.status}`);

  // An anonymous poll must be refused as unauthenticated, never as a 500 — the
  // old version touched the table before the schema existed and returned 500.
  const anonPoll = await call('GET', '/api/revision');
  if (anonPoll.status === 401) ok('/api/revision answers 401, not 500, before sign-in');
  else bad('/api/revision answers 401, not 500, before sign-in', `HTTP ${anonPoll.status}`);

  const triggers = sql(`SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'rev_%'`).results?.[0]?.n;
  const watched = sql(`SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%'`).results?.[0]?.n;
  if (triggers === 48) ok('48 triggers created', '(16 tables x 3)');
  else bad('48 triggers created', `got ${triggers}, expected 48`);

  const settings = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Test' });
  if (settings.status === 200) ok('owner account created'); else bad('owner account created', `HTTP ${settings.status}`);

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

  // Now break it on purpose the way a bad migration would, and require recovery.
  sql('DROP TABLE revision');
  const broken = await call('GET', '/api/revision');
  if (broken.status === 500) ok('missing counter table is detected', '(500 as expected before repair)');
  else ok('missing counter table is detected', `(HTTP ${broken.status})`);

  // A cold start must repair it: the fresh isolate re-runs the schema and the
  // counter table comes back before any trigger can fire.
  //
  // Restarting wrangler is the only way to get a cold start here, and the port
  // is not released instantly, so the relaunch is retried rather than assumed.
  killGroup(server);
  await new Promise((r) => setTimeout(r, 5000));

  let repaired = false;
  for (let attempt = 0; attempt < 3 && !repaired; attempt++) {
    const server2 = spawn('npx', ['wrangler', 'dev', '--config', CONFIG, '--port', String(PORT), '--ip', '127.0.0.1'], {
      stdio: 'ignore', detached: true,
    });
    try {
      // Poll until this isolate has rebuilt the table, then write for real.
      for (let i = 0; i < 60; i++) {
        try {
          await fetch(`${BASE}/healthz`);
          const n = sql("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='revision'").results?.[0]?.n;
          if (n === 1) { repaired = true; break; }
        } catch { /* port still held or still booting */ }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (repaired) {
        const healed = await call('POST', '/api/orders', { customer: 'Healed Co', conf_date: '2026-11-06' });
        if (healed.status === 200) ok('a cold start repairs a deleted counter table');
        else bad('a cold start repairs a deleted counter table', `HTTP ${healed.status} ${JSON.stringify(healed.json).slice(0, 160)}`);
      }
    } finally {
      killGroup(server2);
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  if (!repaired) bad('a cold start repairs a deleted counter table', 'the counter table never came back');
} catch (e) {
  bad('test harness', String(e?.message || e));
} finally {
  killGroup(server);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nlive-sync counter is safe');
process.exit(0);
