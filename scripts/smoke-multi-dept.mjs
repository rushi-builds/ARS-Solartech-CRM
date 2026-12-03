#!/usr/bin/env node
/**
 * One person, more than one department.
 *
 * A shop this size does not have one person per department: the store keeper
 * also runs dispatch, the designer also covers purchase. A card used to hold a
 * single department, so the second job existed only in the person's head - their
 * access, their filters, the hand-off alerts and the team page all followed the
 * first one and quietly ignored the rest.
 *
 * This runs the real Worker and checks, for a person with two departments:
 *   · the second one is stored, folded to its real spelling, and the first stays
 *     the primary (it is what the profile card shows);
 *   · the powers are the union of both floors - not the first one only;
 *   · an access rule written for the *second* department really applies;
 *   · the hand-off alert for that department reaches them;
 *   · they can be picked for a stage on either floor, and a one-department
 *     person still cannot be pulled onto a floor they do not work;
 *   · Admin and Super Admin can never arrive as departments, by any route;
 *   · the department list the app offers grows to hold a typed department and
 *     never offers the two authorities.
 *
 * The picker itself (order, chips, typing a name, removing the primary) is in
 * smoke-depts.mjs, which drives the real form in a DOM.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

/* ── the Worker ─────────────────────────────────────────────────────── */
const PORT = 8831;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-multidept-'));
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
const oc = cookieOf(await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
const bootOf = async (cookie) => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie } })).json());
const boot = await bootOf(oc);

const make = async (body) => {
  const r = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const login = async (email, password = 'EditorPass123!') => cookieOf(await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: H, body: JSON.stringify({ email, password }) }));
const parseList = (v) => {
  if (Array.isArray(v)) return v;
  try { const p = JSON.parse(String(v || '[]')); return Array.isArray(p) ? p : []; } catch { return []; }
};

console.log('\ntwo departments on one card');
const two = await make({ name: 'Imran Two Hats', email: 'two@ars.test', password: 'EditorPass123!',
  role: 'editor', dept: 'Sales', depts: ['Sales', 'Dispatch'] });
ok(two.status === 200, 'an account can be created with two departments', String(two.status));
ok(two.body.user.dept === 'Sales', 'the first pick stays the primary', String(two.body.user.dept));
ok(JSON.stringify(parseList(two.body.user.depts)) === JSON.stringify(['Sales', 'Dispatch']),
  'and the whole list is stored, in order', String(two.body.user.depts));

const twoCookie = await login('two@ars.test');
const twoBoot = await bootOf(twoCookie);
ok(JSON.stringify(parseList(twoBoot.me.depts)) === JSON.stringify(['Sales', 'Dispatch']),
  'the signed-in account carries its list too', String(twoBoot.me.depts));

console.log('\nthe powers are the union of both floors');
ok(twoBoot.capabilities.order === true, 'Sales work is theirs');
ok(twoBoot.capabilities.dsp === true, 'and so is dispatch - the second department is not decoration',
  JSON.stringify(twoBoot.capabilities));

console.log('\na typed spelling is stored as the real department');
const folded = await make({ name: 'Sana Both', email: 'sana@ars.test', password: 'EditorPass123!',
  role: 'editor', depts: ['Stores', 'QA/QC', 'Fabrication'] });
ok(folded.status === 200, 'three departments are accepted', String(folded.status));
ok(folded.body.user.dept === 'Store', 'Stores lands on Store', String(folded.body.user.dept));
ok(JSON.stringify(parseList(folded.body.user.depts)) === JSON.stringify(['Store', 'QA / QC', 'Fabrication']),
  'QA/QC lands on QA / QC, and a typed Fabrication is kept as its own department',
  String(folded.body.user.depts));

console.log('\nAdmin is a role, never a department');
const adminish = await make({ name: 'Not Admin', email: 'notadmin@ars.test', password: 'EditorPass123!',
  role: 'editor', depts: ['Admin', 'Super Admin', 'Sales'] });
