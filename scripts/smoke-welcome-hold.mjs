/**
 * Held welcomes: add the team now, tell them once.
 *
 * The shop adds people one at a time, and a welcome per person meant the mail
 * arrived while they were still typing the next account - and eleven people in
 * an afternoon meant eleven separate mails. So the mail can be held:
 *
 *   · while it is held, creating an account sends nothing and marks that person
 *     as still waiting (`users.welcome_pending`);
 *   · one send from Users afterwards reaches exactly the people who are still
 *     waiting - not the team a second time, and not the people who were added
 *     and welcomed long ago;
 *   · a send that fails leaves the person waiting, so nothing is quietly lost.
 *
 * What this file proves: the column exists in the repair list, the creation route
 * reads the hold switch, the batch route filters on the flag and clears it only
 * on a send that worked, and the two screens behave - the strip on Users with a
 * count and a button, and the switch in Settings that saves.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/routes-identity.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-comms.ts', 'utf8');
const db = readFileSync('src/db.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
const plan = readFileSync('src/plan.ts', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('the server keeps a list of who is still waiting');
{
  ok(/ALTER TABLE users ADD COLUMN welcome_pending INTEGER NOT NULL DEFAULT 0/.test(schema),
    'the column is in the repair list, so a live database gets it');
  ok(/welcome_pending/.test(db.split('const USER_COLS')[1].split(';')[0]),
    'it travels with every user row the client reads');
  ok(/export async function setWelcomePending/.test(db), 'and there is one way to write it');
  ok(/holdWelcome: false/.test(plan), 'the hold starts off: one new joiner is the common case');
  ok(/holdWelcome/.test(worker), 'the worker reads the switch back');
}

console.log('\ncreating an account while held mails nobody, and says it is owed');
{
  const route = worker.slice(worker.indexOf("app.post('/api/users'"), worker.indexOf("app.patch('/api/users/:sub'"));
  ok(/settings\.notify\.holdWelcome === true/.test(route), 'the creation route asks the hold switch');
  ok(/const held = body\.mail !== false && settings\.notify\.holdWelcome === true/.test(route),
    'and a held account is a deliberate state, not a failed send');
  ok(/if \(owesWelcome\) await setWelcomePending\(c\.env\.DB, user\.sub, true\)/.test(route),
    'the person is written down as still waiting');
  ok(/held, \.\.\.await receipt\(c\)/.test(route), 'and the answer tells the screen it was held');
  ok(!/if \(held\) await sendWelcome/.test(route), 'nothing is sent while it is held');
}

console.log('\nthe batch reaches the people who are waiting, and nobody else');
{
  const route = worker.slice(worker.indexOf("app.post('/api/mail/welcome'"), worker.indexOf("app.post('/api/notifications/retry'"));
  ok(/const pendingOnly = body\?\.pending === true/.test(route), 'the batch can be asked for the waiting ones only');
  ok(/\.filter\(\(u\) => !pendingOnly \|\| !!u\.welcome_pending\)/.test(route), 'and filters on the flag');
  ok(/if \(r\.status === 'sent'\) \{ sent \+= 1; await setWelcomePending\(db, u\.sub, false\); \}/.test(route),
    'a send that worked clears the flag');
  ok(/else \{[\s\S]{0,220}?failed \+= 1;[\s\S]{0,200}?setWelcomePending\(db, u\.sub, true\)/.test(route),
    'a send that failed leaves the person waiting');
  ok(/pending: waiting/.test(route), 'and the answer carries how many are still owed');
  ok(/out\.push\(\{ to: u\.email, name: u\.name \|\| '', status: r\.status, error: r\.error \}\)/.test(route),
    'and the answer names people, never a code or a password');
  const one = worker.slice(worker.indexOf("app.post('/api/users/:sub/welcome'"), worker.indexOf("app.post('/api/mail/welcome'"));
  ok(/setWelcomePending\(c\.env\.DB, target\.sub, r\.status !== 'sent'\)/.test(one),
    'sending one person a welcome settles their flag too');
}

const users = [
  { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1, accessControl: true },
  { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1 },
  { sub: 'u3', name: 'Ketan Patil', role: 'manager', dept: 'Sales', email: 'ketan@ars.test', active: 1, welcome_pending: 1 },
  { sub: 'u4', name: 'Priya Nair', role: 'editor', dept: 'Design', email: 'priya@ars.test', active: 1, welcome_pending: 1 },
  { sub: 'u5', name: 'Sana Shaikh', role: 'viewer', dept: 'Production', email: '', active: 1, welcome_pending: 1 },
];

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.confirm = () => true;

const calls = [];
const state = {
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
    notify: {
      email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'alerts@ars.test',
      welcomePassword: true, welcomeCc: 'info@ars.test', holdWelcome: false,
    },
  },
};
const base = {
  today: '2026-11-27', orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  accessRequests: [], deptPeople: [], roster: [],
  meta: { channels: { email: true }, depts: ['Management', 'Sales', 'Design', 'Production'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  workload: { rows: [], unassigned: 0 },
};
window.fetch = async (path, opts = {}) => {
  const url = String(path);
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ url, method, body });
  if (url.includes('/api/bootstrap')) {
    return { ok: true, status: 200, json: async () => ({ ...base, users, me: users[0], settings: state.settings, capabilities: { users: true, settings: true } }) };
  }
  if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '9', seq: 9, changes: {} }) };
  if (url.includes('/api/mail/welcome')) {
    return {
      ok: true, status: 200,
      json: async () => ({
        ok: true, sent: 2, failed: 0, skipped: 0, pending: 0, total: 2,
        people: [{ to: 'ketan@ars.test', status: 'sent' }, { to: 'priya@ars.test', status: 'sent' }],
      }),
    };
  }
  if (method === 'PUT' && url.includes('/api/settings')) {
    state.settings = { ...state.settings, notify: body.notify };
    return { ok: true, status: 200, json: async () => ({ revision: '10', seq: 10, changes: { settings: true }, settings: state.settings }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(400);

const go = async (hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(400);
};

console.log('\nUsers says who is still waiting, with the button next to it');
{
  await go('#/users');
  await wait(700);
  const strip = d.querySelector('.welcome-owed');
  ok(!!strip, 'the strip is on the page');
  ok(/2 people have not been told yet/.test(strip.textContent.replace(/\s+/g, ' ')), 'it counts the waiting people',
    (strip.textContent.replace(/\s+/g, ' ').match(/\d+ people[^.]*/) || [''])[0]);
  ok(/Ketan Patil/.test(strip.textContent) && /Priya Nair/.test(strip.textContent), 'and names them');
  ok(!/Sana Shaikh/.test(strip.textContent), 'a person with no address is not counted as waiting for a mail');
  const btn = strip.querySelector('[data-act="welcome-pending"]');
  ok(!!btn && /Send them all now/.test(btn.textContent), 'the button says what it does', btn ? btn.textContent : '');

  // The row says it too, so one person can be found without reading the
  // paragraph - and a person who was told carries no mark.
  const rows = [...d.querySelectorAll('tbody tr')];
  const rowOf = (name) => (rows.find((r) => new RegExp(name).test(r.textContent)) || {}).textContent || '';
  ok(/welcome pending/.test(rowOf('Ketan Patil')), 'the waiting person is marked in their own row');
  ok(!/welcome pending/.test(rowOf('Ravi Kumar')), 'and somebody who has been told is not');
  ok(!/welcome pending/.test(rowOf('Sana Shaikh')), 'and neither is a person with no address to mail');

  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(500);
  const call = calls.filter((c) => c.url.includes('/api/mail/welcome')).pop();
  ok(!!call, 'clicking it sends the batch');
  ok(call.body && call.body.pending === true, 'asking for the waiting ones only, not the whole team',
    JSON.stringify(call.body));
  ok(!d.querySelector('.welcome-owed'), 'and the strip is gone once everybody has been told');
}

