/**
 * The Design desk.
 *
 * The design department's own page, and the thing it must never do: become a
 * second copy of the stage table. A designer sees what is on their desk, what is
 * in the pool and an Accept button; the TL sees the queue, the load on each
 * designer, and the picker on every row. Both views are drawn by the same
 * function from the same order data, so these checks are about the two sides of
 * that one page.
 *
 * It also pins the wiring that is easy to forget: a page is four places in the
 * app (VIEWS, the render table, the nav, the hash fallback) plus the access tick
 * and the server's page list. A missing one is a tab that silently bounces back
 * to the dashboard.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const plan = readFileSync('src/plan.ts', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');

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
  const stage = { key: 'des', no: 1, actual: 'Designer', label: 'Design & BOM', dept: 'Design' };
  const approvalStage = { key: 'apr', no: 2, actual: 'Design TL', label: 'Design approval', dept: 'Design' };
  const orders = [
    // Nothing decided yet, nobody on it: the pool.
    { id: 'ARS-2627-009', customer: 'Kirloskar Oil', status: 'open', kwp: 120.5, mt: 4.2,
      priority: 'Normal', a: {}, apr: {}, asg: {},
      live: { stageNo: 1, countdown: { des: 3 }, plan: { des: '2026-12-06' } } },
    // Drawn, with a name: mine.
    { id: 'ARS-2627-011', customer: 'Bharat Forge', status: 'open', kwp: 250, mt: 9,
      priority: 'High', a: {}, apr: {}, asg: { des: { sub: 'om', name: 'Om Tale', all: [{ sub: 'om', name: 'Om Tale' }] } },
      live: { stageNo: 1, countdown: { des: -2 }, plan: { des: '2026-12-01' } } },
    // MF Drawing is ready for the TL. The TDS is separately waiting on Sales;
    // Design must show only the MF Drawing decision on this queue.
    { id: 'ARS-2627-012', customer: 'Tata Motors', status: 'open', kwp: 90, mt: 3, files: 3,
      priority: 'Normal', a: { des: '2026-12-01' }, apr: {}, tds_state: 'sales', design_ready: 'yes',
      asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } },
      live: { stageNo: 2, countdown: { des: null }, plan: { des: '2026-12-01' } } },
    // Sent back to Pratham: the TL can approve, but the named recipient owns this rework.
    { id: 'ARS-2627-013', customer: 'Cummins', status: 'open', kwp: 60, mt: 2,
      priority: 'Normal', a: { des: '2026-11-28', apr: '2026-11-30' },
      apr: { des: { state: 'changes', note: 'Panel layout does not match the SLD - fix row 2 and the earthing', by: 'office-tl', to: 'pratham', at: '2026-12-02T09:10:00Z' } },
      asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } },
      live: { stageNo: 2, countdown: { des: null }, plan: { des: '2026-11-28' } } },
    // A second request is for Om; a Design TL looking at Changes needed must not see it.
    { id: 'ARS-2627-014', customer: 'Larsen & Toubro', status: 'open', kwp: 75, mt: 2.5,
      priority: 'Normal', a: { des: '2026-11-29' },
      apr: { apr: { state: 'changes', note: 'Move the inverter clearance by 50 mm', by: 'office-tl', to: 'om', at: '2026-12-02T10:15:00Z' } },
      asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } },
      live: { stageNo: 2, countdown: { des: null }, plan: { des: '2026-11-29' } } },
    // TL-approved Design: the terminal work item is the MF Drawing approval.
    { id: 'ARS-2627-015', customer: 'Green Energy Co', status: 'open', kwp: 45, mt: 1.5,
      priority: 'Normal', a: { des: '2026-12-01', apr: '2026-12-02' }, tds_state: 'passed', tds_revision: 2,
      apr: { apr: { state: 'approved', by: 'office-tl', at: '2026-12-02T11:00:00Z' } },
      asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } },
      live: { stageNo: 2, countdown: { des: null }, plan: { des: '2026-12-01' } } },
  ];
  const people = [
    { dept: 'Design', sub: 'om', name: 'Om Tale', account: true, active: true, role: 'editor' },
    { dept: 'Design', sub: 'pratham', name: 'Pratham Tauta', account: true, active: true, role: 'editor' },
    { dept: 'Purchase', sub: 'vp', name: 'Vishal Patil', account: true, active: true, role: 'editor' },
  ];
  const boot = (me, caps) => {
    S.d = { me, today: '2026-12-03', deptPeople: people, orders, stageRequests: [],
      meta: { stages: [stage, approvalStage] } };
    S.designTab = null;
    S.designAllTab = 'open';
    cap = (k) => caps.includes(k);
  };
  const original = cap;

  // The desk opens on the pool, so that is the first thing drawn for anybody.
  boot({ sub: 'om', role: 'editor', dept: 'Design' }, ['des']);
  const designer = viewDesign();
  S.designTab = 'pool';
  const designerPool = viewDesign();
  S.designTab = 'mine';
  const designerMine = viewDesign();

  boot({ sub: 'pratham', role: 'editor', dept: 'Design' }, ['apr', 'das']);
  const tl = viewDesign();
  S.designTab = 'all';
  S.designAllTab = 'open';
  const tlAll = viewDesign();
  S.designAllTab = 'completed';
  const tlAllCompleted = viewDesign();
  S.designTab = 'approve';
  const tlQueue = viewDesign();
  S.designTab = 'changes';
  const tlChanges = viewDesign();
  boot({ sub: 'om', role: 'editor', dept: 'Design' }, ['des']);
  S.designTab = 'changes';
  const omChanges = viewDesign();

  // A Purchase manager with the scoped Design reassign tick can delegate Design
  // work from that department, but cannot accept the work as a Design member.
  // What the sidebar counts: the queue for a TL, his own drawings for a
  // designer. A badge on a page you cannot act on is a red dot that never goes.
  boot({ sub: 'om', role: 'editor', dept: 'Design' }, ['des']);
  const badge = { designer: designBadge() };
  boot({ sub: 'pratham', role: 'editor', dept: 'Design' }, ['apr', 'das']);
  badge.tl = designBadge();
  badge.queueLength = (viewDesign().match(/data-tab="approve"/g) || []).length;
  // "Late only" is a switch on the list in front of you.
  S.designTab = 'all';
  S.designLate = true;
  const tlLate = viewDesign();
  S.designLate = false;

  boot({ sub: 'vp', role: 'editor', dept: 'Purchase' }, ['apr', 'das']);
  const foreign = viewDesign();

  // The tab is a tick, and then a floor: the tick alone must not put a design
  // desk in front of Sales, and unticking must close it for the designers too.
  cap = original;
  const gate = (role, dept, capsMap) => {
    S.d = { me: { sub: 'x', role, dept }, capabilities: capsMap };
    return canPage('design');
  };
  const gates = {
    sales: gate('editor', 'Sales', { page_design: true, des: false, apr: false, das: false }),
    designer: gate('editor', 'Design', { page_design: true, des: true }),
    tl: gate('editor', 'Design', { page_design: true, das: true }),
    noTick: gate('editor', 'Design', { page_design: false, des: true }),
    owner: gate('owner', 'Management', { page_design: true }),
  };
  // A TL who ticks rows gets the toolbar that turns a morning's drawings into
  // one decision.
  boot({ sub: 'pratham', role: 'editor', dept: 'Design' }, ['apr', 'das']);
  S.designTab = 'all';
  S.dsgPicked = new Set(['ARS-2627-009', 'ARS-2627-011']);
  const tlBulk = viewDesign();
  S.dsgPicked = new Set();
  boot({ sub: 'om', role: 'editor', dept: 'Design' }, ['des']);
  S.designTab = 'all';
  const designerAll = designTabOrPool();
  function designTabOrPool() { S.designTab = 'pool'; return viewDesign(); }

  // A manager whose primary floor is Management keeps the TL's desk controls
  // when Access Control gives them only the Design-reassign capability.
  boot({ sub: 'office-tl', role: 'manager', dept: 'Management' }, ['page_design', 'das']);
  S.designTab = 'all';
  const crossDeptTl = viewDesign();
  boot({ sub: 'owner', role: 'owner', dept: 'Management' }, ['des', 'apr', 'hold']);
  S.designTab = 'approve';
  const fullQueue = viewDesign();
  boot({ sub: 'owner', role: 'owner', dept: 'Management' }, ['des', 'apr', 'das']);
  S.designTab = 'all';
  S.designAllTab = 'completed';
  const fullAll = viewDesign();

  // A nested click normalizes the retired parent-tab value; otherwise an old
  // done selection would force Completed again after the user chose Open.
  const savedRenderForLegacyTab = render;
  render = () => {};
  S.designTab = 'done';
  S.designAllTab = 'open';
  const designLegacyDone = viewDesign();
  ACTIONS['all-tab']({ dataset: { view: 'design', tab: 'open' } });
  const designLegacyOpen = viewDesign();
  const designLegacyParent = S.designTab;
  render = savedRenderForLegacyTab;

  // Decision feedback replaces only the chooser label and expires on the same
  // short window as the TDS response row.
  boot({ sub: 'owner', role: 'owner', dept: 'Management' }, ['des', 'apr', 'hold']);
  S.designTab = 'approve';
  const feedbackKey = stageActionFeedbackKey('ARS-2627-012', 'apr');
  S.actionFeedback = { [feedbackKey]: { label: 'Approved', tone: 'ok', icon: 'check', at: Date.now() } };
  const chooserFeedback = viewDesign();
  S.actionFeedback[feedbackKey].at = Date.now() - 15001;
  const expiredChooserFeedback = viewDesign();

  // Closed work can remain in the combined record even when Design was only
  // partly complete; it must not retain the independent assignment picker.
  const closedPartialOrder = { ...orders[0], id: 'ARS-2627-016', status: 'closed',
    a: { des: '2026-12-01' }, apr: {},
    asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } } };
  boot({ sub: 'office-tl', role: 'manager', dept: 'Management' }, ['page_design', 'das']);
  S.d.orders = [closedPartialOrder];
  S.designTab = 'all';
  S.designAllTab = 'completed';
  const closedPartial = viewDesign();
  const cancelledPartialOrder = { ...closedPartialOrder, id: 'ARS-2627-017', status: 'cancelled' };
  S.d.orders = [cancelledPartialOrder];
  const cancelledPartial = viewDesign();
  const cancelledIncompleteOrder = { ...cancelledPartialOrder, a: {} };
  S.d.orders = [cancelledIncompleteOrder];
  cap = (key) => key === 'des';
  const terminalBadge = designBadge();

  // Record corrections remain available in the order editor, but a terminal
  // order must not be offered the Design intake fields again.
  const savedModal = modal;
  let terminalEdit = null;
  modal = (spec) => { terminalEdit = spec; };
  S.d = {
    me: { sub: 'owner', role: 'owner' }, capabilities: { order: true },
    settings: { dur: { des: 7, pro: 7, prd: 7 }, tight: 3 },
    users: [], deptPeople: [], orders: [closedPartialOrder],
  };
  cap = (key) => key === 'order';
  orderModal({ ...closedPartialOrder, created_by: 'owner', design_ready: 'yes' });
  const terminalEditBody = terminalEdit?.body || '';
  modal = savedModal;

  const notifList = document.createElement('div');
  notifList.id = 'notifList';
  document.body.appendChild(notifList);
  const closedNotifOrder = { ...closedPartialOrder, status: 'closed', live: { rag: 'CLOSED', plan: {} }, asg: { des: { sub: 'owner', all: [{ sub: 'owner' }] } } };
  const cancelledNotifOrder = { ...cancelledPartialOrder, live: { rag: 'CLOSED', plan: {} }, asg: { des: { sub: 'owner', all: [{ sub: 'owner' }] } } };
  S.d = {
    me: { sub: 'owner', role: 'owner' }, today: '2026-12-03', capabilities: { approve: true },
    orders: [closedNotifOrder, cancelledNotifOrder],
    stageRequests: [
      { id: 'req-closed', order_id: closedNotifOrder.id, stage: 'des', to_sub: 'owner', status: 'pending' },
      { id: 'req-cancelled', order_id: cancelledNotifOrder.id, stage: 'des', to_sub: 'owner', status: 'pending' },
    ],
    meta: { stages: [stage] }, dashboard: { kpis: {}, attention: [] },
    accessRequests: [], alerts: [], notifications: [], escalations: [],
  };
  cap = (key) => key === 'approve';
  renderNotifs();
  const terminalNotifs = notifList.innerHTML;
  const completedApprovalOrder = {
    ...closedNotifOrder, id: 'ARS-2627-018', status: 'open', approval: 'pending',
    a: { sal: '2026-11-20', des: '2026-11-21', apr: '2026-11-22', mat: '2026-11-23',
      pf: '2026-11-24', qc: '2026-11-25', dsp: '2026-11-26' },
  };
  S.d.orders = [closedNotifOrder, cancelledNotifOrder, completedApprovalOrder];
  S.d.stageRequests = [
    { id: 'req-closed', order_id: closedNotifOrder.id, stage: 'des', to_sub: 'owner', status: 'pending' },
    { id: 'req-cancelled', order_id: cancelledNotifOrder.id, stage: 'des', to_sub: 'owner', status: 'pending' },
    { id: 'req-complete', order_id: completedApprovalOrder.id, stage: 'des', to_sub: 'owner', status: 'pending' },
  ];
  renderNotifs();
  const completeApprovalNotifs = notifList.innerHTML;
  S.d.orders = [{ ...completedApprovalOrder, approval: 'approved' }];
  S.d.stageRequests = [];
  renderNotifs();
  const approvedNotifs = notifList.innerHTML;
  notifList.remove();
  return { designer, designerPool, designerMine, tl, tlAll, tlAllCompleted, tlQueue, tlChanges, omChanges, foreign, gates, badge,
    tlLate, tlBulk, designerAll, crossDeptTl, fullQueue, fullAll, designLegacyDone, designLegacyOpen, designLegacyParent,
    chooserFeedback, expiredChooserFeedback,
    closedPartial, cancelledPartial, terminalBadge, terminalEditBody, terminalNotifs,
    completeApprovalNotifs, approvedNotifs };
})()`);

const problems = [];
const parse = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};

/* ── the designer's side ─────────────────────────────────────── */
const me = parse(result.designerMine);
const text = me.textContent || '';
if (!/My work/.test(text)) problems.push('the desk has no "My work" tab');
// The pool order is his to take, and taking it is one button - not a menu.
// What he is asked to see on his own work: days, kWp, weight, and the plan.
if (!/ARS-2627-011/.test(text)) problems.push('a drawing on the designer does not appear on his desk');
if (!/250 kWp/.test(text)) problems.push('a drawing does not show its kWp');
if (!/9 MT/.test(text)) problems.push('a drawing does not show its weight');
if (!/2d late/.test(text)) problems.push('a drawing past its date does not say by how much');
// Dates are read, not decoded: "01 Dec 26", the same shape as the stage table.
if (!/01 Dec 26/.test(text)) problems.push('a drawing does not show its planned date');
// A drawing already with somebody else is not his to take.
if (me.querySelector('[data-act="stage-claim"][data-id="ARS-2627-011"]')) {
  problems.push('a drawing already with a designer can still be accepted by somebody else');
}

