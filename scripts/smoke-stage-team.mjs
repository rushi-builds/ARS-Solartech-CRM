/**
 * The team on a stage, the designers picked at intake, and the offer of work.
 *
 * Three things this guards, all of them things a real plant does every day:
 *
 *   · two or three people share a step, and the row says so
 *   · the designers are chosen when the order is taken, not later by asking
 *   · somebody who is not on the step asks for it instead of writing their own
 *     name onto it, and the offer waits until it is answered
 *
 * It is drawn from the same functions the drawer and the form call, so a
 * regression in the markup fails here before it reaches a phone on the shop
 * floor.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8') + readFileSync('src/routes-identity.ts', 'utf8');
const snapshotSrc = readFileSync('src/snapshot.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const result = window.eval(`(() => {
  const original = cap;
  // A Design worker can work the stage; this account does not hold the separate
  // Design-reassign delegation tick.
  cap = (key) => key === 'des' || key === 'order';
  S.d = {
    me: { sub: 'om', role: 'editor', dept: 'Design' },
    today: '2026-12-03',
    deptPeople: [
      { dept: 'Design', sub: 'om', name: 'Om Tale', account: true, active: true, role: 'editor' },
      { dept: 'Design', sub: 'pratham', name: 'Pratham Tauta', account: true, active: true, role: 'editor' },
      { dept: 'Purchase', sub: 'vp', name: 'Vishal Patil', account: true, active: true, role: 'editor' },
    ],
    meta: { stages: [{ key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' }] },
    stageRequests: [],
  };
  const stage = { key: 'des', no: 1, actual: 'Design done', label: 'Design & BOM', dept: 'Design' };

  // One person on the step, and the drawer opened by somebody who is not them.
  const order = {
    id: 'ARS-2627-009',
    a: {},
    asg: { des: { sub: 'om', name: 'Om Tale', all: [{ sub: 'om', name: 'Om Tale' }] } },
    verif: {},
    live: { stageNo: 1, rag: 'GREEN' },
  };
  const mine = stagePickHtml(order, stage, stageTeam(stage), order.asg.des);

  // Same step, now with a second name on it.
  order.asg.des.all.push({ sub: 'pratham', name: 'Pratham Tauta' });
  const shared = stagePickHtml(order, stage, stageTeam(stage), order.asg.des);

  // An offer of work waiting on an answer.
  S.d.stageRequests = [{ id: 'r1', order_id: 'ARS-2627-009', stage: 'des', to_sub: 'pratham', to_name: 'Pratham Tauta', kind: 'transfer', status: 'pending' }];
  const waiting = stagePickHtml(order, stage, stageTeam(stage), order.asg.des);
  S.d.stageRequests = [];

  // Somebody from another department, on a step that is not theirs.
  S.d.me = { sub: 'vp', role: 'editor', dept: 'Purchase' };
  const foreign = stagePickHtml(
    { ...order, asg: {} },
    stage,
    stageTeam(stage),
    {},
  );

  // The intake chips, inside a real form so the hidden field is the one the
  // submit would send.
  const formHtml = designersField({ asg: { des: { all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } } });
  const holder = document.createElement('div');
  holder.innerHTML = '<form>' + formHtml + '</form>';
  document.body.appendChild(holder);
  const realForm = holder.querySelector('form');
  const chip = realForm.querySelector('[data-act="designer-toggle"][data-sub="om"]');
  const before = pickedDesigners(realForm);
  // The handler itself, not a synthetic click: jsdom's event dispatch here wakes
  // the page's own timers and the test then never exits.
  ACTIONS['designer-toggle'](chip);
  const after = pickedDesigners(realForm);

  // An Owner given Purchase as a second department, an Admin in Purchase, and
  // an Owner with no Purchase department at all.
  S.d.deptPeople.push(
    { dept: 'Store', depts: ['Store', 'Purchase'], sub: 'amol', name: 'Amol Owner', account: true, active: true, role: 'owner' },
    { dept: 'Purchase', sub: 'tushar', name: 'Tushar Admin', account: true, active: true, role: 'admin' },
    { dept: 'Sales', sub: 'boss', name: 'Boss Owner', account: true, active: true, role: 'owner' },
  );
  const purchaseTeam = stageTeam({ key: 'mat', dept: 'Purchase' }).map((p) => p.sub);

  // The assign list's quiet warning: idle for days, or never opened it at all.
  // Somebody online right now is not idle, whatever their last sign-in says.
  S.d.deptPeople.push(
    { dept: 'Purchase', sub: 'idle-buyer', name: 'Idle Buyer', account: true, active: true, role: 'editor', idle: 3 },
    { dept: 'Purchase', sub: 'new-joiner', name: 'New Joiner', account: true, active: true, role: 'editor', never: true },
  );
  const matStage = { key: 'mat', dept: 'Purchase' };
  const idlePick = stagePickHtml({ id: 'ARS-2627-010', asg: {} }, matStage, stageTeam(matStage), {});
  const hereBefore = (LIVE.here || []).slice();
  LIVE.here = [{ sub: 'idle-buyer', away: false }];
  const idlePickOnline = stagePickHtml({ id: 'ARS-2627-010', asg: {} }, matStage, stageTeam(matStage), {});
  LIVE.here = hereBefore;

  cap = original;
  return { mine, shared, waiting, foreign, form: formHtml, before, after, chipOn: chip.classList.contains('on'), purchaseTeam, idlePick, idlePickOnline };
})()`);

const problems = [];
const parse = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};

/* ── two or three people on one step ─────────────────────────── */
const mine = parse(result.mine);
const mineBtn = mine.querySelector('.pick-btn');
if (!/Om Tale/.test(mineBtn?.textContent || '')) problems.push('a single name is not shown on the picker');
if (/\+\d/.test(mineBtn?.textContent || '')) problems.push('a single name claims there are more people');
const mineOpts = Array.from(mine.querySelectorAll('.pick-opt'));
if (mineOpts.length !== 3) problems.push('menu should offer clear + 2 designers, got ' + mineOpts.length);
const shared = parse(result.shared);
const sharedBtn = shared.querySelector('.pick-btn');
// One line, whatever the team: the first name, then how many more are on it.
// Both names are still there - on the field's title and in the open menu - but
// the box itself never changes shape.
if (!/Om Tale/.test(sharedBtn?.textContent || '')) {
  problems.push('a shared step does not name the person on it ("' + (sharedBtn?.textContent || '').trim() + '")');
}
if (!/\+1/.test(sharedBtn?.textContent || '')) problems.push('a shared step does not count the second person');
if (!/Om Tale, Pratham Tauta/.test(sharedBtn.getAttribute('title') || '')) problems.push('the picker does not name both people');
const on = Array.from(shared.querySelectorAll('.pick-opt')).filter((o) => o.getAttribute('aria-selected') === 'true');
if (on.length !== 2) problems.push('both people on the step are not shown as on it (' + on.length + ')');
const clear = Array.from(shared.querySelectorAll('.pick-opt')).find((o) => o.dataset.clear === '1');
if (!clear) problems.push('there is no way to clear the step');
if (!/assign-toggle/.test(shared.innerHTML)) problems.push('the picker does not tick names');

