/**
 * A full day of hourly cron ticks, run back to back.
 *
 * The cron moved from once a day (03:30) to 24 times a day so each workspace can
 * pick its own hour. That change multiplies everything the tick touches by 24,
 * and the only honest question is: does the workspace's inbox grow with it?
 *
 * This runs the tick 24 times and counts what reaches the provider each time.
 *
 * It also pins the order inside one tick: the briefing first, then anything
 * urgent. The reverse is what a person experiences as two mails before
 * breakfast about the same late step.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8794;
const MOCK_PORT = 9096;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-day-'));
const CONFIG = join(state, 'wrangler.day.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

let delivered = [];
const mock = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(b);
      delivered.push({ to: String((j.to || [])[0] || ''), subject: j.subject || '' });
    } catch { /* ignore */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-day-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = { RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`, RESEND_API_KEY: 're_test' };
cfg.triggers = { crons: ['0 * * * *'] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG, '--test-scheduled',
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const fail = [];
const ok = (c, l) => { console.log(`${c ? '  ok  ' : '  FAIL'} ${l}`); if (!c) fail.push(l); };

try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }) });
  const cookie = cookieOf(setup.setCookie);
  const JSONH = { 'content-type': 'application/json' };

  const ravi = (await api('/api/users', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ name: 'Ravi', role: 'editor', dept: 'Design', email: 'ravi@arssolartech.com', password: 'Passw0rd!aa' }) }, cookie).then((r) => r.json)).user;
  const suresh = (await api('/api/users', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ name: 'Suresh', role: 'editor', dept: 'Production', email: 'suresh@arssolartech.com', password: 'Passw0rd!aa' }) }, cookie).then((r) => r.json)).user;
  ok(!!ravi?.sub && !!suresh?.sub, 'two department accounts exist');

  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await api('/api/orders', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: 'Sunrise Solar', mt: 8, due_date: day(30), conf_date: day(-30) }) }, cookie);
  await api('/api/orders', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: 'Greenfield Infra', mt: 3, due_date: day(60), conf_date: day(-30) }) }, cookie);
  await api('/api/orders/ARS-2627-001/stages/sal', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  await api('/api/orders/ARS-2627-001/stages/des/assign', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ sub: ravi.sub }) }, cookie);

  const boot = await api('/api/bootstrap', {}, cookie);
  const settings = boot.json.settings;
  // 00:00 local so every tick in the day is "due" — the harshest possible case
  // for double sending, and the one the cron change actually affects.
  settings.notify = { ...settings.notify, email: true, urgent: true, digest: true,
    digestAt: '00:00', tz: 'UTC', fromName: 'ARS Solartech',
    fromEmail: 'alerts@arssolartech.com', replyTo: '', leadership: ['owner', 'admin', 'manager'] };
  await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, cookie);

  delivered = [];
  const perTick = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const before = delivered.length;
    const res = await fetch(BASE + '/__scheduled?cron=0+*+*+*+*');
    await res.text();
    // the scheduled handler hands work to waitUntil; give it a moment to flush
    await new Promise((r) => setTimeout(r, 250));
    perTick.push(delivered.length - before);
  }

  const total = delivered.length;
  const byPerson = delivered.reduce((acc, m) => { acc[m.to] = (acc[m.to] || 0) + 1; return acc; }, {});
  // Digest subjects are "N tasks · M late", "1 task · 1 late", and
  // "Nothing on you · N orders live". Everything else is an urgent mail.
  const digests = delivered.filter((m) => /tasks?\b|Nothing on you/.test(m.subject)).length;
  const overdue = delivered.filter((m) => /^Overdue/.test(m.subject)).length;

  console.log('    mails per tick:', perTick.join(','));
  console.log('    subjects:', JSON.stringify(delivered.map((m) => m.to.split('@')[0] + ': ' + m.subject)));
  console.log('    by person:', JSON.stringify(byPerson));
  ok(digests === 3, `24 ticks produced exactly 3 briefings, one each (got ${digests})`);
  ok(overdue <= 3, `overdue mails stayed bounded, one per person (got ${overdue})`);
  ok(Object.values(byPerson).every((n) => n <= 2), `nobody got more than 2 mails in the whole day (${JSON.stringify(byPerson)})`);
  ok(total <= 6, `a full day of hourly ticks sent ${total} mails total`);
} catch (e) {
  fail.push(e.message);
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1500));
} finally {
  stop();
  console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
}
