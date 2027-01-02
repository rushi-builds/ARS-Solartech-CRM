/* ── theme ─────────────────────────────────────────────────── */
const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/></svg>';

function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}
/** The colour of the browser chrome (phone title bar, overscroll edges). */
function syncThemeColor(theme) {
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', theme === 'light' ? '#f4f2ee' : '#08090c');
}
function paintTheme() {
  const btn = $('#themeBtn');
  // The sidebar's name is text now, so there is no logo to swap when the theme
  // changes: the words take their colour from the palette like everything else.
  // A picture per theme was tried and removed - two 2 MB assets to keep in step,
  // and the day the artwork drifted one of them said the wrong thing.
  if (!btn) return;
  const light = currentTheme() === 'light';
  // Only redraw when the glyph is actually wrong. Assigning innerHTML on every
  // boot swapped the <svg> the pointer had just finished clicking for a new
  // node, which is the kind of thing that makes one click in fifty land on
  // nothing.
  const wanted = light ? SUN : MOON;
  if (btn.dataset.glyph !== (light ? 'sun' : 'moon') || !btn.firstElementChild) {
    btn.innerHTML = wanted;
    btn.dataset.glyph = light ? 'sun' : 'moon';
  }
  btn.title = light ? 'Switch to dark theme' : 'Switch to light theme';
  btn.setAttribute('aria-label', btn.title);
  syncThemeColor(currentTheme());
}
/**
 * Applies a theme and remembers it in this browser.
 *
 * Two stores on purpose. localStorage is what the inline script in index.html
 * reads before the stylesheet, so the first paint is already the right palette;
 * the account is what makes the choice follow a person to another machine. The
 * local one is the fast path, the account one is the truth.
 */
function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  try { localStorage.setItem('ars-theme', t); } catch { /* private mode */ }
  paintTheme();
}

/**
 * Saves the palette on the account, quietly.
 *
 * Fired by both the top-bar button and the switch on the account card, so the
 * two can never disagree about what is stored. It is a single column and the
 * answer is this person's own row - no delta pull, no repaint: the screen is
 * already the colour they asked for.
 */
async function saveTheme(theme) {
  const me = S.d && S.d.me;
  if (!me || (me.theme || 'light') === theme) return;
  S.themePending = theme;
  try {
    const res = await api('/api/me', 'PATCH', { theme });
    if (res && res.user) {
      patchUserLocal(res.user);
      saveCache();
    }
  } catch (e) {
    toast(e.message || 'Could not save the theme', 'err');
  } finally {
    S.themePending = null;
  }
}

function toggleTheme() {
  const next = currentTheme() === 'light' ? 'dark' : 'light';
  applyTheme(next);
  saveTheme(next);
}

/**
 * A photograph that cannot be fetched becomes initials again.
 *
 * The bytes are not in the snapshot, so every face is a request; a picture
 * removed on another machine, or one that failed to make it to the database,
 * would otherwise paint a broken-image icon in the top bar and in every row.
 * One listener in the capture phase, because `error` on an <img> does not
 * bubble.
 */
document.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!img || img.tagName !== 'IMG' || !img.closest) return;
  // Two shapes: an <img class="avatar ava-img"> standing in for the initials,
  // and the fixed top-bar spot, where the <img> sits inside the avatar span.
  const ava = img.closest('.ava-img');
  if (!ava) return;
  // The fixed top-bar spot keeps its element (and its id) and simply loses the
  // picture class; a card avatar is the image itself, so it is swapped for a
  // span with the same classes.
  if (ava !== img) {
    ava.classList.remove('ava-img');
    ava.textContent = img.dataset.init || '?';
    return;
  }
  if (!ava.parentElement) return;
  const span = document.createElement('span');
  span.className = String(ava.className).replace(/\s*ava-img/, '').trim();
  span.textContent = img.dataset.init || '?';
  ava.parentElement.replaceChild(span, ava);
}, true);

/* ── top bar popovers ──────────────────────────────────────── */
function closePanels() {
  ['#notifPanel', '#accountMenu', '#herePanel'].forEach((sel) => { const el = $(sel); if (el) el.hidden = true; });
  const here = $('#presenceBtn');
  if (here) here.setAttribute('aria-expanded', 'false');
}

/* ── live sync ─────────────────────────────────────────────────
   Every other workspace (Notion, Linear, Figma) keeps itself current and has
   no reload button. Same deal here, and it stays cheap:

   · a poll asks /api/revision, which is a handful of COUNTs + MAX(updated_at),
     not the workspace;
   · a full snapshot is only pulled when that token actually moves;
   · polling pauses while the tab is hidden, while you type, while a modal is
     open, while a dropdown is open, and for a moment after your own change
     (the change already returned a fresh snapshot);
   · if a refresh would interrupt something, it waits and retries - nothing
     you are looking at ever jumps.
   Cost at rest: one tiny request every 20s, and zero full snapshots. */
const SYNC = {
  token: null,        // last revision the screen is known to match
  seq: null,          // newest event id the screen is known to have
  pollMs: 7000,       // at-rest poll interval (hidden tab: no polling at all)
  busyUntil: 0,       // quiet window after our own mutation
  pending: false,     // a change was found while we were busy
  inflight: false,
  // When the current pull began. `inflight` alone is a promise to be honest
  // forever; this is the independent clock that notices when it was not.
  startedAt: 0,
  ctl: null,          // aborts the in-flight pull when it must not be trusted
  timer: 0,
  watch: 0,           // repaint/heal interval, independent of the poll loop
  lastSync: 0,
  lastError: null,
  failures: 0,        // consecutive failed pulls; drives the backoff in nextPollDelay
  applySeq: 0,        // bumped on every applied payload, to spot stale pulls
};

