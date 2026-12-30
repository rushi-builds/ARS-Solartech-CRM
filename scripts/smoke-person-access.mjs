/**
 * Per-person access: one account, its own list.
 *
 * The matrix used to speak only in roles, so "give Amit the order form but not
 * the design stage" was not expressible - and an Editor in Sales could not raise
 * an order at all, because `order` was missing from the Editor preset and the
 * department rule never got a say.
 *
 * This asserts both halves:
 *   1. the rule itself (src/db.ts `can`) - Sales staff raise orders, every other
 *      department works its own stage, a missing department grants nothing, and
 *      a personal list beats the role for that one account only;
 *   2. the screen - a row per active account, and Save sends `accessPeople` for
 *      exactly the people whose ticks differ from their role.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const fail = [];
const eq = (a, b, label) => ok(a === b, label, `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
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
// `capabilities` now also answers for the screens (`page_*`), which are a
// different question from "what may this account do". These checks are about the
// actions, so they look at those alone.
const actionsOnly = (caps) => Object.fromEntries(
  Object.entries(caps).filter(([k]) => !k.startsWith('page_')));
const eachAction = (caps) => Object.values(actionsOnly(caps)).every((v) => v === false);

console.log('the department decides an editor');
ok(can(user('editor', 'Sales / Coordination'), 'order', A) === true, 'an editor in Sales raises orders');
ok(can(user('editor', 'Design'), 'order', A) === false, 'an editor in Design does not');
ok(can(user('editor', 'Design'), 'des', A) === true, 'an editor in Design works design');
ok(can(user('editor', 'Design'), 'mat', A) === false, 'and cannot touch material');
ok(can(user('editor', 'Marketing'), 'ps', A) === false, 'a department with no stage mapping gets nothing');
ok(can(user('editor', 'Production'), 'ps', A) === true, 'an editor in Production works production');
ok(eachAction(capabilities(user('editor', null), A)), 'no department is no access, not every access');
// The sales desk's three acts are Sales work, so the department has to say yes
// before the preset does. They shipped as plain preset ticks first, which meant
// an Editor with no department - the account the check above exists for - could
// record enquiries and close deals dead while being allowed nothing else.
const salesActs = ['lead', 'lfup', 'lwon'];
const salesCaps = (u) => salesActs.filter((a) => capabilities(u, A)[a]);
eq(salesCaps(user('editor', 'Sales / Coordination')).join(','), 'lead,lfup',
  'a Sales editor works the desk, minus the closing judgement');
eq(salesCaps(user('editor', 'Design')).join(','), '',
  'and a Design editor has no enquiries to record');
eq(salesCaps(user('editor', null)).join(','), '',
  'nor does an editor with no department at all');
eq(salesCaps(user('sales rep', 'Sales / Coordination')).join(','), 'lead,lfup,lwon',
  'a sales rep closes his own deals');
eq(salesCaps(user('sales rep', 'Design')).join(','), 'lead,lfup,lwon',
  'and a rep keeps his desk even on another floor, because the role is the desk');
eq(salesCaps(user('viewer', 'Sales / Coordination')).join(','), '',
  'a viewer reads and does nothing');
ok(eachAction(capabilities(user('viewer', 'Design'), A)), 'a viewer may do nothing');
const managerCaps = actionsOnly(capabilities(user('manager', 'Design'), A));
ok(Object.entries(managerCaps).every(([key, value]) => (key === 'profile_activity' || key === 'assign_control') ? !value : value), 'manager holds existing actions, but private profile activity and the Assign control override need a grant');
ok(can(user('admin', null), 'profile_activity', A, {u1: []}), 'admin retains private profile access');
ok(!can(user('owner', null), 'profile_activity', A), 'owner does not get private profile activity by default');
ok(can(user('editor', 'Design'), 'profile_activity', A, {u1: ['profile_activity']}), 'an explicit personal grant works');
ok(!can(user('owner', null), 'assign_control', A), 'owner does not get Assign control by default');
ok(can(user('editor', 'Design'), 'assign_control', A, {u1: ['assign_control']}), 'an explicit personal grant gives Assign control');

console.log('one person can differ from their role');
const people = { u1: ['mat'] };
const mine = capabilities(user('editor', 'Design'), A, people);
ok(mine.mat === true && mine.des === false && mine.order === false, 'the personal list is the whole answer for that account');
ok(can(user('editor', 'Design', 'u2'), 'des', A, people) === true, 'the next editor still follows the role');
ok(eachAction(capabilities(user('editor', 'Design'), A, { u1: [] })), 'an empty personal list is read-only, not "use the role"');
ok(eachAction(capabilities(user('owner', null), A, { u1: [] })), 'an explicit empty Owner list denies actions');

console.log('the screens are a different question, and the owner is not exempt');
ok(can(user('owner', null), 'page_dashboard', A) === true, 'an owner sees the work pages its role holds');
// Changed on purpose: the backup route is gated on this tick, and the person who
// set the workspace up should be able to copy it. Only this one of the four admin
// screens moved; the roster, the devices and Settings' siblings did not.
ok(can(user('owner', null), 'page_activity', A) === true, 'and the activity trail, because a backup needs it');
ok(can(user('owner', null), 'page_users', A) === false, 'but still not the roster, which stays the admin\'s');
ok(can(user('admin', null), 'page_activity', A) === true, 'the admin always keeps its own Administration screens');
ok(can(user('admin', null), 'page_activity', { admin: [] }) === true,
  'even against a matrix that ticks nothing for it: the keys cannot lock themselves out');
ok(can(user('owner', null), 'page_activity', A, { u1: ['page_activity'] }) === true,
  'and an owner is given a screen the way anybody is: its own list first');
ok(can(user('owner', null), 'page_orders', A, { u1: ['page_activity'] }) === false,
  'a list of its own is the whole answer, so taking one screen away takes it');

console.log('a department rule speaks for everyone in it');
const deptRule = (dept, keys) => ({ [dept]: keys });
ok(can(user('editor', 'Design'), 'mat', A, {}, deptRule('Design', ['mat'])) === true,
  'a department rule can grant what the role does not have');
ok(can(user('editor', 'Design'), 'des', A, {}, deptRule('Design', [])) === false,
  'and an empty rule takes the department down to nothing');
ok(can(user('editor', 'Design', 'u2'), 'des', A, { u2: ['des'] }, deptRule('Design', [])) === true,
  'a person\'s own list still beats their department');
ok(can(user('editor', 'Design'), 'des', A, {}, {}) === true,
  'a department with no rule of its own follows its role, as before');
ok(can(user('editor', 'QA / QC'), 'qc', A, {}, deptRule('QA/QC', ['qc'])) === true,
  'an old spelling of the department name still matches');
ok(can(user('editor', 'Stores'), 'mat', A, {}, deptRule('Store', ['mat'])) === true,
  'and so does the Store/Stores pair');
ok(can(user('editor', 'Sales / Coordination'), 'order', A, {}, deptRule('Sales', ['order'])) === true,
  'Sales / Coordination is Sales');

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
ok(loginAllowed(user('owner', null), A, {}, LOGIN) === false, 'ordinary owner follows the login tick');
ok(loginAllowed(user('admin', null), A, {}, LOGIN) === true, 'whoever hands out access always gets in');
ok(loginAllowed({ ...user('editor', 'Design'), dept: 'Super Admin' }, A, {}, LOGIN) === false, 'a department name cannot bypass the login tick');
ok(loginAllowed(null, A, {}, LOGIN) === false, 'a stranger is still a stranger');

/* ── 2. the screen ───────────────────────────────────────────── */
const appJs = readFileSync('public/app.js', 'utf8');
const EIGHT = ['Sales', 'Design', 'Purchase', 'Store', 'Production', 'QA / QC', 'Dispatch', 'Management'];
const bootstrap = {
  // Access control is the Admin login's. This shop has given it to this owner
  // from the matrix itself, which is the one way an owner gets it - the Worker
  // says so in `accessControl`, and the card follows that answer.
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: true, accessControl: true },
  today: '2026-11-23', revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['order'], editor: ['des', 'apr'], admin: ['des', 'apr', 'mat'], viewer: [] },
    accessPeople: {},
    accessDept: {},
    accessCustom: [],
    accessVersion: 2,
    notify: {
      email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'ARS', fromEmail: '',
      alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, false, false, false, false, false, false],
    },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management', email: 'o@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u3', name: 'Gone Person', role: 'editor', dept: 'Design', email: 'gone@ars.test', active: 0 },
    { sub: 'u4', name: 'Amit Shah', role: 'admin', dept: 'Design', email: 'amit@ars.test', active: 1 },
    { sub: 'u5', name: 'Sana Qadri', role: 'editor', dept: 'QA / QC', email: 'sana@ars.test', active: 1 },
    { sub: 'u6', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: EIGHT, roles: ['owner', 'admin', 'manager', 'editor', 'viewer'], channels: {} },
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
// The card draws one page at a time now, so a test that is about a control has
// to open the page that control lives on - the same click a person makes.
const openPage = async (key) => {
  const tab = [...d.querySelectorAll('.acc-page')].find((t) => t.dataset.page === key);
  if (tab) tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 60));
};
const tickOf = (key) => tickBoxes().find((b) => b.getAttribute('data-access-tick') === key);
// Both are the app's own picker now: click the button, then the option - the
// same two clicks a person makes.
const pickOption = async (hook, value) => {
  const wrap = d.querySelector(hook);
  if (!wrap) return;
  const btn = wrap.querySelector('[data-act="pick-open"]');
  if (btn) btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  const opt = [...wrap.querySelectorAll('.pick-opt')].find((o) => o.dataset.value === value);
  if (opt) opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
};
const chooseDept = (dept) => pickOption('[data-access-dept]', dept);
const chooseWho = (sub) => pickOption('[data-access-person-pick]', sub);
const save = async () => {
  d.querySelector('[data-act="save-access"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
};

console.log('the screen is a department, then All-or-a-person, then their ticks');
const deptPick = d.querySelector('[data-access-dept]');
const whoPick = d.querySelector('[data-access-person-pick]');
ok(!!deptPick, 'the department picker is there');
ok(!!whoPick, 'the members picker is there');
ok(!!deptPick?.querySelector('.pick-btn') && !deptPick.querySelector('select'),
  'drawn by the app, not a native select - the same picker as Who works this step');
deptPick.querySelector('[data-act="pick-open"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 30));
const deptOptions = [...deptPick.querySelectorAll('.pick-opt')].map((o) => o.dataset.value);
ok(deptPick.querySelector('.pick-menu')?.hidden === false, 'clicking it opens the list');

console.log('a long list stops at the card and scrolls inside itself');
// jsdom has no layout, so the card's edge is stated outright: 440px down, and the
// list would start at 170. Anything below 440 is outside the card, which is the
// thing that put "+ Custom department…" out of reach.
const proto = window.Element.prototype;
const realRect = proto.getBoundingClientRect;
proto.getBoundingClientRect = function () {
  if (this.classList && this.classList.contains('access-card')) {
    return { top: 0, bottom: 440, left: 0, right: 900, height: 440, width: 900 };
  }
  if (this.classList && this.classList.contains('pick-menu')) {
    return { top: 170, bottom: 170, left: 0, right: 0, height: 0, width: 0 };
  }
  return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
};
const deptBtn = deptPick.querySelector('[data-act="pick-open"]');
deptBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
deptBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 30));
const opened = deptPick.querySelector('.pick-menu');
ok(/^\d+px$/.test(opened.style.maxHeight || ''), 'the list is given a height when it opens', opened.style.maxHeight);
ok(parseInt(opened.style.maxHeight, 10) <= 440 - 170, 'and that height ends before the card does');
ok(opened.style.overflowY === 'auto', 'so a longer list scrolls instead of spilling out');
ok(window.eval('pickMenuCap(440, 170, 900)') === 260, 'the cap is the card edge, not a guess');
ok(window.eval('pickMenuCap(2000, 170, 900)') === 320, 'capped at 320px however tall the card is');
ok(window.eval('pickMenuCap(300, 290, 900)') === 140, 'and never squashed to nothing');
proto.getBoundingClientRect = realRect;
d.body.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(deptOptions[0] === '__all__', 'All departments comes first, where it is easy to find',
  deptOptions.join(' · '));
