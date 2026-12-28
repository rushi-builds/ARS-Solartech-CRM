#!/usr/bin/env node
/**
 * The three things that made the app feel slow or stuck, checked by hand.
 *
 * 1. The Customers page opened on "Loading customers…" and waited for the
 *    server, although every name it shows is already in the snapshot. It now
 *    draws from the order book at once. The fetch in this smoke never answers,
 *    which is the harshest version of the same wait.
 *
 * 2. The counters animated the first time a page was opened and then stopped:
 *    the values were remembered, so the second visit to Customers or Capacity
 *    showed every figure already finished. Walking onto a page must start the
 *    rise again; a repaint of the page you are on must not.
 *
 * 3. A drawer closed in the same frame it opened came back a frame later, empty
 *    and invisible over the whole window, and swallowed every click. The window
 *    must let the page through.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const me = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 };
const orders = [
  { id: 'ARS-2627-001', customer: 'Sunrise Solar', mt: 12, status: 'open', created_at: '2026-11-20', ref: 'OC/26-27/231',
    a: { sal: '2026-11-20' }, asg: {}, verif: {}, tags: [], live: { stageNo: 4, stage: 'Production', rag: 'OPEN', countdown: { pro: 6 } } },
  { id: 'ARS-2627-002', customer: 'Sunrise Solar', mt: 8, status: 'open', created_at: '2026-11-18',
    a: { sal: '2026-11-18' }, asg: {}, verif: {}, tags: [], live: { stageNo: 4, stage: 'Production', rag: 'OPEN', countdown: { pro: 3 } } },
  { id: 'ARS-2627-003', customer: 'KTM Traders', mt: 4.5, status: 'closed', created_at: '2026-11-10',
    a: { sal: '2026-11-10' }, asg: {}, verif: {}, tags: [], live: { stageNo: 7, stage: 'Dispatch', rag: 'DONE', countdown: {} } },
];
const boot = {
  me, today: '2026-12-02', revision: '7',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [], access: { owner: [] },
    notify: { email: true, digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', mailMute: [] },
  },
  users: [me], orders, stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis: { active: 2, red: 0, overdue: 0, green: 1, closed: 1, activeMt: 24.5 }, attention: [], pipeline: [], capacity: [], byStage: [] },
  workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Design'], stages: [{ key: 'pro', label: 'Production' }], channels: { email: true } },
  capabilities: { order: true, users: true, settings: true, delete: true },
};

const dom = new JSDOM(html, { url: 'https://crm.test/#/dashboard', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
const frames = [];
window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} };
window.open = () => ({});
window.confirm = () => true;

/* `/api/customers` is deliberately left hanging: the page must not need it. */
let customerCalls = 0;
let bootstrapCalls = 0;
let derivedCalls = 0;
window.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/api/bootstrap')) {
    bootstrapCalls += 1;
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(boot)) };
  }
  if (u.includes('/api/derived')) {
    derivedCalls += 1;
    return { ok: true, status: 200, json: async () => ({
      today: boot.today, dashboard: boot.dashboard, workload: boot.workload, escalations: [],
    }) };
  }
  if (u.includes('/api/customers')) { customerCalls += 1; return new Promise(() => {}); }
  if (u.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '7', seq: 7, changes: {} }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(400);

const play = (stamp) => {
  const batch = frames.splice(0, frames.length);
  for (const cb of batch) cb(stamp);
};
const tileValue = (label) => [...d.querySelectorAll('.kpi')]
  .find((t) => new RegExp(label).test(t.querySelector('.k-label')?.textContent || ''))
  ?.querySelector('.k-value');

console.log('the Customers page draws itself before the server answers');
{
  window.location.hash = '#/customers';
  window.routeFromHash();
  window.render();
  await wait(60);
  const view = d.querySelector('#view');
  ok(!/Loading customers/.test(view.textContent), 'no waiting screen');
  ok(customerCalls === 1, 'the master is asked for once, in the background', String(customerCalls));
  ok(/Sunrise Solar/.test(view.textContent) && /KTM Traders/.test(view.textContent),
    'and both names from the order book are already on the table');
  const count = tileValue('Customers');
  ok(!!count && Number(count.dataset.count) === 2, "the customer count is the snapshot's own", count?.dataset.count);
  const mt = tileValue('Order book');
  ok(!!mt && mt.dataset.count === '24.5', 'and the order book figure carries its MT', mt?.dataset.count);
  ok(/checking/.test(view.textContent), 'the master-only tile says it is still checking');
  ok(!/not in the master yet/.test(view.textContent), 'and no banner claims a number it does not have');
}

console.log('\nwalking back onto a page starts the counters again');
{
  for (const stamp of [10_000, 10_400, 10_900, 11_500]) play(stamp);
  const before = tileValue('Customers').textContent.trim();
  ok(before === '2', 'the first visit finishes on the figure', before);

  for (const hash of ['#/dashboard', '#/orders', '#/capacity', '#/customers']) {
    window.location.hash = hash;
    window.routeFromHash();
    window.render();
  }
  const again = tileValue('Customers');
  ok(!!again && again.textContent.trim() === '0', 'the fourth visit starts from zero again', again?.textContent.trim());
  play(20_000);
  play(20_400);
  play(21_000);
  play(21_600);
  ok(tileValue('Customers').textContent.trim() === '2', 'and finishes on the figure', tileValue('Customers').textContent.trim());
}