/**
 * A pull that has been in flight longer than this is treated as dead and
 * aborted, whatever its promise is doing. The fetch has its own 5s abort, so
 * this only fires when something below fetch misbehaves - a stalled body read,
 * a wrapped promise that never settles - and its job is to make "stuck" a state
 * the app can leave on its own rather than one only a reload fixes.
 */
const SYNC_STUCK_MS = 6000;


/**
 * How long a socket may sit in handshake before the attempt is abandoned.
 *
 * A WebSocket that never completes its opening handshake - a proxy that does
 * not upgrade, a cold Durable Object that never answers - fires neither `open`
 * nor `close`. `liveStart()` returns early while the state is `connecting`, so
 * one such handshake blocked every later attempt and the chip read "connecting"
 * for the life of the page. Same shape as the bug that made the sync chip say
 * "syncing" forever, in a different place.
 */
const LIVE_CONNECT_MS = 8000;

/** True when the in-flight pull is older than SYNC_STUCK_MS. */
function syncStuck() {
  return SYNC.inflight && SYNC.startedAt > 0 && Date.now() - SYNC.startedAt > SYNC_STUCK_MS;
}

/**
 * Abandons the current pull so a fresh one can start. Safe to call at any time:
 * the abandoned pull's `finally` sees that it is no longer the owner and does
 * not touch shared state.
 */
function syncAbandon() {
  if (!SYNC.inflight) return false;
  SYNC.abandoned = true;
  SYNC.inflight = false;
  if (SYNC.ctl) { try { SYNC.ctl.abort(); } catch { /* already aborted */ } }
  SYNC.pending = true;
  return true;
}