/* ── the pool ────────────────────────────────────────────────── */
const pool = parse(result.designerPool);
const poolText = pool.textContent || '';
const take = pool.querySelector('[data-act="stage-claim"][data-stage="des"][data-id="ARS-2627-009"]');
if (!take) problems.push('a drawing in the pool has no Accept button');
else if (!/Accept/.test(take.textContent || '')) problems.push('the button on a pool drawing does not say Accept');
if (!/120\.5 kWp/.test(poolText)) problems.push('a pool drawing does not show its kWp');
if (!/4\.2 MT/.test(poolText)) problems.push('a pool drawing does not show its weight');
if (!/3d left/.test(poolText)) problems.push('a pool drawing does not say how long is left');
if (!/06 Dec 26/.test(poolText)) problems.push('a pool drawing does not show its planned date');
// A designer without the reassign tick takes work, he does not hand it out.
if (/assign-toggle/.test(result.designerPool)) {
  problems.push('a designer without Design reassign can put a name on somebody else');
}
// The ordering the floor asked for: the pool, then your own work, then the
// queue. It is the order of the cards above the list as well.
const designerTabs = Array.from(pool.querySelectorAll('.set-tabs .set-tab')).map((b) => b.getAttribute('data-tab'));
if (designerTabs.join(',') !== 'pool,mine,changes') problems.push('the designer tabs are out of order: ' + designerTabs.join(','));
if (!pool.querySelector('[data-act="dsg-tab"][data-tab="pool"][aria-selected="true"]')) {
  problems.push('the desk does not open on Open orders');
}
// A card that carries a number opens the list it counts.
const cardTabs = Array.from(pool.querySelectorAll('.dsg-kpi')).map((b) => b.getAttribute('data-tab'));
if (cardTabs.join(',') !== 'mine,pool,mine,changes') problems.push('the cards do not open their own list: ' + cardTabs.join(','));
if (!pool.querySelectorAll('.dsg-kpi[data-act="dsg-tab"]').length) problems.push('the cards are not clickable');
// One way only. Pressing a tab is how the list is chosen, and the tab says so;
// a card that lights up to agree points at a second "you are here".
if (pool.querySelector('.dsg-kpi[aria-current]')) problems.push('a desk card marks itself as the list you are on');
if (styles.includes('.dsg-kpi[aria-current')) problems.push('a desk card lights up when a tab is pressed');