ok(adminish.status === 200, 'the request is not an error', String(adminish.status));
// One real floor is `dept` alone once the authorities are stripped, so the list
// column stays empty - and "Admin" is nowhere in either place.
ok(adminish.body.user.dept === 'Sales' && !adminish.body.user.depts,
  'both authorities are dropped and the real floor is kept',
  `${adminish.body.user.dept} / ${adminish.body.user.depts}`);
const onlyAdmin = await make({ name: 'Only Adminish', email: 'onlyadmin@ars.test', password: 'EditorPass123!',
  role: 'editor', depts: ['Admin', 'Super Admin'] });
ok(onlyAdmin.status === 200 && !onlyAdmin.body.user.dept,
  'a list of only authorities leaves no department at all', String(onlyAdmin.body.user.dept));
ok(onlyAdmin.status === 200 && parseList(onlyAdmin.body.user.depts).length === 0,
  'and an empty list, not the word Admin', String(onlyAdmin.body.user.depts));

console.log('\nthe old one-department form still works');
const patch = (sub, body) => fetch(`${BASE}/api/users/${encodeURIComponent(sub)}`, {
  method: 'PATCH', headers: { ...H, cookie: oc }, body: JSON.stringify(body) });
// The row dropdown posts `dept` alone: the list must collapse to it rather than
// keep the departments the person no longer works in.
const oneOnly = await patch(two.body.user.sub, { dept: 'Dispatch' });
const afterOne = await oneOnly.json();
ok(oneOnly.status === 200, 'patching `dept` alone is allowed', String(oneOnly.status));
ok(afterOne.user.dept === 'Dispatch', 'the new primary is set', String(afterOne.user.dept));
// The column only carries the *extra* floors: a person with one department is
// `dept` alone, which is what keeps the snapshot light.
ok(!afterOne.user.depts, 'and no stale floor is left behind in the list', String(afterOne.user.depts));
const back = await patch(two.body.user.sub, { dept: 'Sales', depts: ['Sales', 'Dispatch'] });
const afterBack = await back.json();
ok(JSON.stringify(parseList(afterBack.user.depts)) === JSON.stringify(['Sales', 'Dispatch']),
  'sending the whole list sets both again', String(afterBack.user.depts));

console.log('\nan access rule for the second department really applies');
const salesBootBefore = await bootOf(twoCookie);
ok(salesBootBefore.capabilities.order === true, 'Sales is on to start with');
// The matrix is the Admin login's, so one is made and handed the work.
const mkAdmin = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
    role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
ok(mkAdmin.status === 200, 'an Admin holds the matrix', String(mkAdmin.status));
const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));
const settingsNow = (await bootOf(ac)).settings;
const putSettings = (patchBody) => fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
  body: JSON.stringify({ ...settingsNow, ...patchBody }) });

// A rule was written for Dispatch before this person worked there: it bites now.
await putSettings({ accessDept: { Dispatch: [] }, accessVersion: settingsNow.accessVersion || 4 });
const afterRule = await bootOf(twoCookie);
ok(afterRule.capabilities.dsp === false, 'an empty Dispatch rule takes dispatch away from them');
ok(afterRule.capabilities.order === true, 'while their Sales work is untouched');
const dispatchWrite = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...H, cookie: twoCookie },
  body: JSON.stringify({ customer: 'Rule', qty: 1 }) });
ok(dispatchWrite.status === 200, 'and the Sales write still goes through', String(dispatchWrite.status));
await putSettings({ accessDept: {}, accessVersion: settingsNow.accessVersion || 4 });
ok((await bootOf(twoCookie)).capabilities.dsp === true, 'with the rule gone, Dispatch is back');

console.log('\nthe hand-off alert reaches the second department');
const orderRes = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ customer: 'Two Hats', qty: 2 }) });
const order = await orderRes.json();
const orderId = order.order?.id || order.id;
ok(!!orderId, 'an order exists', String(orderId));
// The order starts on Sales (the store keeper), and Design is next. The person
// below has Design only as a second department - exactly the case the old
// single-department filter lost.
const designerTwo = await make({ name: 'Priya Second Floor', email: 'priya2@ars.test', password: 'EditorPass123!',
  role: 'editor', dept: 'Sales', depts: ['Sales', 'Design'] });