console.log('\n"The later" button: the strip steps aside, the mails wait in Settings');
{
  // A fresh page: the batch above settled everybody, so the waiting state is set
  // again the way the server would hand it over.
  await go('#/users');
  await wait(500);
  window.eval(`
    S.d.users = S.d.users.map((u) => (u.sub === 'u3' || u.sub === 'u4') ? { ...u, welcome_pending: 1 } : u);
    S.d.settings = { ...S.d.settings, notify: { ...(S.d.settings.notify || {}), welcomeHold: [] } };
  `);
  await go('#/dashboard');
  await go('#/users');
  await wait(700);
  const strip = d.querySelector('.welcome-owed');
  ok(!!strip, 'the strip is back while the mail is owed');
  const later = strip && strip.querySelector('[data-act="welcome-later"]');
  ok(!!later && /Send it later/.test(later.textContent), 'and it offers both: now, or later',
    later ? later.textContent : '');

  later.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(400);
  const put = calls.filter((c) => c.method === 'PUT' && c.url.includes('/api/settings')).pop();
  ok(!!put && put.body && put.body.notify && Array.isArray(put.body.notify.welcomeHold),
    'later writes the list of people put off', JSON.stringify(put && put.body && put.body.notify && put.body.notify.welcomeHold));
  ok(!!put && ['u3', 'u4'].every((x) => put.body.notify.welcomeHold.includes(x)),
    'with both waiting people on it', JSON.stringify(put && put.body.notify.welcomeHold));
  ok(!d.querySelector('.welcome-owed'), 'and the strip stops chasing them');

  // The reminder moves into the welcome card, where the mail is set up.
  window.eval('S.d.doors = S.d.doors || {}; S.d.doors.welcome = true;');
  await go('#/settings');
  await wait(600);
  const waitBox = d.querySelector('.welcome-wait');
  ok(!!waitBox, 'the welcome card carries the waiting list');
  ok(!!waitBox && /2 waiting to be sent/.test(waitBox.textContent.replace(/\s+/g, ' ')),
    'counting them', waitBox ? waitBox.textContent.replace(/\s+/g, ' ').slice(0, 70) : '');
  ok(!!waitBox && /Ketan Patil/.test(waitBox.textContent) && /Priya Nair/.test(waitBox.textContent),
    'naming each person');
  const sends = waitBox ? waitBox.querySelectorAll('[data-act="welcome-person"]') : [];
  ok(sends.length === 2, 'with one Send per person', String(sends.length));
  ok(!!sends[0] && !!sends[0].dataset.id, 'each carrying its own account id', sends[0] && sends[0].dataset.id);
  ok(!/Sana Shaikh/.test(waitBox ? waitBox.textContent : ''),
    'and nobody without an address, because there is no mail to wait with');
}

