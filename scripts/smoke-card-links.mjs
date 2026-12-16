#!/usr/bin/env node
/**
 * A card opens the list it counts.
 *
 * "Delayed 3" over a book with no way to see which three is a number to write on
 * paper. Every card on the dashboard (and the three figures in its hero) now
 * carries its destination: the page, and the filters that make the list the same
 * list the figure was counted from.
 *
 * A card that is only a total stays a card - a button that goes nowhere is worse
 * than a plain one - so this checks both directions.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const mk = (i, rag, daysOverdue, extra = {}) => ({
  id: `ARS-2627-${100 + i}`, ref: `OC/26-27/${200 + i}`, customer: `Customer ${i}`, project: `Project ${i}`,
  mt: 2, status: rag === 'CLOSED' ? 'closed' : 'open', due_date: '2026-12-20', sales_owner: 'Amol', priority: 'Normal',
  live: {
    rag, ragLabel: rag, stage: 'Design', stageNo: 1, dept: 'Design', head: 'Amol', daysOverdue,
    balanceMt: 1, forecastDispatch: '2026-12-18', dueDate: '2026-12-20', progress: 30, bufferDays: 4, sopFlag: false,
    ...(extra.live || {}),
  },
});
const orders = [
  mk(1, 'RED', 2), mk(2, 'RED', 1), mk(3, 'RED', 0),
  mk(4, 'GREEN', 0), mk(5, 'GREEN', 0),
  mk(6, 'AMBER', 4),
  mk(7, 'CLOSED', 0),
];
const me = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 };
const boot = {
  me, today: '2026-11-27', revision: '5', seq: 5,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [], access: { owner: [] },
    notify: { email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'a@b', mailMute: [] },
  },
  users: [me], orders, stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [],
    byStage: [{ no: 5, stage: 'Dispatch', dept: 'Store', count: 3, mt: 9, head: '' }] },
  workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Design'], stages: [{ key: 'des', label: 'Design', actual: 'Designer', dept: 'Design', no: 1 }], channels: { email: true } },
  capabilities: { users: true, settings: true, order: true, page_design: true, des: true },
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(450);

const click = async (el) => {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(260);
};
const view = () => d.querySelector('#view');
const goOf = (el) => { try { return JSON.parse(el.dataset.go || '{}'); } catch { return {}; } };

console.log('\nthe four figures on the dashboard say where their rows are');
const tiles = [...view().querySelectorAll('.kpi-go')];
ok(tiles.length === 4, 'all four cards are buttons', String(tiles.length));
const labels = tiles.map((t) => t.querySelector('.k-label')?.textContent.trim());
ok(labels.join(',') === 'Active orders,Will miss due date,Steps overdue,On track',
  'and they are the four on the dashboard, each saying what it counts', labels.join(','));
const goes = tiles.map(goOf);
ok(goes.every((g) => g.view === 'orders'), 'every one of them goes to the order book');
ok(goes[0].status === 'open' && !goes[0].rag && !goes[0].late, 'Active orders opens the open book',
  JSON.stringify(goes[0]));
ok(goes[1].rag === 'RED', 'Will miss due date opens the red ones', JSON.stringify(goes[1]));
ok(goes[2].late === true, 'Steps overdue opens the orders whose live step is past its date', JSON.stringify(goes[2]));
ok(goes[3].rag === 'GREEN', 'On track opens the green ones', JSON.stringify(goes[3]));

// The hero used to repeat two of these four numbers two lines above them.
ok(view().querySelectorAll('.h-stat').length === 0,
  'the hero carries no figures, so nothing on the page is counted twice');
const heroText = view().querySelector('.h-sub')?.textContent || '';
ok(/Bottleneck at Dispatch/.test(heroText), 'it says where the work is stacked instead', heroText.trim());

console.log('\nthe figure and the list are the same list');
{
  const delayed = tiles[2];
  const shown = delayed.querySelector('.k-value')?.dataset.count;
  await click(delayed);
  ok(window.eval('S.view') === 'orders', 'clicking Steps overdue lands on the order book', window.eval('S.view'));
  ok(window.eval('S.status') === 'open' && window.eval('S.lateStep') === true,
    'with the open book and the late-step switch on');
  const rows = [...view().querySelectorAll('tr.clickable')];
  ok(rows.length === 3, 'and three orders in front of you', String(rows.length));
  ok(String(rows.length) === String(shown), 'the same three the card counted', `${shown} vs ${rows.length}`);
  const filter = view().querySelector('.ob-active-filter');
  const clear = filter?.querySelector('button[data-act="ord-late-step"]');
  ok(/Showing orders with an overdue step/.test(filter?.textContent || ''), 'the active restriction is explained on the page it opened');
  ok(!!clear && /Clear filter/.test(clear.textContent), 'a labelled button can clear that restriction');
  // One click takes it off again: a figure you cannot undo is a filter that
  // traps the person who pressed it.
  if (clear) await click(clear);
  ok(window.eval('S.lateStep') === false, 'pressing Clear filter removes the restriction');
  ok(view().querySelectorAll('tr.clickable').length === 6, 'and the whole open book is back',
    String(view().querySelectorAll('tr.clickable').length));
}

console.log('\na card with nowhere to go is not a button');
{
  const plain = window.eval("kpiTile('Quantity', '12 MT', 'dispatched in total', 'green')");
  ok(!/data-act="kpi-go"/.test(plain), 'a total with no list behind it stays a card');
  ok(/class="card kpi green"/.test(plain), 'and still looks like one');
}

console.log('\nthe styles are there');
{
  const styles = readFileSync('public/styles.css', 'utf8');
  ok(/\.kpi-go \{[^}]*cursor: pointer/.test(styles), 'the card has a pointer');
  ok(/\.kpi-go:hover \.card\.kpi/.test(styles), 'and lifts on hover');
  ok(/\.kpi-go:focus-visible \.card\.kpi/.test(styles), 'and shows where the keyboard is');
  ok(/\.ob-active-filter \{/.test(styles), 'the active overdue filter has its own visible line');
}

if (fail.length) {
  console.error(`\nFAIL - card links: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
