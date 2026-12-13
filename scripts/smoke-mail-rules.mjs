/**
 * Proves the mail rules against the real Worker and a real D1.
 *
 * Everything here was a real bug before it was a test:
 *   · a sweep that finds an alert already written for today skipped the mail
 *     entirely, so a failed send could never be retried;
 *   · an overdue stage was mailed every single morning until it was done;
 *   · two cron runs that overlapped both saw "nothing sent yet" and both
 *     posted - three briefings became twenty-two.
 *
 * Those are invisible in a code review and expensive in real life (the owner's
 * words: nothing spammy, not like a WhatsApp group). This runs the Worker on a
 * scratch database and counts what actually reaches the provider.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

const PORT = 8790;
const MOCK_PORT = 9098;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-mail-'));
const CONFIG = join(state, 'wrangler.mail.jsonc');

const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const log = [];
const note = (s) => { log.push(s); console.log(s); };
const fail = [];
const check = (cond, label) => {
  if (cond) note(`  ok   ${label}`);
  else { fail.push(label); note(`  FAIL ${label}`); }
};

/* ── a provider that records what it is asked to deliver ───────────── */
let delivered = [];
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(body);
      delivered.push({ to: String((j.to || [])[0] || ''), subject: j.subject || '', from: j.from, idem: req.headers['idempotency-key'] || null, replyTo: j.reply_to || null });
    } catch { delivered.push({ to: '', subject: '', from: '', idem: null }); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

/* ── a throwaway Worker pointed at it ──────────────────────────────── */
const base = readFileSync('wrangler.dev.jsonc', 'utf8');
// eslint-disable-next-line no-eval
const cfg = JSON.parse(
  base
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1'),
);
cfg.name = 'ars-mail-smoke';
// The config lives in a temp folder, so every path in it must be absolute or
// wrangler resolves "src/worker.ts" against the wrong directory.
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
// A state folder of its own: the smoke run must never touch the dev database.
cfg.vars = {
  RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`,
  RESEND_API_KEY: 're_smoke',
  // Exactly what `wrangler secret put REPLY_TO` would give the Worker, and no
  // Reply-To in Settings - the deployment OpenCode is about to create.
  REPLY_TO: 'rushi@arssolartech.com',
};
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

// Run from the scratch folder so the dev server persists into the same
// .wrangler/state the d1 commands use. Pointing both at one config but leaving
// the dev server in the repo was enough to make "UPDATE ... SET failed" land in
// a different database than the Worker was reading - the test then "proved" a
// retry bug that did not exist.
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const worker = spawn(
  process.execPath,
  [WRANGLER, 'dev', '--config', CONFIG, '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
  { cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] },
);
let workerLog = '';
worker.stdout.on('data', (d) => { workerLog += d; });
worker.stderr.on('data', (d) => { workerLog += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}

/** Strip the attributes a Set-Cookie header carries but the cookie jar does not. */
const cookieOf = (setCookie) => (setCookie || '').split(';')[0];

async function waitUp() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('worker never came up:\n' + workerLog.slice(-2000));
}

const JSONH = { 'content-type': 'application/json' };
/**
 * A date in the shop's own calendar, not the server's.
 *
 * Everything the app calls "today" is Asia/Kolkata now: at 00:30 IST the Worker
 * is still on yesterday in UTC, and a fixture built from `new Date()` would be
 * one day out for five and a half hours every night - seeding a due date that
 * the running app reads as tomorrow.
 */
const shopDay = (n = 0) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const overnight = shopDay;

try {
  await waitUp();

  /* seed: an owner, one designer, two orders - one late, one fine */
  const setup = await api('/api/auth/setup', {
    method: 'POST',
    headers: JSONH,
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }),
  });
  const cookie = cookieOf(setup.setCookie);
  check(setup.status === 200 && cookie.startsWith('ars_session='), 'owner account created and signed in');

  const mkUser = (name, role, dept, email) => api('/api/users', {
    method: 'POST', headers: JSONH,
    body: JSON.stringify({ name, role, dept, email, password: 'Passw0rd!aa' }),
  }, cookie).then((r) => r.json).then((j) => j.user); // {ok, user} - not the user itself
  const ravi = await mkUser('Ravi Deshmukh', 'editor', 'Design', 'ravi@arssolartech.com');
  await mkUser('Suresh Patil', 'editor', 'Production', 'suresh@arssolartech.com');

  const order = async (cust, mt, due) => api('/api/orders', {
    method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: cust, mt, due_date: due, conf_date: overnight(-30) }),
  }, cookie).then((r) => r.json);
  await order('Sunrise Solar', 8, overnight(30));
  await order('Greenfield Infra', 3, overnight(60));
  // make the first order's Design step Ravi's and leave it late
  await api('/api/orders/ARS-2627-001/stages/sal', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  await api('/api/orders/ARS-2627-001/stages/des/assign', {
    method: 'POST', headers: JSONH, body: JSON.stringify({ sub: ravi.sub }),
  }, cookie);
  // Give the owner and the Production person something of their own. Without
  // this, only Ravi has work and the "nothing to read, no mail" rule skips the
  // other two - which is correct behaviour and is covered by
  // smoke-mail-recipients, but it would make the rationing rules below
  // untestable because there would be nothing to ration.
  await api('/api/orders/ARS-2627-002/stages/sal', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  await api('/api/orders/ARS-2627-002/stages/des/assign', {
    method: 'POST', headers: JSONH, body: JSON.stringify({ sub: ravi.sub }),
  }, cookie);

  const boot = await api('/api/bootstrap', {}, cookie);
  const settings = boot.json.settings;
  settings.notify = {
    ...settings.notify,
    email: true, urgent: true, digest: true,
    // Every weekday, because this file is about rationing rules, not about
    // which day the owner wants the briefing. Left at the product default the
    // whole file fails on a Sunday - and it took a red CI run on a Sunday to
    // notice that the test, not the product, was wrong.
    digestDays: [true, true, true, true, true, true, true],
    digestAt: '00:00', tz: 'UTC',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in', replyTo: '',
    leadership: ['owner', 'admin', 'manager'],
    // This file is about rationing *rules*, not the daily ceiling (which has
    // its own test). Left at the default 3, the three briefings alone fill the
    // day and no alert can be exercised.
    mailLimit: 0,
  };
  await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, cookie);

  /* ── 1. the digest reaches each person exactly once ─────────────── */
  delivered = [];
  // Only people with something to read are mailed, and Suresh has nothing -
  // Production holds no order. That rule has its own test
  // (smoke-mail-recipients); here the point is the rationing, so the number
  // asserted is "one briefing each for the people who have work", plus the one
  // first-ever briefing a person who has never had mail always gets.
  const d1 = await api('/api/digest/cron', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(d1.json?.sent === 3, `digest went to the two people with work plus one first briefing (sent ${d1.json?.sent})`);
  check(delivered.length === 3, `provider received exactly 3 messages (got ${delivered.length})`);
  check(d1.json?.quiet === 0 && d1.json?.firsts === 1,
    `and the quiet person got a first briefing instead of being skipped (quiet ${d1.json?.quiet}, firsts ${d1.json?.firsts})`);
  // The briefing now goes out as the noreply mailbox on the verified domain,
  // and only the alerts use the alerts mailbox. Both are asserted, here and in
  // the section that sends an alert, so the split cannot silently collapse.
  check(delivered.every((m) => m.from === 'ARS Solartech <noreply@arssolartech.co.in>'),
    'the briefing comes from the noreply mailbox on the verified domain',
    delivered[0] && delivered[0].from);
  check(delivered.every((m) => m.idem && m.idem.startsWith('digest:')), 'each digest carries an idempotency key');
  check(new Set(delivered.map((m) => m.to)).size === delivered.length, 'no address got two copies');
  check(delivered.every((m) => m.replyTo === 'rushi@arssolartech.com'),
    'a reply goes to the REPLY_TO secret even with nothing set in Settings');

  /* ── 2. a second run the same day is silent ─────────────────────── */
  delivered = [];
  const d2 = await api('/api/digest/cron', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(d2.json?.sent === 0, 'second run sends nothing');
  check(delivered.length === 0, 'provider was not called again');

  /* ── 3. overlapping runs cannot double-send ─────────────────────── */
  // fresh day: clear today's claims, then fire six at once
  const dbCmd = (sql) => new Promise((resolve) => {
    const p = spawn(process.execPath, [WRANGLER, 'd1', 'execute', cfg.d1_databases[0].database_name,
      '--local', '--config', CONFIG, '--persist-to', join(state, '.wrangler/state'), '--command', sql],
    { cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', () => resolve(out));
  });
  await dbCmd('DELETE FROM mail_log');
  delivered = [];
  await Promise.all(Array.from({ length: 6 }, () =>
    api('/api/digest/cron', { method: 'POST', headers: JSONH, body: '{}' }, cookie)));
  check(delivered.length === 3, `six simultaneous runs still sent one mail each, not six (got ${delivered.length})`);

  /* ── 3b. nothing urgent before the day's briefing ───────────────
     One morning mail. While the briefing has not gone out yet, the sweep must
     not post an "Overdue" note about a step the briefing is about to list.  */
  await dbCmd('DELETE FROM mail_log');
  await dbCmd('DELETE FROM alerts');
  delivered = [];
  const early = await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(early.json?.urgentMail === 0, `no urgent mail before the briefing (sent ${early.json?.urgentMail})`);

  /* ── 4. one overdue mail, and it is not repeated the same day ─────
     The rule is that the briefing comes first: while it is the day's first
     mail, a separate overdue mail would be the second envelope about the same
     late step. So the briefing is sent, and only then is the sweep asked.   */
  await dbCmd('DELETE FROM mail_log');
  await dbCmd('DELETE FROM alerts');
  await api('/api/digest/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  delivered = [];
  await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  const urgent = delivered.filter((m) => /^Overdue/.test(m.subject));
  // One mail per person per late fact - not per person. Two different orders
  // can both be late at the same step, and those are two separate facts. The
  // thing that must never happen is the same order mailed twice.
  const facts = urgent.map((m) => m.to + '|' + m.subject);
  check(urgent.length >= 1 && new Set(facts).size === urgent.length,
    `one overdue mail per late fact, no duplicates (${urgent.length} mails, ${new Set(facts).size} distinct)`);
  check(urgent.every((m) => m.from === 'ARS Solartech Alerts <alerts@arssolartech.co.in>'),
    'and an alert says so in the From line', urgent[0] && urgent[0].from);
  check(urgent.every((m) => m.replyTo), 'and every alert still carries a Reply-To');
  check(urgent.some((m) => m.to === 'ravi@arssolartech.com'), 'the person who owns the step is told');
  check(/^Overdue \d+ days: Sunrise Solar$/.test(urgent[0]?.subject || ''), `the subject says how late it is (${urgent[0]?.subject})`);

  delivered = [];
  await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(delivered.filter((m) => /^Overdue/.test(m.subject)).length === 0, 'running the sweep again changes nothing');

  /* ── 5. a failed send is retried, not swallowed ─────────────────── */
  await dbCmd("UPDATE mail_log SET status = 'failed' WHERE kind LIKE 'urgent:%'");
  delivered = [];
  const retry = await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  void retry;
  check(retry.json?.urgentMail === 2, `a failed urgent mail is retried on the next sweep (sent ${retry.json?.urgentMail})`);

  /* ── 6. the reminder window: per stage, in hours ──────────────────
     A late step used to be chased once a week, fixed. Settings -> Planning now
     sets the window per stage (four hours by default), so the ledger is asked
     in hours: inside the window nothing goes out, outside it one more does. */
  const hoursAgo = (n) => new Date(Date.now() - n * 3600000).toISOString();
  await dbCmd(`UPDATE mail_log SET sent_at = '${hoursAgo(1)}' WHERE kind LIKE 'urgent:%'`);
  delivered = [];
  await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(delivered.filter((m) => /^Overdue/.test(m.subject)).length === 0,
    'no reminder inside the stage window');

  const yesterday = (n) => shopDay(-n);
  await dbCmd(`UPDATE mail_log SET sent_at = '${hoursAgo(6)}', day = '${yesterday(1)}' WHERE kind LIKE 'urgent:%'`);
  const again = await api('/api/alerts/run', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  check(again.json?.urgentMail === 2, `a reminder goes out once the window has passed (sent ${again.json?.urgentMail})`);

  /* ── 7. the preview never sends, and scopes correctly ──────────── */
  delivered = [];
  const preview = await api('/api/digest/preview?format=text', {}, cookie);
  check(delivered.length === 0, 'preview sends no mail');
  check(/Good morning/.test(preview.text), 'preview returns the real thing');
  const scoped = await api(`/api/digest/preview?sub=${ravi.sub}&format=text`, {}, cookie);
  // The department board prints its own heading, so the heading is the honest
  // signal - a stray word elsewhere in the mail would fool a looser match.
  const designBoard = /DESIGN\s+-\s+OPEN WORK/.test(scoped.text);
  const prodBoard = /PRODUCTION\s+-\s+OPEN WORK/.test(scoped.text);
  check(designBoard && !prodBoard, `a designer sees their own department only (design ${designBoard}, production ${prodBoard})\n${scoped.text.slice(0, 400)}`);
  const forbidden = await api(`/api/digest/preview?sub=${ravi.sub}&format=text`, {}, '');
  check(forbidden.status === 401 || forbidden.status === 403, 'preview of someone else needs the users power');
} catch (e) {
  fail.push('threw: ' + e.message);
  note('  FAIL threw: ' + e.message);
} finally {
  stop();
  console.log(fail.length ? `\n${fail.length} check(s) failed\n${workerLog.slice(-1500)}` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
}