/* ── the TL's side ───────────────────────────────────────────── */
const tl = parse(result.tl);
const tlText = tl.textContent || '';
if (!/Approvals/.test(tlText)) problems.push('the TL has no approval queue tab');
if (!/Awaiting approval/.test(tlText)) problems.push('the TL is not shown what is waiting on them');
if (!/All/.test(tlText) || /All Completed/.test(tlText)) problems.push('the TL does not have the new All view label');
const tabs = Array.from(tl.querySelectorAll('.set-tab[data-act="dsg-tab"]')).map((b) => b.getAttribute('data-tab'));
if (tabs.join(',') !== 'pool,mine,submitted,approve,changes,all') problems.push('the TL tabs are wrong: ' + tabs.join(','));
if (tabs.includes('done')) problems.push('Completed still has a separate main tab instead of nesting under All');
// Open orders first, and the desk opens there - the pool is what a TL looks at
// before he starts handing work out.
if (!tl.querySelector('[data-act="dsg-tab"][data-tab="pool"][aria-selected="true"]')) {
  problems.push('the TL does not land on Open orders');
}
// The TL may put a name on a pool drawing, and - because he draws too - he may
// take one himself with the same Accept everybody else gets.
if (!/assign-toggle/.test(result.tl)) problems.push('the TL cannot assign from Open orders');
if (!/Assign to/.test(result.tl)) problems.push('the pool picker does not say Assign to');
if (!/stage-claim[^>]*data-id="ARS-2627-009"/.test(result.tl)) problems.push('the TL cannot accept a drawing himself');
// The scoped tick authorizes delegation cross-department, but does not make the
// manager eligible to accept a Design job themselves.
if (!/assign-toggle/.test(result.foreign)) problems.push('a cross-department Design delegate cannot assign a Design member');
if (/stage-claim/.test(result.foreign)) problems.push('a cross-department Design delegate can accept work as a Design member');
if (/data-sub="vp"/.test(result.foreign)) problems.push('the Purchase manager appears in Design assignee choices');
const crossDeptTl = parse(result.crossDeptTl);
if (!crossDeptTl.querySelector('.dsg-check')) problems.push('a Management Design TL cannot select drawings on the Design desk');
if (!/assign-toggle/.test(result.crossDeptTl)) problems.push('a Management Design TL cannot assign from the Design desk');
if (!crossDeptTl.querySelector('.pick-opt[data-sub="om"]')) problems.push('the Management Design TL cannot choose an active Design member');
if (crossDeptTl.querySelector('.pick-opt[data-sub="vp"]')) problems.push('the cross-department Design TL is offered a Purchase member');
if (/stage-claim/.test(result.crossDeptTl)) problems.push('a cross-department Design TL can accept work despite lacking Design membership');
const tlAll = parse(result.tlAll);
if (!/With the designers/.test(tlAll.textContent || '')) problems.push('All / Open does not show the load');
if (!/Pratham Tauta/.test(tlAll.textContent || '')) problems.push('the load list does not name the designers');
if (!/ARS-2627-012/.test(tlAll.textContent || '')) problems.push('approval-waiting Design is not kept in All / Open');
if (!/ARS-2627-013/.test(tlAll.textContent || '') || !/ARS-2627-014/.test(tlAll.textContent || '')) {
  problems.push('Changes-needed drawings are not kept in All / Open');
}
if (/ARS-2627-015/.test(tlAll.textContent || '')) problems.push('TL-approved Design appears in All / Open');
const designAllCount = Number(tlAll.querySelector('.dsg-head [data-tab="all"] .tab-n')?.textContent || 0);
const designOpenCount = Number(tlAll.querySelector('.dsg-all-tabs [data-tab="open"] .tab-n')?.textContent || 0);
const designCompletedCount = Number(tlAll.querySelector('.dsg-all-tabs [data-tab="completed"] .tab-n')?.textContent || 0);
if (designAllCount !== designOpenCount + designCompletedCount) problems.push('Design All count does not reconcile with Open and Completed');
const designLegacyDone = parse(result.designLegacyDone);
if (designLegacyDone.querySelector('.dsg-all-tabs [data-tab="completed"]')?.getAttribute('aria-selected') !== 'true'
  || !/ARS-2627-015/.test(designLegacyDone.textContent || '')) {
  problems.push('the legacy Design done value does not open All / Completed');
}
const designLegacyOpen = parse(result.designLegacyOpen);
if (result.designLegacyParent !== 'all'
  || designLegacyOpen.querySelector('.dsg-all-tabs [data-tab="open"]')?.getAttribute('aria-selected') !== 'true'
  || !/ARS-2627-009/.test(designLegacyOpen.textContent || '')
  || /ARS-2627-015/.test(designLegacyOpen.textContent || '')) {
  problems.push('a Design Open click cannot escape legacy All / Completed state');
}
const tlAllDone = parse(result.tlAllCompleted);
if (!/ARS-2627-015/.test(tlAllDone.textContent || '')) problems.push('TL-approved Design is missing from All / Completed');
if (/ARS-2627-009|ARS-2627-012|ARS-2627-013|ARS-2627-014/.test(tlAllDone.textContent || '')) {
  problems.push('unfinished Design appears in All / Completed');
}
if (tlAllDone.querySelector('[data-act="assign-toggle"], [data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"]')) {
  problems.push('All / Completed Design exposes assignment or ordinary workflow actions');
}
// On every drawing, the names are his to move in the open queue.
if (!/assign-toggle/.test(result.tlAll)) problems.push('the TL cannot move a drawing between designers');
// The queue is a decision: approve it, or send it back with the points.
const queue = parse(result.tlQueue).querySelector('.dsg-list');
if (!queue) problems.push('the approval queue is empty for the TL');
else {
  if (!queue.querySelector('[data-act="stage-set"][data-stage="apr"]')) problems.push('a drawing waiting on the TL has no Approve button');
  if (!queue.querySelector('[data-act="stage-changes"][data-stage="apr"]')) problems.push('a drawing waiting on the TL cannot be sent back');
  if (!/With the TL/.test(queue.textContent || '')) problems.push('the queue does not say the drawing is with the TL');
  if (!/MF Drawing/.test(queue.textContent || '')) problems.push('the TL approval row does not identify MF Drawing');
  if (/TDS & BOM/.test(queue.textContent || '')) problems.push('the TL approval row also shows the Sales-owned TDS & BOM part');
  // The name of the person who drew it lives in the line above, because the
  // right-hand side of a queue row is the decision.
  if (!/Pratham/.test(queue.textContent || '')) problems.push('the queue does not say who drew it');
  if (/data-act="pick-open"/.test(parse(result.tlQueue).innerHTML)) problems.push('a queue row still carries a picker next to its decision');
}
const fullQueue = parse(result.fullQueue);
const approvalStack = fullQueue.querySelector('.dsg-list .dsg-row .dsg-approval-tools');
if (!approvalStack) problems.push('the approval row has no shared action dropdown');
else {
  const menu = approvalStack.querySelector('.dsg-approval-menu');
  const trigger = menu?.querySelector('.act-btn[data-act="act-menu-open"]');
  if (!trigger || (trigger.textContent || '').trim() !== 'Choose action'
    || trigger.getAttribute('aria-label') !== 'Choose action; open actions'
    || trigger.dataset.act !== 'act-menu-open'
    || trigger.hasAttribute('data-stage')
    || !trigger.querySelector('.dsg-approval-trigger-caret')) {
    problems.push('the approval row does not clearly present a Choose action menu trigger');
  }
  const menuItems = [...(menu?.querySelectorAll('.act-list [role="menuitem"]') || [])];
  const actionOrder = menuItems.map((button) => (
    button.querySelector('.dsg-approval-option-copy b')?.textContent || button.textContent || ''
  ).trim());
  if (actionOrder.join('|') !== 'Approve|Need changes|Hold order|Undo') {
    problems.push('the approval dropdown options are not Approve, Need changes, Hold order, Undo: ' + actionOrder.join('|'));
  }
  const menuText = menu?.querySelector('.act-list')?.textContent || '';
  const optionTones = menuItems.map((button) => ['ok', 'bad', 'hold', 'info']
    .find((tone) => button.classList.contains(tone)) || '');
  if (/Everything looks good; move to next stage|Request revisions before proceeding|Pauses all day counts and reminders|Resume counts and reminders/.test(menuText)
    || !menuText.includes('Selecting Hold stops every day count and reminder.')
    || menuItems.some((button) => button.querySelector('small, .dsg-approval-option-copy'))
    || menuItems.map((button) => button.getAttribute('aria-label')).join('|') !== 'Approve|Need changes|Hold order|Undo'
    || optionTones.join('|') !== 'ok|bad|hold|info') {
    problems.push('the menu should have clean, color-coded action labels and only the final Hold note');
  }
  if (approvalStack.querySelectorAll('.act-menu').length !== 1 || approvalStack.querySelector('.order-hold .btn')) {
    problems.push('approval and order-level actions are still rendered as separate visible buttons');
  }
  const feedbackMenu = parse(result.chooserFeedback).querySelector('.dsg-approval-menu');
  const feedbackTrigger = feedbackMenu?.querySelector('.act-btn[data-act="act-menu-open"]');
  if (!feedbackTrigger || !feedbackTrigger.classList.contains('result-ok')
    || !(feedbackTrigger.textContent || '').includes('Approved')) {
    problems.push('the chooser does not show short-lived green confirmation feedback');
  }
  const expiredTrigger = parse(result.expiredChooserFeedback).querySelector('.dsg-approval-menu .act-btn[data-act="act-menu-open"]');
  if (!expiredTrigger || expiredTrigger.classList.contains('result-ok')
    || !(expiredTrigger.textContent || '').includes('Choose action')) {
    problems.push('expired chooser feedback does not return to its neutral action prompt');
  }
  const chooserMarkup = JSON.stringify(menu?.outerHTML || '');
  const chooserClick = window.eval(`(() => {
    const host = document.createElement('div');
    host.innerHTML = ${chooserMarkup};
    document.body.appendChild(host);
    const menu = host.querySelector('.dsg-approval-menu');
    const button = menu?.querySelector('.act-btn[data-act="act-menu-open"]');
    const popover = menu?.querySelector('.act-list');
    const before = JSON.stringify(S.d.orders);
    const originalApprove = ACTIONS['stage-set'];
    let approved = false;
    ACTIONS['stage-set'] = () => { approved = true; };
    button?.click();
    const result = {
      opened: !!menu?.classList.contains('open') && popover?.hidden === false
        && button?.getAttribute('aria-expanded') === 'true',
      approved,
      ordersUnchanged: before === JSON.stringify(S.d.orders),
    };
    ACTIONS['stage-set'] = originalApprove;
    host.remove();
    closeActMenus();
    return result;
  })()`);
  if (!chooserClick.opened || chooserClick.approved || !chooserClick.ordersUnchanged) {
    problems.push('clicking Choose action must only open the dropdown, never approve the order');
  }
}
const approvalMenuWidthRule = styles.match(/\.dsg-approval-menu \.act-list\s*\{([^}]*)\}/)?.[1] || '';
const approvalTriggerRule = styles.match(/\.dsg-approval-menu \.act-btn\s*\{([^}]*)\}/)?.[1] || '';
const approvalTriggerHoverRule = styles.match(/\.dsg-approval-menu \.act-btn:hover,[\s\n]*\.dsg-approval-menu\.open \.act-btn,[\s\n]*\.dsg-approval-menu \.act-btn:active\s*\{([^}]*)\}/)?.[1] || '';
const approvalOutcomeRule = (tone) => styles.match(new RegExp(`\\.dsg-approval-menu \\.act-opt\\.${tone}\\s*\\{([^}]*)\\}`))?.[1] || '';
if (!styles.includes('width: 150px; max-width: 100%;')
  || !styles.includes('width: min(150px, 100%);')
  || !/min-height:\s*30px/.test(approvalTriggerRule)
  || !/background:\s*#fff/.test(approvalTriggerRule)
  || !/color:\s*#111827/.test(approvalTriggerRule)
  || !/background:\s*#fff/.test(approvalTriggerHoverRule)
  || !/color:\s*#111827/.test(approvalTriggerHoverRule)
  || !/width:\s*100%;/.test(approvalMenuWidthRule)
  || !/min-width:\s*100%;/.test(approvalMenuWidthRule)
  || !/max-width:\s*100%;/.test(approvalMenuWidthRule)
  || !styles.includes('.dsg-approval-menu.open .act-btn')
  || !styles.includes('.dsg-approval-trigger-caret')
  || !/background:\s*var\(--ok-soft\)/.test(approvalOutcomeRule('ok'))
  || !/background:\s*var\(--bad-soft\)/.test(approvalOutcomeRule('bad'))
  || !/background:\s*var\(--warn-soft\)/.test(approvalOutcomeRule('hold'))
  || !/background:\s*var\(--info-soft\)/.test(approvalOutcomeRule('info'))
  || !styles.includes('.toast.bad') || !styles.includes('.toast.info')) {
  problems.push('the compact white chooser, same-width menu, or requested action outcome colors are missing');
}
const approvedRow = [...tlAllDone.querySelectorAll('.dsg-row')].find((row) => (
  row.querySelector('.dsg-id')?.textContent || ''
).trim() === 'ARS-2627-015');
const approvedChip = approvedRow?.querySelector('.dsg-line .stage-chip.done');
if (!approvedChip || (approvedChip.textContent || '').trim() !== 'Approved') {
  problems.push('an approved drawing does not show the green Approved state');
}
const closedPartial = parse(result.closedPartial);
if (closedPartial.querySelector('.dsg-id[data-id="ARS-2627-016"]')) {
  problems.push('a partially completed Design order appears in All / Completed without TL approval');
}
if (closedPartial.querySelector('.act-menu, [data-act^="stage-"], [data-act="assign-toggle"], [data-dsg-pick], [data-act^="tds-"]')) {
  problems.push('a closed Design order still exposes workflow or assignment actions');
}
const cancelledPartial = parse(result.cancelledPartial);
if (result.terminalBadge !== 0) {
  problems.push('a cancelled partial Design order still counts as active work in the Design badge');
}
if (cancelledPartial.querySelector('.dsg-id[data-id="ARS-2627-017"]')) {
  problems.push('a partially completed cancelled Design order appears in All / Completed without TL approval');
}
if (cancelledPartial.querySelector('.act-menu, [data-act^="stage-"], [data-act="assign-toggle"], [data-dsg-pick], [data-act^="tds-"]')) {
  problems.push('a cancelled Design order still exposes workflow or assignment actions');
}
if (/data-pick="design_ready"|data-designers-field/.test(result.terminalEditBody)
  || !/name="remarks"/.test(result.terminalEditBody)) {
  problems.push('a terminal order correction form must keep Remarks while omitting Design intake controls');
}
if (!/if \(designReadyControl\)/.test(source)) {
  problems.push('terminal order corrections still synthesize a Design write in the editor payload');
}
const terminalNotifs = parse(result.terminalNotifs);
if (terminalNotifs.querySelector('[data-act="req-accept"], [data-act="req-decline"], [data-act="approve-order"]')
  || /Work requests|Final approval/.test(terminalNotifs.textContent || '')) {
  problems.push('closed/cancelled orders still expose work-request or final-approval controls in notifications');
}
const completeApprovalNotifs = parse(result.completeApprovalNotifs);
if (!completeApprovalNotifs.querySelector('[data-act="approve-order"][data-id="ARS-2627-018"]')) {
  problems.push('a completed workflow does not offer its first final sign-off in notifications');
}
if (parse(result.approvedNotifs).querySelector('[data-act="approve-order"]')) {
  problems.push('an already approved complete order still offers another final sign-off');
}
if (!/toast\('Drawing approved', 'ok', 'Approved'\)/.test(source)
  || !/onApr \? 'bad' : 'ok'/.test(source)
  || !/toast\('Order on hold - nothing on it is counting', 'warn', 'Hold'\)/.test(source)
  || !/toast\('Completion undone - the reason is in Activity', 'info', 'Undo'\)/.test(source)) {
  problems.push('Approve, Need changes, Hold, and Undo do not confirm in their matching outcome colors');
}
if (!/ARS-2627-009/.test(result.tlAll)) problems.push('a pool drawing is missing from All / Open');
if (!/ARS-2627-015/.test(result.tlAllCompleted)) problems.push('a completed drawing is missing from All / Completed');

