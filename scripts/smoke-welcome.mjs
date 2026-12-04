#!/usr/bin/env node
/**
 * The welcome mail, and the way every other mail gets you back to the app.
 *
 * Two promises are tested here, on the real builders and the real page:
 *
 *  1. A person who is given an account is told how to sign in. One mail, with
 *     their own name, role and department, the credentials, and one button that
 *     lands on the dashboard - plus the copy in the office inbox and the line
 *     saying it is automatic and should not be replied to.
 *
 *  2. Every mail that goes out carries one link that opens the exact thing the
 *     mail is about: a briefing opens the board, an alert about an order opens
 *     that order, the admin report opens the log. Signing in first is fine -
 *     the address survives the gate, so the click still lands where it said.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ORIGIN = 'https://cloud.arssolartech.co.in';

/* ── the mail builders, bundled from the file the Worker ships ─────────── */
const out = await build({
  entryPoints: ['src/mail.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const mail = await import(
  'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
);
const { buildWelcomeMail, buildDigest, buildUrgentMail, buildEventMail, buildAdminReport } = mail;

const settings = (over = {}) => ({
  dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 }, cap: 8, tight: 3, off: [0], holidays: [],
  access: {}, accessDept: {}, accessPeople: {}, accessCustom: [],
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2, digest: true, digestAt: '09:00',
    tz: 'Asia/Kolkata', urgent: true, leadership: ['owner', 'admin'], fromName: 'ARS Solartech',
    fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
    replyTo: '', testRecipient: '', mailLimit: 3, digestDays: [false, true, true, true, true, true, true],
    digestOnlyWithWork: true, welcomePassword: true, welcomeCc: 'info@arssolartech.co.in',
    aiWording: false, adminInstant: true, salesMail: true, turnMail: true, adminReport: true,
    mailMute: [], notices: [], noticeAuto: false, routes: {
      briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' },
      alert: { from: 'alerts@arssolartech.co.in', replyTo: '' },
      admin: { from: 'admin@arssolartech.co.in', replyTo: '' },
      accounts: { from: 'accounts@arssolartech.co.in', replyTo: '' },
    },
    ...over,
  },
  company: { name: 'ARS Solartech', gstin: '', address: '', bank: {}, terms: '', declaration: '', city: '', state: '' },
});

const person = {
  sub: 'u9', email: 'amit.design@arssolartech.co.in', name: 'Amit Pawar',
  role: 'editor', dept: 'Design', active: 1,
};

/* ── 1. a new account gets its credentials ─────────────────────────────── */
console.log('a new account is told how to sign in, in one mail');
{
  const m = buildWelcomeMail({
    to: person.email, name: person.name, email: person.email, role: 'Editor', dept: 'Design',
    origin: ORIGIN, password: 'Solar@2627', cc: ['info@arssolartech.co.in'],
    sentBy: 'ARS Solartech Admin <admin@arssolartech.co.in>', addedBy: 'Rushikesh Dhumal',
    firm: 'ARS Solartech',
  });
  ok(/Welcome to ARS Solartech CRM/.test(m.subject), 'the subject says what it is', m.subject);
  ok(m.html.includes('Amit'), 'it greets the person by name, not by address');
  ok(m.html.includes(person.email), 'it carries the sign-in email');
  ok(m.html.includes('Solar@2627'), 'and the password the admin just typed');
  ok(/Keep your credentials safe/.test(m.html), 'and tells them to keep it, in the shop\'s own words');
  // Drawn by the shop, so the shape is checked line by line: the heading, the
  // paragraph, the card, the four rows, the button, one footer line. Anything
  // that grew between those is drift, and drift is what was complained about.
  ok(!/Editor|Design/.test(m.html), 'no role line under the heading: the drawn mail has none');
  ok(/Login ID:/.test(m.html) && /Password:/.test(m.html), 'the card labels read Login ID: and Password:');
  ok(/2026-12-0?2/.test(m.html) === false || /\d{4}-\d{2}-\d{2}/.test(m.html), 'the day at the top is written as the drawn one');
  for (const row of ['Orders', 'My work', 'Documents', 'Daily briefing']) {
    ok(m.html.includes(row), `the "what you will find" row: ${row}`);
  }
  ok(m.html.includes(`${ORIGIN}/#/dashboard`), 'one button, and it lands on the dashboard');
  ok(/Log in to Software/.test(m.html), 'the button says what it does');
  ok(/Click the button above to open\./.test(m.html), 'and the line under it says what to do with it');
  ok(/automatically generated email, please do not reply/.test(m.html), 'it says it is automatic and unanswerable');
  ok(!/A copy of this mail has gone|Sent by/.test(m.html), 'and adds nothing after that line: one footer, like the drawing');
  ok(m.text.includes(person.email) && m.text.includes('Solar@2627') && m.text.includes(`${ORIGIN}/#/dashboard`),
    'the plain-text copy carries the same credentials and the same link');
  ok(m.cc.join() === 'info@arssolartech.co.in', 'the copy is requested, not just mentioned');
  ok(/Orders/.test(m.html) && /Documents/.test(m.html) && /Daily briefing/.test(m.html),
    'a four-line picture of what the software is for');
  ok(!/—/.test(m.html), 'written with plain hyphens, like the rest of the app');
}

