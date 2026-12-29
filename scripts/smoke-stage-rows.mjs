/**
 * Project Progress is a read-only record. It keeps stage state, owners and dates;
 * the department desks carry every write action.
 *
 * This smoke exercises the real renderers so an action cannot quietly drift back
 * into the progress table and the desk does not lose its own controls.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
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
  const stages = [
    { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
    { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' },
    { key: 'apr', no: 2, label: 'Drawing approval', actual: 'Design TL', dept: 'Design' },
    { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' },
    { key: 'ps', no: 4, label: 'Production start', actual: 'Production', dept: 'Production' },
    { key: 'pf', no: 4, label: 'Production completion', actual: 'Production', dept: 'Production' },
    { key: 'qc', no: 5, label: 'QC inspection', actual: 'Quality inspection', dept: 'QA / QC' },
    { key: 'dsp', no: 6, label: 'Dispatch', actual: 'Packing & dispatch', dept: 'Dispatch' },
  ];
  const people = [
    { dept: 'Design', sub: 'designer', name: 'R. Designer', account: true, active: true, role: 'editor' },
    // A Design TL can hold the work even though Design is not their primary floor.
    { dept: 'Management', depts: ['Management', 'Design'], sub: 'design-tl', name: 'D. TL', account: true, active: true, role: 'manager' },
    { dept: 'Purchase', sub: 'buyer', name: 'P. Buyer', account: true, active: true, role: 'editor' },
    { dept: 'Production', sub: 'production', name: 'P. Production', account: true, active: true, role: 'editor' },
    { dept: 'QA / QC', sub: 'inspector', name: 'Q. Inspector', account: true, active: true, role: 'editor' },
    { dept: 'Design', sub: 'inactive', name: 'Inactive Designer', account: true, active: false, role: 'editor' },
    { dept: 'Design', sub: 'owner', name: 'B. Owner', account: true, active: true, role: 'owner' },
    { dept: 'Design', sub: 'admin', name: 'A. Admin', account: true, active: true, role: 'admin' },
    { dept: 'Design', sub: 'root', name: 'S. Admin', account: true, active: true, role: 'super_admin' },
    { dept: 'Design', sub: 'manual', name: 'Manual Name', account: false, active: false },
    { dept: 'Dispatch', sub: 'dispatcher', name: 'A. Dispatcher', account: true, active: true, role: 'editor' },
  ];
  const design = stages.find((s) => s.key === 'des');
  const order = {
    id: 'TEST-1', customer: 'Example Co', status: 'open', kwp: 120, mt: 4.2, priority: 'Normal',
    a: { sal: '2026-11-04' },
    asg: { des: { sub: 'designer', name: 'R. Designer', all: [
      { sub: 'designer', name: 'R. Designer' }, { sub: 'design-tl', name: 'D. TL' },
    ] } },
    verif: {}, apr: {}, stageRequests: [],
    live: { stageNo: 1, rag: 'GREEN', countdown: { des: 3 }, plan: { des: '2026-12-03' } },
  };
  const completedOrder = { ...order, a: { ...order.a, des: '2026-11-24' },
    verif: { des: { sub: 'designer', name: 'R. Designer' } } };

  const originalCap = cap;
  S.d = { me: { sub: 'owner', role: 'owner', dept: 'Management' }, today: '2026-11-25',
    deptPeople: people, orders: [], stageRequests: [], meta: { stages, depts: ['Design', 'Purchase', 'Production', 'QA / QC', 'Dispatch'] } };
  const head = stageHeadHtml();
  const row = stageRowHtml(order, design, { des: '2026-12-03' });
  const done = stageRowHtml(completedOrder, design, { des: '2026-12-03' });
  cap = () => true;
  const designTeam = stageTeam(design).map((p) => p.sub);
  const dispatchTeam = stageTeam(stages.find((s) => s.key === 'dsp')).map((p) => p.sub);

  // A delegated Design manager can assign from a different primary department,
  // but the team and claim rules remain department-bound.
  S.d.me = { sub: 'buyer', role: 'editor', dept: 'Purchase' };
  cap = (key) => key === 'das';
  const foreignCanAssign = stageAssignRight(design, false);
  const foreignCanClaim = stageClaimRight(design, stageTeam(design));
  const delegatedPicker = stagePickHtml({ ...order, asg: {} }, design, stageTeam(design), {});

  // A normal department member can claim and mark work from their floor desk.
  const purchaseOrder = {
    id: 'PUR-1', customer: 'Purchase Co', status: 'open', kwp: 50, mt: 2, files: 0,
    priority: 'Normal', a: { sal: '2026-11-01', des: '2026-11-05', apr: '2026-11-08' },
    asg: {}, apr: {}, hold: {}, stageRequests: [], verif: {},
    live: { plan: { mat: '2026-12-01' }, countdown: { mat: 3 }, dispatchedMt: 0, balanceMt: 2 },
  };
  S.d.me = { sub: 'buyer', role: 'editor', dept: 'Purchase' };
  S.d.orders = [purchaseOrder];
  S.deskTab = { purchase: 'pool' };
  cap = (key) => key === 'mat';
  const purchaseDesk = viewDesk('purchase');

  // The QC checklist now opens inline on its department desk. The progress
  // table remains a read-only summary and does not host these inspection writes.
  const qcOrder = {
    id: 'QC-1', customer: 'QC Co', status: 'open', kwp: 50, mt: 2, files: 0, priority: 'Normal',
    a: { sal: '2026-11-01', des: '2026-11-05', apr: '2026-11-08', mat: '2026-11-10', ps: '2026-11-20', pf: '2026-11-24' },
    asg: { qc: { sub: 'inspector', name: 'Q. Inspector', all: [{ sub: 'inspector', name: 'Q. Inspector' }] } },
    apr: {}, hold: {}, stageRequests: [], verif: {},
    live: { plan: { qc: '2026-12-01' }, countdown: { qc: 3 }, dispatchedMt: 0, balanceMt: 2 },
  };
  S.d.me = { sub: 'inspector', role: 'editor', dept: 'QA / QC' };
  S.d.orders = [qcOrder];
  S.deskTab = { qc: 'mine' };
  S.qcDeskOrderId = 'QC-1';
  S.qc = { orderId: 'QC-1', items: [], note: '', photos: [], canCheck: true, loading: true, writing: false, dirty: false, seq: 1 };
  cap = (key) => key === 'qc';
  const qcDesk = viewDesk('qc');

  // The shared desk action menu must retain its full stage workflow. Exercise
  // each floor's own member and a completed/held Design/Purchase row.
  const menuFor = (key, me, grants, item, options = {}) => {
    S.d.me = me;
    cap = (candidate) => grants.includes(candidate);
    return stageDeskActionMenuHtml(item, stages.find((s) => s.key === key), options);
  };
  const basePlant = { ...purchaseOrder, id: 'PLANT-1', asg: {}, hold: {}, apr: {},
    a: { sal: '2026-11-01', des: '2026-11-05', apr: '2026-11-08', mat: '2026-11-10' } };
  const productionMenu = menuFor('ps', { sub: 'production', role: 'editor', dept: 'Production' }, ['ps'], basePlant);
  const completionMenu = menuFor('pf', { sub: 'production', role: 'editor', dept: 'Production' }, ['pf'],
    { ...basePlant, a: { ...basePlant.a, ps: '2026-11-20' } });
  const qcMenu = menuFor('qc', { sub: 'inspector', role: 'editor', dept: 'QA / QC' }, ['qc'],
    { ...basePlant, a: { ...basePlant.a, ps: '2026-11-20', pf: '2026-11-24' } });
  const dispatchMenu = menuFor('dsp', { sub: 'dispatcher', role: 'editor', dept: 'Dispatch' }, ['dsp'],
    { ...basePlant, a: { ...basePlant.a, ps: '2026-11-20', pf: '2026-11-24', qc: '2026-11-25' } });
  const resumeMenu = menuFor('mat', { sub: 'buyer', role: 'editor', dept: 'Purchase' }, ['mat'],
    { ...purchaseOrder, hold: { mat: { note: 'Waiting for the supplier' } } });
  const reopenMenu = menuFor('mat', { sub: 'floor-manager', role: 'manager', dept: 'Management' }, ['mat'],
    { ...purchaseOrder, a: { ...purchaseOrder.a, mat: '2026-11-24' } });
  const withdrawMenu = menuFor('des', { sub: 'designer', role: 'editor', dept: 'Design' }, ['des'],
    completedOrder, { reopenOnly: true });
  const closedMenu = menuFor('mat', { sub: 'buyer', role: 'editor', dept: 'Purchase' }, ['mat'],
    { ...basePlant, id: 'CLOSED-PLANT', status: 'closed' });
  const completeMenu = menuFor('mat', { sub: 'buyer', role: 'editor', dept: 'Purchase' }, ['mat'],
    { ...basePlant, id: 'COMPLETE-PLANT', status: 'open',
      a: { sal: '2026-11-01', des: '2026-11-05', apr: '2026-11-08', mat: '2026-11-10',
        pf: '2026-11-24', qc: '2026-11-25', dsp: '2026-11-27' },
      live: { ...basePlant.live, rag: 'CLOSED' } });

  cap = originalCap;
  return { head, row, done, designTeam, dispatchTeam, foreignCanAssign, foreignCanClaim,
    delegatedPicker, purchaseDesk, qcDesk, productionMenu, completionMenu, qcMenu, dispatchMenu,
    resumeMenu, reopenMenu, withdrawMenu, closedMenu, completeMenu };
})()`);

const parse = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};
const problems = [];
const check = (cond, message) => { if (!cond) problems.push(message); };

/* ── Project Progress: six read-only columns ─────────────────── */
const head = parse(result.head).querySelector('.stage-head');
check(!!head, 'Project Progress column header is missing');
const labels = [...(head?.querySelectorAll('span') || [])].map((s) => s.textContent.trim().toLowerCase());
check(labels.join('|') === '#|stage / task|status|planned date|assigned to|done date',
  `header does not retain the six progress fields (${labels.join(', ')})`);