console.log('\nSettings is where the hold is switched, and it saves');
{
  await go('#/settings');
  await wait(500);
  const box = d.querySelector('[data-notify="holdWelcome"]');
  ok(!!box, 'the switch is in the welcome card');
  ok(box && box.checked, 'on by default: a person with an account is told how to sign in');
  const card = box ? box.closest('.mail-feature') : null;
  ok(!!card && /Mail a welcome to every new account/.test(card.textContent), 'and the switch says what it does');
  ok(!!card && /marked as waiting/.test(card.textContent.replace(/\s+/g, ' ')),
    'and that switching it off only holds the mail, it does not lose it');

  box.checked = false;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  const save = d.querySelector('[data-act="mail-save"]');
  ok(!!save, 'the card still has its own Save');
  save.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(400);
  const put = calls.filter((c) => c.method === 'PUT' && c.url.includes('/api/settings')).pop();
  ok(!!put, 'saving writes the settings');
  ok(put.body && put.body.notify && put.body.notify.holdWelcome === true,
    'and the hold travels with it', JSON.stringify(put.body && put.body.notify && put.body.notify.holdWelcome));
  ok(put.body && put.body.notify.welcomePassword === true && put.body.notify.welcomeCc === 'info@ars.test',
    'without dropping the rest of the welcome settings');
}

console.log('\nadding somebody while the hold is on says so, instead of pretending it sent');
{
  await go('#/users');
  await wait(700);
  const add = d.querySelector('[data-act="add-user"]');
  ok(!!add, 'the Add person button is where it was');
  add.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(200);

  // The server answers "held", which is what the screen has to repeat.
  const answered = window.fetch;
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    if (url.includes('/api/users') && (opts.method || '').toUpperCase() === 'POST') {
      calls.push({ url, method: 'POST', body: opts.body ? JSON.parse(opts.body) : null });
      return {
        ok: true, status: 200,
        json: async () => ({
          ok: true, held: true, welcome: null,
          user: { sub: 'u9', name: 'New Person', email: 'new@ars.test', role: 'viewer', dept: 'Design', active: 1, welcome_pending: 1 },
        }),
      };
    }
    return answered(path, opts);
  };

  const form = d.querySelector('#modalForm');
  ok(!!form, 'the add form opened');
  form.querySelector('[name="name"]').value = 'New Person';
  form.querySelector('[name="name"]').dispatchEvent(new window.Event('input', { bubbles: true }));
  form.querySelector('[name="email"]').value = 'new@ars.test';
  form.querySelector('[name="email"]').dispatchEvent(new window.Event('input', { bubbles: true }));
  // The field came back: it is pre-filled by the office rule, follows the name,
  // and is there to be typed over.
  const pwField = form.querySelector('[name="password"]');
  ok(!!pwField, 'the add form has a password field to read and to type over');
  ok(pwField && pwField.value === 'New@123', 'it follows the name as it is typed', pwField ? pwField.value : '');
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(700);
  const created = calls.filter((c) => c.method === 'POST' && c.url.includes('/api/users')).pop();
  ok(created && created.body && !('password' in created.body),
    'the rule\'s own word is left to the server, so a short name is not refused',
    created && JSON.stringify(created.body && created.body.password));

  const toasts = d.querySelector('#toasts').textContent.replace(/\s+/g, ' ');
  ok(/Added, mail held/.test(toasts) && /New Person · Viewer/.test(toasts),
    'the account is confirmed as created', toasts.slice(-90));
  ok(/welcome mail held/.test(toasts), 'and the screen says the mail was held, not sent');
  ok(/send it from Users/.test(toasts), 'with the one place to send it from');
}

