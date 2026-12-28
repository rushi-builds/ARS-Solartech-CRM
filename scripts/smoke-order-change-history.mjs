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

const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-order-change-history');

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

  const mk = (email, name, dept) => owner('POST', '/api/users', {
    email, password: 'TestPass123!', name, role: 'editor', dept,
  });
  const nehaMade = await mk('neha@test.local', 'Neha', 'Design');
  const omMade = await mk('om@test.local', 'Om', 'Design');
  check(nehaMade.status === 200 && omMade.status === 200, 'two Design editors exist', `${nehaMade.status}/${omMade.status}`);
  const people = (await state()).users || [];
  const nehaSub = people.find((u) => u.email === 'neha@test.local')?.sub || '';
  const omSub = people.find((u) => u.email === 'om@test.local')?.sub || '';
  check(Boolean(nehaSub && omSub), 'their ids are known', `${nehaSub.slice(0, 6)}/${omSub.slice(0, 6)}`);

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

  console.log('Production start assignments are visible in the profile history');
  const productionMade = await mk('production@test.local', 'Production Person', 'Production');
  const productionSub = productionMade.json.user && productionMade.json.user.sub;
  check(productionMade.status === 200 && !!productionSub, 'Production member exists');
  const productionAssigned = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/ps/assign`, { add: productionSub });
  check(productionAssigned.status === 200, 'Production member is assigned to the start stage', `HTTP ${productionAssigned.status}`);
  const productionHistory = await owner('GET', `/api/users/${encodeURIComponent(productionSub)}/profile-work-history`);
  check((productionHistory.json.assignments || []).some((x) => x.orderId === orderId && x.stage === 'ps' && x.actor === 'Amol'), 'profile API returns the real Production start assignment');

  console.log('one of them closes the step: the list is the permission');
  const nehaIn = await signIn('neha', 'neha@test.local', 'TestPass123!');
  check(nehaIn.status === 200, 'Neha signs in', `HTTP ${nehaIn.status}`);
  const done = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: '2026-12-03' });
  check(done.status === 200, 'she may mark Design done', `HTTP ${done.status} ${String(done.json.message || '').slice(0, 60)}`);
  const afterDone = orderFrom(await state(), orderId);
  check(((afterDone.verif || {}).des || {}).name === 'Neha', 'and her name is the one recorded',
    String(((afterDone.verif || {}).des || {}).name));

  console.log('change requests keep their full notes in the order conversation');
  const longNote = 'first revision ' + 'A'.repeat(200) + ' END';
  const change1 = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, { note: longNote, to_sub: nehaSub });
  check(change1.status === 200, 'first change requested', `HTTP ${change1.status}`);
  const again1 = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: '2026-12-04' });
  check(again1.status === 200, 'designer resubmits', `HTTP ${again1.status}`);
  const change2 = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, { note: 'second revision note', to_sub: nehaSub });
  check(change2.status === 200, 'second change requested', `HTTP ${change2.status}`);
  const again2 = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: '2026-12-05' });
  check(again2.status === 200, 'designer resubmits again', `HTTP ${again2.status}`);
  const conversation = await api('neha')('GET', `/api/orders/${encodeURIComponent(orderId)}/notes`);
  const history = (conversation.json.notes || []).filter((n) => n.kind === 'history');
  check(history.length === 2, 'both requests are visible to the designer', String(history.length));
  check(history.some((n) => n.body.includes(longNote)), 'full long note is preserved');
  check(history.some((n) => n.body.includes('second revision note')), 'second note is preserved');
  if (history.length) {
    const removeHistory = await owner('DELETE', `/api/orders/${encodeURIComponent(orderId)}/notes/${encodeURIComponent(history[0].id)}`);
    check(removeHistory.status === 404, 'history cannot be deleted via the note endpoint', `HTTP ${removeHistory.status}`);
  }
  const manual = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/notes`, { body: 'Ordinary team note' });
  check(manual.status === 200 && (manual.json.notes || []).filter((n) => n.kind === 'history').length === 2,
    'adding a normal note retains the change history', `HTTP ${manual.status}`);
  const another = await owner('POST', '/api/orders', { customer: 'Other Co', conf_date: '2026-12-01', design_ready: 'no' });
  const otherNotes = await owner('GET', `/api/orders/${encodeURIComponent(another.json.id)}/notes`);
  check((otherNotes.json.notes || []).every((n) => n.kind !== 'history'), 'another order does not get this order history');
  const anonymous = await fetch(`${BASE}/api/orders/${encodeURIComponent(orderId)}/notes`);
  check(anonymous.status === 401, 'order conversation requires sign in', `HTTP ${anonymous.status}`);

  console.log('profile history preserves each recorded submission and assignment');
  const personHistory = await owner('GET', `/api/users/${encodeURIComponent(nehaSub)}/profile-work-history`);
  const submissions = (personHistory.json.completions || []).filter((x) => x.orderId === orderId && x.stage === 'des');
  const assignmentHistory = (personHistory.json.assignments || []).filter((x) => x.orderId === orderId && x.stage === 'des');
  check(personHistory.status === 200 && submissions.length === 3, 'three real Design submissions stay distinct after returns', `HTTP ${personHistory.status} count=${submissions.length}`);
  check(submissions.every((x) => x.actor === 'Neha' && !!x.at && !!x.doneOn), 'completion date, recorded time and actor come from events');
  check(assignmentHistory.some((x) => x.actor === 'Amol' && x.at && JSON.parse(x.afterTeam || '[]').some((p) => p.sub === nehaSub)), 'the original assignment records its actor, time and team');
  const peerHistory = await owner('GET', `/api/users/${encodeURIComponent(omSub)}/profile-work-history`);
  check((peerHistory.json.completions || []).filter((x) => x.orderId === orderId && x.stage === 'des').length === 3, 'a shared team is preserved at submission, not current membership');
  check((personHistory.json.completions || []).every((x) => x.orderId !== another.json.id), 'unrelated order is not included');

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
  const acceptedHistory = await owner('GET', `/api/users/${encodeURIComponent(omSub)}/profile-work-history`);
  const offeredAssignment = (acceptedHistory.json.assignments || []).find((x) => x.orderId === orderId && x.stage === 'apr');
  check(offeredAssignment && offeredAssignment.actor === 'Om' && offeredAssignment.offeredBy === 'Amol' && !!offeredAssignment.offeredAt,
    'the offerer and the person accepting are recorded separately');
  check((acceptedHistory.json.offers || []).some((x) => x.orderId === orderId && x.stage === 'apr' && x.offeredBy === 'Amol' && !!x.acceptedAt), 'accepted offers remain available as separately labelled historical evidence');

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

  console.log('and the hand that let go can no longer close it');
  const stale = await api('om')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr`, { date: '2026-12-04' });
  check(stale.status === 403, 'Om is refused', `HTTP ${stale.status}`);
  check(/Neha/.test(String(stale.json.message || '')), 'and the refusal names who has it', String(stale.json.message || '').slice(0, 60));
  const closure = await api('neha')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr`, { date: '2026-12-04' });
  check(closure.status === 200, 'Neha closes it', `HTTP ${closure.status}`);

  console.log('a second Purchase member can be added to the same step later');
  const purchaseOneMade = await mk('purchase-one@test.local', 'Purchase One', 'Purchase');
  const purchaseTwoMade = await mk('purchase-two@test.local', 'Purchase Two', 'Purchase');
  const purchaseOneSub = purchaseOneMade.json.user && purchaseOneMade.json.user.sub;
  const purchaseTwoSub = purchaseTwoMade.json.user && purchaseTwoMade.json.user.sub;
  check(purchaseOneMade.status === 200 && purchaseTwoMade.status === 200 && !!purchaseOneSub && !!purchaseTwoSub,
    'two Purchase members exist', `${purchaseOneMade.status}/${purchaseTwoMade.status}`);
  const added = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { add: purchaseOneSub });
  check(added.status === 200, 'Purchase One is added to Material received', `HTTP ${added.status}`);
  const second = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { add: purchaseTwoSub });
  const seen = orderFrom(await state(), orderId);
  const matTeam = teamOn(seen, 'mat');
  check(matTeam.length === 2, 'two people share the step',
    `${matTeam.join(', ')} (HTTP ${second.status}, asg ${seen.asg && seen.asg.mat ? 'set' : 'missing'})`);
  await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat/assign`, { remove: purchaseOneSub });
  const matAfter = teamOn(orderFrom(await state(), orderId), 'mat');
  check(matAfter.length === 1 && matAfter[0] === 'Purchase Two', 'and one can be taken off it again', matAfter.join(', '));
  const materialDone = await owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/mat`, { date: '2026-12-06' });
  check(materialDone.status === 200, 'material completion succeeds', `HTTP ${materialDone.status}`);
  const purchaseTwoFinal = await owner('GET', `/api/users/${encodeURIComponent(purchaseTwoSub)}/profile-work-history`);
  const purchaseOneFinal = await owner('GET', `/api/users/${encodeURIComponent(purchaseOneSub)}/profile-work-history`);
  check((purchaseTwoFinal.json.completions || []).some((x) => x.orderId === orderId && x.stage === 'mat' && x.doneOn === '2026-12-06'), 'material completion keeps its team snapshot');
  check(!(purchaseOneFinal.json.completions || []).some((x) => x.orderId === orderId && x.stage === 'mat'), 'someone removed before completion is not credited');
  const activity = await owner('GET', '/api/activity?limit=100');
  check(activity.status === 200 && Array.isArray(activity.json.activity) && !activity.json.activity.some((e) => /^(work_team_history|work_stage_history|design_stage_history)$/.test(e.action)), 'internal snapshots do not duplicate the public Activity feed');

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
