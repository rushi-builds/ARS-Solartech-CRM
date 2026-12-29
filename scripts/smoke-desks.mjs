/**
 * The floor desks.
 *
 * Four departments had no screen of their own: Purchase, Production, QC and
 * Dispatch read the order book and the drawer and worked out from it what was
 * theirs. The Design desk answered that question first and its shape was right,
 * so this checks that the same shape reaches those four floors - and, just as
 * importantly, that it is the *same* shape: one engine, four profiles, no fifth
 * and sixth copy of a page that then drifts.
 *
 * What it pins:
 *   - every floor has a profile, a page tick and a tab set that answers its own
 *     questions (QC has no "mine" because an inspection is a pool, not a desk);
 *   - active desk queues only list unfinished floor work, while All / Completed
 *     uses that floor's terminal step;
 *   - a desk never invents a permission: Accept appears only where the account
 *     holds the stage tick;
 *   - a desk cannot drift from the drawer: it draws the same data-act the stage
 *     table already handles.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const planSrc = readFileSync('src/plan.ts', 'utf8');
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

const problems = [];
const ok = (cond, msg) => { if (!cond) problems.push(msg); };

const result = window.eval(`(() => {
  const stages = [
    { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' },
    { key: 'ps', no: 4, label: 'Production start', actual: 'Production', dept: 'Production' },
    { key: 'pf', no: 4, label: 'Production completion', actual: 'Production', dept: 'Production' },
    { key: 'qc', no: 5, label: 'QC inspection', actual: 'Quality inspection', dept: 'QA / QC' },
    { key: 'dsp', no: 6, label: 'Dispatch', actual: 'Packing & dispatch', dept: 'Dispatch' },
  ];
  // Four orders, one per floor, plus one that is closed and must appear nowhere.
  const orders = [
    // Material still to raise: in the pool.
    { id: 'ARS-2627-101', customer: 'Kirloskar Oil', status: 'open', kwp: 120, mt: 4.2, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-10' }, apr: {}, asg: {},
      live: { stageNo: 3, countdown: { mat: 3 }, plan: { mat: '2026-12-06' }, dispatchedMt: 0, balanceMt: 4.2 } },
    // Material taken by somebody, and late.
    { id: 'ARS-2627-102', customer: 'Bharat Forge', status: 'open', kwp: 250, mt: 9, priority: 'High',
      a: { sal: '2026-11-01', des: '2026-11-10', apr: '2026-11-12' }, apr: {},
      asg: { mat: { sub: 'vp', name: 'Vishal Patil', all: [{ sub: 'vp', name: 'Vishal Patil' }] } },
      live: { stageNo: 3, countdown: { mat: -2 }, plan: { mat: '2026-12-01' }, dispatchedMt: 0, balanceMt: 9 } },
    // Completed Purchase work assigned to another buyer, still visible to the desk.
    { id: 'ARS-2627-110', customer: 'Other Buyer Co', status: 'open', kwp: 70, mt: 2.8, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-10', apr: '2026-11-12', mat: '2026-11-20' }, apr: {},
      verif: { mat: { sub: 'other', name: 'Other Buyer' } },
      asg: { mat: { sub: 'other', name: 'Other Buyer', all: [{ sub: 'other', name: 'Other Buyer' }] } },
      live: { stageNo: 4, countdown: { mat: null }, plan: { mat: '2026-11-20' }, dispatchedMt: 0, balanceMt: 2.8 } },
    // Production running.
    { id: 'ARS-2627-103', customer: 'Tata Motors', status: 'open', kwp: 90, mt: 3, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-05', apr: '2026-11-08', mat: '2026-11-20', ps: '2026-11-25' }, apr: {},
      asg: { ps: { sub: 'rk', name: 'Rahul Kale', all: [{ sub: 'rk', name: 'Rahul Kale' }] } },
      live: { stageNo: 4, countdown: { pf: 4 }, plan: { pf: '2026-12-08' }, dispatchedMt: 0, balanceMt: 3 } },
    // QC waiting, in the pool.
    { id: 'ARS-2627-104', customer: 'Cummins', status: 'open', kwp: 60, mt: 2, files: 2, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-04', apr: '2026-11-06', mat: '2026-11-10', ps: '2026-11-12', pf: '2026-11-28' },
      apr: {}, asg: {}, live: { stageNo: 5, countdown: { qc: 0 }, plan: { qc: '2026-12-03' }, dispatchedMt: 0, balanceMt: 2 } },
    // QC cleared, waiting for the lorry.
    { id: 'ARS-2627-105', customer: 'Godrej', status: 'open', kwp: 40, mt: 1.5, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-03', apr: '2026-11-05', mat: '2026-11-08', ps: '2026-11-10', pf: '2026-11-20', qc: '2026-11-25' },
      apr: {}, asg: {}, files: 4,
      live: { stageNo: 6, countdown: { dsp: -1 }, plan: { dsp: '2026-12-02' }, dispatchedMt: 0, balanceMt: 1.5 } },
    // Partly gone: 1 of 1.5 MT left the yard.
    { id: 'ARS-2627-106', customer: 'Thermax', status: 'open', kwp: 30, mt: 1.5, priority: 'Normal',
      a: { sal: '2026-11-01', des: '2026-11-03', apr: '2026-11-05', mat: '2026-11-08', ps: '2026-11-10', pf: '2026-11-20' },
      apr: {}, asg: {}, live: { stageNo: 5, countdown: { qc: 6 }, plan: { qc: '2026-12-10' }, dispatchedMt: 0.5, balanceMt: 1 } },
    // Closed: no floor has anything left for it.
    { id: 'ARS-2627-199', customer: 'Closed Co', status: 'closed', kwp: 10, mt: 1, priority: 'Normal',
      a: { sal: '2026-10-01', des: '2026-10-02', apr: '2026-10-03', mat: '2026-10-04', ps: '2026-10-05', pf: '2026-10-06', qc: '2026-10-07', dsp: '2026-10-08' },
      apr: {}, asg: {}, live: { stageNo: 7, countdown: {}, plan: {}, dispatchedMt: 1, balanceMt: 0 } },
  ];
  const people = [
    { dept: 'Purchase', sub: 'vp', name: 'Vishal Patil', account: true, active: true, role: 'editor' },
    { dept: 'Production', sub: 'rk', name: 'Rahul Kale', account: true, active: true, role: 'editor' },
    { dept: 'QA / QC', sub: 'qa', name: 'Sneha Rao', account: true, active: true, role: 'editor' },
    { dept: 'Dispatch', sub: 'dp', name: 'Amit Jadhav', account: true, active: true, role: 'editor' },
  ];
  const boot = (me, caps, orderList = orders) => {
    S.d = { me, today: '2026-12-03', deptPeople: people, orders: orderList, stageRequests: [],
      meta: { stages, depts: ['Purchase', 'Production', 'QA / QC', 'Dispatch'] } };
    S.deskTab = {};
    S.deskAllTab = {};
    cap = (k) => caps.includes(k);
  };
  const view = (name) => { S.view = name; return viewDesk(name); };
  const out = {};

  // A Purchase editor: has the stage tick, so Accept and assign are theirs.
  boot({ sub: 'vp', role: 'editor', dept: 'Purchase' }, ['mat']);
  out.purchasePool = view('purchase');
  S.deskTab.purchase = 'mine';
  out.purchaseMine = view('purchase');
  S.deskTab.purchase = 'late';
  out.purchaseLate = view('purchase');
  S.deskTab.purchase = 'all';
  out.purchaseAllOpen = view('purchase');
  S.deskAllTab.purchase = 'completed';
  out.purchaseAllCompleted = view('purchase');

  // A manager can undo a completed, still-reopenable Material stage, but not
  // any ordinary action from the Completed list.
  boot({ sub: 'purchase-manager', role: 'manager', dept: 'Management' }, ['mat']);
  S.deskTab.purchase = 'all';
  S.deskAllTab.purchase = 'completed';
  out.purchaseAllManager = view('purchase');

  // A Purchase viewer: may look, may not take.
  boot({ sub: 'vp2', role: 'viewer', dept: 'Purchase' }, []);
  out.purchaseViewer = view('purchase');

  boot({ sub: 'rk', role: 'editor', dept: 'Production' }, ['ps', 'pf']);
  S.deskTab.production = 'mine';
  out.production = view('production');
  out.productionTabs = (out.production.match(/data-tab="(\w+)"/g) || []).join(',');
  S.deskTab.production = 'all';
  S.deskAllTab.production = 'open';
  out.productionAllOpen = view('production');
  S.deskAllTab.production = 'completed';
  out.productionAllCompleted = view('production');
  boot({ sub: 'production-manager', role: 'manager', dept: 'Management' }, ['pf']);
  S.deskTab.production = 'all';
  S.deskAllTab.production = 'completed';
  out.productionAllManager = view('production');

  boot({ sub: 'qa', role: 'editor', dept: 'QA / QC' }, ['qc']);
  out.qc = view('qc');
  S.deskTab.qc = 'all';
  S.deskAllTab.qc = 'open';
  out.qcAllOpen = view('qc');
  S.deskAllTab.qc = 'completed';
  out.qcAllCompleted = view('qc');
  boot({ sub: 'qc-manager', role: 'manager', dept: 'Management' }, ['qc']);
  S.deskTab.qc = 'all';
  S.deskAllTab.qc = 'completed';
  out.qcAllManager = view('qc');

  boot({ sub: 'dp', role: 'editor', dept: 'Dispatch' }, ['dsp']);
  S.deskTab.dispatch = 'all';
  out.dispatch = view('dispatch');

  // Exercise every visible Dispatch selector through the document click path.
  // The live route is dispatchdesk, while the shared desk profile is dispatch.
  const ready = orders.find((o) => o.id === 'ARS-2627-105');
  const selectorOrders = [
    { ...ready, live: { ...ready.live, countdown: { dsp: 1 } } },
    { ...ready, id: 'ARS-2627-107', customer: 'Loading Co',
      asg: { dsp: { sub: 'dp', name: 'Amit Jadhav', all: [{ sub: 'dp', name: 'Amit Jadhav' }] } },
      live: { ...ready.live, countdown: { dsp: 2 }, plan: { dsp: '2026-12-05' } } },
    { ...ready, id: 'ARS-2627-108', customer: 'Overdue Co', asg: {},
      live: { ...ready.live, countdown: { dsp: -3 }, plan: { dsp: '2026-11-30' } } },
    { ...ready, id: 'ARS-2627-109', customer: 'Completed Co',
      a: { ...ready.a, dsp: '2026-12-02' }, asg: {},
      live: { ...ready.live, countdown: { dsp: null }, plan: { dsp: '2026-12-02' } } },
  ];
  boot({ sub: 'dp', role: 'owner', dept: 'Dispatch' }, ['dsp'], selectorOrders);
  S.view = 'dispatchdesk';
  const selectorHost = document.createElement('div');
  selectorHost.innerHTML = viewDesk('dispatch');
  document.body.appendChild(selectorHost);
  const savedRender = render;
  render = () => { selectorHost.innerHTML = viewDesk('dispatch'); };
  out.dispatchClicks = [];
  for (const tab of ['pool', 'mine', 'late', 'all']) {
    const selector = '.dsg-head .set-tabs [data-act="desk-tab"][data-tab="' + tab + '"]';
    const button = selectorHost.querySelector(selector);
    if (button) button.click();
    const selected = selectorHost.querySelector(selector);
    out.dispatchClicks.push({
      tab,
      route: S.view,
      controlView: button && button.dataset.view,
      storedTab: S.deskTab.dispatch,
      wrongRouteTab: S.deskTab.dispatchdesk || '',
      selected: selected && selected.getAttribute('aria-selected') === 'true',
      orderIds: [...selectorHost.querySelectorAll('.dsg-list .dsg-row .dsg-id')]
        .map((el) => (el.textContent || '').trim()).sort(),
    });
  }
  out.dispatchAllClicks = [];
  for (const subtab of ['open', 'completed']) {
    const selector = '.dsg-all-tabs [data-act="all-tab"][data-tab="' + subtab + '"]';
    const button = selectorHost.querySelector(selector);
    if (button) button.click();
    out.dispatchAllClicks.push({
      subtab,
      parentTab: S.deskTab.dispatch,
      selected: selectorHost.querySelector(selector)?.getAttribute('aria-selected') === 'true',
      openCount: Number(selectorHost.querySelector('.dsg-all-tabs [data-tab="open"] .tab-n')?.textContent || 0),
      completedCount: Number(selectorHost.querySelector('.dsg-all-tabs [data-tab="completed"] .tab-n')?.textContent || 0),
      allCount: Number(selectorHost.querySelector('.dsg-head [data-tab="all"] .tab-n')?.textContent || 0),
      orderIds: [...selectorHost.querySelectorAll('.dsg-list .dsg-row .dsg-id')]
        .map((el) => (el.textContent || '').trim()).sort(),
    });
  }
  S.deskAllTab.dispatch = 'open';
  render();
  out.dispatchCardClicks = [];
  for (const tab of ['pool', 'mine', 'late', 'all']) {
    const selector = '.dsg-kpi[data-act="desk-tab"][data-tab="' + tab + '"]';
    const button = selectorHost.querySelector(selector);
    if (button) button.click();
    out.dispatchCardClicks.push({
      tab,
      route: S.view,
      controlView: button && button.dataset.view,
      title: button && button.title,
      storedTab: S.deskTab.dispatch,
      wrongRouteTab: S.deskTab.dispatchdesk || '',
      orderIds: [...selectorHost.querySelectorAll('.dsg-list .dsg-row .dsg-id')]
        .map((el) => (el.textContent || '').trim()).sort(),
    });
  }
  // Browser state saved by the older release used the done value; it now opens
  // All / Completed without adding a second visible main tab.
  S.deskTab.dispatch = 'done';
  render();
  const legacyAll = selectorHost.querySelector('.dsg-head .set-tabs [data-act="desk-tab"][data-tab="all"]');
  out.dispatchLegacyDone = {
    storedTab: S.deskTab.dispatch,
    selectedAll: legacyAll && legacyAll.getAttribute('aria-selected') === 'true',
    selectedCompleted: selectorHost.querySelector('.dsg-all-tabs [data-tab="completed"]')?.getAttribute('aria-selected') === 'true',
    orderIds: [...selectorHost.querySelectorAll('.dsg-list .dsg-row .dsg-id')]
      .map((el) => (el.textContent || '').trim()).sort(),
  };
  selectorHost.querySelector('.dsg-all-tabs [data-act="all-tab"][data-tab="open"]')?.click();
  out.dispatchLegacyOpen = {
    storedTab: S.deskTab.dispatch,
    selectedAll: selectorHost.querySelector('.dsg-head .set-tabs [data-act="desk-tab"][data-tab="all"]')?.getAttribute('aria-selected') === 'true',
    selectedOpen: selectorHost.querySelector('.dsg-all-tabs [data-tab="open"]')?.getAttribute('aria-selected') === 'true',
    orderIds: [...selectorHost.querySelectorAll('.dsg-list .dsg-row .dsg-id')]
      .map((el) => (el.textContent || '').trim()).sort(),
  };
  render = savedRender;
  selectorHost.remove();

  // The desks with a number on them, and the two hand-built lists.
  boot({ sub: 'rk', role: 'editor', dept: 'Production' }, ['ps', 'pf']);
  out.queue = dispatchQueue().map((o) => o.id);
  out.partly = dispatchPartly().map((o) => o.id);
  out.profiles = Object.keys(DESK_PROFILES);
  // The tabs a floor is drawn with, in order - read from the profile, which is
  // the one place that knows whether a floor has a 'mine' list at all.
  out.tabs = Object.fromEntries(Object.entries(DESK_PROFILES).map(([k, p]) => [k, Object.keys(p.labels)]));
  return out;
})()`);

const parse = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};

/* ── one profile per floor, and no more copies of the page ───── */
ok(result.profiles.join(',') === 'purchase,production,qc,dispatch',
  'the four floors do not each have a profile: ' + result.profiles.join(','));
