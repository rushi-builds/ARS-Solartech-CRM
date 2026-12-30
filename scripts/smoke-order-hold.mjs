/**
 * Holding a whole order, and letting it go again.
 *
 * A step on hold waits for a drawing. An order on hold waits for the customer -
 * the site is not ready, the advance has not come - and then nothing on that
 * order counts: no days left, no days overdue, no reminder mail. The control
 * belongs with the Design approval decision, separate from read-only Project
 * Progress, and who may press it is an Access Control tick of its own.
 *
 * This holds four things: the numbers stop (server), the plan moves on by the
 * days the order lost (server), the drawer says it in the same frame as the
 * click (browser), and nobody without the tick is shown the control at all.
 */
import { readFileSync } from 'node:fs';
import { build as esbuild } from 'esbuild';
import { JSDOM } from 'jsdom';

const problems = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) problems.push(label);
};

const planSrc = readFileSync('src/plan.ts', 'utf8');
const workerSrc = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
const cronSrc = readFileSync('src/cron.ts', 'utf8');
const rosterSrc = readFileSync('src/roster.ts', 'utf8');
const schemaSrc = readFileSync('src/schema.ts', 'utf8');
const appSrc = readFileSync('public/app.js', 'utf8');
const cssSrc = readFileSync('public/styles.css', 'utf8');

