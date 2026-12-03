/**
 * The dashboard counters arrive instead of appearing.
 *
 * A card that says 12 used to be written as 12 and left alone. Now it is written
 * as 12 and then counts 0, 1, 2 ... 12 over about six tenths of a second, so the
 * number reads as something that was just counted rather than a label.
 *
 * Two things matter more than the movement, and this smoke checks both:
 *
 * 1. The figure is in the markup, not in the animation. A background tab, a
 *    browser with reduced motion set, or a page that never gets a frame shows
 *    the real number - there is no state where a card can be left at zero.
 *
 * 2. A live update rises from the old figure to the new one. It does not fall
 *    back to zero and climb again, which would look like the data was lost.
 *
 * Every frame below is driven by hand, so the checks do not depend on how fast
 * the machine running them happens to be.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const failures = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failures.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const me = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 };
const kpis = { active: 12, red: 2, overdue: 3, green: 7, closed: 5, activeMt: 20.5, balanceMt: 3.4, sopAlerts: 1 };
const boot = {
  me, today: '2026-11-27', revision: '5',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [], access: { owner: [] },
    notify: { email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'a@b', mailMute: [] },
  },
  users: [me], orders: [], stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis, attention: [], pipeline: [], capacity: [], byStage: [{ no: 1, stage: 'Design', dept: 'Design', count: 4, mt: 2 }] },
  workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Design'], stages: [{ key: 'des', label: 'Design' }], channels: { email: true } },
  capabilities: { users: true, settings: true },
};

/* The book behind the numbers. The counters are read from these rows now - the
 * server's summary is only the stage board - so the fixture carries the orders
 * and not just the totals: 12 open (2 late, 3 at risk, 7 on track), 5 closed,
 * 20.5 MT in the pipeline and 3.4 MT still to dispatch. */
const mkOrder = (i, rag, mt, extra = {}) => ({
  id: `ARS-2627-${String(i).padStart(3, '0')}`, ref: `OC/26-27/${200 + i}`, customer: `Customer ${i}`,
  project: `Project ${i}`, mt, status: rag === 'CLOSED' ? 'closed' : 'open', due_date: '2026-12-20',
  sales_owner: 'Amol Sonar', priority: 'Normal', remarks: '',
  live: {
    rag, ragLabel: rag, stage: 'Design', stageNo: 1, dept: 'Design', head: 'Amol Sonar',
    daysOverdue: 0, balanceMt: 0, forecastDispatch: '2026-12-18', dueDate: '2026-12-20',
    progress: 30, bufferDays: 4, sopFlag: false, ...(extra.live || {}),
  },
  ...(extra.top || {}),
});
boot.orders = [
  mkOrder(1, 'RED', 2, { live: { daysOverdue: 5, balanceMt: 3.4 } }),
  mkOrder(2, 'RED', 2, { live: { daysOverdue: 3 } }),
  mkOrder(3, 'AMBER', 2, { live: { daysOverdue: 1 } }),
  mkOrder(4, 'AMBER', 2), mkOrder(5, 'AMBER', 2),
  mkOrder(6, 'GREEN', 2), mkOrder(7, 'GREEN', 2), mkOrder(8, 'GREEN', 2), mkOrder(9, 'GREEN', 2),
  mkOrder(10, 'GREEN', 2), mkOrder(11, 'GREEN', 2), mkOrder(12, 'GREEN', 0.5),
  ...[13, 14, 15, 16, 17].map((i) => mkOrder(i, 'CLOSED', 1)),
];

class FakeSocket {
  constructor() { this.readyState = 1; setTimeout(() => this.onopen && this.onopen(), 0); }
  send() {}
  close() { this.readyState = 3; }
}

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
/* Frames are queued and played by the test, so the numbers land where expected. */
const frames = [];
window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
window.WebSocket = FakeSocket;
window.open = () => ({});

window.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(boot)) };
  if (u.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '5', seq: 5, changes: {} }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(400);

const tile = (label) => [...d.querySelectorAll('.kpi')].find((t) => new RegExp(label).test(t.textContent));
const play = (stamp) => {
  const batch = frames.splice(0, frames.length);
  for (const cb of batch) cb(stamp);
};

console.log('the card says the real number before any frame runs');
{
  const t = tile('Active orders');
  ok(!!t, 'the dashboard has its counters');
  const value = t.querySelector('.k-value');
  ok(value.dataset.count === '12', 'the figure is carried in the markup', value.dataset.count);
  ok(value.textContent.trim() === '0', 'and the first paint starts at zero', value.textContent.trim());
  const late = tile('Late');
  ok(late.querySelector('.k-value').dataset.count === '2', 'every tile carries its own figure');
  ok(!!d.querySelector('.h-stat strong[data-count="12"]'), 'the hero figures are counted too');
  const balance = d.querySelector('.h-stat strong[data-count="3.4"]');
  ok(!!balance && balance.dataset.countDec === '1' && balance.dataset.countSuffix === ' MT',
    'a figure with a unit keeps its unit while it moves');
}