/* ── an offer waiting on an answer ───────────────────────────── */
const waiting = parse(result.waiting);
if (!/waiting: Pratham/.test(waiting.textContent || '')) problems.push('a pending request is not shown on the step');
if (!/Pratham Tauta/.test(waiting.querySelector('.pick-waiting')?.getAttribute('title') || '')) problems.push('the waiting line does not name who was asked');

/* ── asking instead of assigning ─────────────────────────────── */
const foreign = parse(result.foreign);
if (!/stage-request/.test(foreign.innerHTML)) problems.push('somebody outside the step cannot ask for it');
if (/assign-toggle/.test(foreign.innerHTML)) problems.push('somebody outside the step can still put a name on it');
if (!/stage-request/.test(foreign.innerHTML)) problems.push('there is no request action at all');

/* ── the designers picked at intake ──────────────────────────── */
const form = parse(result.form);
const chips = Array.from(form.querySelectorAll('.chip-pick'));
if (chips.length !== 2) problems.push('the form should list the 2 designers, got ' + chips.length);
const hidden = form.querySelector('[name="designers_pick"]');
if (!hidden) problems.push('the form has no field to carry the picked designers');
else {
  let v = [];
  try { v = JSON.parse(hidden.value || '[]'); } catch { v = []; }
  if (JSON.stringify(v) !== JSON.stringify(['pratham'])) problems.push('the form does not start with the saved designers (' + hidden.value + ')');
}
if (!chips.some((c) => c.classList.contains('on'))) problems.push('the saved designer is not ticked');
if (!/design_ready/.test(source)) problems.push('the form no longer asks whether the design is ready');
// Ticking a chip has to reach the field the form sends, or the choice is lost.
if (JSON.stringify(result.before) !== JSON.stringify(['pratham'])) problems.push('the form starts with the wrong designers (' + JSON.stringify(result.before) + ')');
if (JSON.stringify(result.after) !== JSON.stringify(['pratham', 'om'])) problems.push('ticking a designer does not reach the form (' + JSON.stringify(result.after) + ')');
if (!result.chipOn) problems.push('the ticked chip does not look ticked');

