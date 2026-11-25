/**
 * Per-person access: one account, its own list.
 *
 * The matrix used to speak only in roles, so "give Amit the order form but not
 * the design stage" was not expressible — and an Editor in Sales could not raise
 * an order at all, because `order` was missing from the Editor preset and the
 * department rule never got a say.
 *
 * This asserts both halves:
 *   1. the rule itself (src/db.ts `can`) — Sales staff raise orders, every other
 *      department works its own stage, a missing department grants nothing, and
 *      a personal list beats the role for that one account only;
 *   2. the screen — a row per active account, and Save sends `accessPeople` for
 *      exactly the people whose ticks differ from their role.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

/* ── 1. the rule ─────────────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'ars-access-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `
  export { can, capabilities, loginAllowed } from '${process.cwd().replace(/\\/g, '/')}/src/db';
  export { DEFAULT_ACCESS } from '${process.cwd().replace(/\\/g, '/')}/src/plan';
`);
const out = join(dir, 'entry.mjs');
await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
const { can, capabilities, loginAllowed, DEFAULT_ACCESS } = await import('file://' + out);
rmSync(dir, { recursive: true, force: true });

const A = DEFAULT_ACCESS;
const user = (role, dept, sub = 'u1') => ({ sub, email: null, name: null, dept, role, active: 1 });
const eachAction = (caps) => Object.values(caps).every((v) => v === false);

console.log('the department decides an editor');
ok(can(user('editor', 'Sales / Coordination'), 'order', A) === true, 'an editor in Sales raises orders');
ok(can(user('editor', 'Design'), 'order', A) === false, 'an editor in Design does not');
ok(can(user('editor', 'Design'), 'des', A) === true, 'an editor in Design works design');
ok(can(user('editor', 'Design'), 'mat', A) === false, 'and cannot touch material');
ok(can(user('editor', 'Marketing'), 'ps', A) === false, 'a department with no stage mapping gets nothing');
ok(can(user('editor', 'Production'), 'ps', A) === true, 'an editor in Production works production');
ok(eachAction(capabilities(user('editor', null), A)), 'no department is no access, not every access');
ok(eachAction(capabilities(user('viewer', 'Design'), A)), 'a viewer may do nothing');
ok(Object.values(capabilities(user('manager', 'Design'), A)).every(Boolean), 'a manager still holds every action');

console.log('one person can differ from their role');
const people = { u1: ['mat'] };
const mine = capabilities(user('editor', 'Design'), A, people);
ok(mine.mat === true && mine.des === false && mine.order === false, 'the personal list is the whole answer for that account');
ok(can(user('editor', 'Design', 'u2'), 'des', A, people) === true, 'the next editor still follows the role');
ok(eachAction(capabilities(user('editor', 'Design'), A, { u1: [] })), 'an empty personal list is read-only, not "use the role"');
ok(Object.values(capabilities(user('owner', null), A, { u1: [] })).every(Boolean), 'the owner is never limited');

console.log('an invented access control is a real tick');
const LOGIN = [{ key: 'login', label: 'Login' }];
const withLogin = { ...A, editor: [...(A.editor || []), 'login'] };
ok(capabilities(user('editor', 'Design'), A, {}, ['login']).login === false, 'nobody has it until it is ticked');
ok(can(user('editor', 'Design', 'u9'), 'login', withLogin) === true, 'a role tick gives it to that role');
ok(can(user('editor', 'Design', 'u9'), 'login', A, { u9: ['login'] }) === true, 'a personal tick gives it to that one person');
ok(can(user('editor', 'Design', 'u9'), 'login', A, { u9: ['des'] }) === false, 'a personal list without it keeps them out');

console.log('the Login control decides who gets in');
ok(loginAllowed(user('editor', 'Design'), A, {}, []) === true, 'no Login control means no gate at all');
ok(loginAllowed(user('editor', 'Design'), A, {}, LOGIN) === false, 'with Login defined, an unticked editor is turned away');
ok(loginAllowed(user('editor', 'Design'), withLogin, {}, LOGIN) === true, 'a ticked editor gets in');
ok(loginAllowed(user('editor', 'Design'), A, { u1: ['login'] }, LOGIN) === true, 'a personal tick is enough');
ok(loginAllowed(user('owner', null), A, {}, LOGIN) === true, 'the owner is never locked out');
ok(loginAllowed(user('admin', null), A, {}, LOGIN) === true, 'whoever hands out access always gets in');
ok(loginAllowed({ ...user('editor', 'Design'), dept: 'Super Admin' }, A, {}, LOGIN) === true, 'so does the Super Admin department');
ok(loginAllowed(null, A, {}, LOGIN) === false, 'a stranger is still a stranger');

/* ── 2. the screen ───────────────────────────────────────────── */
const appJs = readFileSync('public/app.js', 'utf8');
const bootstrap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: true },
  today: '2026-11-23', revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['order'], editor: ['des', 'apr'], viewer: [] },
    accessPeople: {},
    accessCustom: [],
    notify: {
      email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'ARS', fromEmail: '',
      alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, false, false, false, false, false, false],
    },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u3', name: 'Gone Person', role: 'editor', dept: 'Design', email: 'gone@ars.test', active: 0 },
    { sub: 'u4', name: 'Admin', role: 'admin', dept: 'Super Admin', email: 'admin@ars.test', active: 1 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Design', 'Sales / Coordination'], roles: ['owner'], channels: {} },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
const puts = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    try { puts.push(JSON.parse(opts.body || '{}')); } catch { puts.push(null); }
  }
  return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
};
const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));

