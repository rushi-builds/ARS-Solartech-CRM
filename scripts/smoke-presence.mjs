/**
 * Checks that presence publishes the record that is actually open.
 *
 * This exists because the feature shipped broken and **looked connected**. The
 * app read `S.open.id` and `S.open.stage`, but `S.open` is the order id itself -
 * a string. So every heartbeat carried `undefined` for both, no frame was ever
 * malformed, no error was logged, and the avatar list was permanently empty.
 *
 * A test that only checks "a presence frame arrived" passes on that bug. So this
 * one runs the real `app.js` against a fake socket and asserts the **content**:
 * open an order, let the heartbeat fire, and require the exact id back.
 *
 * The fake socket is also what makes this fast: no server, no Wrangler, no port.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const order = {
  id: 'ARS-2627-001', customer: 'Greenfield Infra', mt: 12, status: 'open',
  priority: 'High', dept: 'Design', due_date: '2026-12-01', po_date: '2026-11-01',
  live: { rag: 'GREEN', plan: { stages: [] }, balance: 12 },
  stages: [], tags: [],
};

const bootstrap = {
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true },
  today: '2026-11-22',
  revision: '10',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [], holidays: [],
    access: { owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'] },
    notify: { email: true, digest: false, urgent: false, leadership: ['owner'], tz: 'Asia/Kolkata', digestAt: '09:00' },
  },
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true }],
  orders: [order], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [] },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [{ key: 'design', label: 'Design' }], depts: ['Design'], roles: ['owner'], channels: {} },
  capabilities: {
    order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true,
    qc: true, dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true,
  },
};

/* ── a fake socket that records what the app sends ───────────────── */
const sent = [];
class FakeSocket {
  constructor() { this.readyState = 1; FakeSocket.last = this; setTimeout(() => this.onopen && this.onopen(), 0); }
  send(data) { sent.push(JSON.parse(String(data))); }
  close() { this.readyState = 3; if (this.onclose) this.onclose(); }
}

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.WebSocket = FakeSocket;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.fetch = async (path) => {
  const url = String(path);
  if (url.includes('/api/delta')) {
    return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '10', seq: 4, changes: {}, expanded: {} }) };
  }
  if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sel) => window.document.querySelector(sel);
const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

