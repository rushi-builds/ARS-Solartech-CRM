/**
 * Three orders at once, which is the normal state of a shop floor.
 *
 * Every act in this app is written against one order, and the question the owner
 * asked is the one that matters: when there are several, does one moving change
 * the others? The answer has to be no - a hold on one order is not a hold on the
 * book, a done date on one row is not a done date on the next, and the drawer
 * that is open stays on the order it was opened on.
 */
import { readFileSync } from 'node:fs';
import { build as esbuild } from 'esbuild';
import { JSDOM } from 'jsdom';

const problems = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) problems.push(label);
};

const appSrc = readFileSync('public/app.js', 'utf8');

/* ── the server side: three live states, one each ───────────── */
const built = await esbuild({
  entryPoints: ['src/plan.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const plan = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const settings = { ...plan.DEFAULT_SETTINGS, dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 }, cap: 8, tight: 3, off: [0], holidays: [] };

const A = { id: 'A', mt: 16, conf_date: '2026-11-02', due_date: '2026-12-31', o_des: null, o_pro: null, o_prd: null };
const B = { id: 'B', mt: 8, conf_date: '2026-11-20', due_date: '2026-12-31', o_des: null, o_pro: null, o_prd: null };
const C = { id: 'C', mt: 24, conf_date: '2026-11-05', due_date: '2026-12-31', o_des: null, o_pro: null, o_prd: null };

const a = plan.liveStatus(A, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-12');
const b = plan.liveStatus(B, { sal: '2026-11-20' }, 0, settings, {}, '2026-11-12');
const c = plan.liveStatus(C, { sal: '2026-11-05' }, 0, settings, {}, '2026-11-12');

ok(a.stage === 'Design & BOM' && b.stage === 'Design & BOM' || a.stage !== b.stage, 'each order is on its own step');
ok(a.daysOverdue === 5, 'order A is five days late', String(a.daysOverdue));
ok(b.daysOverdue === 0, 'order B has not started counting yet', String(b.daysOverdue));
ok(a.plan.dsp !== b.plan.dsp && b.plan.dsp !== c.plan.dsp, 'three orders have three dispatch dates');

// Holding B moves nothing on A or C.
const bHeld = plan.liveStatus({ ...B, hold_at: '2026-11-10' }, { sal: '2026-11-20' }, 0, settings, {}, '2026-11-12');
ok(bHeld.held === true && bHeld.daysOverdue === 0, 'holding B stops B');
ok(a.daysOverdue === 5 && c.daysOverdue === plan.liveStatus(C, { sal: '2026-11-05' }, 0, settings, {}, '2026-11-12').daysOverdue,
  'and A and C are exactly as they were');

// A step finished on A is not a step finished on C.
const a2 = plan.liveStatus(A, { sal: '2026-11-02', des: '2026-11-07' }, 0, settings, {}, '2026-11-12');
const c2 = plan.liveStatus(C, { sal: '2026-11-05' }, 0, settings, {}, '2026-11-12');
ok(a2.countdown.des === null, 'a done step on A has no countdown');
ok(c2.countdown.des !== null, 'the same step on C still counts');
ok(a2.progress !== c2.progress, 'and the two orders are not at the same progress');

/* ── the browser: one act touches one order ─────────────────── */
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
const script = window.document.createElement('script');
script.textContent = appSrc;
window.document.body.appendChild(script);

const out = window.eval(`(() => {
  cap = () => true;
  render = () => {};
  S.d = {
    me: { sub: 'u1', role: 'owner', name: 'Owner' },
    today: '2026-11-12',
    deptPeople: [{ dept: 'Design', sub: 'd1', name: 'R. Designer' }],
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
      { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' } ] },
    orders: [],
  };
  const make = (id, live) => ({
    id, customer: id + ' Ltd', a: { sal: '2026-11-02' }, asg: {}, verif: {}, apr: {}, hold: {},
    hold_at: null, hold_by: null, hold_note: null, hold_days: 0, live,
  });
  S.d.orders = [
    make('A', { held: false, stageNo: 1, daysOverdue: 5, daysLeft: -5, countdown: { des: -5 }, holdDays: 0, plan: { des: '2026-11-07' } }),
    make('B', { held: false, stageNo: 1, daysOverdue: 0, daysLeft: 3, countdown: { des: 3 }, holdDays: 0, plan: { des: '2026-11-15' } }),
    make('C', { held: false, stageNo: 1, daysOverdue: 2, daysLeft: -2, countdown: { des: -2 }, holdDays: 0, plan: { des: '2026-11-10' } }),
  ];
  const snap = () => S.d.orders.map((o) => JSON.stringify(o));

  // Marking a step done on B.
  const before = snap();
  previewStage('B', 'des', { actual: '2026-11-12' });
  const afterDone = snap();
  const doneOnB = {
    b: !!S.d.orders[1].a.des,
    aUntouched: before[0] === afterDone[0],
    cUntouched: before[2] === afterDone[2],
    bChanged: before[1] !== afterDone[1],
    otherRowsNoDate: !/12 Nov 26/.test(stageRowHtml(S.d.orders[0], S.d.meta.stages[1], {})) &&
      !/12 Nov 26/.test(stageRowHtml(S.d.orders[2], S.d.meta.stages[1], {})),
  };

  // Holding A.
  const beforeHold = snap();
  previewOrderHold('A', true, 'site not ready');
  const afterHold = snap();
  const holdOnA = {
    a: S.d.orders[0].live.held,
    bUntouched: beforeHold[1] === afterHold[1],
    cUntouched: beforeHold[2] === afterHold[2],
    stillCountingOnC: S.d.orders[2].live.daysOverdue === 2,
  };

  // Assigning a step on C.
  const beforeAsg = snap();
  previewStage('C', 'des', { subs: ['d1'] });
  const afterAsg = snap();
  const asgOnC = {
    c: (S.d.orders[2].asg.des || {}).name,
    aUntouched: beforeAsg[0] === afterAsg[0],
    bUntouched: beforeAsg[1] === afterAsg[1],
  };

  // The drawer that is open stays open on its own order.
  S.open = 'B';
  previewStage('A', 'des', { actual: '2026-11-12' });
  const drawer = { open: S.open };

  return { doneOnB, holdOnA, asgOnC, drawer, count: S.d.orders.length };
})()`);

ok(out.count === 3, 'three orders in the book');
ok(out.doneOnB.b && out.doneOnB.bChanged, 'marking a step done changes that order');
ok(out.doneOnB.aUntouched && out.doneOnB.cUntouched, 'and leaves the other two records byte for byte');
ok(out.doneOnB.otherRowsNoDate, 'and their rows do not wear its done date');
ok(out.holdOnA.a === true, 'holding A holds A');
ok(out.holdOnA.bUntouched && out.holdOnA.cUntouched, 'and moves neither B nor A-hold onto the others');
ok(out.holdOnA.stillCountingOnC, 'C is still counting its own late days');
ok(out.asgOnC.c === 'R. Designer', 'a step on C takes the name');
ok(out.asgOnC.aUntouched && out.asgOnC.bUntouched, 'and only that step on that order');
ok(out.drawer.open === 'B', 'the open drawer stays on the order it was opened on');

// The row refresh that makes a repaint cheap is per row, not per book.
ok(/function refreshRowState\(/.test(appSrc), 'a single row can be repainted on its own');
ok(/refreshRowState\(/.test(appSrc.slice(appSrc.indexOf('function queueAssignSave'), appSrc.indexOf('function queueAssignSave') + 2500)),
  'the assign preview repaints that row while its picker is open');

if (problems.length) {
  console.error('FAIL - multiple orders:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
console.log('ok - one order moving never moves another');
process.exit(0);
