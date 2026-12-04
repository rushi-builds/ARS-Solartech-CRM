#!/usr/bin/env node
/**
 * Eight departments, and they mean something.
 *
 * The dropdown used to offer ten names, three of which were not departments at
 * all - "Super Admin" is a permission, "Production Planning" is the planning half
 * of Production, and "Stores" was Purchase with a different spelling. Renaming
 * them is only safe if the old spellings keep working, because accounts and
 * orders already carry them; that is what `foldDept` is for.
 *
 * This runs the real Worker and checks:
 *   · the list the app offers, and what it no longer offers;
 *   · every old spelling still gets the access it had (Sales / Coordination,
 *     Stores, QA/QC, Production Planning);
 *   · a department rule (Access screen → All) really governs its people, and a
 *     person's own list still beats it;
 *   · a department typed on the form lands on the current name;
 *   · the CSP lets the live socket connect, and a held delta is applied on wake.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

/* ── 1. the Worker ───────────────────────────────────────────────────── */
const PORT = 8819;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-depts-'));
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'),
  'dev', '--config', join(state, 'w.jsonc'), '--persist-to', join(state, 's'),
  '--port', String(PORT), '--ip', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (x) => { log += x; });
worker.stderr.on('data', (x) => { log += x; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

let up = false;
for (let i = 0; i < 120; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) { console.log(log.slice(-500)); process.exit(1); }

const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const EIGHT = ['Sales', 'Design', 'Purchase', 'Store', 'Production', 'QA / QC', 'Dispatch', 'Accounts', 'Management'];

const oc = cookieOf(await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
const boot = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json();

console.log('the list the app offers');
const offered = boot.meta.depts || [];
ok(JSON.stringify(offered.slice(0, 9)) === JSON.stringify(EIGHT), 'the eight, in the plant\'s order', offered.join(' · '));
for (const gone of ['Super Admin', 'Production Planning', 'Stores', 'QA/QC', 'Inventory']) {
  ok(!offered.includes(gone), `${gone} is not offered`, '');
}

const make = async (name, email, dept) => {
  const r = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name, email, password: 'EditorPass123!', role: 'editor', dept }) });
  return (await r.json()).user;
};
const login = async (email) => cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email, password: 'EditorPass123!' }) }));
const capsOf = async (cookie) => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie } })).json()).capabilities;

const people = {};
for (const [key, name, dept] of [
  ['sales', 'Ravi Sales', 'Sales / Coordination'],
  ['store', 'Imran Store', 'Stores'],
  ['qa', 'Sana QA', 'QA/QC'],
  ['design', 'Priya Design', 'Design'],
  ['planner', 'Sunil Planner', 'Production Planning'],
]) {
  const u = await make(name, `${key}@ars.test`, dept);
  people[key] = { sub: u.sub, cookie: await login(`${key}@ars.test`) };
}

console.log('\nan old spelling keeps the access it had');
const salesCaps = await capsOf(people.sales.cookie);
ok(salesCaps.order === true, 'Sales / Coordination can still raise orders');
ok((await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...H, cookie: people.sales.cookie },
  body: JSON.stringify({ customer: 'Legacy', qty: 5 }) })).status === 200, 'and the server lets it');
ok((await capsOf(people.store.cookie)).mat === true, 'Stores still works the material step');
ok((await capsOf(people.qa.cookie)).qc === true, 'QA/QC still clears QC');
ok((await capsOf(people.design.cookie)).order === false, 'Design still cannot raise orders');
const plannerCaps = await capsOf(people.planner.cookie);
ok(plannerCaps.ps === true && plannerCaps.pf === true, 'Production Planning is Production now, and keeps its stages');
// Overrides come from the role, not the department: the old planning map listed
// `ovr`, but an Editor never got it from there (the stage branch is the only one
// that consults the department map). Renaming must not invent a power, so this
// stays false - and a custom role in Production still inherits the map.
ok(plannerCaps.ovr === false, 'and no power it never actually had');

console.log('\na department typed on the form lands on the current name');
const typed = await make('New Store Person', 'newstore@ars.test', 'Stores');
ok(typed.dept === 'Store', 'Stores is stored as Store', String(typed.dept));
const typed2 = await make('New QC Person', 'newqc@ars.test', 'QA/QC');
ok(typed2.dept === 'QA / QC', 'QA/QC is stored as QA / QC', String(typed2.dept));

console.log('\nAccess screen → All → a department rule');
// The matrix is the Admin login's; the owner makes one and hands the work over.
const mkAdmin = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
    role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
ok(mkAdmin.status === 200, 'an Admin account holds the matrix', String(mkAdmin.status));
const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));
const putSettings = (patch) => fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
  body: JSON.stringify({ ...boot.settings, ...patch }) });
const salesOrderStatus = async () => (await fetch(`${BASE}/api/orders`, { method: 'POST',
  headers: { ...H, cookie: people.sales.cookie }, body: JSON.stringify({ customer: 'Rule', qty: 1 }) })).status;