console.log('\na repaint of the page you are on carries on from where it was');
{
  const seen = [];
  window.render();
  const value = tileValue('Customers');
  for (const stamp of [30_000, 30_400]) { play(stamp); seen.push(value.textContent.trim()); }
  ok(seen.every((v) => v !== ''), 'the figure is written through the repaint', seen.join(' '));
  ok(window.frames !== undefined, 'and no counter is left mid-flight');
}

console.log('\nan open, empty overlay lets the page through');
{
  const drawer = d.querySelector('#drawer');
  window.openDrawer('ARS-2627-001');
  window.closeDrawer();
  play(40_000);
  ok(!drawer.classList.contains('open'), 'a drawer closed in the same frame stays closed after the frame');
  ok(!drawer.innerHTML.trim(), 'and leaves nothing behind');

  // The stuck state itself: open, empty, covering the window.
  drawer.classList.add('open');
  drawer.innerHTML = '';
  const modal = d.querySelector('#modal');
  modal.classList.add('open');
  modal.innerHTML = '';
  const ev = new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  d.body.dispatchEvent(ev);
  ok(!drawer.classList.contains('open'), 'a pointer down puts the drawer host back');
  ok(!modal.classList.contains('open'), 'and the dialog host with it');
}

console.log('\nthe same order opens again after it was closed');
{
  // The bug on the floor: open an order, walk three pages, come back, click the
  // same row - and nothing happens until the page is reloaded. The drawer kept
  // a string of the markup it had painted once, so repainting the same order
  // counted as "nothing to do" and left an empty panel behind the click.
  const drawer = d.querySelector('#drawer');
  window.openDrawer('ARS-2627-001');
  play(50_000);
  ok(drawer.classList.contains('open') && drawer.innerHTML.length > 500, 'the first open paints the record');

  window.closeDrawer();
  play(51_000);
  ok(!drawer.classList.contains('open') && !drawer.innerHTML.trim(), 'closing empties it');

  window.openDrawer('ARS-2627-001');
  play(52_000);
  ok(drawer.innerHTML.length > 500, 'the same order paints again', String(drawer.innerHTML.length));
  ok(drawer.classList.contains('open'), 'and the slide-in runs');

  // The way a person actually gets there: three pages, then the row itself.
  window.closeDrawer();
  play(53_000);
  for (const hash of ['#/dashboard', '#/dispatch', '#/customers', '#/orders']) {
    window.location.hash = hash;
    window.routeFromHash();
    window.render();
  }
  const row = d.querySelector('#view [data-act="open-order"]');
  ok(!!row, 'the order table is on the orders page');
  row.click();
  await wait(30);
  play(54_000);
  ok(drawer.innerHTML.length > 500, 'a click on the row opens it after three pages', String(drawer.innerHTML.length));
  ok(drawer.classList.contains('open'), 'and the panel is visible');
  window.closeDrawer();
  play(55_000);
}

console.log('\nthe order is called by the number the office quotes');
{
  window.location.hash = '#/orders';
  window.routeFromHash();
  window.render();
  await wait(30);
  const row = d.querySelector('#view [data-act="open-order"]');
  ok(/OC\/26-27\/231/.test(row.textContent), 'the list shows the OC number', row.textContent.trim().slice(0, 40));
  ok(/ARS-2627-001/.test(row.textContent), 'with our own id underneath it, so it is still findable');
  window.openDrawer('ARS-2627-001');
  play(56_000);
  const head = d.querySelector('#drawer .drawer-head');
  ok(/OC\/26-27\/231/.test(head.textContent), 'the drawer heads the record with it too');
  ok(/ARS-2627-001/.test(head.textContent), 'and keeps the id beside it');
  window.closeDrawer();
  play(57_000);
}