/* ── sent back with points is a list of its own ──────────────── */
const changes = parse(result.tlChanges);
const changesText = changes.textContent || '';
if (!/Changes needed/.test(changesText)) problems.push('there is no list of drawings that need changes');
if (changes.querySelector('.set-tab[data-tab="changes"]')?.getAttribute('aria-selected') !== 'true') {
  problems.push('the Changes needed card does not land on a changes list of its own');
}
const changesRows = changes.querySelectorAll('.dsg-list .dsg-row');
if (changesRows.length !== 1) problems.push("the changes list is not limited to Pratham's assigned rework (" + changesRows.length + ')');
if (!/ARS-2627-013/.test(changesText)) problems.push('a drawing sent back is missing from the changes list');
if (/ARS-2627-012/.test(changesText)) problems.push('the changes list shows a drawing that is merely waiting for approval');
if (/ARS-2627-014/.test(changesText)) problems.push('the TL sees a change assigned to Om');
// The note is the reason the row is here, so it is on the row.
if (!/Panel layout does not match the SLD/.test(changesText)) problems.push('the row does not say what needs to change');
if (!/Pratham/.test(changesText)) problems.push('the row does not say who asked');
if (!/02 Dec 26/.test(changesText)) problems.push('the row does not say when');
if (!/class="dsg-why"/.test(result.tlChanges)) problems.push('the note is not drawn as the reason behind the row');
if (!styles.includes('.dsg-why')) problems.push('the note on a sent-back row has no style');
const omChanges = parse(result.omChanges);
const omChangesText = omChanges.textContent || '';
const omChangeRows = omChanges.querySelectorAll('.dsg-list .dsg-row');
if (omChangeRows.length !== 1 || !/ARS-2627-014/.test(omChangesText)) {
  problems.push('Om does not see the change request assigned to him');
}
if (/ARS-2627-013/.test(omChangesText)) problems.push("Om sees Pratham's assigned change request");
// Completed Design is the TL-approved MF Drawing only; its eligible Undo is
// the approval stage, not the designer's submission or another work action.
const allCompleted = parse(result.fullAll);
const allCompletedTab = allCompleted.querySelector('.dsg-head .set-tab[data-tab="all"]');
if (!allCompletedTab || !/^All\b/.test(allCompletedTab.textContent || '')) problems.push('the full Design view is not labelled All');
if (allCompleted.querySelector('.dsg-all-tabs [data-tab="completed"]')?.getAttribute('aria-selected') !== 'true') {
  problems.push('the full Design view does not open its Completed sub-tab');
}
if (allCompleted.querySelector('.dsg-head .set-tab[data-tab="done"]')) problems.push('the full Design view still has a separate Completed tab');
const completedRow = allCompleted.querySelector('.dsg-id[data-id="ARS-2627-015"]')?.closest('.dsg-row');
if (!completedRow) problems.push('the TL-approved project row is missing from All / Completed');
else {
  const groups = [...completedRow.querySelectorAll('.dsg-completion-action')];
  const labels = groups.map((group) => group.querySelector('.dsg-completion-label')?.textContent.trim());
  if (labels.join('|') !== 'MF Drawing') problems.push('Completed Design is not limited to the approved MF Drawing: ' + labels.join('|'));
  if (!groups[0]?.querySelector('[data-act="stage-reopen"][data-stage="apr"]')) problems.push('the eligible approval completion has no Undo');
  if (groups[0]?.querySelector('[data-act="stage-reopen"][data-stage="des"]')) problems.push('Undo is attached to Design submission instead of TL approval');
  if (completedRow.querySelector('[data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"], [data-act="assign-toggle"]')) {
    problems.push('Completed Design exposes ordinary work or assignment actions');
  }
}
if (!styles.includes('.dsg-design-completion-actions') || !styles.includes('.dsg-completion-label')) {
  problems.push('the labelled completion actions have no layout styles');
}
// A list with nothing on it says so, in its own words.
{
  const none = window.eval(`(() => {
    const keep = S.d.orders;
    S.d.orders = keep.map((o) => (o.id === 'ARS-2627-013' ? { ...o, apr: { des: { state: 'approved' } } } : o));
    S.designTab = 'changes';
    const html = viewDesign();
    S.d.orders = keep;
    return html;
  })()`);
  if (!/Nothing needs changes/.test(none)) problems.push('an empty changes list does not say nothing needs changes');
}

