/**
 * The Access card holds every click until Save.
 *
 * The promise, in the operator's words: pick a department, pick All or one
 * person, tick what may be done on each page, add what the office invented -
 * and nothing at all goes to the record until Save is pressed. If it is not
 * saved, it did not happen; Discard puts every tick back.
 *
 * Why this file exists: the card used to keep a draft of the ticks only, and
 * wiped it the moment somebody looked at a different person or floor. Ten ticks
 * into a floor-wide list, one glance away threw them out silently and the Save
 * behind it wrote whatever was left.
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

const dir = mkdtempSync(join(tmpdir(), 'ars-hold-'));
const out = join(dir, 'plan.mjs');
await esbuild.build({
  entryPoints: ['src/plan.ts'],
  outfile: out,
  format: 'esm', bundle: true, platform: 'neutral', logLevel: 'silent',
});
const plan = await import('file://' + out);
rmSync(dir, { recursive: true, force: true });
const { PAGES, PAGE_ACTIONS, ACCESS_ACTIONS } = plan;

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
    accessGrants: {},
    accessCustom: [],
    profileDepts: {},
    accessVersion: 2,
    notify: { email: false, mailMute: [] },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management', email: 'o@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u4', name: 'Amit Shah', role: 'admin', dept: 'Design', email: 'amit@ars.test', active: 1 },
    { sub: 'u9', name: 'Saurabh', role: 'manager', dept: 'Management', email: 's@ars.test', active: 1 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: EIGHT, roles: ['owner', 'admin', 'manager', 'editor', 'viewer'], channels: {}, pages: PAGES },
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
const patches = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    try { puts.push(JSON.parse(opts.body || '{}')); } catch { puts.push(null); }
  }
  if (opts.method === 'PATCH' && url.includes('/api/users/')) {
    try { patches.push({ url, body: JSON.parse(opts.body || '{}') }); } catch { patches.push({ url, body: null }); }
    return { ok: true, status: 200, json: async () => ({ user: { sub: url.split('/').pop(), dept: 'Design', depts: '["Design","Store"]', active: 1 } }) };
  }
  return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 350));

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const card = () => d.querySelector('[data-access-card]');
const click = (el) => el && el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const saveBtn = () => card().querySelector('[data-act="save-access"]');
const pending = () => card().querySelector('[data-access-pending]');
const tick = (key) => card().querySelector(`[data-access-tick="${key}"]`);
const setTick = async (key, on) => {
  const b = tick(key);
  if (!b) return false;
  b.checked = on;
  b.dispatchEvent(new window.Event('change', { bubbles: true }));
  await wait(80);
  return true;
};
const railCount = (key) => {
  const row = [...card().querySelectorAll('.acc-page')].find((r) => r.dataset.page === key);
  return (row?.querySelector('.acc-state')?.textContent || '').trim();
};

window.eval("S.settingsTab = 'access'; render();");
await wait(300);

console.log('\nthe card opens clean: nothing pending, Save shut');
{
  ok(!!card(), 'the card is on screen');
  ok(!pending(), 'no pending bar on a card nobody has touched');
  ok(!!saveBtn() && saveBtn().disabled, 'and Save is shut, because there is nothing to save');
}

console.log('\ndepartment first, then All or one person');
{
  // The real picker, not a state poke: department, then member.
  click(card().querySelector('[data-access-dept] [data-act="pick-open"]'));
  await wait(40);
  click(d.querySelector('[data-act="access-dept-set"][data-value="Design"]'));
  await wait(80);
  ok(/Design/.test(card().querySelector('[data-access-dept]').textContent), 'the department picker sets Design');
  ok(/All of Design/.test(card().textContent), 'and "All" is the default inside it');

  click(card().querySelector('[data-access-person-pick] [data-act="pick-open"]'));
  await wait(40);
  click(d.querySelector('[data-act="access-person-set"][data-value="u2"]'));
  await wait(100);
  ok(/Ravi Deshmukh/.test(card().textContent), 'then one person, from the members list');
}

console.log('\na tick is held, not written');
{
  window.eval("S.accessUI.page = 'page_orders'; render();");
  await wait(80);
  const before = puts.length;
  const railBefore = railCount('page_orders');
  ok(await setTick('hold', true), 'Hold an order is ticked');
  ok(puts.length === before, 'and nothing was written to the server', `${before} -> ${puts.length}`);
  ok(!!pending(), 'the bar appears');
  ok(/Not saved yet/.test(pending().textContent), 'saying so in words', pending().textContent.replace(/\s+/g, ' ').trim().slice(0, 80));
  ok(/Hold an order/.test(pending().textContent), 'and naming the change that is waiting');
  ok(railCount('page_orders') !== railBefore, 'the rail already counts it', `${railBefore} -> ${railCount('page_orders')}`);
  ok(!!saveBtn() && !saveBtn().disabled, 'Save is open, because there is now something to save');
}

console.log('\nlooking at somebody else does not throw the ticks away');
{
  window.eval("S.accessUI.sub = 'u4'; render();");
  await wait(80);
  ok(!!pending(), 'the bar is still there while another person is on screen');
  window.eval("S.accessUI.sub = 'u2'; render();");
  await wait(80);
  ok(!!tick('hold') && tick('hold').checked, 'and the tick is exactly where it was left');
  window.eval("S.accessUI.sub = ''; render();");
  await wait(80);
  window.eval("S.accessUI.sub = 'u2'; render();");
  await wait(80);
  ok(!!tick('hold') && tick('hold').checked, 'even after a look at the whole floor');
  const before = puts.length;
  ok(before === 0, 'still nothing written', `${puts.length} request(s)`);
}

console.log('\nDiscard puts everything back');
{
  click(card().querySelector('[data-act="discard-access"]'));
  await wait(120);
  ok(!pending(), 'the bar goes');
  ok(puts.length === 0, 'and nothing was written on the way out');
  ok(!!tick('hold') && !tick('hold').checked, 'the tick is back to what the record says');
  ok(!!saveBtn() && saveBtn().disabled, 'and Save is shut again');
}

console.log('\nseveral changes, one Save - for a person and their floor at once');
{
  await setTick('hold', true);
  window.eval("S.accessUI.page = 'page_design'; render();");
  await wait(80);
  await setTick('das', true);
  // ... then the floor itself, without losing the person's ticks.
  window.eval("S.accessUI.sub = ''; S.accessUI.page = 'page_design'; render();");
  await wait(80);
  await setTick('apr', false);
  ok(/everyone in Design/.test(card().textContent), 'the card is now speaking for the floor');
  ok(puts.length === 0, 'two subjects, still nothing written');
  click(saveBtn());
  await wait(300);
  ok(puts.length === 1, 'one Save writes one request, not one per click', `${puts.length} request(s)`);
  const body = puts[0] || {};
  const ravi = (body.accessPeople || {}).u2 || [];
  ok(ravi.includes('hold') && ravi.includes('das') && ravi.includes('page_orders'),
    'the person keeps both ticks, with the pages they live on', JSON.stringify(ravi));
  const design = (body.accessDept || {}).Design || [];
  ok(!design.includes('apr'), 'the floor lost the point that was unticked', JSON.stringify(design));
  ok(!pending(), 'and the bar is gone: it is saved');
  const diff = card().querySelector('[data-access-diff]')?.textContent || '';
  ok(/Saved for/.test(diff) && /Hold an order/.test(diff),
    'the sentence on the card names what was decided', diff);
}

console.log('\na department given to somebody waits for the same Save');
{
  window.eval("S.accessUI.sub = 'u2'; S.accessUI.scope = ''; render();");
  await wait(80);
  const before = puts.length;
  const patchBefore = patches.length;
  window.eval(`
    const b = document.createElement('button');
    b.dataset.act = 'access-grant-add'; b.dataset.value = 'Store';
    document.body.appendChild(b); b.click(); b.remove();
  `);
  await wait(120);
  ok(puts.length === before, 'adding Store writes nothing yet');
  ok(window.eval('accessUi().scope') === 'Store', 'its ticks open underneath');
  ok(/Store added to Ravi/.test(pending()?.textContent || ''), 'and the bar says what is waiting',
    (pending()?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80));
  click(saveBtn());
  await wait(400);
  ok(puts.length === before + 1, 'Save writes the grant', `${before} -> ${puts.length}`);
  const put = puts[puts.length - 1] || {};
  ok(JSON.stringify(((put.accessGrants || {}).u2 || {}).Store) === '[]',
    'an empty list: access is given, never assumed', JSON.stringify((put.accessGrants || {}).u2));
  ok(patches.length > patchBefore && /\/api\/users\/u2$/.test(patches[patches.length - 1].url),
    'and the floor goes onto the account in the same save', patches.map((p) => p.url).join(' '));
}

console.log('\na box that will not move says why');
{
  window.eval("S.accessUI.dept = 'Management'; S.accessUI.sub = 'u1'; S.accessUI.scope = ''; S.accessUI.page = 'page_orders'; render();");
  await wait(80);
  ok(/not change it/.test(card().textContent), 'your own row: the card says it is read-only');
  const html = window.eval('accessCardHtml(true, false)');
  const plain = new JSDOM(`<body>${html}</body>`).window.document;
  ok(/comes with the Users tick|come with the Users tick/.test(plain.body.textContent),
    'and Approve/Delete without the Users power say where they come from');
  ok(!/undefined/.test(plain.body.textContent), 'no undefined leaks into the words');
}

console.log('\nan access invented on a page stays on that page');
{
  window.eval("S.accessUI.dept = 'Purchase'; S.accessUI.sub = ''; S.accessUI.scope = ''; S.accessUI.page = 'page_purchase'; render();");
  await wait(100);
  const input = card().querySelector('[data-access-new]');
  ok(!!input, 'every page can grow a point of its own');
  ok(/Purchase/.test(input.placeholder), 'and the box says which page it will belong to', input.placeholder);
  const before = puts.length;
  input.value = 'Store entry';
  click(card().querySelector('[data-act="add-access-key"]'));
  await wait(120);
  const added = tick('store_entry');
  ok(!!added, 'the new point appears under the page it was added on');
  ok(!!added && added.parentElement.classList.contains('custom'), 'drawn as invented, not as one of the app\'s own');
  ok(!!added && added.checked, 'and arriving ticked for whoever is on screen');
  ok(puts.length === before, 'still nothing written - it waits for Save');
  click(saveBtn());
  await wait(300);
  const body = puts[puts.length - 1] || {};
  const def = (body.accessCustom || []).find((x) => x.key === 'store_entry');
  ok(!!def && def.page === 'page_purchase', 'Save records the page it belongs to', JSON.stringify(def));
  ok(((body.accessDept || {}).Purchase || []).includes('store_entry'),
    'and the floor it was ticked for keeps it', JSON.stringify((body.accessDept || {}).Purchase));
  ok(((body.accessDept || {}).Purchase || []).includes('page_purchase'),
    'with the page it lives on, so it can be reached', JSON.stringify((body.accessDept || {}).Purchase));
  ok(!((body.accessDept || {}).Workspace || []).includes('store_entry'), 'it is not filed under Workspace');
}

console.log('\nan invented access can be taken away again');
{
  window.eval("S.accessUI.dept = 'Purchase'; S.accessUI.sub = ''; S.accessUI.page = 'page_purchase'; render();");
  await wait(100);
  ok(!!tick('store_entry'), 'the point added a moment ago is on its page');
  const before = puts.length;
  const x = card().querySelector('[data-act="del-access-key"][data-key="store_entry"]');
  ok(!!x, 'and it carries its own remove');
  click(x);
  await wait(150);
  ok(!tick('store_entry'), 'one click takes it off the page');
  ok(!window.eval("(S.d.settings.accessCustom || []).some((d) => d.key === 'store_entry')"),
    'out of the invented list too');
  ok(puts.length === before, 'still nothing written - the removal waits for Save');
  click(saveBtn());
  await wait(300);
  const body = puts[puts.length - 1] || {};
  ok(!(body.accessCustom || []).some((d) => d.key === 'store_entry'), 'Save drops the definition');
  const deptList = (body.accessDept || {}).Purchase || [];
  ok(!deptList.includes('store_entry'), 'and the floor no longer carries the key', JSON.stringify(deptList));
}

console.log('\nAll departments: one job for everybody, written onto every floor');
{
  window.eval("S.accessUI.dept = '__all__'; S.accessUI.sub = ''; S.accessUI.page = 'page_orders'; render();");
  await wait(120);
  ok(/All departments/.test(card().querySelector('.access-who').textContent),
    'the card speaks for the whole shop');
  ok(/Everyone in the shop gets these/.test(card().textContent), 'and says so under the name');
  const live = window.eval('accessLiveDepts()');
  ok(live.length >= 2, 'every floor with people or a rule is in scope', JSON.stringify(live));
  const before = puts.length;
  await setTick('hold', true);
  ok(puts.length === before, 'a tick for everybody is still held until Save');
  const after = window.eval(`JSON.stringify({
    design: accessDeptKeys('Design'), management: accessDeptKeys('Management'),
  })`);
  const state = JSON.parse(after);
  ok(state.design.includes('hold') && state.management.includes('hold'),
    'it lands on every floor', after);
  ok(state.design.includes('des') && state.design.includes('page_design'),
    'and the points only Design needed stay exactly where they were', JSON.stringify(state.design));
  const dupes = window.eval(`JSON.stringify(accessLiveDepts().filter((d) => {
    const l = accessDeptKeys(d);
    return l.some((k, i) => l.indexOf(k) !== i);
  }))`);
  ok(dupes === '[]', 'no floor ends up with the same point twice', dupes);
  await setTick('hold', false);
  const back = JSON.parse(window.eval(`JSON.stringify({ design: accessDeptKeys('Design') })`));
  ok(!back.design.includes('hold'), 'unticking takes it away from every floor again', JSON.stringify(back.design));
  await setTick('hold', true);
  // A newer server/client may have a permission this UI catalogue does not.
  // Saving a floor must not rewrite unrelated people's private lists.
  window.eval("S.d.settings.accessPeople.u4 = ['future_permission']; S.d.settings.accessPeople.u9 = [...(S.d.settings.access.manager || [])]");
  click(saveBtn());
  await wait(300);
  const body = puts[puts.length - 1] || {};
  ok(body.accessPeople?.u4?.includes('future_permission'), 'Save preserves unknown controls on unrelated personal lists');
  ok(Array.isArray(body.accessPeople?.u9), 'Save does not silently discard an explicit personal list equal to a role');
  const depts = body.accessDept || {};
  ok(live.every((d) => (depts[d] || []).includes('hold')),
    'Save writes it into all of them in one request', JSON.stringify(Object.keys(depts)));
}

console.log('\nEveryone really includes personal and floor overrides');
{
  window.eval(`S.d.settings.accessCustom = [{key:'login',label:'Login'}];
    S.d.settings.accessPeople.u2 = ['login','des'];
    S.d.settings.accessGrants.u2 = {Store:['login','mat']};
    S.d.settings.access.editor = [...new Set([...(S.d.settings.access.editor || []), 'login'])];
    S.accessUI.dept = '__all__'; S.accessUI.sub = ''; S.accessUI.page = 'page_workspace'; render();`);
  await wait(80);
  click(card().querySelector('[data-act="deny-login-everyone"]'));
  const result = JSON.parse(window.eval(`JSON.stringify({people:S.d.settings.accessPeople.u2, grants:S.d.settings.accessGrants.u2.Store, role:S.d.settings.access.editor})`));
  ok(!result.people.includes('login') && result.people.includes('des'), 'everyone removes Login from a personal override without removing other points');
  ok(!result.grants.includes('login') && result.grants.includes('mat'), 'everyone removes Login from granted floors without removing other points');
  ok(!result.role.includes('login'), 'everyone includes role-based and no-department accounts');
  ok(!!pending(), 'the explicit off action waits for Save');
  click(card().querySelector('[data-act="discard-access"]'));
  window.eval("S.d.settings.accessCustom = [];");
}

console.log('\nthe add box sits where it was asked to: top right, with the page card');
{
  window.eval("S.accessUI.dept = 'Design'; S.accessUI.sub = ''; S.accessUI.page = 'page_orders'; render();");
  await wait(100);
  const top = card().querySelector('.acc-detail-top');
  const side = card().querySelector('.acc-detail-side');
  ok(!!side && !!side.querySelector('.access-add'), 'the add box lives in the page card head');
  ok(side === top.lastElementChild, 'and it is the last thing in that row, so it sits on the right');
  ok(!card().querySelector('.acc-points .access-add'), 'not down among the ticks where it used to be');
  ok(!card().querySelector('.access-add')?.classList.contains('wide'), 'no full-width row of its own');
}

console.log('\nWorkspace is where invented access lives, not a screen');
{
  window.eval("S.accessUI.page = 'page_workspace'; S.accessUI.sub = 'u2'; render();");
  await wait(100);
  ok(!card().querySelector('[data-access-page]'), 'there is no "Open Workspace" box any more');
  ok(/Not a screen/.test(card().textContent), 'the card says so in words');
  ok(!tick('store_entry'), 'and an access invented on Purchase is not listed here');
  ok(!!tick('login') === false, 'with no Sign in invented yet, Workspace is empty on purpose');
}

console.log('\nnothing waits for the network to be believed');
{
  window.eval("S.accessUI.sub = 'u2'; S.accessUI.scope = ''; S.accessUI.page = 'page_orders'; render();");
  await wait(80);
  const held = window.fetch;
  window.fetch = () => new Promise(() => {});
  const before = puts.length;
  await setTick('approve', true);
  ok(puts.length === before, 'with every request left hanging, a tick writes nothing');
  ok(/Not saved yet/.test(pending()?.textContent || ''), 'and the bar still says it is waiting');
  click(saveBtn());
  await wait(80);
  const saving = card().querySelector('[data-access-diff]')?.textContent || '';
  ok(/Saving access/.test(saving) && !/Saved for/.test(saving), 'a hanging save says saving, not saved');
  ok(!!tick('approve')?.disabled, 'permission edits are disabled until the pending save is confirmed');
  window.fetch = held;
}

console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