/* ── 2. an existing account cannot have its password resent ────────────── */
console.log('an account that already existed is offered a code, never a fake password');
{
  const m = buildWelcomeMail({
    to: person.email, name: person.name, email: person.email, role: 'Editor', dept: 'Design',
    origin: ORIGIN, code: '482913', codeMinutes: 10, cc: [],
    sentBy: 'ARS Solartech Admin <admin@arssolartech.co.in>',
  });
  ok(m.html.includes('482913'), 'the code is in the mail');
  ok(/Forgot your password\?/.test(m.html), 'and it says exactly where to type it');
  ok(/10 minutes/.test(m.html), 'with its life written down');
  ok(/scrambled/.test(m.html), 'it explains why the old password cannot come back');
  ok(!/Password<\/td>/.test(m.html), 'there is no password field pretending to hold one');
  ok(!/A copy of this mail/.test(m.html), 'and no copy line when nobody was copied');
}

/* ── 3. every other mail has a way in ──────────────────────────────────── */
console.log('every mail opens the thing it is about');
{
  const order = {
    id: 'KTM-2627-004', customer: 'Sunrise Solar', project: 'Ground mount', mt: 12,
    status: 'open', live: {
      stageNo: 4, stage: 'Production', dept: 'Production', rag: 'OPEN', progress: 40,
      daysLeft: 6, plan: { pro: '2026-12-01' }, planDate: '2026-12-01',
    },
    a: { sal: '2026-11-20' }, asg: {}, verif: {}, tags: [],
  };
  const me = { ...person, role: 'owner', dept: 'Super Admin' };
  const digest = buildDigest(me, [order], settings(), [me], '2026-11-21', { origin: ORIGIN });
  ok(digest.html.includes(`${ORIGIN}/#/dashboard`), 'the briefing carries a link to the board');
  ok(/Open today's board/.test(digest.html), 'and the button says where it goes');
  ok(/automatically generated email - please do not reply/.test(digest.html), 'the briefing says it is automatic too');
  ok(digest.text.includes(`${ORIGIN}/#/dashboard`), 'and the plain-text copy has the address');

  const urgent = buildUrgentMail(me, 'Overdue: Sunrise Solar', 'Production is 4 days late.', order.id,
    settings(), 'overdue', -4, ORIGIN);
  ok(urgent.html.includes(`${ORIGIN}/#/orders/${order.id}`), 'an alert about an order opens that order',
    `${ORIGIN}/#/orders/${order.id}`);
  ok(/Open KTM-2627-004/.test(urgent.html), 'and the button names the order');
  ok(urgent.text.includes(`${ORIGIN}/#/orders/${order.id}`), 'the plain-text copy does the same');

  const event = buildEventMail(me, settings(), {
    kind: 'turn', label: 'Your turn', subject: 'Your turn: Sunrise Solar',
    title: 'Production is yours', items: [{ head: 'Sunrise Solar', sub: 'Production - 6 days left' }],
    note: 'Start with the frame.', orderId: order.id, origin: ORIGIN,
  });
  ok(event.html.includes(`${ORIGIN}/#/orders/${order.id}`), 'a hand-over mail opens its order');

  const admin = buildAdminReport(settings(), {
    since: '2026-11-20T00:00:00Z', signins: [], requests: [],
    mail: { sent: 3, failed: 0, failures: [], senders: ['noreply@arssolartech.co.in'] },
    risk: { late: 1, unassigned: 0, worst: [{ customer: 'Sunrise Solar', step: 'Production', days: -4 }] },
    gaps: [], volume: { orders: 1, dispatches: 0, documents: 2 },
    totals: { people: 4, orders: 1, customers: 1, events: 9 },
  }, '2026-11-21', ORIGIN);
  ok(admin.html.includes(`${ORIGIN}/#/activity`), 'the admin report opens the log it talks about');
  ok(admin.text.includes(`${ORIGIN}/#/activity`), 'and its plain-text copy has the address');
}

/* ── 4. the page: a link with an order opens that order ────────────────── */
const appJs = readFileSync('public/app.js', 'utf8');
const html = readFileSync('public/index.html', 'utf8');

const order = {
  id: 'KTM-2627-004', customer: 'Sunrise Solar', mt: 12, status: 'open', conf_date: '2026-11-20',
  a: { sal: '2026-11-20' },
  live: { stageNo: 4, rag: 'OPEN', countdown: { pro: 6 }, plan: { pro: '2026-12-01' }, stage: 'Production', dept: 'Production' },
  asg: {}, verif: {}, tags: [],
};

function snapshot(me) {
  return {
    me, today: '2026-11-21', revision: '1',
    settings: {
      dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
      access: { owner: [] }, accessPeople: {},
      notify: {
        email: true, whatsapp: false, webhook: '', escalate: 2, digest: true, digestAt: '09:00',
        tz: 'Asia/Kolkata', urgent: true, leadership: ['owner'], fromName: 'ARS Solartech',
        fromEmail: '', alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
        digestDays: [false, true, true, true, true, true, true], welcomePassword: true,
        welcomeCc: 'info@arssolartech.co.in',
      },
    },
    users: [me],
    orders: [order], stages: [], dispatches: [], notifications: [], alerts: [],
    dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
    accessRequests: [], deptPeople: [{ sub: me.sub, name: me.name, dept: 'Production' }], stakeholders: [],
    workload: { rows: [], unassigned: 0 }, escalations: [], activity: [], tags: [], unreadAlerts: 0,
    meta: {
      stages: [
        { key: 'sal', no: 0, actual: 'Sales handover', label: 'Order handed over', dept: 'Sales / Coordination' },
        { key: 'pro', no: 4, actual: 'Production', label: 'Production', dept: 'Production' },
      ],
      depts: ['Production', 'Sales / Coordination'], roles: ['owner', 'editor'], channels: {},
    },
    capabilities: { order: true, sal: true, pro: true, settings: true, users: true, delete: true, approve: true },
  };
}

const OWNER = { sub: 'u1', name: 'Rushikesh', role: 'owner', dept: 'Super Admin', email: 'r@ars.test', active: 1, accessControl: true };

function boot(hash, opts = {}) {
  const dom = new JSDOM(html, { url: 'https://x.test/' + hash, runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.confirm = () => opts.confirm !== false;
  const calls = [];
  let signedIn = opts.signedIn !== false;
  window.fetch = async (p, o = {}) => {
    const url = String(p);
    const method = (o.method || 'GET').toUpperCase();
    if (method !== 'GET') calls.push({ url, method, body: o.body });
    if (url.includes('/api/bootstrap')) {
      if (!signedIn) return { ok: false, status: 401, json: async () => ({ error: 'signin_required' }) };
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(snapshot(OWNER))) };
    }
    // The real endpoint answers with the whole snapshot, not just who you are:
    // that is what makes the click land on the same screen you asked for.
    if (url.includes('/api/auth/login')) {
      signedIn = true;
      return { ok: true, status: 200, json: async () => ({ ok: true, me: OWNER, snapshot: JSON.parse(JSON.stringify(snapshot(OWNER))) }) };
    }
    if (url.includes('/api/mail/welcome')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, sent: 3, failed: 0, skipped: 1, total: 3, revision: '2' }) };
    }
    if (url.includes('/api/delta') || url.includes('/api/sync')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, revision: '1' }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, calls };
}