/* ── approval changes route to one already-assigned designer ───── */
{
  const flow = await window.eval(`(async () => {
    const saved = { modal, apiWithDelta, apply, render, closeModal, toast, cap };
    let dialog = null;
    let request = null;
    let previewAtSend = null;
    modal = (spec) => { dialog = spec; };
    apiWithDelta = async (url, method, body) => {
      request = { url, method, body };
      previewAtSend = S.d.orders[0].apr?.apr;
      return { ok: true };
    };
    apply = () => {};
    render = () => {};
    closeModal = () => {};
    toast = () => {};
    cap = () => true;
    const assignedOrder = {
      id: 'ARS-2627-020', customer: 'Recipient Fixture', status: 'open',
      a: { des: '2026-12-01' },
      asg: { des: { sub: 'pratham', name: 'Pratham Tauta', all: [{ sub: 'pratham', name: 'Pratham Tauta' }] } },
      apr: { apr: { state: 'pending' } },
      live: { plan: {}, countdown: {} },
    };
    const designPeople = [
      { dept: 'Design', sub: 'om', name: 'Om Tale', account: true, active: true, role: 'editor' },
      { dept: 'Design', sub: 'pratham', name: 'Pratham Tauta', account: true, active: true, role: 'editor' },
    ];
    const designStage = { key: 'des', no: 1, actual: 'Designer', label: 'Design & BOM', dept: 'Design' };
    S.d = { me: { sub: 'reviewer', role: 'editor', dept: 'Design' }, today: '2026-12-03',
      deptPeople: designPeople, orders: [assignedOrder], stageRequests: [], meta: { stages: [designStage] } };
    S.open = null;
    ACTIONS['stage-changes']({ dataset: { id: assignedOrder.id, stage: 'apr', name: 'Design approval' } });
    const body = dialog?.body || '';
    await dialog?.onSubmit({ note: 'Correct panel layout', to_sub: 'pratham' });
    const result = {
      body, request, preview: previewAtSend,
      assignments: (S.d.orders[0].asg?.des?.all || []).map((p) => p.sub),
    };
    modal = saved.modal;
    apiWithDelta = saved.apiWithDelta;
    apply = saved.apply;
    render = saved.render;
    closeModal = saved.closeModal;
    toast = saved.toast;
    cap = saved.cap;
    return result;
  })()`);
  const fields = parse(flow.body);
  const recipient = fields.querySelector('select[name="to_sub"]');
  if (!recipient) problems.push('the approval Need Changes dialog has no responsible-designer field');
  else {
    const values = [...recipient.options].map((option) => option.value);
    if (values.join(',') !== ',pratham') problems.push('the recipient picker offers people outside the shared Design assignment (' + values.join(',') + ')');
  }
  if (flow.request?.url !== '/api/orders/ARS-2627-020/stages/apr/changes'
    || flow.request?.method !== 'POST' || flow.request?.body?.to_sub !== 'pratham') {
    problems.push('the approval change request does not POST the selected to_sub');
  }
  if (flow.preview?.state !== 'changes' || flow.preview?.to !== 'pratham'
    || !/Correct panel layout/.test(flow.preview?.note || '')) {
    problems.push('the optimistic approval state does not keep the note and selected recipient');
  }
  if (flow.assignments.join(',') !== 'pratham') problems.push('the change request altered the shared Design assignments');
}