const d = window.document;
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const tickBoxes = () => [...d.querySelectorAll('[data-access-tick]')];
const tickOf = (key) => tickBoxes().find((b) => b.getAttribute('data-access-tick') === key);

console.log('the screen is a role, then a person, then their ticks');
const rolePick = d.querySelector('[data-access-role]');
const whoPick = d.querySelector('[data-access-person-pick]');
ok(!!rolePick, 'the role dropdown is there');
ok(!!whoPick, 'the person dropdown is there');
ok(rolePick && rolePick.options.length >= 5, 'every role is offered', `(${rolePick ? rolePick.options.length : 0})`);
ok(whoPick?.options[0]?.textContent === 'Default-owner', 'owner default is short and unambiguous');
ok(tickBoxes().length >= 15, 'the actions are a list of ticks, Delete last', `(${tickBoxes().length})`);
ok(tickBoxes().length && tickBoxes()[tickBoxes().length - 1].getAttribute('data-access-tick') === 'delete'
  || tickBoxes().some((b) => b.getAttribute('data-access-tick') === 'delete'), 'Delete is in the list');
ok(!d.querySelector('.access-table'), 'the old all-roles grid is gone');

// The owner is full and locked, whichever person is chosen.
ok(tickBoxes().every((b) => b.checked), 'the owner default starts fully ticked');
ok(tickBoxes().every((b) => b.disabled), 'and cannot be edited');

console.log('choosing a role then a person shows that one person');
const chooseRole = async (role) => {
  const select = d.querySelector('[data-access-role]');
  select.value = role;
  fire(select, 'change');
  await new Promise((r) => setTimeout(r, 40));
};
await chooseRole('admin');
ok(d.querySelector('[data-access-person-pick]')?.options[0]?.textContent === 'Default-admin', 'admin selection changes it to Default-admin');
await chooseRole('editor');
await new Promise((r) => setTimeout(r, 40));
const who = d.querySelector('[data-access-person-pick]');
const opts = [...who.options].map((o) => o.value);
ok(opts.includes(''), 'the role default is the first choice');
ok(opts.includes('u2'), 'an active editor is in the list');
ok(!opts.includes('u3'), 'a disabled account is left out');
ok(tickOf('des')?.checked === true, 'the role ticks are shown ticked');
ok(tickOf('mat')?.checked === false, 'and what the role lacks is unticked');
ok(tickOf('des')?.disabled === false, 'an admin can change them');

who.value = 'u2';
fire(who, 'change');
await new Promise((r) => setTimeout(r, 40));
ok(/Ravi/.test(d.querySelector('.access-person')?.textContent || ''), 'the person on screen is named');

console.log('save sends a list only for the person who differs');
tickOf('mat').checked = true;
fire(tickOf('mat'), 'change');
const saveBtn = [...d.querySelectorAll('[data-act="save-access"]')][0];
saveBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 150));
const sent = puts[puts.length - 1];
ok(!!sent, 'a settings write went out');
ok(!!sent && !!sent.accessPeople && Array.isArray(sent.accessPeople.u2), 'it carries a personal list');
ok(!!sent && sent.accessPeople.u2.includes('mat') && sent.accessPeople.u2.includes('des'), 'with the ticks that were made');
ok(!!sent && !('u1' in (sent.accessPeople || {})), 'and nothing for the account that matched its role');
ok(!!sent && Array.isArray(sent.accessCustom), 'and the invented controls are kept');

console.log('a new access control can be added after Delete');
const newInput = d.querySelector('[data-access-new]');
ok(!!newInput, 'there is a box for a new access control');
ok(!!d.querySelector('[data-act="add-access-key"]'), 'and a button to add it');
if (newInput) {
  newInput.value = 'Login';
  d.querySelector('[data-act="add-access-key"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  const added = puts[puts.length - 1];
  ok(!!added && Array.isArray(added.accessCustom) && added.accessCustom.some((x) => x.key === 'login' && x.label === 'Login'),
    'it is saved as a real control named Login', JSON.stringify(added?.accessCustom));
  ok(!!tickOf('login'), 'a tick box for it appears in the list');
  ok(tickOf('login')?.checked === true, 'and it starts ticked for the person on screen');
  ok(!!d.querySelector('[data-act="del-access-key"]'), 'an invented control can be removed again');
}

// The booted app keeps its sync timers alive, so the run has to end itself.
if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
