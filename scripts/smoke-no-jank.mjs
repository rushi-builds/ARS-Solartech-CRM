/**
 * Proves the screen does not move under the person's hands during a refresh.
 *
 * This exists because render() is called by the poll, by every optimistic write
 * and by every mutation - roughly every 20 seconds on an idle tab. Each call
 * tore down #view and re-added the `.enter` class, which replays a staggered
 * `rise` animation on the top four children: the whole screen shifted up 9px,
 * faded in, and the content moved after the pointer had already decided where
 * to click. That is the "jumps up and down" that made the app feel slow even
 * when nothing was slow.
 *
 * Same class of bug in the drawer: openDrawer() rewrote its innerHTML on every
 * render, so a refresh deleted the node holding the cursor, dropped the text
 * being typed, and reset the slide-in transform.
 *
 * Both are now tied to a deliberate change - navigating, or opening a different
 * order - instead of to a data refresh. These checks dispatch the real calls and
 * watch the real DOM.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const order = {
  id: 'ARS-2627-001', customer: 'ECG Solar', mt: 12, status: 'open', priority: 'High',
  dept: 'Design', due_date: '2026-12-01', po_date: '2026-11-01', project: 'Rooftop',
  live: { rag: 'GREEN', stage: 'Sales handover', plan: { stages: [] }, balance: 12 },
  stages: [], tags: [],
};
const bootstrap = {
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true },
  today: '2026-11-23', revision: '10',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [], holidays: [],
    access: { owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'] },
    notify: { email: false, digest: false, urgent: false, leadership: ['owner'], tz: 'Asia/Kolkata', digestAt: '09:00' },
  },
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true }],
  orders: [order], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [{ key: 'sal', label: 'Sales handover' }], depts: ['Design'], roles: ['owner'], channels: {} },
  capabilities: { order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true, qc: true, dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true },
};

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function buildPage() {
  const dom = new JSDOM(html, { url: 'https://crm.test/#/dashboard', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path) => {
    const url = String(path);
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
    if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '10', seq: 4, changes: {}, expanded: {} }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return window;
}

async function main() {
  const window = buildPage();
  // The KPI figures rise for a second after the first paint. Capturing the
  // baseline mid-animation made this check a coin flip: the "refresh" wrote the
  // finished figure while the baseline held half of the animation. Wait for the
  // numbers to land, then start comparing like for like.
  await wait(1300);
  const d = window.document;

  /* ── 1. a refresh does not replay the entrance animation ── */
  console.log('background refresh does not move the screen');
  const view = d.querySelector('#view');
  // A marker node: if #view is rebuilt, this node disappears. That is the exact
  // symptom - the screen you were looking at is replaced under you.
  view.classList.remove('enter');           // start from the settled state

  // A node the view's own markup will never contain - appended AFTER the
  // baseline is captured. If render() writes innerHTML unconditionally, this
  // disappears; if it recognises the markup as unchanged, it survives. That is
  // the difference between "nothing happened" and "the screen was replaced with
  // an identical copy", and the second one is what people feel as lag: the node
  // holding focus dies, scroll inside it resets, and the browser's hit-test
  // cache is thrown away.
  const htmlBefore = view.innerHTML;
  const marker = d.createElement('span');
  marker.id = 'marker';
  view.appendChild(marker);

  window.eval('render()');
  await wait(20);
  ok(view.innerHTML.replace('<span id="marker"></span>', '') === htmlBefore,
    'a refresh produces the same markup');
  ok(d.querySelector('#marker') === marker,
    'and the nodes were reused rather than replaced',
    d.querySelector('#marker') ? 'same node' : 'rebuilt');
  ok(!view.classList.contains('enter'),
    'and does not replay the rise animation', view.className);

  /* ── 2. navigating DOES animate: that is a deliberate move ── */
  console.log('\nnavigating still feels intentional');
  window.location.hash = '#/orders';
  d.dispatchEvent(new window.HashChangeEvent('hashchange'));
  window.eval('render()');
  await wait(20);
  ok(view.classList.contains('enter'), 'changing screen plays the entrance',
    view.dataset.view);
  ok(view.dataset.view === 'orders', 'and records which screen it drew', view.dataset.view);

  /* ── 3. the drawer is not torn down by a refresh ── */
  console.log('\nthe open order is not rebuilt under the cursor');
  window.eval("openDrawer('ARS-2627-001')");
  await wait(30);
  const drawer = d.querySelector('#drawer');
  ok(!!drawer.querySelector('.drawer-panel'), 'the drawer opens');
  const head = drawer.querySelector('.drawer-head h3');
  ok(!!head, 'and has a header');

  const before = drawer.querySelector('.drawer-panel');
  window.eval('render()');
  await wait(30);
  ok(drawer.querySelector('.drawer-panel') === before,
    'a background refresh leaves the panel node in place');

  window.eval("openDrawer('ARS-2627-001', true)");
  await wait(20);
  ok(drawer.querySelector('.drawer-panel') === before,
    'and a silent repaint of the same record does not rebuild it either');

  /* ── 4. a refresh that brings NEW data still shows it ── */
  console.log('\nnew data still arrives without destroying what you typed');
  const box = drawer.querySelector('[data-note-input]');
  box.value = 'half-written note';
  box.focus();

  // A colleague moves the stage in another tab. The panel must show it.
  // The marker is deliberately a string the template cannot contain on its own:
  // matching a real stage name like "Production" succeeds against the static
  // "Production days" label whether or not the refresh did anything.
  window.eval("S.d.orders[0].live.stage = 'Stage-Zeta-7731'; render()");
  await wait(30);
  ok(/Stage-Zeta-7731/.test(drawer.textContent), 'the new stage appears without a click');
  ok(drawer.querySelector('[data-note-input]') === box && box.value === 'half-written note',
    'and the half-written note is still there, still focused',
    d.activeElement === box ? 'focused' : 'focus lost');

  /* ── 5. a DIFFERENT order shows its own data ── */
  window.eval("S.d.orders.push(Object.assign({}, S.d.orders[0], { id: 'ARS-2627-002', customer: 'Second', live: Object.assign({}, S.d.orders[0].live, { stage: 'Dispatch' }) })); openDrawer('ARS-2627-002')");
  await wait(30);
  ok(/Second/.test(drawer.textContent), 'a different order shows its customer', '');
  ok(!/Stage-Zeta-7731/.test(drawer.textContent), 'and not the previous order\'s stage');

  /* ── 6. typing in the order search does not rebuild the page ── */
  console.log('\ntyping filters without the page moving');
  window.eval("closeDrawer(); location.hash = '#/orders'; render()");
  await wait(30);
  window.eval("S.d.orders.push(Object.assign({}, S.d.orders[0], { id: 'ARS-2627-009', customer: 'Zebra Solar' })); render()");
  await wait(30);

  const box2 = d.querySelector('#q');
  ok(!!box2, 'the search box exists');
  box2.focus();
  box2.value = 'Zeb';
  const inputEv = new window.Event('input', { bubbles: true });
  box2.dispatchEvent(inputEv);
  await wait(30);

  ok(d.querySelector('#q') === box2, 'typing keeps the same input node', '');
  ok(d.activeElement === box2, 'and the caret stays in it', d.activeElement === d.body ? 'focus lost to body' : '');
  ok(d.querySelector('#q').value === 'Zeb', 'and the text is still there', d.querySelector('#q').value);
  ok(/Zebra Solar/.test(d.querySelector('#view').textContent), 'while the table still filters live');
  ok(!/ECG Solar/.test(d.querySelector('#view').textContent), 'and hides what does not match');

  /* ── 7. the customers search behaves the same way ── */
  console.log('\nand so does the customers search');
  window.eval("location.hash = '#/customers'; render()");
  await wait(30);
  const cq = d.querySelector('#custQ');
  ok(!!cq, 'the customers search exists');
  if (cq) {
    cq.focus();
    cq.value = 'Pune';
    cq.dispatchEvent(new window.Event('input', { bubbles: true }));
    await wait(30);
    ok(d.querySelector('#custQ') === cq && cq.value === 'Pune',
      'typing there also keeps its node and text', '');
    ok(d.activeElement === cq, 'and its caret', d.activeElement === d.body ? 'focus lost to body' : '');
  }

  /* ── 8. no live backdrop-filter left to recompute on scroll ── */
  //
  // The rule is about scroll frames: a blur on a sticky bar or a drawer is
  // recomputed for every pixel the user pans. The sign-in card is the one place
  // where a blur is painted once and never scrolls under anything - it is a
  // still photograph behind a static panel - so it is allowed there, and only
  // there, and only on a panel that has been given its own layer.
  console.log('\nno blur is recomputed while scrolling');
  const gatePanel = (css.match(/\.gate-panel\s*\{[^}]*\}/g) || []).join('\n');
  const restsOfCss = css.split(/\.gate-panel\s*\{[^}]*\}/).join('\n');
  const blurUses = restsOfCss.split('\n').filter((line) => /backdrop-filter\s*:/.test(line) && !/^\s*(\/\*|\*)/.test(line));
  ok(blurUses.length === 0, 'no backdrop-filter anywhere it can scroll',
    blurUses.length ? blurUses.join(' | ') : '');
  const gateBlur = /backdrop-filter\s*:/.test(gatePanel);
  ok(!gateBlur || /isolation\s*:\s*isolate/.test(gatePanel),
    'the one blur that is allowed sits on its own layer',
    gateBlur ? 'the sign-in card blurs without isolation: isolate' : 'no blur on the card');

  window.close();
}

main()
  .then(() => {
    console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
    process.exit(fail.length ? 1 : 0);
  })
  .catch((e) => {
    console.log('  FAIL threw: ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