/* ── scoped delegation crosses floors, while eligibility does not ── */
if (!/assign-toggle/.test(result.foreign)) {
  problems.push('a scoped Design delegate in another department cannot move Design names');
}
if (/data-sub="vp"/.test(result.foreign)) {
  problems.push('the delegating manager is offered as a Design assignee');
}

/* ── the wiring a new page needs ─────────────────────────────── */
if (!/design: \{ title: 'Design desk'/.test(source)) problems.push('the Design page is not in VIEWS');
if (!/design: viewDesign/.test(source)) problems.push('the Design page is not in the render table');
if (!/\{ id: 'design' \}/.test(source)) problems.push('the Design page is not in the sidebar');
// Both hash fallback lists must know every page, the Design desk included. The
// check counts lists rather than words: a page added to the sidebar and missed
// here is a tab that silently bounces back to the dashboard.
const fallbacks = source.match(/const fallback = \[[^\]]*\]/g) || [];
if (fallbacks.length !== 2) problems.push('there are no longer two hash fallback lists (' + fallbacks.length + ')');
for (const list of fallbacks) {
  if (!/'design'/.test(list)) problems.push('a hash fallback list does not know the Design page');
  for (const page of ['purchase', 'production', 'qc', 'dispatchdesk']) {
    if (!new RegExp(`'${page}'`).test(list)) problems.push(`a hash fallback list does not know the ${page} desk`);
  }
}
if (!/key: 'page_design', label: 'Design desk'/.test(source)) {
  problems.push('the Design page has no tab on the Access screen');
}
if (!/design: 'page_design'/.test(source)) problems.push('the Design page is not tied to its tick');
if (!/'page_design'/.test(plan)) problems.push('the server has no page_design');
if (!/ACCESS_VERSION = 13/.test(plan)) problems.push('the access rules were not versioned for the sales desk');
if (!result.gates.designer) problems.push('a designer cannot open the Design desk');
if (!result.gates.tl) problems.push('a TL cannot open the Design desk');
if (result.gates.sales) problems.push('a Sales editor is handed a Design desk where every button refuses');
if (result.gates.noTick) problems.push('unticking the Design page does not close it for the floor');
if (!result.gates.owner) problems.push('the owner cannot look at the Design desk');
if (!styles.includes('.dsg-row') || !styles.includes('.dsg-who')) problems.push('the desk has no styles');
if (!styles.includes('.dsg-kpi')) problems.push('the cards are not styled as a way in');