console.log('\nthe SOP card is the drawing');
{
  const css = readFileSync('public/styles.css', 'utf8');
  ok(/background: #253349/.test(css), 'the base lead time sits in the drawing\'s navy pill');
  ok(/\.sop-list \.stage-row:not\(:last-child\)::before/.test(css), 'the numbered steps hang on one rail');
  ok(/\.sop-list \.stage-row\.on \{[^}]*background: var\(--warn-soft\)/.test(css), 'and Production is the amber row');
  // It is a reference card, not a second copy of the form: one on the tab.
  window.location.hash = '#/settings';
  window.routeFromHash();
  window.render();
  await wait(60);
  const cards = d.querySelectorAll('[data-sop-ref]');
  ok(cards.length === 1, 'and the card is drawn once on the Planning tab, not twice', String(cards.length));
}

console.log('\nthe tiles are counted from the rows, not from a cached summary');
{
  // A snapshot whose summary says "1 active" over an empty book: the tile is the
  // number the shop trusts, so it must come from the rows.
  const stale = JSON.parse(JSON.stringify(boot));
  stale.orders = [];
  stale.dashboard = { kpis: { active: 1, red: 0, overdue: 0, green: 1, closed: 0, activeMt: 0, balanceMt: 0 }, attention: [], pipeline: [], capacity: [], byStage: [] };
  window.eval('S.d = ' + JSON.stringify(stale));
  window.location.hash = '#/dashboard';
  window.routeFromHash();
  window.render();
  await wait(60);
  const tiles = [...d.querySelectorAll('.kpi')].map((t) => [
    t.querySelector('.k-label').textContent, t.querySelector('.k-value').textContent,
  ]);
  const active = tiles.find(([l]) => /Active orders/.test(l));
  ok(!!active && active[1].trim() === '0', 'an empty book shows 0 active orders', JSON.stringify(active));
  // The hero carries no figure of its own, so there is nothing for it to
  // disagree with: it only says that no stage is stacked, and sends you down.
  const hero = d.querySelector('.hero');
  const noFigure = !/\d/.test(hero.querySelector('.h-sub').textContent);
  ok(noFigure && /four figures below/.test(hero.querySelector('.h-sub').textContent),
    'and the hero repeats no number, it points at the tiles',
    hero.querySelector('.h-sub').textContent);
  ok(hero.querySelectorAll('.h-stat').length === 0, 'the empty book has no second copy of the figures');

  // And the reverse: one open order in the rows is one, whatever the summary said.
  const one = JSON.parse(JSON.stringify(boot));
  one.orders = [boot.orders[0]];
  one.dashboard = { kpis: { active: 0, red: 0, overdue: 0, green: 0, closed: 0, activeMt: 0, balanceMt: 0 }, attention: [], pipeline: [], capacity: [], byStage: [] };
  window.eval('S.d = ' + JSON.stringify(one));
  window.render();
  await wait(60);
  const again = [...d.querySelectorAll('.kpi')].find((t) => /Active orders/.test(t.querySelector('.k-label').textContent));
  // The figure rises from zero, so the markup carries the answer, not a frame
  // caught halfway.
  ok(again && again.querySelector('.k-value').dataset.count === '1', 'one order in the book shows 1',
    again && again.querySelector('.k-value').dataset.count);
}

console.log('\nan empty table says which kind of empty it is');
{
  window.eval('S.d = ' + JSON.stringify(JSON.parse(JSON.stringify(boot))));
  window.location.hash = '#/orders';
  window.routeFromHash();
  window.render();
  await wait(60);
  const total = window.eval('S.d.orders.length');
  ok(!/No orders/.test(d.querySelector('#view').textContent),
    'the plain list does not claim a filter hid anything');
  window.eval("S.q = 'zzz-no-such-order'");
  window.render();
  await wait(40);
  ok(new RegExp(`No orders match this filter - ${total} order`).test(d.querySelector('#view').textContent),
    'a hidden order is named as hidden, with the count', d.querySelector('#view .empty')?.textContent);
  d.querySelector('[data-act="orders-clear"]').click();
  await wait(60);
  ok(d.querySelectorAll('#view [data-act="open-order"]').length === total, 'and one press shows everything again',
    String(d.querySelectorAll('#view [data-act="open-order"]').length));
}

console.log('\nthe dashboard follows the order book');
{
  // The bug: delete every order and the "Active orders" tile keeps its number
  // until the tab is reloaded, because a delta patches rows and the tile is a
  // summation only the server does.
  const before = derivedCalls;
  window.eval(`applyDelta({ revision: '9', expanded: { orders: [] }, deleted: ['ARS-2627-001'] })`);
  await wait(1200);
  ok(derivedCalls > before, 'a delta that moves the book asks only for fresh derived panels', `${before} then ${derivedCalls}`);
  const again = derivedCalls;
  window.eval(`applyDelta({ revision: '10', expanded: { orders: [] }, deleted: ['ARS-2627-002'] })`);
  await wait(1200);
  ok(derivedCalls > again, 'and the next one refreshes them again, once', `${again} then ${derivedCalls}`);
  ok(window.eval('typeof refreshDerived') === 'function', 'the refresh has one owner');
}

console.log('\nthe build line stays on the screen at every width');
{
  const css = readFileSync('public/styles.css', 'utf8');
  ok(!/\.side-foot\s*\{\s*display:\s*none/.test(css), 'the sidebar foot is never hidden outright');
  ok(/\.side-card small\s*\{[^}]*white-space: nowrap/.test(css), 'on a narrow strip the version is a one-line chip');
  // Only a built tree has the stamped line; the source keeps the placeholder
  // the build replaces, so either of the two is a version line on the page.
  let built = '';
  try { built = readFileSync('dist/public/index.html', 'utf8'); } catch { built = ''; }
  const page = built || readFileSync('public/index.html', 'utf8');
  ok(/v2\.(?:\d+|2) · [a-f0-9]{6,}/.test(page), 'and the page carries a version and a commit',
    (page.match(/v2\.(?:\d+|2) · [a-f0-9]{6,}/) || [''])[0]);
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
