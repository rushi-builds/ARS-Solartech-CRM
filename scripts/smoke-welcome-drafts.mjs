/**
 * Twenty mails, written one by one, sent in one go.
 *
 * The shop adds the team, opens each person's welcome, types their password and
 * saves it - and only when all of them look right presses one button. That means
 * the password of a mail that has not been sent is waiting somewhere, so:
 *
 *   · the draft holds the password sealed (AES-GCM under a key derived from the
 *     Worker's mail secret), never as a word, and never a column the client can
 *     read: the snapshot carries subs only;
 *   · the mail itself is built at send time, so the words in Settings are the
 *     ones that go out;
 *   · a send drops each draft as it goes, so pressing again mails nobody twice,
 *     and a failure leaves that draft where it was.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');
const db = readFileSync('src/db.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('a draft is a row, and the password in it is sealed');
{
  ok(/CREATE TABLE IF NOT EXISTS welcome_drafts/.test(schema), 'the table exists');
  ok(/sealed TEXT NOT NULL/.test(schema), 'and its secret column is the sealed one');
  const rev = schema.slice(schema.indexOf('REVISION_TABLES'), schema.indexOf('REVISION_TABLES') + 900);
  ok(!/welcome_drafts/.test(rev), 'a draft does not wake every open tab');
  ok(/export async function putWelcomeDraft/.test(db) && /export async function dropWelcomeDraft/.test(db),
    'there is one way in and one way out');
  const seal = worker.slice(worker.indexOf('async function sealDraftPassword'), worker.indexOf('async function openDraftPassword'));
  ok(/AES-GCM/.test(seal), 'it is encrypted, not stored as a word');
  ok(/PBKDF2/.test(worker.slice(worker.indexOf('async function draftKey'), worker.indexOf('async function sealDraftPassword'))),
    'under a key derived from the Worker secret');
  ok(/RESEND_API_KEY/.test(worker.slice(worker.indexOf('async function draftKey'), worker.indexOf('async function sealDraftPassword'))),
    'which never lives in the database');
  ok(/!key\) return null/.test(seal), 'and no key means no draft, rather than a plain one');
}

console.log('\nthe client is never handed a password back');
{
  const snap = worker.slice(worker.indexOf('async function snapshot(c: any)'), worker.indexOf("app.get('/api/me'"));
  // The read goes through one guarded helper, so a table that is missing cannot
  // fail the snapshot every screen boots from. The helper is still the only
  // place the list is built, and it still carries the subs and nothing else.
  const helper = worker.slice(worker.indexOf('async function welcomeDraftSubs'), worker.indexOf('async function snapshot(c: any)'));
  ok(/welcomeDrafts: caps\.users \? await welcomeDraftSubs\(db\) : \[\]/.test(snap),
    'the snapshot carries the subs only');
  ok(/\(await listWelcomeDrafts\(db\)\)\.map\(\(d\) => d\.sub\)/.test(helper),
    'and the list it carries is the subs, nothing else');
  const snapBody = snap.slice(snap.indexOf('return {'), snap.indexOf('// ---------------------------------------------------------------- session'));
  ok(!/sealed\s*:/.test(snapBody), 'no sealed value travels to a screen');
}

console.log('\nsaving a draft checks the password, and sending reads it back');
{
  const draftRoute = worker.slice(worker.indexOf("app.post('/api/users/:sub/welcome/draft'"), worker.indexOf("app.delete('/api/users/:sub/welcome/draft'"));
  ok(/passwordProblem\(typed\)/.test(draftRoute), 'a weak password is refused with the reason');
  ok(/const sealed = typed \? await sealDraftPassword\(c\.env, typed\) : 'code'/.test(draftRoute),
    'typed means sealed, empty means the code shape');
  ok(/putWelcomeDraft\(c\.env\.DB, \{ sub: target\.sub, sealed/.test(draftRoute), 'and it is filed against that person');
  ok(/return c\.json\(\{ ok: true, drafted: count, mode: typed \? 'password' : 'code', \.\.\.await receipt\(c\) \}\)/.test(draftRoute),
    'the answer carries the count and the shape, never the word');

  const send = worker.slice(worker.indexOf("app.post('/api/mail/welcome/drafts/send'"), worker.indexOf('/**\n * What the welcome mail will look like'));
  ok(/openDraftPassword\(c\.env, draft\.sealed\)/.test(send), 'the send opens the seal');
  ok(/typedPassword: !!password/.test(send), 'and marks it as typed, so the mail carries it');
  ok(/if \(r\.status === 'sent'\) \{/.test(send) && /await dropWelcomeDraft\(db, draft\.sub\)/.test(send),
    'a sent draft is deleted');
  ok(/await setWelcomePending\(db, user\.sub, false\)/.test(send), 'and that person is no longer owed a welcome');
  ok(/failed \+= 1;/.test(send) && !/else \{ await dropWelcomeDraft/.test(send),
    'a failed one stays drafted');
  ok(/drafted: drafts\.length - sent - skipped/.test(send), 'the answer says how many are left');
}

console.log('\nthe screen: save one, then send the lot');
{
  const users = [
    { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1, welcome_pending: 1 },
    { sub: 'u3', name: 'Priya Nair', role: 'editor', dept: 'Design', email: 'priya@ars.test', active: 1, welcome_pending: 1 },
  ];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  const d = window.document;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.confirm = () => true;
  const calls = [];
  const settings = {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
    notify: { email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', welcomePassword: true, holdWelcome: false },
  };
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/api/bootstrap')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          today: '2026-12-02', orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
          accessRequests: [], deptPeople: [], roster: [], users, me: users[0], settings,
          capabilities: { users: true, settings: true },
          welcomeDrafts: ['u2', 'u3'],
          meta: { channels: { email: true }, depts: ['Management', 'Sales', 'Design'] },
          dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
          workload: { rows: [], unassigned: 0 },
          tags: [], stakeholders: [],
        }),
      };
    }
    if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '2', seq: 2, changes: {} }) };
    if (url.includes('/welcome/draft')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, drafted: 3, mode: 'password' }) };
    }
    if (url.includes('/drafts/send')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, sent: 2, failed: 0, skipped: 0, drafted: 0, total: 2, people: [] }) };
    }
    if (url.includes('/api/mail/welcome/drafts')) return { ok: true, status: 200, json: async () => ({ ok: true, drafted: 0 }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = d.createElement('script');
  script.textContent = appJs;
  d.body.appendChild(script);
  await wait(400);

  // The app opens on the dashboard; Users is where the drafts are.
  window.location.hash = '#/users';
  window.eval('routeFromHash(); render();');
  await wait(120);
  const view = d.querySelector('#view');
  ok(!!view, 'the app painted');
  ok(/Drafted welcome mails/.test(view.textContent), 'Users says there are drafts');
  ok(/2 ready to send/.test(view.textContent), 'and how many');
  ok(/Ravi Kumar/.test(view.textContent) && /Priya Nair/.test(view.textContent), 'and who they are for');
  const sendAll = view.querySelector('[data-act="welcome-drafts-send"]');
  ok(!!sendAll && /Send all 2/.test(sendAll.textContent), 'with one button that sends them all');
  ok(!!view.querySelector('[data-act="welcome-drafts-clear"]'), 'and one that throws them away');

  // One person's dialog: two ways out.
  window.eval("ACTIONS['welcome-person']({ getAttribute: (k) => ({'data-id':'u2','data-name':'Ravi Kumar'}[k]) })");
  await wait(60);
  const form = d.querySelector('#modalForm');
  ok(!!form, 'the person dialog opens');
  ok(!!form.querySelector('[data-draft-save]'), 'with Save draft');
  ok(!!form.querySelector('button[type="submit"]'), 'and Send now');
  ok(/already saved/.test(form.textContent), 'and it says a draft is already saved for them');
  form.querySelector('input[name="password"]').value = 'ravi@1234';
  form.querySelector('[data-draft-save]').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(200);
  const saved = calls.filter((c) => c.url.includes('/welcome/draft')).pop();
  ok(!!saved && saved.method === 'POST', 'pressing Save draft posts it');
  ok(!!saved && saved.body && saved.body.password === 'ravi@1234', 'with the password, to be sealed');
  ok(!calls.some((c) => c.url.includes('/welcome') && !c.url.includes('draft') && c.method === 'POST'),
    'and nothing is mailed at that moment');

  // The one button.
  window.eval("ACTIONS['welcome-drafts-send']()");
  await wait(300);
  const sent = calls.filter((c) => c.url.includes('/drafts/send')).pop();
  ok(!!sent && sent.method === 'POST', 'Send all posts the batch');
  const again = calls.filter((c) => c.url.includes('/drafts/send'));
  ok(again.length === 1, 'once, not per person', String(again.length));
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
