/**
 * Mailing one person their password, once.
 *
 * The shop sets every account's password by hand (`name@123`) and then has to
 * tell each person what it is. The CRM cannot read a stored password back - it
 * keeps a one-way hash - so the only honest route is for the person who typed
 * the password to hand it to the mail on its way out.
 *
 *   · empty field  -> the code shape: a one-time code, they set their own;
 *   · typed field  -> that password, in that person's card, once;
 *   · a plain re-send (the batch, or the same button with nothing typed) can
 *     never start carrying a password on its own;
 *   · nothing is printed back to the sender's screen, and the log never holds
 *     the word.
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('the mail can carry a typed password, and only when it is typed');
{
  const out = await build({ entryPoints: ['src/mail.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent' });
  const mail = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  const m = mail.buildWelcomeMail({
    to: 'amit@ars.test', name: 'Amit Pawar', email: 'amit.design@ars.test', role: 'Editor', dept: 'Design',
    origin: 'https://cloud.arssolartech.co.in', password: 'amit@1234', addedBy: 'Rushikesh Dhumal',
    firm: 'ARS Solartech', day: '2026-12-02', sentBy: 'ARS Solartech <admin@ars.test>',
    message: 'Hello {{name}},\n\nOur CRM is ready. Sign in with the details below and keep them safe.',
  });
  ok((m.html.match(/amit@1234/g) || []).length === 1, 'the password is in the mail once');
  ok(/Login ID/.test(m.html) && /amit\.design@ars\.test/.test(m.html), 'beside the login id, in the card');
  ok(/(save|keep) your (credentials|password|details)/i.test(m.html), 'and the line that says to keep it');
}

console.log('\na re-send cannot smuggle a password in by itself');
{
  const fn = worker.slice(worker.indexOf('async function sendWelcome('), worker.indexOf('/**\n * The morning briefing'));
  ok(/const withPassword = !!typed/.test(fn), 'the decision lives in one place');
  ok(/&& \(!opts\.resend \|\| opts\.typedPassword === true\)/.test(fn),
    'a re-send carries a password only when the admin typed one');
  const one = worker.slice(worker.indexOf("app.post('/api/users/:sub/welcome'"), worker.indexOf("app.post('/api/mail/welcome'"));
  ok(/const typed = typeof body\?\.password === 'string' \? body\.password\.trim\(\) : ''/.test(one),
    'the route reads the optional password');
  ok(/passwordProblem\(typed\)/.test(one), 'and refuses a weak one with the reason');
  ok(/password: typed \|\| null,/.test(one) && /typedPassword: !!typed/.test(one), 'then hands it to the one mail builder');
  ok(/return c\.json\(\{ ok: r\.status === 'sent', status: r\.status, error: r\.error, mode: r\.mode, to: target\.email \}\)/.test(one),
    'the answer carries the status, the shape and the address - never the password');
  ok(!/logEvent\([^;]*typed/.test(one), 'and the log names the fact, not the word');
  const batch = worker.slice(worker.indexOf("app.post('/api/mail/welcome'"), worker.indexOf("app.post('/api/notifications/retry'"));
  ok(!/password:/.test(batch), 'the batch never passes a password at all');
}

console.log('\nthe screen asks for it, and sends it only where it belongs');
{
  const users = [
    { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1, welcome_pending: 1 },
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
          meta: { channels: { email: true }, depts: ['Management', 'Sales'] },
          dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
          workload: { rows: [], unassigned: 0 },
        }),
      };
    }
    if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '2', seq: 2, changes: {} }) };
    if (url.includes('/welcome')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', mode: 'password', to: 'ravi@ars.test' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = d.createElement('script');
  script.textContent = appJs;
  d.body.appendChild(script);
  await wait(400);

  const act = window.eval('ACTIONS');
  ok(typeof act['welcome-person'] === 'function', 'Users still has one button per person');
  act['welcome-person']({ getAttribute: (k) => ({ 'data-id': 'u2', 'data-name': 'Ravi Kumar' }[k]) });
  await wait(80);
  const form = d.querySelector('#modalForm');
  ok(!!form, 'and it opens a dialog instead of firing blind');
  const field = form.querySelector('input[name="password"]');
  ok(!!field, 'with one optional field: the password');
  ok(/optional/i.test(form.innerHTML), 'labelled as optional');
  ok(/Leave it empty/.test(form.textContent), 'and it says what happens when it is empty');
  ok(/only copy/.test(form.textContent), 'and that nothing is shown back afterwards');

  // Typed: the password travels with the request.
  field.value = 'ravi@1234';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  const typed = calls.filter((c) => c.method === 'POST' && c.url.includes('/welcome')).pop();
  ok(!!typed && typed.body && typed.body.password === 'ravi@1234', 'a typed password is posted to that person');

  // Empty: the code shape, and no password field in the request at all.
  act['welcome-person']({ getAttribute: (k) => ({ 'data-id': 'u2', 'data-name': 'Ravi Kumar' }[k]) });
  await wait(80);
  const form2 = d.querySelector('#modalForm');
  form2.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  const blank = calls.filter((c) => c.method === 'POST' && c.url.includes('/welcome')).pop();
  ok(!!blank && (!blank.body || !('password' in blank.body)), 'an empty field sends no password at all');
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
