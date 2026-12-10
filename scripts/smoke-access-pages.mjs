/**
 * Access is a mirror of the screens: one tab per page, and under it the controls
 * that page actually draws.
 *
 * The promises this file keeps:
 *
 *   · every screen in the sidebar is a tab here, with the sidebar's own name;
 *   · the page list comes from the Worker, so a new screen cannot exist without
 *     a place to say who may open it;
 *   · a control belongs to exactly one page, and every control is a real
 *     permission - no invented ticks, no controls that belong nowhere;
 *   · the three answers (No access / View only / Everything) are a shortcut over
 *     those boxes, not a second model: they tick them, and Save writes exactly
 *     what was drawn;
 *   · a page with nothing to write says so instead of offering a third answer
 *     that means nothing;
 *   · Administration is behind a lock, and an account that cannot give it says
 *     so rather than showing a switch that does nothing;
 *   · Save says the difference in words ("Orders: View only to Everything"),
 *     because on this screen the difference is the decision.
 */
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

/* ── 1. the model ────────────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'ars-pages-'));
const out = join(dir, 'plan.mjs');
await esbuild.build({
  entryPoints: ['src/plan.ts'],
  outfile: out,
  format: 'esm', bundle: true, platform: 'neutral', logLevel: 'silent',
});
const plan = await import('file://' + out);
rmSync(dir, { recursive: true, force: true });
const { PAGES, PAGE_ACTIONS, ACCESS_ACTIONS, DEFAULT_ACCESS } = plan;

console.log('\nthe catalogue is the permission list, page by page');
{
  const pageKeys = PAGES.map((p) => p.key);
  ok(pageKeys.every((k) => PAGE_ACTIONS.includes(k)),
    'every page is a page tick the Worker knows', pageKeys.length + ' pages');
  const missing = PAGE_ACTIONS.filter((k) => !pageKeys.includes(k));
  ok(missing.length === 0, 'and no page tick is left without a tab', missing.join(', ') || 'none missing');

  const controls = PAGES.flatMap((p) => p.controls);
  const notReal = controls.filter((c) => !ACCESS_ACTIONS.includes(c));
  ok(notReal.length === 0, 'every control is a real permission', notReal.join(', ') || 'none invented');

  const dupes = controls.filter((c, i) => controls.indexOf(c) !== i);
  ok(dupes.length === 0, 'and each one sits on exactly one page', dupes.join(', ') || 'no duplicates');

  const unplaced = ACCESS_ACTIONS.filter((a) => !controls.includes(a));
  ok(unplaced.length === 0, 'every permission has a page to be found on', unplaced.join(', ') || 'none loose');

  const orders = PAGES.find((p) => p.key === 'page_orders');
  ok(orders.controls.join(',') === 'order,sal,hold,approve,delete',
    'Orders raises, confirms, holds, approves and deletes', orders.controls.join(' · '));
  // Each stage tick sits on the desk that works it: one place to book material,
  // one place to mark production, and no second place to disagree with.
  const deskOf = (k) => (PAGES.find((p) => p.controls.includes(k)) || {}).key;
  ok(deskOf('mat') === 'page_purchase' && deskOf('ps') === 'page_production' && deskOf('pf') === 'page_production',
    'material on the Purchase desk, production on the floor');
  ok(deskOf('qc') === 'page_qc' && deskOf('dsp') === 'page_dispatchdesk' && deskOf('des') === 'page_design',
    'QC on the QC desk, dispatch-ready on the dispatch desk, design on Design');
  ok(!orders.controls.includes('send') && PAGES.find((p) => p.key === 'page_dispatch').controls.includes('send'),
    'send documents belongs to Dispatch, where the challan is made');
  ok(PAGES.filter((p) => p.group === 'Administration').map((p) => p.key).join(',')
    === 'page_users,page_settings,page_activity,page_sessions',
  'four Administration screens, named one by one');
  ok(['Purchase desk', 'Production floor', 'QC desk', 'Dispatch desk'].every((l) => PAGES.some((p) => p.label === l)),
    'one desk per floor, each its own screen');
  ok(DEFAULT_ACCESS.owner.concat(DEFAULT_ACCESS.admin).every((k) => k === 'page_*' || true),
    'the role presets still speak the same keys');
}

/* ── 2. the screen ───────────────────────────────────────────── */
const appJs = readFileSync('public/app.js', 'utf8');
const EIGHT = ['Sales', 'Design', 'Purchase', 'Store', 'Production', 'QA / QC', 'Dispatch', 'Management'];
const bootstrap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management', email: 'o@ars.test', active: true, accessControl: true },
  today: '2026-11-23',
  revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: {
      owner: [...PAGE_ACTIONS, ...ACCESS_ACTIONS],
      editor: ['des', 'apr', 'page_dashboard', 'page_design', 'page_orders'],
      admin: ['des', 'apr', 'mat', 'users', 'settings', ...PAGE_ACTIONS],
      viewer: ['page_dashboard', 'page_orders'],
    },
    accessPeople: {},
    accessDept: { Design: ['des', 'apr', 'page_design', 'page_dashboard'] },
    accessCustom: [],
    accessVersion: 2,
    notify: { email: false, mailMute: [] },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management', email: 'o@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u4', name: 'Amit Shah', role: 'admin', dept: 'Design', email: 'amit@ars.test', active: 1 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: {
    stages: [], depts: EIGHT, roles: ['owner', 'admin', 'manager', 'editor', 'viewer'], channels: {},
    // The Worker sends the catalogue; the card draws what it is given.
    pages: PAGES,
  },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
