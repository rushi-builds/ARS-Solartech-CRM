#!/usr/bin/env node
/**
 * Unticking "New order" for Editor must actually stop editors.
 *
 * Reported from the floor: an admin opened Access control, unticked New order
 * for the Editor role, saved, refreshed - and the editor could still raise
 * orders, with the box ticked again. Two separate faults stacked into that one
 * screen:
 *
 *   1. `can()` asked the department and ignored the matrix for an Editor's
 *      `order`, so the tick was decoration. Saving worked; nothing else did.
 *   2. PUT /api/settings refused the save outright with `matrix_locked` unless
 *      the caller's department was "Super Admin". The first-run owner has no
 *      department at all, so the ordinary case could not save the matrix - the
 *      screen said "saved", the value never moved, and a reload showed the old
 *      tick.
 *
 * The versioned migration is the part that makes the fix safe: stored matrices
 * were written under v1, where the department decided order. They gain the tick
 * their Sales editors already had, so deploying this cannot take order entry away
 * from anybody overnight.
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

const PORT = 8817;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-access-'));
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
const setup = await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
const oc = cookieOf(setup);

// The first-run owner has no department. That is the account the old gate refused.
const ob = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } })).json();
ok(ob.settings.accessVersion === 13, 'a fresh workspace starts on the current matrix rules', String(ob.settings.accessVersion));
ok((ob.settings.access.owner || []).includes('hold'), 'and the owner may hold an order');
ok((ob.settings.access.editor || []).includes('order'), 'and Editor starts with New order ticked, which is what was true');

const make = async (name, email, dept) => {
  const r = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name, email, password: 'EditorPass123!', role: 'editor', dept }) });
  return (await r.json()).user;
};
const sales = await make('Ravi Sales', 'ravi@ars.test', 'Sales / Coordination');
const design = await make('Priya Design', 'priya@ars.test', 'Design');

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email, password: 'EditorPass123!' }) });
  return cookieOf(r);
};
const sc = await login('ravi@ars.test');
const dc = await login('priya@ars.test');
const bootOf = async (c) => (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: c } })).json();

// Access control belongs to the Admin login now, so this file works as one: the
// first-run owner makes an Admin, and that account is the one that edits the
// matrix. The owner keeps everything else it had.
const makeAdmin = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
    role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
ok(makeAdmin.status === 200, 'the owner makes an Admin account', String(makeAdmin.status));
const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));
ok(!!ac, 'and it can sign in');
const tryOrder = async (c) => (await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...H, cookie: c },
  body: JSON.stringify({ customer: 'Test', qty: 10 }) })).status;

console.log('\nbefore: a Sales editor raises orders, a Design editor does not');
ok((await bootOf(sc)).capabilities.order === true, 'Sales editor may create orders');
ok((await tryOrder(sc)) === 200, 'and the server agrees');
ok((await bootOf(dc)).capabilities.order === false, 'Design editor may not');
ok((await tryOrder(dc)) === 403, 'and the server refuses');

// The editor's cursor, taken before the change, so the pull below is exactly
// what their tab would have received live.
console.log('\nthe editor has a starting point');
const cursor0 = await (await fetch(`${BASE}/api/delta?rev=&seq=0`, { headers: { cookie: sc } })).json();
ok(cursor0.note === 'full' && !!cursor0.snapshot, 'a first pull is the whole snapshot');

console.log('\nthe admin unticks New order for the Editor role');
const full = ob.settings;
const putSettings = (patch) => fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
  body: JSON.stringify({ ...full, ...patch }) });
const unticked = { ...full.access, editor: (full.access.editor || []).filter((a) => a !== 'order') };
const saved = await putSettings({ access: unticked, accessVersion: 4 });
const savedBody = await saved.json();
ok(saved.status === 200, 'the save is accepted (the Admin login is never blocked by a department label)', String(saved.status) + ' ' + (savedBody.error || ''));
ok(((await bootOf(oc)).settings.access.editor || []).includes('order') === false, 'and the stored matrix no longer has the tick');

// Pulled with the cursor taken before the change: the answer is what that tab
// would have received live.
const live = await (await fetch(`${BASE}/api/delta?rev=${encodeURIComponent(cursor0.revision)}&seq=${cursor0.seq}`,
  { headers: { cookie: sc } })).json();
ok(live.note === 'full' || live.expanded?.capabilities, 'the change reaches the editor without a reload', 'note=' + live.note);
const liveCaps = live.snapshot?.capabilities || live.expanded?.capabilities;
ok(!!liveCaps && liveCaps.order === false, 'and it takes the button away', liveCaps ? 'order=' + liveCaps.order : 'missing');

const sb = await bootOf(sc);
ok(sb.capabilities.order === false, 'the Sales editor loses the button without signing in again');
ok((await tryOrder(sc)) === 403, 'and the server refuses the write, not just the button');
ok((await bootOf(dc)).capabilities.order === false, 'the Design editor is unaffected');


console.log('\nticking it back puts the button back');
await putSettings({ access: { ...full.access, editor: [...full.access.editor, 'order'] }, accessVersion: 4 });
ok((await bootOf(sc)).capabilities.order === true, 'Sales editor can raise orders again');
ok((await tryOrder(sc)) === 200, 'and the server agrees');

console.log('\nan older tab must not take order entry away');
// A tab opened before this build sends the matrix as it was written under v1:
// no `order`, no version. That save must not silently revoke order entry.
const oldTab = { ...full.access, editor: (full.access.editor || []).filter((a) => a !== 'order') };
const legacy = await putSettings({ access: oldTab, accessVersion: undefined });
ok(legacy.status === 200, 'the old tab can still save', String(legacy.status));
const lb = await bootOf(sc);
ok(lb.capabilities.order === true, 'and its save keeps the tick Sales editors already had', 'order=' + lb.capabilities.order);

console.log('\na department super admin still cannot move what they do not own');
const dsa = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Plan Admin', email: 'plan@ars.test', password: 'EditorPass123!', role: 'editor', dept: 'Production Planning', dept_admin: true, confirm: 'OwnerPass123!' }) });
ok(dsa.status === 200, 'a department super admin exists');
const pc = await login('plan@ars.test');
const pBoot = await bootOf(pc);
const escalate = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: pc },
  body: JSON.stringify({ ...pBoot.settings, access: { ...pBoot.settings.access, viewer: ['order', 'settings', 'users'] } }) });
const pAfter = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: pc } })).json();
ok(!(pAfter.settings.access.viewer || []).includes('users'),
  'a viewer cannot be handed the Users power by someone without it', JSON.stringify(pAfter.settings.access.viewer));
ok(escalate.status === 200 || escalate.status === 403, 'the save is answered, not dropped', String(escalate.status));

console.log('profile enquiry outcomes use the sales owner and recorded facts');
const makeLead = async (body) => fetch(`${BASE}/api/leads`, {method:'POST', headers:{...H,cookie:oc}, body:JSON.stringify({...body, owner_sub:sales.sub})});
const wonLead = await makeLead({prospect:'Won Customer',stage:'won'});
const lostLead = await makeLead({prospect:'Lost Customer',stage:'lost',lost_reason:'rate'});
ok(wonLead.status === 200 && lostLead.status === 200, 'real won and lost enquiries are recorded', `${wonLead.status}/${lostLead.status}`);
const salesHistory = await (await fetch(`${BASE}/api/users/${encodeURIComponent(sales.sub)}/profile-work-history`, {headers:{cookie:ac}})).json();
const won = (salesHistory.leads || []).find((l) => l.prospect === 'Won Customer');
const lost = (salesHistory.leads || []).find((l) => l.prospect === 'Lost Customer');
ok(won && won.stage === 'won' && won.closed_at && won.created_at, 'won enquiry includes its own recorded dates');
ok(lost && lost.stage === 'lost' && lost.lost_label && lost.closed_at, 'lost enquiry retains its reason and recorded outcome date');
const designView = await (await fetch(`${BASE}/api/users/${encodeURIComponent(design.sub)}/profile-work-history`, {headers:{cookie:ac}})).json();
ok(!(designView.leads || []).some((l) => l.prospect === 'Won Customer'), 'another person is not credited for this enquiry');

console.log('private profile activity is server-authorized');
const rawSales = await bootOf(sc);
ok(!('first_login_at' in rawSales.me) && rawSales.users.every((x) => !('first_login_at' in x) && !('last_login_at' in x)), 'ordinary snapshot excludes all private login dates');
const privatePath = `/api/users/${encodeURIComponent(sales.sub)}/profile-activity`;
const asSales = () => fetch(BASE + privatePath, { headers: { cookie: sc } });
ok((await asSales()).status === 403, 'ordinary user cannot read even their own activity without a grant');
ok((await fetch(BASE + privatePath, {headers:{cookie:oc}})).status === 403, 'owner is not implicitly granted activity');
const privateAdmin = await fetch(BASE + privatePath, {headers:{cookie:ac}});
ok(privateAdmin.status === 200, 'admin can read activity');
const adminData = await privateAdmin.json();
ok(!!adminData.firstSignIn && !!adminData.lastSignIn, 'admin sees actual recorded sign-in timestamps');
await Promise.all(Array.from({length: 8}, () => fetch(`${BASE}/api/me/active-usage`, {method:'POST', headers:{...H,cookie:sc}, body:'{}'})));
const afterUsage = await (await fetch(BASE + privatePath, {headers:{cookie:ac}})).json();
ok(afterUsage.totalSeconds >= 15 && afterUsage.totalSeconds <= 30, 'overlapping concurrent tabs do not multiply one interval', String(afterUsage.totalSeconds));
const second = Math.floor(Date.now() / 1000) - 3;
const minute = Math.floor(second / 60), idx = second % 60;
const payload = JSON.stringify({ minutes: [{ minute, low: idx < 30 ? 1 << idx : 0, high: idx >= 30 ? 1 << (idx - 30) : 0 }] });
const writes = await Promise.all(Array.from({length: 8}, () => fetch(`${BASE}/api/me/active-usage-seconds`, {method:'POST', headers:{...H,cookie:dc}, body:payload})));
ok(writes.every(r => r.status === 200), 'concurrent second-resolution reports succeed');
const ack = await writes[0].json();
ok(ack.accepted && ack.accepted.length === 1 && ack.accepted[0].minute === minute, 'server acknowledges the committed second');
const clock = await (await fetch(`${BASE}/api/me/usage-clock`, {headers:{cookie:dc}})).json();
ok(Math.abs(clock.now - Date.now()) < 5000 && clock.sub === design.sub, 'authenticated usage clock reports server time and session identity');
ok((await fetch(`${BASE}/api/me/usage-clock`)).status === 401, 'usage clock requires authentication');
const stale = await (await fetch(`${BASE}/api/me/active-usage-seconds`, {method:'POST',headers:{...H,cookie:dc},body:JSON.stringify({minutes:[{minute:minute-10,low:1,high:0}]})})).json();
ok(Array.isArray(stale.accepted) && stale.accepted.length === 0, 'expired activity is not falsely acknowledged');
const designPath = `/api/users/${encodeURIComponent(design.sub)}/profile-activity`;
const exact = await (await fetch(BASE + designPath, {headers:{cookie:ac}})).json();
ok(exact.totalSeconds === 1, 'duplicate reports for one second count exactly once', String(exact.totalSeconds));
ok((await fetch(`${BASE}/api/me/active-usage-seconds`, {method:'POST', headers:{...H,cookie:dc}, body:JSON.stringify({minutes:[{minute,low:-1,high:0}]})})).status === 400, 'malformed bitmap is rejected');
const adminBoot = await bootOf(ac);
const peopleGrant = { ...adminBoot.settings.accessPeople, [sales.sub]: ['page_sales', 'profile_activity'] };
const grant = await fetch(`${BASE}/api/settings`, {method:'PUT', headers:{...H,cookie:ac}, body:JSON.stringify({...adminBoot.settings, accessPeople:peopleGrant})});
ok(grant.status === 200, 'admin can grant private profile access', String(grant.status));
ok((await asSales()).status === 200, 'granted user can read activity');
const latestAdmin = await bootOf(ac);
const revoke = {...latestAdmin.settings.accessPeople, [sales.sub]: ['page_sales']};
await fetch(`${BASE}/api/settings`, {method:'PUT', headers:{...H,cookie:ac}, body:JSON.stringify({...latestAdmin.settings, accessPeople:revoke})});
ok((await asSales()).status === 403, 'revocation immediately removes access');
const salesOnly = await (await fetch(`${BASE}/api/users/${encodeURIComponent(design.sub)}/profile-work-history`, {headers:{cookie:sc}})).json();
ok(Array.isArray(salesOnly.completions) && salesOnly.completions.length === 0 && Array.isArray(salesOnly.assignments) && salesOnly.assignments.length === 0 && Array.isArray(salesOnly.offers) && salesOnly.offers.length === 0 && Array.isArray(salesOnly.leads), 'sales-only viewer receives no floor completion or assignment history');
ok((await fetch(BASE + privatePath)).status === 401, 'private activity requires sign-in');

if (fail.length) {
  console.error(`${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