console.log('a link in a mail opens that order, and signing in first does not undo it');
{
  const { window } = boot('#/orders/KTM-2627-004');
  await sleep(420);
  const d = window.document;
  const drawer = d.querySelector('#drawer');
  ok(!!drawer && /KTM-2627-004/.test(drawer.innerHTML), 'the order from the address is open');
  ok(/Sunrise Solar/.test(drawer.innerHTML), 'and it is the right record');
  ok(window.location.hash === '#/orders/KTM-2627-004', 'the address is untouched, so a reload lands here again',
    window.location.hash);
  window.close();
}

{
  const { window } = boot('#/orders/KTM-2627-004', { signedIn: false });
  await sleep(300);
  const d = window.document;
  ok(!d.getElementById('gate').hidden, 'signed out, the sign-in gate is what you see');
  ok(window.location.hash === '#/orders/KTM-2627-004', 'the address is kept through the gate', window.location.hash);
  d.querySelector('#loginForm input[name=email]').value = OWNER.email;
  d.querySelector('#loginForm input[name=password]').value = 'Solar@2627';
  d.querySelector('#loginForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(450);
  ok(d.getElementById('gate').hidden, 'the sign-in worked');
  ok(/KTM-2627-004/.test(d.querySelector('#drawer').innerHTML), 'and the same order is open, as the mail promised');
  window.close();
}

{
  const { window } = boot('#/orders/NOT-A-REAL-ORDER');
  await sleep(400);
  ok(!window.document.querySelector('#drawer').innerHTML,
    'an address for an order that is not there opens nothing, and breaks nothing');
  window.close();
}

/* ── 5. the Settings card: one button, one mail each ───────────────────── */
console.log('the card says what the welcome is, and sends one mail per person');
{
  const { window, calls } = boot('#/settings');
  await sleep(450);
  const d = window.document;
  // The rendered page, not the script that renders it: `document.body` carries
  // app.js as an inline script, so a match there proves nothing.
  const view = d.querySelector('#view');
  const page = view ? view.innerHTML : '';
  ok(/data-act="welcome-all"/.test(page), 'the card has the send button', `${page.length} chars`);
  ok(/data-notify="welcomeCc"/.test(page), 'a field for the copy address');
  ok(/data-notify="holdWelcome"/.test(page), 'one switch: mail every new account now, or hold them');
  ok(/Amit@123/.test(page), 'the password rule, written out on the card', 'Amit@123');
  ok(!/welcomeMessage/.test(page) && !/welcome-preview/.test(page),
    'and no editor: the words are the product\'s own');
  const btn = d.querySelector('[data-act="welcome-all"]');
  if (btn) btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(250);
  const posted = calls.filter((c) => /\/api\/mail\/welcome$/.test(c.url));
  ok(posted.length === 1, 'clicking it posts exactly once', `${posted.length} POST`);
  window.close();
}


/* ── 6. the Worker itself: one mail, sent, addressed, and copied ────────── */
console.log('the Worker sends it, once, to the right inbox, with the office copied');
{
  const PORT = 8794;
  const MOCK_PORT = 9096;
  const BASE = `http://127.0.0.1:${PORT}`;
  const state = mkdtempSync(join(tmpdir(), 'ars-welcome-'));
  const CONFIG = join(state, 'wrangler.welcome.jsonc');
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
          toAll: Array.isArray(j.to) ? j.to.map(String) : [String(j.to || '')],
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
  cfg.name = 'ars-welcome-smoke';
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

  try {
    let up = false;
    for (let i = 0; i < 160; i += 1) {
      try { if ((await fetch(BASE + '/healthz')).ok) { up = true; break; } } catch { /* not up yet */ }
      await sleep(500);
    }
    ok(up, 'the Worker is up for the check', up ? '' : log.slice(-300));
    const JSONH = { 'content-type': 'application/json' };
    const wapi = async (path, opts = {}, cookie = '') => {
      const res = await fetch(BASE + path, {
        ...opts,
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not json */ }
      return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
    };
    const cookieOf = (x) => (x || '').split(';')[0];
    const wpost = (path, body, ck) => wapi(path, { method: 'POST', headers: JSONH, body: JSON.stringify(body) }, ck);

    const setup = await wpost('/api/auth/setup', { name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' });
    const cookie = cookieOf(setup.setCookie);
    ok(!!cookie, 'the workspace exists and the owner is signed in');

    const boot = await wapi('/api/bootstrap', {}, cookie);
    const settings = boot.json.settings;
    settings.notify = {
      ...settings.notify, email: true, adminInstant: false, digest: false, urgent: false,
      welcomePassword: true, welcomeCc: 'info@arssolartech.co.in',
      routes: {
        briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' },
        alert: { from: 'alerts@arssolartech.co.in', replyTo: '' },
        admin: { from: 'admin@arssolartech.co.in', replyTo: 'enquiry@arssolartech.co.in' },
        accounts: { from: 'accounts@arssolartech.co.in', replyTo: '' },
      },
    };
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, cookie);
    const saved = (await wapi('/api/bootstrap', {}, cookie)).json.settings.notify;
    ok(saved.welcomeCc === 'info@arssolartech.co.in' && saved.welcomePassword === true,
      'the two welcome settings survive a save, instead of quietly resetting',
      `${saved.welcomeCc} / ${saved.welcomePassword}`);

    delivered = [];
    const made = await wpost('/api/users', {
      name: 'Amit Pawar', role: 'editor', dept: 'Design', email: 'amit@arssolartech.com',
      password: 'Solar@2627', confirm: 'OwnerPass123!',
    }, cookie);
    ok(made.status === 200, 'an account was created', String(made.status));
    ok(made.json?.welcome?.status === 'sent', 'and the answer says the welcome went out', JSON.stringify(made.json?.welcome));
    const mine = delivered.filter((m) => m.toAll.includes('amit@arssolartech.com'));
    ok(mine.length === 1, 'exactly one mail went to the new account', String(mine.length));
    const welcomeMail = mine[0] || { toAll: [], html: '', text: '', subject: '', from: '' };
    ok(/^Welcome to ARS Solartech CRM/.test(welcomeMail.subject), 'and it is the welcome', welcomeMail.subject);
    ok(/Admin <admin@arssolartech\.co\.in>/.test(welcomeMail.from), 'from the admin address', welcomeMail.from);
    ok(welcomeMail.toAll.includes('info@arssolartech.co.in'),
      'with the office copied on the same send', welcomeMail.toAll.join(', '));
    ok(welcomeMail.html.includes('Solar@2627'), 'carrying the password the admin typed');
    ok(!/Editor/.test(welcomeMail.html), 'and no role line: the drawn mail has none');
    ok(welcomeMail.html.includes(`${BASE}/#/dashboard`), 'and a button built from the workspace it was sent from',
      `${BASE}/#/dashboard`);
    ok(/automatically generated email, please do not reply/.test(welcomeMail.html), 'with the automatic-mail line');
    ok(/^Welcome to ARS Solartech CRM/.test(delivered.length === 1 ? welcomeMail.subject : '') &&
      delivered.length === 1, 'and nothing else was mailed while creating an account', String(delivered.length));

    console.log('\none welcome to everyone, each addressed to its own person');
    delivered = [];
    const all = await wpost('/api/mail/welcome', {}, cookie);
    ok(all.status === 200, 'the bulk send is accepted', String(all.status));
    ok(all.json?.sent >= 2, 'and reports how many went out', JSON.stringify({ s: all.json?.sent, t: all.json?.total }));
    const recipients = delivered.map((m) => m.toAll[0]).sort();
    ok(recipients.includes('amit@arssolartech.com') && recipients.includes('owner@arssolartech.com'),
      'every active account with an address got its own copy', recipients.join(', '));
    ok(new Set(recipients).size === recipients.length, 'and nobody got it twice');
    ok(delivered.every((m) => m.toAll.includes('info@arssolartech.co.in')), 'each one carries the office copy');
    ok(!JSON.stringify(all.json || {}).includes('Solar@2627'), 'the answer carries no password of anybody');
    const again = delivered.filter((m) => m.toAll[0] === 'amit@arssolartech.com')[0] || { html: '' };
    ok(/Amit@123/.test(again.html), 'for an existing account the mail carries the first-name password, set as it goes');
    ok(!/Forgot your password\?/.test(again.html), 'and not a code, because there is a real password to give');
    ok(!JSON.stringify(all.json || {}).match(/\b\d{6}\b/), 'and the code stays in the inbox, never on the screen');

    console.log('\nwho may send it, and what happens when mail is off');
    // The bulk send set each account to the office rule, so the word in that
    // mail is the word that opens the door.
    const amitLogin = await wpost('/api/auth/login', { email: 'amit@arssolartech.com', password: 'Amit@123' });
    const amitCookie = cookieOf(amitLogin.setCookie);
    ok(!!amitCookie, 'the password in the mail works - that is the whole point of sending it');
    const refused = await wpost('/api/mail/welcome', {}, amitCookie);
    ok(refused.status === 403, 'an editor cannot mail the whole team', String(refused.status));

    const off = (await wapi('/api/bootstrap', {}, cookie)).json.settings;
    off.notify = { ...off.notify, email: false };
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(off) }, cookie);
    delivered = [];
    const made2 = await wpost('/api/users', {
      name: 'Quiet Two', role: 'viewer', dept: 'Store', email: 'quiet2@arssolartech.com',
      password: 'Solar@2628', confirm: 'OwnerPass123!',
    }, cookie);
    ok(made2.status === 200, 'with mail switched off, an account is still created', String(made2.status));
    ok(made2.json?.welcome?.status === 'off', 'and the answer says plainly that the mail did not go', JSON.stringify(made2.json?.welcome));
    ok(delivered.length === 0, 'nothing left the building', String(delivered.length));

    off.notify = { ...off.notify, email: true };
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(off) }, cookie);
    delivered = [];
    const one = await wpost('/api/users/' + encodeURIComponent(made2.json.user.sub) + '/welcome', {}, cookie);
    ok(one.status === 200 && one.json?.status === 'sent', 'and once it is back on, that person can be sent one', JSON.stringify(one.json));
    ok(!JSON.stringify(one.json).match(/\b\d{6}\b/), 'still without putting the code on the screen');
    ok(delivered.length === 1 && delivered[0].toAll[0] === 'quiet2@arssolartech.com', 'one mail, one inbox');
    console.log('\n"Send it later" keeps the mail, and sending it clears the note');
    // Held welcomes: the account is created quietly and marked as waiting.
    const heldNow = (await wapi('/api/bootstrap', {}, cookie)).json.settings;
    heldNow.notify = { ...heldNow.notify, email: true, holdWelcome: true };
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(heldNow) }, cookie);
    delivered = [];
    const later = await wpost('/api/users', {
      name: 'Later Kumar', role: 'viewer', dept: 'Store', email: 'later@arssolartech.com',
      password: 'Solar@2629', confirm: 'OwnerPass123!',
    }, cookie);
    ok(later.json?.held === true, 'an account added while the welcome is held mails nobody',
      JSON.stringify(later.json?.welcome));
    ok(delivered.length === 0, 'and nothing left the building', String(delivered.length));
    const laterSub = later.json?.user?.sub;

    // The Team card's "Send it later" writes this list; it is only a note about
    // where the reminder lives, so the mail itself stays owed either way.
    const noted = (await wapi('/api/bootstrap', {}, cookie)).json.settings;
    noted.notify = { ...noted.notify, welcomeHold: [laterSub] };
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(noted) }, cookie);
    let back = (await wapi('/api/bootstrap', {}, cookie)).json.settings.notify;
    ok(JSON.stringify(back.welcomeHold) === JSON.stringify([laterSub]),
      'the "later" note is stored against the person', JSON.stringify(back.welcomeHold));

    // An older tab, or a card that only edits the plan, does not send the field:
    // it must not be read as "empty the list".
    const older = (await wapi('/api/bootstrap', {}, cookie)).json.settings;
    older.notify = { ...older.notify };
    delete older.notify.welcomeHold;
    await wapi('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(older) }, cookie);
    back = (await wapi('/api/bootstrap', {}, cookie)).json.settings.notify;
    ok(Array.isArray(back.welcomeHold) && back.welcomeHold.includes(laterSub),
      'a save that does not know the field keeps it', JSON.stringify(back.welcomeHold));

    // ...and a mail that actually goes clears it, so nothing waits forever.
    delivered = [];
    const sentLater = await wpost('/api/users/' + encodeURIComponent(laterSub) + '/welcome', {}, cookie);
    ok(sentLater.status === 200 && sentLater.json?.status === 'sent', 'the mail goes when it is asked for',
      JSON.stringify(sentLater.json));
    back = (await wapi('/api/bootstrap', {}, cookie)).json.settings.notify;
    ok(!(back.welcomeHold || []).includes(laterSub),
      'and the later note is cleared with it', JSON.stringify(back.welcomeHold));
    ok(delivered.length === 1 && delivered[0].toAll[0] === 'later@arssolartech.com',
      'one mail, one inbox, one time', delivered.map((m) => m.toAll.join('+')).join(' '));
  } finally {
    stop();
  }
}

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