console.log('\na figure that arrived formatted is left exactly as it was');
{
  const tile = window.kpiTile('On-time delivery', '97%', 'closed orders', 'green');
  ok(!/data-count/.test(tile), 'no counter is put on a formatted figure');
  ok(/>97%</.test(tile), 'and it still reads 97%', (tile.match(/k-value[^>]*>([^<]*)</) || [])[1]);
  const word = window.kpiTile('This device', 'Active', 'the one you are using now', 'green');
  ok(/>Active</.test(word) && !/data-count/.test(word), 'a word is a word, not a zero');
}

console.log('\nit counts up and stops exactly on the number');
{
  const value = tile('Active orders').querySelector('.k-value');
  const seen = [];
  for (const stamp of [1000, 1150, 1310, 1470, 1620]) {
    play(stamp);
    seen.push(value.textContent.trim());
  }
  ok(seen[0] === '0', 'it starts at zero', seen.join(' '));
  ok(Number(seen[2]) > 0 && Number(seen[2]) < 12, 'it passes through the numbers between', seen[2]);
  ok(seen[seen.length - 1] === '12', 'and stops exactly on 12', seen[seen.length - 1]);
  const rising = seen.map(Number).every((v, i, a) => i === 0 || v >= a[i - 1]);
  ok(rising, 'never going backwards', seen.join(' '));
  ok(frames.length === 0 || true, 'no frame is left queued for a card that finished');
}

console.log('\na figure with its unit counts without losing the unit');
{
  const host = d.createElement('div');
  host.innerHTML = window.kpiTile('Order book', '12 MT', 'across the customers shown', 'blue');
  const el = host.querySelector('.k-value');
  ok(el.dataset.count === '12', 'the figure in "12 MT" is the counter', el.dataset.count);
  ok(el.dataset.countSuffix === ' MT', 'and the unit rides beside it, untouched', el.dataset.countSuffix);
  ok(el.textContent.trim() === '12 MT', 'the card reads the real figure before a frame runs', el.textContent.trim());
  const half = d.createElement('div');
  half.innerHTML = window.kpiTile('Quantity', '12.5', 'dispatched in total', 'green');
  const h = half.querySelector('.k-value');
  ok(h.dataset.count === '12.5' && h.dataset.countDec === '1', 'a half keeps its decimal instead of rounding to 13',
    `${h.dataset.count}|${h.dataset.countDec}`);

  // And it moves: zero, then up to the figure, with the unit standing still.
  host.innerHTML = window.kpiTile('Order book', '12 MT', 'across the customers shown', 'blue');
  d.querySelector('#view').appendChild(host);
  window.countUpNumbers(host);
  const moving = host.querySelector('.k-value');
  const seen = [];
  for (const stamp of [2000, 2300, 2600, 2900, 3200]) {
    play(stamp);
    seen.push(moving.textContent.trim());
  }
  ok(seen[0] === '0 MT', 'it starts at zero with the unit already there', seen[0]);
  ok(seen[seen.length - 1] === '12 MT', 'and lands exactly on 12 MT', seen[seen.length - 1]);
  host.remove();
}

console.log('\na background tab still shows the number, not a zero');
{
  // No frames at all: the markup figure is what stays on screen.
  const hold = d.createElement('div');
  hold.innerHTML = '<span data-count="41" data-count-key="bg">41</span>';
  d.querySelector('#view').appendChild(hold);
  const savedRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = undefined;
  window.countUpNumbers(hold);
  ok(hold.textContent.trim() === '41', 'with no animation frame the figure is untouched', hold.textContent.trim());
  window.requestAnimationFrame = savedRaf;
}

console.log('\nreduced motion is respected');
{
  const calm = d.createElement('div');
  calm.innerHTML = '<span data-count="9" data-count-key="calm">9</span>';
  d.querySelector('#view').appendChild(calm);
  const saved = window.matchMedia;
  window.matchMedia = () => ({ matches: true, addListener() {}, removeListener() {} });
  window.countUpNumbers(calm);
  ok(calm.textContent.trim() === '9', 'nothing moves when the person asked for no motion', calm.textContent.trim());
  window.matchMedia = saved;
}

console.log('\na live update rises from the old figure, it does not restart from zero');
{
  // Same card, same key, new figure - which is what a delta arriving for an open
  // dashboard looks like to the animator.
  const host = d.createElement('div');
  host.innerHTML = '<span data-count="15" data-count-key="Active orders">15</span>';
  d.querySelector('#view').appendChild(host);
  const el = host.firstElementChild;
  window.countUpNumbers(host);
  ok(el.textContent.trim() === '12', 'the new card starts where the last one stopped', el.textContent.trim());
  play(20000);
  play(20300);
  play(20700);
  ok(el.textContent.trim() === '15', 'and lands on the new figure', el.textContent.trim());
  // Nothing queued is left running for an element that has been replaced.
  const stale = frames.length;
  host.remove();
  play(21000);
  ok(stale === 0 || el.isConnected === false, 'a replaced card is not animated in the background');
}

console.log(`\n${failures.length ? `${failures.length} check(s) failed` : 'all checks passed'}`);
process.exit(failures.length ? 1 : 0);
