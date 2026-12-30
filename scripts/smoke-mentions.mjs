/**
 * @mentions in an order note: real people, real bell rows, real mail rules.
 *
 * The browser has offered an @ list for a while, but it only wrote "@Name" into
 * the text. This file holds the whole chain now:
 *
 *   · the parser reads names from active accounts, longest first, and ignores
 *     an @ that starts an ordinary sentence;
 *   · a saved note raises one mention alert for every named person, never the
 *     author, and deleting the note removes that alert;
 *   · the note is highlighted in the browser without letting its text inject
 *     HTML;
 *   · mail goes only when the workspace has email switched on, and only to the
 *     person mentioned.
 */
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const appJs = readFileSync('public/app.js', 'utf8');
const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

async function load(entry, exported) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
  });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  return mod[exported];
}

/* ── 1. the parser ───────────────────────────────────────────────────── */
console.log('\nthe mention parser reads real people, not every @');
{
  const mentionedSubs = await load('src/mentions.ts', 'mentionedSubs');
  const people = [
    { sub: 'u1', name: 'Vishal Patil', email: 'vishal@ars.test', active: 1 },
    { sub: 'u2', name: 'Saurabh Ambekar', email: 'saurabh@ars.test', active: 1 },
    { sub: 'u3', name: 'Rohan Suryawanshi', email: 'rohan@ars.test', active: 1 },
    { sub: 'u4', name: 'Gone Person', email: 'gone@ars.test', active: 0 },
    { sub: 'u5', name: 'Vishal', email: 'short@ars.test', active: 1 },
    { sub: 'u6', name: 'Ravi & Co', email: 'ravi@ars.test', active: 1 },
  ];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok(same(mentionedSubs('@Vishal Patil check nitin warpe column', people), ['u1']),
    'a full name is one person, longest name wins over a shorter one');
  ok(same(mentionedSubs('@Vishal Patil @Saurabh Ambekar is it complete', people), ['u1', 'u2']),
    'two mentions on one note are both found');
  ok(same(mentionedSubs('@vishal patil please check', people), ['u1']),
    'a name typed in another case still resolves');
  ok(same(mentionedSubs('@Saurabh A is not a full name', people), []),
    'a half-typed name does not notify anybody');
  ok(same(mentionedSubs('@VishalPatil is not a name here', people), []),
    'a name stuck to other letters is not a mention');
  ok(same(mentionedSubs('@please close this task if completed', people), []),
    'a bare @ before ordinary words notifies nobody');
  ok(same(mentionedSubs('@Gone Person is disabled', people), []),
    'an inactive account is never notified');
  ok(same(mentionedSubs('mail me at vishal@ars.test', people), []),
    'an email address written as a word is not a mention');
  ok(same(mentionedSubs('write to @vishal@ars.test please', people), ['u1']),
    'an address after an @ is understood too');
  ok(same(mentionedSubs('@Vishal Patil and @Vishal Patil again', people), ['u1']),
    'the same person is listed once');
  ok(same(mentionedSubs('@Ravi & Co please see', people), ['u6']),
    'a name with regex symbols is matched literally');
  ok(same(mentionedSubs('no mention in this line', people), []),
    'a note without @ has no mentions');
  ok(same(mentionedSubs('@Rohan Suryawanshi please work on stad', people), ['u3']),
    'the real note from the shop resolves to the right account');
}

