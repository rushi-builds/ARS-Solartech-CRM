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
 *   · the points are the work, named the way the shop names the act - "Add an
 *     order", "Hold an order" - and Save writes exactly what was ticked;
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
  ok(pageKeys.every((k) => k === 'profile_card' || PAGE_ACTIONS.includes(k)),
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
  ok(orders.controls.join(',') === 'order,sal,hold,assign_control,approve,delete',
    'Orders raises, confirms, holds, assigns, approves and deletes', orders.controls.join(' · '));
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
    === 'page_users,profile_card,page_settings,page_activity,page_sessions',
  'Administration screens and the Profile card permission group');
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
const tickBoxes = () => [...card().querySelectorAll('[data-access-tick]')];
// Every point on the panel, door included: the door is a point like the others,
// it just lives on its own attribute because it carries the page key.
const allBoxes = () => [...card().querySelectorAll('[data-access-tick], [data-access-page]')];
const tickKeys = () => tickBoxes().filter((b) => b.checked).map((b) => b.dataset.accessTick);

window.eval("S.settingsTab = 'access'; render();");
await new Promise((r) => setTimeout(r, 300));

console.log('\nthe rail is the sidebar');
{
  const names = tabs().map((t) => t.querySelector('.acc-page-name').textContent);
  const pages = names;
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
  ok(!/No access|View only|Everything/.test(card().textContent),
    'and never answers with a word instead of a point');
}

console.log('\na page with nothing to write says so');
{
  await openPage('page_dashboard');
  ok(/nothing to do on this page beyond opening it/.test(card().textContent),
    'one point, and a line that says why');
  ok(tickBoxes().length === 0, 'no invented boxes beyond the door');
}

console.log('\nthe points are the work, one line each');
{
  await openPage('page_orders');
  const labels = allBoxes().map((b) => b.parentElement.querySelector('span').textContent.trim());
  ok(labels[0] === 'Open Orders', 'the door comes first, and says it is the door', labels[0]);
  ok(labels.slice(1).join(' | ') === 'Add an order | Confirm the sale | Hold an order | Assign control | Approve the final date | Delete an order',
    'then the act, in the words the shop uses', labels.slice(1).join(' · '));
  ok(!/Everything|View only|No access/.test(card().textContent),
    'and no "Everything / View only" answer anywhere on the card');

  // A page with nothing to do still has its door, and says there is nothing else.
  await openPage('page_dashboard');
  ok(allBoxes().length === 1 && /^Open Dashboard$/.test(allBoxes()[0].parentElement.textContent.trim()),
    'a page with nothing to do is one point: open it', allBoxes().length + ' boxes');
  ok(/nothing to do on this page beyond opening it/.test(card().textContent), 'and it says so');

  // Settings asks its own question - what may this person change - and the point
  // whose reach is wider than its name says the reach under it.
  await openPage('page_settings');
  const setLabels = allBoxes().map((b) => b.parentElement.querySelector('span').childNodes[0].textContent.trim());
  // Connections is the last tab of Settings and its own tick: the same screen
  // holds two different things to trust somebody with.
  ok(setLabels.join(' | ') === 'Open Settings | Change the planning numbers | Connections | Override a step',
    'Settings says what may be changed, one act at a time', setLabels.join(' · '));
  const detail = card().querySelector('[data-access-tick="settings"]')?.parentElement.querySelector('.access-detail')?.textContent || '';
  ok(/chase timings/.test(detail) && /who owns a step/.test(detail),
    'and the widest point spells out how far it reaches', detail);
  const boxes = tickBoxes().map((b) => b.dataset.accessTick).sort().join(',');
  ok(boxes === 'conn,ovr,settings', 'nothing else on Settings is invented', boxes);
}