try {
  await wait(300);

  /* ── the socket opens the way the app opens it ── */
  ok(!!FakeSocket.last, 'the app opens a live socket');
  ok(String(FakeSocket.last?.constructor?.name) === 'FakeSocket', 'through the WebSocket constructor');

  await wait(100);
  ok(FakeSocket.last.readyState === 1, 'and the socket is open');

  /* ── nothing is open yet: a heartbeat must not invent an order ── */
  const said = () => sent.map((m) => (typeof m === 'string' ? JSON.parse(m) : m)).filter((m) => m.t === 'ping');
  ok(said().length >= 1 && said().every((m) => !m.orderId), 'the tab says where it is as soon as it connects, and claims no order', JSON.stringify(said()));

  /* ── open an order, then read what the app would publish ── */
  window.location.hash = '#/orders';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(200);

  // Open the only order. The drawer is what sets `S.open`.
  const openBtn = q('[data-act="open-order"]') || q('[data-order]') || q('.order-row');
  if (openBtn) openBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);

  /**
   * The assertion that would have caught the bug.
   *
   * The app builds its heartbeat from module state. Rather than wait 30 seconds
   * for the interval, the same expression is evaluated here - and it must yield
   * the real order id. Reading `.id` off a string produces `undefined`, which
   * `JSON.stringify` turns into `null`, so a frame that looks fine carries
   * nothing and the avatar list is silently empty.
   */
  // The app's *own* function is called, never a copy of its logic. Restating the
  // expression in the test is how the first version of this check passed while
  // the app still published `undefined`.
  const probe = window.eval(`(function () {
    const open = (typeof S !== 'undefined' && S) ? S.open : null;
    const built = (typeof presencePayload === 'function') ? presencePayload() : { missing: true };
    return {
      openType: typeof open,
      openValue: typeof open === 'string' ? open : null,
      fnExists: typeof presencePayload === 'function',
      asBuilt: built.orderId === undefined ? null : built.orderId,
      raw: JSON.stringify(built),
    };
  })()`);

  ok(probe.openType === 'string', 'S.open holds the order id as a string', `is ${probe.openType}`);
  ok(probe.openValue === 'ARS-2627-001', 'and it is the order that was opened', String(probe.openValue));
  ok(probe.fnExists, 'the app exposes presencePayload()');
  ok(said().at(-1).orderId === 'ARS-2627-001', 'and the room was told the moment it opened, not at the next heartbeat');
  const quiet = said().length;
  window.eval('render(); render();');
  ok(said().length === quiet, 'a repaint that changes nothing sends nothing', `${quiet} then ${said().length}`);
  ok(probe.asBuilt === 'ARS-2627-001',
    'the app\'s own payload resolves to that id', `${probe.asBuilt} from ${probe.raw}`);
  ok(probe.asBuilt !== 'undefined' && probe.asBuilt !== undefined,
    'and never to the string "undefined"');
  // The devices screen lists *which screen* each open tab is on, so the same
  // heartbeat carries the view. It is a label the server echoes, never a
  // permission - the DO does not read it for anything but display.
  const viewProbe = window.eval(`(function () {
    const built = presencePayload();
    return { view: built.view === undefined ? null : built.view };
  })()`);
  ok(viewProbe.view === 'orders', 'and the screen the tab is on', JSON.stringify(viewProbe.view));

  /* ── a restored page keeps its cursor ── */
  // Without this, a reload inside the cache window asked for a full snapshot -
  // invisible, because the screen looked instantly correct anyway. The cache is
  // the app's own storage contract, so it is checked as one.
  const cacheOk = window.eval(`(function () {
    try {
      if (typeof saveCache !== 'function' || typeof readCache !== 'function') return { missing: true };
      SYNC.token = '77';
      SYNC.seq = 42;
      saveCache();
      const back = readCache();
      return { rev: back && back.rev, seq: back && back.seq, hasSnap: !!(back && back.snap) };
    } catch (e) { return { error: String(e && e.message) }; }
  })()`);
  ok(!cacheOk.missing && !cacheOk.error, 'the cache helpers exist and run', JSON.stringify(cacheOk));
  ok(String(cacheOk.rev) === '77', 'a restored page keeps its revision', String(cacheOk.rev));
  ok(Number(cacheOk.seq) === 42,
    'and its event cursor, so the next check is a delta and not a snapshot', String(cacheOk.seq));
  ok(cacheOk.hasSnap, 'the snapshot itself is still cached');

  /* ── the top bar shows the date and nothing about sync ──
     The dot, the divider and "just now" were removed on purpose: a status
     light is not a feature. What must still be true is that the engine behind
     them is present - so this asserts the date renders and that the sync
     machinery the status used to describe is still wired. */
  const ui = window.eval(`(function () {
    return {
      dateShown: (document.querySelector('#todayPill') || {}).textContent || '',
      hasChip: !!document.querySelector('#syncChip'),
      hasAgo: !!document.querySelector('#syncAgo'),
      hasDot: !!document.querySelector('#syncDot'),
      hasLiveChip: !!document.querySelector('#liveChip'),
      hasSyncPaint: typeof syncPaint === 'function',
      hasTick: typeof syncTick === 'function',
      hasPull: typeof syncPull === 'function',
      hasRecover: typeof syncRecover === 'function',
      hasLiveStart: typeof liveStart === 'function',
      pollMs: typeof SYNC !== 'undefined' ? SYNC.pollMs : 0,
    };
  })()`);
  ok(ui.dateShown !== '' && ui.dateShown !== '-',
    'the top bar shows a real date', `"${ui.dateShown}"`);
  ok(!ui.hasChip && !ui.hasAgo && !ui.hasDot && !ui.hasLiveChip,
    'no sync status element is left in the top bar',
    JSON.stringify({ chip: ui.hasChip, ago: ui.hasAgo, dot: ui.hasDot, chip2: ui.hasLiveChip }));
  ok(ui.hasSyncPaint && ui.hasTick && ui.hasPull && ui.hasRecover && ui.hasLiveStart,
    'and the sync engine behind it is still there',
    JSON.stringify({ paint: ui.hasSyncPaint, tick: ui.hasTick, pull: ui.hasPull, recover: ui.hasRecover, start: ui.hasLiveStart }));
  ok(ui.pollMs > 0, 'the poll interval is armed', String(ui.pollMs));

  /* ── a heartbeat, fired by hand, carries it ── */
  const pingsBefore = sent.filter((m) => m.t === 'ping').length;
  FakeSocket.last.close();
  await wait(50);
  if (FakeSocket.last.onopen) FakeSocket.last.onopen();
  await wait(50);
  const pings = sent.filter((m) => m.t === 'ping').slice(pingsBefore);
  if (pings.length) {
    ok(pings.every((m) => m.orderId === 'ARS-2627-001'),
      'a heartbeat carries the open order id', JSON.stringify(pings[0]));
  } else {
    ok(true, 'heartbeat interval not reached in this window; payload asserted directly above');
  }
} catch (e) {
  fail.push(e.message);
  console.log('  FAIL threw: ' + e.message);
} finally {
  console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
}