const progress = parse(result.row);
const row = progress.querySelector('.stage-row');
check(!!row, 'no stage row rendered');
check(row?.classList.contains('current'), 'the current stage is not highlighted');
check(row?.children.length === 6, `a progress row has ${row?.children.length} cells, expected six`);
for (const selector of ['.stage-rail', '.stage-cell', '.stage-state', '.stage-plan', '.stage-who', '.stage-done-cell']) {
  check(!!row?.querySelector(selector), `the progress row is missing ${selector}`);
}
check(/03 Dec 26/.test(row?.querySelector('.stage-plan')?.textContent || ''), 'the planned date is not shown');
check(/R\. Designer/.test(row?.querySelector('.stage-who')?.textContent || ''), 'the assigned designer is not shown');
check(/D\. TL/.test(row?.querySelector('.stage-who .who-stack')?.getAttribute('title') || ''), 'the second assignee is hidden');
check(!!row?.querySelector('.stage-done-cell .date-none'), 'an unfinished stage does not show a done-date dash');
check(!row?.querySelector('button, input, select, .pick, .act-menu, [data-act]'),
  'Project Progress still has an interactive stage control');
check(!head?.textContent.toLowerCase().includes('action'), 'Project Progress still has an Action column');

const done = parse(result.done).querySelector('.stage-row.done');
check(!!done, 'a completed stage is not recorded as complete');
check(/24 Nov 26/.test(done?.querySelector('.stage-done-cell')?.textContent || ''), 'the completed date is not shown');
check(!/R\. Designer|Done by|Completed by/i.test(done?.querySelector('.stage-done-cell')?.textContent || ''),
  'the completed cell does not show a signer name');
