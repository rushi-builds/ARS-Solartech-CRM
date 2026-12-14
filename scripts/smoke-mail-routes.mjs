/**
 * Who each kind of mail comes from, and who gets the one about the system.
 *
 * Two things were wrong before this: the senders were string literals inside the
 * cron (so Settings showed an address that nothing read), and nothing at all
 * ever reached the people who run the workspace - a refused mail, a pending
 * access request, an unassigned step and a record that cannot print were all
 * invisible until somebody went looking.
 *
 * This runs the real Worker against a scratch database and a mock provider, and
 * checks the From and Reply-To headers the provider actually receives, not the
 * ones the code intended.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8796;
const MOCK_PORT = 9103;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-routes-'));
const CONFIG = join(state, 'wrangler.routes.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { fails.push(label); console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

let delivered = [];
const mock = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(b);
      delivered.push({
        to: String((j.to || [])[0] || ''), from: j.from || '', replyTo: j.reply_to || j.replyTo || '',
        subject: j.subject || '', html: j.html || '', text: j.text || '',
      });
    } catch { /* ignore */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-routes-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = { RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`, RESEND_API_KEY: 're_test' };
cfg.triggers = { crons: ['*/5 * * * *'] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG, '--test-scheduled',
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

const JSONH = { 'content-type': 'application/json' };
const cookieOf = (sc) => (sc || '').split(';')[0];

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, { ...opts, headers: { ...JSONH, ...(cookie ? { cookie } : {}), ...(opts.headers || {}) } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, cookie: cookieOf(res.headers.get('set-cookie') || '') };
}

async function tick() {
  const before = delivered.length;
  await (await fetch(BASE + '/__scheduled?cron=*/5+*+*+*+*')).text();
  await new Promise((r) => setTimeout(r, 400));
  return delivered.slice(before);
}

try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  // Image proxies fetch without a login cookie. Verify the actual public asset,
  // not just the path written into the HTML (the SPA also returns 200 for 404s).
  const logo = await fetch(BASE + '/mail-logo.png');
  const bytes = Buffer.from(await logo.arrayBuffer());
  ok(logo.status === 200 && /^image\/png/i.test(logo.headers.get('content-type') || '') &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'the logo is a real publicly accessible PNG without a login');

  const setup = await api('/api/auth/setup', {
    method: 'POST', body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  const owner = setup.cookie;

  // A second admin who must be written to, and two people who must not be.
  for (const [name, email, role, dept] of [
    ['Ops Admin', 'admin@ars.test', 'admin', 'Dispatch'],
    ['Floor Manager', 'manager@ars.test', 'manager', 'Production'],
    ['Design Editor', 'design@ars.test', 'editor', 'Design'],
  ]) {
    await api('/api/users', {
      // `confirm` is the owner's own password: creating an admin (or a super
      // admin) is a promotion, and the server asks for it every time.
      method: 'POST', body: JSON.stringify({ name, email, password: 'Passw0rd!aa', role, dept, confirm: 'OwnerPass123!' }),
    }, owner);
  }

  // The mail server is the Admin login's now, so the tab - and these saves - are
  // the admin's. The owner still runs the shop; the admin runs the plumbing.
  const ac = (await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'admin@ars.test', password: 'Passw0rd!aa' }),
  })).cookie;

  await api('/api/customers', {
    method: 'POST', body: JSON.stringify({ name: 'ECG Solar', state: 'Maharashtra', email: 'buy@ecg.test' }),
  }, owner);
  await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customer: 'ECG Solar', project: 'Roof', mt: 10, rate: 62000, gst: 18, conf_date: '2026-11-01', due_date: '2026-11-10' }),
  }, owner);

  const boot = await api('/api/bootstrap', {}, owner);
  const settings = boot.json.settings;
  // The clock the briefing is scheduled against is the configured zone (UTC
  // here), but the weekday a saved line belongs to is the shop's day - the same
  // one the app files "today" under. Between 00:00 and 05:30 IST those are two
  // different weekdays, and the fixture used to pick the server's.
  const nowHHMM = new Date().toISOString().slice(11, 16);
  const today = new Date(Date.now() + 5.5 * 3600000).getUTCDay();
  const otherDay = (today + 3) % 7;
  settings.notify = {
    ...settings.notify,
    email: true, digest: true, urgent: true, adminReport: true,
    digestDays: [true, true, true, true, true, true, true],
    digestAt: nowHHMM, adminReportAt: '', tz: 'UTC',
    digestOnlyWithWork: false,
    routes: {
      briefing: { from: 'briefing@arssolartech.co.in', replyTo: 'replies@arssolartech.co.in' },
      alert: { from: 'alerts@arssolartech.co.in', replyTo: '' },
      admin: { from: 'admin@arssolartech.co.in', replyTo: '' },
      accounts: { from: 'accounts@arssolartech.co.in', replyTo: '' },
    },
    notices: [
      { id: 'nToday', text: 'Stock count at 4pm today, ground floor.', days: [today], on: true },
      { id: 'nOther', text: 'This line is for another day and must not appear.', days: [otherDay], on: true },
    ],
    noticeAuto: false,
  };
  const saved = await api('/api/settings', { method: 'PUT', body: JSON.stringify(settings) }, ac);
  ok(saved.status === 200, 'the routing table saves');

  const back = (await api('/api/bootstrap', {}, owner)).json.settings.notify;
  ok(back.routes.briefing.from === 'briefing@arssolartech.co.in', 'and reads back as typed', back.routes.briefing.from);

  console.log('\na bad sender is refused by the field, not saved');
  const badSave = await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ ...settings, notify: { ...settings.notify, routes: { ...settings.notify.routes, admin: { from: 'not-an-address', replyTo: '' } } } }),
  }, ac);
  const afterBad = (await api('/api/bootstrap', {}, owner)).json.settings.notify;
  ok(badSave.status === 200 && afterBad.routes.admin.from === 'admin@arssolartech.co.in',
    'an unparseable address falls back to the default', afterBad.routes.admin.from);

  // put the good table back
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ ...settings, notify: settings.notify }) }, ac);

  console.log('\ntwo cards, one object: neither save can undo the other');
  // The Mail tab owns the delivery settings and the late numbers; the Planning
  // tab owns the plan. Each posts only its own keys. A save that posted the
  // whole settings object back was one value written from two places - and the
  // second writer, holding a copy from before the first, put the old number back.
  // The mail fields used here are the ones that do not decide when this run's
  // briefing goes out: touching the dispatch time would race the minute the test
  // is standing in.
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ notify: { ...settings.notify, mailLimit: 5 }, stageSla: { des: { days: 2, mailEvery: 12 } } }),
  }, ac);
  const afterMail = (await api('/api/bootstrap', {}, owner)).json.settings;
  ok(afterMail.notify.mailLimit === 5, 'a mail save keeps what it was given', String(afterMail.notify.mailLimit));
  ok(afterMail.stageSla.des?.mailEvery === 12, 'and the late numbers', JSON.stringify(afterMail.stageSla.des));
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ dur: { ...afterMail.dur, des: 9 }, cap: 11, tight: 4, off: [0], holidays: [], assign: {} }),
  }, ac);
  const afterPlan = (await api('/api/bootstrap', {}, owner)).json.settings;
  ok(afterPlan.dur.des === 9, 'a planning save writes the plan', String(afterPlan.dur.des));
  ok(afterPlan.notify.mailLimit === 5, 'and leaves the mail settings alone', String(afterPlan.notify.mailLimit));
  ok(afterPlan.notify.digestAt === nowHHMM, 'including the dispatch time it never showed', afterPlan.notify.digestAt);
  ok(afterPlan.stageSla.des?.mailEvery === 12, 'and the late numbers alone', String(afterPlan.stageSla.des?.mailEvery));
  ok(afterPlan.notify.routes.briefing.from === 'briefing@arssolartech.co.in',
    'and the sending addresses alone', afterPlan.notify.routes.briefing.from);
  // Back to the limit the rest of this file was written against.
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ notify: { ...afterPlan.notify, mailLimit: 3 } }),
  }, ac);

  delivered = [];
  const first = await tick();
  const briefings = first.filter((m) => /task|on the board|Nothing on you|orders live|briefing/i.test(m.subject));
  const admins = first.filter((m) => /^System report/.test(m.subject));

  console.log('\nthe briefing comes from the address set for it');
  const one = briefings[0];
  ok(!!one, 'a briefing went out', `${first.length} mails`);
  ok(one && one.from === 'ARS Solartech <briefing@arssolartech.co.in>', 'from the briefing address', one && one.from);
  ok(one && one.replyTo === 'replies@arssolartech.co.in', 'with the reply-to set for that stream', one && one.replyTo);
  ok(one && one.html.includes('<img src="https://cloud.arssolartech.co.in/mail-logo.png"'), 'the provider receives the real logo image');

  console.log('\nthe admin report goes to the admin, and not the owner');
  // The admin runs the workspace; the owner runs the company. A report about
  // logins and refused mail is the admin's mail, and putting it in the owner's
  // inbox is how the owner learns to filter the mail that also carries his
  // order alerts.
  ok(admins.length === 1, 'exactly one person was written to', String(admins.length));
  ok(admins.every((m) => m.to === 'admin@ars.test'), 'the admin, not the owner',
    admins.map((m) => m.to).join(', '));
  ok(!admins.some((m) => m.to === 'owner@ars.test'), 'the owner got no system report');
  ok(!first.some((m) => (m.to === 'manager@ars.test' || m.to === 'design@ars.test') && /^System report/.test(m.subject)),
    'the manager and the editor got no system mail');
  ok(admins[0] && admins[0].from === 'ARS Solartech Admin <admin@arssolartech.co.in>', 'from the admin address', admins[0] && admins[0].from);
  ok(admins[0] && /Sign-ins/i.test(admins[0].html), 'it reports sign-ins');
  ok(admins[0] && /Waiting on you/i.test(admins[0].html), 'access requests');
  ok(admins[0] && /At risk/i.test(admins[0].html), 'late and unassigned steps');
  ok(admins[0] && /Gaps/i.test(admins[0].html), 'records that cannot print');
  ok(admins[0] && /Cloudflare dashboard/i.test(admins[0].html), 'and says where plan usage lives');
  ok(admins[0] && /\/1[0-9]|no rate|no GSTIN|no department/i.test(admins[0].text), 'the gaps section has real rows');

  console.log('\na saved line rides the briefing on its day, once');
  const body = briefings.map((m) => m.html).join('\n');
  ok(/Stock count at 4pm today/.test(body), 'today’s line is in the briefing');
  ok(!/This line is for another day/.test(body), 'another day’s line is not');
  const withLine = briefings.filter((m) => /Stock count at 4pm today/.test(m.html)).length;
  ok(withLine === briefings.length, 'and every person who got a briefing got it once',
    `${withLine}/${briefings.length}`);

  console.log('\na second tick in the same window sends no second copy');
  // An overdue *alert* may follow the briefing - the sweep deliberately waits
  // for the briefing before it nudges, so those two are ordered, not duplicated.
  // What must never happen is a second briefing or a second system report.
  const second = await tick();
  const repeats = second.filter((m) => /^System report|task|on the board|Nothing on you|orders live/i.test(m.subject));
  ok(repeats.length === 0, 'no duplicate briefing, no duplicate report',
    `${repeats.length}: ${repeats.map((m) => m.subject).join(' | ')}`);
  ok(second.every((m) => /^Overdue|^Due today/.test(m.subject)),
    'what did follow is an alert about a late step, not a repeat',
    second.map((m) => m.subject).join(' | ') || 'nothing');

  console.log('\nswitching the report off really switches it off');
  const off = { ...(await api('/api/bootstrap', {}, owner)).json.settings };
  off.notify = { ...off.notify, adminReport: false };
  await api('/api/settings', { method: 'PUT', body: JSON.stringify(off) }, ac);
  // A fresh day would be needed for a real send; instead check the switch is stored.
  const offBack = (await api('/api/bootstrap', {}, owner)).json.settings.notify;
  ok(offBack.adminReport === false, 'the switch is remembered');
} catch (e) {
  fails.push('threw: ' + (e && e.message));
  console.log('  FAIL threw:', e && e.message);
  console.log(log.slice(-1200));
}

if (fails.length) {
  console.log(`\n${fails.length} of ${n} checks failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
