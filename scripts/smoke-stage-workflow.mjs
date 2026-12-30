/**
 * The eight-step workflow, end to end, against a real Worker and a real D1.
 *
 * The rules worth guarding are the ones a person would notice on the floor:
 *
 *  - more than one person may accept a stage, and their names stack;
 *  - Design -> approval is a loop: submit, ask for changes with a note, submit
 *    again, approve;
 *  - Production completion cannot happen before Production start, and the
 *    completion row belongs to whoever started it;
 *  - Sales handover has no undo; a designer may withdraw before approval; an
 *    admin must give a reason to reopen anything after that.
 *
 * Throwaway database, its own port, the server's process tree stopped at the end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-stage-workflow');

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

const signIn = async (who, email, password) => api(who)('POST', '/api/auth/login', { email, password });

let server = null;

try {
  rmSync(PERSIST, { recursive: true, force: true });
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: !WIN,
  });
  await waitForServer();

  const owner = api('owner');
  const setup = await owner('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Owner' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

  const people = [
    ['sales', 'Sales', 'Sales Rep'],
    ['design1', 'Design', 'Neha'],
    ['design2', 'Design', 'Ravi'],
    ['purchase', 'Purchase', 'Sagar'],
    ['production', 'Production', 'Vikas'],
    ['qc', 'QA / QC', 'Pooja'],
  ];
  for (const [who, dept, name] of people) {
    const r = await owner('POST', '/api/users', {
      email: `${who}@test.local`, password: 'TestPass123!', name, role: 'editor', dept,
    });
    check(r.status === 200, `${dept} editor ${name} exists`, `HTTP ${r.status}`);
  }
  // The Design TL approves drawings and moves them between designers. Both ticks
  // are given to this one account, which is the point of them being two.
  const tl = await owner('POST', '/api/users', {
    email: 'tl@test.local', password: 'TestPass123!', name: 'Design TL', role: 'editor', dept: 'Design',
  });
  check(tl.status === 200, 'a Design TL exists', `HTTP ${tl.status}`);

  const boot0 = (await owner('GET', '/api/bootstrap')).json;
  const settings = boot0.settings;
  const access = { ...settings.access };
  const editorList = new Set(access.editor || []);
  editorList.add('apr');
  editorList.add('das');
  editorList.add('order');
  access.editor = [...editorList];
  const putSettings = await owner('PUT', '/api/settings', {
    ...settings, access, accessVersion: settings.accessVersion,
    stageSla: { ...settings.stageSla, des: { days: 2, mailEvery: 6 } },
  });
  check(putSettings.status === 200, 'the matrix takes the two Design ticks', `HTTP ${putSettings.status}`);
  check(putSettings.json.settings?.access?.editor?.includes('das'), 'and keeps Design reassign');
  check(putSettings.json.settings?.stageSla?.des?.days === 2, 'the per-stage chase is stored',
    JSON.stringify(putSettings.json.settings?.stageSla?.des));
  check(putSettings.json.settings?.stageSla?.des?.mailEvery === 6, 'with its own reminder window');

  for (const who of ['sales', 'design1', 'design2', 'purchase', 'production', 'qc', 'tl']) {
    await signIn(who, `${who}@test.local`, 'TestPass123!');
  }

  const order = await owner('POST', '/api/orders', { customer: 'Workflow Co', conf_date: '2026-11-05', mt: 4 });
  const orderId = (order.json.orders || [])[0]?.id || order.json.id;
  check(Boolean(orderId), 'an order to walk through', orderId || 'none');
  const colleagueEdit = await api('sales')('PATCH', `/api/orders/${encodeURIComponent(orderId)}`, { project: 'Changed by a colleague' });
  check(colleagueEdit.status === 403 && colleagueEdit.json.error === 'creator_only',
    'an order-capable Sales colleague cannot edit somebody else’s order', `HTTP ${colleagueEdit.status} ${colleagueEdit.json.error || ''}`);
  const creatorEdit = await owner('PATCH', `/api/orders/${encodeURIComponent(orderId)}`, { remarks: 'Creator edit authorization check' });
  check(creatorEdit.status === 200, 'the order creator can edit it', `HTTP ${creatorEdit.status}`);

  const tick = (who, stage) => api(who)('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}`, { date: '2026-11-20' });
  const clear = (who, stage) => api(who)('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}`, { date: null });
  const assign = (stage, subs) => owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}/assign`, { subs });
  const claim = (who, stage) => api(who)('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}/claim`, {});
  const orderNow = async () => ((await owner('GET', '/api/bootstrap')).json.orders || []).find((o) => o.id === orderId) || {};
  const teamOn = (o, stage) => ((o.asg || {})[stage]?.all || []).map((p) => p.sub);
  const userSub = async (email) => (((await owner('GET', '/api/bootstrap')).json.users) || []).find((u) => u.email === email)?.sub;

  const design1 = await userSub('design1@test.local');
  const design2 = await userSub('design2@test.local');

  console.log('Sales hands over, and two designers may share the work');
  {
    const o = await orderNow();
    check(Boolean(o.a?.sal), 'the hand-over is done on arrival', JSON.stringify(o.a || {}));
    const r = await assign('des', [design1, design2]);
    check(r.status === 200, 'both designers are put on Design', `HTTP ${r.status}`);
    const o2 = await orderNow();
    check(teamOn(o2, 'des').length === 2, 'and the names stack', teamOn(o2, 'des').join(','));
  }

  console.log('accepting a step adds a name instead of replacing one');
  {
    const before = teamOn(await orderNow(), 'des').length;
    const r = await claim('design1', 'des');
    check(r.status === 200, 'a designer may accept their own step', `HTTP ${r.status}`);
    const after = teamOn(await orderNow(), 'des');
    check(after.length === before, 'and accepting twice changes nothing', after.join(','));
    // Somebody who is not on the step may still take it: the list is the team.
    await assign('des', [design1]);
    const add = await claim('design2', 'des');
    check(add.status === 200, 'a second designer may join', `HTTP ${add.status}`);
    check(teamOn(await orderNow(), 'des').length === 2, 'and the first stays');
  }

  console.log('Design -> approval is a loop, not a one-way tick');
  {
    // The routed rework is personal, but assigning it must not rewrite the
    // order's shared Design team. Leave only design1 on the step so design2 can
    // prove that being an active designer alone is not enough.
    const assigned = await assign('des', [design1]);
    check(assigned.status === 200, 'the drawing has one named Design owner before approval', `HTTP ${assigned.status}`);
    const done = await tick('design1', 'des');
    check(done.status === 200, 'Design & BOM is marked done', `HTTP ${done.status}`);
    const o = await orderNow();
    check(o.apr?.apr?.state === 'pending', 'and approval is now waiting', JSON.stringify(o.apr));

    const empty = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, { note: '' });
    check(empty.status === 400, 'a change ask with no words is refused', `HTTP ${empty.status}`);
    const noRecipient = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, {
      note: 'BOM row 3 missing; 6 purlins in drawing, 7 in quote',
    });
    check(noRecipient.status === 400 && noRecipient.json.error === 'recipient_required',
      'the change request requires one responsible designer', `HTTP ${noRecipient.status} ${noRecipient.json.error || ''}`);
    const unassigned = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, {
      note: 'BOM row 3 missing; 6 purlins in drawing, 7 in quote', to_sub: design2,
    });
    check(unassigned.status === 400 && unassigned.json.error === 'recipient_not_assigned',
      'an active but unassigned designer cannot be selected', `HTTP ${unassigned.status} ${unassigned.json.error || ''}`);
    const sharedTeam = await assign('des', [design1, design2]);
    check(sharedTeam.status === 200, 'a second designer may join the shared Design team', `HTTP ${sharedTeam.status}`);

    const back = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, {
      note: 'BOM row 3 missing; 6 purlins in drawing, 7 in quote', to_sub: design1,
    });
    check(back.status === 200, 'the TL sends it back with a note to the selected designer', `HTTP ${back.status}`);
    const o2 = await orderNow();
    check(o2.apr?.apr?.state === 'changes', 'the row says changes were asked for', JSON.stringify(o2.apr));
    check(o2.apr?.apr?.to === design1, 'the selected recipient is stored on the approval record', o2.apr?.apr?.to || 'missing');
    check(o2.apr?.apr?.rev === 1, 'the first Design return starts revision 1', String(o2.apr?.apr?.rev));
    check(teamOn(o2, 'des').join(',') === [design1, design2].join(','), 'the shared Design assignment list remains unchanged', teamOn(o2, 'des').join(','));
    check(/purlins/.test(o2.apr?.apr?.note || ''), 'and the note is kept', o2.apr?.apr?.note || '');
    check(!o2.a?.des, 'Design is open again', JSON.stringify(o2.a || {}));

    const wrongDesigner = await tick('design2', 'des');
    check(wrongDesigner.status === 403 && wrongDesigner.json.error === 'not_change_recipient',
      'another shared-team designer cannot resubmit a return addressed to their teammate',
      `HTTP ${wrongDesigner.status} ${wrongDesigner.json.error || ''}`);
    const stillReturned = await orderNow();
    check(stillReturned.apr?.apr?.state === 'changes' && stillReturned.apr?.apr?.to === design1 && !stillReturned.a?.des,
      'the rejected resubmission leaves the return assigned and open', JSON.stringify(stillReturned.apr?.apr || {}));

    await tick('design1', 'des');
    const o3 = await orderNow();
    check(o3.apr?.apr?.state === 'pending', 'resubmitting puts it back in front of the TL', JSON.stringify(o3.apr));
    check(o3.apr?.apr?.rev === 1, 'resubmission keeps the prior revision number', String(o3.apr?.apr?.rev));
    const changeHistory = await api('design1')('GET', `/api/orders/${encodeURIComponent(orderId)}/notes`);
    const returnedNotes = (changeHistory.json.notes || []).filter((note) => note.kind === 'history');
    check(returnedNotes.some((note) => /purlins/.test(note.body || '')),
      'resubmitting preserves the complete change note in order history');
    const yes = await tick('tl', 'apr');
    check(yes.status === 200, 'the TL approves', `HTTP ${yes.status}`);
    const o4 = await orderNow();
    check(o4.apr?.apr?.state === 'approved', 'and the row says approved', JSON.stringify(o4.apr));
    check(Boolean(o4.a?.apr), 'with the date it was approved on');
  }

  console.log('a done step is reopened by an admin, and only with a reason');
  {
    // Design is approved, so pulling it back is no longer the designer's call.
    const own = await clear('design1', 'des');
    check(own.status === 403, 'a designer cannot withdraw approved design', `HTTP ${own.status}`);
    check(own.json.error === 'reopen_needs_admin', 'and is told it needs an admin', own.json.error || '');
    // The TL holds the Design ticks, but undoing finished work is not a tick.
    const tl = await clear('tl', 'des');
    check(tl.status === 403, 'an editor with the Design ticks cannot reopen it', `HTTP ${tl.status}`);

    const mute = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: null });
    check(mute.status === 400, 'an admin reopening without a reason is refused', `HTTP ${mute.status}`);
    check(mute.json.error === 'reason_required', 'and is asked for the reason', mute.json.error || '');

    const why = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`,
      { date: null, reason: 'wrong drawing uploaded - panel layout changed' });
    check(why.status === 200, 'an admin reopens it with a reason', `HTTP ${why.status}`);
    const o = await orderNow();
    check(!o.a?.des, 'the Design date comes off', JSON.stringify(o.a || {}));
    check(o.apr?.apr?.state === 'pending', 'and the approval goes back to the TL', JSON.stringify(o.apr));
    check(!o.a?.apr, 'the old approval date is gone with it');
    const still = await orderNow();
    check(still.live?.stage === 'des' || still.live?.dept === 'Design', 'the order waits on Design again',
      JSON.stringify(still.live || {}));

    // Exercise legacy step-level Design rework too. Its note lives on `des`,
    // and resubmitting must clear that active mark while retaining the event.
    const directReturn = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des/rework`, {
      note: 'Correct the revised panel orientation',
    });
    check(directReturn.status === 200, 'a direct Design rework request is recorded', `HTTP ${directReturn.status}`);
    const sentBack = await orderNow();
    check(sentBack.apr?.des?.state === 'changes', 'the direct Design return remains visible', JSON.stringify(sentBack.apr?.des || {}));
    await tick('design1', 'des');
    const resubmitted = await orderNow();
    check(resubmitted.apr?.apr?.state === 'pending' && resubmitted.apr?.des?.state !== 'changes',
      'fixing direct Design rework returns it to the TL and clears the live changes state', JSON.stringify(resubmitted.apr || {}));
    await tick('tl', 'apr');
    const back = await orderNow();
    check(back.apr?.apr?.state === 'approved' && Boolean(back.a?.apr), 'and it can be approved again');
  }

  console.log('a step cannot be signed off while the work above it is open');
  {
    // Design is approved; material has not been bought yet. QC and dispatch are
    // two and three steps away, and neither may be declared done first.
    const jump = await tick('qc', 'qc');
    check(jump.status === 409, 'QC before the steps above it is refused', `HTTP ${jump.status}`);
    check(/Material procurement is still open/.test(jump.json.message || ''),
      'and the refusal names the step it is waiting for', jump.json.message || '');
    const far = await tick('owner', 'dsp');
    check(far.status === 409, 'so is dispatch', `HTTP ${far.status}`);

    const mat = await tick('purchase', 'mat');
    check(mat.status === 200, 'Material procurement is marked', `HTTP ${mat.status}`);
  }

  console.log('Production needs an explicit start, and completion follows it');
  {
    const early = await tick('production', 'pf');
    check(early.status === 409, 'completion before start is refused', `HTTP ${early.status}`);
    check(/start/i.test(early.json.message || ''), 'in words, not a code', early.json.message || '');
    const start = await tick('production', 'ps');
    check(start.status === 200, 'Production start is marked', `HTTP ${start.status}`);
    const o = await orderNow();
    check(teamOn(o, 'ps').length >= 1, 'and the starter is on it', teamOn(o, 'ps').join(','));
    const fin = await tick('production', 'pf');
    check(fin.status === 200, 'completion then works', `HTTP ${fin.status}`);
    const o2 = await orderNow();
    check(teamOn(o2, 'pf').length === teamOn(o2, 'ps').length,
      'and the completion row carries the starter team', `${teamOn(o2, 'pf').join(',')} vs ${teamOn(o2, 'ps').join(',')}`);
  }

  console.log('any step can be sent back with a note, not just the approval');
  {
    const text = 'production batch has a wrong RAL on the frame';
    const rework = await api('qc')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/pf/rework`, { note: text });
    check(rework.status === 200, 'QC sends production back with a note', `HTTP ${rework.status}`);
    const o = await orderNow();
    check(o.apr?.pf?.state === 'changes', 'the step says changes were asked for', JSON.stringify(o.apr?.pf));
    check((o.apr?.pf?.note || '').includes('RAL'), 'and keeps the note', o.apr?.pf?.note || '');
    const mute = await api('qc')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/pf/rework`, { note: '' });
    check(mute.status === 400, 'an empty note is refused', `HTTP ${mute.status}`);
  }

  console.log('"design already made" opens the order with Design done');
  {
    const o = await owner('POST', '/api/orders', {
      customer: 'Already Drawn Co', conf_date: '2026-11-10', mt: 2,
      design_ready: 'yes', designers: [design1],
    });
    check(o.status === 200, 'the order is taken with the drawing already made', `HTTP ${o.status}`);
    const madeId = o.json.id;
    const boot = (await owner('GET', '/api/bootstrap')).json;
    const ready = (boot.orders || []).find((x) => x.id === madeId) || {};
    check(Boolean(ready.a?.des), 'Design is done on arrival', JSON.stringify(ready.a || {}));
    check(ready.a?.des === '2026-11-10', 'dated the day the order was confirmed', String(ready.a?.des));
    const desWho = (ready.asg?.des?.all || []).map((p) => p.sub);
    check(desWho.includes(design1), 'with the designer who made it on the step', desWho.join(','));
    check(ready.apr?.apr?.state === 'pending', 'and approval is already asked for', JSON.stringify(ready.apr));
    check(!ready.a?.apr, 'the approval itself is still open');

    // The other answer leaves Design open for anybody to accept.
    const o2 = await owner('POST', '/api/orders', {
      customer: 'Not Drawn Co', conf_date: '2026-11-10', mt: 2, design_ready: 'no',
    });
    const boot2 = (await owner('GET', '/api/bootstrap')).json;
    const fresh = (boot2.orders || []).find((x) => x.id === o2.json.id) || {};
    check(!fresh.a?.des, 'a drawing still to be made leaves Design open', JSON.stringify(fresh.a || {}));
    check(!fresh.apr?.apr?.state, 'and asks nobody for approval yet', JSON.stringify(fresh.apr || {}));

    // "Done" without a name is not an answer: a drawing nobody made cannot be
    // approved, and a box that says it is finished puts a ghost on the pipeline.
    const nameless = await owner('POST', '/api/orders', {
      customer: 'Nameless Drawing Co', conf_date: '2026-11-10', mt: 2, design_ready: 'yes',
    });
    check(nameless.status === 400, 'a drawing marked done with nobody named is refused', `HTTP ${nameless.status}`);
    check(/designer/i.test(String(nameless.json?.message || '')), 'and asks for the designer who made it', String(nameless.json?.message || ''));

    // The same answer can be given later, from the edit sheet: the drawing was
    // made before the order and is only now being recorded.
    const late = await owner('PATCH', `/api/orders/${encodeURIComponent(o2.json.id)}`, {
      design_ready: 'yes', designers: [design1],
    });
    check(late.status === 200, 'an order edited to "design done" is saved', `HTTP ${late.status}`);
    const boot3 = (await owner('GET', '/api/bootstrap')).json;
    const after = (boot3.orders || []).find((x) => x.id === o2.json.id) || {};
    check(Boolean(after.a?.des), 'and its Design is done now', JSON.stringify(after.a || {}));
    check((after.asg?.des?.all || []).some((p) => p.sub === design1), 'with the name that made it', JSON.stringify(after.asg?.des || {}));
    check(after.apr?.apr?.state === 'pending', 'and the TL is asked for approval', JSON.stringify(after.apr || {}));
  }

  console.log('a TL draws too: accepting a drawing is the same act for him');
  {
    const mine = await owner('POST', '/api/orders', {
      customer: 'TL Takes This Co', conf_date: '2026-11-12', mt: 1, design_ready: 'no',
    });
    check(mine.status === 200, 'a drawing nobody has taken exists', `HTTP ${mine.status}`);
    const tlSub = ((await owner('GET', '/api/bootstrap')).json.users || [])
      .find((u) => u.email === 'tl@test.local')?.sub || '';
    const claim = await api('tl')('POST', `/api/orders/${encodeURIComponent(mine.json.id)}/stages/des/claim`, {});
    check(claim.status === 200, 'the TL accepts it like anybody else', `HTTP ${claim.status}`);
    const boot = (await owner('GET', '/api/bootstrap')).json;
    const taken = (boot.orders || []).find((o) => o.id === mine.json.id) || {};
    check((taken.asg?.des?.all || []).some((p) => p.sub === tlSub),
      'and his name is on the Design row', JSON.stringify(taken.asg?.des || {}));
  }

  console.log('the shop can have the work put on somebody, by itself');
  {
    const base = (await owner('GET', '/api/bootstrap')).json.settings;
    const setAuto = (on) => owner('PUT', '/api/settings', { ...base, autoAssign: on });
    const designSubs = ((await owner('GET', '/api/bootstrap')).json.users || [])
      .filter((u) => u.dept === 'Design' && u.active).map((u) => u.sub);

    // One switch. The order stops being nobody's the moment it exists.
    const on = await setAuto(true);
    check(on.status === 200, 'the switch is saved', `HTTP ${on.status}`);
    check(on.json.settings?.autoAssign === true, 'and stored as on',
      JSON.stringify(on.json.settings?.autoAssign));
    const auto = await owner('POST', '/api/orders', { customer: 'Auto Assign Co', conf_date: '2026-11-14', mt: 2, design_ready: 'no' });
    const bootA = (await owner('GET', '/api/bootstrap')).json;
    const autoOrder = (bootA.orders || []).find((o) => o.id === auto.json.id) || {};
    const autoWho = (autoOrder.asg?.des?.all || []).map((p) => p.sub);
    check(autoWho.length === 1, 'a drawing nobody took is put on one person', JSON.stringify(autoOrder.asg?.des || {}));
    check(designSubs.includes(autoWho[0]), 'and that person is on the Design floor', autoWho[0]);
    // The lightest desk, not the same desk: the next one goes somewhere else
    // while somebody is still free.
    const auto2 = await owner('POST', '/api/orders', { customer: 'Auto Assign Two', conf_date: '2026-11-14', mt: 2, design_ready: 'no' });
    const bootB = (await owner('GET', '/api/bootstrap')).json;
    const second = (bootB.orders || []).find((o) => o.id === auto2.json.id) || {};
    const secondWho = (second.asg?.des?.all || []).map((p) => p.sub);
    check(secondWho.length === 1 && secondWho[0] !== autoWho[0],
      'the next drawing goes to the next free person', `${autoWho[0]} -> ${secondWho[0]}`);

    // A hand-over is the other door in: the step above finishes, the switch puts
    // a name on the one below - on that floor, not on this one.
    const purchaseSubs = ((await owner('GET', '/api/bootstrap')).json.users || [])
      .filter((u) => u.dept === 'Purchase' && u.active).map((u) => u.sub);
    await owner('POST', `/api/orders/${encodeURIComponent(auto.json.id)}/stages/des`, { date: '2026-11-15' });
    await owner('POST', `/api/orders/${encodeURIComponent(auto.json.id)}/stages/apr`, { date: '2026-11-16' });
    const bootH = (await owner('GET', '/api/bootstrap')).json;
    const handed = (bootH.orders || []).find((o) => o.id === auto.json.id) || {};
    const matWho = (handed.asg?.mat?.all || []).map((p) => p.sub);
    check(matWho.length === 1, 'the next step is assigned on the hand-over', JSON.stringify(handed.asg?.mat || {}));
    check(purchaseSubs.includes(matWho[0]), 'and it is somebody on that floor', matWho[0]);
    // The mail follows the name: the hand-over lands in that one person's bell.
    const matBoot = await api('purchase')('GET', '/api/bootstrap');
    const handoffMail = (matBoot.json.alerts || []).filter((a) => a.order_id === auto.json.id && a.kind === 'handoff');
    check(handoffMail.length === 1, 'the hand-over is mailed to the person who got the step',
      `${handoffMail.length} alert(s)`);

    // Off means off: the step waits in the pool, and the rest of this file
    // expects the switch to be where it started.
    await setAuto(false);
    const offOrder = await owner('POST', '/api/orders', { customer: 'Pool Again Co', conf_date: '2026-11-14', mt: 1, design_ready: 'no' });
    const bootOff = (await owner('GET', '/api/bootstrap')).json;
    const poolOrder = (bootOff.orders || []).find((o) => o.id === offOrder.json.id) || {};
    check(!(poolOrder.asg?.des?.all || []).length, 'with the switch off a step is left for whoever accepts',
      JSON.stringify(poolOrder.asg?.des || {}));
  }

  console.log('a morning of drawings, one name, one request');
  {
    const users = ((await owner('GET', '/api/bootstrap')).json.users || []);
    const neha = users.find((u) => u.email === 'design1@test.local');
    const both = [];
    for (const name of ['Bulk A Co', 'Bulk B Co']) {
      const made = await owner('POST', '/api/orders', { customer: name, conf_date: '2026-11-14', mt: 1, design_ready: 'no' });
      both.push(made.json.id);
    }
    const put = await owner('POST', '/api/orders/bulk', { ids: both, action: 'assign', stage: 'des', sub: neha.sub });
    check(put.status === 200, 'two drawings are given to one designer in one request', `HTTP ${put.status}`);
    check(put.json.changed === 2, 'and both are counted', String(put.json.changed));
    const after = (await owner('GET', '/api/bootstrap')).json;
    const onBoth = both.every((id) => {
      const o = (after.orders || []).find((x) => x.id === id) || {};
      const all = (o.asg?.des?.all || []).map((p) => p.sub);
      return all.length === 1 && all[0] === neha.sub;
    });
    check(onBoth, 'both design rows carry her name');
    // The bulk door is the same door: a floor that cannot assign Design cannot
    // assign ten either.
    const door = await api('production')('POST', '/api/orders/bulk', { ids: both, action: 'assign', stage: 'des', sub: neha.sub });
    check(door.status === 403, 'another floor cannot bulk-assign drawings', `HTTP ${door.status}`);
    // The snapshot carries how many files sit behind each order.
    check((after.orders || []).every((o) => typeof o.files === 'number'), 'every order carries its file count');
  }

  console.log('closed orders refuse workflow changes through every action path');
  {
    const closed = await owner('POST', '/api/orders', {
      customer: 'Closed Workflow Co', conf_date: '2026-11-17', mt: 1, design_ready: 'no',
    });
    const closedId = closed.json.id;
    check(Boolean(closedId), 'a closed-order guard fixture is created', closedId || 'no id');

    // Leave an offer pending before closing: accepting an old bell entry must
    // not put somebody onto work the plant has already closed.
    const offer = await owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/request`, { subs: [design1] });
    check(offer.status === 200, 'a work offer is created before closure', `HTTP ${offer.status}`);
    const offers = (await owner('GET', '/api/bootstrap')).json.stageRequests || [];
    const pendingOffer = offers.find((item) => item.order_id === closedId && item.to_sub === design1 && item.status === 'pending');
    check(Boolean(pendingOffer?.id), 'the pending offer remains identifiable after closure', pendingOffer?.id || 'missing');

    const mixedPatch = await owner('PATCH', `/api/orders/${encodeURIComponent(closedId)}`,
      { status: 'closed', design_ready: 'yes', designers: [design1] });
    check(mixedPatch.status === 409 && mixedPatch.json.error === 'order_closed',
      'closing and changing Design in one patch is refused', `HTTP ${mixedPatch.status} ${mixedPatch.json.error || ''}`);
    const mixedAi = await owner('POST', '/api/ai/act', {
      act: 'update_order', params: { id: closedId, status: 'closed', design_ready: 'yes', designers: [design1] },
    });
    check(mixedAi.status === 409 && mixedAi.json.error === 'order_closed',
      'AI cannot combine closure with a Design change', `HTTP ${mixedAi.status} ${mixedAi.json.error || ''}`);
    const beforeClose = ((await owner('GET', '/api/bootstrap')).json.orders || []).find((item) => item.id === closedId) || {};
    check(beforeClose.status === 'open' && !beforeClose.a?.des,
      'refused combined updates leave status and Design untouched', JSON.stringify({ status: beforeClose.status, des: beforeClose.a?.des || null }));

    const close = await owner('PATCH', `/api/orders/${encodeURIComponent(closedId)}`, { status: 'closed' });
    check(close.status === 200, 'the order can be closed', `HTTP ${close.status}`);
    const expectClosed = (label, result) => check(result.status === 409 && result.json.error === 'order_closed',
      `${label} is rejected on a closed order`, `HTTP ${result.status} ${result.json.error || ''}`);
    const closedWrites = [
      ['stage completion', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des`, { date: '2026-11-18' })],
      ['stage reopen', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/sal`, { date: null, reason: 'correction' })],
      ['stage hold', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/hold`, { hold: true, note: 'Waiting for review' })],
      ['whole-order hold', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/hold`, { hold: true, note: 'Waiting for the customer' })],
      ['stage claim', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/claim`, {})],
      ['stage assignment', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/assign`, { subs: [design1] })],
      ['work request', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/request`, { subs: [design2] })],
      ['Design approval changes', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/apr/changes`, { note: 'Correct panel row', to_sub: design1 })],
      ['stage rework', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/stages/des/rework`, { note: 'Correct panel row' })],
      ['TDS start', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/tds/start`, { sub: design1 })],
      ['TDS submit', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/tds/submit`, {})],
      ['TDS verify', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/tds/verify`, {})],
      ['TDS pass', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/tds/pass`, {})],
      ['TDS changes', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/tds/changes`, { note: 'Correct panel row', days: 2 })],
      ['late-change decision', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/late-change/decision`, { decision: 'accept' })],
      ['final approval action', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/approval`, { decision: 'approve' })],
      ['QC checklist update', () => owner('PUT', `/api/orders/${encodeURIComponent(closedId)}/qc`, { items: [], note: 'QC review' })],
      ['bulk stage assignment', () => owner('POST', '/api/orders/bulk', { ids: [closedId], action: 'assign', stage: 'des', sub: design1 })],
      ['bulk status reopen', () => owner('POST', '/api/orders/bulk', { ids: [closedId], action: 'status', value: 'open' })],
      ['bulk status change to cancelled', () => owner('POST', '/api/orders/bulk', { ids: [closedId], action: 'status', value: 'cancelled' })],
      ['order status reopen', () => owner('PATCH', `/api/orders/${encodeURIComponent(closedId)}`, { status: 'open' })],
      ['Design edit on closed order', () => owner('PATCH', `/api/orders/${encodeURIComponent(closedId)}`, { design_ready: 'yes', designers: [design1] })],
      ['BOM apply', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/bom`, { config_id: 'not-used' })],
      ['BOM paste', () => owner('POST', `/api/orders/${encodeURIComponent(closedId)}/bom/paste`, { sheet: '' })],
      ['BOM clear', () => owner('DELETE', `/api/orders/${encodeURIComponent(closedId)}/bom`)],
      ['AI stage action', () => owner('POST', '/api/ai/act', { act: 'set_stage', params: { id: closedId, stage: 'des', date: '2026-11-18' } })],
      ['AI assignment', () => owner('POST', '/api/ai/act', { act: 'assign_stage', params: { id: closedId, stage: 'des', subs: [design1] } })],
      ['AI work request', () => owner('POST', '/api/ai/act', { act: 'request_stage', params: { id: closedId, stage: 'des', subs: [design1] } })],
      ['AI status reopen', () => owner('POST', '/api/ai/act', { act: 'update_order', params: { id: closedId, status: 'open' } })],
      ['AI status change to cancelled', () => owner('POST', '/api/ai/act', { act: 'update_order', params: { id: closedId, status: 'cancelled' } })],
      ['AI Design edit on closed order', () => owner('POST', '/api/ai/act', { act: 'update_order', params: { id: closedId, design_ready: 'yes', designers: [design1] } })],
    ];
    for (const [label, call] of closedWrites) expectClosed(label, await call());
    if (pendingOffer?.id) {
      const accept = await api('design1')('POST', `/api/stage-requests/${encodeURIComponent(pendingOffer.id)}/accept`, {});
      expectClosed('accepting a pending work offer', accept);
    }
    const metadata = await owner('PATCH', `/api/orders/${encodeURIComponent(closedId)}`, { remarks: 'Post-close archive correction' });
    check(metadata.status === 200, 'closed orders still accept non-workflow record corrections', `HTTP ${metadata.status}`);
    const aiMetadata = await owner('POST', '/api/ai/act', {
      act: 'update_order', params: { id: closedId, remarks: 'AI post-close correction' },
    });
    check(aiMetadata.status === 200, 'AI can apply a non-workflow correction to a closed order', `HTTP ${aiMetadata.status}`);
    const priority = await owner('POST', '/api/orders/bulk', { ids: [closedId], action: 'priority', value: 'High' });
    check(priority.status === 200, 'bulk priority corrections remain available on a closed order', `HTTP ${priority.status}`);
  }

  console.log('workflow-complete orders block rework but retain their first final sign-off');
  {
    const made = await owner('POST', '/api/orders', {
      customer: 'Complete Workflow Co', conf_date: '2026-11-17', mt: 1, design_ready: 'no',
    });
    const completeId = made.json.id;
    check(Boolean(completeId), 'a completion-guard fixture is created', completeId || 'no id');
    const completeOffer = await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/des/request`, { subs: [design1] });
    check(completeOffer.status === 200, 'a pending work offer is created before completion', `HTTP ${completeOffer.status}`);
    const completeOffers = (await owner('GET', '/api/bootstrap')).json.stageRequests || [];
    const completePending = completeOffers.find((item) => item.order_id === completeId && item.to_sub === design1 && item.status === 'pending');
    check(Boolean(completePending?.id), 'the completion offer remains identifiable', completePending?.id || 'missing');
    for (const stage of ['des', 'apr', 'mat', 'pf', 'qc', 'dsp']) {
      const done = await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/${stage}`,
        { date: '2026-11-22', force: true });
      check(done.status === 200, `${stage} can be completed while the order is still in workflow`, `HTTP ${done.status}`);
    }
    const finished = ((await owner('GET', '/api/bootstrap')).json.orders || []).find((item) => item.id === completeId) || {};
    check(finished.status === 'open' && finished.live?.rag === 'CLOSED',
      'the fixture is complete by its finishing stages, even without Production start', JSON.stringify({ status: finished.status, rag: finished.live?.rag }));
    const expectClosed = (label, result) => check(result.status === 409 && result.json.error === 'order_closed',
      `${label} is rejected on a completed order`, `HTTP ${result.status} ${result.json.error || ''}`);
    expectClosed('completed-stage mutation', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/dsp`, { date: '2026-11-23' }));
    expectClosed('completed-stage rework', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/pf/rework`, { note: 'Correct the weld' }));
    expectClosed('completed-stage assignment', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/des/assign`, { subs: [design1] }));
    expectClosed('completed-stage claim', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/dsp/claim`, {}));
    expectClosed('completed-stage request', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/stages/des/request`, { subs: [design1] }));
    expectClosed('completed bulk stage assignment', await owner('POST', '/api/orders/bulk', {
      ids: [completeId], action: 'assign', stage: 'des', sub: design1,
    }));
    if (completePending?.id) {
      expectClosed('accepting a pending offer on a complete order', await api('design1')(
        'POST', `/api/stage-requests/${encodeURIComponent(completePending.id)}/accept`, {},
      ));
    }
    expectClosed('completed TDS start', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/tds/start`, { sub: design1 }));
    expectClosed('completed TDS submit', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/tds/submit`, {}));
    expectClosed('completed TDS verify', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/tds/verify`, {}));
    expectClosed('completed TDS pass', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/tds/pass`, {}));
    expectClosed('completed TDS changes', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/tds/changes`, { note: 'Correction', days: 1 }));
    expectClosed('completed late-change decision', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/late-change/decision`, { decision: 'accept' }));
    expectClosed('completed QC checklist', await owner('PUT', `/api/orders/${encodeURIComponent(completeId)}/qc`, { items: [], note: 'Should not write' }));
    expectClosed('completed Design edit', await owner('PATCH', `/api/orders/${encodeURIComponent(completeId)}`, { design_ready: 'yes', designers: [design1] }));
    expectClosed('completed-order BOM apply', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/bom`, { config_id: 'not-used' }));
    expectClosed('completed-order BOM paste', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/bom/paste`, { sheet: '' }));
    expectClosed('completed-order BOM clear', await owner('DELETE', `/api/orders/${encodeURIComponent(completeId)}/bom`));
    expectClosed('completed-order hold', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/hold`, { hold: true, note: 'Waiting for sign-off' }));
    const finalApproval = await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/approval`, { decision: 'approve' });
    check(finalApproval.status === 200, 'the first final sign-off is still available after work is complete', `HTTP ${finalApproval.status}`);
    expectClosed('repeating completed final approval', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/approval`, { decision: 'approve' }));
    expectClosed('resetting completed final approval', await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/approval`, { decision: 'reset' }));
    const metadata = await owner('PATCH', `/api/orders/${encodeURIComponent(completeId)}`, { remarks: 'Post-completion archive correction' });
    check(metadata.status === 200, 'complete orders still accept non-workflow record corrections', `HTTP ${metadata.status}`);
    const aiMetadata = await owner('POST', '/api/ai/act', {
      act: 'update_order', params: { id: completeId, remarks: 'AI post-completion correction' },
    });
    check(aiMetadata.status === 200, 'AI can correct non-workflow order metadata after completion', `HTTP ${aiMetadata.status}`);

    const terms = await owner('PUT', `/api/orders/${encodeURIComponent(completeId)}/pay/terms`, {
      terms: { advance: 20, before_dispatch: 30, after_delivery: 50 },
    });
    check(terms.status === 200, 'payment terms remain editable after completion', `HTTP ${terms.status}`);
    const payment = await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/payments`, {
      amount: 1, kind: 'advance', paid_on: '2026-11-25', ref: 'TERMINAL-RECORD',
    });
    check(payment.status === 200 && Boolean(payment.json.id), 'a payment receipt remains recordable after completion', `HTTP ${payment.status}`);
    if (payment.json.id) {
      const removedPayment = await owner('DELETE', `/api/orders/${encodeURIComponent(completeId)}/payments/${encodeURIComponent(payment.json.id)}`);
      check(removedPayment.status === 200, 'a payment record can still be corrected after completion', `HTTP ${removedPayment.status}`);
    }

    const note = await owner('POST', `/api/orders/${encodeURIComponent(completeId)}/notes`, { body: 'Post-completion record note' });
    check(note.status === 200 && Boolean(note.json.id), 'shared notes remain writable after completion', `HTTP ${note.status}`);
    if (note.json.id) {
      const removedNote = await owner('DELETE', `/api/orders/${encodeURIComponent(completeId)}/notes/${encodeURIComponent(note.json.id)}`);
      check(removedNote.status === 200, 'the note author can correct a note after completion', `HTTP ${removedNote.status}`);
    }
    const tags = await owner('PUT', `/api/orders/${encodeURIComponent(completeId)}/tags`, { tags: ['archive-correction'] });
    check(tags.status === 200 && (tags.json.tags || []).includes('archive-correction'), 'order tags remain editable after completion', `HTTP ${tags.status}`);

    const document = await owner('PUT', `/api/docs/order/${encodeURIComponent(completeId)}/edits`, {
      fields: { notes: 'Document correction after completion' },
    });
    check(document.status === 200, 'document corrections remain available after completion', `HTTP ${document.status}`);

    const dispatch = await owner('POST', '/api/dispatches', { order_id: completeId, qty: 0.5, invoice: 'POST-COMPLETE' });
    check(dispatch.status === 200 && Boolean(dispatch.json.id), 'dispatch records remain writable after completion', `HTTP ${dispatch.status}`);
    if (dispatch.json.id) {
      const manifest = await owner('PUT', `/api/dispatches/${encodeURIComponent(dispatch.json.id)}/lines`, {
        lines: [{ component: 'Correction plate', qty: 1, unit: 'Nos', remark: 'paper-trail test' }],
      });
      check(manifest.status === 200, 'dispatch manifests remain correctable after completion', `HTTP ${manifest.status}`);
      const pod = await owner('POST', `/api/dispatches/${encodeURIComponent(dispatch.json.id)}/pod`, {
        pod_by: 'Gate record', pod_date: '2026-11-26', pod_no: 'POD-TERMINAL',
      });
      check(pod.status === 200, 'proof-of-delivery remains recordable after completion', `HTTP ${pod.status}`);
      const dispatchCorrection = await owner('PATCH', `/api/dispatches/${encodeURIComponent(dispatch.json.id)}`, { remarks: 'Corrected dispatch note' });
      check(dispatchCorrection.status === 200, 'dispatch corrections remain available after completion', `HTTP ${dispatchCorrection.status}`);
      const dispatchDelete = await owner('DELETE', `/api/dispatches/${encodeURIComponent(dispatch.json.id)}`);
      check(dispatchDelete.status === 200, 'dispatch removal remains under the separate delete permission', `HTTP ${dispatchDelete.status}`);
    }
  }

  console.log('final approval is the sales owner act, not every sales colleague');
  {
    const salesSub = await userSub('sales@test.local');
    const made = await owner('POST', '/api/orders', {
      customer: 'Sales Owner Approval Co', conf_date: '2026-11-27', mt: 1, design_ready: 'no', owner_sub: salesSub,
    });
    const ownId = made.json.id;
    check(Boolean(ownId && salesSub), 'a completed-order fixture owned by Sales Rep exists', ownId || 'no id');
    for (const stage of ['des', 'apr', 'mat', 'pf', 'qc', 'dsp']) {
      const done = await owner('POST', `/api/orders/${encodeURIComponent(ownId)}/stages/${stage}`,
        { date: '2026-11-28', force: true });
      check(done.status === 200, `${stage} can be completed for the sales-owner fixture`, `HTTP ${done.status}`);
    }
    const stranger = await api('design1')('POST', `/api/orders/${encodeURIComponent(ownId)}/approval`, { decision: 'approve' });
    check(stranger.status === 403,
      'a colleague who is not the sales owner cannot give final approval',
      `HTTP ${stranger.status} ${stranger.json.error || ''}`);
    const own = await api('sales')('POST', `/api/orders/${encodeURIComponent(ownId)}/approval`, { decision: 'approve' });
    check(own.status === 200, 'the sales owner gives final approval on their own order', `HTTP ${own.status}`);
  }

  console.log('cancelled orders are terminal too, while their record corrections remain available');
  {
    const made = await owner('POST', '/api/orders', {
      customer: 'Cancelled Workflow Co', conf_date: '2026-11-27', mt: 1, status: 'cancelled',
    });
    const cancelledId = made.json.id;
    check(Boolean(cancelledId), 'a cancelled-order fixture is created', cancelledId || 'no id');
    const expectClosed = (label, result) => check(result.status === 409 && result.json.error === 'order_closed',
      `${label} is rejected on a cancelled order`, `HTTP ${result.status} ${result.json.error || ''}`);
    expectClosed('stage completion', await owner('POST', `/api/orders/${encodeURIComponent(cancelledId)}/stages/des`, { date: '2026-11-28' }));
    expectClosed('final approval', await owner('POST', `/api/orders/${encodeURIComponent(cancelledId)}/approval`, { decision: 'approve' }));
    expectClosed('bulk assignment', await owner('POST', '/api/orders/bulk', {
      ids: [cancelledId], action: 'assign', stage: 'des', sub: design1,
    }));
    expectClosed('direct status reopen', await owner('PATCH', `/api/orders/${encodeURIComponent(cancelledId)}`, { status: 'open' }));
    expectClosed('bulk status reopen', await owner('POST', '/api/orders/bulk', { ids: [cancelledId], action: 'status', value: 'open' }));
    expectClosed('AI status reopen', await owner('POST', '/api/ai/act', {
      act: 'update_order', params: { id: cancelledId, status: 'open' },
    }));
    const correction = await owner('PATCH', `/api/orders/${encodeURIComponent(cancelledId)}`, { remarks: 'Cancelled-file correction' });
    check(correction.status === 200, 'cancelled orders still accept non-workflow record corrections', `HTTP ${correction.status}`);
    const deletion = await owner('DELETE', `/api/orders/${encodeURIComponent(cancelledId)}`);
    check(deletion.status === 200, 'terminal order removal remains under the separate delete permission', `HTTP ${deletion.status}`);
  }

  console.log('the two Design ticks are separate');
  {
    const boot = (await owner('GET', '/api/bootstrap')).json;
    const actions = boot.settings.access.editor || [];
    check(actions.includes('apr'), 'Design approval is a tick of its own');
    check(actions.includes('das'), 'so is Design reassign');
    const me = (boot.users || []).find((u) => u.email === 'tl@test.local') || {};
    check(me.das !== false, 'and the TL holds them');
  }
} catch (e) {
  failed += 1;
  console.error('  FAIL ' + (e && e.message ? e.message : String(e)));
} finally {
  if (server) stopTree(server);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