function syncBusy() {
  const active = document.activeElement;
  const typing = !!(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
  const modalOpen = $('#modal')?.classList.contains('open');
  const panelOpen = ['#notifPanel', '#accountMenu', '#aiPanel']
    .some((sel) => { const el = $(sel); return el && !el.hidden; });
  return typing || modalOpen || panelOpen || document.hidden || Date.now() < SYNC.busyUntil;
}

/** Record the token that came back with a mutation so we do not re-fetch it. */
function syncMark(revision, seq) {
  if (revision) SYNC.token = String(revision);
  if (seq !== undefined && seq !== null) SYNC.seq = Number(seq);
  SYNC.busyUntil = Date.now() + 2500;
  SYNC.pending = false;
  syncPaint(true);
}

/**
 * Fetches the delta for the state this screen is in.
 *
 * Returns null when there is nothing to apply. A `note: 'full'` answer is
 * applied as a whole snapshot - that is the server saying the change cannot be
 * described cheaply, and trusting it is what keeps the screen correct.
 */
async function syncFetchDelta(signal) {
  if (!S.d) return null;
  const q = new URLSearchParams();
  if (SYNC.token) q.set('rev', SYNC.token);
  if (SYNC.seq !== null) q.set('seq', String(SYNC.seq));
  if (S.d.today) q.set('day', S.d.today);
  const data = await api('/api/delta?' + q.toString(), 'GET', undefined,
    { timeout: TIMEOUT_SYNC_MS, signal });
  if (data.note === 'full') {
    if (!data.snapshot || !data.snapshot.me) return null;
    // Let the normal apply/repaint path handle it, so a midnight refresh is
    // visible and never replaces the snapshot while somebody is typing.
    return data;
  }
  const empty = !data.expanded || Object.keys(data.expanded).length === 0;
  if (empty && !(data.deleted || []).length) {
    // Nothing moved; still record where the server is so the next check is cheap.
    markDeltaSynced(data);
    return null;
  }
  return data;
}

/**
 * The sync UI is gone, so this file no longer reports freshness anywhere.
 *
 * What is gone: the dot, the divider, "just now", "syncing", "stale",
 * "reconnecting" - and every data-state the chip used to carry. A status light
 * on a channel that is working is noise, and on a channel that is not it is a
 * thing to worry about that the person cannot fix; both cost attention that
 * belongs on the orders.
 *
 * What is NOT gone, and must not be: the engine underneath. startSync() opens
 * the socket, syncTick() polls, syncPull() takes the delta, syncRecover() heals
 * a dead socket on tab-wake and reconnect, and the stuck switch abandons a pull
 * that overran. All of it still runs; only the readout was removed. Deleting a
 * status label is not the same as deleting the sync.
 *
 * The one thing that genuinely needed a signal keeps one - a failed save still
 * raises a toast, because that is a request the person made and a write that
 * may not have landed. Background sync failures stay silent: the next tick
 * retries them, and there is no action a banner would let anyone take.
 */

/** Repaint the one thing left in the top bar: today's date. */
function syncPaint(freshlySynced = false) {
  if (freshlySynced) paintToday();
}

/** Today's date, from the snapshot. Cheap, idempotent, and safe to call often. */
function paintToday() {
  const el = $('#todayPill');
  if (!el || !S.d || !S.d.today) return;
  const label = fmt(S.d.today);
  if (el.textContent !== label) el.textContent = label;
  el.title = 'Today - ' + label;
}

async function syncPull() {
  if (SYNC.inflight) {
    // Stuck rather than merely slow: take the slot over instead of waiting for
    // a pull that may never settle. This is the self-healing switch.
    if (!syncStuck()) return;
    syncAbandon();
  }
  SYNC.inflight = true;
  SYNC.abandoned = false;
  SYNC.startedAt = Date.now();
  const ctl = new AbortController();
  SYNC.ctl = ctl;
  const seqAtStart = SYNC.applySeq;
  syncPaint();
  try {
    const delta = await syncFetchDelta(ctl.signal);
    // Something you did landed while this was in flight: its delta is newer
    // than this one, so drop this payload and pick it up on the next tick.
    if (SYNC.applySeq !== seqAtStart) { SYNC.pending = true; return; }
    if (delta) {
      const payload = delta;
      // Who may do what is not a screen detail: a tab in the background still has
      // to be right the moment it is looked at, and a permission that was taken
      // away must not sit in this tab until someone clicks it. So a payload that
      // moves powers is applied even when repainting is otherwise forbidden -
      // including while the tab is hidden, where the repaint costs nothing.
      const movesPowers = !!(payload.expanded && (payload.expanded.capabilities || payload.expanded.settings));
      if (syncBusy() && !movesPowers) {
        // Never repaint under someone's hands: hold the change and retry.
        S.d.__pending = payload;
        SYNC.pending = true;
        return;
      }
      applyDelta(payload);
      SYNC.applySeq = (SYNC.applySeq || 0) + 1;
      saveCache();
      SYNC.lastSync = Date.now();
      SYNC.lastError = null;
      SYNC.failures = 0;
      render();
    }
    SYNC.pending = false;
  } catch (e) {
    if (e.status === 401) { endSession(false); return; }
    // A refresh that fails is not "offline" - the screen simply could not keep
    // up. Say so, and retry on a slowing backoff rather than in a tight loop.
    SYNC.lastError = e.message || 'Could not refresh';
    SYNC.failures = (SYNC.failures || 0) + 1;
    SYNC.pollMs = Math.min(120000, SYNC_BASE_MS * Math.pow(1.6, SYNC.failures));
  } finally {
    // A pull that was abandoned has already handed the slot to its successor;
    // clearing it here would let a third one start on top of the live one.
    if (!SYNC.abandoned) {
      SYNC.inflight = false;
      SYNC.startedAt = 0;
      SYNC.ctl = null;
      syncPaint(true);
    }
  }
}

async function syncTick() {
  clearTimeout(SYNC.timer);
  if (document.hidden) {                       // hidden tab: no traffic at all
    SYNC.timer = setTimeout(syncTick, nextPollDelay());
    return;
  }
  if (SYNC.inflight) {
    // Never a silent skip: reschedule on the stuck clock, and abandon the pull
    // outright once it has overrun, so the next tick starts clean.
    if (syncStuck()) syncAbandon();
    SYNC.timer = setTimeout(syncTick, Math.min(nextPollDelay(), SYNC_STUCK_MS));
    return;
  }
  if (!S.d) { SYNC.timer = setTimeout(syncTick, nextPollDelay()); return; }
  if (SYNC.pending || S.d.__pending) {
    // A change is already known and only waited for the screen to be free.
    if (syncBusy()) { SYNC.timer = setTimeout(syncTick, 1200); return; }
    const held = S.d.__pending;
    if (held) {
      delete S.d.__pending;
      applyDelta(held);
      SYNC.applySeq = (SYNC.applySeq || 0) + 1;
      saveCache();
      render();
      SYNC.pending = false;
      syncPaint(true);
      SYNC.timer = setTimeout(syncTick, nextPollDelay());
      return;
    }
    await syncPull();
    SYNC.timer = setTimeout(syncTick, nextPollDelay());
    return;
  }
  // The next tick is booked *before* the work, not after it: an exception in
  // applyDelta or render must cost one bad frame, never the loop itself.
  SYNC.timer = setTimeout(syncTick, nextPollDelay());
  try {
    if (!S.d) return;
    // One cheap call tells us whether anything moved and, when it did, the rows
    // themselves. The old loop asked a separate `/api/revision` question first
    // and then pulled a whole snapshot; both are gone.
    const delta = await syncFetchDelta();
    if (syncBusy()) { if (delta) { S.d.__pending = delta; SYNC.pending = true; } return; }
    if (delta) {
      applyDelta(delta);
      SYNC.applySeq = (SYNC.applySeq || 0) + 1;
      saveCache();
      render();
    }
    syncPaint(!!delta);
  } catch (e) {
    if (e.status === 401) { endSession(false); return; }
    SYNC.lastError = e.message || 'offline';
    SYNC.failures = (SYNC.failures || 0) + 1;
    SYNC.pollMs = Math.min(120000, SYNC_BASE_MS * Math.pow(1.6, SYNC.failures));
    syncPaint();
  }
}

function stopSync() {
  clearTimeout(SYNC.timer);
  clearInterval(SYNC.watch);
  SYNC.timer = 0;
  SYNC.watch = 0;
  // One place starts the channel and one place stops it. Leaving a socket open
  // after a sign-out would keep a Durable Object awake for nobody.
  liveStop();
}

/**
 * Repaints the chip on its own clock. Without this the label only changes when
 * something else happens to call syncPaint - so a screen that stopped syncing
 * kept whatever word it had, forever. One timer, two seconds, no network.
 */
function syncWatch() {
  clearInterval(SYNC.watch);
  SYNC.watch = setInterval(() => {
    if (!S.d) return;
    // The stuck switch belongs here too: it must fire even when the polling
    // loop is the thing that is wedged, which is exactly when it cannot help.
    if (syncStuck()) { syncAbandon(); syncPull(); }
    syncPaint();
  }, 2000);
}

function startSync() {
  stopSync();
  SYNC.lastSync = Date.now();
  syncPaint(true);
  syncWatch();
  SYNC.timer = setTimeout(syncTick, nextPollDelay());
  liveStart();
  watchBuild();
}

/**
 * Is there a newer build than the one this tab is running?
 *
 * A deployed Worker never reloads the tabs that are already open: the code that
 * is running stays running until someone refreshes. That is why a deploy can
 * look like it did nothing - the server has the new file, the screen does not.
 * `/version.json` is written by build.mjs and served every time, so a small
 * check every couple of minutes is enough to say so on screen.
 */
let BUILD_WATCH = null;
function watchBuild() {
  if (BUILD_WATCH) return;
  const mine = buildInfo().app;
  if (!mine) return;
  BUILD_WATCH = setInterval(async () => {
    if (document.hidden || S.buildNudge) return;
    try {
      const res = await fetch('version.json', { cache: 'no-store' });
      if (!res.ok) return;
      const v = await res.json();
      if (!v || !v.app || v.app === mine) return;
      S.buildNudge = true;
      buildNudge(v);
    } catch { /* offline, or an older deploy without version.json */ }
  }, 120000);
}

/** A bar that stays until the page is reloaded - a toast would fade first. */
function buildNudge(v) {
  if (document.querySelector('.build-nudge')) return;
  const el = document.createElement('div');
  el.className = 'build-nudge';
  el.innerHTML = `<span>A newer build is live${v.sha ? ` (${esc(v.sha)})` : ''}.</span>
    <button type="button" class="btn primary small">Reload</button>`;
  el.querySelector('button').addEventListener('click', () => location.reload());
  document.body.appendChild(el);
}

/**
 * How often an idle tab asks "anything new?".
 *
 * With a live socket open the poll is only a safety net, so a minute is plenty.
 * Without it the poll *is* the channel, and 20s is what made a change look like
 * it needed a refresh: the other person's screen could sit a third of a minute
 * behind. Seven seconds is the compromise - a delta with nothing to report is
 * one indexed read, and the tab only polls while it is actually being looked at.
 */
const SYNC_BASE_MS = 7000;

function pollInterval(base) {
  // Three states, three jobs for the poll:
  //   · socket open  → it is only a safety net, so a minute is plenty;
  //   · socket down  → the base cadence: the poll is the only channel left,
  //                    but socketless tabs at a tighter cadence were a
  //                    read-budget risk of their own, and a waking laptop
  //                    still catches up within one tick;
  //   · connecting   → keep the base.
  if (LIVE.state === 'open') return Math.max(base, 60000);
  return base;
}

/**
 * The wait before the next poll - asked afresh every time.
 *
 * It used to be computed once, on the success path of a pull that had something
 * to apply. A quiet workspace therefore never took the branch, kept the 7s it
 * started with, and polled 12,000 times a day per tab while a perfectly good
 * socket sat open doing nothing. The interval is now a function of the socket's
 * state at the moment the timer is set, so "socket open means a minute between
 * safety-net polls" is true whether or not anything ever changes.
 *
 * A pull that is failing keeps its own backoff; this only decides the healthy
 * case.
 */
function nextPollDelay() {
  if (SYNC.failures) return Math.min(120000, Math.max(1000, SYNC.pollMs));
  return pollInterval(SYNC_BASE_MS);
}

/* ── live channel ───────────────────────────────────────────────
   A WebSocket from `/live` tells this tab *when* something changed. It never
   carries the data: it says "the workspace is now at revision N", and the tab
   fetches whatever rows it is missing over `/api/delta` - the same call the poll
   makes. So a frame that is missed, or dropped during a laptop sleep, is
   repaired by the next poll, and there is exactly one code path that knows how
   to apply a change.

   The socket also carries presence: who is looking at which order. That is a
   social cue, never a permission - the server sends a name and a record id and
   nothing else about the person.

   Both are restartable: the tab reconnects with backoff, and while it is down
   the poll underneath keeps it current. The socket makes it *fast*; the poll
   makes it *correct*, and correctness must not depend on a socket. */
const LIVE = {
  ws: null,
  state: 'idle',        // idle | connecting | open | down
  retry: 0,
  timer: 0,
  closed: false,        // set when we stop on purpose (sign-out, hidden tab)
  beat: 0,              // heartbeat interval id
  openedAt: 0,          // when this socket attempt began shaking hands
  lastFrame: 0,
  here: [],             // presence entries from the server
};

/** How long for the Nth consecutive failure: 1s, 2s, 4s … 30s. */
function liveBackoff() {
  return Math.min(30000, 1000 * Math.pow(2, Math.min(6, LIVE.retry)));
}

function liveUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/live`;
}

function liveStop() {
  LIVE.closed = true;
  clearTimeout(LIVE.timer);
  clearTimeout(LIVE.openTimer);
  LIVE.openTimer = 0;
  clearInterval(LIVE.beat);
  LIVE.beat = 0;
  if (LIVE.ws) {
    try { LIVE.ws.close(); } catch { /* already closed */ }
    LIVE.ws = null;
  }
  LIVE.state = 'idle';
  LIVE.here = [];
  LIVE.typing = null;
  paintPresence();
}

function liveStart() {
  LIVE.closed = false;
  if (LIVE.ws || LIVE.state === 'connecting') return;
  LIVE.state = 'connecting';
  let ws;
  try {
    ws = new WebSocket(liveUrl());
  } catch (e) {
    LIVE.state = 'down';
    return;
  }
  LIVE.ws = ws;
  LIVE.openedAt = Date.now();
  clearTimeout(LIVE.openTimer);
  // If the handshake never finishes, retire the socket so a later attempt can
  // start. Without this the early return above makes "connecting" permanent.
  LIVE.openTimer = setTimeout(() => {
    if (LIVE.ws !== ws || ws.readyState === 1) return;
    try { ws.close(); } catch { /* never opened */ }
    LIVE.ws = null;
    if (LIVE.closed) return;
    LIVE.state = 'down';
    LIVE.retry += 1;
    LIVE.timer = setTimeout(liveStart, liveBackoff());
  }, LIVE_CONNECT_MS);

  ws.onopen = () => {
    clearTimeout(LIVE.openTimer);
    LIVE.state = 'open';
    LIVE.retry = 0;
    LIVE.lastFrame = Date.now();
    LIVE.said = '';
    sayPresence();
    // A heartbeat only every 30s, and only while the tab is visible: presence
    // should not cost anything for a tab nobody is looking at.
    clearInterval(LIVE.beat);
    LIVE.beat = setInterval(() => {
      if (document.hidden || !LIVE.ws || LIVE.ws.readyState !== 1) return;
      LIVE.ws.send(JSON.stringify({ t: 'ping', ...presencePayload() }));
    }, 30000);
    // Catch up on anything missed while the socket was being established.
    syncTick();
  };

  ws.onmessage = (ev) => {
    LIVE.lastFrame = Date.now();
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.t === 'access_revoked') {
      accessRevoked();
      return;
    }
    if (msg.t === 'sync') {
      // Somebody else wrote. Do not trust the revision in the frame: ask for the
      // delta this tab is actually missing, exactly as the poll would.
      if (msg.rev && String(msg.rev) === String(SYNC.token)) return;   // our own write
      syncPull();
    } else if (msg.t === 'presence') {
      LIVE.here = Array.isArray(msg.here) ? msg.here : [];
      paintPresence();
      repaintDocBar();
    } else if (msg.t === 'typing') {
      // Only the sheet this tab has open - the pencil counts first, then the
      // plain view - and only for three seconds: a hint that outlives the
      // typing is a lie the next reader has to unlearn.
      const open = S.docEdit && S.docEdit.kind ? S.docEdit : currentDoc();
      const doc = open && open.kind && open.id ? `${open.kind}:${open.id}` : '';
      if (!doc || msg.doc !== doc) return;
      const me = S.d && S.d.me ? S.d.me.sub : null;
      if (msg.sub === me) return;
      LIVE.typing = { sub: msg.sub, name: msg.name || '', doc, at: Date.now() };
      repaintDocBar();
      clearTimeout(LIVE.typingTimer);
      LIVE.typingTimer = setTimeout(() => { LIVE.typing = null; repaintDocBar(); }, 3000);
    }
  };

  const retry = () => {
    if (LIVE.ws !== ws) return;          // a newer socket took over
    LIVE.ws = null;
    clearInterval(LIVE.beat);
    clearTimeout(LIVE.openTimer);
    LIVE.openTimer = 0;
    if (LIVE.closed) { LIVE.state = 'idle'; return; }
    LIVE.state = 'down';
    LIVE.retry += 1;
    LIVE.timer = setTimeout(liveStart, liveBackoff());
  };
  ws.onclose = (event) => {
    if (LIVE.ws === ws && event && event.code === 1008 && event.reason === 'Access denied') { accessRevoked(); return; }
    retry();
  };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
}

/**
 * The channel indicator. Deliberately quiet: it only appears when something is
 * worth saying, because "WebSocket connected" is not interesting to a person
 * entering orders.
 */
/** What the heartbeat publishes: the open order and stage, or nothing. */
function presencePayload() {
  return {
    orderId: typeof S.open === 'string' ? S.open : undefined,
    stage: typeof S.openStage === 'string' ? S.openStage : undefined,
    // Which screen this tab is on. A label for the admin's "who is on the
    // dashboard" panel, never a permission: the server only ever echoes it.
    view: typeof S.view === 'string' ? S.view : undefined,
    // The sheet this tab is editing. Only a kind and an id, and only while the
    // pencil is open - the other person needs a warning, not the contents.
    doc: S.docEdit && S.docEdit.kind && S.docEdit.id ? `${S.docEdit.kind}:${S.docEdit.id}` : undefined,
    // Another tab is in front, or the window is minimised.
    away: document.hidden || undefined,
  };
}

/** Tells the room the moment something about this tab changes, and only then. */
function sayPresence() {
  if (!LIVE.ws || LIVE.ws.readyState !== 1) return;
  const text = JSON.stringify({ t: 'ping', ...presencePayload() });
  if (text === LIVE.said) return;
  LIVE.said = text;
  try { LIVE.ws.send(text); } catch { /* closing: the reconnect says it again */ }
}

/** Who else has this same sheet open in the pencil right now. */
function docAlsoEditing(kind, id) {
  const me = S.d && S.d.me ? S.d.me.sub : null;
  const key = `${docStore(kind)}:${id}`;
  const raw = `${kind}:${id}`;
  return (LIVE.here || []).filter((p) => p.sub !== me && (p.doc === raw || p.doc === key));
}

/** The other people online or, while an order is open, on that order. */
function peopleHere() {
  const me = S.d && S.d.me ? S.d.me.sub : null;
  const orderId = typeof S.open === 'string' ? S.open : null;
  return (LIVE.here || []).filter((p) => !p.away && p.sub !== me && (!orderId || p.orderId === orderId));
}

/** The dots in the top bar, and the list of names behind them. */
function paintPresence() {
  // The devices screen draws the same list in full, and it has to hear about the
  // last person leaving too, so this comes before anything returns.
  paintLiveNow();
  const host = $('#presence');
  const btn = $('#presenceBtn');
  const panel = $('#herePanel');
  if (!host || !btn || !panel) return;
  const here = peopleHere();
  host.hidden = !here.length;
  if (!here.length) { btn.innerHTML = ''; panel.innerHTML = ''; panel.hidden = true; return; }

  const users = new Map(((S.d && S.d.users) || []).map((u) => [String(u.sub), u]));
  const nameOf = (p) => (users.get(String(p.sub)) || {}).name || p.name || 'Someone';
  const title = typeof S.open === 'string' ? 'On this order' : 'Online now';
  const dots = here.slice(0, 3).map((p) => `<span class="presence-dot">${esc(initials(nameOf(p)))}</span>`).join('')
    + (here.length > 3 ? `<span class="presence-more">+${here.length - 3}</span>` : '');
  if (btn.innerHTML !== dots) btn.innerHTML = dots;   // never swapped out from under the press that opened the list
  btn.title = `${title}: ${here.map(nameOf).join(', ')}`;
  btn.setAttribute('aria-label', `${title}, ${here.length}. Show names`);
  btn.setAttribute('aria-expanded', String(!panel.hidden));
  // Names only. Which page a colleague is on is not everybody's business; an
  // admin has it on Sessions & devices.
  patchHtml(panel, `<div class="pop-head"><strong>${title}</strong><span class="hint">${here.length}</span></div>
    <ul class="pop-body here-list">${here.map((p) => `<li>${avatarOf(p.sub, nameOf(p), '', 'team-ava')}<span>${esc(nameOf(p))}</span></li>`).join('')}</ul>`);
}

/* ── live timestamps ────────────────────────────────────────────
   Every relative time on screen ("just now", "9m ago") is a `<span data-rel>`
   holding the real ISO value. This ticker rewrites only those spans, so the
   clock keeps moving without re-rendering a view - no layout work, no scroll
   jump, no lost focus. It runs every 20s, which is fine: the smallest unit
   shown is a minute, and the first minute is spelled "just now".

   The tab is skipped while hidden, so a background tab costs nothing and a
   returning one is corrected the moment it becomes visible. */
const REL_MS = 20000;

function tickTimestamps() {
  if (document.hidden) return;
  const els = document.querySelectorAll('[data-rel]');
  for (const el of els) {
    const iso = el.getAttribute('data-rel');
    if (!iso) continue;
    const next = relTime(iso);
    if (el.textContent !== next) el.textContent = next;
  }
}

setInterval(tickTimestamps, REL_MS);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tickTimestamps();
  syncPaint();
  // Coming back to a tab is the one moment the screen can be an hour old: the
  // poll stands down while a tab is hidden (it is the whole reason a background
  // tab costs nothing), and a socket that slept through a laptop lid closing may
  // have missed its frames. Pull now, rather than sit on stale rows until the
  // next tick happens to come round.
  syncTick();
});
function togglePanel(sel) {
  const el = $(sel);
  if (!el) return;
  const open = el.hidden;
  closePanels();
  el.hidden = !open;
}

/* ── icons ─────────────────────────────────────────────────── */
const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>',
  truck: '<rect x="1.5" y="6.5" width="12" height="9" rx="1.5"/><path d="M13.5 10h4l3 3v2.5h-7z"/><circle cx="6" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  flame: '<path d="M12 3c3 4 5 6 5 9a5 5 0 0 1-10 0c0-1.4.6-2.6 1.6-3.8"/><path d="M12 21a2.5 2.5 0 0 0 2.5-2.5c0-1.5-2.5-4-2.5-4s-2.5 2.5-2.5 4A2.5 2.5 0 0 0 12 21z"/>',
  rupee: '<path d="M7 4h9"/><path d="M7 9h9"/><path d="M13.5 4c3 0 4.5 1.9 4.5 4.2 0 3.1-2.4 4.8-6 4.8H7l6.5 7"/>',
  chart: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M17 5.2a3.2 3.2 0 0 1 0 6.1"/><path d="M18 14.6c2 .7 3 2.4 3 4.4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  shield: '<path d="M12 3l7 3v6c0 4.4-3 8-7 9-4-1-7-4.6-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  monitor: '<rect x="2.5" y="4" width="19" height="12.5" rx="2"/><path d="M8 20.5h8"/><path d="M12 16.5v4"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.4"/><path d="M11 18.5h2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  filter: '<path d="M3 5h18"/><path d="M6.5 12h11"/><path d="M10 19h4"/>',
  download: '<path d="M12 3v12"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M4 20h16"/>',
  upload: '<path d="M12 16V4"/><path d="M7.5 9.5L12 5l4.5 4.5"/><path d="M4 20h16"/>',
  docUp: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 17v-4.5"/><path d="M9.8 14.7L12 12.5l2.2 2.2"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/><path d="M10 21v-3h4v3"/>',
  funnel: '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3.5 6h.01"/><path d="M3.5 12h.01"/><path d="M3.5 18h.01"/>',
  // The three the dashboard tiles ask for. They were named but never drawn, so
  // three of the four tiles rendered an empty box beside their label.
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
  trend: '<path d="M3 17l5.5-5.5 3.5 3.5L21 6"/><path d="M15.5 6H21v5.5"/>',
  tag: '<path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9z"/><circle cx="8" cy="8" r="1.4"/>',
  paperclip: '<path d="M20.5 11.6l-8.4 8.4a5.3 5.3 0 0 1-7.5-7.5l8.7-8.7a3.5 3.5 0 0 1 5 5l-8.6 8.6a1.8 1.8 0 0 1-2.5-2.5l7.8-7.8"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  note: '<path d="M20 4H8L4 8v12h16z"/><path d="M8 4v4H4"/><path d="M9 13h7M9 17h5"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  // A paper plane. Used by the mail card; without it the badge rendered as an
  // empty square, because a missing key fell through to an empty <svg>.
  send: '<path d="M21.5 3.5L2.8 10.4c-.8.3-.8 1.4 0 1.7l6.1 2.1 2.1 6.1c.3.8 1.4.8 1.7 0z"/><path d="M8.9 12.2L21.5 3.5"/>',
  // A tick inside a circle: the "Mark done" button on a stage row.
  check: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.6 2.5 4.8-5.1"/>',
  // The four shapes a step's action menu needs: mark it, put it back, take it
  // back, or answer a drawing with points.
  done: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.6 2.5 4.8-5.1"/>',
  reopen: '<path d="M4 10a8 8 0 1 1 2.3 6"/><path d="M4 4.5V10h5.5"/>',
  withdraw: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12h7"/>',
  play: '<path d="M9 6.5l8 5.5-8 5.5z"/>',
  pause: '<rect x="7.2" y="5" width="3.2" height="14" rx="1.2"/><rect x="13.6" y="5" width="3.2" height="14" rx="1.2"/>',
  pen: '<path d="M4 20h4.2L19 9.2a2.1 2.1 0 0 0-3-3L5.2 17z"/><path d="M14.6 7.6l2.9 2.9"/>',
  warn: '<path d="M12 4.5l8.5 15H3.5z"/><path d="M12 10v4"/><path d="M12 17h.01"/>',
  bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  calendar: '<rect x="3" y="4.8" width="18" height="15.7" rx="2.4"/><path d="M3 9.6h18"/><path d="M8 2.8v3.4"/><path d="M16 2.8v3.4"/>',
  user: '<circle cx="12" cy="8.2" r="3.5"/><path d="M4.8 20a7.4 7.4 0 0 1 14.4 0"/>',
  // The chevron on every picker, so a closed control reads as a list.
  chevron: '<path d="M6 9.5l6 6 6-6"/>',
  // The calendar's month arrows. There was no left/right pair, and a lone
  // chevron pointing down is not a "previous".
  back: '<path d="M14.5 6l-6 6 6 6"/>',
  next: '<path d="M9.5 6l6 6-6 6"/>',
  // Show / hide what is being typed in a password field.
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.7"/>',
  // The two social links a profile card can carry. Instagram is a camera,
  // LinkedIn is a briefcase: neither is a brand logo, and drawing the shape
  // rather than the trademark keeps the card legible at 15px.
  camera: '<rect x="3" y="6.5" width="18" height="13.4" rx="3"/><circle cx="12" cy="13.2" r="3.6"/><path d="M8.6 6.5l1.2-2h4.4l1.2 2"/>',
  link: '<path d="M10.6 13.4a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 1 0-5.7-5.7L12 6.3"/><path d="M13.4 10.6a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 1 0 5.7 5.7l1.4-1.4"/>',
  briefcase: '<rect x="3" y="7.4" width="18" height="12.2" rx="2.4"/><path d="M9 7.4V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.4"/><path d="M3 12.6h18"/>',
  // Brand-shaped marks for the contact row on a profile card. Drawn rather
  // than loaded from a third party so the card works offline and inside CSP.
  whatsapp: '<path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 21l1.9-4.8A8.5 8.5 0 1 1 20.5 11.6z"/><path d="M8.7 8.9c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.5l-.4.5c-.1.2-.2.4-.1.6.5.8 1.1 1.5 1.9 2 .2.1.4.1.6-.1l.5-.6c.1-.2.3-.2.5-.1l1.5.7c.2.1.3.2.3.4v.5c0 .3-.2.7-.6.9-.5.2-1.1.3-1.9 0-1.4-.6-2.6-1.8-3.2-3.2-.3-.7-.2-1.3 0-1.8z"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" stroke="none"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7"/><path d="M8 7.2v.1"/><path d="M12 17v-4a2.2 2.2 0 0 1 4.4 0v4"/><path d="M12 10v7"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M3 6.5l9 6.5 9-6.5"/>',
  teams: '<rect x="2.5" y="6" width="13" height="12" rx="2.5" fill="currentColor" stroke="none"/><path d="M7.5 9.2h3M9 9.2v5.3" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><rect x="14" y="9" width="7.5" height="7.5" rx="1.9" fill="#6264a7" stroke="none"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.5 5.8A9.9 9.9 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.4 4.2"/><path d="M6.3 8.1A17 17 0 0 0 2 12s3.6 6.5 10 6.5c1.2 0 2.3-.2 3.3-.6"/><path d="M10.1 10.3a2.7 2.7 0 0 0 3.7 3.7"/>',
  // The key on the two password dialogs, and the arrow every primary button in
  // them carries - the mark that says "this moves you on".
  key: '<circle cx="7.8" cy="12" r="4.3"/><path d="M12.1 12H21"/><path d="M17.6 12v3.1"/><path d="M20.4 12v2.2"/>',
  arrowRight: '<path d="M4 12h14.5"/><path d="M12.8 6.3L19 12l-6.2 5.7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.2v5"/><path d="M12 7.9h.01"/>',
  lock: '<rect x="4.5" y="10.4" width="15" height="10.1" rx="2.4"/><path d="M8.3 10.4V7.6a3.7 3.7 0 0 1 7.4 0v2.8"/>',
  portfolio: '<path d="M3 6.5a2 2 0 0 1 2-2h3.8l2 2.4h8.2a2 2 0 0 1 2 2v8.6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="8.4" cy="11.4" r="1.9"/><path d="M6 16.2c.5-1.3 1.4-2 2.4-2s1.9.7 2.4 2"/><path d="M15 10.9h3.7M13.8 13.7h4.8M13.8 16.5h4.8"/>',
};
ICONS.pencil = '<path d="M16.9 3.1a2.2 2.2 0 0 1 3.1 3.1L8 18.2 4 19.5l1.3-4z"/><path d="M14.6 5.4l3.1 3.1"/>';
ICONS.copy = '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';
const MISSING_ICON = '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M10 10a2 2 0 1 1 3 1.7c-.6.4-1 .8-1 1.5"/><path d="M12 16.4h.01"/>';
const icon = (name) => {
  if (!ICONS[name]) console.warn('icon not defined:', name);
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || MISSING_ICON}</svg>`;
};
// The four brand marks a profile card carries, in their own colours instead
// of the shared stroke: WhatsApp's green bubble, Instagram's gradient camera,
// LinkedIn's blue badge, the navy envelope. Drawn inline - the card still
// works offline and inside CSP - and vector, so they stay sharp at any size
// the card is drawn at.
const BRANDS = {
  whatsapp: '<path fill="#25D366" d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 21l1.9-4.8A8.5 8.5 0 1 1 20.5 11.6z"/><path fill="#fff" d="M8.7 8.9c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.5l-.4.5c-.1.2-.2.4-.1.6.5.8 1.1 1.5 1.9 2 .2.1.4.1.6-.1l.5-.6c.1-.2.3-.2.5-.1l1.5.7c.2.1.3.2.3.4v.5c0 .3-.2.7-.6.9-.5.2-1.1.3-1.9 0-1.4-.6-2.6-1.8-3.2-3.2-.3-.7-.2-1.3 0-1.8z"/>',
  instagram: '<defs><linearGradient id="profIgG" x1="12" y1="22" x2="12" y2="2" gradientUnits="userSpaceOnUse"><stop stop-color="#F58529"/><stop offset=".45" stop-color="#DD2A7B"/><stop offset="1" stop-color="#8134AF"/></linearGradient></defs><rect x="2.7" y="2.7" width="18.6" height="18.6" rx="5.4" fill="none" stroke="url(#profIgG)" stroke-width="2.1"/><circle cx="12" cy="12" r="4.4" fill="none" stroke="url(#profIgG)" stroke-width="2.1"/><circle cx="17.5" cy="6.6" r="1.35" fill="url(#profIgG)"/>',
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="3.6" fill="#0A66C2"/><g fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"><path d="M8.1 10.5v6.4"/><path d="M8.1 7.4v.1"/><path d="M12.2 16.9v-3.9a2.3 2.3 0 0 1 4.6 0v3.9"/><path d="M12.2 10.5v6.4"/></g>',
  mail: '<rect x="2" y="4.6" width="20" height="14.8" rx="2.6" fill="#1B2A4A"/><path d="M3.5 6.7 12 12.6l8.5-5.9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
};
const brandIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${BRANDS[name] || ''}</svg>`;
// The Gmail mark itself, as a picture: a hand-drawn M never quite matched
// the real logo beside it, and at icon size the picture is exact.
const gmailIcon = () => '<img class="brand-gmail" src="gmail-logo.png" alt="" aria-hidden="true" />';
// WhatsApp and Teams wear their attached app marks the same way: the real
// logo as a trimmed picture, exact at icon size.
const whatsappIcon = () => '<img class="brand-app" src="whatsapp-logo.png" alt="" aria-hidden="true" />';
const teamsIcon = () => '<img class="brand-app" src="teams-logo.png" alt="" aria-hidden="true" />';