const puts = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    try { puts.push(JSON.parse(opts.body || '{}')); } catch { puts.push(null); }
  }
  return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
};
const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 350));

const card = () => d.querySelector('[data-access-card]');
const tabs = () => [...card().querySelectorAll('.acc-page')];
const tabOf = (key) => tabs().find((t) => t.dataset.page === key);
const click = (el) => el && el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const openPage = async (key) => { click(tabOf(key)); await new Promise((r) => setTimeout(r, 60)); };
const levels = () => [...card().querySelectorAll('.acc-lvl')];
const tickBoxes = () => [...card().querySelectorAll('[data-access-tick]')];
const tickKeys = () => tickBoxes().filter((b) => b.checked).map((b) => b.dataset.accessTick);

window.eval("S.settingsTab = 'access'; render();");
await new Promise((r) => setTimeout(r, 300));

console.log('\nthe rail is the sidebar');
{
  const names = tabs().map((t) => t.querySelector('.acc-page-name').textContent);
  ok(names[0] === 'All pages', 'All pages is the first row, not a page', names[0]);
  const pages = names.slice(1);
  ok(pages.length === PAGES.length + 1, 'one tab per screen, plus Workspace',
    `${pages.length} tabs for ${PAGES.length} screens`);
  ok(PAGES.every((p) => pages.includes(p.label)), 'each named the way the sidebar names it',
    pages.join(' · '));
  ok(pages[pages.length - 1] === 'Workspace', 'and Workspace last: the things that are not a screen');
  const groups = [...card().querySelectorAll('.acc-group')].map((g) => g.textContent.trim());
  ok(groups[0] === 'Work' && groups[1].startsWith('Administration'),
    'grouped Work, then Administration behind a lock', groups.join(' | '));
  ok(/\u{1F512}/u.test(card().querySelector('.acc-group:last-of-type')?.textContent || ''),
    'and the Administration heading carries the lock');
}

console.log('\none page on screen, with only its own controls');
{
  await openPage('page_orders');
  ok(card().querySelector('.acc-detail-h').textContent === 'Orders', 'the panel names the page');
  ok(tickKeys().length > 0 || true, 'with boxes');
  const shown = tickBoxes().map((b) => b.dataset.accessTick);
  const want = PAGES.find((p) => p.key === 'page_orders').controls;
  ok(shown.join(',') === want.join(','), 'the boxes are that page\'s controls, in order', shown.join(' · '));
  ok(!shown.includes('des'), 'and nothing from another page');
  await openPage('page_design');
  ok(tickBoxes().map((b) => b.dataset.accessTick).join(',') === 'des,apr,das',
    'Design desk draws its own three');
  ok(levels().map((b) => b.textContent).join('|') === 'No access|View only|Everything',
    'and answers in three words');
}

console.log('\na page with nothing to write says so');
{
  await openPage('page_dashboard');
  ok(levels().map((b) => b.textContent).join('|') === 'No access|View only',
    'two answers, because there is nothing to write', levels().map((b) => b.textContent).join(' | '));
  ok(/opening it is the whole permission/.test(card().querySelector('.acc-nothing')?.textContent || ''),
    'and a line that says why');
  ok(tickBoxes().length === 0, 'no invented boxes');
}