check(!done?.querySelector('[data-lbl="Done by"], [data-lbl="Completed by"]'), 'there is no Done by column');
check(!done?.querySelector('button, input, select, .pick, .act-menu, [data-act]'),
  'a completed Project Progress row still has a reopen/action control');

/* ── Active membership, including secondary floors and Design TLs ── */
check(result.designTeam.join(',') === 'designer,design-tl,owner,admin,root',
  `Design assignee choices are not the active Design accounts (${result.designTeam.join(', ')})`);
check(result.dispatchTeam.join(',') === 'dispatcher',
  `Dispatch contains somebody outside the Dispatch floor (${result.dispatchTeam.join(', ')})`);
check(result.foreignCanAssign, 'a scoped Design assignment manager from another department cannot delegate');
check(!result.foreignCanClaim, 'a cross-department delegation tick incorrectly grants the ability to claim work');
const delegated = parse(result.delegatedPicker);
check(!!delegated.querySelector('.pick-opt[data-sub="design-tl"]'), 'a multi-department Design TL is missing from the picker');
check(!delegated.querySelector('.pick-opt[data-sub="buyer"]'), 'a Purchase member appears in Design assignee choices');
check(!delegated.querySelector('.pick-opt[data-sub="inactive"]'), 'an inactive designer appears in assignee choices');
// Role never hides a name: an Owner/Admin given a floor in Management works
// that floor, so they are offered work there like anybody else on it.
check(!!delegated.querySelector('.pick-opt[data-sub="owner"]'), 'an owner in Design is missing from assignee choices');
check(!!delegated.querySelector('.pick-opt[data-sub="admin"]'), 'an admin in Design is missing from assignee choices');
check(!!delegated.querySelector('.pick-opt[data-sub="root"]'), 'a super-admin in Design is missing from assignee choices');
check(!delegated.querySelector('.pick-opt[data-sub="manual"]'), 'a manually entered name appears in assignee choices');

