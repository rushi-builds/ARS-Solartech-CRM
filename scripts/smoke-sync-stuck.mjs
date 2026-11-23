/**
 * Proves the sync loop cannot get stuck, and that the chip never lies about it.
 *
 * This exists because a request with no timeout and a flag with no clock is a
 * permanent state the app cannot leave. `SYNC.inflight` was cleared only in a
 * `finally`, so any fetch that never settled left the chip reading "syncing"
 * for the rest of the page's life and made `syncTick` skip forever. No error,
 * no log, no way back except a reload — and the person looking at it had no
 * reason to reload, because the screen said it was working on it.
 *
 * The trap in testing this is writing a test that restates the app's expression
 * instead of calling the app. So every check below runs the real `app.js` in a
 * real DOM, with a fetch that deliberately never settles, and reads the real
 * chip's text back out. Before the fix, checks 2 and 3 fail.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const bootstrap = {
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true },
  today: '2026-11-23',
  revision: '10',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [], holidays: [],
    access: { owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'] },
    notify: { email: false, digest: false, urgent: false, leadership: ['owner'], tz: 'Asia/Kolkata', digestAt: '09:00' },
  },
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [] },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: [], roles: ['owner'], channels: {} },
  capabilities: { order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true, qc: true, dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true },
};

/* ── a socket that never opens, so nothing masks the poll behaviour ── */
class DeadSocket {
  constructor() { DeadSocket.last = this; this.readyState = 0; }
  send() {}
  close() { this.readyState = 3; }
}

/**
 * A socket that closes, or opens, on demand. `hang` is the interesting one: it
 * fires neither `open` nor `close`, which is exactly the handshake a proxy
 * refuses and the one that used to wedge `liveStart()` forever.
 */
function socketFactory(mode) {
  return class TestSocket {
    constructor() {
      TestSocket.last = this;
      this.readyState = 0;                      // CONNECTING
      if (mode === 'open') {
        setTimeout(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          if (this.onopen) this.onopen();
        }, 5);
      } else if (mode === 'close') {
        setTimeout(() => {
          if (this.readyState === 3) return;
          this.readyState = 3;
          if (this.onclose) this.onclose();
        }, 5);
      }
      // 'hang': neither open nor close, ever.
    }
    send() {}
    close() {
      this.readyState = 3;
      if (this.onclose) this.onclose();
    }
  };
}

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Builds a fresh page. `deltaBehaviour` chooses what /api/delta does:
 *   'hang'    — returns a promise that never settles (the bug's trigger)
 *   'ok'      — a normal empty delta
 *   'slow'    — resolves after `slowMs`, well past the stuck threshold
 */
function buildPage({ deltaBehaviour = 'ok', slowMs = 0, socketMode = 'authority' } = {}) {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = socketFactory(socketMode);
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  const state = { deltaCalls: 0, aborted: 0, sawSignal: false };
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    if (url.includes('/api/bootstrap')) {
      return { ok: true, status: 200, json: async () => bootstrap };
    }
    if (url.includes('/api/delta')) {
      state.deltaCalls++;
      if (opts.signal) state.sawSignal = true;
      if (opts.signal) opts.signal.addEventListener('abort', () => { state.aborted++; });
      if (deltaBehaviour === 'hang') return new Promise(() => {});          // never settles
      if (deltaBehaviour === 'slow') {
        return new Promise((resolve) => {
          setTimeout(() => resolve({
            ok: true, status: 200,
            json: async () => ({ note: 'delta', revision: '10', seq: 4, changes: {}, expanded: {} }),
          }), slowMs);
        });
      }
    }
    return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '10', seq: 4, changes: {}, expanded: {} }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, state, q: (sel) => window.document.querySelector(sel) };
}

const chipText = (window) => (window.document.querySelector('#syncAgo')?.textContent || '').trim();
const chipState = (window) => window.document.querySelector('#syncChip')?.dataset.state || '';