/* ── what the sidebar says, and the switch above the list ────── */
if (result.badge.designer !== 1) problems.push('the badge does not count the designer\'s own drawings (' + result.badge.designer + ')');
if (result.badge.tl !== 1) problems.push('the badge does not count the TL\'s approval queue (' + result.badge.tl + ')');
if (!/nav-count/.test(source) || !/designBadge\(\)/.test(source)) problems.push('the sidebar has no count for the Design desk');
if (!styles.includes('.nav a .nav-count')) problems.push('the sidebar count has no style');
// Late only: one order is two days late, and the switch must leave only that one.
const late = parse(result.tlLate).textContent || '';
if (/ARS-2627-009/.test(late)) problems.push('"Overdue only" still shows a drawing that is on time');
if (!/ARS-2627-011/.test(late)) problems.push('"Overdue only" hides the drawing that is past its date');
if (!/Overdue only/.test(late)) problems.push('the desk has no overdue switch');
if (!/data-act="dsg-late"/.test(result.tlLate)) problems.push('the late switch is not wired');
// Empty is not broken: the list says why it is empty.
{
  const none = window.eval('(() => { S.designLate = true; const html = viewDesign(); S.designLate = false; return html; })()');
  if (!/Nothing is overdue/.test(none)) problems.push('an empty "Late only" list does not say nothing is late');
}

