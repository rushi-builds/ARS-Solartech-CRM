#!/usr/bin/env node
/**
 * The Today board: three questions, and a way to the whole list.
 *
 * "Mine" used to be one answer built from two different questions - the steps
 * with my name on them, and the steps on my department's desk. A department head
 * asking "what is mine" got their floor's work and called it their own. It is
 * three buttons now: Everyone, Me, My dept.
 *
 * And a list cut to eight rows needs a way to the ninth. The old sentence
 * ("Open Orders for the rest") was a dead end: it named a destination without
 * being one.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

const STAGES = [
  { key: 'des', label: 'Design', actual: 'Designer', dept: 'Design', no: 1 },
  { key: 'prd', label: 'Production', actual: 'Production', dept: 'Production', no: 2 },
  { key: 'dsp', label: 'Dispatch', actual: 'Dispatch', dept: 'Dispatch', no: 3 },
];
const me = { sub: 'u1', name: 'Amol Sonar', role: 'manager', dept: 'Design', email: 'amol@ars.test', active: 1 };

// Ten live orders: four on the Design desk (two of them on my name), four on
// Production, two waiting to go out.
const plan = [
  ['des', 'Amol Sonar', -5], ['des', 'Amol Sonar', -1], ['des', 'Ravi Deshmukh', 0], ['des', 'Priya', 2],
  ['prd', 'Saurabh', -2], ['prd', 'Saurabh', 1], ['prd', 'Kiran', 3], ['prd', 'Kiran', 4],
  ['dsp', 'Neha', -3], ['dsp', 'Neha', 5],
];
const done = (stage) => (stage === 'prd' ? { des: '2026-11-20' } : stage === 'dsp' ? { des: '2026-11-20', prd: '2026-11-22' } : {});
const orders = plan.map(([stage, who, daysLeft], i) => {
  const meta = STAGES.find((s) => s.key === stage);
  return {
    id: `ARS-2627-${100 + i}`, customer: `Customer ${i}`, mt: 2, status: 'open',
    due_date: '2026-12-20', priority: 'Normal',
    a: done(stage),
    asg: { [stage]: { name: who } },
    live: {
      rag: 'GREEN', stage: meta.label, dept: meta.dept, daysLeft, ragLabel: 'On track',
      balanceMt: 1, progress: 30, bufferDays: 3, daysOverdue: 0,
    },
  };
});

const boot = {
  me, today: '2026-11-27', revision: '5', seq: 5,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { manager: [] }, notify: { email: false, mailMute: [] },
  },
  users: [me], orders, stages: [], dispatches: [], notifications: [], alerts: [],
  accessRequests: [], deptPeople: [], workload: { rows: [], unassigned: 0 },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  meta: { depts: ['Design', 'Production', 'Dispatch'], stages: STAGES, channels: {} },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/dashboard', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.fetch = async (p) => {
  const url = String(p);
  const json = (b) => ({ ok: true, status: 200, json: async () => b });
  if (url.includes('/api/bootstrap')) return json(JSON.parse(JSON.stringify(boot)));
  if (url.includes('/api/delta')) return json({ revision: '5', seq: 5, changes: {} });
  return json({ ok: true });
};
const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));
await wait(450);

const view = () => d.querySelector('#view');
const card = () => [...view().querySelectorAll('.card')].find((c) => /Who does what next/.test(c.textContent));
const rows = () => [...(card()?.querySelectorAll('.today-row') || [])];
const switchBtn = (scope) => card()?.querySelector(`.scope-btn[data-scope="${scope}"]`);
const click = async (el) => {
  el?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(220);
};
const labels = () => [...(card()?.querySelectorAll('.scope-btn') || [])].map((b) => b.textContent.trim());

console.log('\nthe board asks three questions, not one');
{
  ok(labels().join(' | ') === 'Everyone | Me | My dept', 'Everyone, Me and My dept', labels().join(' | '));
  ok(!!switchBtn('all')?.classList.contains('on'), 'it opens on Everyone');
  ok(!switchBtn('me')?.classList.contains('on') && !switchBtn('dept')?.classList.contains('on'),
    'and neither narrow answer is pretended');
  ok(/Every live step in the plant/.test(switchBtn('all')?.getAttribute('title') || ''),
    'each button says what it will show');
}

console.log('\nMe means my name, My dept means my floor');
{
  const all = rows().length;
  ok(all === 8, 'the board draws eight rows at a time', String(all));
  await click(switchBtn('me'));
  const mine = rows();
  ok(mine.length === 2, 'Me shows only the steps with my name on them', String(mine.length));
  ok(mine.every((r) => /Amol Sonar/.test(r.textContent)), 'and every one of them is mine');
  ok(window.eval('S.todayScope') === 'me', 'the card remembers the answer');

  await click(switchBtn('dept'));
  const dept = rows();
  ok(dept.length === 4, 'My dept shows the steps on the Design desk', String(dept.length));
  ok(dept.some((r) => /Ravi Deshmukh/.test(r.textContent)), 'including somebody else on that desk');
  ok(!dept.some((r) => /Saurabh/.test(r.textContent)), 'and none from Production');

  await click(switchBtn('all'));
  ok(rows().length === 8, 'Everyone brings the whole book back');
}

console.log('\na cancelled partial order is not live work');
{
  const savedOrders = window.eval('JSON.stringify(S.d.orders)');
  window.eval(`S.d.orders = ${JSON.stringify([{
    id: 'CANCELLED-1', customer: 'Cancelled job', status: 'cancelled', a: {},
    asg: { des: { sub: 'u1', name: 'Amol Sonar' } },
    live: { rag: 'RED', stage: 'Design', dept: 'Design', daysLeft: -5, daysOverdue: 5 },
  }])}; S.todayScope = 'all';`);
  const board = window.document.createElement('div');
  board.innerHTML = window.eval('todayBoard()');
  ok(/Nothing is live right now/.test(board.textContent) && !/Cancelled job/.test(board.textContent),
    'the board excludes cancelled unfinished stages');
  window.eval(`S.d.orders = JSON.parse(${JSON.stringify(savedOrders)}); S.todayScope = 'all';`);
}

console.log('\nshared work and extra departments');
{
  const savedMe = window.eval('JSON.stringify(S.d.me)');
  const savedOrders = window.eval('JSON.stringify(S.d.orders)');
  window.eval(`
    S.d.me.dept = 'Production'; S.d.me.depts = JSON.stringify(['Production', 'Dispatch']);
    S.d.orders[0].asg.des = { sub:'other', name:'Other', all:[{sub:'other', name:'Other'}, {sub:'u1', name:'Amol Sonar'}] };
    S.d.orders[2].asg.des = { sub:'another', name:'Amol Sonar', all:[{sub:'another', name:'Amol Sonar'}] };
    S.todayScope = 'me'; render();
  `);
  await wait(200);
  const mine = rows();
  ok(mine.some((r) => /Customer 0/.test(r.textContent)), 'Me finds a person who is not the first assignee');
  ok(!mine.some((r) => /Customer 2/.test(r.textContent)), 'Me does not confuse different accounts with the same name');
  await click(switchBtn('dept'));
  const dept = rows();
  ok(dept.length === 6, 'My dept covers both Production and Dispatch', String(dept.length));
  ok(dept.some((r) => /Customer 4/.test(r.textContent)) && dept.some((r) => /Customer 8/.test(r.textContent)), 'both departments are represented');
  window.eval(`S.d.me = ${savedMe}; S.d.orders = ${savedOrders}; S.todayScope = 'all'; render();`);
  await wait(200);
}

console.log('\nproduction start and completion assignments');
{
  const saved = window.eval('JSON.stringify({me:S.d.me,orders:S.d.orders,stages:S.d.meta.stages})');
  window.eval(`
    S.d.me.dept = 'Production';
    S.d.meta.stages = [{key:'ps', actual:'Production', dept:'Production'}, {key:'pf', actual:'Production', dept:'Production'}];
    S.d.orders = [{id:'PROD-1',customer:'Production job',a:{}, asg:{
      ps:{sub:'u1',name:'Amol Sonar'}, pf:{sub:'u2',name:'Colleague'}},
      live:{rag:'GREEN',daysLeft:2}}];
    S.todayScope = 'me'; render();
  `);
  await wait(200);
  ok(rows().some((r) => /Production job/.test(r.textContent)), 'Me includes the production start assignee');
  ok(rows().some((r) => /Colleague/.test(r.textContent) && /Amol Sonar/.test(r.textContent)), 'the current production team includes start and completion');
  window.eval("S.d.orders[0].a.ps = '2026-12-01'; render();");
  await wait(200);
  ok(rows().length === 0, 'a finished production start no longer counts as active work');
  window.eval(`{const saved = ${saved}; S.d.me=saved.me; S.d.orders=saved.orders; S.d.meta.stages=saved.stages; S.todayScope='all'; render();}`);
  await wait(200);
}

console.log('\nan empty answer says whose work it is, and offers the way back');
{
  const was = window.eval('S.d.me.name');
  window.eval("S.d.me.name = 'Nobody At All'; S.todayScope = 'me'; render();");
  await wait(200);
  const text = card()?.textContent || '';
  ok(/Nothing has your name on it right now/.test(text), 'Me with nothing of mine says exactly that');
  ok(/belong to other people/.test(text), 'and says whose they are');
  const back = card()?.querySelector('[data-act="today-scope"][data-scope="all"]');
  ok(!!back, 'with a button back to everyone');
  window.eval(`S.d.me.name = ${JSON.stringify(was)}; S.todayScope = 'all'; render();`);
  await wait(200);
}

console.log('\nthe rest of a long list is one click away');
{
  const more = card()?.querySelector('.today-more');
  ok(!!more, 'a list cut short says so');
  ok(/Showing the 8 most urgent of 10\./.test(more.textContent), 'with the number it is hiding', more.textContent.trim().slice(0, 60));
  const go = more.querySelector('[data-act="kpi-go"]');
  ok(!!go, 'and a real button, not a sentence pointing at one');
  ok(/See all 10 in Orders/.test(go.textContent), 'which says where it goes', go.textContent.trim());
  await click(go);
  ok(window.eval('S.view') === 'orders', 'and it goes there', window.eval('S.view'));
  ok(window.eval('S.status') === 'open', 'with the open book in front of you');
}

console.log('\nparso strip sabko, kal modal admin ko, decline sabke liye band');
{
  const seed = (items) => window.eval(`localStorage.setItem('arsHolMH', JSON.stringify({ day: '2026-11-27', items: ${JSON.stringify(items)} })); localStorage.removeItem('arsHolHide');`);
  seed([{ date: '2026-11-28', name: 'Test Holiday', scope: 'Maharashtra' }]);
  window.eval('cap = () => true;');
  const holder = window.document.createElement('div');
  holder.innerHTML = window.eval('viewDashboard()');
  const prompt = holder.querySelector('.hol-modal');
  ok(!!prompt && /Tomorrow is a holiday/.test(prompt.textContent) && /28 Nov 26/.test(prompt.textContent) && /Test Holiday/.test(prompt.textContent), 'tomorrow holiday presents center modal to settings holder', prompt ? prompt.textContent.trim().slice(0, 90) : 'missing');
  ok(!!prompt && !!prompt.querySelector('[data-act="hol-prompt-add"][data-date="2026-11-28"]') && !!prompt.querySelector('[data-act="hol-prompt-hide"][data-date="2026-11-28"]'), 'approve and decline both carry the date');
  ok(!!prompt && /Approve · Add holiday/.test(prompt.textContent) && !!prompt.querySelector('.hol-modal-chip'), 'chip carries date and name, approve reads Approve · Add holiday', prompt ? prompt.textContent.trim().slice(0, 90) : 'missing');
  ok(!!holder.querySelector('.hol-strip'), 'and the strip sits underneath for everyone');
  window.document.body.appendChild(holder);
  const xBtn = holder.querySelector('.hol-modal [data-act="hol-prompt-close"]');
  ok(!!xBtn, 'and a cancel cross sits top-right');
  if (xBtn) xBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  const afterX = window.document.createElement('div');
  afterX.innerHTML = window.eval('viewDashboard()');
  ok(!afterX.querySelector('.hol-modal') && !!afterX.querySelector('.hol-strip'), 'cross closes modal for today; strip stays');
  window.document.body.appendChild(afterX);
  const decline = afterX.querySelector('.hol-strip [data-act="hol-prompt-hide"]');
  if (decline) decline.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  const again = window.document.createElement('div');
  again.innerHTML = window.eval('viewDashboard()');
  ok(!again.querySelector('.hol-modal') && !again.querySelector('.hol-strip'), 'declined once, strip and modal both gone today');
  // An account without the settings power still sees the strip (it is the
  // office's reminder), but no modal and no buttons to press.
  seed([{ date: '2026-11-28', name: 'Test Holiday', scope: 'Maharashtra' }]);
  window.eval('S.d.settings.holidaysDismissed = [];');
  window.eval('cap = () => false;');
  const plain = window.document.createElement('div');
  plain.innerHTML = window.eval('viewDashboard()');
  const strip = plain.querySelector('.hol-strip');
  ok(!!strip && !plain.querySelector('.hol-modal') && !plain.querySelector('[data-act="hol-prompt-add"]'), 'baaki sabko strip dikhti hai, modal aur buttons nahi');
  ok(!!strip && /Only an owner can approve or decline/.test(strip.textContent), 'and the strip says the answer is the owner\'s to give');
  // Two days out the strip is already there (parso), modal waits for kal.
  seed([{ date: '2026-11-29', name: 'Parso Holiday' }]);
  window.eval('cap = () => true;');
  const early = window.document.createElement('div');
  early.innerHTML = window.eval('viewDashboard()');
  ok(!!early.querySelector('.hol-strip') && !early.querySelector('.hol-modal'), 'parso wali chhutti par strip hai, modal kal aayega');
  // Once approved (the date is in settings), the strip remains for
  // everyone as plain news - tomorrow is a holiday, office closed -
  // with no buttons and no modal.
  seed([{ date: '2026-11-28', name: 'Test Holiday', scope: 'Maharashtra' }]);
  window.eval(`S.d.settings.holidays = ['2026-11-28']; cap = () => false;`);
  const confirmed = window.document.createElement('div');
  confirmed.innerHTML = window.eval('viewDashboard()');
  const doneStrip = confirmed.querySelector('.hol-strip');
  ok(!!doneStrip && /Tomorrow/.test(doneStrip.textContent) && !/is a holiday/.test(doneStrip.textContent) && /Test Holiday/.test(doneStrip.textContent) && /Office closed/.test(doneStrip.textContent), 'approved holiday shows short with its name to everyone', doneStrip ? doneStrip.textContent.trim().slice(0, 90) : 'missing');
  ok(!!doneStrip && !doneStrip.querySelector('[data-act="hol-prompt-add"]') && !confirmed.querySelector('.hol-modal'), 'with no buttons and no modal');
  ok(!!doneStrip && !!doneStrip.querySelector('[data-act="hol-strip-hide"][data-date="2026-11-28"]') && /28 Nov/.test(doneStrip.textContent), 'with date chip and its own cross to hide it here', doneStrip ? doneStrip.textContent.trim().slice(0, 90) : 'missing');
  window.document.body.appendChild(confirmed);
  const stripX = confirmed.querySelector('.hol-strip [data-act="hol-strip-hide"]');
  if (stripX) stripX.click();
  const afterStripX = window.document.createElement('div');
  afterStripX.innerHTML = window.eval('viewDashboard()');
  ok(!afterStripX.querySelector('.hol-strip'), 'the cross hides the confirmed strip in this browser');
  window.eval(`localStorage.removeItem('arsHolStripHide');`);
  window.eval(`S.d.settings.holidays = [];`);
  // A holiday weeks away stays silent on both.
  seed([{ date: '2026-12-25', name: 'Christmas' }]);
  const far = window.document.createElement('div');
  far.innerHTML = window.eval('viewDashboard()');
  ok(!far.querySelector('.hol-modal') && !far.querySelector('.hol-strip'), 'door ki chhutti par strip bhi modal bhi nahi');
}

console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
