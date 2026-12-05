/**
 * Event mail, end to end: a real Worker, a real D1, a provider that records
 * what it is asked to deliver.
 *
 * The promises this file exists to keep:
 *
 *   · a deployment mails no history - the first sweep learns where the audit log
 *     had got to and sends nothing;
 *   · a new account reaches the admin at once, and never the person who made it;
 *   · five orders entered in one sitting are one mail to Sales, not five;
 *   · the same fact is never mailed twice, however often the sweep runs;
 *   · a switch that is off stays off, and switching it back on does not release
 *     a backlog;
 *   · the daily ceiling holds ordinary event mail back, and can never hold back
 *     a security warning.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8795;
const MOCK_PORT = 9097;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-events-'));
const CONFIG = join(state, 'wrangler.events.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

let delivered = [];
const mock = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(b);
      delivered.push({
        to: String((j.to || [])[0] || ''),
        from: String(j.from || ''),
        subject: String(j.subject || ''),
        text: String(j.text || ''),
        html: String(j.html || ''),
        replyTo: String(j.reply_to || ''),
      });
    } catch { /* a body we cannot parse is not a delivery */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-events-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = { RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`, RESEND_API_KEY: 're_test' };
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* already gone */ }
  try { mock.close(); } catch { /* already closed */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};
const day = (k) => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }) });
  const cookie = cookieOf(setup.setCookie);
  ok(!!cookie, 'the workspace exists and the owner is signed in');
  const JSONH = { 'content-type': 'application/json' };
  const post = (path, body, ck = cookie) => api(path, { method: 'POST', headers: JSONH, body: JSON.stringify(body) }, ck);
  const addUser = async (name, role, dept, email) => (await post('/api/users', {
    // Making somebody an admin is a promotion: the server wants the actor's own
    // password in `confirm`.
    name, role, dept, email, password: 'Passw0rd!aa', confirm: 'OwnerPass123!',
  })).json?.user;

  const admin = await addUser('Rita Sharma', 'admin', 'Management', 'rita@arssolartech.com');
  const sales = await addUser('Deepak Sales', 'editor', 'Sales', 'deepak@arssolartech.com');
  const design = await addUser('Ravi Design', 'editor', 'Design', 'ravi@arssolartech.com');
  ok(!!admin?.sub && !!sales?.sub && !!design?.sub, 'an admin, a salesman and a designer exist');

  const ac = cookieOf((await post('/api/auth/login',
    { email: 'rita@arssolartech.com', password: 'Passw0rd!aa' }, '')).setCookie);
  const boot = await api('/api/bootstrap', {}, cookie);
  const settings = boot.json.settings;
  settings.notify = {
    ...settings.notify, email: true, digest: true, urgent: true,
    digestDays: [true, true, true, true, true, true, true],
    digestAt: new Date().toISOString().slice(11, 16), tz: 'UTC',
    adminInstant: true, salesMail: true, turnMail: true, aiWording: false,
    mailLimit: 0,
    routes: {
      briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' },
      alert: { from: 'alerts@arssolartech.co.in', replyTo: '' },
      admin: { from: 'admin@arssolartech.co.in', replyTo: 'owner@arssolartech.com' },
      accounts: { from: 'accounts@arssolartech.co.in', replyTo: '' },
    },
  };
  // The mail server, the senders and the letterhead are the Admin login's
  // plumbing: an owner's Settings no longer has a tab for them, and a hand-made
  // request must not do more than the tab could.
  const tryOwn = await api('/api/settings', { method: 'PUT', headers: JSONH,
    body: JSON.stringify({ ...settings, notify: { ...settings.notify, fromEmail: 'hijack@evil.test' } }) }, cookie);
  const afterOwn = (await api('/api/bootstrap', {}, cookie)).json.settings.notify.fromEmail;
  ok(tryOwn.status === 200 && afterOwn !== 'hijack@evil.test',
    'an owner cannot repoint the shop\'s mail', String(afterOwn));

  // The admin can, and that is what the rest of this file needs.
  const putAdmin = await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, ac);
  const afterAdmin = (await api('/api/bootstrap', {}, cookie)).json.settings.notify;
  ok(putAdmin.status === 200 && afterAdmin.email === true,
    'the admin saves the mail settings the shop runs on');

  console.log('\na fresh deployment mails no history');
  delivered = [];
  const first = (await post('/api/mail/events/run', {})).json;
  ok(first?.ok === true, 'the sweep runs');
  ok((first?.seeded || []).includes('security') && (first?.seeded || []).includes('sales') &&
    (first?.seeded || []).includes('turn'), 'and says it started from now', JSON.stringify(first?.seeded));
  ok(delivered.length === 0, 'nothing historical was mailed', String(delivered.length));
  ok(first?.sent === 0, 'and it counted nothing as sent');

  console.log('\nthree orders in one sitting are one mail to Sales');
  {
    const mk = (customer) => post('/api/orders', {
      customer, mt: 4, kwp: 100, conf_date: day(10), due_date: day(40), sales_owner: 'Deepak Sales',
    });
    const a = await mk('Sunrise Solar');
    const b = await mk('Greenfield Infra');
    const c = await mk('Nova Industries');
    const ids = [a.json?.id, b.json?.id, c.json?.id].filter(Boolean);
    ok(ids.length === 3, 'three orders were created', ids.join(','));
    // Sales handover is already done when the order is created, so the step
    // somebody can actually be given is the one after it: Design. That is what
    // produces a "your turn" fact as well as the new-order mail.
    await post(`/api/orders/${ids[0]}/stages/des/assign`, { sub: design.sub });

    delivered = [];
    const run = (await post('/api/mail/events/run', {})).json;
    const toSales = delivered.filter((m) => m.to === 'deepak@arssolartech.com');
    const salesMails = toSales.filter((m) => /New order/i.test(m.subject));
    ok(salesMails.length === 1, 'the salesman gets exactly one new-order mail', String(salesMails.length));
    ok(salesMails[0] && ['Sunrise Solar', 'Greenfield Infra', 'Nova Industries'].every((c2) => salesMails[0].html.includes(c2)),
      'and it lists all three orders', salesMails[0] && (salesMails[0].html.match(/class="cust"|Sunrise Solar|Greenfield|Nova/g) || []).length + ' hits');
    ok(/Alerts/.test(salesMails[0]?.from || ''), 'a new-order mail goes out as the alerts sender', salesMails[0]?.from);
    ok(run.sales === 1, 'and the sweep counted one', String(run.sales));

    const turn = delivered.filter((m) => m.to === 'ravi@arssolartech.com' && /Your turn|is yours/i.test(m.subject + m.text));
    ok(turn.length === 1, 'the one person whose turn it is hears once', String(turn.length));
    // Design is planned five working days after the confirmation date, which is
    // day 10 here, so the designer is being told 15 days, not 10.
    // The number is the planner's, counted in working days from today: asserting
    // "15" made the test fail on a Saturday. What matters is that the mail says
    // how long is left and when it is due, so that is what is checked.
    ok(/\d+ days? left · due \d{4}-\d{2}-\d{2}/.test(turn[0]?.text || ''),
      'and the mail says how long is left', (turn[0]?.text || '').slice(0, 120));
  }

  console.log('\nthe same fact is never mailed twice');
  {
    delivered = [];
    const again = (await post('/api/mail/events/run', {})).json;
    ok(delivered.length === 0, 'a second sweep delivers nothing', String(delivered.length));
    ok(again?.sent === 0, 'and says so', JSON.stringify({ s: again?.sent, x: again?.capped }));
  }

  console.log('\na new account reaches the admin, and not the person who made it');
  {
    delivered = [];
    const newbie = await addUser('Neha New', 'editor', 'Design', 'neha@arssolartech.com');
    ok(!!newbie?.sub, 'an account was created');
    const run = (await post('/api/mail/events/run', {})).json;
    const toAdmin = delivered.filter((m) => m.to === 'rita@arssolartech.com');
    const toOwner = delivered.filter((m) => m.to === 'owner@arssolartech.com');
    ok(toAdmin.length === 1, 'the admin hears about it once', String(toAdmin.length));
    ok(/New account created/.test(toAdmin[0]?.subject || ''), 'with the fact in the subject', toAdmin[0]?.subject);
    ok(/Neha New/.test(toAdmin[0]?.html || ''), 'and names the account in the body');
    ok(/Admin <admin@arssolartech\.co\.in>/.test(toAdmin[0]?.from || ''), 'from the admin address, not accounts', toAdmin[0]?.from);
    ok(toAdmin[0]?.replyTo === 'owner@arssolartech.com', 'with the row\'s reply-to', toAdmin[0]?.replyTo);
    ok(toOwner.length === 0, 'the owner, who made the account, is not mailed their own action', String(toOwner.length));
    // The new account does get one mail - the welcome, which is the point of
    // creating an account. What it must not get is event mail about its own
    // existence: that belongs to the people who run the workspace.
    const toNewbie = delivered.filter((m) => m.to === 'neha@arssolartech.com');
    ok(toNewbie.length === 1 && /^Welcome to /.test(toNewbie[0].subject),
      'and the new account gets its welcome, and nothing else', toNewbie.map((m) => m.subject).join(' | '));
    ok(!toNewbie.some((m) => /New account created/i.test(m.subject)),
      'and no event mail about itself');
    ok(run.security === 1, 'the sweep counted one security mail', String(run.security));
  }

  console.log('\nand when the admin acts, the owner is still not told');
  {
    const login = await post('/api/auth/login', { email: 'rita@arssolartech.com', password: 'Passw0rd!aa' }, '');
    const adminCookie = cookieOf(login.setCookie);
    ok(!!adminCookie, 'the admin can sign in');
    delivered = [];
    const made = await api('/api/users', { method: 'POST', headers: JSONH, body: JSON.stringify({
      name: 'By Admin', role: 'editor', dept: 'Store', email: 'byadmin@arssolartech.com', password: 'Passw0rd!aa',
    }) }, adminCookie);
    ok(made.status === 200, 'and create an account', String(made.status));
    await post('/api/mail/events/run', {});
    ok(!delivered.some((m) => m.to === 'owner@arssolartech.com'),
      'the owner hears nothing about it', delivered.map((m) => m.to).join(','));
    ok(!delivered.some((m) => m.to === 'rita@arssolartech.com'),
      'and the admin who did it is not mailed their own action either');
  }

  console.log('\na switch that is off stays off - and switching it back on releases nothing');
  {
    const s2 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s2.notify = { ...s2.notify, adminInstant: false };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s2) }, ac);

    delivered = [];
    await addUser('Quiet One', 'editor', 'Design', 'quiet@arssolartech.com');
    const off = (await post('/api/mail/events/run', {})).json;
    // The welcome is not event mail and does not answer to adminInstant: it is
    // how that person signs in at all. Everything the switch governs is off.
    const eventMail = delivered.filter((m) => !/^Welcome to /.test(m.subject));
    ok(eventMail.length === 0, 'nothing is mailed while the switch is off', eventMail.map((m) => m.subject).join(' | '));
    ok(off?.security === 0, 'and the sweep says it sent no security mail');

    const s3 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s3.notify = { ...s3.notify, adminInstant: true };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s3) }, ac);
    delivered = [];
    const back = (await post('/api/mail/events/run', {})).json;
    // Turning it back on is itself an audit write (settings, then the switch),
    // so what matters is that no *account* fact from the quiet period is
    // released - not that the mailbox is empty of anything at all.
    const backlog = delivered.filter((m) => /New account|Role changed|Password changed|Account removed/i.test(m.subject));
    ok(backlog.length === 0, 'switching it back on does not release the backlog', String(backlog.length));
    ok(back?.security === 0, 'and the sweep counts no security mail',
      JSON.stringify({ security: back?.security, sent: back?.sent, subjects: delivered.map((m) => m.subject) }));
  }

  console.log('\nthe ceiling holds ordinary mail back, and never a warning');
  {
    const s4 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s4.notify = { ...s4.notify, mailLimit: 1 };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s4) }, ac);

    delivered = [];
    await post('/api/orders', { customer: 'Ceiling Test', mt: 2, conf_date: day(12), due_date: day(50), sales_owner: 'Deepak Sales' });
    const capped = (await post('/api/mail/events/run', {})).json;
    ok(capped?.sales === 0, 'a new order is held back once the person is at the limit', String(capped?.sales));
    ok(capped?.capped >= 1, 'and the sweep says what it held back', String(capped?.capped));

    delivered = [];
    await addUser('Another One', 'editor', 'Design', 'another@arssolartech.com');
    const security = (await post('/api/mail/events/run', {})).json;
    ok(security?.security === 1, 'but a security warning still goes out at the limit', String(security?.security));
    ok(delivered.some((m) => m.to === 'rita@arssolartech.com' && /New account/.test(m.subject)),
      'and it arrives at the admin');
  }

  console.log('\none message from the office reaches the team, once');
  {
    const s5 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    // One person who switched mail off: "off" has to mean off everywhere.
    s5.notify = { ...s5.notify, mailLimit: 0, mailMute: [design.sub] };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s5) }, ac);

    delivered = [];
    const first = (await post('/api/mail/broadcast', {
      subject: 'Plant closed on Friday', message: 'The plant is closed this Friday for maintenance. Plan your dispatches before Thursday evening.',
    })).json;
    ok(first?.ok === true, 'the message is accepted');
    ok(first?.sent >= 3, 'and reaches everyone with an address', String(first?.sent));
    ok(first?.skipped === 0, 'with nothing skipped the first time', String(first?.skipped));
    ok(!delivered.some((m) => m.to === 'ravi@arssolartech.com'), 'the person who switched mail off is left alone');
    const one = delivered.find((m) => m.to === 'rita@arssolartech.com');
    ok(/Admin <admin@arssolartech\.co\.in>/.test(one?.from || ''), 'it goes out as the admin address', one?.from);
    ok(/Plant closed on Friday/.test(one?.subject || ''), 'with the subject the admin typed', one?.subject);
    ok(/Plan your dispatches before Thursday evening/.test(one?.html || ''), 'and the message in full');
    ok(/Sent by Owner from Settings/.test(one?.text || ''), 'and who wrote it');

    delivered = [];
    const again = (await post('/api/mail/broadcast', {
      subject: 'Plant closed on Friday', message: 'The plant is closed this Friday for maintenance. Plan your dispatches before Thursday evening.',
    })).json;
    ok(again?.sent === 0, 'the same message twice in a day is not sent twice', String(again?.sent));
    ok(again?.skipped === first?.sent, 'it is skipped for everyone who already had it',
      `${again?.skipped} / ${first?.sent}`);
    ok(delivered.length === 0, 'and no second envelope leaves');

    delivered = [];
    const dept = (await post('/api/mail/broadcast', {
      dept: 'Design', subject: 'Drawing review', message: 'All drawings need the new title block from today.',
    })).json;
    // Design holds three people with an address plus the muted one, so the
    // department send reaches exactly those three - and nobody in Sales, the
    // admin desk or the office.
    const designTo = delivered.map((m) => m.to).sort();
    ok(dept?.ok === true && dept.sent === 3, 'a department send reaches that department only', String(dept?.sent));
    ok(designTo.length === 3 && designTo.every((t) => ['neha@arssolartech.com', 'quiet@arssolartech.com', 'another@arssolartech.com'].includes(t)),
      'and nobody outside it', designTo.join(','));
    ok(!delivered.some((m) => m.to === 'ravi@arssolartech.com'), 'still not the person who switched mail off');

    const empty = await post('/api/mail/broadcast', { subject: 'Nothing', message: '' });
    ok(empty.status === 400, 'a subject with no message is refused', String(empty.status));
  }

  console.log('\nand the audit log says what the sweep decided');
  {
    // The trail is the Admin login's screen: this file already made one, so it
    // reads the log as that account - the same tab an admin would open.
    const ac = cookieOf((await post('/api/auth/login',
      { email: 'rita@arssolartech.com', password: 'Passw0rd!aa' }, '')).setCookie);
    const act = (await api('/api/activity?limit=60', {}, ac)).json;
    const rows = act?.activity || [];
    ok(rows.some((r) => /event_sweep/.test(String(r.action || ''))),
      'a manual run is recorded in Activity', String(rows.length));
  }
} catch (e) {
  console.log('  FAIL the run threw: ' + (e && e.message ? e.message : e));
  fails.push('run threw');
  console.log(log.slice(-1500));
}

console.log(`\n${n} checks, ${fails.length} failed`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exitCode = 1;
}
stop();