/* ── an Owner/Admin given the floor is offered its work ──────── */
const purchaseTeam = result.purchaseTeam || [];
if (!purchaseTeam.includes('amol')) problems.push('an Owner given Purchase as a second department is kept out of the Purchase assign list');
if (!purchaseTeam.includes('tushar')) problems.push('an Admin in Purchase is kept out of the Purchase assign list');
if (purchaseTeam.includes('boss')) problems.push('an Owner with no Purchase department is offered Purchase work');
if (!purchaseTeam.includes('vp')) problems.push('the ordinary Purchase editor dropped out of the Purchase assign list');
if (/role === 'owner' \|\| role === 'admin' \|\| role === 'superadmin'/.test(worker)) problems.push('the server still refuses an Owner/Admin assignee by role');

/* ── the idle warning in the assign list ─────────────────────── */
const pickRow = (html, sub) => (String(html || '').match(new RegExp(`data-sub="${sub}"[\\s\\S]*?</button>`)) || [''])[0];
const idleRow = pickRow(result.idlePick, 'idle-buyer');
if (!/pick-idle/.test(idleRow) || !/3d inactive/.test(idleRow) || !/Has not opened the dashboard for 3 days/.test(idleRow)) {
  problems.push('a buyer idle 3 days is offered without the inactive warning');
}
const neverRow = pickRow(result.idlePick, 'new-joiner');
if (!/pick-idle/.test(neverRow) || !/never opened/.test(neverRow) || !/never opened the dashboard/.test(neverRow)) {
  problems.push('somebody who never opened the dashboard is offered without a warning');
}
if (/pick-idle/.test(pickRow(result.idlePick, 'vp'))) problems.push('a buyer active today carries an idle warning');
if (/pick-idle/.test(pickRow(result.idlePickOnline, 'idle-buyer'))) problems.push('somebody online right now still carries the idle warning');
if (!/listActivityDays/.test(snapshotSrc)) problems.push('the server never works out who has been idle');

/* ── the server side of the same promise ─────────────────────── */
if (!/app\.post\('\/api\/stage-requests\/:id\/accept'/.test(worker)) problems.push('there is no accept route');
if (!/app\.post\('\/api\/stage-requests\/:id\/decline'/.test(worker)) problems.push('there is no decline route');
if (!/stages\/:stage\/request'/.test(worker)) problems.push('there is no route to ask for work');
if (!/openSalesHandover/.test(worker)) problems.push('sales handover is not marked done on create');
if (!/seedStageTeam/.test(worker)) problems.push('the intake designers are not put on the Design step');
if (!/assigned_list/.test(schema)) problems.push('the schema has no place for the team on a step');
if (!/stage_requests/.test(schema)) problems.push('the schema has no place for work requests');

if (problems.length) {
  console.error('FAIL - stage team smoke test:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
dom.window.close();
console.log('ok - a step carries a team, intake carries designers, and work is offered not imposed');
