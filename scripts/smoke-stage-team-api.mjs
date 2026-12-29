/**
 * The team on a step, and work that is offered rather than imposed.
 *
 * Proven against a real Worker and a real D1, because this is the part of the
 * app people touch every hour and the part that can quietly go wrong:
 *
 *  1. An order taken by somebody has Sales handover already ticked, with that
 *     person's name on it - nobody has to tick a step that is true on arrival.
 *  2. The designers chosen at intake are already on the Design step, and the
 *     row carries the whole team, not just the first name.
 *  3. A step can be offered to a colleague. It is not theirs until they accept,
 *     and a transfer takes the work off the person handing it over.
 *  4. Once the work has moved, the person who handed it over can no longer close
 *     the step - the list really is the permission.
 *
 * Throwaway database, its own port, and the process tree stopped at the end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8794;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-stage-team');

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => {
  failed++;
  console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`);
};
const check = (cond, label, detail) => (cond ? ok(label, detail) : bad(label, detail));

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return res;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/** Windows keeps a handle on a workerd directory for a moment after the kill. */
function cleanDir(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      return;
    } catch {
      spawnSync(NODE, ['-e', 'setTimeout(() => {}, 300)'], { stdio: 'ignore' });
    }
  }
}

const jars = new Map();
function api(who) {
  return async (method, path, body) => {
    const cookie = jars.get(who) || '';
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    if (setCookie.length) jars.set(who, setCookie.map((c) => c.split(';')[0]).join('; '));
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* empty body */
    }
    return { status: res.status, json };
  };
}
const signIn = (who, email, password) => api(who)('POST', '/api/auth/login', { email, password });
// A mutation answers with a revision, not with rows: the browser patches itself
// from `/api/bootstrap`, so the test reads the same way the app does.
const state = async (who = 'owner') => (await api(who)('GET', '/api/bootstrap')).json;
const orderFrom = (snap, id) => (snap.orders || []).find((o) => o.id === id) || {};
const teamOn = (order, stage) => (((order.asg || {})[stage] || {}).all || []).map((p) => p.name || p.sub);