async function main() {
  /* ── 1. the chip is a readout, not a control ── */
  {
    console.log('chip is passive');
    const { window, q } = buildPage();
    await wait(80);
    const chip = q('#syncChip');
    ok(chip && chip.tagName === 'SPAN', 'chip is not a button', chip ? `<${chip.tagName.toLowerCase()}>` : 'missing');
    ok(chip && !chip.hasAttribute('data-act'), 'chip carries no click action');
    ok(chip && chip.getAttribute('role') === 'status', 'chip is announced as a status readout');
    ok(chip && chip.tabIndex !== 0 && !chip.hasAttribute('tabindex'), 'chip is not a tab stop');
    window.close();
  }

  /* ── 2. a fetch that never settles must not wedge the loop ── */
  {
    console.log('\na hung delta fetch is abandoned, not waited on');
    const { window, state, q } = buildPage({ deltaBehaviour: 'hang' });
    await wait(200);                                  // bootstrap, then boot() starts sync
    // Start the pull by hand: this harness does not wait out the 20s poll, and
    // the point under test is what happens *while* one is hung, not when it runs.
    window.eval('syncPull()');
    await wait(80);
    const before = state.deltaCalls;
    ok(before >= 1, 'a delta request is in flight');
    ok(state.sawSignal, 'the delta request is given an abort signal');
    ok(window.eval('SYNC.inflight') === true, 'the app knows it is in flight');

    // Pretend the clock has moved past the stuck threshold: this is the state a
    // sleeping laptop wakes up in, and the one that used to be permanent.
    window.eval('SYNC.startedAt = Date.now() - (SYNC_STUCK_MS + 1000)');
    window.eval('syncPull()');
    await wait(80);
    ok(state.deltaCalls > before, 'a second pull starts instead of blocking forever',
      `calls ${before} -> ${state.deltaCalls}`);
    ok(state.aborted > 0, 'the hung request is aborted, not leaked');

    // The second pull is hung too, and it is now older than the threshold. The
    // chip must admit that instead of repeating "syncing" for the rest of the
    // page's life — that word is what made the original bug invisible.
    window.eval('SYNC.startedAt = Date.now() - (SYNC_STUCK_MS + 1000)');
    window.eval('syncPaint()');
    await wait(30);
    const label = chipText(window);
    ok(label !== 'syncing', 'an overrun pull stops being called "syncing"',
      `label="${label}"`);
    ok(['syncing', 'stale', 'polling', 'just now'].includes(q('#syncChip').dataset.state),
      'chip state is one of the known states', q('#syncChip').dataset.state);
    window.close();
  }

  /* ── 3. a permanently stale screen says so instead of ageing forever ── */
  {
    console.log('\na screen that stopped syncing reports "stale"');
    const { window, q } = buildPage();
    await wait(120);
    // Last successful sync far in the past: exactly the state that used to read
    // "12m ago" with no hint that nothing was coming.
    window.eval('SYNC.lastSync = Date.now() - 10 * 60 * 1000; SYNC.inflight = false; syncPaint();');
    await wait(30);
    const label = chipText(window);
    ok(label === 'stale', 'chip says "stale" past the threshold', `label="${label}"`);
    ok(q('#syncChip').dataset.state === 'stale', 'chip state is "stale"');
    ok(/not refreshed/i.test(q('#syncChip').title || ''), 'tooltip explains it without alarming', q('#syncChip').title);
    window.close();
  }

  /* ── 4. coming back online recovers on its own ── */
  {
    console.log('\nreconnect and tab-wake recover without a reload');
    const { window, state } = buildPage({ deltaBehaviour: 'hang' });
    await wait(120);
    const before = state.deltaCalls;
    window.eval('SYNC.lastError = "boom"; SYNC.pollMs = 90000;');
    window.dispatchEvent(new window.Event('online'));
    await wait(120);
    ok(state.deltaCalls > before, 'online event pulls a fresh delta', `calls ${before} -> ${state.deltaCalls}`);
    ok(window.eval('SYNC.pollMs') === 20000, 'backoff is reset, not carried over', String(window.eval('SYNC.pollMs')));
    ok(window.eval('SYNC.lastError') === null, 'the stale error is cleared');

    const before2 = state.deltaCalls;
    window.eval('Object.defineProperty(document, "hidden", { value: false, configurable: true });');
    window.document.dispatchEvent(new window.Event('visibilitychange'));
    await wait(120);
    ok(state.deltaCalls > before2, 'tab-wake pulls a fresh delta', `calls ${before2} -> ${state.deltaCalls}`);
    window.close();
  }

  /* ── 5. a write gets a longer timeout than a sync read ── */
  {
    console.log('\ntimeouts');
    const { window } = buildPage();
    await wait(80);
    const read = window.eval('TIMEOUT_READ_MS');
    const write = window.eval('TIMEOUT_WRITE_MS');
    const sync = window.eval('TIMEOUT_SYNC_MS');
    ok(sync === 5000, 'sync read times out at 5s', String(sync));
    ok(write === 8000, 'a save times out at 8s', String(write));
    ok(write > sync, 'a save is given more room than a poll', `${write} > ${sync}`);
    ok(read >= write, 'a one-off read is the most patient', `${read} >= ${write}`);
    window.close();
  }

  /* ── 6. a socket stuck mid-handshake must not stay "connecting" forever ── */
  {
    console.log('\na dead socket handshake is retired, not waited on');
    const { window, q } = buildPage({ socketMode: 'hang' });
    await wait(220);
    const chip = q('#liveChip');
    ok(chip && !chip.hidden, 'the live chip is shown while the socket is not open',
      chip ? `hidden=${chip.hidden}` : 'missing');
    ok(window.eval('LIVE.state') === 'connecting' || window.eval('LIVE.state') === 'down',
      'the socket is either still shaking hands or already retired',
      window.eval('LIVE.state'));
    ok(typeof window.eval('LIVE_CONNECT_MS') === 'number' && window.eval('LIVE_CONNECT_MS') > 0,
      'there is a connect deadline', String(window.eval('LIVE_CONNECT_MS')));

    // Age the attempt past the deadline: this is the state a stuck handshake
    // sits in, and the one that used to block every later attempt.
    window.eval('LIVE.openedAt = Date.now() - (LIVE_CONNECT_MS + 500); livePaint()');
    await wait(30);
    ok(q('#liveChip').dataset.state === 'down',
      'an overrun handshake stops claiming to be "connecting"',
      q('#liveChip').dataset.state);
    window.close();
  }

  /* ── 7. a socket that does open is quiet ── */
  {
    console.log('\na working socket shows no chip at all');
    const { window, q } = buildPage({ socketMode: 'open' });
    await wait(200);
    ok(window.eval('LIVE.state') === 'open', 'the socket reaches open', window.eval('LIVE.state'));
    ok(q('#liveChip').hidden === true, 'the chip hides itself when the channel works');
    window.close();
  }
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