ok(designerTwo.status === 200, 'a Sales + Design person exists', String(designerTwo.status));
const tick = await fetch(`${BASE}/api/orders/${encodeURIComponent(orderId)}/stages/sal`, {
  method: 'POST', headers: { ...H, cookie: oc }, body: JSON.stringify({ date: new Date().toISOString().slice(0, 10) }) });
ok(tick.status === 200, 'Sales hands the order over', String(tick.status));
const priyaCookie = await login('priya2@ars.test');
const priyaBoot = await bootOf(priyaCookie);
const handoff = (priyaBoot.alerts || []).filter((a) => String(a.order_id || a.orderId || '') === String(orderId)
  && String(a.kind || '') === 'handoff');
ok(handoff.length > 0, 'the Design hand-off lands on the person whose *second* department is Design',
  `${(priyaBoot.alerts || []).length} alert(s)`);

console.log('\nthey can be picked for a stage on either floor');
const designTarget = await make({ name: 'Design Only', email: 'designonly@ars.test', password: 'EditorPass123!',
  role: 'editor', dept: 'Design' });
const salesOnly = await make({ name: 'Sales Only', email: 'salesonly@ars.test', password: 'EditorPass123!',
  role: 'editor', dept: 'Sales' });
const salesCookie = await login('salesonly@ars.test');
const assign = (cookie, sub, stage) => fetch(`${BASE}/api/orders/${encodeURIComponent(orderId)}/stages/${stage}/assign`, {
  method: 'POST', headers: { ...H, cookie }, body: JSON.stringify({ sub }) });
// Priya's primary is Sales, so the old comparison against the primary would have
// refused this; she works the Design floor, so it must be allowed.
const okAssign = await assign(priyaCookie, designTarget.body.user.sub, 'des');
ok(okAssign.status === 200, 'a shared department in the middle of the list is enough to assign', String(okAssign.status));
const noAssign = await assign(salesCookie, designTarget.body.user.sub, 'des');
ok(noAssign.status === 403 || noAssign.status === 400, 'a Sales-only person still cannot', String(noAssign.status));

console.log('\nthe dropdown grows to hold a typed department');
const meta = (await bootOf(oc)).meta.depts || [];
ok(meta.includes('Fabrication'), 'a department typed on a card becomes an offered department');
ok(!meta.includes('Admin') && !meta.includes('Super Admin'), 'and neither authority is ever offered as one',
  meta.join(' · '));

/* ── the screen ─────────────────────────────────────────────────────── */
console.log('\nthe card shows the primary, and names the rest');
const { JSDOM } = await import('jsdom');
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), { url: 'https://x.test/#/users',
  runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
const script = window.document.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));
const read = window.eval("JSON.stringify(deptListOf({ dept: 'Sales', depts: '[\"Sales\",\"Dispatch\"]' }))");
ok(read === JSON.stringify(['Sales', 'Dispatch']), 'the client reads the stored list', read);
const fromJson = window.eval("JSON.stringify(deptListOf({ dept: 'Dispatch', depts: ['Sales','Dispatch'] }))");
ok(fromJson === JSON.stringify(['Dispatch', 'Sales']), 'and puts the primary first even if the list disagrees', fromJson);
// A legacy account whose department reads "Admin" keeps its label on the card -
// but the form will not save the word back as a department.
const legacy = window.eval("JSON.stringify(deptListOf({ dept: 'Admin' }))");
ok(legacy === JSON.stringify(['Admin']), 'a legacy label still reads on the card', legacy);
const cleaned = window.eval("JSON.stringify(deptsFromForm({ depts: '[\"Admin\",\"Super Admin\",\"Sales\"]' }))");
ok(cleaned === JSON.stringify(['Sales']), 'while the form refuses both authorities', cleaned);

console.log(fail.length ? `\n${fail.length} check(s) failed\n` : '\nall good\n');
if (fail.length) console.log(log.slice(-800));
// The dev server is a child process: exit explicitly so the suite ends here
// rather than waiting on a socket that is meant to stay open.
process.exit(fail.length ? 1 : 0);