await putSettings({ accessDept: { Sales: [] }, accessVersion: 4 });
ok((await capsOf(people.sales.cookie)).order === false, 'an empty Sales rule takes order entry away');
ok((await salesOrderStatus()) === 403, 'and the server refuses the write');
ok((await capsOf(people.design.cookie)).order === false, 'while Design is untouched');

await putSettings({ accessDept: { Sales: [] }, accessPeople: { [people.sales.sub]: ['order'] }, accessVersion: 4 });
ok((await capsOf(people.sales.cookie)).order === true, 'a personal list still beats the department rule');
ok((await salesOrderStatus()) === 200, 'and the write is allowed again');

await putSettings({ accessDept: {}, accessPeople: {}, accessVersion: 4 });
ok((await capsOf(people.sales.cookie)).order === true, 'with no rule, Sales follows its role again');

console.log('\nthe reload does not untick what was ticked');
const before = (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json()).settings;
const untick = { ...before.access, editor: (before.access.editor || []).filter((a) => a !== 'order') };
await putSettings({ access: untick, accessVersion: 4 });
const reload1 = (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json()).settings;
ok(!(reload1.access.editor || []).includes('order'), 'a reload reads back the unticked matrix, not the default');
ok(reload1.accessVersion === 5, 'and the stored matrix stays on the current rules', String(reload1.accessVersion));
// A save carrying the current version keeps the untick - that is the reload case
// above. A save from an *older* tab (no version) is upgraded instead, because its
// matrix was written before the tick governed order: revoking on that evidence
// would take order entry away from every Sales editor at once. The trade-off is
// deliberate and this pins both halves.
await putSettings({ ...before, access: {...untick, editor: [...untick.editor, 'order']}, accessVersion: 4 });
await putSettings({ ...before, accessVersion: undefined, access: untick });
const reload2 = (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json()).settings;
ok((reload2.access.editor || []).includes('order'), 'an older tab upgrades rather than revokes');
await putSettings({ access: untick, accessVersion: 4 });
const reload3 = (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json()).settings;
ok(!(reload3.access.editor || []).includes('order'), 'and the next current-version save untickes it again');

console.log('\nthe live socket is allowed by the CSP');
const page = await fetch(`${BASE}/`);
const csp = page.headers.get('content-security-policy') || '';
ok(/connect-src 'self' wss:/.test(csp), 'connect-src allows wss:', csp.match(/connect-src[^;]*/)?.[0] || 'missing');

/* ── 2. the screen ───────────────────────────────────────────────────── */
console.log('\nthe form offers the same list, and the four roles');
const appJs = readFileSync('public/app.js', 'utf8');
const snapshot = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 },
  today: '2026-11-25', revision: '1', seq: 1,
  settings: { ...boot.settings },
  users: [{ sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0,
  meta: { ...boot.meta },
  capabilities: boot.capabilities,
};
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), { url: 'https://x.test/#/settings',
  runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.fetch = async (p) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(snapshot)) };
  return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
};
const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));

const d = window.document;
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
// The Add-user form, opened the way the button opens it.
window.eval('addUserModal()');
await new Promise((r) => setTimeout(r, 120));
const modal = d.querySelector('#modal');
const picker = modal ? modal.querySelector('[data-dept-picker]') : null;
const deptSel = picker ? picker.querySelector('[data-dept-add]') : null;
const roleSel = modal ? [...modal.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'viewer')) : null;
ok(!!picker, 'the add-user form has a department picker');
if (roleSel) {
  const roles = [...roleSel.options].map((o) => o.value);
  ok(['owner', 'admin', 'manager', 'editor', 'viewer'].every((r) => roles.includes(r)),
    'and offers all five roles, Owner included', roles.join(' · '));
  ok([...roleSel.options][[...roleSel.options].length - 1].value === '__custom__', 'with + Custom role… last');
} else {
  ok(false, 'the add-user form has a role picker');
}
if (deptSel) {
  const opts = [...deptSel.options].map((o) => o.value).filter(Boolean);
  ok(JSON.stringify(opts.slice(0, 9)) === JSON.stringify(EIGHT), 'the form offers the nine', opts.join(' · '));
  ok(!opts.includes('Super Admin') && !opts.includes('Admin'), 'and neither Admin nor Super Admin is a department');
} else {
  ok(false, 'a department picker is on screen');
}

/*
 * Two floors on one card: picking a second department must append, not replace,
 * and the order is the whole point - the first pick is the primary, the one the
 * profile card shows.
 */