console.log('\npeople are listed owners first, then A to Z');
{
  window.eval('S.d.workload = ' + JSON.stringify({
    unassigned: 1,
    rows: [
      { sub: 'u4', name: 'Priya Nair', role: 'editor', dept: 'Design', open: 2, late: 0, done: 1 },
      { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', open: 1, late: 0, done: 0 },
      { sub: 'u3', name: 'ketan Patil', role: 'manager', dept: 'Sales', open: 0, late: 0, done: 3 },
      { sub: 'u9', name: 'Zubin Mehta', role: 'owner', dept: 'Management', open: 0, late: 0, done: 0 },
      { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', open: 4, late: 1, done: 0 },
    ],
  }));
  await go('#/users');
  await wait(400);
  const card = [...d.querySelectorAll('.card')].find((c) => /Who is carrying what/.test(c.textContent));
  ok(!!card, 'the workload table is on the page');
  const names = card ? [...card.querySelectorAll('.who .cust')].map((x) => x.textContent.trim()) : [];
  ok(names.join(' | ') === 'Amol Sonar | Zubin Mehta | ketan Patil | Priya Nair | Ravi Kumar',
    'owners first, then everybody else A to Z', names.join(' | '));

  // And the directory under it answers in the same order.
  const rows = [...d.querySelectorAll('tr')].filter((tr) => tr.querySelector('[data-user-role]'));
  const dir = rows.map((tr) => (tr.querySelector('.who .cust') || {}).textContent || '')
    .map((t) => t.replace(/you|Dept super admin|mail off/g, '').trim());
  ok(/^(Amol Sonar|Ravi Kumar|Ketan Patil|Priya Nair|Sana Shaikh)$/.test(dir[0] || ''),
    'the directory starts with the owner', dir.slice(0, 3).join(' | '));
  const others = dir.slice(1);
  const alphabetical = others.every((name, i) => i === 0 || name.toLowerCase() >= others[i - 1].toLowerCase());
  ok(alphabetical, 'and the rest read A to Z', others.join(' | '));
}

console.log('\nevery row can hand out Owner, because a shop has several owners');
{
  await go('#/users');
  await wait(400);
  const rows = [...d.querySelectorAll('[data-user-role]')];
  ok(rows.length > 0, 'the users table has a role picker per person', String(rows.length));
  const other = rows.find((sel) => sel.dataset.current !== 'owner');
  const values = other ? [...other.options].map((o) => o.value) : [];
  ok(values.includes('owner'), 'Owner is one of the choices on somebody else\'s row', values.slice(0, 6).join(','));
  ok(!values.includes('__custom__') || values[values.length - 1] === '__custom__',
    'with + Custom role… still last');
}

console.log('\na password typed by hand is the one that is sent');
{
  await go('#/users');
  await wait(400);
  d.querySelector('[data-act="add-user"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(200);
  const form = d.querySelector('#modalForm');
  const name = form.querySelector('[name="name"]');
  name.value = 'Amit Pawar';
  name.dispatchEvent(new window.Event('input', { bubbles: true }));
  const pw = form.querySelector('[name="password"]');
  ok(pw.value === 'Amit@123', 'the rule fills it in from the name', pw.value);
  pw.value = 'ShopFloor#2026';
  pw.dispatchEvent(new window.Event('input', { bubbles: true }));
  // Typing a name again must not wipe a password somebody chose.
  name.value = 'Amit P';
  name.dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(pw.value === 'ShopFloor#2026', 'and typing over it keeps what was typed', pw.value);
  form.querySelector('[name="email"]').value = 'amit@ars.test';
  form.querySelector('[name="email"]').dispatchEvent(new window.Event('input', { bubbles: true }));
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(600);
  const sent = calls.filter((c) => c.method === 'POST' && c.url.includes('/api/users')).pop();
  ok(sent && sent.body && sent.body.password === 'ShopFloor#2026',
    'that password is the one the server is handed', sent && sent.body && sent.body.password);
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
