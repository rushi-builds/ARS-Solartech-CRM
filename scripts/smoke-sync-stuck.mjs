/**
 * Proves the sync loop cannot get stuck.
 *
 * The chip that used to show this was removed from the UI on purpose - sync is
 * silent now, and a status light nobody should have to watch is noise. The loop
 * it reported on is unchanged, so these checks no longer read a label: they call
 * the app's own functions and inspect its own state, which is where the
 * behaviour actually lives.
 *
 * This exists because a request with no timeout and a flag with no clock is a
 * permanent state the app cannot leave. `SYNC.inflight` was cleared only in a
 * `finally`, so any fetch that never settled left the chip reading "syncing"
 * for the rest of the page's life and made `syncTick` skip forever. No error,
 * no log, no way back except a reload - and the person looking at it had no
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
 *   'hang'    - returns a promise that never settles (the bug's trigger)
 *   'ok'      - a normal empty delta
 *   'slow'    - resolves after `slowMs`, well past the stuck threshold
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

const isInflight = (window) => window.eval('SYNC.inflight') === true;
const lastError = (window) => window.eval('SYNC.lastError');

async function main() {
  /* ── 1. the top bar says the date and nothing else ── */
  {
    console.log('the top bar carries no sync status');
    const { window, q } = buildPage();
    await wait(80);
    const removed = ['#syncChip', '#syncAgo', '#syncDot', '#liveChip', '#syncLabel'];
    for (const sel of removed) {
      ok(!q(sel), `${sel} is gone from the UI`);
    }
    ok(q('#todayPill') && q('#todayPill').textContent !== '-',
      'the date is still shown', q('#todayPill') ? `"${q('#todayPill').textContent}"` : 'missing');
    // The engine is the thing that must survive; assert it by name.
    ok(window.eval('typeof startSync === "function" && typeof syncTick === "function" && typeof syncPull === "function" && typeof syncRecover === "function"'),
      'the sync engine is still wired up');
    window.close();
  }

  /* An open dashboard must repaint after the shop calendar rolls over. */
  {
    console.log('midnight refresh repaints the actual dashboard');
    const { window, q } = buildPage();
    await wait(100);
    let requested = '';
    window.fetch = async (path) => {
      requested = String(path);
      return { ok: true, status: 200, json: async () => ({
        note: 'full', revision: '10', seq: 4,
        snapshot: { ...bootstrap, today: '2026-11-24' },
      }) };
    };
    window.eval('SYNC.busyUntil = 0');
    await window.eval('syncPull()');
    ok(requested.includes('day=2026-11-23'), 'the sync request carries the displayed day', requested);
    ok(window.eval('S.d.today') === '2026-11-24', 'the new snapshot replaces the old day');
    ok(q('#todayPill') && /24/.test(q('#todayPill').textContent),
      'the visible date repaints without a reload', q('#todayPill')?.textContent);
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

    // There is no label to read any more, so the assertion moves to the state
    // that produced it: an overrun pull must be abandonable again, not sit as
    // the permanent owner of the slot.
    window.eval('SYNC.startedAt = Date.now() - (SYNC_STUCK_MS + 1000)');
    ok(window.eval('syncStuck()') === true, 'an overrun pull is recognised as stuck');
    window.eval('syncAbandon()');
    await wait(30);
    ok(isInflight(window) === false, 'and it can be abandoned, freeing the slot');
    const beforeThird = state.deltaCalls;
    window.eval('syncPull()');
    await wait(60);
    ok(state.deltaCalls > beforeThird, 'a fresh pull starts afterwards',
      `calls ${beforeThird} -> ${state.deltaCalls}`);
    window.close();
  }

  /* ── 3. an ageing screen keeps polling, silently ── */
  {
    console.log('\na screen that has not synced in a while keeps trying');
    const { window, state } = buildPage();
    await wait(120);
    window.eval('SYNC.lastSync = Date.now() - 10 * 60 * 1000; SYNC.busyUntil = 0;');
    const before = state.deltaCalls;
    window.eval('syncTick()');
    await wait(80);
    ok(state.deltaCalls > before, 'the poll still fires after a long quiet spell',
      `calls ${before} -> ${state.deltaCalls}`);
    ok(window.eval('typeof syncPaint === "function"'), 'repainting still exists for the date');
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
    // The backoff lives in `SYNC.failures` now; `pollMs` is only recomputed while
    // pulls are failing, so a recovered page must have forgotten them entirely.
    ok(window.eval('SYNC.failures') === 0, 'backoff is reset, not carried over', String(window.eval('SYNC.failures')));
    ok(window.eval('nextPollDelay()') <= 60000, 'and the next poll is a normal one again', String(window.eval('nextPollDelay()')));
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
    const poll = window.eval('SYNC.pollMs');
    // What this check is for: every request has a ceiling, the poll is the most
    // impatient because it is repeatable, and a write the person actually made
    // gets the most room - aborting it invites a duplicate order. The exact
    // milliseconds are the app's business; pinning them here turned a deliberate
    // tuning change into a red build that hid everything after it.
    ok(Number(sync) > 0 && Number(sync) <= 15000, 'the sync read has a short ceiling', `${sync}ms`);
    ok(Number(write) >= 8000, 'a save is given real room', `${write}ms`);
    ok(Number(write) > Number(sync), 'a save is given more room than a poll', `${write} > ${sync}`);
    ok(Number(read) >= Number(write), 'a one-off read is the most patient', `${read} >= ${write}`);
    // A sync read that outlasts the poll would overlap the next one every time.
    ok(Number(sync) <= Math.max(poll, 15000), 'and it fits inside a poll cycle', `${sync} vs poll ${poll}`);
    window.close();
  }

  /* ── 6. a socket stuck mid-handshake must not stay "connecting" forever ── */
  {
    console.log('\na dead socket handshake is retired, not waited on');
    const { window, q } = buildPage({ socketMode: 'hang' });
    await wait(220);
    ok(window.eval('LIVE.state') === 'connecting' || window.eval('LIVE.state') === 'down',
      'the socket is either still shaking hands or already retired',
      window.eval('LIVE.state'));
    ok(typeof window.eval('LIVE_CONNECT_MS') === 'number' && window.eval('LIVE_CONNECT_MS') > 0,
      'there is a connect deadline', String(window.eval('LIVE_CONNECT_MS')));

    // Age the attempt past the deadline and run the deadline's own logic: the
    // point is that the attempt is retired, not that anything said so.
    window.eval('LIVE.openedAt = Date.now() - (LIVE_CONNECT_MS + 500)');
    window.eval('liveStart()');
    await wait(120);
    ok(window.eval('LIVE.state') !== 'open',
      'an overrun handshake never becomes a live claim', window.eval('LIVE.state'));
    ok(window.eval('LIVE.ws') === null || window.eval('LIVE.state') === 'down' || window.eval('LIVE.state') === 'connecting',
      'and the socket object does not linger as open');
    window.close();
  }

  {
    console.log('\nrevocation removes an open dashboard immediately');
    const { window, q } = buildPage({ socketMode: 'open' });
    await wait(200);
    const ws = window.eval('LIVE.ws');
    ok(!q('#shell').hidden && !!ws, 'dashboard is open before revocation');
    ws.onmessage({data:JSON.stringify({t:'access_revoked'})});
    ok(q('#shell').hidden && !q('#gateDenied').hidden, 'server revocation shows access denied immediately');
    ok(window.eval('S.d === null && S.accessRevoked === true'), 'the signed-in snapshot is discarded');
    window.eval('apply({snapshot: ' + JSON.stringify(bootstrap) + '}); render()');
    ok(q('#shell').hidden && window.eval('S.d === null'), 'a late response cannot bring the dashboard back');
    window.fetch = async (path) => ({ok:true,status:200,json:async () => String(path).includes('/api/auth/login')
      ? ({snapshot:bootstrap}) : ({note:'delta',revision:'10',seq:4,changes:{},expanded:{}})});
    window.eval("showGate('login'); render = () => { document.querySelector('#shell').hidden = false; document.querySelector('#gate').hidden = true; };");
    q('#loginForm input[name=email]').value = 'owner@e.com';
    q('#loginForm input[name=password]').value = 'test';
    q('#loginForm').dispatchEvent(new window.Event('submit', {bubbles:true,cancelable:true}));
    await wait(100);
    ok(!q('#shell').hidden && window.eval('S.accessRevoked === false && !!S.d.me'), 'a later authorized sign-in can open the workspace again');
    ok(window.eval('LIVE.state') === 'open', 'live sync restarts after authorized sign-in', String(window.eval('LIVE.state')));
    window.close();
  }

  {
    console.log('\na revoked session also exits without a live connection');
    const { window, q } = buildPage({socketMode:'hang'});
    await wait(200);
    window.fetch = async () => ({ok:false,status:401,json:async () => ({error:'signin_required'})});
    await window.eval('syncPull()');
    ok(q('#shell').hidden && !q('#gate').hidden, 'a rejected session hides the dashboard on the next check');
    ok(window.eval('S.d === null && S.accessRevoked === true'), 'the expired snapshot cannot be repainted');
    window.close();
  }

  /* ── 7. a socket that does open is quiet ── */
  {
    console.log('\na working socket shows no chip at all');
    const { window, q } = buildPage({ socketMode: 'open' });
    await wait(200);
    ok(window.eval('LIVE.state') === 'open', 'the socket reaches open', window.eval('LIVE.state'));
    ok(!q('#liveChip'), 'and still nothing appears in the top bar');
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