/* ── files behind the drawing, on the queue the TL reads ─────── */
if (!/dsg-files/.test(result.tlQueue)) problems.push('the approval rows do not say how many files are attached');
if (!/class="dsg-files"[^>]*>.*?>3</.test(result.tlQueue)) problems.push('the file count is not the order\'s count');
if (!/attachmentCounts/.test(readFileSync('src/snapshot.ts', 'utf8'))) problems.push('the file count is not read into the snapshot');
const workerSrc = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
if (!styles.includes('.dsg-files')) problems.push('the file chip has no style');

/* ── several drawings, one name ──────────────────────────────── */
if (!/data-dsg-pick="ARS-2627-009"/.test(result.tlAll)) problems.push('the TL cannot tick a drawing to hand it on');
if (/data-dsg-pick/.test(result.designerAll)) problems.push('a designer without the reassign tick is given a bulk box');
if (/data-dsg-pick/.test(result.tlQueue)) problems.push('the approval queue has bulk boxes instead of decisions');
if (!/2 selected/.test(result.tlBulk)) problems.push('ticking two drawings does not say two are selected');
if (!/data-dsg-bulk/.test(result.tlBulk)) problems.push('the selection has no person to give them to');
if (!/data-act="dsg-bulk"/.test(result.tlBulk)) problems.push('the selection cannot be assigned');
if (!/data-act="dsg-clear"/.test(result.tlBulk)) problems.push('the selection cannot be cleared');
if (!/apiWithDelta\('\/api\/orders\/bulk', 'POST', \{ ids, action: 'assign', stage: 'des', sub \}\)/.test(source)) {
  problems.push('the bulk assign is not one request');
}
if (!/action === 'assign'/.test(workerSrc)) problems.push('the server has no bulk assign');
if (!styles.includes('.dsg-row.pickable')) problems.push('the tick has no room in the row');

/* ── the intake answer was already there, and it has to keep working ── */
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
if (!/function designReadyField/.test(source)) problems.push('the new-order form no longer asks whether the design is done');
if (!/data-pick="design_ready"/.test(source)) problems.push('the answer is not wired to the designer chips');
if (!/designers_required/.test(worker)) problems.push('a drawing marked done with nobody named is not refused');
if (!/tellDesignFloor/.test(worker)) problems.push('the design floor is never told about a drawing waiting in the pool');
if (!/New drawing to take/.test(readFileSync('src/assign.ts', 'utf8'))) problems.push('the pool mail has no wording');
if (!/tellDesignFloor\(c, waiting, u\)/.test(worker)) problems.push('an import batch does not tell the design floor once');
if (!/\.dsg-who \{ width: 186px/.test(styles)) problems.push('the desk picker is not the stage table width');

// The badge is drawn on every page, from whatever the snapshot holds. A row
// without a done-map must count as nothing done, not throw on the dashboard.
{
  const bare = window.eval(`(() => {
    S.d = { me: { sub: 'x', role: 'editor', dept: 'Design' }, orders: [{ id: 'A', status: 'open' }], meta: { stages: [] } };
    try { return designBadge(); } catch (e) { return 'threw: ' + e.message; }
  })()`);
  if (bare !== 0) problems.push('the sidebar badge cannot read a bare order row (' + bare + ')');
}

if (problems.length) {
  console.error('FAIL - design desk smoke test:');
  for (const p of problems) console.error('  • ' + p);
  process.exit(1);
}
console.log('ok - the Design desk gives the designer his work and the TL the queue');
process.exit(0);