ok(JSON.stringify(deptOptions.slice(1, 1 + EIGHT.length)) === JSON.stringify(EIGHT),
  'then exactly the eight departments', deptOptions.join(' · '));
ok(deptOptions[deptOptions.length - 1] === '__custom__', 'with + Custom department… at the end');
ok(!deptOptions.includes('Super Admin') && !deptOptions.includes('Production Planning'), 'and none of the retired names');
ok(!deptOptions.includes('Super Admin') && !deptOptions.includes('Production Planning') && !deptOptions.includes('Inventory'),
  'and none of the retired names');
ok(whoPick?.querySelector('.pick-lbl')?.textContent === 'All (Everyone in this department)',
  'the closed control shows the whole label, unclipped');
ok(/Members/.test(d.querySelector('[data-access-card]')?.textContent || ''), 'the second picker is labelled Members');
const tabs = [...d.querySelectorAll('.acc-page')];
ok(tabs.length >= 13, 'the pages are a rail of tabs', `${tabs.length} tabs`);
ok(tabs.map((t) => t.querySelector('.acc-page-name').textContent).includes('Orders'),
  'every screen is a tab, named the way the sidebar names it');
ok(d.querySelector('.acc-detail-h')?.textContent === 'Orders',
  'and it opens on a page that has something to decide');