let server = null;
try {
  cleanDir(PERSIST);
  server = spawn(
    NODE,
    [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST],
    { cwd: ROOT, stdio: 'ignore', detached: !WIN },
  );
  await waitForServer();

  const owner = api('owner');
  const setup = await owner('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

  const mk = (email, name, dept, depts) => owner('POST', '/api/users', {
    email, password: 'TestPass123!', name, role: 'editor', dept, ...(depts ? { depts } : {}),
  });
  const nehaMade = await mk('neha@test.local', 'Neha', 'Design');
  const omMade = await mk('om@test.local', 'Om', 'Design', ['Design', 'Purchase']);
  const sagarMade = await mk('sagar@test.local', 'Sagar', 'Purchase');
  const prathamMade = await mk('pratham@test.local', 'Pratham', 'Design');
  check(nehaMade.status === 200 && omMade.status === 200 && sagarMade.status === 200 && prathamMade.status === 200,
    'Design and Purchase editors exist, including a secondary-floor member and a third designer',
    `${nehaMade.status}/${omMade.status}/${sagarMade.status}/${prathamMade.status}`);
  const firstSnap = await state();
  const people = firstSnap.users || [];
  const nehaSub = people.find((u) => u.email === 'neha@test.local')?.sub || '';
  const omSub = people.find((u) => u.email === 'om@test.local')?.sub || '';
  const sagarSub = people.find((u) => u.email === 'sagar@test.local')?.sub || '';
  const prathamSub = people.find((u) => u.email === 'pratham@test.local')?.sub || '';
  check(Boolean(nehaSub && omSub && prathamSub), 'their ids are known', `${nehaSub.slice(0, 6)}/${omSub.slice(0, 6)}/${prathamSub.slice(0, 6)}`);
  const omRoster = (firstSnap.deptPeople || []).find((p) => p.sub === omSub);
  check(omRoster?.account === true && omRoster?.active === true && omRoster?.role === 'editor',
    'the stage-team snapshot exposes account, active status, and role', JSON.stringify(omRoster || {}));
  check((omRoster?.depts || []).includes('Purchase'),
    'the stage-team snapshot keeps a member’s secondary department', JSON.stringify(omRoster?.depts || []));
  check(omRoster?.never === true && omRoster?.idle === undefined,
    'an account that has never signed in is marked never, with no idle count', JSON.stringify(omRoster || {}));
  const ownerSub = people.find((u) => u.role === 'owner')?.sub || '';
  const ownerRoster = (firstSnap.deptPeople || []).find((p) => p.sub === ownerSub);
  check(!ownerRoster || (ownerRoster.never !== true && ownerRoster.idle === undefined),
    'the signed-in owner carries no idle warning', JSON.stringify(ownerRoster || {}));

  console.log('an order is taken: Sales handover is already done, and it has a team');
  const created = await owner('POST', '/api/orders', {
    customer: 'Team Co',
    conf_date: '2026-12-01',
    mt: 3,
    design_ready: 'no',
    designers: [nehaSub, omSub],
  });
  const orderId = created.json.id;
  check(created.status === 200 && Boolean(orderId), 'the order exists', orderId || `HTTP ${created.status}`);
  const first = orderFrom(await state(), orderId);
  check(Boolean(first.a && first.a.sal), 'Sales handover is marked done on arrival', String(first.a && first.a.sal));
  check(((first.verif || {}).sal || {}).name === 'Amol', 'and the person who took the order is on it',
    JSON.stringify((first.verif || {}).sal || {}).slice(0, 60));
  check(first.design_ready === 'no', 'and the intake said the design is not made yet', String(first.design_ready));
  const desTeam = teamOn(first, 'des');
  check(desTeam.length === 2, 'both intake designers are on the Design step', desTeam.join(', '));
  check(desTeam.includes('Neha') && desTeam.includes('Om'), 'by name, not just an id', desTeam.join(', '));

  console.log('one of them closes the step: the list is the permission');
  const nehaIn = await signIn('neha', 'neha@test.local', 'TestPass123!');
  check(nehaIn.status === 200, 'Neha signs in', `HTTP ${nehaIn.status}`);
  const done = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: '2026-12-03' });
  check(done.status === 200, 'she may mark Design done', `HTTP ${done.status} ${String(done.json.message || '').slice(0, 60)}`);
  const afterDone = orderFrom(await state(), orderId);
  check(((afterDone.verif || {}).des || {}).name === 'Neha', 'and her name is the one recorded',
    String(((afterDone.verif || {}).des || {}).name));

  console.log('a step nobody was put on: it is offered, and it moves on acceptance');
  const offered = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/request`, { subs: [omSub] });
  check(offered.status === 200 && offered.json.requested === 1, 'the owner offers Drawing approval to Om',
    `HTTP ${offered.status} requested=${offered.json.requested}`);
  const omIn = await signIn('om', 'om@test.local', 'TestPass123!');
  check(omIn.status === 200, 'Om signs in', `HTTP ${omIn.status}`);
  const boot = await state('om');
  const asks = (boot.stageRequests || []).filter((r) => r.order_id === orderId && r.stage === 'apr');
  check(asks.length === 1, 'the offer is waiting for him', String(asks.length));
  check(asks[0] && asks[0].status === 'pending', 'and it is still pending', String(asks[0] && asks[0].status));
  const stillEmpty = teamOn(orderFrom(await state(), orderId), 'apr');
  check(stillEmpty.length === 0, 'the step is NOT his until he says yes', stillEmpty.join(', ') || 'nobody');

  const accepted = await api('om')('POST', `/api/stage-requests/${encodeURIComponent(asks[0].id)}/accept`, {});
  check(accepted.status === 200, 'he accepts', `HTTP ${accepted.status}`);
  const aprTeam = teamOn(orderFrom(await state(), orderId), 'apr');
  check(aprTeam.includes('Om'), 'and the step is his now', aprTeam.join(', '));
  const left = (await state('om')).stageRequests || [];
  check(!left.some((r) => r.id === asks[0].id), 'the answered request is gone from his list', String(left.length));

  console.log('a transfer moves the work rather than adding a name');
  const moved = await api('om')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/request`, {
    subs: [nehaSub], kind: 'transfer',
  });
  check(moved.status === 200 && moved.json.requested === 1, 'Om hands Drawing approval to Neha',
    `HTTP ${moved.status} requested=${moved.json.requested}`);
  const nehaBoot = await state('neha');
  const handover = (nehaBoot.stageRequests || []).find((r) => r.order_id === orderId && r.stage === 'apr');
  check(Boolean(handover), 'Neha is asked', handover ? handover.kind : 'none');
  check(handover && handover.kind === 'transfer', 'as a transfer, not a fresh assignment', String(handover && handover.kind));
  const took = await api('neha')('POST', `/api/stage-requests/${encodeURIComponent(handover.id)}/accept`, {});
  check(took.status === 200, 'she takes it over', `HTTP ${took.status}`);
  const movedTeam = teamOn(orderFrom(await state(), orderId), 'apr');
  check(movedTeam.length === 1 && movedTeam[0] === 'Neha', 'the step moved, it did not gain a second name', movedTeam.join(', '));

  console.log('AI transfer removes the requester, not the first teammate');
  const sharedApr = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/assign`, { add: omSub });
  check(sharedApr.status === 200, 'Drawing approval is shared by Neha and Om', `HTTP ${sharedApr.status}`);
  const prathamIn = await signIn('pratham', 'pratham@test.local', 'TestPass123!');
  check(prathamIn.status === 200, 'Pratham signs in', `HTTP ${prathamIn.status}`);
  const aiTransfer = await api('om')('POST', '/api/ai/act', {
    act: 'request_stage', params: { id: orderId, stage: 'apr', kind: 'transfer', subs: [prathamSub] },
  });
  check(aiTransfer.status === 200 && aiTransfer.json.ok, 'Om asks AI to hand his part to Pratham', JSON.stringify(aiTransfer.json));
  const prathamAsk = (await state('pratham')).stageRequests.find((r) => r.order_id === orderId && r.stage === 'apr');
  check(prathamAsk?.kind === 'transfer' && prathamAsk?.from_sub === omSub,
    'the request records Om as the hand letting go', `${prathamAsk?.kind || 'missing'}/${prathamAsk?.from_sub || 'none'}`);
  const aiAccepted = prathamAsk
    ? await api('pratham')('POST', `/api/stage-requests/${encodeURIComponent(prathamAsk.id)}/accept`, {})
    : { status: 0 };
  const afterAiTransfer = teamOn(orderFrom(await state(), orderId), 'apr');
  check(aiAccepted.status === 200 && afterAiTransfer.includes('Neha') && afterAiTransfer.includes('Pratham')
    && !afterAiTransfer.includes('Om'),
  'AI transfer preserves Neha, removes Om, and adds Pratham', `${afterAiTransfer.join(', ')} (HTTP ${aiAccepted.status})`);

  console.log('a transfer from outside a shared step moves the whole team');
  const groupOrder = await owner('POST', '/api/orders', {
    customer: 'Group handover Co', conf_date: '2026-12-01', mt: 2, design_ready: 'no', designers: [nehaSub, omSub],
  });
  const groupApr = await owner('POST', `/api/orders/${encodeURIComponent(groupOrder.json.id)}/stages/apr/assign`, {
    subs: [nehaSub, omSub],
  });
  check(groupApr.status === 200, 'the second approval step is shared by Neha and Om', `HTTP ${groupApr.status}`);
  const groupOffer = await owner('POST', `/api/orders/${encodeURIComponent(groupOrder.json.id)}/stages/apr/request`, {
    subs: [prathamSub], kind: 'transfer',
  });
  check(groupOffer.status === 200 && groupOffer.json.requested === 1,
    'the Owner offers the whole shared step to Pratham as a transfer', `HTTP ${groupOffer.status}`);
  const groupAsk = (await state('pratham')).stageRequests.find((r) => r.order_id === groupOrder.json.id && r.stage === 'apr');
  check(groupAsk?.kind === 'transfer' && !groupAsk?.from_sub,
    'a group handover is not falsely attributed to the first assignee', `${groupAsk?.kind || 'missing'}/${groupAsk?.from_sub || 'whole team'}`);
  const groupAccepted = groupAsk
    ? await api('pratham')('POST', `/api/stage-requests/${encodeURIComponent(groupAsk.id)}/accept`, {})
    : { status: 0 };
  const afterGroupTransfer = teamOn(orderFrom(await state(), groupOrder.json.id), 'apr');
  check(groupAccepted.status === 200 && afterGroupTransfer.length === 1 && afterGroupTransfer[0] === 'Pratham',
    'accepting a group transfer replaces the previous team', `${afterGroupTransfer.join(', ')} (HTTP ${groupAccepted.status})`);

  console.log('and the hand that let go can no longer close it');
  const stale = await api('om')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr`, { date: '2026-12-04' });
  check(stale.status === 403, 'Om is refused', `HTTP ${stale.status}`);
  check(/Neha/.test(String(stale.json.message || '')), 'and the refusal names who has it', String(stale.json.message || '').slice(0, 60));
  const closure = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr`, { date: '2026-12-04' });
  check(closure.status === 200, 'Neha closes it', `HTTP ${closure.status}`);

  console.log('assignment follows active department membership, including a secondary floor');
  const added = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { add: omSub });
  check(added.status === 200, 'Om is added to Material as an active Design + Purchase member', `HTTP ${added.status}`);
  const wrongFloor = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { add: nehaSub });
  check(wrongFloor.status === 400, 'a Design-only member cannot be assigned to Material', `HTTP ${wrongFloor.status}`);
  const second = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { add: sagarSub });
  const seen = orderFrom(await state(), orderId);
  const matTeam = teamOn(seen, 'mat');
  check(second.status === 200 && matTeam.length === 2, 'two eligible people share the Material step',
    `${matTeam.join(', ')} (HTTP ${second.status}, asg ${seen.asg && seen.asg.mat ? 'set' : 'missing'})`);
  await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { remove: omSub });
  const matAfter = teamOn(orderFrom(await state(), orderId), 'mat');
  check(matAfter.length === 1 && matAfter[0] === 'Sagar', 'and one can be taken off it again', matAfter.join(', '));
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 240));
} finally {
  stopTree(server);
  cleanDir(PERSIST);
}

if (failed) {
  console.error(`\nFAILED - ${failed} check(s)`);
  process.exit(1);
}
console.log('\nall checks passed');