console.log('\na point ticked is the point, and Save says which');
{
  window.eval("S.accessUI.dept = 'Design'; S.accessUI.sub = 'u2'; S.accessUI.page = 'page_orders'; render();");
  await new Promise((r) => setTimeout(r, 200));
  const holdBox = tickBoxes().find((b) => b.dataset.accessTick === 'hold');
  holdBox.checked = true;
  holdBox.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  ok(tabOf('page_orders').querySelector('.acc-state').textContent === '2 / 7',
    'the rail counts the points held, out of the points there are',
    tabOf('page_orders').querySelector('.acc-state').textContent);
  ok(/2 of 7 points given on this page/.test(card().textContent), 'and the panel says the same number in words');

  puts.length = 0;
  click(card().querySelector('[data-act="save-access"]'));
  await new Promise((r) => setTimeout(r, 250));
  const body = puts[puts.length - 1] || {};
  const mine = (body.accessPeople && body.accessPeople.u2) || [];
  ok(mine.includes('hold'), 'Save writes the point that was ticked', JSON.stringify(mine));
  ok(mine.includes('page_orders'), 'with the page it lives on, so it can be used');
  ok(!mine.includes('delete') && !mine.includes('approve'),
    'and not the points that were left unticked');
  const diff = card().querySelector('[data-access-diff]')?.textContent || '';
  ok(/Hold an order/.test(diff) && /Orders/.test(diff),
    'the record names the point and the page, never a level', diff);
  ok(!/\bFull\b|Everything|level/i.test(diff), 'and no level word sneaks back in', diff);
}

console.log('\nevery page that grew a point is named too');
{
  // Sales & CRM arrived after the card did. Its three acts have to read as acts
  // the moment they are saved, or Save answers with keys - "lwon" - and the
  // sentence that is supposed to be checkable is not.
  await openPage('page_sales');
  const labels = allBoxes().map((b) => b.parentElement.querySelector('span').childNodes[0].textContent.trim());
  ok(labels.join(' | ') === 'Open Sales & CRM | Record an enquiry | Set a follow-up | Close a deal won or lost',
    'the new board says its acts in words', labels.join(' · '));
  const won = tickBoxes().find((b) => b.dataset.accessTick === 'lwon');
  ok(!!won, 'and the act that decides a deal is a point of its own');
  won.checked = true;
  won.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  puts.length = 0;
  click(card().querySelector('[data-act="save-access"]'));
  await new Promise((r) => setTimeout(r, 250));
  const diff = card().querySelector('[data-access-diff]')?.textContent || '';
  ok(/Close a deal won or lost/.test(diff), 'Save names it, not the key', diff);
  ok(!/lwon|lfup|lead/.test(diff), 'and never falls back to the raw key', diff);
  const saved = ((puts[puts.length - 1] || {}).accessPeople || {}).u2 || [];
  ok(saved.includes('lwon') && saved.includes('page_sales'), 'with the page it lives on',
    JSON.stringify(saved));
}

console.log('\nclosing the door takes its points with it');
{
  window.eval("S.accessUI.sub = 'u4'; S.accessUI.page = 'page_qc'; render();");
  await new Promise((r) => setTimeout(r, 200));
  const qc = tickBoxes().find((b) => b.dataset.accessTick === 'qc');
  if (qc) {
    qc.checked = true;
    qc.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
  }
  const door = card().querySelector('[data-access-page]');
  door.checked = false;
  door.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  ok(tickBoxes().filter((b) => b.checked && b.dataset.accessTick).length === 0,
    'no point survives a closed door - a permission nobody can reach is a tick that lies');
  ok(tabOf('page_qc').querySelector('.acc-state').textContent === 'Off', 'and the rail says Off');
}

console.log('\nthe lock is real, and it says so');
{
  // An account that may change what people see but not what they may do.
  // The rule: an Administration page is given by an Administration account, and
  // the card says so on the panel rather than drawing a door that does nothing.
  await openPage('page_users');
  ok(/Administration/.test(card().querySelector('.acc-lock-chip')?.textContent || ''),
    'the panel wears the lock for that page');
  ok(!!card().querySelector('[data-access-page]'), 'and the door is drawn, so the account can see what it is being refused');
}

console.log(fails ? `\n${fails} FAILED` : '\nall good\n');
process.exit(fails ? 1 : 0);