ok(tickBoxes().length >= 5, 'the controls of that page are the ticks', `(${tickBoxes().length})`);
ok(tickBoxes().some((b) => b.getAttribute('data-access-tick') === 'delete'), 'Delete is in the list');
ok(/^Open Orders$/.test(d.querySelector('[data-access-page]')?.parentElement.querySelector('span')?.textContent.trim() || ''),
  'the door is the first point');
ok(d.querySelectorAll('[data-access-tick]').length >= 5 && !/No access|View only|Everything/.test(d.textContent),
  'and every point below it is a thing the person can do');
ok(!/changes apply live/.test(d.querySelector('[data-access-card]')?.textContent || ''),
  'the instruction paragraph is gone - the two pickers say it themselves');

console.log('a department lists its own active people');
await chooseDept('Design');
whoPick.querySelector('[data-act="pick-open"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 30));
const whoOpts = [...whoPick.querySelectorAll('.pick-opt')].map((o) => o.dataset.value);
ok(whoPick.querySelector('.pick-opt.on')?.dataset.value === '', 'All is the one marked as chosen');
ok(whoPick.querySelectorAll('.pick-opt')[0].dataset.value === '', 'and it is the first row');
ok(whoOpts.includes('u2'), 'an active Design editor is in the list');
ok(whoOpts.includes('u4'), 'so is a Design admin');
ok(!whoOpts.includes('u3'), 'a disabled account is left out');
ok(!whoOpts.includes('u5'), 'and someone from another department is not here');

console.log('All edits the department rule; a person edits themselves');
await openPage('page_design');
ok(tickOf('des')?.checked === true, 'the department preview shows what its roles allow');
ok(tickOf('des')?.disabled === false, 'and an admin can change it');
await openPage('page_orders');
await chooseWho('u2');
ok(/Ravi/.test(d.querySelector('.access-person')?.textContent || ''), 'the person on screen is named');
await openPage('page_purchase');
ok(tickOf('mat')?.checked === false, 'their own ticks start from their role');
tickOf('mat').checked = true;
fire(tickOf('mat'), 'change');
await save();
const personal = puts[puts.length - 1];
ok(!!personal && Array.isArray(personal.accessPeople?.u2), 'saving a person sends a personal list');
ok(!!personal && personal.accessPeople.u2.includes('mat'), 'with the tick that was made');
ok(!!personal && !personal.accessDept?.Design, 'and does not touch the department rule');

await chooseDept('Design');
await chooseWho('');
await openPage('page_purchase');
tickOf('mat').checked = true;
fire(tickOf('mat'), 'change');
await save();
const deptSaved = puts[puts.length - 1];
ok(!!deptSaved && Array.isArray(deptSaved.accessDept?.Design), 'saving All sends a department rule',
  JSON.stringify(deptSaved?.accessDept));
ok(!!deptSaved && deptSaved.accessDept.Design.includes('mat') && deptSaved.accessDept.Design.includes('des'),
  'with exactly the ticks on screen');

console.log('a person with no list of their own shows what the department allows');
await chooseDept('Design');
await chooseWho('');
if (tickOf('order')) { tickOf('order').checked = false; fire(tickOf('order'), 'change'); }
await save();
await chooseWho('u4');
await openPage('page_orders');
ok(tickOf('order')?.checked === false,
  'what All took away is gone for the person too - they follow the department');
await openPage('page_purchase');
ok(tickOf('mat')?.checked === true, 'and everything the department still allows is still ticked');
await save();
const unchanged = puts[puts.length - 1];
ok(!!unchanged && !unchanged.accessPeople?.u4,
  'saving without a change leaves them following the department, not frozen on a copy');

console.log('a new access control can be added after Delete');
// An invented access is not a screen, so it lives on the Workspace tab - the
// page that holds everything that is not one of the twelve.
await openPage('page_workspace');
const newInput = d.querySelector('[data-access-new]');
ok(!!newInput, 'there is a box for a new access control');
ok(!!d.querySelector('[data-act="add-access-key"]'), 'and a button to add it');
if (newInput) {
  newInput.value = 'Login';
  d.querySelector('[data-act="add-access-key"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  ok(!puts.some((b) => Array.isArray(b.accessCustom) && b.accessCustom.some((x) => x.key === 'login')),
    'adding it writes nothing yet - the card waits for Save');
  ok(!!tickOf('login'), 'a tick box for it appears in the list');
  await save();
  const added = puts[puts.length - 1];
  ok(!!added && Array.isArray(added.accessCustom) && added.accessCustom.some((x) => x.key === 'login' && x.label === 'Login'),
    'and Save writes it as a real control named Login', JSON.stringify(added?.accessCustom));
  ok(!!d.querySelector('[data-act="del-access-key"]'), 'an invented control can be removed again');
}

console.log('a department that does not exist yet is still in the picker');
const dWrap = d.querySelector('[data-access-dept]');
const wasDept = dWrap.querySelector('.pick-lbl').textContent;
dWrap.querySelector('[data-act="pick-open"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 20));
const customOpt = [...dWrap.querySelectorAll('.pick-opt')].find((o) => o.dataset.value === '__custom__');
ok(!!customOpt, '+ Custom department… is in that list');
ok([...dWrap.querySelectorAll('.pick-opt')][0]?.dataset.value === '__all__',
  'and All departments is the very first option in it');
if (customOpt) {
  customOpt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  const m = d.querySelector('#modal');
  ok(!!m && /Custom department/.test(m.textContent), 'choosing it opens the dialog');
  const input = m && m.querySelector('input[name="dept"]');
  if (input) { input.value = 'Fabrication'; }
  const form = m && m.querySelector('#modalForm');
  if (form) form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 150));
  ok(d.querySelector('[data-access-dept] .pick-lbl')?.textContent === 'Fabrication',
    'and the name typed there is what the card then shows');
  const kept = d.querySelector('[data-access-dept]').querySelector('[data-act="pick-open"]');
  kept.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  ok([...d.querySelectorAll('[data-access-dept] .pick-opt')].some((o) => o.dataset.value === 'Fabrication'),
    'and it is in the list, so it can be edited instead of vanishing');
  kept.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await chooseDept(wasDept);
}