/* ── the server: nothing counts while it stands ─────────────── */
const built = await esbuild({
  entryPoints: ['src/plan.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const plan = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const settings = { ...plan.DEFAULT_SETTINGS, dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 }, cap: 8, tight: 3, off: [0], holidays: [] };

// Confirmed Mon 02 Nov 2026; today is Thu 12 Nov, five days past the design date.
const order = { id: 'H1', mt: 16, conf_date: '2026-11-02', due_date: '2026-12-31', o_des: null, o_pro: null, o_prd: null };
const running = plan.liveStatus(order, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-12');
const stopped = plan.liveStatus({ ...order, hold_at: '2026-11-10', hold_by: 'u1', hold_note: 'site not ready' }, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-12');

ok(running.daysOverdue === 5 && running.countdown.des === -5, 'an order that is running counts its five late days');
ok(stopped.held === true, 'the held order says it is held');
ok(stopped.daysOverdue === 0, 'and nothing on it is overdue', String(stopped.daysOverdue));
ok(stopped.daysLeft === null, 'and there are no days left to count', String(stopped.daysLeft));
ok(Object.values(stopped.countdown).every((v) => v === null), 'no step on it counts down');
ok(stopped.holdNote === 'site not ready' && stopped.heldBy === 'u1', 'the reason and the person travel with the hold');
ok(stopped.holdDays === 3, 'three working days stopped so far (Tue 10, Wed 11, Thu 12)', String(stopped.holdDays));
ok(stopped.stage === running.stage, 'holding an order does not move it back a step');

// The pause is remembered: a released order's plan moves on by the days it lost.
const paused = plan.planOrder({ ...order, hold_days: 5 }, settings);
const fresh = plan.planOrder(order, settings);
ok(fresh.dsp === '2026-11-20', 'the untouched plan dispatches Fri 20 Nov', fresh.dsp);
// Saturday is a working day in this shop (only Sunday is off), so five working
// days from Fri 20 Nov is Thu 26 Nov.
ok(paused.dsp === '2026-11-26', 'five working days of hold move dispatch to Thu 26 Nov', paused.dsp);
ok(paused.ps > fresh.ps && paused.qc > fresh.qc, 'and every step after the hold moves with it');

/* ── the schema and the route ───────────────────────────────── */
// The hold's own version was 40; connections moved it on, so this asks for 40
// or later rather than pinning a number another feature owns.
ok(/SCHEMA_VERSION = (4[0-9]|[5-9]\d)/.test(schemaSrc), 'the database is versioned for it');
ok(/ALTER TABLE orders ADD COLUMN hold_at TEXT/.test(schemaSrc), 'the order carries its hold date');
ok(/ALTER TABLE orders ADD COLUMN hold_note TEXT/.test(schemaSrc), 'its reason');
ok(/ALTER TABLE orders ADD COLUMN hold_days INTEGER NOT NULL DEFAULT 0/.test(schemaSrc), 'and the days it has lost');

ok(/app\.post\('\/api\/orders\/:id\/hold'/.test(workerSrc), 'there is an endpoint for it');
const route = workerSrc.slice(workerSrc.indexOf("app.post('/api/orders/:id/hold'"));
const body = route.slice(0, route.indexOf('app.post(', 10) > 0 ? route.indexOf('app.post(', 10) : 4000);
ok(/guard\(c, 'hold' as Action\)/.test(body), 'and it is guarded by the hold tick');
ok(/workingDaysBetween\(since, today, settings\)/.test(body), 'a release counts the working days it lost');
ok(/hold_days = \?/.test(body), 'and adds them to the order, so the plan moves on');
ok(/Note that is the answer the floor gets|note_required/.test(body), 'a hold without a reason is refused');
ok(/if \(o\.live\.held\) continue;/.test(cronSrc), 'the alert sweep skips a held order');

/* ── the Access Control tick ────────────────────────────────── */
ok(/export const ACCESS_ACTIONS = \[[\s\S]*?'hold'/.test(planSrc), "'hold' is an access action");
ok(/ACCESS_VERSION = 13/.test(planSrc), 'the matrix rules are on version 12');
ok(/const giveHold =/.test(planSrc) && /list\.includes\('approve'\) \|\| list\.includes\('ovr'\)/.test(planSrc),
  'an upgrade gives the tick to whoever already overrides or approves');
ok(/owner: \[\.\.\.ACCESS_ACTIONS\.filter\(\(key\) => key !== 'profile_activity' && key !== 'assign_control'\), \.\.\.WORK_PAGES, 'page_settings', 'page_activity'\]/.test(planSrc),
  'owner retains hold and Activity, while profile activity and Assign control are separately granted');
ok(/\['hold', 'Hold order'\]/.test(appSrc), "the Access screen shows it as 'Hold order'");
ok(/const caps = capabilities\(head, settings\.access/.test(cronSrc), 'the Worker answers with the same matrix');
// The `das` lesson, held: the Access screen once offered a tick that
// `capabilities()` never answered, so the power was granted, drawn and refused.
ok(/const all: string\[\] = \[\.\.\.ACCESS_ACTIONS\];/.test(readFileSync('src/db.ts', 'utf8')),
  'and every tick in the list is one the capability map answers');

/* ── the UI: the control on the Design approval desk ─────────── */
ok(/function orderHoldBar\(o, options = \{\}\)/.test(appSrc), 'there is one control for it');
const barStart = appSrc.indexOf('function orderHoldBar(o, options = {})');
const barFn = appSrc.slice(barStart, appSrc.indexOf('function optimistic(mutator)'));
ok(/cap\('hold'\)/.test(barFn), 'shown only to an account with the tick');
ok(/if \(!held && !may\) return '';/.test(barFn), 'and hidden entirely from everybody else');
ok(/Order on hold/.test(barFn) && /data-act="order-hold-release"/.test(barFn), 'a held order says so and offers Release');
ok(/data-act="order-hold"/.test(barFn) && /Hold order/.test(barFn), 'any other order offers Hold order');
ok(/if \(actionInMenu\) return '';/.test(barFn)
  && /may && !actionInMenu/.test(barFn), 'the menu owns the action while the order banner keeps its status');
const approvalMenuStart = appSrc.indexOf('function designApprovalActionMenuHtml');
const approvalMenu = appSrc.slice(approvalMenuStart, appSrc.indexOf('/**', approvalMenuStart));
ok(/label: held \? 'Release order' : 'Hold order'/.test(approvalMenu)
  && /act: held \? 'order-hold-release' : 'order-hold'/.test(approvalMenu)
  && !/\bdescription:/.test(approvalMenu)
  && /Selecting Hold stops every day count and reminder\./.test(approvalMenu),
  'Hold and Release are concise choices with the final stop-counts note');

// The order-level action is in the approval menu; Project Progress remains read-only.
const designAt = appSrc.indexOf('function viewDesign()');
const designEnd = appSrc.indexOf('const waiting = cap', designAt);
const approvalDesk = appSrc.slice(designAt, designEnd > designAt ? designEnd : designAt + 18000);
ok(/const approvalHold = isApproval \? orderHoldBar\(o, \{ actionInMenu: true \}\) : ''/.test(approvalDesk)
  && /class="dsg-approval-tools"[\s\S]*?\$\{approvalActions\}[\s\S]*?\$\{approvalHold\}/.test(approvalDesk),
  'the order hold status appears beside the approval dropdown');
const progress = appSrc.slice(appSrc.indexOf('<section class="card tight progress-card"'), appSrc.indexOf('<details class="card tight drawer-details"'));
ok(progress.length > 0 && !/orderHoldBar|data-act="order-hold/.test(progress),
  'read-only Project Progress has no whole-order Hold action');

// The handler paints first, then asks.
const handler = appSrc.slice(appSrc.indexOf("'order-hold': (el) => {"), appSrc.indexOf("'stage-hold': (el) => {"));
ok(/previewOrderHold\(id, true, note\)/.test(handler), 'holding previews the record');
ok(handler.indexOf('previewOrderHold') < handler.indexOf('await '), 'before it waits for the server');
ok(/closeModal\(\);\s*try \{/.test(handler), 'and the dialog closes on the click');
ok(/preview\.rollback\(\)/.test(handler), 'a refusal puts it back');

const release = appSrc.slice(appSrc.indexOf("'order-hold-release': async (el) => {"), appSrc.indexOf("'stage-hold': (el) => {"));
ok(release.indexOf('previewOrderHold(id, false)') < release.indexOf('await '), 'releasing paints before it waits too');

ok(/\.order-hold \{/.test(cssSrc) && /\.stage-badge\.hold \{/.test(cssSrc), 'and it is styled');

/* ── the browser: the record the drawer reads ───────────────── */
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
    me: { sub: 'u1', role: 'owner', name: 'Owner', dept: 'Super Admin' },
    today: '2026-11-12',
    orders: [], deptPeople: [{ dept: 'Design', sub: 'u9', name: 'R. Designer' }],
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
      { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' } ] },
  };
  const make = () => ({
    id: 'H1', customer: 'ACME', mt: 16, conf_date: '2026-11-02', hold_at: null, hold_by: null, hold_note: null, hold_days: 0,
    a: { sal: '2026-11-02' }, asg: {}, verif: {}, apr: {}, hold: {},
    live: { held: false, stage: 'Design & BOM', stageNo: 1, daysOverdue: 5, daysLeft: -5,
      countdown: { des: -5, apr: -2 }, holdDays: 0, plan: { des: '2026-11-07' } },
  });
  S.d.orders = [make()];

  // Holding: the record the drawer reads changes at once.
  previewOrderHold('H1', true, 'site not ready');
  const held = S.d.orders[0];
  const bold = {
    at: held.hold_at,
    note: held.hold_note,
    liveHeld: held.live.held,
    overdue: held.live.daysOverdue,
    left: held.live.daysLeft,
    countdown: Object.values(held.live.countdown).every((v) => v === null),
    bar: /Order on hold/.test(orderHoldBar(held)),
    why: /site not ready/.test(orderHoldBar(held)),
    insight: /On hold/.test(progressInsightText(held, S.d.meta.stages)),
    badge: /Order on hold/.test(orderHoldBar(held)),
  };

  // Releasing: it runs again, and it keeps the days it lost.
  S.d.orders[0].live.holdDays = 4;
  previewOrderHold('H1', false);
  const back = S.d.orders[0];
  const released = {
    liveHeld: back.live.held,
    at: back.hold_at,
    days: back.hold_days,
    bar: /Hold order/.test(orderHoldBar(back)),
    quiet: /stops every day count/.test(orderHoldBar(back)),
  };

  // A row on a held order says it is paused, not that it has no date.
  S.d.orders = [make()];
  previewOrderHold('H1', true, 'site not ready');
  const rowHtml = stageRowHtml(S.d.orders[0], S.d.meta.stages[1], {});
  const row = { paused: /stage-chip hold/.test(rowHtml) && /On Hold/.test(rowHtml), late: /5d late/.test(rowHtml) };

  // Nothing without the tick: the control is not drawn at all.
  cap = (k) => k !== 'hold';
  const hidden = orderHoldBar(make());
  cap = () => true;
  return { bold, released, row, hidden };
})()`);

ok(out.bold.at === '2026-11-12', 'holding stamps today on the order');
ok(out.bold.note === 'site not ready' && out.bold.liveHeld === true, 'with the reason, and the drawer reads it at once');
ok(out.bold.overdue === 0 && out.bold.left === null && out.bold.countdown, 'and every count on it stops in the same frame');
ok(out.bold.bar && out.bold.why, 'the approval-desk banner names the hold and its reason');
ok(out.bold.insight, 'the compact Progress insight says the order is on hold');
ok(out.released.liveHeld === false && out.released.at === null, 'releasing clears the hold');
ok(out.released.days === 4, 'and keeps the working days it lost', String(out.released.days));
ok(out.released.bar && out.released.quiet, 'the line goes back to offering Hold order');
ok(out.row.paused && !out.row.late, 'a row on a held order reads paused, not late');
ok(out.hidden === '', 'an account without the tick is not shown the control at all');

if (problems.length) {
  console.error('FAIL - order hold:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
console.log('ok - a held order stops counting, says why, and is nobody else\'s button');
process.exit(0);
