/**
 * What the Access card saves has to still be there tomorrow.
 *
 * Three things went missing between the card and the database, and each of them
 * looked like a bug in the screen because that is where it showed up:
 *
 *   · the Workspace door - a tick the Worker dropped on every save, so it came
 *     back unticked;
 *   · the page an invented access was added on - dropped too, so every custom
 *     point fell back to Workspace;
 *   · nothing else, as it turned out: sign-in and the invented keys themselves
 *     were always stored, which is why they could be given and never found.
 *
 * This file asks a real Worker, through the same routes the card uses, and reads
 * the answer back through /api/bootstrap - the only proof that survives a
 * reload.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

const PORT = 8849;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-saved-'));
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
const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
};

let up = false;
for (let i = 0; i < 120; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) {
  console.log(log.slice(-800));
  process.exit(1);
}

const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const oc = cookieOf(await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
    role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));
const ravi = (await (await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Ravi', email: 'ravi@ars.test', password: 'EditorPass123!',
    role: 'editor', dept: 'Design' }) })).json()).user;

const boot = async (cookie = ac) => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie } })).json());
// The card's own save body: the whole record plus the five lists it edits.
const save = async (patch) => {
  const cur = (await boot()).settings;
  const body = { ...cur, ...patch };
  const res = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
    body: JSON.stringify(body) });
  return res.status;
};

console.log('\nan access invented on a page belongs to that page');
{
  const status = await save({
    accessCustom: [
      { key: 'store_entry', label: 'Store entry', page: 'page_purchase' },
      { key: 'login', label: 'Login' },
    ],
    accessPeople: { [ravi.sub]: ['page_orders', 'order', 'page_purchase', 'store_entry', 'login'] },
  });
  ok(status === 200, 'the save goes through', String(status));
  const after = await boot();
  const custom = after.settings.accessCustom || [];
  ok(custom.some((d) => d.key === 'store_entry' && d.page === 'page_purchase'),
    'and the page it was added on comes back with it', JSON.stringify(custom));
  ok(custom.some((d) => d.key === 'login' && !d.page), 'while an access added on Workspace has no page');
  const mine = after.settings.accessPeople[ravi.sub] || [];
  ok(mine.includes('store_entry') && mine.includes('login'),
    'both invented keys stay ticked for the person', JSON.stringify(mine));
  ok(after.capabilities.store_entry === true && after.capabilities.login === true,
    'and the Worker answers them in the capabilities map');
}

console.log('\na page key that is not a screen is never stored');
{
  // The card used to draw "Open Workspace"; the Worker dropped it on every save,
  // which is the tick that came back unticked. The card does not draw it now, and
  // an old tab that still sends it cannot put it back.
  const status = await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order', 'page_workspace'] } });
  ok(status === 200, 'a save carrying the old Workspace key is accepted', String(status));
  const mine = (await boot()).settings.accessPeople[ravi.sub] || [];
  ok(!mine.includes('page_workspace'), 'and the key is dropped, as it always was', JSON.stringify(mine));
  ok(mine.includes('page_orders'), 'the real pages around it are kept', JSON.stringify(mine));
}

console.log('\nsign-in is the door, and it is enforced');
{
  // Ticked, he gets in. Unticked, the door itself refuses him. The previous
  // section left him without the key on purpose, so it is given first.
  await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order', 'login'] } });
  const ticked = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'ravi@ars.test', password: 'EditorPass123!' }) }));
  ok(!!ticked, 'with Sign in ticked, he signs in');
  await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order'] } });
  const refused = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'ravi@ars.test', password: 'EditorPass123!' }) });
  ok(refused.status === 401 || refused.status === 403,
    'untick it and the sign-in screen refuses him', String(refused.status));
  // And the door is not a trap: the admin who can give it always gets in.
  const adminAgain = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) });
  ok(adminAgain.status === 200, 'while the account that hands out access is never locked out', String(adminAgain.status));
}

console.log('\na department rule can carry an invented access too');
{
  await save({
    accessCustom: [{ key: 'store_entry', label: 'Store entry', page: 'page_purchase' }],
    accessDept: { Design: ['page_design', 'des', 'apr', 'store_entry'] },
    accessPeople: {},
  });
  const after = await boot();
  ok((after.settings.accessDept.Design || []).includes('store_entry'),
    'the floor keeps the invented key', JSON.stringify(after.settings.accessDept.Design));
}

console.log('\na department TL assigns work without completing stages');
{
  const make = async (name, email, dept, role = 'editor', depts) => (await (await fetch(`${BASE}/api/users`, { method:'POST', headers:{...H, cookie:ac},
    body:JSON.stringify({name, email, password:'EditorPass123!', role, dept, ...(depts ? {depts} : {})}) })).json()).user;
  const floors = [
    ['purchase', 'Purchase', 'assign_purchase', 'mat', 'page_purchase'],
    ['production', 'Production', 'assign_production', 'ps', 'page_production'],
    ['qc', 'QA / QC', 'assign_qc', 'qc', 'page_qc'],
    ['dispatch', 'Dispatch', 'assign_dispatch', 'dsp', 'page_dispatchdesk'],
  ];
  const teams = [];
  for (const [key, dept, permission, stage, page] of floors) {
    const tl = await make(`${key} TL`, `${key}tl@ars.test`, dept);
    const member = await make(`${key} worker`, `${key}worker@ars.test`, dept);
    ok(!!tl?.sub && !!member?.sub, `${key} accounts exist`);
    teams.push({key, permission, stage, page, tl, member});
  }
  await save({accessPeople:Object.fromEntries(teams.map(({tl, permission, page}) => [tl.sub,[page,permission]]))});
  const created = await (await fetch(`${BASE}/api/orders`, {method:'POST', headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'TL test',mt:1,conf_date:'2026-12-01'})})).json();
  for (const {key, stage, tl, member} of teams) {
    const login = await fetch(`${BASE}/api/auth/login`, {method:'POST', headers:H,
      body:JSON.stringify({email:`${key}tl@ars.test`, password:'EditorPass123!'})});
    const tc = cookieOf(login);
    const cannotGrant = await fetch(`${BASE}/api/users`, {method:'POST',headers:{...H,cookie:tc},
      body:JSON.stringify({name:'Forbidden account',email:`${key}forbidden@ars.test`,password:'EditorPass123!',role:'editor',dept:'Production'})});
    ok(cannotGrant.status === 403, `${key} work delegation does not grant account administration`, String(cannotGrant.status));
    const assign = async (st) => fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/${st}/assign`, {
      method:'POST', headers:{...H,cookie:tc}, body:JSON.stringify({subs:[member.sub]}) });
    const own = await assign(stage);
    ok(own.status === 200, `${key} TL can assign their own stage without the completion tick`, String(own.status));
    const other = await assign(stage === 'qc' ? 'dsp' : 'qc');
    ok(other.status === 403, `${key} TL cannot assign another department's stage`, String(other.status));
    const outsider = teams.find((team) => team.key !== key).member;
    const crossFloor = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/${stage}/assign`, {
      method:'POST', headers:{...H,cookie:tc}, body:JSON.stringify({subs:[outsider.sub]}) });
    ok(crossFloor.status === 400, `${key} TL cannot assign a colleague from another floor`, String(crossFloor.status));
    const bulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST', headers:{...H,cookie:tc},
      body:JSON.stringify({action:'assign',ids:[created.id],stage,sub:member.sub})});
    ok(bulk.status === 200, `${key} TL can bulk assign their own floor`, String(bulk.status));
    const bulkOther = await fetch(`${BASE}/api/orders/bulk`, {method:'POST', headers:{...H,cookie:tc},
      body:JSON.stringify({action:'assign',ids:[created.id],stage,sub:outsider.sub})});
    ok(bulkOther.status === 400, `${key} bulk assignment rejects an outsider`, String(bulkOther.status));
    const ai = await fetch(`${BASE}/api/ai/act`, {method:'POST', headers:{...H,cookie:tc},
      body:JSON.stringify({act:'assign_stage',params:{id:created.id,stage,subs:[member.sub]}})});
    const aiJson = await ai.json();
    ok(ai.status === 200 && aiJson.ok, `${key} TL can use AI assignment on their floor`, String(ai.status));
    const aiOther = await fetch(`${BASE}/api/ai/act`, {method:'POST', headers:{...H,cookie:tc},
      body:JSON.stringify({act:'assign_stage',params:{id:created.id,stage,subs:[outsider.sub]}})});
    const aiOtherJson = await aiOther.json();
    ok(aiOther.status !== 200 || !aiOtherJson.ok, `${key} AI assignment rejects an outsider`, JSON.stringify(aiOtherJson));
    const workerLogin = await fetch(`${BASE}/api/auth/login`, {method:'POST', headers:H,
      body:JSON.stringify({email:`${key}worker@ars.test`, password:'EditorPass123!'})});
    const wc = cookieOf(workerLogin);
    const fresh = await (await fetch(`${BASE}/api/orders`, {method:'POST', headers:{...H,cookie:oc},
      body:JSON.stringify({customer:`${key} claim test`,mt:1,conf_date:'2026-12-01'})})).json();
    const workerAssign = (sub) => fetch(`${BASE}/api/orders/${encodeURIComponent(fresh.id)}/stages/${stage}/assign`, {
      method:'POST',headers:{...H,cookie:wc},body:JSON.stringify({subs:[sub]})});
    ok((await workerAssign(tl.sub)).status === 403, `${key} worker cannot assign an unclaimed job to someone else`);
    ok((await workerAssign(member.sub)).status === 200, `${key} worker can claim unassigned work`);
    const workerBulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST',headers:{...H,cookie:wc},
      body:JSON.stringify({action:'assign',ids:[fresh.id],stage,sub:tl.sub})});
    ok(workerBulk.status === 200, `${key} worker can bulk-reassign work after claiming it, matching direct assignment`, String(workerBulk.status));
  }

  console.log('a scoped floor assignment tick works from another department');
  const crossTl = await make('Office assignment lead', 'office-tl@ars.test', 'Management');
  const qc = teams.find((team) => team.key === 'qc');
  const purchase = teams.find((team) => team.key === 'purchase');
  const currentGrants = (await boot()).settings.accessGrants || {};
  await save({ accessGrants: { ...currentGrants,
    [crossTl.sub]: { 'QA / QC': ['page_qc', 'assign_qc'] },
  } });
  const scopedSnapshot = await boot();
  const scopedAccount = scopedSnapshot.users.find((person) => person.sub === crossTl.sub);
  ok((scopedAccount?.depts || []).includes('QA / QC'), 'the scoped QC grant adds that floor to the manager’s department list',
    JSON.stringify(scopedAccount?.depts || []));
  const scopedRoster = (scopedSnapshot.deptPeople || []).find((person) => person.sub === crossTl.sub);
  ok(scopedRoster && !scopedRoster.can?.includes('qc'),
    'the department-people snapshot applies the scoped grant instead of restoring the Editor role’s QC permission',
    JSON.stringify(scopedRoster?.can || []));
  const crossCookie = cookieOf(await fetch(`${BASE}/api/auth/login`, { method:'POST', headers:H,
    body:JSON.stringify({email:'office-tl@ars.test',password:'EditorPass123!'}) }));
  const crossAssign = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/qc/assign`, {
    method:'POST', headers:{...H,cookie:crossCookie}, body:JSON.stringify({subs:[qc.member.sub]}) });
  ok(crossAssign.status === 200, 'Management can assign QC with only the scoped QC assignment tick', String(crossAssign.status));
  const wrongStage = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/mat/assign`, {
    method:'POST', headers:{...H,cookie:crossCookie}, body:JSON.stringify({subs:[purchase.member.sub]}) });
  ok(wrongStage.status === 403, 'the QC tick does not authorize Purchase assignment', String(wrongStage.status));
  const wrongMember = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/qc/assign`, {
    method:'POST', headers:{...H,cookie:crossCookie}, body:JSON.stringify({subs:[purchase.member.sub]}) });
  ok(wrongMember.status === 400, 'a delegated manager still cannot place work on a different floor', String(wrongMember.status));
  const crossBulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST', headers:{...H,cookie:crossCookie},
    body:JSON.stringify({action:'assign',ids:[created.id],stage:'qc',sub:qc.member.sub})});
  ok(crossBulk.status === 200, 'bulk assignment uses the same scoped floor permission', String(crossBulk.status));
  const crossAi = await fetch(`${BASE}/api/ai/act`, {method:'POST', headers:{...H,cookie:crossCookie},
    body:JSON.stringify({act:'assign_stage',params:{id:created.id,stage:'qc',subs:[qc.member.sub]}})});
  const crossAiJson = await crossAi.json();
  ok(crossAi.status === 200 && crossAiJson.ok, 'AI assignment uses the same scoped floor permission', JSON.stringify(crossAiJson).slice(0, 100));

  const claimOrder = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'QC claim boundary',mt:1,conf_date:'2026-12-01'})})).json();
  const crossClaim = await fetch(`${BASE}/api/orders/${encodeURIComponent(claimOrder.id)}/stages/qc/claim`, {
    method:'POST',headers:{...H,cookie:crossCookie},body:JSON.stringify({})});
  ok(crossClaim.status === 403, 'an assignment-only QC tick does not let the manager claim QC work', String(crossClaim.status));
  const requestOrder = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'QC request boundary',mt:1,conf_date:'2026-12-01'})})).json();
  const crossRequest = await fetch(`${BASE}/api/orders/${encodeURIComponent(requestOrder.id)}/stages/qc/request`, {
    method:'POST',headers:{...H,cookie:crossCookie},body:JSON.stringify({subs:[qc.member.sub]})});
  ok(crossRequest.status === 200, 'the scoped QC lead may offer the work without assigning it directly', String(crossRequest.status));
  const pendingQc = (await boot()).stageRequests.find((request) => request.order_id === requestOrder.id && request.stage === 'qc');
  const stillPool = (await boot()).orders.find((order) => order.id === requestOrder.id)?.asg?.qc?.sub;
  ok(pendingQc?.status === 'pending' && !stillPool,
    'a work request stays pending and leaves QC unassigned until accepted', `${pendingQc?.status || 'missing'}/${stillPool || 'pool'}`);
  const qcWorkerCookie = cookieOf(await fetch(`${BASE}/api/auth/login`, {method:'POST',headers:H,
    body:JSON.stringify({email:'qcworker@ars.test',password:'EditorPass123!'})}));
  const acceptedQc = pendingQc ? await fetch(`${BASE}/api/stage-requests/${encodeURIComponent(pendingQc.id)}/accept`, {
    method:'POST',headers:{...H,cookie:qcWorkerCookie},body:JSON.stringify({})}) : null;
  const acceptedOrder = (await boot()).orders.find((order) => order.id === requestOrder.id);
  ok(acceptedQc?.status === 200 && acceptedOrder?.asg?.qc?.sub === qc.member.sub,
    'the active QC recipient accepts and becomes the assignee', `${acceptedQc?.status || 'not attempted'}/${acceptedOrder?.asg?.qc?.sub || 'nobody'}`);

  console.log('Design reassign is scoped, not tied to the manager’s primary floor');
  const designLead = await make('Office design lead', 'office-design@ars.test', 'Management', 'manager');
  ok(designLead?.role === 'manager' && designLead?.dept === 'Management',
    'the Design TL is a Manager whose primary department is Management', JSON.stringify({role:designLead?.role,dept:designLead?.dept}));
  const afterQc = (await boot()).settings.accessPeople || {};
  await save({ accessPeople: { ...afterQc, [designLead.sub]: ['page_design', 'das'] } });
  const designCookie = cookieOf(await fetch(`${BASE}/api/auth/login`, { method:'POST', headers:H,
    body:JSON.stringify({email:'office-design@ars.test',password:'EditorPass123!'}) }));
  const designAssign = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/des/assign`, {
    method:'POST', headers:{...H,cookie:designCookie}, body:JSON.stringify({subs:[ravi.sub]}) });
  ok(designAssign.status === 200, 'a Management Design TL can assign an active Design member', String(designAssign.status));
  const designBulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST', headers:{...H,cookie:designCookie},
    body:JSON.stringify({action:'assign',ids:[created.id],stage:'des',sub:ravi.sub})});
  ok(designBulk.status === 200, 'Design bulk delegation honors the scoped Design-reassign tick', String(designBulk.status));
  const designAi = await fetch(`${BASE}/api/ai/act`, {method:'POST', headers:{...H,cookie:designCookie},
    body:JSON.stringify({act:'assign_stage',params:{id:created.id,stage:'des',subs:[ravi.sub]}})});
  const designAiJson = await designAi.json();
  ok(designAi.status === 200 && designAiJson.ok, 'AI Design assignment honors the same scoped tick', JSON.stringify(designAiJson).slice(0, 100));
  const designWrongStage = await fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/apr/assign`, {
    method:'POST', headers:{...H,cookie:designCookie}, body:JSON.stringify({subs:[ravi.sub]}) });
  ok(designWrongStage.status === 403, 'Design reassign does not grant Design approval', String(designWrongStage.status));
}

console.log('\nDesign reassign and self-claim match their controls');
{
  const worker = (await (await fetch(`${BASE}/api/users`, {method:'POST',headers:{...H,cookie:ac},
    body:JSON.stringify({name:'Design colleague',email:'design-colleague@ars.test',password:'EditorPass123!',role:'editor',dept:'Design'})})).json()).user;
  const adminBoot = await boot();
  await save({accessPeople:{...adminBoot.settings.accessPeople,[ravi.sub]:['page_design','des']}});
  const rc = cookieOf(await fetch(`${BASE}/api/auth/login`, {method:'POST',headers:H,
    body:JSON.stringify({email:'ravi@ars.test',password:'EditorPass123!'})}));
  const created = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'Design delegation',mt:1,conf_date:'2026-12-01'})})).json();
  const assign = (sub) => fetch(`${BASE}/api/orders/${encodeURIComponent(created.id)}/stages/des/assign`, {
    method:'POST',headers:{...H,cookie:rc},body:JSON.stringify({subs:[sub]})});
  ok((await assign(worker.sub)).status === 403, 'a designer cannot hand an unclaimed drawing to somebody else without reassign');
  ok((await assign(ravi.sub)).status === 200, 'a designer can claim an unassigned drawing');

  const memberOrder = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'Member bulk assignment',mt:1,conf_date:'2026-12-01',designers:[ravi.sub]})})).json();
  const untouchedOrder = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'Unclaimed bulk assignment',mt:1,conf_date:'2026-12-01'})})).json();
  const mixedBulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST',headers:{...H,cookie:rc},
    body:JSON.stringify({action:'assign',ids:[memberOrder.id,untouchedOrder.id],stage:'des',sub:worker.sub})});
  ok(mixedBulk.status === 403, 'bulk assignment cannot mix an assigned drawing with a pool drawing', String(mixedBulk.status));
  const afterMixed = await boot();
  const memberAsg = afterMixed.orders.find((order) => order.id === memberOrder.id)?.asg?.des?.sub;
  const poolAsg = afterMixed.orders.find((order) => order.id === untouchedOrder.id)?.asg?.des?.sub;
  ok(memberAsg === ravi.sub && !poolAsg, 'a refused mixed bulk request changes neither drawing', `${memberAsg}/${poolAsg || 'pool'}`);
  const memberBulk = await fetch(`${BASE}/api/orders/bulk`, {method:'POST',headers:{...H,cookie:rc},
    body:JSON.stringify({action:'assign',ids:[memberOrder.id],stage:'des',sub:worker.sub})});
  ok(memberBulk.status === 200, 'a designer may bulk-reassign work already on their desk', String(memberBulk.status));

  const aiOrder = await (await fetch(`${BASE}/api/orders`, {method:'POST',headers:{...H,cookie:oc},
    body:JSON.stringify({customer:'Member AI assignment',mt:1,conf_date:'2026-12-01',designers:[ravi.sub]})})).json();
  const memberAi = await fetch(`${BASE}/api/ai/act`, {method:'POST',headers:{...H,cookie:rc},
    body:JSON.stringify({act:'assign_stage',params:{id:aiOrder.id,stage:'des',subs:[worker.sub]}})});
  const memberAiJson = await memberAi.json();
  ok(memberAi.status === 200 && memberAiJson.ok, 'AI assignment follows the same current-team rule', JSON.stringify(memberAiJson).slice(0, 120));

  const latest = (await boot()).settings;
  await save({accessPeople:{...latest.accessPeople,[ravi.sub]:['page_design','das']}});
  ok((await assign(worker.sub)).status === 200, 'a Design TL can reassign without completion permission');
}

console.log('\nquotation access is independent and enforced by the Worker');
{
  await save({ accessCustom: [], accessPeople: { [ravi.sub]: ['page_quotations', 'quote_read', 'quote_write'] } });
  const login = await fetch(`${BASE}/api/auth/login`, { method:'POST', headers:H,
    body:JSON.stringify({email:'ravi@ars.test',password:'EditorPass123!'}) });
  const rc = cookieOf(login);
  const req = (path, method='GET', body) => fetch(`${BASE}${path}`, {method, headers:{...H,cookie:rc},
    ...(body ? {body:JSON.stringify(body)} : {})});
  const created = await req('/api/quotes','POST',{customer:'Access test', lines:[]});
  const createdJson = await created.json();
  ok(created.status === 200 && !!createdJson.id, 'quotation writer can create without Orders access', String(created.status));
  const id = encodeURIComponent(createdJson.id);
  ok((await req('/api/quotes')).status === 200, 'quotation writer can read the list');
  ok((await req(`/api/docs/quote/${id}`)).status === 200, 'quotation writer can read the document without Orders access');
  const docEdit = await req(`/api/docs/quote/${id}/edits`,'PUT',{fields:{terms:'Test terms'}});
  ok(docEdit.status === 200, 'quotation writer can edit document text without Orders access', String(docEdit.status));
  const docAfter = await (await req(`/api/docs/quote/${id}`)).json();
  ok(docAfter.fields?.terms === 'Test terms', 'quotation document edits survive a reload');
  ok((await req(`/api/quotes/${id}/convert`,'POST',{})).status === 403, 'converting to an order still needs the Order action');
  await save({ accessPeople: { [ravi.sub]: ['page_quotations', 'quote_read'] } });
  ok((await req('/api/quotes')).status === 200, 'reader can list quotations');
  ok((await req('/api/quotes','POST',{customer:'Not permitted'})).status === 403, 'reader cannot create quotations');
  ok((await req(`/api/docs/quote/${id}/edits`,'PUT',{fields:{terms:'Not permitted'}})).status === 403,
    'reader cannot edit quotation documents');
  ok((await req(`/api/quotes/${id}`,'DELETE')).status === 403, 'reader cannot delete quotations');
  await save({ accessPeople: { [ravi.sub]: ['order', 'send'] } });
  ok((await req('/api/quotes')).status === 403, 'unticking the page denies the quotation list');
  ok((await req(`/api/docs/quote/${id}`)).status === 403, 'unticking the page denies the document');
  ok((await req(`/api/docs/quote/${id}/pdf`)).status === 403, 'unticking the page denies the PDF');
  ok((await req(`/api/docs/quote/${id}/link`,'POST',{})).status === 403, 'unticking the page denies share links');
  ok((await req('/api/docs/order/no-such-order/send','POST',{docs:[{kind:'quote',id:createdJson.id}]})).status === 403,
    'a mixed document pack cannot bypass the quote page');
}

console.log('\nextra department and profile save together');
{
  const b = await boot();
  const status = await save({accessGrants:{...b.settings.accessGrants,[ravi.sub]:{Production:['page_production']}},
    profileDepts:{...b.settings.profileDepts,[ravi.sub]:['Production']}});
  const after = await boot();
  ok(status === 200, 'department grant saves', String(status));
  ok(after.settings.accessGrants?.[ravi.sub]?.Production?.includes('page_production'), 'the extra department grant survives reload');
  ok(after.settings.profileDepts?.[ravi.sub]?.includes('Production'), 'the newly granted floor stays on the profile after reload');
  const user = (after.users || []).find((person) => person.sub === ravi.sub);
  ok(String(user?.depts || '').includes('Production'), 'the account department list also includes the new floor');
}

console.log('\nOwner unticks are enforced and Admin recovery remains');
{
  const owner = (await boot(oc)).me;
  const before = (await boot()).settings;
  const ownerList = (before.accessPeople[owner.sub] || before.access.owner).filter((key) => key !== 'order' && key !== 'quote_write');
  await save({ accessPeople: { ...(before.accessPeople || {}), [owner.sub]: ownerList } });
  const after = await boot(oc);
  ok(!after.capabilities.order && !after.capabilities.quote_write, 'Owner unticked actions stay off after reload');
  const denied = await fetch(`${BASE}/api/orders`, {method:'POST', headers:{...H,cookie:oc}, body:JSON.stringify({customer:'Denied'})});
  ok(denied.status === 403, 'Owner cannot create an order with the action unticked', String(denied.status));
  const quoteDenied = await fetch(`${BASE}/api/quotes`, {method:'POST', headers:{...H,cookie:oc}, body:JSON.stringify({customer:'Denied'})});
  ok(quoteDenied.status === 403, 'Owner cannot write a quotation with the action unticked', String(quoteDenied.status));
  ok((await boot()).me.role === 'admin', 'Admin remains signed in and can recover access');
  const restored = (await boot()).settings;
  const restoreStatus = await save({accessPeople:{...restored.accessPeople, [owner.sub]: [...ownerList, 'order', 'quote_write']}});
  ok(restoreStatus === 200 && (await boot(oc)).capabilities.order, 'Admin can restore Owner access');
  const current = (await boot()).settings;
  const usersOnly = (current.accessPeople[owner.sub] || []).filter((key) => key !== 'settings');
  if (!usersOnly.includes('users')) usersOnly.push('users');
  await save({accessPeople:{...current.accessPeople,[owner.sub]:usersOnly}});
  const owned = await boot(oc);
  const blocked = await fetch(`${BASE}/api/settings`, {method:'PUT', headers:{...H,cookie:oc},
    body:JSON.stringify({...owned.settings,cap:Number(owned.settings.cap)+5})});
  ok(blocked.status === 403, 'Users-only Owner cannot alter planning settings', String(blocked.status));
  const permitted = await fetch(`${BASE}/api/settings`, {method:'PUT', headers:{...H,cookie:oc},
    body:JSON.stringify({...owned.settings,accessPeople:{...owned.settings.accessPeople,[ravi.sub]:['page_dashboard']}})});
  ok(permitted.status === 200, 'Users-only Owner can save the access matrix', String(permitted.status));
  const finish = (await boot()).settings;
  await save({accessPeople:{...finish.accessPeople,[owner.sub]:[...usersOnly,'settings']}});
}

console.log('\nsettings without Users cannot grant extra departments');
{
  await save({ accessPeople: { [ravi.sub]: ['settings', 'page_settings'] }, accessDept: {}, accessGrants: {}, profileDepts: {} });
  const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'ravi@ars.test', password: 'EditorPass123!' }) });
  const rc = cookieOf(login);
  ok(!!rc, 'the settings-only account signs in');
  const res = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: rc },
    body: JSON.stringify({ accessGrants: { [ravi.sub]: { Dispatch: ['dsp'] } } }) });
  ok(res.status === 403, 'it cannot grant itself another department', String(res.status));
  const after = await boot();
  ok(!after.settings.accessGrants?.[ravi.sub]?.Dispatch, 'the forbidden grant was not saved');
  const profile = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: rc },
    body: JSON.stringify({ profileDepts: { [ravi.sub]: ['Dispatch'] } }) });
  ok(profile.status === 403, 'it cannot change access-controlled profile departments', String(profile.status));
}

stop();
console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