console.log('\nthe owner in the list can be given this screen, and only that');
{
  // An Owner is full access by role, so their other boxes mean nothing - but the
  // Users box is what decides whether that owner may open this screen, and the
  // admin has to be able to set it from here.
  // The card was left mid-edit by the block above, so the pick is made twice if
  // the first click lands while it is still repainting.
  await new Promise((r) => setTimeout(r, 250));
  await chooseDept('Management');
  await new Promise((r) => setTimeout(r, 250));
  if (!/Management/.test(d.querySelector('[data-access-dept] .pick-lbl')?.textContent || '')) {
    await chooseDept('Management');
    await new Promise((r) => setTimeout(r, 250));
  }
  await chooseWho('u6');
  await new Promise((r) => setTimeout(r, 250));
  await openPage('page_users');
  const usersTick = tickOf('users');
  ok(!!usersTick, 'the owner is in the members list with a Users box');
  ok(usersTick && !usersTick.disabled, 'and that box is live, unlike the rest of an owner\'s list');
  ok(/action ticks control their access/.test(d.querySelector('[data-access-card]').textContent),
    'the card explains that Owner actions follow the ticks');
  puts.length = 0;
  if (usersTick) {
    usersTick.checked = true;
    usersTick.dispatchEvent(new window.Event('change', { bubbles: true }));
    await save();
  }
  const body = puts[puts.length - 1] || {};
  ok(Array.isArray(body.accessPeople?.['u6']) && body.accessPeople['u6'].includes('users'),
    'saving writes exactly that one key for the owner', JSON.stringify(body.accessPeople?.['u6']));
  // Ticking a control opens the screen it acts on, and nothing else: the list is
  // that page plus the tick, not a copy of every screen the owner could open.
  ok((body.accessPeople?.['u6'] || []).filter((k) => k.startsWith('page_')).join('|') === 'page_users',
    'and the screen it needs, not a frozen copy of every screen it can open',
    JSON.stringify(body.accessPeople?.['u6']));

  // The other boxes stay shut for an owner: role already says yes.
  await openPage('page_orders');
  ok(!!tickOf('order') && !tickOf('order').disabled, 'an administrator can edit the Owner order action');

  // Your own account is the one thing nobody edits here: an owner cannot hand
  // themselves this screen, which is exactly why an admin has to.
  await chooseWho('u1');
  await new Promise((r) => setTimeout(r, 250));
  await openPage('page_users');
  ok(!!tickOf('users')?.disabled, 'and your own Users box stays locked');
}

// The booted app keeps its sync timers alive, so the run has to end itself.
if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