/* ── 2. the browser highlight ────────────────────────────────────────── */
console.log('\nthe saved note shows the mention, and still escapes everything else');
{
  const css = readFileSync('public/styles.css', 'utf8');
  const dom = new JSDOM('<!doctype html><html><body><div id="drawer"></div><div id="toast"></div></body></html>', {
    url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const { window } = dom;
  window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);

  const out = window.eval(`(() => {
    cap = () => false;
    S.d = {
      users: [
        { sub: 'u1', name: 'Vishal Patil', email: 'vishal@ars.test', active: 1 },
        { sub: 'u2', name: 'Saurabh Ambekar', email: 'saurabh@ars.test', active: 1 },
        { sub: 'u3', name: 'Vishal', email: 'v@ars.test', active: 1 },
      ],
    };
    const html = noteBodyHtml('@Vishal Patil check <img src=x onerror=1> @Saurabh Ambekar');
    const partial = noteBodyHtml('@Saurabh A is not a full mention');
    const email = noteBodyHtml('write to @vishal@ars.test');
    S.notes = {
      orderId: 'A-1',
      rows: [{ id: 'n1', order_id: 'A-1', author_name: 'Owner', created_at: '2026-12-21T09:00:00Z',
        body: '@Vishal Patil please check', kind: 'note' }],
    };
    const thread = notesHtml('A-1');
    return { html, partial, email, thread, tone: alertTone('mention') };
  })()`);

  ok(/<span class="note-at-tag">@Vishal Patil<\/span>/.test(out.html),
    'the full name is wrapped as a mention');
  ok(/<span class="note-at-tag">@Saurabh Ambekar<\/span>/.test(out.html),
    'and so is the second person');
  ok(!/<img/i.test(out.html) && /&lt;img src=x onerror=1&gt;/.test(out.html),
    'note HTML is still escaped, not rendered');
  ok(!/note-at-tag/.test(out.partial), 'a half name is not highlighted');
  ok(/<span class="note-at-tag">@vishal@ars\.test<\/span>/.test(out.email),
    'an address mention is highlighted too');
  ok(/<span class="note-at-tag">@Vishal Patil<\/span>/.test(out.thread),
    'the notes thread draws the highlighted note');
  ok(out.tone === 'amber', 'a mention alert is amber in the bell, not an unknown blue');
  ok(/\.note-body \.note-at-tag \{/.test(css), 'and the mention has a style of its own');
  ok(/noteBodyHtml\(n\.body\)/.test(appJs), 'the thread reads through the mention renderer');
}

/* ── 3. the real Worker, D1 and mail provider ─────────────────────────── */
const PORT = 8831;
const MOCK_PORT = 9131;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const state = mkdtempSync(join(tmpdir(), 'ars-mentions-'));
const CONFIG = join(state, 'wrangler.mentions.jsonc');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

const delivered = [];
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    try {
      const j = JSON.parse(body);
      delivered.push({
        to: String((j.to || [])[0] || ''),
        subject: j.subject || '',
        text: j.text || '',
        html: j.html || '',
        from: j.from || '',
        replyTo: j.reply_to || '',
      });
    } catch { delivered.push({ to: '', subject: '', text: '', html: '', from: '', replyTo: '' }); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((resolve) => mock.listen(MOCK_PORT, '127.0.0.1', resolve));

const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-mentions-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...cfg.assets, directory: join(ROOT, 'public') };
cfg.triggers = { crons: [] };
cfg.vars = {
  RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`,
  RESEND_API_KEY: 're_mentions_test',
  REPLY_TO: 'office@ars.test',
};
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let workerLog = '';
worker.stdout.on('data', (d) => { workerLog += d; });
worker.stderr.on('data', (d) => { workerLog += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { mock.close(); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

try {
  let up = false;
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  ok(up, 'the local Worker starts');
  if (!up) throw new Error('worker did not start:\n' + workerLog.slice(-1500));

  const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
  const api = async (path, init = {}, cookie = '') => {
    const res = await fetch(BASE + path, { headers: { ...H, ...(cookie ? { cookie } : {}) }, ...init });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* no body */ }
    return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
  };
  const cookieOf = (res) => (res.setCookie || '').split(';')[0];

  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!',
  }) });
  const owner = cookieOf(setup);
  ok(setup.status === 200 && !!owner, 'the owner account is ready');

  const mk = async (name, email, role, dept) => (await api('/api/users', { method: 'POST', body: JSON.stringify({
    name, email, role, dept, password: 'Passw0rd!aa', confirm: 'OwnerPass123!',
  }) }, owner)).json?.user;
  const vishal = await mk('Vishal Patil', 'vishal@ars.test', 'editor', 'Production');
  const saurabh = await mk('Saurabh Ambekar', 'saurabh@ars.test', 'editor', 'Design');
  ok(!!vishal?.sub && !!saurabh?.sub, 'two people to mention exist');

  const signIn = async (email) => cookieOf(await api('/api/auth/login', { method: 'POST', body: JSON.stringify({
    email, password: 'Passw0rd!aa',
  }) }));
  const vCookie = await signIn('vishal@ars.test');
  const sCookie = await signIn('saurabh@ars.test');
  ok(!!vCookie && !!sCookie, 'the mentioned people can sign in');

  const made = await api('/api/orders', { method: 'POST', body: JSON.stringify({
    customer: 'Mention Solar', mt: 4, kwp: 20, conf_date: '2026-12-20', due_date: '2027-01-20',
  }) }, owner);
  const orderId = made.json?.orders?.[0]?.id || made.json?.id;
  ok(made.status === 200 && !!orderId, 'an order exists to write on', orderId || 'none');

  const postNote = (text, cookie = owner) => api(`/api/orders/${encodeURIComponent(orderId)}/notes`, {
    method: 'POST', body: JSON.stringify({ body: text }),
  }, cookie);
  const alertsOf = async (cookie) => ((await api('/api/bootstrap', {}, cookie)).json?.alerts || []);

  console.log('\na note with @ raises a bell row for the person named');
  delivered.length = 0;
  const first = await postNote('@Vishal Patil check nitin warpe column @Saurabh Ambekar');
  const firstId = first.json?.id;
  ok(first.status === 200 && !!firstId, 'the note is saved');

  const vAlerts = await alertsOf(vCookie);
  const vRow = vAlerts.find((a) => a.kind === 'mention' && a.due_on === firstId);
  ok(!!vRow, 'Vishal has a mention alert for the note', JSON.stringify(vAlerts[0] || {}));
  ok(vRow?.unread === true && vRow?.order_id === orderId, 'it is unread and points at the order');
  ok(/Owner mentioned you/.test(vRow?.title || ''), 'the title says who mentioned him', vRow?.title);
  ok(/check nitin warpe column/.test(vRow?.body || '') && /Mention Solar/.test(vRow?.body || ''),
    'the body carries the note and the customer', vRow?.body);

  const sAlerts = await alertsOf(sCookie);
  const sRow = sAlerts.find((a) => a.kind === 'mention' && a.due_on === firstId);
  ok(!!sRow, 'Saurabh has his own mention alert');

  const oAlerts = await alertsOf(owner);
  ok(!oAlerts.some((a) => a.kind === 'mention' && a.due_on === firstId),
    'the author does not notify himself');
  ok(delivered.length === 0, 'with email off in Settings, no mail leaves the building');

  console.log('\nself mentions and ordinary @ words do not make alerts');
  const self = await postNote('@Vishal Patil self note', vCookie);
  const selfId = self.json?.id;
  ok(self.status === 200, 'Vishal can write a note on the order');
  const vAfterSelf = await alertsOf(vCookie);
  ok(!vAfterSelf.some((a) => a.kind === 'mention' && a.due_on === selfId),
    'mentioning yourself does not alert you');

  const plain = await postNote('@please close this task if completed');
  const plainId = plain.json?.id;
  ok(plain.status === 200, 'an ordinary note beginning with @ is still saved');
  for (const [label, cookie] of [['Vishal', vCookie], ['Saurabh', sCookie], ['Owner', owner]]) {
    const list = await alertsOf(cookie);
    ok(!list.some((a) => a.kind === 'mention' && a.due_on === plainId),
      `"@please..." does not alert ${label}`);
  }

  console.log('\nmail follows the Settings switch and reaches the named person');
  const boot = await api('/api/bootstrap', {}, owner);
  const settings = boot.json.settings;
  settings.notify = {
    ...settings.notify,
    email: true, whatsapp: false, webhook: '',
    digest: false, urgent: false, adminInstant: false, salesMail: false, turnMail: false,
    adminReport: false, mailMute: [],
  };
  const saved = await api('/api/settings', { method: 'PUT', body: JSON.stringify(settings) }, owner);
  ok(saved.status === 200, 'email can be switched on for this scratch workspace', `HTTP ${saved.status}`);

  delivered.length = 0;
  const mailed = await postNote('@Vishal Patil please check the attachment');
  const mailedId = mailed.json?.id;
  ok(mailed.status === 200 && !!mailedId, 'the note is saved while delivery runs beside it');
  for (let i = 0; i < 40 && delivered.length === 0; i += 1) await new Promise((r) => setTimeout(r, 250));
  const mail = delivered[0];
  ok(delivered.length === 1, 'exactly one mail is sent for one mentioned person', String(delivered.length));
  ok(mail?.to === 'vishal@ars.test', 'it goes to the person mentioned', mail?.to);
  ok(/Owner mentioned you/.test(mail?.subject || '') && mail?.subject.includes(orderId),
    'the subject names the author and the order', mail?.subject);
  ok(/please check the attachment/.test(mail?.text || '') && mail?.text.includes(orderId),
    'the body carries the note words and the order id');
  ok(/<span class="note-at-tag">/.test(appJs) && /<[^>]+>/.test(mail?.html || ''),
    'the mail is rendered as HTML');
  ok(!!mail?.replyTo, 'the mail carries a reply path', mail?.replyTo);
  ok(!delivered.some((m) => m.to === 'saurabh@ars.test'),
    'a person not named on that note gets no mail');

  console.log('\ndeleting the note removes its mention alert');
  const removed = await api(`/api/orders/${encodeURIComponent(orderId)}/notes/${encodeURIComponent(mailedId)}`, {
    method: 'DELETE',
  }, owner);
  ok(removed.status === 200, 'the note is deleted');
  const vFinal = await alertsOf(vCookie);
  ok(!vFinal.some((a) => a.kind === 'mention' && a.due_on === mailedId),
    'the stale mention alert is gone with the note');
  ok(vFinal.some((a) => a.kind === 'mention' && a.due_on === firstId),
    'mentions on other notes stay');
} catch (e) {
  fails.push(String(e && e.message || e));
  console.log('  FAIL ' + (e && e.message || e));
} finally {
  stop();
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