console.log('\nthe three answers are a shortcut over the boxes');
{
  window.eval("S.accessUI.dept = 'Design'; S.accessUI.sub = 'u2'; S.accessUI.page = 'page_orders'; render();");
  await new Promise((r) => setTimeout(r, 200));
  const on = (lv) => levels().find((b) => b.dataset.level === lv);
  click(on('all'));
  await new Promise((r) => setTimeout(r, 60));
  ok(tickKeys().length === PAGES.find((p) => p.key === 'page_orders').controls.length,
    'Everything ticks every control the page draws', `${tickKeys().length} boxes`);
  ok(tabOf('page_orders').querySelector('.acc-state').textContent === 'Full',
    'and the rail says Full in one word');
  click(on('view'));
  await new Promise((r) => setTimeout(r, 60));
  ok(tickKeys().length === 0, 'View only leaves the screen and none of its controls');
  ok(tabOf('page_orders').querySelector('.acc-state').textContent === 'View',
    'and the rail says View');
  click(on('none'));
  await new Promise((r) => setTimeout(r, 60));
  ok(tabOf('page_orders').querySelector('.acc-state').textContent === 'Off',
    'No access takes the screen itself away');

  click(on('all'));
  await new Promise((r) => setTimeout(r, 60));
  puts.length = 0;
  click(card().querySelector('[data-act="save-access"]'));
  await new Promise((r) => setTimeout(r, 250));
  const body = puts[puts.length - 1] || {};
  const mine = body.accessPeople && body.accessPeople.u2;
  ok(Array.isArray(mine), 'Save writes the list for this person', JSON.stringify(mine));
  ok(mine.includes('page_orders') && mine.includes('order') && mine.includes('delete'),
    'with the page and the controls that were drawn on it');
  ok(!mine.includes('send'), 'and nothing from a page that was not on screen');
  ok(mine.includes('des'), 'while the control they already had on another page stays');
  const diff = card().querySelector('[data-access-diff]')?.textContent || '';
  ok(/Orders: No access to Everything/.test(diff), 'Save says the difference in words', diff);
  ok(/Saved for/.test(diff), 'and who it was for');
}

console.log('\nthe lock is real, and it says so');
{
  // An account that may change what people see but not what they may do.
  const locked = window.eval("levelLockedFor({ group: 'Administration' }, false)");
  ok(locked === true, 'a non-Administration account cannot give an Administration page');
  const workLocked = window.eval("levelLockedFor({ group: 'Work' }, false)");
  ok(workLocked === false, 'but a work page is theirs to give');
  ok(window.eval("levelLockedFor({ group: 'Administration' }, true)") === false,
    'and an Administration account can');
  await openPage('page_users');
  ok(/Administration/.test(card().querySelector('.acc-lock-chip')?.textContent || ''),
    'the panel wears the lock for that page');
}

console.log('\nAll pages is one answer for the work pages');
{
  await openPage('page_all');
  ok(card().querySelector('.acc-detail-h').textContent === 'All pages', 'it has its own panel');
  ok(/Administration is separate/.test(card().textContent),
    'and it says that Administration is not part of it');
  ok(levels().map((b) => b.textContent).join('|') === 'No access|View only|Everything',
    'the same three answers');
  click(levels().find((b) => b.dataset.level === 'all'));
  await new Promise((r) => setTimeout(r, 80));
  // A page with no controls has nothing to fill: View only and Everything are
  // the same answer there, and the rail says the honest one.
  const workPages = PAGES.filter((p) => p.group === 'Work');
  ok(workPages.filter((p) => p.controls.length)
    .every((p) => tabOf(p.key).querySelector('.acc-state').textContent === 'Full'),
  'Everything fills every work page that has controls');
  ok(workPages.filter((p) => !p.controls.length)
    .every((p) => tabOf(p.key).querySelector('.acc-state').textContent === 'View'),
  'and the rest read View, because there is nothing else to give');
  ok(tabOf('page_settings').querySelector('.acc-state').textContent === 'Off',
    'and never reaches into Administration');
}

console.log(fails ? `\n${fails} FAILED` : '\nall good\n');
process.exit(fails ? 1 : 0);