/* ── Work controls are rendered on the department desk instead ── */
const desk = parse(result.purchaseDesk);
const actions = desk.querySelector('.desk-stage-actions');
check(!!actions, 'the Purchase desk has no stage action menu');
check(!!actions?.querySelector('[data-act="stage-set"][data-stage="mat"]'), 'the Purchase desk has no Mark Done action');
check(!!actions?.querySelector('[data-act="stage-hold"][data-stage="mat"]'), 'the Purchase desk has no Hold action');
check(!!actions?.querySelector('[data-act="stage-claim"][data-stage="mat"]'), 'the Purchase desk has no Accept action');
check(!!actions?.querySelector('[data-act="stage-changes"][data-stage="mat"]'), 'the Purchase desk has no Need Changes action');
const hasDeskAction = (markup, action, stage) => !!parse(markup).querySelector(`[data-act="${action}"][data-stage="${stage}"]`);
check(hasDeskAction(result.productionMenu, 'stage-set', 'ps'), 'Production start has no Mark Done action on its floor');
check(hasDeskAction(result.productionMenu, 'stage-hold', 'ps'), 'Production start has no Hold action on its floor');
check(hasDeskAction(result.completionMenu, 'stage-set', 'pf'), 'Production completion has no Mark Done action on its floor');
check(hasDeskAction(result.qcMenu, 'stage-set', 'qc'), 'QC has no Mark Done action on its desk');
check(hasDeskAction(result.dispatchMenu, 'stage-set', 'dsp'), 'Dispatch has no Mark Done action on its desk');
check(hasDeskAction(result.resumeMenu, 'stage-resume', 'mat'), 'a held Purchase step has no Resume action');
check(hasDeskAction(result.reopenMenu, 'stage-reopen', 'mat'), 'a completed Purchase step has no Reopen action');
check(hasDeskAction(result.withdrawMenu, 'stage-clear', 'des'), 'an unapproved Design drawing has no Withdraw action on the Design desk');
check(result.closedMenu === '', 'a closed order still has a stage action menu');
check(result.completeMenu === '', 'a fully completed order still has a stage action menu');
check(!desk.querySelector('.stage-row .stage-act'), 'the department desk incorrectly reuses a Project Progress action column');

/* ── QC inspection is inline on the QC desk, not on Progress ─── */
const qcDesk = parse(result.qcDesk);
const qcOpen = qcDesk.querySelector('.qc-desk-open[data-id="QC-1"]');
const qcPanel = qcDesk.querySelector('.qc-desk-panel');
check(!!qcOpen && /Close checklist/.test(qcOpen.textContent || ''), 'the QC desk exposes an inline checklist toggle');
check(!!qcPanel && !!qcPanel.querySelector('[data-qc-body="QC-1"]'), 'the selected inspection opens in its order row');
check(/Loading the inspection/.test(qcPanel?.textContent || ''), 'the inline panel has a loading state');
check(/'qc-desk-open': \(el\) => \{[\s\S]*?S\.qcDeskOrderId/.test(source), 'the inline toggle is wired to UI state');
check(/\.qc-desk-panel \{/.test(styles), 'the inline QC panel has dedicated styling');

/* ── fixed six-column grid, including the small-screen card ───── */
const block = styles.match(/\.stage-head, \.stage-row \{([^}]*)\}/);
const grid = block?.[1].match(/grid-template-columns:\s*([^;]+);/)?.[1].trim() || '';
check(grid === '24px 200px 128px 136px 220px 136px', `the progress grid is not six columns (${grid})`);
check(/\.stage-head, \.stage-wrap \.stage-list \{ min-width: 920px; \}/.test(styles), 'the responsive progress table is squeezed');
check(/"rail who who"/.test(styles), 'a small-screen progress card has no assignee line');

if (problems.length) {
  console.error('FAIL - Project Progress / department desk smoke test:');
  problems.forEach((problem) => console.error('  • ' + problem));
  process.exit(1);
}
dom.window.close();
console.log('ok - Project Progress is read-only; stage actions stay on the department desk');
process.exit(0);
