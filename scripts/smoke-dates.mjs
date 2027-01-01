/**
 * The date maths, checked against a calendar somebody can count on.
 *
 * Four things the shop reads off the screen, all of them dates: the planned day
 * of each step, how many days are left ("3d left"), how late it is ("5d late",
 * "10 day(s) overdue"), and the day a step was signed. They are worked out on
 * the server (`src/plan.ts`) so the browser never redoes date maths differently,
 * and this holds that module to a hand-counted November 2026 - Sundays off, one
 * holiday, two orders side by side.
 */
import { build as esbuild } from 'esbuild';

const built = await esbuild({
  entryPoints: ['src/plan.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const plan = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

const problems = [];
const eq = (got, want, label) => {
  if (got !== want) problems.push(`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};

const settings = {
  ...plan.DEFAULT_SETTINGS,
  dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 },
  cap: 8, tight: 3, off: [0], holidays: [],
};

/* ── working days ────────────────────────────────────────────── */
// Sunday 2026-11-01 is off; Monday to Saturday are working days.
eq(plan.addWorkingDays('2026-10-31', 1, settings), '2026-11-02', 'one working day after Saturday skips Sunday');
eq(plan.addWorkingDays('2026-11-02', 0, settings), '2026-11-02', 'zero working days stays put on a working day');
eq(plan.addWorkingDays('2026-11-01', 0, settings), '2026-11-02', 'zero working days moves off a Sunday');
eq(plan.workingDaysBetween('2026-11-02', '2026-11-08', settings), 6, 'a Monday to Sunday week has six working days');

const withHoliday = { ...settings, holidays: ['2026-11-25'] };
eq(plan.addWorkingDays('2026-11-24', 1, withHoliday), '2026-11-26', 'a holiday is not a working day');

/* ── the plan, counted by hand ───────────────────────────────── */
// Confirmed Monday 02 Nov 2026, 16 MT at 8 MT/day = 2 production days.
const order = { id: 'A', mt: 16, conf_date: '2026-11-02', due_date: '2026-11-30', o_des: null, o_pro: null, o_prd: null };
const p = plan.planOrder(order, settings);
eq(p.des, '2026-11-07', 'design is five working days after confirmation (Sat 07 Nov)');
eq(p.apr, '2026-11-10', 'approval is two working days after design, skipping Sunday');
eq(p.mat, '2026-11-16', 'material is seven working days after design, skipping Sunday');
eq(p.ps, '2026-11-17', 'production starts the working day after the later of approval and material');
eq(p.prodDays, 2, '16 MT at 8 MT/day is two production days');
eq(p.pf, '2026-11-18', 'production finishes a day after it starts');
eq(p.qc, '2026-11-19', 'QC is one working day after production');
eq(p.dsp, '2026-11-20', 'dispatch is one working day after QC');

/* ── days left, days late, overdue ───────────────────────────── */
// Today is Thursday 12 Nov 2026: Design was due Sat 07 Nov, so it is five
// calendar days late and the countdown is negative by the same amount.
const live = plan.liveStatus(order, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-12');
eq(live.stage, 'Design & BOM', 'the order sits on Design & BOM');
eq(live.stageDue, '2026-11-07', 'the step being waited on is due on its planned day');
eq(live.daysOverdue, 5, 'five calendar days overdue, counted from the planned day');
eq(live.countdown.des, -5, 'the countdown is -5 days: it is five days late');
eq(live.daysLeft, -5, 'daysLeft is the same number the row shows');
eq(live.countdown.sal, null, 'a done step has no countdown left');
eq(live.countdown.apr, -2, 'approval is two days late by the same count');
eq(live.forecastDispatch, '2026-11-25', 'a stage past its planned span is left finishing today, so the forecast follows the chain from there');
eq(live.bufferDays, 10, 'the due date is ten days after the planned dispatch');
eq(live.rag, 'AMBER', 'late but still inside the due date is AMBER');
eq(live.progress, 13, 'one of eight steps done is 13%');

// ...and two days before its date, the same step reads as time left.
const early = plan.liveStatus({ ...order, conf_date: '2026-11-20', due_date: '2026-12-31' }, { sal: '2026-11-20' }, 0, settings, {}, '2026-11-24');
eq(early.stageDue, '2026-11-26', 'design on the later order is due Thu 26 Nov');
eq(early.countdown.des, 2, 'two days left, not two days late');
eq(early.daysOverdue, 0, 'nothing is overdue before the day');
eq(early.rag, 'GREEN', 'inside its buffer with nothing late is GREEN');

/* ── two orders do not share a plan ──────────────────────────── */
const second = { id: 'B', mt: 8, conf_date: '2026-11-20', due_date: '2026-11-27', o_des: null, o_pro: null, o_prd: null };
const pB = plan.planOrder(second, settings);
eq(pB.des, '2026-11-26', 'the second order plans from its own confirmation date');
eq(pB.prodDays, 1, '8 MT at 8 MT/day is one production day');
eq(pB.pf, pB.ps, 'one production day starts and finishes on the same day');
// Order A's plan is unchanged by order B existing at all.
eq(plan.planOrder(order, settings).dsp, '2026-11-20', 'one order\'s plan does not move when another is added');

/* ── a closed order, and a red one ───────────────────────────── */
const closed = plan.liveStatus(order,
  { sal: '2026-11-02', des: '2026-11-07', apr: '2026-11-10', mat: '2026-11-16', ps: '2026-11-17', pf: '2026-11-18', qc: '2026-11-19', dsp: '2026-11-20' },
  16, settings, {}, '2026-11-25');
eq(closed.rag, 'CLOSED', 'every step done is a closed order');
eq(closed.progress, 100, 'and 100% progress');
eq(closed.daysOverdue, 0, 'a closed order is not overdue');

const red = plan.liveStatus({ ...order, due_date: '2026-11-21' }, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-12');
eq(red.rag, 'RED', 'a forecast past the due date is RED');

// Nothing late yet, and the due date two days after the planned dispatch: that
// is inside the tight line, so AMBER - and with three days of buffer it is not.
const tight = plan.liveStatus({ ...order, due_date: '2026-11-22' }, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-05');
eq(tight.bufferDays, 2, 'two days of buffer');
eq(tight.daysOverdue, 0, 'and nothing is late yet');
eq(tight.rag, 'AMBER', 'a buffer inside the tight line is AMBER even with nothing late');
const roomy = plan.liveStatus({ ...order, due_date: '2026-11-23' }, { sal: '2026-11-02' }, 0, settings, {}, '2026-11-05');
eq(roomy.bufferDays, 3, 'three days of buffer is exactly the line');
eq(roomy.rag, 'GREEN', 'and on the line is still green');

/* ── the forecast re-plans the chain that is left ───────────── */
// A stage that only STARTED late still has its remaining work ahead of it.
// Design actually finished Wed 11 Nov (planned Sat 07); today is Thu 12.
// Approval (2d) has one working day left, material (7d) has six; counted
// from today they finish Fri 13 and Thu 19, production starts Fri 20 and
// runs two days, and QC + dispatch land Tue 24 - where the old shift by
// approval's two overdue days put dispatch on Sun 22, a day the shop is shut.
const lateStart = plan.liveStatus(order, { sal: '2026-11-02', des: '2026-11-11' }, 0, settings, {}, '2026-11-12');
eq(lateStart.stage, 'Drawing Approval', 'after a late design the order sits on approval');
eq(lateStart.forecastDispatch, '2026-11-24', 'the forecast carries the remaining days of the stages still running, on working days only');

// Production has a real start stamp: started Thu 19 (planned Tue 17), today
// Fri 20 is its second and last planned day, so production finishes today,
// QC runs Saturday and dispatch is Monday - not the Sunday the old
// calendar-day shift landed on.
const started = plan.liveStatus(order,
  { sal: '2026-11-02', des: '2026-11-07', apr: '2026-11-10', mat: '2026-11-16', ps: '2026-11-19' }, 0, settings, {}, '2026-11-20');
eq(started.forecastDispatch, '2026-11-23', 'production counted from its real start, dispatch on the next working day');

// Steps finished early pull the forecast earlier than the plan: design,
// approval and material all stamped ahead of plan, production can start
// today (Tue 10), so dispatch re-plans to Fri 13 instead of the planned 20th.
const earlySteps = plan.liveStatus(order,
  { sal: '2026-11-02', des: '2026-11-04', apr: '2026-11-06', mat: '2026-11-09' }, 0, settings, {}, '2026-11-10');
eq(earlySteps.forecastDispatch, '2026-11-13', 'early finishes are real days gained, and the forecast takes them');

// Material stuck long past its span (Wed 25th, due Mon 16th): its planned
// days are spent, so it is left finishing today and the chain runs its
// downstream days on the working calendar - dispatch Mon 30th, never the
// Sunday a calendar-day shift would name.
const stuck = plan.liveStatus(order,
  { sal: '2026-11-02', des: '2026-11-07', apr: '2026-11-10' }, 0, settings, {}, '2026-11-25');
eq(stuck.forecastDispatch, '2026-11-30', 'a long-stuck stage finishes today in the re-plan and the rest runs on working days');

// Pause days already spent are never given back: the same early steps on an
// order with two recorded hold days keep the pause-shifted plan's dispatch.
const paused = plan.liveStatus({ ...order, hold_days: 2 },
  { sal: '2026-11-02', des: '2026-11-04', apr: '2026-11-06', mat: '2026-11-09' }, 0, settings, {}, '2026-11-10');
eq(paused.forecastDispatch, '2026-11-23', 'recorded pause days stay in the forecast even when steps ran early');

/* ── the row's own words ─────────────────────────────────────── */
// The browser only formats what the server worked out: one place for the maths,
// one place for the words. `3d left` is tomorrow's date, `3d late` is three days
// past it, and the calendar is the calendar on both sides.
const { JSDOM } = await import('jsdom');
const { readFileSync } = await import('node:fs');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
const script = window.document.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
window.document.body.appendChild(script);
const words = window.eval(`(() => {
  cap = () => true; render = () => {};
  S.d = { me: { sub: 'me', role: 'owner', name: 'Me' }, today: '2026-11-12', deptPeople: [],
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
      { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' } ] } };
  const o = { id: 'A', a: { sal: '2026-11-02' }, asg: {}, verif: {}, apr: {}, hold: {},
    live: { stageNo: 1, countdown: { des: -5 }, plan: { des: '2026-11-07' } } };
  const html = stageRowHtml(o, S.d.meta.stages[1], { des: '2026-11-07' });
  return {
    fmt: fmt('2026-11-07'),
    late: /5d late/.test(html),
    planChip: /07 Nov 26/.test(html),
    today: fmt(S.d.today),
  };
})()`);
eq(words.fmt, '07 Nov 26', 'a date is written the same way in the row');
eq(words.planChip, true, 'the planned chip shows the planned day');
eq(words.late, true, 'a step past its day says how late it is');
eq(words.today, '12 Nov 26', 'and today is written the same way');

/* ── which day it is ─────────────────────────────────────────── */
// Reported from a phone: "13 dec dikha raha he balki abhi 12:27 baje 14 tarikh
// shuru hui". 00:27 IST on the 14th is 18:57 UTC on the 13th, and every "today"
// in the app was the server's UTC date. The shop's date is the one on the clock
// in the office.
eq(plan.todayISO(new Date('2026-12-13T18:57:00Z')), '2026-12-14', '00:27 IST is the 14th');
eq(plan.todayISO(new Date('2026-12-13T18:29:00Z')), '2026-12-13', '23:59 IST is still the 13th');
eq(plan.todayISO(new Date('2026-12-13T12:00:00Z')), '2026-12-13', 'midday is the same day in both zones');
eq(plan.todayISO(new Date('2026-12-31T19:00:00Z')), '2027-01-01', 'and it rolls the year over in January');
eq(plan.todayISO(new Date('2026-12-13T18:57:00Z'), 'UTC'), '2026-12-13',
  'a workspace that really is on UTC keeps its own day');

if (problems.length) {
  console.error('FAIL - date maths:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
console.log('ok - plan, days left, days late and overdue all count from the same calendar');
process.exit(0);