console.log('\nthe picker takes more than one department, in order');
if (picker) {
  const hiddenList = picker.querySelector('input[name="depts"]');
  const hiddenOne = picker.querySelector('input[name="dept"]');
  const chips = picker.querySelector('[data-dept-chips]');
  const custom = picker.querySelector('[data-dept-custom]');
  const addBtn = picker.querySelector('[data-dept-add-btn]');
  const pick = async (value) => {
    deptSel.value = value;
    deptSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  };
  await pick('Design');
  await pick('Dispatch');
  ok(JSON.parse(hiddenList.value).join(' · ') === 'Design · Dispatch', 'two picks are kept, in the order they were picked', hiddenList.value);
  ok(hiddenOne.value === 'Design', 'the first pick is the primary', hiddenOne.value);
  ok(chips.querySelectorAll('[data-dept-chip]').length === 2, 'both are drawn as chips');
  ok(chips.querySelector('.dept-chip.is-primary b').textContent === 'Design', 'and the first chip is marked primary');
  ok(![...deptSel.options].some((o) => o.value === 'Design'), 'a picked department leaves the add list');

  // A department typed by hand is a department like any other.
  custom.value = 'Fabrication';
  click(addBtn);
  ok(JSON.parse(hiddenList.value).includes('Fabrication'), 'a typed department joins the list', hiddenList.value);
  // ...and a typed name that means a real department lands on it: "production"
  // is Production, not a second department with its own empty rules.
  custom.value = 'production';
  click(addBtn);
  ok(JSON.parse(hiddenList.value).includes('Production'), 'a typed spelling of a real department folds onto it', hiddenList.value);
  ok(chips.querySelectorAll('[data-dept-chip]').length === 4, 'and is drawn with the rest');

  // Admin is a role, not a floor: typed into the box, it is refused.
  custom.value = 'Admin';
  click(addBtn);
  ok(!JSON.parse(hiddenList.value).some((d) => /^admin$/i.test(d)), 'Admin cannot be typed in as a department', hiddenList.value);

  click(chips.querySelector('[data-dept-remove="Design"]'));
  await new Promise((r) => setTimeout(r, 20));
  ok(hiddenOne.value === 'Dispatch', 'removing the primary promotes the next one', hiddenOne.value);
}

/* ── three or four owners ──────────────────────────────────────────────
 * A plant is owned by three or four people, so Owner is a role like the others -
 * what keeps it safe is that granting it asks the actor for their own password,
 * and that the last active owner can never be demoted. */
console.log('\nthe shop can have more than one owner');
{
  const makeUser = (body) => fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify(body) });
  const owners = async () => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json())
    .users.filter((u) => u.role === 'owner');

  const noPw = await makeUser({ name: 'Amit Owner', email: 'amit.owner@ars.test', password: 'OwnerPass123!', role: 'owner' });
  const noPwBody = await noPw.json();
  ok(noPw.status === 400 && noPwBody.error === 'password_required',
    'making somebody an Owner asks the actor for their own password', String(noPw.status));

  const second = await makeUser({ name: 'Amit Owner', email: 'amit.owner@ars.test', password: 'OwnerPass123!',
    role: 'owner', confirm: 'OwnerPass123!' });
  const secondBody = await second.json();
  ok(second.status === 200 && secondBody.user && secondBody.user.role === 'owner',
    'with it, a second Owner account is created', `${second.status} ${secondBody.user && secondBody.user.role}`);
  ok((await owners()).length === 2, 'and there are two active owners');

  const ownerCookie = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'amit.owner@ars.test', password: 'OwnerPass123!' }) }));
  const ownerCaps = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: ownerCookie } })).json();
  ok(ownerCaps.capabilities.users === true && ownerCaps.capabilities.settings === true,
    'the second owner has the keys too', JSON.stringify(ownerCaps.capabilities).slice(0, 80));
  ok((await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: ownerCookie },
    body: JSON.stringify({ name: 'Third Owner', email: 'third.owner@ars.test', password: 'ThirdPass123!',
      role: 'owner', confirm: 'OwnerPass123!' }) })).status === 200,
    'and can hand out a third one');
  ok((await owners()).length === 3, 'three owners, which is what a family business looks like');

  // Stepping down touches the same key as stepping up, so it takes the same
  // password: the drop to Admin is asked for its confirm.
  const demote = (sub, role) => fetch(`${BASE}/api/users/${sub}`, { method: 'PATCH',
    headers: { ...H, cookie: oc }, body: JSON.stringify({ role, confirm: 'OwnerPass123!' }) });
  const third = (await owners()).find((u) => u.email === 'third.owner@ars.test');
  ok((await demote(third.sub, 'admin')).status === 200, 'one of three owners can step down to Admin');
  const rest = (await owners()).filter((u) => u.email !== 'owner@ars.test');
  for (const u of rest) await demote(u.sub, 'admin');
  const last = await owners();
  ok(last.length === 1, 'until one owner is left', String(last.length));
  // Whichever guard answers - "the super admin stays Owner" or "there must always
  // be one active Owner" - the last one is refused by the server, not by a
  // checkbox somebody could click around.
  const refused = await demote(last[0].sub, 'editor');
  const refusedBody = await refused.json();
  ok(refused.status === 400 && ['last_owner', 'protected_account'].includes(refusedBody.error),
    'and the last owner cannot be demoted', `${refused.status} ${refusedBody.error}`);
}

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