// The engine is written once. A second copy of the desk would show up as a
// second definition of the row markup.
const rowDefs = (source.match(/class="dsg-row/g) || []).length;
ok(rowDefs === 3, 'expected both desks and the shared completion row (' + rowDefs + ')');

/* ── every tab a floor has is a question it asks ─────────────── */
ok(result.tabs.purchase.join(',') === 'pool,mine,late,all',
  'the Purchase desk main tabs are wrong: ' + result.tabs.purchase.join(','));
ok(result.tabs.production.join(',') === 'pool,mine,late,all',
  'the Production desk tabs are wrong: ' + result.tabs.production.join(','));
ok(result.tabs.qc.join(',') === 'pool,mine,late,all',
  'the QC desk tabs are wrong: ' + result.tabs.qc.join(','));
ok(result.tabs.dispatch.join(',') === 'pool,mine,late,all',
  'the Dispatch desk tabs are wrong: ' + result.tabs.dispatch.join(','));

/* ── the pool, the desk, and what is late ───────────────────── */
const pool = parse(result.purchasePool);
const poolText = pool.textContent || '';
ok(/ARS-2627-101/.test(poolText), 'material nobody has taken is not in the Purchase pool');
ok(!/ARS-2627-102/.test(poolText), 'material already with a buyer is still in the pool');
ok(!/ARS-2627-103/.test(poolText), 'an order past Purchase is still in the Purchase pool');
ok(!/ARS-2627-199/.test(poolText), 'a closed order is on a floor desk');
ok(!/ARS-2627-110/.test(poolText), 'completed Purchase work is still in the To raise pool');
ok(/120 kWp/.test(poolText), 'a desk row does not show its kWp');
ok(/4\.2 MT/.test(poolText), 'a desk row does not show its weight');
ok(/3d left/.test(poolText), 'a desk row does not say how long is left');
ok(/06 Dec 26/.test(poolText), 'a desk row does not show its planned date');

// The Accept button is the same act as the drawer's, on the same endpoint.
const take = pool.querySelector('[data-act="stage-claim"][data-stage="mat"][data-id="ARS-2627-101"]');
ok(!!take, 'material in the pool has no Accept button');
ok(!!take && /Accept/.test(take.textContent || ''), 'the button on pool material does not say Accept');

const mine = parse(result.purchaseMine).textContent || '';
ok(/ARS-2627-102/.test(mine), 'a buyer\'s own material is not on his desk');
ok(!/ARS-2627-101/.test(mine), 'somebody else\'s pool work is on his desk');
ok(!/ARS-2627-103/.test(mine), 'another floor\'s work is on his desk');

const late = parse(result.purchaseLate).textContent || '';
ok(/ARS-2627-102/.test(late), '"Late" hides the order that is late');
ok(!/ARS-2627-101/.test(late), '"Late" shows an order that is inside its date');
ok(/2d late/.test(late), 'a late row does not say by how much');

const purchaseOpen = parse(result.purchaseAllOpen);
const purchaseOpenText = purchaseOpen.textContent || '';
ok(/ARS-2627-101/.test(purchaseOpenText) && /ARS-2627-102/.test(purchaseOpenText), 'All / Open is missing unfinished Purchase work');
ok(!/ARS-2627-110|ARS-2627-103/.test(purchaseOpenText), 'completed material leaked into All / Open');
ok(/With the team/.test(purchaseOpenText), 'All / Open does not show who is carrying what');
ok(/Vishal Patil/.test(purchaseOpenText), 'the load list does not name the buyers');
const purchaseCompleted = parse(result.purchaseAllCompleted);
const purchaseCompletedText = purchaseCompleted.textContent || '';
ok(!/ARS-2627-101|ARS-2627-102/.test(purchaseCompletedText), 'unfinished material leaked into All / Completed');
ok(/ARS-2627-110/.test(purchaseCompletedText), 'All / Completed hides material completed by another buyer');
ok(/ARS-2627-103/.test(purchaseCompletedText), 'All / Completed omits material completed before Production');
ok(/ARS-2627-199/.test(purchaseCompletedText), 'completed material on a closed order is missing');
ok(!purchaseCompleted.querySelector('[data-act="assign-toggle"], [data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"]'),
  'All / Completed exposes assignment or ordinary workflow actions');
const managerMaterial = parse(result.purchaseAllManager);
const undoMaterial = managerMaterial.querySelector('[data-act="stage-reopen"][data-stage="mat"][data-id="ARS-2627-110"]');
ok(!!undoMaterial, 'a manager with Material access can Undo eligible completed material');
ok(!managerMaterial.querySelector('[data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"], [data-act="assign-toggle"]'),
  'the manager sees ordinary actions in All / Completed');

/* ── a desk never invents a permission ──────────────────────── */
const viewer = parse(result.purchaseViewer).textContent || '';
ok(!/stage-claim/.test(result.purchaseViewer),
  'a viewer without the Material tick is given an Accept button');
ok(/ARS-2627-101/.test(viewer), 'a viewer cannot even read the pool');
ok(!/assign-toggle/.test(result.purchaseViewer),
  'a viewer without the tick can put a name on somebody else');

/* ── the other three floors ─────────────────────────────────── */
const prodRoot = parse(result.production);
const prod = prodRoot.textContent || '';
ok(/ARS-2627-103/.test(prod), 'a running batch is not on the Production floor');
ok(!/ARS-2627-104/.test(prod), 'a batch past Production is still on the Production floor');
ok(/Rahul Kale/.test(prod), 'the production floor does not name who is on the batch');
const productionControls = [...prodRoot.querySelectorAll('.act-btn')].map((button) => (button.textContent || '').trim());
ok(productionControls.includes('Production start') && productionControls.includes('Production completion'),
  'the two Production controls are not labelled distinctly: ' + productionControls.join('|'));
const productionOpen = parse(result.productionAllOpen);
ok(/ARS-2627-103/.test(productionOpen.textContent || ''), 'Production / Open hides a running batch after Production start');
ok(!/ARS-2627-104/.test(productionOpen.textContent || ''), 'a completed batch remains in Production / Open');
const productionCompleted = parse(result.productionAllCompleted);
ok(!/ARS-2627-103/.test(productionCompleted.textContent || ''), 'Production start alone is counted as completed Production');
ok(/ARS-2627-104/.test(productionCompleted.textContent || ''), 'Production / Completed hides a finished batch');
ok(!!productionCompleted.querySelector('[data-act="stage-reopen"][data-stage="pf"][data-id="ARS-2627-104"]') === false,
  'an editor without full role does not see Undo for Production completion');
ok(!productionCompleted.querySelector('[data-act="stage-reopen"][data-stage="ps"]'),
  'Production / Completed offers Undo for Production start instead of its terminal completion');
ok(!productionCompleted.querySelector('[data-act="assign-toggle"], [data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"]'),
  'Production / Completed exposes assignment or ordinary workflow actions');
const productionManager = parse(result.productionAllManager);
ok(!!productionManager.querySelector('[data-act="stage-reopen"][data-stage="pf"][data-id="ARS-2627-104"]'),
  'a manager with Production completion access can Undo eligible finished Production');
ok(!productionManager.querySelector('[data-act="stage-reopen"][data-stage="ps"]'),
  'Production completion Undo is attached to Production start');
ok(!productionManager.querySelector('[data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"], [data-act="assign-toggle"]'),
  'a manager sees ordinary actions in Production / Completed');

const qc = parse(result.qc);
const qcText = qc.textContent || '';
ok(/ARS-2627-104/.test(qcText), 'a batch waiting for inspection is not on the QC desk');
ok(!/ARS-2627-103/.test(qcText), 'a batch still in production is on the QC desk');
ok(!!qc.querySelector('[data-act="stage-claim"][data-stage="qc"][data-id="ARS-2627-104"]'),
  'QC has no way to take an inspection');
ok(!!qc.querySelector('.dsg-files'), 'the QC row does not say how many files it has to read');
ok(/due today/.test(qcText), 'a QC row due today does not say so');
const qcAllOpen = parse(result.qcAllOpen);
const qcAllCompleted = parse(result.qcAllCompleted);
const qcAllCount = Number(qcAllOpen.querySelector('.dsg-head [data-tab="all"] .tab-n')?.textContent || 0);
const qcOpenCount = Number(qcAllOpen.querySelector('.dsg-all-tabs [data-tab="open"] .tab-n')?.textContent || 0);
const qcCompletedCount = Number(qcAllOpen.querySelector('.dsg-all-tabs [data-tab="completed"] .tab-n')?.textContent || 0);
ok(/ARS-2627-104|ARS-2627-106/.test(qcAllOpen.textContent || '')
  && !/ARS-2627-105/.test(qcAllOpen.textContent || ''), 'QC / Open does not show only unfinished inspections');
ok(/ARS-2627-105/.test(qcAllCompleted.textContent || '')
  && /ARS-2627-199/.test(qcAllCompleted.textContent || '')
  && !/ARS-2627-104|ARS-2627-106/.test(qcAllCompleted.textContent || ''),
  'QC / Completed is not based on the terminal QC stage');
ok(qcAllCount === qcOpenCount + qcCompletedCount, 'the QC All count does not reconcile with Open plus Completed');
const qcManager = parse(result.qcAllManager);
ok(!!qcManager.querySelector('[data-act="stage-reopen"][data-stage="qc"][data-id="ARS-2627-105"]'),
  'a manager with QC access can Undo eligible completed inspection');
ok(!qcManager.querySelector('[data-act="stage-reopen"][data-stage="qc"][data-id="ARS-2627-199"]'),
  'a closed QC order still offers an Undo action');
ok(!qcManager.querySelector('[data-act="stage-set"], [data-act="stage-changes"], [data-act="stage-hold"], [data-act="stage-claim"], [data-act="assign-toggle"]'),
  'QC / Completed exposes ordinary work or assignment actions');

const dsp = parse(result.dispatch).textContent || '';
ok(/ARS-2627-105/.test(dsp), 'a cleared order waiting for the lorry is not on the Dispatch desk');
ok(!/ARS-2627-104/.test(dsp), 'an order still in QC is on the Dispatch desk');

/* ── Dispatch selector clicks open the matching list on its route ── */
const dispatchExpected = {
  pool: ['ARS-2627-105', 'ARS-2627-108'],
  mine: ['ARS-2627-107'],
  late: ['ARS-2627-108'],
  all: ['ARS-2627-105', 'ARS-2627-107', 'ARS-2627-108'],
};
for (const click of result.dispatchClicks) {
  const expected = dispatchExpected[click.tab] || [];
  ok(click.route === 'dispatchdesk', `${click.tab} selector test left the Dispatch route`);
  ok(click.controlView === 'dispatch', `${click.tab} control does not identify the shared Dispatch profile`);
  ok(click.storedTab === click.tab && !click.wrongRouteTab,
    `${click.tab} click was not saved under S.deskTab.dispatch`);
  ok(click.selected, `${click.tab} click did not select its tab`);
  ok(click.orderIds.join(',') === expected.join(','),
    `${click.tab} shows [${click.orderIds.join(',')}] instead of [${expected.join(',')}]`);
}
ok(result.dispatchClicks.length === 4, 'not all four visible Dispatch selectors were clicked');
const dispatchCompleted = ['ARS-2627-109'];
for (const click of result.dispatchAllClicks) {
  const expected = click.subtab === 'completed' ? dispatchCompleted : dispatchExpected.all;
  ok(click.parentTab === 'all' && click.selected, `All / ${click.subtab} did not stay selected`);
  ok(click.openCount === dispatchExpected.all.length && click.completedCount === dispatchCompleted.length
    && click.allCount === click.openCount + click.completedCount,
  'the All count does not reconcile with its Open and Completed sub-tabs');
  ok(click.orderIds.join(',') === expected.join(','),
    `All / ${click.subtab} shows [${click.orderIds.join(',')}] instead of [${expected.join(',')}]`);
}
ok(result.dispatchLegacyDone.storedTab === 'done' && result.dispatchLegacyDone.selectedAll
  && result.dispatchLegacyDone.selectedCompleted
  && result.dispatchLegacyDone.orderIds.join(',') === dispatchCompleted.join(','),
  'the retired done value does not open All / Completed');
ok(result.dispatchLegacyOpen.storedTab === 'all' && result.dispatchLegacyOpen.selectedAll
  && result.dispatchLegacyOpen.selectedOpen
  && result.dispatchLegacyOpen.orderIds.join(',') === dispatchExpected.all.join(','),
  'an Open click cannot escape legacy All / Completed state');
const dispatchCardExpected = {
  pool: ['ARS-2627-105', 'ARS-2627-108'],
  mine: ['ARS-2627-107'],
  late: ['ARS-2627-108'],
  all: dispatchExpected.all,
};
const dispatchCardLabels = {
  pool: 'Show Ready to load', mine: 'Show Loading', late: 'Show Overdue', all: 'Show All',
};
for (const click of result.dispatchCardClicks) {
  const expected = dispatchCardExpected[click.tab] || [];
  ok(click.route === 'dispatchdesk' && click.controlView === 'dispatch',
    `${click.tab} Dispatch card is not wired to the dispatch route/profile`);
  ok(click.storedTab === click.tab && !click.wrongRouteTab,
    `${click.tab} Dispatch card did not update S.deskTab.dispatch`);
  ok(click.title === dispatchCardLabels[click.tab],
    `${click.tab} Dispatch card label is not ${dispatchCardLabels[click.tab]}`);
  ok(click.orderIds.join(',') === expected.join(','),
    `${click.tab} card shows [${click.orderIds.join(',')}] instead of [${expected.join(',')}]`);
}

/* ── the two hand-built lists behind the lorry ──────────────── */
ok(result.queue.join(',') === 'ARS-2627-105',
  'the dispatch queue is not "past QC, not yet dispatched": ' + result.queue.join(','));
ok(result.partly.join(',') === 'ARS-2627-106',
  'the partly-dispatched list is not the balance still in the yard: ' + result.partly.join(','));

/* ── the wiring a page needs, in four places plus a tick ────── */
for (const name of ['purchase', 'production', 'qc', 'dispatchdesk']) {
  ok(new RegExp(`${name}: \\{ title:`).test(source), `the ${name} desk is not in VIEWS`);
  ok(new RegExp(`${name}: \\(\\) => viewDesk\\('`).test(source), `the ${name} desk is not in the render table`);
  ok(new RegExp(`\\{ id: '${name}' \\}`).test(source), `the ${name} desk is not in the sidebar`);
}
for (const page of ['page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk']) {
  ok(new RegExp(`key: '${page}'`).test(source), `${page} has no tab on the Access screen`);
  ok(new RegExp(`${page}:'`).test(source.replace(/\s+/g, '')) || source.includes(`'${page}'`),
    `${page} is not tied to its tick`);
  ok(planSrc.includes(`'${page}'`), `the server has no ${page}`);
}
ok(/ACCESS_VERSION = 13/.test(planSrc), 'the access rules were not versioned for the sales desk');
ok(/DESK_PAGES/.test(planSrc), 'the four desk pages are not named on the server');
// The desks are handed to the floors that already work those steps, not to
// everybody: that is the difference between an upgrade and a free-for-all.
ok(/give\('mat', 'page_purchase'\)/.test(planSrc), 'the Purchase desk does not follow the Material tick');
ok(/give\('qc', 'page_qc'\)/.test(planSrc), 'the QC desk does not follow the QC tick');
ok(/give\('dsp', 'page_dispatchdesk'\)/.test(planSrc), 'the Dispatch desk does not follow the Dispatch tick');
ok(/give\('ps', 'page_production'\)/.test(planSrc), 'the Production floor does not follow Production start');
ok(/give\('pf', 'page_production'\)/.test(planSrc), 'the Production floor does not follow Production completion');

/* ── the styles are the ones the Design desk already had ─────── */
ok(styles.includes('.dsg-row'), 'the desk row has no style');
ok(styles.includes('.dsg-kpi'), 'the desk cards are not styled');
ok(styles.includes('.dsg-empty'), 'the empty list has no style');
ok(styles.includes('.dsg-all-tabs'), 'the nested Open / Completed tabs have no style');

if (problems.length) {
  console.error('FAIL - floor desks smoke test:');
  for (const p of problems) console.error('  • ' + p);
  process.exit(1);
}
console.log('ok - four floors get the Design desk\'s shape, from one engine');
process.exit(0);
