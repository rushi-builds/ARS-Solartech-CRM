'use strict';

// First statement in the file, before anything can throw: "the script arrived
// and is running". The boot card's watchdog reads this, so a stray error event
// from a *different* script can never be reported as "app.js did not load".
window.__arsAppLoaded = true;

/* ══════════════════════════════════════════════════════════════════
   ARS Solartech · Sales · Orders · Management - front end
   All authorisation is enforced by the Worker; this file only renders
   the capabilities the server hands it.
   ══════════════════════════════════════════════════════════════════ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const ESCMAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => (v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESCMAP[c]));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function fmt(d) {
  if (!d) return '-';
  const p = String(d).slice(0, 10).split('-');
  if (p.length !== 3) return esc(d);
  return `${p[2]} ${MON[+p[1] - 1]} ${p[0].slice(2)}`;
}
function daysBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
/**
 * N working days after a date, on the calendar Settings already describes.
 *
 * The plant's week is not Monday-to-Friday: Sunday is often a working day and a
 * festival is not, so the count uses the same off-days and holidays the plan
 * uses. Nothing is stored - a due date that is computed from a rule cannot go
 * stale when the rule changes.
 */
function addWorkingDays(from, n) {
  const off = ((S.d && S.d.settings && S.d.settings.off) || []).map(Number);
  const holidays = ((S.d && S.d.settings && S.d.settings.holidays) || []).map((h) => String(h).slice(0, 10));
  let t = Date.parse(String(from).slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(t)) return '';
  let left = Math.max(1, Math.round(n));
  for (let guard = 0; guard < 60 && left > 0; guard += 1) {
    t += 86400000;
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    if (off.includes(d.getUTCDay()) || holidays.includes(iso)) continue;
    left -= 1;
  }
  return new Date(t).toISOString().slice(0, 10);
}
/**
 * The password every account carries: first name, capital letter, @123.
 *
 * A copy of the Worker's rule for the one place the browser needs to say it out
 * loud - the confirm before a welcome is sent. The Worker derives and sets the
 * real one; nothing here is ever sent as a password.
 */
function standardPassword(name, email) {
  const source = String(name || '').trim() || String(email || '').split('@')[0] || '';
  const first = source.split(/[\s._-]+/).filter(Boolean)[0] || '';
  const letters = first.replace(/[^A-Za-z0-9]/g, '');
  const word = letters ? letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase() : 'User';
  return `${word}@123`;
}

function n1(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return '-';
  return String(Math.round(x * 10) / 10);
}
function initials(name, email) {
  const src = (name || email || '?').trim();
  const parts = src.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}
/**
 * A face: the picture if there is one, initials if not.
 *
 * The two are the same element (`avatar`, `avatar lg`, `team-ava`, …) so every
 * layout that was written for one still works with the other - the difference is
 * an <img> instead of a letter. The `?v=` is `photo_at`: the browser is told to
 * keep a photograph for a week, and this is the only thing that makes it come
 * back after a new one is uploaded.
 */
function avatarFor(u, cls = 'avatar') {
  const sub = u && u.sub;
  const abbr = esc(initials(u && u.name, u && u.email));
  if (sub && u.photo_at) {
    // `data-init` is what the error handler falls back to: a picture deleted in
    // another tab is a 404 here, and a broken-image glyph in an avatar row
    // looks like the app is broken rather than like a missing photo.
    return `<img class="${cls} ava-img" data-init="${abbr}" src="/avatar/${encodeURIComponent(sub)}?v=${encodeURIComponent(String(u.photo_at))}" alt="" loading="lazy" decoding="async" />`;
  }
  return `<span class="${cls}">${abbr}</span>`;
}

/** The same, when only a sub and a name are at hand (a request, a note, a row). */
function avatarOf(sub, name, email, cls = 'avatar') {
  const u = sub ? ((S.d && S.d.users) || []).find((x) => String(x.sub) === String(sub)) : null;
  if (u && u.photo_at) return avatarFor(u, cls);
  return `<span class="${cls}">${esc(initials(name, email))}</span>`;
}

/** Fills one of the fixed avatar spots in the top bar (they keep their id). */
function paintAvatar(el, u) {
  if (!el) return;
  const has = !!(u && u.sub && u.photo_at);
  el.classList.toggle('ava-img', has);
  el.innerHTML = has
    ? `<img data-init="${esc(initials(u.name, u.email))}" src="/avatar/${encodeURIComponent(u.sub)}?v=${encodeURIComponent(String(u.photo_at))}" alt="" />`
    : esc(initials(u && u.name, u && u.email));
}

function clampPct(n) { return Math.max(0, Math.min(100, Math.round(n))); }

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
  ['#notifPanel', '#accountMenu'].forEach((sel) => { const el = $(sel); if (el) el.hidden = true; });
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
  const data = await api('/api/delta?' + q.toString(), 'GET', undefined,
    { timeout: TIMEOUT_SYNC_MS, signal });
  if (data.note === 'full') {
    if (!data.snapshot || !data.snapshot.me) return null;
    S.d = data.snapshot;
    saveCache();
    SYNC.token = String(data.revision);
    SYNC.seq = Number(data.seq);
    SYNC.lastSync = Date.now();
    SYNC.lastError = null;
    return null;
  }
  const empty = !data.expanded || Object.keys(data.expanded).length === 0;
  if (empty && !(data.deleted || []).length) {
    // Nothing moved; still record where the server is so the next check is cheap.
    SYNC.token = String(data.revision);
    SYNC.seq = Number(data.seq);
    SYNC.lastSync = Date.now();
    SYNC.lastError = null;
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
    if (e.status === 401) { clearCache(); stopSync(); showGate(); return; }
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
    if (held) { delete S.d.__pending; }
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
    if (e.status === 401) { clearCache(); stopSync(); showGate(); return; }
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
  //   · socket down  → the poll *is* the channel until the socket comes back,
  //                    and its reconnect backoff can be 30s, so it tightens up
  //                    to half the base: a laptop that just woke, or a proxy
  //                    that just stopped upgrading, catches up in ~3s;
  //   · connecting   → keep the base.
  if (LIVE.state === 'open') return Math.max(base, 60000);
  if (LIVE.state === 'down') return Math.max(1000, Math.round(base / 2));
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
  ws.onclose = retry;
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
  };
}

/** Who else has this same sheet open in the pencil right now. */
function docAlsoEditing(kind, id) {
  const me = S.d && S.d.me ? S.d.me.sub : null;
  const key = `${docStore(kind)}:${id}`;
  const raw = `${kind}:${id}`;
  return (LIVE.here || []).filter((p) => p.sub !== me && (p.doc === raw || p.doc === key));
}

/** Renders "who is here" beside the record being viewed. */
function paintPresence() {
  const host = $('#presence');
  if (!host) return;
  const me = S.d && S.d.me ? S.d.me.sub : null;
  const others = (LIVE.here || []).filter((p) => p.sub !== me);
  const orderId = typeof S.open === 'string' ? S.open : null;
  const here = others.filter((p) => !orderId || p.orderId === orderId);

  if (!here.length) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  // Initials in a small dot, the way Figma and Linear do it: readable at a
  // glance, no layout shift, and nothing that looks like a control.
  host.innerHTML = here.slice(0, 3).map((p) => {
    const initials = String(p.name || '?').trim().split(/\s+/).slice(0, 2)
      .map((w) => w[0] || '').join('').toUpperCase() || '?';
    return `<span class="presence-dot" title="${esc(p.name || 'Someone')} is here${p.stage ? ' · ' + esc(p.stage) : ''}">${esc(initials)}</span>`;
  }).join('') + (here.length > 3 ? `<span class="presence-more">+${here.length - 3}</span>` : '');
  // The devices screen draws the same list in full. It is only on screen for an
  // admin, and only for as long as they are looking at it - a repaint here is
  // one innerHTML write, not a view render.
  paintLiveNow();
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
  calendar: '<rect x="3" y="4.8" width="18" height="15.7" rx="2.4"/><path d="M3 9.6h18"/><path d="M8 2.8v3.4"/><path d="M16 2.8v3.4"/>',
  user: '<circle cx="12" cy="8.2" r="3.5"/><path d="M4.8 20a7.4 7.4 0 0 1 14.4 0"/>',
  // The chevron on every picker, so a closed control reads as a list.
  chevron: '<path d="M6 9.5l6 6 6-6"/>',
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
};
ICONS.pencil = '<path d="M16.9 3.1a2.2 2.2 0 0 1 3.1 3.1L8 18.2 4 19.5l1.3-4z"/><path d="M14.6 5.4l3.1 3.1"/>';
const MISSING_ICON = '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M10 10a2 2 0 1 1 3 1.7c-.6.4-1 .8-1 1.5"/><path d="M12 16.4h.01"/>';
const icon = (name) => {
  if (!ICONS[name]) console.warn('icon not defined:', name);
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || MISSING_ICON}</svg>`;
};

/* ── state ─────────────────────────────────────────────────── */
// One in-flight like per profile, in the order they were clicked.
const LIKE_QUEUE = new Map();

const S = {
  d: null, view: 'dashboard', q: '', status: 'all', rag: 'all', stage: 'all', lateStep: false, open: null,
  // An order a link asked for, opened once the snapshot that holds it arrives.
  openIntent: null,
  /**
   * Which settings drawers are open.
   *
   * Settings is a page of `<details>` cards, and every save repaints the page -
   * so a drawer you had just used shut itself the moment it worked. A card that
   * collapses after "Add line" is indistinguishable from a button that does
   * nothing: the line is saved, the count changes, and the thing you were
   * looking at is gone. Kept per drawer, for this session.
   */
  doors: {},
  // The days a line being added should ride on, before it is saved.
  noticeDays: [1, 2, 3, 4, 5, 6],
  // Half-written notice. Picking a day repaints the card, and a repaint used to
  // take the sentence you were typing with it.
  noticeDraft: '',
  // What is typed in the reports page's project box, so the list filters as you
  // type without repainting the page under the cursor.
  repPick: '',
  // Which half of the reports page is open: the orders ("orders") or the
  // registers that cover the whole book ("book").
  repTab: 'orders',
  // The stage the order list is narrowed to, by the select beside the search.
  repStatus: '',
  // Which document the order page is showing on the right, and - for the ones
  // that belong to a lorry - which lorry. Choosing a document draws it; it does
  // not download it.
  repDoc: { doc: 'full', lorry: '' },
  // #/statement/<customerId> when a statement of account is open.
  statement: null,
  // The audit trail is fetched on demand because it is searchable/paged, and
  // the devices screen likewise: neither belongs in the 20s snapshot.
  // `actor` / `from` / `to` are the two questions a mistake asks: whose change was
  // it, and was it on the day I think it was.
  activity: {
    rows: null, entities: [], actors: [], entity: 'all', actor: '', from: '', to: '', q: '',
    loading: false,
    // `dirty` is the whole point: the audit trail is the one screen whose only
    // value is being current, so a new event - or simply opening the page again -
    // makes what is on screen worth re-reading.
    dirty: false,
    at: 0,
  },
  sessions: { rows: null, scope: 'own', loading: false, live: null, liveAt: 0 },
  customers: { rows: null, missing: [], q: '', loading: false, fresh: false, failed: false },
  notes: { orderId: null, rows: null, loading: false, verdict: null },
  // Bulk selection on the orders table.
  picked: new Set(),
  // Bulk selection on the Design desk, and the "late only" switch above the
  // list. Both live in the session, not the DOM, so the twenty-second poll
  // cannot throw away a selection the TL is halfway through making.
  dsgPicked: new Set(),
  designLate: false,
  // "Who does what next" answers two questions with one list: what the plant has
  // to do, and what *I* have to do. The scope is the switch between them.
  todayScope: 'all',
  analytics: { data: null, loading: false, lastFetch: 0, failedAt: 0, error: '' },
  files: { orderId: null, rows: null, loading: false, maxBytes: 10 * 1024 * 1024, archive: 'd1' },
  // The quick look: one drawing on screen, the decision under it.
  look: { orderId: null, fileId: null, rows: null, error: '' },
  // The QC sheet for the order in the drawer: its lines, its photos, and whether
  // this person may tick them (the server's answer, not a guess).
  qc: { orderId: null, items: [], note: '', photos: [], canCheck: false, loading: false, writing: false, dirty: false, seq: 0 },
  /**
   * The bill of material, per order, for the panel that shows it.
   *
   * Deliberately cached by order id: opening the same order twice must not make
   * the drawer ask the server again, and closing one order must not leave its
   * sheet under the next order's name.
   */
  bom: { orderId: null, lines: [], totals: null, loading: false, error: '' },
  /** The sheet being pasted, before it is saved. */
  bomPaste: '',
  /** What a lorry is carrying, being edited. */
  ship: { dispatchId: null, lines: [], loading: false, saving: false },
  /** The signature being typed, per dispatch. */
  pod: { dispatchId: null, by: '', date: '', no: '' },
  // Access control is edited one role, then one person, at a time; `draft`
  // holds unsaved ticks so a repaint cannot quietly undo them.
  accessUI: { role: '', sub: '', draft: null },
  // Which Settings tab is open. Kept in the session so a repaint (a save, a live
  // update) does not throw the person back to the first tab.
  settingsTab: 'planning',
  // The profile dialog's pending picture: undefined = leave it alone,
  // null = remove it, a data URL = the new one. The upload waits for Save.
  photoDraft: undefined,
  // A theme the person just picked, until the server has written it. Without
  // this a repaint between the click and the answer would put the old palette
  // back for a frame - a flash of the wrong colour on an otherwise instant
  // screen.
  themePending: null,
};

const FULL_ROLES = ['owner', 'admin', 'manager'];

const VIEWS = {
  dashboard: { title: 'Dashboard', sub: 'Sales · Orders · Management', icon: 'grid' },
  orders: { title: 'Orders', sub: 'Every order with its stage, forecast and buffer', icon: 'box' },
  dispatch: { title: 'Dispatch log', sub: 'Batches, vehicles, invoices and e-way bills', icon: 'truck' },
  capacity: { title: 'Capacity plan', sub: 'Working-day load against plant capacity', icon: 'chart' },
  users: { title: 'Users & roles', sub: 'Who can see what, and who can change it', icon: 'users' },
  settings: { title: 'Settings', sub: 'Planning numbers, the team, and how the mail goes out', icon: 'gear' },
  activity: { title: 'Activity', sub: 'Every change, who made it and when', icon: 'clock' },
  sessions: { title: 'Sessions & devices', sub: 'Where this workspace is signed in, and how to sign it out', icon: 'shield' },
  customers: { title: 'Customers', sub: 'The customer master behind every order', icon: 'building' },
  analytics: { title: 'Analytics', sub: 'Throughput, department cycle times and delivery performance', icon: 'chart' },
  kit: { title: 'Dispatch kit', sub: 'The paperwork for one lorry load', icon: 'truck' },
  design: { title: 'Design desk', sub: 'Drawings on the desk, in the pool and waiting on the TL', icon: 'pen' },
  // One desk per floor, drawn by one function: the same three questions a
  // department asks every morning, answered where that department works.
  purchase: { title: 'Purchase desk', sub: 'Material to raise, material on its way, and material that is late', icon: 'box' },
  production: { title: 'Production floor', sub: 'Batches to start, batches on the floor, and what is running late', icon: 'gear' },
  qc: { title: 'QC desk', sub: 'Inspection coming in, inspection on the sheet, and what failed', icon: 'shield' },
  dispatchdesk: { title: 'Dispatch desk', sub: 'Ready to load, partly gone, and what is still standing in the yard', icon: 'truck' },
  reports: { title: 'Reports', sub: 'The documents that leave the building - print, or save as PDF', icon: 'file' },
  // The report itself is a document rather than a page: it carries which one,
  // and for an order file which order. Like the kit it is not in the nav.
  report: { title: 'Report', sub: 'An A4 document', icon: 'file' },
};

/* ── API ───────────────────────────────────────────────────── */
/**
 * A mutation, followed by the delta that describes it.
 *
 * The receipt the server returns is tiny (a revision), so the rows are fetched
 * in the same turn: one extra round trip that costs ~1 KB, instead of a 78 KB
 * snapshot stapled to every write. If the follow-up fails the caller still has
 * its receipt, and the sync loop picks the change up on the next tick.
 */
/**
 * Repaint on the next frame instead of now.
 *
 * Used by the late half of a write refresh: the dialog and its toast must not
 * wait for a delta, but when that delta does land the screen still has to show
 * it. Coalesced, because several writes in a row should cost one repaint.
 */
let renderQueued = 0;
function renderSoon() {
  if (renderQueued) return;
  renderQueued = setTimeout(() => {
    renderQueued = 0;
    try { render(); } catch (e) { /* one bad frame must not stop the loop */ }
  }, 24);
}

/**
 * Read the rows our own write moved, without holding the screen on it.
 *
 * This used to be awaited outright, and the delta call has a 15s ceiling - so
 * one slow read made a save look like it had hung, and the person refreshed the
 * page to find out whether it had worked. Now the write itself is the thing we
 * wait for: if the delta lands inside the budget the screen is already correct
 * when the caller repaints (no flicker, the select keeps the value just saved);
 * if it lands later, it repaints itself. A slow read costs freshness, never a
 * stuck dialog.
 */
async function refreshAfterWrite(budgetMs = 450) {
  const work = (async () => {
    try {
      const delta = await syncFetchDelta();
      if (!delta) return;
      // This is our own write, so the rows belong on the screen even if the
      // dialog that made them is still open: the data is applied straight away
      // and only the repaint waits for the dialog to close (the handler
      // repaints the moment it does). The old rule - "never repaint under
      // someone's hands" - is about background pulls arriving while a person is
      // typing, not about the answer to what they just pressed.
      applyDelta(delta);
      SYNC.applySeq = (SYNC.applySeq || 0) + 1;
      saveCache();
      const modalOpen = !!($('#modal') && $('#modal').classList.contains('open'));
      if (!modalOpen) renderSoon();
    } catch (e) {
      // Never turn a successful write into an error because the refresh failed.
      SYNC.lastError = e.message || 'Could not refresh';
      SYNC.pending = true;
    }
  })();
  await Promise.race([work, new Promise((r) => setTimeout(r, budgetMs))]);
}

async function apiWithDelta(path, method, body, opts = {}) {
  const receipt = await api(path, method, body, opts);
  // No workspace to patch yet (sign-in): the caller renders the snapshot.
  if (!S.d || !receipt || receipt.snapshot || receipt.note === 'full') return receipt;
  // Settings answers already carry the saved settings, so the tick that was just
  // pressed is applied now instead of after the follow-up delta. The delta is
  // still fetched below for everything else it moves.
  if (receipt.settings && typeof receipt.settings === 'object') {
    S.d.settings = receipt.settings;
    renderSoon();
    saveCache();
  }
  if (method === 'GET' || method === 'DELETE' && !receipt.revision) return receipt;
  await refreshAfterWrite();
  return receipt;
}

/**
 * One signal from several, without depending on `AbortSignal.any` - which is
 * missing on the older Safari builds this app still gets opened in.
 */
function anySignal(signals) {
  const list = signals.filter(Boolean);
  if (list.length === 1) return list[0];
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  for (const s of list) {
    if (s.aborted) { ctl.abort(); break; }
    s.addEventListener('abort', stop, { once: true });
  }
  return ctl.signal;
}

/**
 * Request timeouts. `fetch` has none of its own: a request whose connection
 * dies without a FIN - a sleeping laptop, a Wi-Fi change, a proxy that stops
 * answering - never resolves and never rejects. Every caller then waits
 * forever, and the sync loop treats itself as permanently in flight.
 *
 * The sync read is short because it is repeatable and runs every 20s. A save is
 * longer because aborting a write the user actually made is worse than waiting
 * for it, and re-running it by hand invites a duplicate order.
 */
const TIMEOUT_SYNC_MS = 15000;
const TIMEOUT_WRITE_MS = 30000;
const TIMEOUT_READ_MS = 30000;

async function api(path, method = 'GET', body, opts = {}) {
  const write = method !== 'GET';
  const ms = opts.timeout ?? (write ? TIMEOUT_WRITE_MS : TIMEOUT_READ_MS);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal ? anySignal([opts.signal, ctl.signal]) : ctl.signal,
    });
  } catch (e) {
    // An abort is not a network error the user can act on, so it gets a name
    // that says what happened and whether retrying is safe.
    if (e && (e.name === 'AbortError' || ctl.signal.aborted)) {
      const err = new Error(write
        ? 'Save timed out - check the connection, then try again'
        : 'Refresh timed out');
      err.status = 0;
      err.code = 'timeout';
      err.timeout = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    let msg = data.message || data.error || `Request failed (${res.status})`;
    // A runtime internal is not something the person can act on, and the exact
    // wording ("a promise was created by a request that has since ended") reads
    // like a bug in their browser. Keep it on the error object for the console,
    // show a retryable sentence in the toast.
    if (/promise was created by a request|has since ended/i.test(String(msg))) {
      msg = 'The server restarted mid-request - please try that again.';
    }
    const err = new Error(msg);
    err.status = res.status;
    err.code = data.error;
    err.data = data;
    throw err;
  }
  return data;
}

/**
 * The pop-up after an action: "Saved", or why it failed.
 *
 * A bare sentence in a corner is easy to miss - and a save that looked like it
 * did nothing is exactly what sent people to the refresh button. So it carries a
 * mark, a word for what happened, and its own dismiss button; a failure stays put
 * for longer than a success, because that is the one worth reading.
 */
function toast(msg, kind = '', label = '') {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  const mark = kind === 'ok' ? '✓' : kind === 'err' ? '✕' : kind === 'warn' ? '…' : 'i';
  const word = label || (kind === 'ok' ? 'Saved' : kind === 'err' ? 'Failed' : '');
  el.innerHTML = `<span class="toast-mark">${mark}</span>
    <span class="toast-body">${word ? `<b>${word}</b>` : ''}<span>${esc(msg)}</span></span>
    <button type="button" class="toast-x" aria-label="Dismiss">×</button>`;
  host.appendChild(el);
  const kill = () => { try { el.remove(); } catch { /* already gone */ } };
  const x = el.querySelector('.toast-x');
  if (x) x.addEventListener('click', kill);
  const ms = kind === 'err' ? 6500 : 3600;
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, ms);
  setTimeout(kill, ms + 400);
}

/**
 * Which build is this tab actually running?
 *
 * The HTML points at `app.js?v=<hash of the file>`, and the server also serves
 * `/version.json` with the commit that hash came from. Reading the first one
 * here means the answer is on screen: "I deployed and nothing changed" is
 * usually either an old tab or an old build, and the two look identical.
 */
function buildInfo() {
  const tag = document.querySelector('script[src^="app.js"]');
  const m = /app\.js\?v=([a-f0-9]{6,})/.exec(tag ? tag.getAttribute('src') : '');
  // Prefer the commit sha stamped onto <body> at build time: it changes with
  // every commit/deploy, even when app.js itself did not change. Fall back to
  // the app.js fingerprint for older builds that lack the attribute.
  const sha = document.body ? (document.body.dataset.build || '') : '';
  return { app: m ? m[1] : '', sha, base: location.origin };
}

/** Fill the sign-in footer with the same fingerprint. */
function paintBuild() {
  const host = document.querySelector('[data-build-stamp]');
  if (!host) return;
  const b = buildInfo();
  const v = b.sha || b.app;
  host.textContent = v ? `build ${v}` : '';
}

function buildBadge() {
  const b = buildInfo();
  const v = b.sha || b.app;
  if (!v) return '';
  return `<span class="badge grey build-badge" title="The commit this tab came from (changes every deploy). Settings → Signed in as shows it too, and /version.json names the commit.">build ${esc(v)}</span>`;
}

function cap(action) {
  return !!(S.d && S.d.capabilities && S.d.capabilities[action]);
}

/**
 * May this account edit the access matrix - the card in Settings and the screen
 * that decides what everybody else may do?
 *
 * The Admin login, and nobody else, except the people an admin has since ticked
 * "Users" for: one person at a time, or a whole department. Owners do not get
 * it by role - that is the point of keeping the keys with the Admin account.
 * The Worker answers this itself (`canEditAccess`) and sends the answer with
 * `me.accessControl`; the mirror below is for a page that has no fresh
 * snapshot yet, and it reads only the two places an admin actually chooses.
 */
function canEditAccess(u) {
  const me = u || (S.d && S.d.me) || {};
  if (typeof me.accessControl === 'boolean') return me.accessControl;
  if (String(me.role || '') === 'admin') return true;
  const st = (S.d && S.d.settings) || {};
  const mine = (st.accessPeople || {})[me.sub];
  if (Array.isArray(mine)) return mine.includes('users');
  for (const dept of deptListOf(me)) {
    for (const [k, list] of Object.entries(st.accessDept || {})) {
      if (foldDeptUi(k) === dept && Array.isArray(list)) return list.includes('users');
    }
  }
  return false;
}

/**
 * Does this account work here at all?
 *
 * Notes and tags are writes into a live order, and a Viewer's role is the
 * promise that they make none. The Worker decides the real answer
 * (`guardWrite`); this is the same rule for the browser, so a read-only
 * account is never shown a box it would only be refused for filling in. Any
 * built-in power counts: the QC inspector has `qc`, not `order`, and the
 * verdict is their job.
 */
const WORK_ACTIONS = ['order', 'ovr', 'settings', 'users', 'delete', 'approve', 'hold',
  'sal', 'des', 'apr', 'das', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp', 'send'];
function canWriteBook() {
  return WORK_ACTIONS.some((a) => cap(a));
}

/**
 * The activity log answers "who did what" for the whole company, so it is the
 * owner's and the admins' screen - not a menu item for everyone. The Worker
 * applies the same rule to the endpoint and to the snapshot; this only decides
 * what is drawn, so a hand-typed `#/activity` meets a redirect instead of an
 * empty table.
 */
function canSeeActivity() {
  // The activity trail is a screen like any other now: ticked in Access control,
  // and the Worker answers the same question before it sends a single row.
  return canPage('activity');
}

/**
 * Put a user row we were just handed into the local copy.
 *
 * A role, department or enabled/disabled change used to reach this screen only
 * through the next read, which is why the table looked like it had not saved
 * until the page was reloaded. The write already knows the new row, so use it.
 */
function patchUserLocal(row) {
  if (!row || !row.sub || !S.d || !Array.isArray(S.d.users)) return;
  const i = S.d.users.findIndex((u) => u.sub === row.sub);
  if (i >= 0) S.d.users[i] = { ...S.d.users[i], ...row };
  else S.d.users.push(row);
  if (S.d.me && S.d.me.sub === row.sub) S.d.me = { ...S.d.me, ...row };
}

function apply(payload) {
  const snap = payload && payload.snapshot ? payload.snapshot : payload;
  // A server answer, so what it says about permissions and enrollment is true.
  if (snap && (snap.me || snap.snapshot)) S.fresh = true;
  if (snap && snap.me) { S.d = snap; saveCache(); }
  // Settings writes answer with `{ok, warnings, settings}` (no snapshot.me), so
  // they have to land on the same place the read lands: S.d.settings. Without
  // this the client kept the notify object it started the save with, and a later
  // "Save planning settings" would push that stale notify back up and silently
  // turn the mail channel off again.
  else if (snap && snap.settings) { S.d = S.d || {}; S.d.settings = snap.settings; saveCache(); }
  // The cached snapshot in this browser may hold a trail from an account that
  // was an admin. Drop it for anyone who is not, so the log cannot survive a
  // role change inside localStorage.
  if (S.d && S.d.me && !canSeeActivity()) S.d.activity = [];
  // Any full snapshot is newer than a poll that is still in flight.
  SYNC.applySeq += 1;
  // The payload just told us where the server is, so the next check does not
  // see our own write as somebody else's change. Login and setup carry the
  // token inside the snapshot instead of beside it.
  const rev = (payload && payload.revision) || (snap && snap.revision);
  if (rev) syncMark(rev, payload && payload.seq);
  else if (snap && snap.revision) syncMark(snap.revision);
}

/* ── delta sync ────────────────────────────────────────────────
   The server used to answer every mutation with a full snapshot: ~78 KB at 60
   orders, so an edit cost more than the edit. It now answers with

     { revision, seq, expanded: {…only the rows that moved…}, deleted: [ids] }

   and the screen is patched in place. Server and client re-derive everything
   else from the same pure functions, so what is on screen still equals what a
   refresh would show - `npm run smoke:delta` asserts exactly that.

   `activity` is the one key that is appended rather than replaced, because a
   delta only carries the new events. */

/** Deep-merge the meta block: a delta may carry only the keys it changed. */
function mergeMeta(next) {
  if (!next) return;
  S.d.meta = { ...(S.d.meta || {}), ...next };
  // Changing who exists changes how many requests are waiting.
  if (next.pendingRequests === undefined) {
    S.d.meta.pendingRequests = (S.d.accessRequests || []).filter((r) => r.status === 'pending').length;
  }
}

/**
 * Applies a delta payload to the workspace in place.
 *
 * Every key is optional: a missing key means "unchanged", which is what keeps
 * the payload small. Deletions are applied first and on their own, because a
 * pure delete arrives with no `orders` key at all.
 */
function applyDelta(payload) {
  const snap = S.d;
  if (!snap) return false;
  // Did the book itself move? The dashboard, the workload and the pipeline are
  // summaries of every order, and a delta patches one row - so the KPI tiles
  // would sit on yesterday's numbers until somebody reloaded the tab. That is
  // exactly what "saare orders delete kiye, active order zero nahi ho raha" was.
  let movedOrders = false;

  for (const id of payload.deleted || []) {
    const i = (snap.orders || []).findIndex((o) => o.id === id);
    if (i >= 0) { snap.orders.splice(i, 1); movedOrders = true; }
  }
  // A member who was removed. The server names them because an upsert of the
  // remaining rows would otherwise leave the deleted person on every screen.
  for (const sub of payload.deletedUsers || []) {
    snap.users = (snap.users || []).filter((u) => String(u.sub) !== String(sub));
  }

  const ex = payload.expanded || {};
  if (Array.isArray(ex.orders) && ex.orders.length) {
    const byId = new Map((snap.orders || []).map((o) => [o.id, o]));
    for (const row of ex.orders) byId.set(row.id, row);
    // Keep the server's ordering rule: open first, then by due date, then id.
    snap.orders = [...byId.values()].sort(orderSort);
    movedOrders = true;
  }
  if (ex.tags) snap.tags = ex.tags;
  if (Array.isArray(ex.dispatches)) {
    const seen = new Set(ex.dispatches.map((d) => d.id));
    snap.dispatches = (snap.dispatches || []).filter((d) => !seen.has(d.id)).concat(ex.dispatches);
  }
  // Merged over what this tab holds, not swapped for it: the server sends a
  // trimmed row to anybody who cannot write Settings, and a swap would quietly
  // delete the keys that were left out.
  if (ex.settings) {
    const prev = snap.settings || {};
    snap.settings = { ...prev, ...ex.settings };
    // `notify` is the one nested block a trimmed row still carries a piece of -
    // the mute list, which is drawn outside Settings - so it merges too, and the
    // templates this tab already had are not dropped by a save it cannot make.
    if (ex.settings.notify) snap.settings.notify = { ...(prev.notify || {}), ...ex.settings.notify };
  }
  // Sent when the matrix, or this account's own row, just moved.
  if (ex.capabilities) snap.capabilities = ex.capabilities;
  if (Array.isArray(ex.users)) {
    const map = new Map((snap.users || []).map((u) => [u.sub, u]));
    for (const u of ex.users) map.set(u.sub, u);
    snap.users = [...map.values()];
    // Our own row may have changed under us (role, department: what we may do).
    const me = snap.users.find((u) => u.sub === snap.me?.sub);
    if (me) snap.me = { ...snap.me, ...me };
  }
  if (ex.deptPeople) snap.deptPeople = ex.deptPeople;
  if (ex.stakeholders) snap.stakeholders = ex.stakeholders;
  if (ex.accessRequests) snap.accessRequests = ex.accessRequests;
  if (ex.stageRequests) snap.stageRequests = ex.stageRequests;
  if (ex.notifications) snap.notifications = ex.notifications;
  if (ex.alerts) snap.alerts = ex.alerts;
  if (typeof ex.unreadAlerts === 'number') snap.unreadAlerts = ex.unreadAlerts;
  if (ex.meta) mergeMeta(ex.meta);
  if (Array.isArray(ex.activity) && ex.activity.length) {
    const seen = new Set((snap.activity || []).map((e) => e.id));
    snap.activity = [...ex.activity.filter((e) => !seen.has(e.id)), ...(snap.activity || [])].slice(0, 120);
    // The paged log on the Activity page reads from the server, not from this
    // array, so it has to be told that there is something new to read.
    if (S.activity) S.activity.dirty = true;
  }

  if (payload.revision) snap.revision = payload.revision;
  if (payload.today) snap.today = payload.today;
  if (movedOrders) refreshDerived();
  return true;
}

/**
 * One fresh snapshot after the order book moved.
 *
 * `enrich`, `dashboard` and `workload` are pure functions of the stored rows, but
 * only the server runs them - the delta carries rows, not summations. Rather than
 * copy the arithmetic into the browser and let the two drift, the tab asks for
 * the snapshot once, in the background, and the numbers on the dashboard become
 * the numbers a reload would show. Debounced, and one at a time: a burst of
 * stage marks is one refresh, not ten.
 */
function refreshDerived() {
  if (S.derivedBusy) return;
  clearTimeout(S.derivedTimer);
  S.derivedTimer = setTimeout(async () => {
    if (S.derivedBusy) return;
    S.derivedBusy = true;
    try {
      const fresh = await api('/api/bootstrap');
      if (fresh && fresh.me) {
        S.d = fresh;
        saveCache();
        if (S.d.revision) syncMark(S.d.revision, S.d.seq);
        renderSoon();
      }
    } catch {
      // The next poll tries again; a failed refresh is not an error on screen.
    } finally {
      S.derivedBusy = false;
    }
  }, 900);
}

/** The server's own display order, so a patched row lands where a refresh puts it. */
function orderSort(a, b) {
  const openA = a.status === 'open' ? 0 : 1;
  const openB = b.status === 'open' ? 0 : 1;
  if (openA !== openB) return openA - openB;
  const da = a.due_date || '9999-99-99';
  const db = b.due_date || '9999-99-99';
  if (da !== db) return da < db ? -1 : 1;
  return String(a.id) < String(b.id) ? -1 : 1;
}

/* ── cached snapshot ─────────────────────────────────────────── */

/* ── optimistic apply ───────────────────────────────────────────
   The point of optimistic UI is that the screen changes before the network
   answers. `optimistic(apply, commit)` shows a change immediately, then either
   keeps it (`commit`) or rolls it back (`rollback`) when the server replies.

   The snapshot is captured before the change, so a rollback restores exactly
   what was there - not an approximation of it. */

/** Text fields a modal can set on an order, so a patch can be previewed. */
const ORDER_FIELDS = ['customer', 'project', 'structure_type', 'kwp', 'mt', 'tables', 'po_date', 'conf_date',
  'due_date', 'priority', 'sales_owner', 'remarks', 'status', 'desired_date', 'production_date',
  'approval'];

/**
 * The whole order, on hold - or let go again.
 *
 * A step on hold waits for a drawing. An order on hold waits for the customer,
 * and then nothing on it counts: no days left, no days overdue, no reminder.
 * This writes the fields the drawer and the row read, so the pause is on screen
 * in the same frame as the click; the request follows behind it.
 */
function previewOrderHold(orderId, on, note) {
  const list = (S.d && S.d.orders) || [];
  const at = list.findIndex((o) => o && o.id === orderId);
  if (at < 0) return;
  const o = list[at];
  const live = Object.assign({}, o.live || {});
  const next = Object.assign({}, o);
  if (on) {
    next.hold_at = (S.d && S.d.today) || null;
    next.hold_by = (S.d.me && S.d.me.sub) || null;
    next.hold_note = note || '';
    live.held = true;
    live.heldAt = next.hold_at;
    live.heldBy = next.hold_by;
    live.holdNote = next.hold_note;
    // Nothing is late while the order is stopped, and nothing counts down.
    live.daysOverdue = 0;
    live.daysLeft = null;
    const cd = {};
    for (const k of Object.keys(live.countdown || {})) cd[k] = null;
    live.countdown = cd;
  } else {
    // The days it sat there are the days the plan moves on: the same rule the
    // Worker applies when it writes `hold_days`.
    const paused = Math.max(0, Math.trunc(Number(live.holdDays) || 0));
    next.hold_at = null;
    next.hold_by = null;
    next.hold_note = null;
    next.hold_days = Math.max(0, Math.trunc(Number(o.hold_days) || 0)) + paused;
    live.held = false;
    live.heldAt = null;
    live.heldBy = null;
    live.holdNote = null;
    live.holdDays = 0;
  }
  next.live = live;
  const copy = list.slice();
  copy[at] = next;
  S.d.orders = copy;
}

/**
 * The Hold control, at the top of the stages card - and nothing at all for an
 * account the Access screen has not given the tick.
 */
function orderHoldBar(o) {
  const held = !!(o && (o.hold_at || (o.live && o.live.held)));
  const may = cap('hold');
  if (!held && !may) return '';
  if (held) {
    const by = (o.live && o.live.heldBy) ? nameOfSub(o.live.heldBy) : '';
    const days = Number((o.live && o.live.holdDays) || 0);
    const why = (o.live && o.live.holdNote) || o.hold_note || '';
    return `<div class="order-hold" data-hold-on="${esc(o.id)}">
      <span class="order-hold-chip">${icon('pause')}Order on hold</span>
      <span class="order-hold-why">${esc(why)}</span>
      <span class="order-hold-meta">${esc(fmt(o.hold_at || (o.live && o.live.heldAt)))}${by ? ' - ' + esc(by) : ''}${days ? ' - ' + days + ' working day(s) stopped' : ''}</span>
      ${may ? `<button type="button" class="btn ghost small" data-act="order-hold-release" data-id="${esc(o.id)}">${icon('play')}<span>Release</span></button>` : ''}
    </div>`;
  }
  return `<div class="order-hold quiet" data-hold-off="${esc(o.id)}">
    <span class="order-hold-why">Holding an order stops every day count and every reminder on it.</span>
    <button type="button" class="btn ghost small" data-act="order-hold" data-id="${esc(o.id)}">${icon('pause')}<span>Hold order</span></button>
  </div>`;
}

/**
 * Paint, then ask - the one shape every write in this app uses.
 *
 * `mutate` changes the local records and `optimistic()` renders it in this
 * frame, so the screen has moved before the request leaves. `send` is the
 * request; its answer is applied when it lands. If the server refuses, the
 * snapshot is put back byte for byte and the reason is toasted - the screen
 * never keeps a change the server did not take.
 */
async function paintThen(mutate, send, after) {
  const preview = optimistic(mutate);
  try {
    const res = await send();
    if (res) apply(res);
    preview.commit();
    if (after) after(res);
    render();
    return res;
  } catch (e) {
    preview.rollback();
    render();
    toast(e.message, 'err');
    return null;
  }
}

/**
 * The access-request card moves on the click.
 *
 * One line, one decision: waiting for the round trip left a Deny button looking
 * unpressed for as long as the Worker took to answer, and a second click was
 * always possible in that time.
 */
function decideRequestLocally(id, status) {
  return optimistic(() => {
    const left = (S.d.accessRequests || []).map((r) => (String(r.id) === String(id) ? { ...r, status } : r));
    S.d.accessRequests = left;
    if (S.d.meta) S.d.meta.pendingRequests = left.filter((r) => r.status === 'pending').length;
  });
}

function optimistic(mutator, opts) {
  const snapshot = S.d;
  // Cheap structural snapshot: the top level plus the two lists a mutation can
  // actually change. Rows themselves are treated as immutable and replaced.
  const restore = {
    orders: S.d.orders, tags: S.d.tags, settings: S.d.settings, users: S.d.users,
    deptPeople: S.d.deptPeople, stakeholders: S.d.stakeholders, dispatches: S.d.dispatches,
    notifications: S.d.notifications, alerts: S.d.alerts, accessRequests: S.d.accessRequests,
    unreadAlerts: S.d.unreadAlerts, activity: S.d.activity, meta: S.d.meta, revision: S.d.revision,
  };
  let applied = false;
  try {
    applied = mutator() !== false;
  } catch (e) {
    console.error('optimistic apply failed', e);
  }
  if (applied) {
    S.optimistic = (S.optimistic || 0) + 1;
    // A card that repaints itself (a note thread, a file list) passes
    // `{ quiet: true }`: the whole shell does not have to move for one line.
    if (!(opts && opts.quiet)) render();
  }
  return {
    /** Keep the change; the caller has the server's answer. */
    commit() { S.optimistic = Math.max(0, (S.optimistic || 1) - 1); },
    /** Put back exactly what was there before. */
    rollback(msg) {
      Object.assign(S.d, restore);
      S.optimistic = Math.max(0, (S.optimistic || 1) - 1);
      render();
      if (msg) toast(msg, 'err');
    },
    get applied() { return applied; },
  };
}

/**
 * Writes a step's own fields on the in-memory order, exactly where the row
 * reads them.
 *
 * The row is drawn from `o.a` (the done date), `o.verif` (who signed it),
 * `o.apr` (a verdict - approved, or a note asking for changes), `o.hold` (the
 * sentence that pauses it) and `o.asg` (who is on it). Previewing anything else
 * - the raw `stages` rows, say - changes the record and not the screen, which
 * is how "Mark Done" came to leave its done date waiting for the network.
 *
 * Only the step itself is written. Everything derived - the RAG colour, the
 * forecast, the dashboard counters - is recomputed by the server's delta on the
 * next frame, so the row moves now and settles on the truth a moment later.
 */
function previewStage(orderId, stage, patch) {
  const me = S.d.me || {};
  const who = { sub: me.sub, name: me.name || me.email || 'You' };
  S.d.orders = S.d.orders.map((o) => {
    if (o.id !== orderId) return o;
    const next = {
      ...o,
      a: { ...(o.a || {}) },
      verif: { ...(o.verif || {}) },
      asg: { ...(o.asg || {}) },
      apr: { ...(o.apr || {}) },
      hold: { ...(o.hold || {}) },
    };
    if ('actual' in patch) {
      if (patch.actual) {
        next.a[stage] = patch.actual;
        next.verif[stage] = who;
        // The approval is a verdict, not just a date: approving it is what
        // takes "waiting on the TL" off the row.
        if (stage === 'apr') next.apr.apr = { state: 'approved', at: patch.actual, by: who.sub, note: null };
        // A drawing that was sent back and is being re-signed clears the ask.
        if (stage === 'des' && next.apr.des && next.apr.des.state === 'changes') delete next.apr.des;
      } else {
        delete next.a[stage];
        delete next.verif[stage];
        if (stage === 'apr') next.apr.apr = { state: 'pending', note: null, by: null, at: null };
      }
    }
    // A hold and a changes note both carry a `note`, so they are exclusive: a
    // hold is a pause, not a verdict, and the chip must not read "Changes
    // Needed" because somebody wrote why the step is waiting.
    if ('hold' in patch) {
      if (patch.hold) next.hold[stage] = { at: patch.at || S.d.today, by: who.sub, note: patch.note || '' };
      else delete next.hold[stage];
    } else if ('note' in patch) {
      // Same shape the Worker writes: the chip says "Changes Needed", and the
      // sentence under the title is the note itself.
      next.apr[stage] = {
        state: 'changes', note: patch.note, at: patch.at || S.d.today, by: who.sub,
      };
    }
    if ('subs' in patch) {
      const people = S.d.deptPeople || [];
      const picked = (patch.subs || []).map((sub) => {
        const p = people.find((x) => x.sub === sub);
        return { sub, name: (p && p.name) || sub };
      });
      if (!picked.length) delete next.asg[stage];
      else {
        next.asg[stage] = {
          sub: picked[0].sub, name: picked[0].name,
          all: picked.map((p) => ({ sub: p.sub, name: p.name })),
        };
      }
    }
    return next;
  });
}

/** Merge a patch into the in-memory order so the screen can move first. */
function previewPatch(order, patch) {
  const next = { ...order };
  for (const k of ORDER_FIELDS) {
    if (patch[k] !== undefined) {
      next[k] = patch[k] === '' ? null : patch[k];
    }
  }
  if (patch.customer && typeof patch.customer === 'object') {
    next.customer = patch.customer.name || next.customer;
  }
  S.d.orders = S.d.orders.map((o) => (o.id === next.id ? next : o));
  return next;
}

/* ── cached snapshot ───────────────────────────────────────────
   A reload paints the last snapshot from sessionStorage in the same frame and
   then asks one question: what changed? The answer is a delta (often a hundred
   bytes), or the whole snapshot when the change list cannot describe it. Either
   way the screen gets the truth without being blank for the length of a full
   load. Every mutation still goes to the server, and so does every refresh. */
// v3: the snapshot now carries `analytics`. A v2 cache painted first and was
// then only repaired by deltas, which never add that key - so the analytics tab
// fell back to its own request every reload until a full snapshot arrived.
const CACHE_KEY = 'ars-snapshot-v3';
// How old a cached snapshot may be and still be painted first. The delta repairs
// it, so the age only matters as a sanity bound: a week-old cache in a tab left
// open over a holiday is better replaced than reconciled.
const CACHE_MAX_AGE = 24 * 60 * 60_000;

function saveCache() {
  try {
    if (!S.d) return;
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({
      at: Date.now(),
      snap: S.d,
      rev: SYNC.token || undefined,
      // The event cursor is what makes a delta possible. Without it a restored
      // page can only ask for a full snapshot, which is the cost this whole
      // feature exists to avoid - and it looked like a cache hit.
      seq: SYNC.seq === null || SYNC.seq === undefined ? undefined : Number(SYNC.seq),
    }));
  } catch { /* storage full or blocked - not fatal */ }
}

function readCache() {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.snap || !parsed.snap.me) return null;
    return {
      at: Number(parsed.at) || 0,
      snap: parsed.snap,
      rev: parsed.rev || null,
      seq: Number.isFinite(Number(parsed.seq)) && parsed.seq !== undefined ? Number(parsed.seq) : null,
    };
  } catch { return null; }
}

function clearCache() {
  try { sessionStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
}

/**
 * Take the first-paint card away.
 *
 * Everything the boot card promised - never a white page - ends the moment the
 * app has something real on screen. Called from both places that reveal UI, so
 * it cannot be forgotten by whichever path the visitor takes.
 */
function bootClear() {
  window.__arsBootDone = true;
  const card = document.getElementById('boot');
  if (!card) return;
  card.classList.add('gone');
  setTimeout(() => { if (card.isConnected) card.remove(); }, 220);
}

function showGate(mode = 'login') {
  const setup = mode === 'setup';
  bootClear();
  $('#gate').hidden = false;
  $('#shell').hidden = true;
  const loginForm = $('#loginForm');
  const setupForm = $('#setupForm');
  if (loginForm) loginForm.hidden = setup;
  if (setupForm) setupForm.hidden = !setup;
  const denied = $('#gateDenied');
  if (denied) denied.hidden = true;
  const two = $('#gate2fa');
  if (two) two.hidden = true;
  // The admin's setup card belongs to a signed-in session, never to the
  // password screen a stale session falls back to.
  const adminGate = $('#gate2faSetup');
  if (adminGate) adminGate.hidden = true;
  closeModal();
  closeDrawer();
}

/** Where the ticket from a half-signed-in password is kept while a code is typed. */
const TWO_STEP = { ticket: null, name: '' };

/**
 * An admin account that has not switched two-step on, held at the setup card.
 *
 * Not a 403 on the API - a workspace whose only admin changed phone must still
 * be able to get in and fix it - but the whole screen: no nav, no order book,
 * one card that says what to do, and one way past it for today.
 */
function needsTwoStep() {
  // Only from a snapshot this page load actually fetched. The cached snapshot is
  // painted first so a reload looks instant, and it can be older than the
  // enrollment that just happened - which is how a gate could appear for an
  // account that already had its key, showing the server's "already on" sentence
  // where the key goes.
  if (!S.fresh) return false;
  return !!(S.d && S.d.security && S.d.security.needs_two_step) && !S.twoStepSkip;
}

function showTwoStepGate() {
  bootClear();
  $('#gate').hidden = false;
  $('#shell').hidden = true;
  for (const id of ['#loginForm', '#setupForm', '#gateDenied', '#gate2fa']) {
    const el = $(id);
    if (el) el.hidden = true;
  }
  const form = $('#gate2faSetup');
  if (form) form.hidden = false;
  const key = $('#gate2faKey');
  const copy = $('#gate2faCopy');
  if (key && (!key.dataset.secret || key.dataset.secret === '')) {
    key.textContent = 'Making a key…';
    api('/api/account/2fa/start', 'POST', {}).then((res) => {
      // Already done on this account: fetch the truth and let the gate close
      // itself, rather than printing an error where the key belongs.
      if (res && res.already_on) { loadApp(); return; }
      const secret = String(res.secret || '');
      key.dataset.secret = secret;
      // One box per group of four, so a narrow card can break between groups but
      // never inside one - which is how "J7BN VYSA" ended up alone on a line and
      // read like the end of the key.
      key.replaceChildren(...(secret.match(/.{1,4}/g) || [secret]).map((group) => {
        const span = document.createElement('span');
        span.className = 'grp';
        span.textContent = group;
        return span;
      }));
      if (copy) copy.hidden = false;
    }).catch((e) => {
      // A sentence in place of the key is the wrong place for a diagnosis: say it
      // in the toast and leave the block with something to act on.
      key.textContent = 'Could not make a key';
      toast(e.message || 'Could not reach the server', 'err', 'Setup key');
    });
  }
  if (copy && !copy.dataset.wired) {
    copy.dataset.wired = '1';
    copy.addEventListener('click', async () => {
      const secret = key ? key.dataset.secret || '' : '';
      if (!secret) return;
      try {
        await navigator.clipboard.writeText(secret);
        toast('Key copied', 'ok');
      } catch {
        // No clipboard permission (or an insecure context): select the text so
        // the person can copy it themselves rather than being told "no".
        const range = document.createRange();
        if (key) { range.selectNodeContents(key); }
        const sel = window.getSelection();
        if (sel && key) { sel.removeAllRanges(); sel.addRange(range); }
        toast('Press Ctrl+C to copy the key', 'warn');
      }
    });
  }
  const field = form && form.querySelector('input[name=code]');
  if (field) { field.focus(); }
}

/**
 * The second step: the code form, in place of the password form.
 *
 * The server answered `two_step` with a ticket that lasts five minutes and can
 * be used once. Nothing is remembered about the password - it is already spent.
 */
function showTwoStep(ticket, name) {
  bootClear();
  TWO_STEP.ticket = ticket;
  TWO_STEP.name = name || '';
  $('#gate').hidden = false;
  $('#shell').hidden = true;
  const loginForm = $('#loginForm');
  const setupForm = $('#setupForm');
  const denied = $('#gateDenied');
  const two = $('#gate2fa');
  if (loginForm) loginForm.hidden = true;
  if (setupForm) setupForm.hidden = true;
  if (denied) denied.hidden = true;
  if (two) two.hidden = false;
  const sub = $('#gate2faSub');
  if (sub) {
    sub.textContent = TWO_STEP.name
      ? `${TWO_STEP.name}, enter the six digits from your authenticator app.`
      : 'Enter the six digits from your authenticator app.';
  }
  const field = $('[data-two-step-code]');
  if (field) { field.value = ''; field.focus(); }
}

/**
 * The door is shut for this account, and it is not the password.
 *
 * The server answers 403 `login_access` when Access control carries a Login
 * tick and this person has not got it. A toast over a sign-in form that stays
 * put reads as "wrong password", so the form steps aside and the reason takes
 * its place - with one way back, because the tick may be turned on a minute
 * later and a reload is not something to ask of somebody already confused.
 */
function showAccessDenied() {
  bootClear();
  $('#gate').hidden = false;
  $('#shell').hidden = true;
  const loginForm = $('#loginForm');
  const setupForm = $('#setupForm');
  if (loginForm) loginForm.hidden = true;
  if (setupForm) setupForm.hidden = true;
  // The card keeps its own four words. The server's sentence names the tick and
  // the screen it lives on, which is the admin's business - whoever is standing
  // at a locked door is told what to do, not how the door works.
  const panel = $('#gateDenied');
  if (panel) panel.hidden = false;
  closeModal();
  closeDrawer();
}

function showSignInAgain() {
  showGate('login');
  const email = document.querySelector('#loginForm input[name=email]');
  if (email) email.focus();
}

async function loadApp(opts = {}) {
  try {
    const fresh = await api('/api/bootstrap');
    // quiet: update the data and repaint the bell only, so marking an alert read
    // does not make the whole workspace flash.
    if (opts.quiet && S.d) {
      S.d = fresh;
      saveCache();
      if (S.d.revision) syncMark(S.d.revision, S.d.seq);
      renderNotifs();
      return;
    }
    S.d = fresh;
    S.fresh = true;
    saveCache();
    if (S.d.revision) syncMark(S.d.revision, S.d.seq);
    render();
  } catch (e) {
    if (e.status === 401) { clearCache(); showGate(e.data && e.data.needsSetup ? 'setup' : 'login'); }
    else {
      toast(e.message || 'Could not load data', 'err');
      // Nothing has been painted yet, so the toast is the only thing on screen
      // and the page reads as white. Put the reason on the boot card, which is
      // already there, rather than leaving a blank room.
      if (!S.d && typeof window.__arsBootFail === 'function') {
        window.__arsBootFail(e.status
          ? `The server answered ${e.status}${e.message ? ` - ${e.message}` : ''}.`
          : 'The server could not be reached. Check the connection, then press Reload.');
      }
    }
  }
}

/**
 * Regaining an account, from the sign-in screen.
 *
 * Two steps on purpose: the code is mailed, so the first dialog can promise
 * nothing more than "it is on its way if that address is on the workspace", and
 * the second is where the code and the new password are typed. Nothing here
 * reveals whether an address exists - the server answers the same way either way.
 */
function forgotPasswordFlow(email = '') {
  modal({
    className: 'auth-modal',
    closeX: true,
    headHtml: `<div class="auth-stack">
      <span class="auth-icon" aria-hidden="true">${icon('key')}</span>
      <h3>Forgot your password?</h3>
      <p class="auth-sub">Enter your email for a 6-digit reset code (valid for 10 mins).</p>
    </div>`,
    body: `<label class="field auth-field">
        <span>Email address</span>
        <span class="field-ico">${icon('mail')}
          <input name="email" type="email" required autocomplete="username" autofocus
                 placeholder="you@arsolartech.com" value="${esc(email)}" />
        </span>
      </label>
      <div class="auth-note">${icon('info')}
        <span>No email linked? Ask your workspace admin to reset it under <b>Users &amp; roles</b>.</span>
      </div>`,
    submitHtml: `Send reset code ${icon('arrowRight')}`,
    busyLabel: 'Sending…',
    async onSubmit(data) {
      const addr = String(data.email || '').trim();
      if (!addr) throw new Error('Enter the email address you sign in with');
      const res = await api('/api/auth/forgot', 'POST', { email: addr });
      closeModal();
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask an admin to reset your password', 'warn', 'No mail');
        return;
      }
      toast('If that address is on the workspace, a code is on its way', 'ok', 'Check your inbox');
      resetPasswordFlow(addr);
    },
  });
}

/**
 * Step two: the code, and the new password it unlocks.
 *
 * Six boxes rather than one field, because a code is read off a phone and typed
 * with a thumb: each digit has its own target, the next one takes focus by
 * itself, Backspace walks back, and a pasted code fills all six. The single
 * `name="code"` input behind them is what the form actually submits, so the
 * server contract is unchanged - one six-digit string, nothing else.
 */
function resetPasswordFlow(email) {
  const boxes = Array.from({ length: 6 }, (_, i) => `<input type="text" inputmode="numeric" maxlength="1"
        autocomplete="${i === 0 ? 'one-time-code' : 'off'}" aria-label="Digit ${i + 1} of the code"
        data-otp-i="${i}" />`).join('');
  modal({
    className: 'auth-modal',
    closeX: true,
    headHtml: `<div class="auth-head">
      <span class="auth-icon" aria-hidden="true">${icon('key')}</span>
      <div>
        <h3>Enter your code</h3>
        <p class="auth-sub">Enter the 6-digit code sent to <b>${esc(email)}</b> (expires in 10 mins).</p>
      </div>
    </div>`,
    body: `<div class="auth-otp-top">
        <span class="field-cap">Verification code</span>
        <button type="button" class="auth-resend" data-act="pw-resend">Didn't receive code? <b>Resend</b></button>
      </div>
      <div class="otp" data-otp role="group" aria-label="Six-digit code">${boxes}</div>
      <input type="hidden" name="code" value="" />
      <div class="form-grid auth-passwords">
        <label class="field">
          <span class="field-cap">New password</span>
          <span class="pw-wrap">
            <input name="next" type="password" autocomplete="new-password" minlength="8" required data-pw-meter="next" />
            <button type="button" class="pw-eye" data-act="pw-eye" title="View password" aria-label="View password">${icon('eye')}</button>
          </span>
          <div class="pw-meter" data-pw-bar="next" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <div class="pw-cap"><span>At least 8 characters</span><b data-pw-word="next"></b></div>
        </label>
        <label class="field">
          <span class="field-cap">Confirm new password</span>
          <span class="pw-wrap">
            <input name="confirm" type="password" autocomplete="new-password" minlength="8" required />
            <button type="button" class="pw-eye" data-act="pw-eye" title="View password" aria-label="View password">${icon('eye')}</button>
          </span>
          <small class="pw-hint" data-pw-match>Passwords must match</small>
        </label>
      </div>
      <div class="auth-note">${icon('shield')}<span>All active sessions will be signed out after reset.</span></div>`,
    submitHtml: `Set new password ${icon('arrowRight')}`,
    busyLabel: 'Setting…',
    async onSubmit(data) {
      const next = String(data.next || '');
      const code = String(data.code || '').replace(/\D/g, '');
      if (code.length !== 6) throw new Error('The code is six digits');
      if (next.length < 8) throw new Error('The new password needs at least 8 characters');
      if (next !== String(data.confirm || '')) throw new Error('The two new passwords do not match');
      await api('/api/auth/reset', 'POST', { email, code, next });
      closeModal();
      const form = $('#loginForm');
      if (form) {
        const emailField = form.querySelector('[name="email"]');
        const pwFieldEl = form.querySelector('[name="password"]');
        if (emailField) emailField.value = email;
        if (pwFieldEl) { pwFieldEl.value = ''; pwFieldEl.focus(); }
      }
      toast('Password changed - sign in with the new one', 'ok', 'Done');
    },
  });
  const form = $('#modalForm');
  if (form) {
    // The address the resend button needs, kept on the dialog rather than in a
    // module variable that a second dialog would overwrite.
    form.dataset.email = email;
    wireOtp(form);
  }
}

/**
 * The six boxes: type one and move on, Backspace walks back, a paste fills the
 * row. The hidden `code` field is kept in step on every keystroke and again at
 * submit time, because a browser restores a form faster than it fires events.
 */
function wireOtp(form) {
  const boxes = Array.from(form.querySelectorAll('[data-otp] input'));
  const hidden = form.querySelector('input[name="code"]');
  if (!boxes.length || !hidden) return;
  const digitAt = (box) => String(box.value || '').replace(/\D/g, '');
  const sync = () => { hidden.value = boxes.map(digitAt).join('').slice(0, 6); };
  const paint = () => boxes.forEach((b) => b.classList.toggle('on', !!b.value));
  const focusAt = (i) => {
    const box = boxes[Math.max(0, Math.min(boxes.length - 1, i))];
    if (!box) return;
    try { box.focus({ preventScroll: true }); } catch { box.focus(); }
    if (box.select) box.select();
  };
  const fill = (from, digits) => {
    for (let k = 0; k < digits.length && from + k < boxes.length; k += 1) boxes[from + k].value = digits[k];
    focusAt(from + digits.length - 1);
  };

  boxes.forEach((box, i) => {
    box.addEventListener('input', () => {
      const digits = digitAt(box);
      box.value = digits.slice(0, 1);
      if (digits.length > 1) fill(i, digits);
      sync(); paint();
      if (box.value) focusAt(i + 1);
    });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Backspace' && !box.value) {
        ev.preventDefault();
        const prev = boxes[i - 1];
        if (prev) { prev.value = ''; sync(); paint(); focusAt(i - 1); }
        return;
      }
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); focusAt(i - 1); }
      if (ev.key === 'ArrowRight') { ev.preventDefault(); focusAt(i + 1); }
    });
    box.addEventListener('paste', (ev) => {
      const text = (ev.clipboardData && ev.clipboardData.getData('text')) || '';
      const digits = String(text).replace(/\D/g, '');
      if (!digits) return;
      ev.preventDefault();
      fill(i, digits.slice(0, 6));
      sync(); paint();
    });
    box.addEventListener('focus', () => { if (box.select) box.select(); });
  });

  // The two password fields: one honest line under the second, which turns green
  // the moment they agree instead of complaining only after a submit.
  const next = form.querySelector('[name="next"]');
  const confirm = form.querySelector('[name="confirm"]');
  const match = form.querySelector('[data-pw-match]');
  const paintMatch = () => {
    if (!match || !next || !confirm) return;
    const same = !!confirm.value && confirm.value === next.value;
    const wrong = !!confirm.value && !same;
    match.classList.toggle('bad', wrong);
    match.classList.toggle('ok', same);
    match.textContent = same ? 'Passwords match' : 'Passwords must match';
  };
  if (next) next.addEventListener('input', paintMatch);
  if (confirm) confirm.addEventListener('input', paintMatch);

  // Capture phase: this runs before the dialog reads the form, whatever order
  // the two listeners were registered in.
  form.addEventListener('submit', () => {
    if (!hidden.value) sync();
  }, true);
  sync(); paint();
}

/**
 * Can this browser keep a cookie at all?
 *
 * A blocked cookie is the most confusing failure there is: the password is
 * right, the sign-in answers 200, and the very next request is a stranger
 * again, so the screen looks like it rejected the password. It is not a bug in
 * the app and there is nothing the server can do about it - the person has to
 * allow cookies for this site - so the only useful thing is to say that, in
 * those words, at the moment it happens.
 */
function cookiesWork() {
  try {
    document.cookie = 'ars_probe=1; path=/; SameSite=Lax';
    const kept = /(^|; )ars_probe=1/.test(document.cookie);
    document.cookie = 'ars_probe=; path=/; Max-Age=0; SameSite=Lax';
    return kept;
  } catch {
    return false;
  }
}

const COOKIE_BLOCKED = 'This browser is not keeping cookies for this site, so it cannot keep you signed in. '
  + 'Allow cookies for this address (the padlock in the address bar, or your browser settings), then sign in again.';

function wireAuthForms() {
  wirePwMeters(document);
  const loginForm = $('#loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = loginForm.querySelector('button[type=submit]');
      const data = Object.fromEntries(new FormData(loginForm).entries());
      btn.disabled = true;
      try {
        const res = await api('/api/auth/login', 'POST', { email: data.email, password: data.password });
        loginForm.reset();
        // Half a sign-in: the password was right, and the code is the rest.
        if (res && res.two_step) {
          showTwoStep(res.ticket, res.name);
          return;
        }
        // The password was right, but a browser that drops the session cookie
        // would throw the person straight back to this form. Say why, once.
        if (!cookiesWork()) {
          showGate('login');
          toast(COOKIE_BLOCKED, 'err', 'Cookies blocked');
          return;
        }
        apply(res);
        if (S.d && S.d.me) render(); else await loadApp();
        toast('Signed in', 'ok');
      } catch (e) {
        // A closed door is not a wrong password, and the screen has to say which
        // one it was: the sign-in form steps aside for the Access denied card.
        if (e && e.status === 403 && (e.code === 'login_access' || (e.data && e.data.error === 'login_access'))) {
          showAccessDenied();
          return;
        }
        toast(e.message || 'Sign in failed', 'err');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // The second step's own form: verify, and a way back to the password form.
  const twoForm = $('#gate2fa');
  if (twoForm) {
    twoForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = twoForm.querySelector('button[type=submit]');
      const typed = String((new FormData(twoForm).get('code') || '')).trim();
      if (!TWO_STEP.ticket) { showGate('login'); return; }
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/auth/login/2fa', 'POST', { ticket: TWO_STEP.ticket, code: typed });
        TWO_STEP.ticket = null;
        twoForm.reset();
        if (!cookiesWork()) {
          showGate('login');
          toast(COOKIE_BLOCKED, 'err', 'Cookies blocked');
          return;
        }
        apply(res);
        if (S.d && S.d.me) render(); else await loadApp();
        toast('Signed in', 'ok');
      } catch (e) {
        // The ticket is burnt whatever happens, so a wrong code sends the person
        // back to the password rather than to a form that can never work again.
        toast(e.message || 'That code did not work', 'err');
        showGate('login');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
  const twoBack = $('#gate2faBack');
  if (twoBack) twoBack.addEventListener('click', () => { TWO_STEP.ticket = null; showGate('login'); });

  /**
   * "Email me a code instead."
   *
   * The same field takes it: six digits, whichever way they arrived. The button
   * becomes a countdown so nobody hammers a second mail out of impatience, and
   * the line above the buttons says where the code went - masked, because a
   * sign-in screen is not the place to print somebody's address.
   */
  const emailBtn = $('#gate2faEmail');
  if (emailBtn) {
    let left = 0;
    let ticker = null;
    const idle = () => {
      if (ticker) { clearInterval(ticker); ticker = null; }
      emailBtn.disabled = left > 0;
      emailBtn.textContent = left > 0 ? `Send a new code (${left}s)` : 'Email me a code instead';
    };
    emailBtn.addEventListener('click', async () => {
      if (!TWO_STEP.ticket) { showGate('login'); return; }
      if (left > 0) return;
      emailBtn.disabled = true;
      emailBtn.textContent = 'Sending…';
      try {
        const res = await api('/api/auth/login/otp', 'POST', { ticket: TWO_STEP.ticket });
        const line = $('#gate2faSent');
        if (line) {
          line.textContent = `Code sent to ${res.to || 'your email'} - it works for 10 minutes.`;
          line.hidden = false;
        }
        const sub = $('#gate2faSub');
        if (sub) sub.textContent = 'Enter the 6-digit code from the email.';
        const field = document.querySelector('#gate2fa input[name=code]');
        if (field) { field.focus(); }
        toast('Code sent', 'ok');
        left = 30;
        idle();
        ticker = setInterval(() => { left -= 1; idle(); }, 1000);
      } catch (e) {
        toast(e.message || 'Could not send a code', 'err', 'Email code');
        emailBtn.disabled = false;
        emailBtn.textContent = 'Email me a code instead';
      }
    });
    // Leaving the screen cancels the countdown; coming back starts it clean.
    window.addEventListener('hashchange', () => { left = 0; idle(); });
  }

  // A recovery code has letters in it, so the field stops asking for digits.
  const recover = $('#gate2faRecover');
  if (recover) {
    recover.addEventListener('click', () => {
      const sub = $('#gate2faSub');
      if (sub) sub.textContent = 'Enter one of the recovery codes you saved. Each one works once.';
      const field = document.querySelector('#gate2fa input[name=code]');
      if (field) {
        field.inputMode = 'text';
        field.value = '';
        field.placeholder = 'XXXX-XXXX';
        field.focus();
      }
    });
  }

  // The admin's own gate: prove the app, read the recovery codes, go in.
  const adminGate = $('#gate2faSetup');
  if (adminGate) {
    adminGate.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = adminGate.querySelector('button[type=submit]');
      const code = String((new FormData(adminGate).get('code') || '')).replace(/\D/g, '');
      if (code.length !== 6) { toast('Six digits, from the app', 'warn'); return; }
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/account/2fa/confirm', 'POST', { code });
        const codes = (res.recovery || []).map(String);
        adminGate.innerHTML = `<div class="gate-head">
            <h1>Save these before you carry on</h1>
            <p class="gate-sub">Recovery codes for the day the phone is lost or wiped.
              Each one works once. They are never shown again.</p>
          </div>
          <div class="gate-key">
            <div class="gate-key-head">
              <span class="gate-key-label">Recovery codes</span>
              <button class="gate-key-copy" type="button" id="gate2faCodesCopy">Copy all</button>
            </div>
            <div class="gate-codes" data-2fa-recovery id="gate2faCodes"></div>
            <p class="gate-key-hint">Write them on paper or put them in a password manager -
              this is the only time they are shown.</p>
          </div>
          <button class="btn primary large" type="button" id="gate2faDone">I have written them down</button>`;
        // One box per code, like the key above: a code that splits at its own
        // hyphen reads as two codes and gets written down wrong.
        const box = $('#gate2faCodes');
        if (box) {
          box.replaceChildren(...codes.map((one) => {
            const span = document.createElement('span');
            span.className = 'gate-codes-item';
            span.textContent = one;
            return span;
          }));
        }
        const copyCodes = $('#gate2faCodesCopy');
        if (copyCodes) {
          copyCodes.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(codes.join('\n'));
              toast('Codes copied', 'ok');
            } catch {
              const range = document.createRange();
              if (box) { range.selectNodeContents(box); }
              const sel = window.getSelection();
              if (sel && box) { sel.removeAllRanges(); sel.addRange(range); }
              toast('Press Ctrl+C to copy the codes', 'warn');
            }
          });
        }
        const done = $('#gate2faDone');
        if (done) done.addEventListener('click', () => location.reload());
        toast('Two-step sign-in is on', 'ok');
      } catch (e) {
        toast(e.message, 'err');
        if (btn) btn.disabled = false;
      }
    });
  }
  const later = $('#gate2faLater');
  if (later) {
    later.addEventListener('click', () => {
      // Today only, and only in this tab: the next sign-in asks again. Nothing is
      // written down, so nobody can be locked out by a policy they cannot meet.
      S.twoStepSkip = true;
      toast('Asked again next time you sign in', 'warn');
      loadApp();
    });
  }

  // The eye on the password field: the phone layout keeps the field bare (no
  // label above it), so it has to be able to reveal what was typed.
  const pwField = loginForm && loginForm.querySelector('input[name=password]');
  const pwEye = loginForm && loginForm.querySelector('#pwToggle');
  if (pwField && pwEye) {
    pwEye.addEventListener('click', () => {
      const show = pwField.type === 'password';
      pwField.type = show ? 'text' : 'password';
      pwEye.classList.toggle('is-on', show);
      pwEye.setAttribute('aria-pressed', String(show));
      pwEye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      pwField.focus();
    });
  }

  const backToSignIn = $('#gateDeniedBack');
  if (backToSignIn) backToSignIn.addEventListener('click', showSignInAgain);

  // "Forgot your password?" - the sign-in screen is the only place this can be
  // reached, because by definition nobody is signed in.
  const forgot = $('#forgotLink');
  if (forgot) forgot.addEventListener('click', () => forgotPasswordFlow());

  const setupForm = $('#setupForm');
  if (setupForm) {
    setupForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = setupForm.querySelector('button[type=submit]');
      const data = Object.fromEntries(new FormData(setupForm).entries());
      if (data.password !== data.password2) return toast('Passwords do not match', 'err');
      btn.disabled = true;
      try {
        // `token` is empty on every workspace that never set BOOTSTRAP_TOKEN, and
        // the server ignores an empty one there.
        const res = await api('/api/auth/setup', 'POST', {
          name: data.name, email: data.email, password: data.password, token: data.token || '',
        });
        setupForm.reset();
        if (!cookiesWork()) {
          showGate('setup');
          toast(COOKIE_BLOCKED, 'err', 'Cookies blocked');
          return;
        }
        apply(res);
        render();
        toast('Admin account created', 'ok');
      } catch (e) {
        // A locked first door says so in words the person can act on, and puts
        // the caret in the field that unlocks it.
        if (e && e.data && e.data.error === 'setup_token_required') {
          const field = setupForm.querySelector('input[name=token]');
          if (field) { field.focus(); }
          toast(e.message || 'This workspace needs its setup token', 'err', 'Setup token');
          return;
        }
        toast(e.message || 'Could not create the account', 'err');
      } finally {
        btn.disabled = false;
      }
    });
  }
}

/* ══════════════════════════════════════════════════════════════
   render
   ══════════════════════════════════════════════════════════════ */
function render() {
  if (!S.d) return;
  // An admin account without a second step gets the setup card and nothing else.
  if (needsTwoStep()) { showTwoStepGate(); return; }
  // A mail's link asked for one order. It is opened here, not in routeFromHash,
  // because at boot the hash is read before the snapshot exists - and it stays
  // put if the person was signed out, so signing in lands on the same record.
  if (S.openIntent) {
    const id = S.openIntent;
    S.openIntent = null;
    if (S.view === 'orders' && S.d.orders.some((o) => o.id === id)) openDrawer(id);
  }
  // The hash is read before the snapshot arrives (the shell paints first), so a
  // hand-typed #/activity has to be turned away here as well, once we know who
  // is signed in.
  if (!canPage(S.view)) {
    // A hand-typed hash, or a tick the admin took away while this tab was open.
    // Nothing behind it is drawn, and nothing is fetched for it.
    const was = VIEWS[S.view] ? VIEWS[S.view].title : 'That screen';
    const fallback = ['dashboard', 'orders', 'design', 'purchase', 'production', 'qc', 'dispatchdesk', 'dispatch', 'reports', 'customers',
      'capacity', 'analytics', 'users', 'settings', 'activity', 'sessions']
      .find((v) => canPage(v));
    if (fallback) {
      S.view = fallback;
      if (location.hash && location.hash !== `#/${fallback}`) history.replaceState(null, '', `#/${fallback}`);
      toast(`${was} is not one of your pages`, 'warn', 'Not for you');
    }
  }
  const me = S.d.me;
  const who = me.name || me.email || 'Signed in';
  const role = `${roleLabel(me.role)}${me.dept ? ' · ' + me.dept : ''}`;
  paintAvatar($('#avatar'), me);
  paintAvatar($('#acctAvatar'), me);
  // The account is the truth for a signed-in person: a second browser, a
  // cleared profile or a phone picks the palette up from here.
  const wantedTheme = S.themePending || me.theme;
  if (wantedTheme === 'light' || wantedTheme === 'dark') applyTheme(wantedTheme);

  $('#gate').hidden = true;
  $('#shell').hidden = false;
  bootClear();
  // Who you are lives behind the corner button now: the name, then the
  // department and role in their own colour, then the address you sign in with.
  // Nothing here is printed across the topbar.
  const line = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  // Department first, then the role inside it - the order the person cards read in.
  const deptLine = [me.dept, roleLabel(me.role)].filter(Boolean).join(' · ');
  line('#whoName', who);
  line('#acctDept', deptLine || role);
  line('#acctEmail', me.email || '');
  const chip = $('.account-chip');
  if (chip) {
    chip.title = `${who} - ${role}`;
    chip.setAttribute('aria-label', `Your account - ${who}`);
  }
  paintToday();
  // The account menu mirrors the sidebar: a link is drawn only if the screen
  // behind it was ticked for this account.
  $('#menuUsers').hidden = !canPage('users');
  // The two "Activity log" links live in index.html (the account menu and the
  // notifications footer), so they are hidden here rather than deleted - an id
  // on each would be two more ids to keep in step with the markup.
  const audit = canSeeActivity();
  $$('a[href="#/activity"]').forEach((a) => { a.hidden = !audit; });
  $('#menuSettings').hidden = !canPage('settings');   // your account lives there
  const menuAccess = $('#menuAccess');
  if (menuAccess) menuAccess.hidden = cap('users');
  renderNotifs();
  // Presence is per record, so it is repainted whenever the open order changes.
  paintPresence();

  renderNav();

  const meta = VIEWS[S.view] ? VIEWS[S.view] : VIEWS.dashboard;
  $('#pageTitle').textContent = meta.title;
  // Settings is one page with two audiences: the account you signed in with,
  // and the workspace. The static subtitle described the admin half to people
  // who only get the other one.
  const staffSettings = cap('settings') || cap('users');
  $('#pageSub').textContent = S.view === 'settings' && !staffSettings
    ? 'Your account, your password and the devices you are signed in on'
    : meta.sub;

  // While the pencil is on, what has been typed lives in the DOM and not in a
  // field. A repaint - the poll, a delta - must put it back, or a sentence dies
  // in the middle of the word somebody is typing.
  const draft = S.docEdit ? docInlineSnapshot() : null;

  const html = ({
    dashboard: viewDashboard,
    orders: viewOrders,
    design: viewDesign,
    purchase: () => viewDesk('purchase'),
    production: () => viewDesk('production'),
    qc: () => viewDesk('qc'),
    dispatchdesk: () => viewDesk('dispatch'),
    dispatch: viewDispatch,
    capacity: viewCapacity,
    users: viewUsers,
    settings: viewSettings,
    activity: viewActivity,
    sessions: viewSessions,
    customers: viewCustomers,
    statement: viewStatement,
    analytics: viewAnalytics,
    kit: viewKit,
    reports: viewReports,
    report: viewReport,
  })[S.view]();
  const viewEl = $('#view');
  // The view used to be torn down and rebuilt with a staggered "rise" animation
  // on every call, and render() is called by the poll, by every optimistic
  // write and by every mutation. So the whole screen faded up and shifted under
  // the pointer roughly every 20 seconds - the jumping the page was doing.
  //
  // The transition now belongs to navigation only: the hash that the person
  // actually clicked. A background refresh repaints without moving.
  const changedView = viewEl.dataset.view !== S.view;
  // patchHtml() compares against what this renderer last produced, NOT against
  // the live DOM.
  //
  // The obvious check is `viewEl.innerHTML !== html`, and it never matches: the
  // browser re-serialises what it parsed. `<path/>` comes back as
  // `<path></path>`, attribute quoting and whitespace normalise, and every call
  // therefore looks like a change. So the comparison has to be with the string
  // we wrote last time.
  //
  // It matters because innerHTML replaces every node even when the markup is
  // identical: the element with focus is destroyed, scroll inside it resets, and
  // the browser's hit-test cache is thrown away. render() runs on every poll
  // (~20s idle), on every optimistic write and on every mutation, so on an idle
  // tab this was rebuilding the whole screen every 20 seconds for nothing.
  //
  // Navigating is a deliberate move, so it writes clean. Everything else - the
  // poll, an optimistic write, a mutation - patches: only elements whose markup
  // actually differs are swapped, and whatever has focus is left alone.
  if (changedView) {
    viewEl.innerHTML = html;
    viewEl.__html = html;
  } else {
    patchHtml(viewEl, html);
  }
  viewEl.dataset.view = S.view;
  // The kit is a document rather than a screen: the shell hides the nav, the
  // topbar and the page furniture for it, so what prints is the sheet.
  document.body.dataset.view = S.view;
  if (changedView) {
    viewEl.classList.remove('enter');
    void viewEl.offsetWidth;
    viewEl.classList.add('enter');
  }

  healOverlays();
  paintDocMarks();
  docInlineRestore(draft);
  // A repaint throws the bar away, so the hint is written back into the new one.
  updateDocHint();
  // The counters are already correct in the markup; this only makes them arrive.
  // Walking onto a page starts them from zero; a repaint of the page already on
  // screen carries each card on from where it was.
  countUpNumbers(viewEl, changedView);
  // The search boxes are painted from their remembered query, so a background
  // repaint leaves the page exactly as filtered as the person left it.
  applySearches(viewEl);

  if (S.open) openDrawer(S.open, true);
}

/**
 * What colour an alert is - a claim about urgency, so it follows what the alert
 * asks of you rather than when it was written.
 *
 * Already broken is red. Work that has to be redone is red too: a file sent back
 * is not news, it is a job. Work that has just become yours, or is due today, is
 * amber. Everything else is information.
 *
 * Handoffs and sent-back files used to fall through to blue - the colour of
 * "nothing to do here" - so the two kinds of alert that most need a person read
 * like a newsletter.
 */
const ALERT_TONE = {
  overdue: 'red', file_sent_back: 'red',
  due_today: 'amber', handoff: 'amber',
  // A step nobody has taken. Amber, not red: nothing is late yet, but a drawing
  // with no name on it is the one thing the TL can still fix today.
  unclaimed: 'amber',
};
function alertTone(kind) { return ALERT_TONE[String(kind || '')] || 'blue'; }

/**
 * The headline figures, counted from the order book in front of us.
 *
 * The dashboard block is computed on the server for every order, and a delta
 * patches rows without re-summing it - so a tab could show "Active orders 1"
 * over an empty book, which is the one number a shop trusts before anything
 * else. These are the same rules the server uses (`dashboard()` in db.ts), run
 * over the rows the screen already has, so the tile can never disagree with the
 * list behind it. The server's block still supplies the stage board, the
 * attention list and the capacity plan.
 */
function liveKpis() {
  const server = (S.d && S.d.dashboard && S.d.dashboard.kpis) || {};
  const orders = (S.d && S.d.orders) || [];
  if (!orders.length) {
    // An empty book is zero, whatever a cached summary says.
    return { ...server, active: 0, red: 0, amber: 0, green: 0, overdue: 0, closed: 0, activeMt: 0, balanceMt: 0, sopAlerts: 0 };
  }
  const live = (o) => (o && o.live) || {};
  const active = orders.filter((o) => live(o).rag !== 'CLOSED' && o.status === 'open');
  const closed = orders.filter((o) => live(o).rag === 'CLOSED' || o.status === 'closed');
  const count = (rag) => active.filter((o) => live(o).rag === rag).length;
  const sum = (list, pick) => Math.round(list.reduce((t, o) => t + (Number(pick(o)) || 0), 0) * 10) / 10;
  return {
    ...server,
    active: active.length,
    closed: closed.length,
    red: count('RED'),
    amber: count('AMBER'),
    green: count('GREEN'),
    activeMt: sum(active, (o) => o.mt),
    balanceMt: sum(active, (o) => live(o).balanceMt),
    sopAlerts: active.filter((o) => live(o).sopFlag).length,
    overdue: active.filter((o) => Number(live(o).daysOverdue) > 0).length,
  };
}

function renderNotifs() {
  const list = $('#notifList');
  if (!list) return;
  const k = liveKpis();
  const attention = (S.d.dashboard.attention || []).slice(0, 6);
  const reqs = S.d.accessRequests || [];
  const pending = reqs.filter((r) => r.status === 'pending');
  const canDecide = cap('users');
  const parts = [];

  if (pending.length && canDecide) {
    parts.push(`<div class="pop-section">Access requests · ${pending.length}</div>`);
    parts.push(pending.map((r) => `<div class="notif-item blue static">
      <span class="n-dot"></span>
      <span>
        <span class="n-title">${esc(r.name || r.email || 'User')}</span>
        <span class="n-sub">${esc(reqAsk(r))}${r.note ? ' · ' + esc(r.note) : ''}</span>
        <span class="req-actions">
          <button class="btn primary small" data-act="req-approve" data-id="${esc(r.id)}">Approve</button>
          <button class="btn ghost small" data-act="req-deny" data-id="${esc(r.id)}">Deny</button>
        </span>
      </span>
    </div>`).join(''));
  } else if (pending.length) {
    parts.push('<div class="pop-section">Your request</div>');
    parts.push(pending.map((r) => `<div class="notif-item amber static">
      <span class="n-dot"></span>
      <span><span class="n-title">Waiting for approval</span>
      <span class="n-sub">${esc(reqAsk(r))} · sent ${fmt(String(r.created_at).slice(0, 10))}</span></span>
    </div>`).join(''));
  }

  // Work offered to you. A request is not a notification that fades: it sits here
  // until it is answered, because the step does not move until then.
  const asks = (S.d.stageRequests || []).filter((r) => r.to_sub === (S.d.me && S.d.me.sub));
  if (asks.length) {
    parts.push(`<div class="pop-section">Work requests · ${asks.length}</div>`);
    parts.push(asks.map((r) => {
      const meta = (S.d.meta.stages || []).find((s) => s.key === r.stage) || {};
      const line = r.kind === 'transfer'
        ? `${r.from_name || 'Someone'} wants to hand this over to you`
        : `${r.from_name || 'Someone'} asked you to take this step on`;
      return `<div class="notif-item amber static">
        <span class="n-dot"></span>
        <span><span class="n-title">${esc(r.order_id)} · ${esc(meta.label || r.stage)}</span>
        <span class="n-sub">${esc(line)}</span>
        <span class="req-actions">
          <button class="btn primary small" data-act="req-accept" data-id="${esc(r.id)}">Accept</button>
          <button class="btn ghost small" data-act="req-decline" data-id="${esc(r.id)}">Decline</button>
        </span></span>
      </div>`;
    }).join(''));
  }

  const me = S.d.me;
  const mine = [];
  for (const o of S.d.orders) {
    if (o.live.rag === 'CLOSED') continue;
    for (const key of Object.keys(o.asg || {})) {
      const who = o.asg[key];
      // Every name on the step counts, not just the first one written down.
      const onIt = (who && Array.isArray(who.all) ? who.all : who && who.sub ? [{ sub: who.sub }] : []);
      if (onIt.some((p) => p.sub === me.sub) && !(o.a || {})[key]) { mine.push({ o, key }); break; }
    }
  }
  if (mine.length) {
    parts.push(`<div class="pop-section">Your work · ${mine.length}</div>`);
    parts.push(mine.map(({ o, key }) => {
      const meta = (S.d.meta.stages || []).find((s) => s.key === key) || {};
      const due = o.live.plan ? o.live.plan[key] : null;
      const late = due ? Math.max(0, Math.round((Date.parse(S.d.today) - Date.parse(due)) / 86400000)) : 0;
      return `<button class="notif-item blue" data-act="open-order" data-id="${esc(o.id)}">
        <span class="n-dot"></span>
        <span><span class="n-title">${esc(o.customer || o.id)}</span>
        <span class="n-sub">${esc(meta.label || key)} · ${late > 0 ? late + ' day' + (late === 1 ? '' : 's') + ' late' : 'plan ' + fmt(due)}</span></span>
      </button>`;
    }).join(''));
  }
  const awaiting = cap('approve')
    ? S.d.orders.filter((o) => o.live.rag === 'CLOSED' && o.approval !== 'approved')
    : [];
  if (awaiting.length) {
    parts.push(`<div class="pop-section">Final approval · ${awaiting.length}</div>`);
    parts.push(awaiting.map((o) => `<div class="notif-item green static">
      <span class="n-dot"></span>
      <span><span class="n-title">${esc(o.customer || o.id)}</span>
      <span class="n-sub">Every department is done - sign off to close</span>
      <span class="req-actions">
        <button class="btn primary small" data-act="approve-order" data-id="${esc(o.id)}">Approve</button>
        <button class="btn ghost small" data-act="open-order" data-id="${esc(o.id)}">Open</button>
      </span></span>
    </div>`).join(''));
  }

  const escalated = S.d.escalations || [];
  if (escalated.length) {
    parts.push(`<div class="pop-section">Escalations · ${escalated.length}</div>`);
    parts.push(escalated.slice(0, 6).map((e) => `<button class="notif-item red" data-act="open-order" data-id="${esc(e.id)}">
      <span class="n-dot"></span>
      <span><span class="n-title">${esc(e.customer)} · ${esc(e.level)}</span>
      <span class="n-sub">${esc(e.stage)} · ${e.days} day${e.days === 1 ? '' : 's'} late${e.assignee ? ' · ' + esc(e.assignee) : ''}</span></span>
    </button>`).join(''));
  }

  // This person's own alerts first: overdue, due today, escalations. These are
  // the only rows that can be read/cleared, because they belong to one account.
  const alerts = (S.d.alerts || []).slice(0, 12);
  if (alerts.length) {
    const unread = alerts.filter((a) => a.unread).length;
    parts.push(`<div class="pop-section">Your alerts${unread ? ` · ${unread} new` : ''}</div>`);
    parts.push(alerts.map((a) => `<div class="notif-item ${alertTone(a.kind)} ${a.unread ? 'unread' : ''}">
      <span class="n-dot"></span>
      <span style="flex:1">
        <span class="n-title">${esc(a.title)}</span>
        <span class="n-sub">${esc(a.body)}</span>
        <span class="req-actions">
          ${a.order_id ? `<button class="btn ghost small" data-act="open-order" data-id="${esc(a.order_id)}">Open</button>` : ''}
          ${a.unread ? `<button class="btn ghost small" data-act="alert-read" data-id="${esc(a.id)}">Mark read</button>` : ''}
          <button class="icon-btn" data-act="alert-dismiss" data-id="${esc(a.id)}" title="Dismiss">×</button>
        </span>
      </span>
    </div>`).join(''));
  }

  // If a channel is switched on but the Worker has no key, say so here instead
  // of leaving the user wondering why nothing arrived.
  const failed = (S.d.notifications || []).filter((n) => n.status === 'failed').slice(0, 3);
  if (failed.length) {
    parts.push(`<div class="notif-item red">
      <span class="n-dot"></span>
      <span style="flex:1"><span class="n-title">${failed.length} message(s) could not be sent</span>
      <span class="n-sub">${esc(failed[0].error || 'Check the channel keys in Settings.')}</span>
      <span class="req-actions">
        <button class="btn ghost small" data-act="retry-alerts">Retry</button>
        <a class="btn ghost small" href="#/settings" data-act="close-panels">Settings</a>
      </span></span>
    </div>`);
  }

  parts.push('<div class="pop-section">Pipeline alerts</div>');
  parts.push(attention.length
    ? attention.map((a) => {
      const tone = a.daysOverdue > 0 || a.rag === 'RED' ? 'red' : 'amber';
      const sub = a.daysOverdue > 0
        ? `${a.daysOverdue} day${a.daysOverdue === 1 ? '' : 's'} overdue · ${a.stage}`
        : `Waiting on ${a.withWhom || a.stage}`;
      return `<button class="notif-item ${tone}" data-act="open-order" data-id="${esc(a.id)}">
        <span class="n-dot"></span>
        <span><span class="n-title">${esc(a.customer || a.id)}</span><span class="n-sub">${esc(sub)}</span></span>
      </button>`;
    }).join('')
    : '<div class="pop-empty">You are all caught up. No stage is past its planned date.</div>');

  list.innerHTML = parts.join('');
  const badge = $('#notifCount');
  // "New" means something addressed to you that you have not opened yet; the
  // derived pipeline rows are always visible but do not make the bell shout.
  const newAlerts = (S.d.alerts || []).filter((a) => a.unread).length;
  const total = newAlerts + (canDecide ? pending.length : 0);
  if (badge) { badge.textContent = total; badge.hidden = !total; }
  const sub = $('#notifSub');
  if (sub) {
    const bits = [];
    if (mine.length) bits.push(`${mine.length} task${mine.length === 1 ? '' : 's'} for you`);
    if (awaiting.length) bits.push(`${awaiting.length} to approve`);
    if (pending.length) bits.push(`${pending.length} request${pending.length === 1 ? '' : 's'}`);
    bits.push(`${k.overdue} stage${k.overdue === 1 ? '' : 's'} late`);
    sub.textContent = bits.join(' · ');
  }
}

function reqAsk(r) {
  // A mail switch travels through the same request table, so every list that
  // shows requests has to know how to say this one out loud.
  if (r.kind === 'mail') return 'Wants work email off';
  if (r.kind === 'mail-on') return 'Wants work email back on';
  const bits = [];
  if (r.ask_role) bits.push(roleLabel(r.ask_role));
  if (r.ask_dept) bits.push(r.ask_dept);
  return bits.length ? 'Wants ' + bits.join(' · ') : 'Requested access';
}

function renderNav() {
  // Every link is a page tick in Access control (`canPage`), so the sidebar is
  // exactly the list the admin handed this account - nothing is drawn that the
  // screen behind it would refuse to open.
  const items = [
    { id: 'dashboard' }, { id: 'orders' }, { id: 'design' }, { id: 'purchase' }, { id: 'production' },
    { id: 'qc' }, { id: 'dispatchdesk' }, { id: 'dispatch' }, { id: 'reports' }, { id: 'customers' },
    { id: 'capacity' }, { id: 'analytics' },
    { sep: 'Administration' },
    { id: 'users' },
    // Settings now opens on your own account, so it is not an admin screen any
    // more: the workspace cards inside it are what the matrix gates.
    { id: 'settings' },
    { id: 'activity' },
    { id: 'sessions' },
  ];
  // A group heading over an empty group is a menu with nothing under it.
  const sep = items.find((it) => it.sep);
  const adminShown = items.some((it) => !it.sep && it.id !== 'dashboard'
    && ['users', 'settings', 'activity', 'sessions'].includes(it.id) && canPage(it.id));
  if (sep) sep.hide = !adminShown;
  $('#nav').innerHTML = items.map((it) => {
    if (it.sep) return `<div class="nav-sep" ${it.hide ? 'hidden' : ''}>${esc(it.sep)}</div>`;
    const v = VIEWS[it.id];
    const show = canPage(it.id);
    // The Design desk carries the number of things waiting for this person on
    // it, so the floor does not have to open the page to find out there is one.
    const n = it.id === 'design' ? designBadge() : 0;
    const badge = n > 0 ? `<b class="nav-count" title="${n} waiting on the Design desk">${n > 99 ? '99+' : n}</b>` : '';
    return `<a href="#/${it.id}" class="${S.view === it.id ? 'active' : ''}" ${show ? '' : 'hidden'}>
      ${icon(v.icon)}<span class="lbl">${esc(v.title)}</span>${badge}</a>`;
  }).join('');
}

/**
 * The role, as the role really is.
 *
 * Owner used to be drawn as "Admin", on the reasoning that two words next to a
 * name was one word too many. It read as a lie: the account screen said Owner
 * and the chip beside the same person said Admin, so an admin checking their
 * own permissions could not tell which one they held. One name per role, and
 * every screen asks this function.
 */
function roleLabel(role) {
  const label = ({ owner: 'Owner', admin: 'Admin', manager: 'Manager', editor: 'Editor', viewer: 'Viewer' })[role] || String(role || 'Viewer');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function accessDefaultLabel(role) {
  return String(role || 'viewer').toLowerCase();
}

/* In a role *picker* the role keeps its own name too - Owner is a real role,
 * and the dropdown has to agree with the chip. */
function roleOptionLabel(role) {
  return roleLabel(role);
}

/**
 * People in the order the office reads a list: the owners first, then everybody
 * else, each group A to Z by name - the same order in Teams, in the users table
 * and in the workload table, so a person is in the same place on every screen.
 * Case is ignored, and a name with a number in it sorts like a person would read
 * it (`Ketan 2` after `Ketan 1`, not before it).
 */
function byOwnerThenName(a, b) {
  const ownerRank = (p) => (p && p.role === 'owner' ? 0 : 1);
  const rank = ownerRank(a) - ownerRank(b);
  if (rank) return rank;
  const nameOf = (p) => String((p && (p.name || p.email)) || '').trim();
  return nameOf(a).localeCompare(nameOf(b), 'en', { sensitivity: 'base', numeric: true });
}
function peopleSorted(list) {
  return [...(list || [])].sort(byOwnerThenName);
}


function greeting() {
  const me = (S.d && S.d.me) || {};
  const first = String(me.name || me.email || '').split(/[\s@.]/).filter(Boolean)[0] || 'there';
  const h = new Date().getHours();
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${esc(first)}`;
}

function ragBadge(rag) {
  const cls = rag === 'RED' ? 'red' : rag === 'AMBER' ? 'amber' : rag === 'GREEN' ? 'green' : 'grey';
  const label = ({ RED: 'Late', AMBER: 'At risk', GREEN: 'On track', CLOSED: 'Closed', 'NOT PLANNED': 'Not planned' })[rag] || rag;
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

/* ── the dispatch kit ────────────────────────────────────────────
 *
 * The paperwork that leaves with a lorry: what is in it, what the numbers are,
 * where it is going and who signed for it at each step. It is a document, so it
 * is drawn as one - white sheet, black type, four signature boxes - and it
 * prints to A4 from the browser rather than being assembled as a PDF on the
 * server: no dependency, no second copy of the same layout to keep in step, and
 * the person can still print it from the plant's laptop with no internet.
 *
 * It also refuses to flatter itself. If QC has not been cleared, the sheet says
 * so in the stage list instead of showing a clean document.
 */
function viewKit(orderId, dispatchId) {
  const kit = orderId ? { orderId, dispatchId } : (S.kit || {});
  const o = (S.d.orders || []).find((x) => x.id === kit.orderId);
  const d = (S.d.dispatches || []).find((x) => x.id === kit.dispatchId);
  if (!o || !d) {
    return `<div class="empty" style="padding:60px 12px">
      That dispatch is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/orders">Back to orders</a></div>
    </div>`;
  }
  const stages = (S.d.meta.stages || []);
  // The sheet can be cleared either way round: an inspector can tick the QC
  // stage, or fill the inspection sheet and leave the stage alone. What matters
  // on the lorry's paperwork is whether anybody actually looked, so the sheet's
  // own verdict counts - a red "QC not cleared" over twelve passing lines would
  // teach people to ignore the red line.
  const qs = o.qc || null;
  const sheetClear = !!(qs && qs.n > 0 && qs.fails === 0);
  const qcDone = (o.a && o.a.qc) || sheetClear;
  const qcAt = (o.a && o.a.qc) || (qs && qs.at) || null;
  const qcLabel = (key) => {
    const hit = QC_ITEMS.find(([k]) => k === key);
    return hit ? hit[1] : key;
  };
  const failedNames = qs && qs.fails ? qs.failed.map(qcLabel) : [];
  const qcVerdict = qs && qs.fails
    ? `<p class="kit-qc bad"><b>QC found ${qs.fails} failed line${qs.fails === 1 ? '' : 's'}</b> -
        ${esc(failedNames.join(', ') || 'see the inspection sheet')}. Do not load this batch until ${qs.fails === 1 ? 'it is' : 'they are'} cleared.
        <small>${esc(String(qs.by || 'Inspector'))}, ${fmt(String(qs.at).slice(0, 10))} · ${qs.n} line${qs.n === 1 ? '' : 's'} checked</small></p>`
    : qcDone
      ? `<p class="kit-qc ok"><b>QC cleared</b> - ${qs ? `${qs.n} line${qs.n === 1 ? '' : 's'} checked, no failures` : 'stage signed off on this order'}.${qcAt ? ` <small>${qs && qs.by ? esc(qs.by) + ', ' : ''}${fmt(String(qcAt).slice(0, 10))}</small>` : ''}</p>`
      : `<p class="kit-qc bad"><b>QC has not been cleared on this order.</b> Do not load until the inspection is signed off.</p>`;
  const line = (label, value) =>
    `<div class="kit-line"><span>${esc(label)}</span><b>${value}</b></div>`;
  const paper = (label, value) =>
    `<tr><th>${esc(label)}</th><td>${value ? esc(String(value)) : '<i>not recorded</i>'}</td></tr>`;

  const docNo = `KIT/${esc(o.id)}/${esc(String(d.batch || 'B-1').replace(/[^A-Za-z0-9-]/g, '').toUpperCase())}`;
  const stageRows = stages.map((m) => {
    const at = (o.a && o.a[m.key]) || (m.key === 'qc' && sheetClear ? qcAt : null);
    return `<li class="${at ? 'done' : ''}">
      <span class="kit-dot"></span>
      <span>${esc(m.label || m.key)}</span>
      <b>${at ? fmt(String(at).slice(0, 10)) : 'pending'}</b></li>`;
  }).join('');

  return `<div class="kit">
    <div class="kit-bar">
      <a class="btn ghost small" href="#/orders" data-act="kit-back" data-id="${esc(o.id)}">← Back to the order</a>
      <span class="hint">A4 · print, or save as PDF from the print dialog</span>
      <button class="btn primary small" data-act="kit-print">Print</button>
    </div>

    <div class="kit-sheet">
      <header class="kit-head">
        <div class="kit-brand">
          <span class="kit-mark">ARS</span>
          <div><b>ARS Solartech</b><small>Solar mounting structures</small></div>
        </div>
        <div class="kit-title">
          <h1>Dispatch note</h1>
          <p>Packing list &amp; delivery challan</p>
          <span class="kit-no">${docNo}</span>
        </div>
      </header>

      <div class="kit-strip">
        <div><span>Order</span><b>${esc(o.id)}</b></div>
        <div><span>Batch</span><b>${esc(d.batch || 'B-1')}</b></div>
        <div><span>Quantity</span><b>${n1(d.qty)} MT</b></div>
        <div><span>Dispatched</span><b>${fmt(d.adate || d.pdate)}</b></div>
      </div>

      <section class="kit-two">
        <div>
          <h2>Deliver to</h2>
          ${line('Customer', esc(o.customer || '-'))}
          ${line('Project / site', esc(o.project || '-'))}
          ${line('Structure', esc(o.structure_type || '-'))}
          ${line('Customer due', fmt(o.due_date))}
        </div>
        <div>
          <h2>Consignment</h2>
          ${line('Vehicle', esc(d.vehicle || '-'))}
          ${line('Transporter', esc(d.transporter || '-'))}
          ${line('Planned', fmt(d.pdate))}
          ${line('Actual', fmt(d.adate))}
        </div>
      </section>

      <section>
        <h2>Paperwork</h2>
        <table class="kit-table"><tbody>
          ${paper('Invoice number', d.invoice)}
          ${paper('E-way bill', d.eway)}
          ${paper('LR / docket', d.lr)}
          ${paper('QC reference', d.qc_ref)}
        </tbody></table>
      </section>

      <section>
        <h2>Order status at dispatch</h2>
        <ul class="kit-stages">${stageRows}</ul>
        ${stages.some((m) => m.key === 'qc') ? qcVerdict : ''}
        ${d.remarks ? `<p class="kit-note"><b>Remarks</b> ${esc(d.remarks)}</p>` : ''}
      </section>

      <section class="kit-sign">
        <div><span>Despatched by</span><i></i><small>name &amp; date</small></div>
        <div><span>QC cleared by</span><i></i><small>name &amp; date</small></div>
        <div><span>Loaded by</span><i></i><small>name &amp; date</small></div>
        <div><span>Received by</span><i></i><small>customer, stamp &amp; date</small></div>
      </section>

      <footer class="kit-foot">
        Generated from ARS OMS on ${esc(stampLong(new Date().toISOString()))} · ${esc(o.id)} · ${esc(String(d.id))}
        <br />Figures are the ones on the order at the moment this sheet was printed.
      </footer>
    </div>
  </div>`;
}

/* ── dashboard ─────────────────────────────────────────────── */
/**
 * "kaun kya karega, kitne din mein" - one line per live order: the step it is
 * stuck on, whose desk it is on, and how long is left. Sorted with the most
 * overdue first, because that is the order people actually work in.
 */
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function todayBoard() {
  const me = S.d.me || {};
  const mine = S.todayScope === 'mine';
  const everyone = (S.d.orders || [])
    .filter((o) => o.live.rag !== 'CLOSED')
    .map((o) => {
      const meta = S.d.meta.stages.find((m) => m.key !== 'ps' && !(o.a || {})[m.key]);
      const asg = (o.asg || {})[meta?.key] || {};
      const d = o.live.daysLeft;
      // "Mine" is two things: the step whose name is on me, and the step that
      // belongs to my department - which is what a person means by "my work".
      const isMine = (asg.name && same(asg.name, me.name)) || (meta && same(meta.dept, me.dept));
      return { o, stageKey: meta?.key, who: asg.name || '', d, isMine: !!isMine };
    })
    .sort((a, b) => (a.d ?? 9999) - (b.d ?? 9999));
  const rows = mine ? everyone.filter((r) => r.isMine) : everyone;

  const scopeSwitch = `<span class="scope-switch">
      <button type="button" class="scope-btn${mine ? '' : ' on'}" data-act="today-scope" data-scope="all">Everyone</button>
      <button type="button" class="scope-btn${mine ? ' on' : ''}" data-act="today-scope" data-scope="mine">Mine</button>
    </span>`;

  if (!everyone.length) {
    return `<div class="card" style="margin-top:14px"><div class="empty">Nothing is live right now. A new order will show up here with its first step and deadline.</div></div>`;
  }
  if (!rows.length) {
    return `<div class="card" style="margin-top:14px">
      <div class="card-head">
        <div class="lead"><span class="head-ico grey">${icon('clock')}</span>
          <div><p class="h-eyebrow">Today</p><h3>Who does what next</h3></div></div>
        ${scopeSwitch}
      </div>
      <div class="empty">Nothing of yours is next - the ${everyone.length} live step${everyone.length === 1 ? '' : 's'} below belong${everyone.length === 1 ? 's' : ''} to other departments.
        <button type="button" class="btn ghost small" data-act="today-scope" data-scope="all" style="margin-top:10px">Show everyone</button></div>
    </div>`;
  }

  return `<div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('clock')}</span>
        <div><p class="h-eyebrow">Today</p><h3>Who does what next</h3></div>
      </div>
      <div class="inline">
        <span class="hint">${rows.filter((r) => (r.d ?? 0) < 0).length} late · ${rows.filter((r) => r.d === 0).length} due today</span>
        ${scopeSwitch}
      </div>
    </div>
    <div class="today-list">
      ${rows.slice(0, 8).map(({ o, stageKey, who, d }) => {
        const meta = S.d.meta.stages.find((m) => m.key === stageKey) || { actual: o.live.stage, dept: o.live.dept };
        const lab = meta.key === 'sal' ? 'Order handed over' : meta.actual;
        return `<button class="today-row" type="button" data-act="open-order" data-id="${esc(o.id)}">
          <span class="t-when ${d < 0 ? 'late' : d === 0 ? 'today' : ''}">${
            d === null || d === undefined ? '-' : d < 0 ? `${Math.abs(d)}d late` : d === 0 ? 'today' : `${d}d left`}</span>
          <span class="t-main">
            <span class="t-title">${esc(o.customer || o.id)} <span class="mono t-id">${esc(o.id)}</span></span>
            <span class="t-sub">${esc(lab)} · ${esc(meta.dept)}${who ? ' · ' + esc(who) : ' · unassigned'}</span>
          </span>
          ${ragBadge(o.live.rag)}
        </button>`;
      }).join('')}
    </div>
    ${rows.length > 8 ? `<p class="sub-line" style="margin:6px 18px 14px">Showing the 8 most urgent of ${rows.length}. Open Orders for the rest.</p>` : ''}
  </div>`;
}

function viewDashboard() {
  const d = S.d;
  // Counted here, from the rows, so the tile and the table tell one story.
  const k = liveKpis();
  const cap8 = d.dashboard.capacity.slice(0, 8);
  const stages = d.dashboard.byStage;
  const attention = d.dashboard.attention;

  const top = stages.reduce((a, b) => (b.count > a.count ? b : a), stages[0] || { count: 0, stage: '-' });
  const peak = Math.max(1, ...stages.map((s) => s.count));
  // Each figure carries where it is counted from, because a number with no way
  // to the rows behind it is a number to write on paper.
  const heroStats = [
    ['Open orders', k.active, 0, '', 'hero-open', { view: 'orders', status: 'open' }],
    ['Balance', k.balanceMt, 1, ' MT', 'hero-balance', { view: 'orders', status: 'open' }],
    ['Late stages', k.overdue, 0, '', 'hero-late', { view: 'orders', status: 'open', late: true }],
  ];

  return `
  <section class="hero">
    <div class="hero-copy">
      <p class="h-eyebrow">Operations control tower</p>
      <h2 class="h-title">${greeting()}</h2>
      <p class="h-sub">${k.active} live order${k.active === 1 ? '' : 's'} · bottleneck at <strong>${esc(top.stage || '-')}</strong> · ${n1(k.balanceMt)} MT still to dispatch</p>
    </div>
    <div class="h-stats">
      ${heroStats.map(([l, v, dec, suffix, key, go]) => {
        const inner = `<span>${esc(l)}</span><strong${countAttrs(v, dec, key, suffix)}>${countLabel(v, dec, suffix)}</strong>`;
        return go
          ? `<button type="button" class="h-stat h-go" data-act="kpi-go" data-go="${esc(JSON.stringify(go))}"
              title="Show ${esc(l)}">${inner}</button>`
          : `<div class="h-stat">${inner}</div>`;
      }).join('')}
    </div>
  </section>

  <div class="grid cols-4">
    ${kpiTile('Active orders', k.active, `${n1(k.activeMt)} MT in the pipeline`, 'accent', 'open orders',
      { view: 'orders', status: 'open' })}
    ${kpiTile('Late', k.red, 'forecast misses the due date', 'red', 'past due',
      { view: 'orders', status: 'open', rag: 'RED' })}
    ${kpiTile('Delayed', k.overdue, 'stages past their planned date', 'amber', 'past plan',
      { view: 'orders', status: 'open', late: true })}
    ${kpiTile('On track', k.green, `${k.closed} dispatched / closed`, 'green', 'on schedule',
      { view: 'orders', status: 'open', rag: 'GREEN' })}
  </div>

  ${todayBoard()}

  <div class="card" style="margin-top:14px">
      <div class="card-head">
        <div class="lead">
          <span class="head-ico grey">${icon('chart')}</span>
          <div><p class="h-eyebrow">Flow</p><h3>Pipeline by department</h3></div>
        </div>
        <span class="hint">${k.active} active · bottleneck: ${esc(top.stage || '-')}</span>
      </div>
      <div class="flow">
        ${stages.map((s) => {
          const w = clampPct((s.count / peak) * 100);
          return `<button class="flow-node ${s.count ? 'active' : ''}" type="button" data-act="open-stage" data-stage="${s.no}" title="Show ${esc(s.stage)} orders">
            <span class="fn-top"><span class="fn-no">${s.no}</span><span class="fn-count">${s.count}</span></span>
            <span class="fn-name">${esc(s.stage)}</span>
            <span class="fn-dept">${esc(s.dept)}</span>
            <span class="fn-bar"><i style="width:${w}%"></i></span>
            <span class="fn-mt">${n1(s.mt)} MT${s.head ? ' · ' + esc(s.head) : ''}</span>
          </button>`;
        }).join('')}
      </div>
  </div>

  <div class="card" style="margin-top:14px">
      <div class="card-head">
        <div class="lead">
          <span class="head-ico grey">${icon('clock')}</span>
          <div><p class="h-eyebrow">Attention</p><h3>Needs attention</h3></div>
        </div>
        <span class="hint">${k.sopAlerts} SOP flag${k.sopAlerts === 1 ? '' : 's'}</span>
      </div>
      ${attention.length ? `
      <div class="risk-list">
        ${attention.map((a) => `
          <div class="risk-row ${a.daysOverdue > 0 || a.rag === 'RED' ? 'bad' : 'warn'}" data-act="open-order" data-id="${esc(a.id)}" title="${esc(a.id)} · ${esc(a.stage)}">
            <span class="rail"></span>
            <span class="risk-main">
              <span class="risk-name">${esc(a.customer || a.id)}</span>
              <span class="risk-meta">${esc(a.stage)}${a.withWhom ? ' · ' + esc(a.withWhom) : ''}</span>
            </span>
            <span class="risk-end">
              ${a.daysOverdue > 0 ? `<b class="risk-days">+${a.daysOverdue}d</b>` : ragBadge(a.rag)}
              <small>${fmt(a.forecast)}</small>
            </span>
          </div>`).join('')}
      </div>` : `<div class="empty">Nothing is late. Every stage is inside its planned date.</div>`}
  </div>

  <div class="card tight" style="margin-top:14px">
      <div class="card-head"><div class="lead"><span class="head-ico">${icon('box')}</span><div><p class="h-eyebrow">Shortcuts</p><h3>Quick actions</h3></div></div></div>
      <div class="action-grid">
        <button class="action-tile" data-act="new-order" ${cap('order') ? '' : 'disabled'}>
          <span class="ai">${icon('box')}</span><span><strong>New order</strong><small>From a customer PO</small></span>
        </button>
        <button class="action-tile" data-act="new-dispatch" ${cap('disp') ? '' : 'disabled'}>
          <span class="ai">${icon('truck')}</span><span><strong>Dispatch entry</strong><small>Batch, vehicle, invoice</small></span>
        </button>
        <button class="action-tile" data-act="import">
          <span class="ai">${icon('upload')}</span><span><strong>Import sheet</strong><small>Excel, Word, PDF or CSV</small></span>
        </button>
        <button class="action-tile" data-act="export">
          <span class="ai">${icon('clock')}</span><span><strong>Export</strong><small>Orders + dispatches</small></span>
        </button>
      </div>
      <p class="sub-line" style="margin-top:12px">Balance to dispatch: <strong style="color:var(--text)">${n1(k.balanceMt)} MT</strong> across ${k.active} open orders.</p>
  </div>

  <div class="card" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('chart')}</span>
        <div><p class="h-eyebrow">Load</p><h3>Capacity · next 8 weeks</h3></div>
      </div>
      <a class="btn ghost small" href="#/capacity">Open plan</a>
    </div>
    <div class="week-grid">
      ${cap8.map((w) => capTile(w)).join('')}
    </div>
  </div>`;
}

/* A number that the page can count up to.
 *
 * The figure is written into the markup, not into the animation, so a tab that
 * never runs a frame (background, reduced motion, an old browser) shows the real
 * number and not a zero. The rise from zero is paint only.
 *
 * The attributes go on the element that already holds the figure. Wrapping the
 * number in a span would pick up the unit styles - ".k-value span" and
 * ".h-stat span" are small grey labels - and a 32px count would arrive at 12px.
 */
function countAttrs(value, dec = 0, key = '', suffix = '') {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  const decAttr = dec ? ` data-count-dec="${dec}"` : '';
  const keyAttr = key ? ` data-count-key="${esc(key)}"` : '';
  const suffixAttr = suffix ? ` data-count-suffix="${esc(suffix)}"` : '';
  return ` data-count="${num}"${decAttr}${keyAttr}${suffixAttr}`;
}

function countText(value, dec) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return dec ? num.toFixed(dec) : String(Math.round(num));
}

/* What the element says when it is not moving: the figure, and the unit. */
function countLabel(value, dec = 0, suffix = '') {
  const num = Number(value);
  if (!Number.isFinite(num)) return `${esc(String(value))}${esc(suffix)}`;
  return `${countText(num, dec)}${esc(suffix)}`;
}

const COUNTED = new Map();

/* Rise from zero, once, when a card appears - and from the old figure to the new
 * one when a live update changes it. Eased so the last numbers land softly.
 *
 * `restart` is the difference between walking onto a screen and a background
 * refresh of the one you are already on. Walking onto a page is a fresh look at
 * the numbers, so they rise from zero; a poll or a delta is the same card
 * changing, so it rises from the figure it was showing. Without the flag the
 * second visit to a page showed every figure already finished, because the map
 * below remembered the first visit - which read as the animation being broken.
 */
function countUpNumbers(root, restart = false) {
  if (!root || !root.querySelectorAll) return;
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  for (const el of root.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count);
    if (!Number.isFinite(to)) continue;
    const dec = Number(el.dataset.countDec || 0) || 0;
    const suffix = el.dataset.countSuffix || '';
    const key = el.dataset.countKey || el.textContent;
    const shown = restart ? 0 : (COUNTED.has(key) ? COUNTED.get(key) : 0);
    COUNTED.set(key, to);
    if (calm || !raf || shown === to) {
      el.textContent = countText(to, dec) + suffix;
      continue;
    }
    const duration = 1000;
    let start = null;
    const tick = (now) => {
      if (!el.isConnected) return;
      const stamp = typeof now === 'number' ? now : Date.now();
      if (start === null) start = stamp;
      const t = Math.min(1, Math.max(0, (stamp - start) / duration));
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = countText(shown + (to - shown) * eased, dec) + suffix;
      if (t < 1) raf(tick);
      else el.textContent = countText(to, dec) + suffix;
    };
    el.textContent = countText(shown, dec) + suffix;
    raf(tick);
    // A background tab may never paint a frame. The figure is still the figure.
    setTimeout(() => { if (el.isConnected) el.textContent = countText(to, dec) + suffix; }, duration + 400);
  }
}

/**
 * A figure, and where the figures behind it live.
 *
 * `go` is `{ view, status, rag, stage, late }` - the filters the destination
 * should open with. A tile with a destination is a button, because a card that
 * says "Late 4" over a list nobody can reach is a number to write on paper. A
 * tile that is a total with no list behind it stays a card: a fake button is
 * worse than a plain one.
 */
function kpiTile(label, value, foot, tone, hint, go) {
  // A figure counts even when it arrives with its unit beside it: "12 MT" rises
  // as 12 with the unit standing still, and "12.5" keeps its half instead of
  // rounding to 13. What is written straight through is a figure the app has
  // already formatted with its unit attached - "97%", "3.4MT" - and a word like
  // "Active": the counter goes on a number, never on somebody's label.
  const raw = value === null || value === undefined ? '' : String(value).trim();
  const big = raw.match(/^(-?\d+(?:\.\d+)?)\s+([A-Za-z%][A-Za-z%]*)$/);
  const plain = raw.match(/^(-?\d+(?:\.\d+)?)$/);
  const figure = big ? big[1] : (plain ? plain[1] : null);
  const num = figure === null ? NaN : Number(figure);
  const unit = big ? ` ${big[2]}` : '';
  const dec = figure && figure.includes('.') ? figure.split('.')[1].length : 0;
  const numeric = Number.isFinite(num);
  const tile = `<div class="card kpi ${tone}">
    <div class="k-top"><span class="k-label">${esc(label)}</span><span class="k-dot"></span></div>
    <div class="k-value"${numeric ? countAttrs(num, dec, label, unit) : ''}>${numeric ? countLabel(num, dec, unit) : esc(raw)}</div>
    <div class="k-foot">${esc(foot)}</div>
    ${hint ? `<span class="k-tag">${esc(hint)}</span>` : ''}
  </div>`;
  if (!go) return tile;
  return `<button type="button" class="kpi-go" data-act="kpi-go" data-go="${esc(JSON.stringify(go))}"
    title="Show ${esc(label)}">${tile}</button>`;
}

/**
 * Take a card's destination: set the filters first, then change the page, so the
 * list is drawn with them the first time and never flashes the whole book.
 */
function goWhere(go) {
  if (!go || !go.view) return;
  if (go.view === 'orders') {
    S.status = go.status || 'open';
    S.rag = go.rag || 'all';
    S.stage = go.stage || 'all';
    // "Delayed" means a step past its planned date, which is not the same
    // question as the rag colour: one is the forecast, the other is today.
    S.lateStep = !!go.late;
    S.q = '';
  }
  location.hash = '#/' + go.view;
  render();
}

function actionLabel(a) {
  return ({
    order: 'Orders', ovr: 'Overrides', settings: 'Settings', users: 'Users', delete: 'Delete',
    sal: 'Sales handover', des: 'Design done', apr: 'Approval', mat: 'Materials', ps: 'Production start', pf: 'Production done',
    qc: 'QC', dsp: 'Dispatch ready', disp: 'Dispatch log',
  })[a] || a;
}

function capTile(w) {
  const pct = clampPct(w.utilisation * 100);
  const cls = w.status === 'OVERLOADED' ? 'over' : w.status === 'HIGH' ? 'warn' : '';
  return `<div class="week-tile ${cls}" title="${fmt(w.start)} - ${fmt(w.end)} · ${pct}% utilised">
    <span class="wk">${fmt(w.start).replace(/ \d{2}$/, '')}</span>
    <b>${pct}%</b>
    <div class="wt-bar"><i style="width:${pct}%"></i></div>
    <em>${n1(w.loadMt)}/${n1(w.capacityMt)} MT</em>
  </div>`;
}

/**
 * How well a line of text answers what is in the search box.
 *
 * The box is used like a search engine, not like a filter: one letter must
 * already show every name that starts with it, and words may be typed in any
 * order. The score is what keeps the closest match on top - "r" puts Rohan and
 * Rushikesh first instead of whatever row happened to be newest.
 */
function matchScore(text, q) {
  const s = String(text || '').toLowerCase().trim();
  const needle = String(q || '').toLowerCase().trim();
  if (!needle) return 1;
  if (!s) return 0;
  if (s === needle) return 100;
  if (s.startsWith(needle)) return 85;
  const words = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.some((w) => w.startsWith(needle))) return 70;
  if (words.map((w) => w[0]).join('').startsWith(needle)) return 55;
  if (s.includes(needle)) return 40;
  const parts = needle.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => s.includes(p))) return 25;
  return 0;
}

/* ── orders ────────────────────────────────────────────────── */
function filteredOrders() {
  const q = S.q.trim().toLowerCase();
  return S.d.orders.filter((o) => {
    if (S.status !== 'all' && (o.status || 'open') !== S.status) return false;
    if (S.rag !== 'all' && o.live.rag !== S.rag) return false;
    if (S.stage !== 'all' && String(o.live.stageNo) !== S.stage) return false;
    // A step that is past its planned date. Not the rag colour - that is the
    // forecast - so it is its own switch, and the dashboard's Delayed card is
    // the way in.
    if (S.lateStep && !(Number((o.live || {}).daysOverdue) > 0)) return false;
    if (!q) return true;
    return [o.id, o.ref, o.customer, o.project, o.sales_owner, o.remarks].filter(Boolean).join(' ').toLowerCase().includes(q);
  });
}

function viewOrders() {
  const rows = filteredOrders();
  // An empty table means two different things, and the old line said the same
  // sentence for both: "no orders match this filter" over a book that has one
  // order looked exactly like an empty book - which is how "dashboard me 1 aur
  // orders me 0" became a mystery.
  const total = (S.d.orders || []).length;
  const emptyMsg = total === 0
    ? 'No orders yet. Import a PO or press New order.'
    : `No orders match this filter - ${total} order${total === 1 ? '' : 's'} in the book.`;
  const open = rows.filter((o) => o.live.rag !== 'CLOSED');
  const mt = open.reduce((s, o) => s + (o.mt || 0), 0);

  return `
  <div class="ob-tool">
    <label class="ob-search">
      ${icon('search')}
      <input class="search" id="q" placeholder="Search customer, project, order no…" value="${esc(S.q)}" />
    </label>
    <select id="fStatus" class="ob-sel">
      ${opt('all', 'All status', S.status)}${opt('open', 'Open', S.status)}${opt('closed', 'Closed', S.status)}${opt('cancelled', 'Cancelled', S.status)}
    </select>
    <select id="fRag" class="ob-sel">
      ${opt('all', 'Any timeline', S.rag)}${opt('RED', 'Late', S.rag)}${opt('AMBER', 'At risk', S.rag)}${opt('GREEN', 'On track', S.rag)}${opt('CLOSED', 'Closed', S.rag)}
    </select>
    <select id="fStage" class="ob-sel">
      ${opt('all', 'Any stage', S.stage)}
      ${S.d.meta.stages.filter((s, i, a) => a.findIndex((x) => x.no === s.no) === i)
        .map((s) => opt(String(s.no), (s.no === 0 ? '0 · ' : s.no + ' · ') + (s.label || s.actual || ''), S.stage)).join('')}
    </select>
    <button type="button" class="ob-chip${S.lateStep ? ' on' : ''}" data-act="ord-late-step"
      aria-pressed="${S.lateStep ? 'true' : 'false'}"
      title="${S.lateStep ? 'Show every step again' : 'Only orders whose live step is past its planned date'}">
      ${icon('clock')} Late step${S.lateStep ? ` <b>${rows.length}</b>` : ''}
    </button>
    <span class="pill ob-shown">${rows.length} shown</span>
    ${S.picked.size ? `<div class="bulk-bar">
      <b>${S.picked.size}</b> selected
      <select id="bulkAction">
        <option value="">Bulk action…</option>
        <option value="status:open">Reopen</option>
        <option value="status:closed">Mark closed</option>
        <option value="status:cancelled">Mark cancelled</option>
        <option value="priority:Urgent">Priority → Urgent</option>
        <option value="priority:High">Priority → High</option>
        <option value="tag:urgent">Tag → urgent</option>
        <option value="tag:hold">Tag → hold</option>
        ${cap('delete') ? '<option value="delete">Delete selected</option>' : ''}
      </select>
      <button class="btn ghost small" data-act="bulk-clear">Clear</button>
    </div>` : ''}
    <span class="ob-gap"></span>
    <button class="btn accept small" data-act="import" title="Read an order sheet into the book">${icon('upload')} Import order</button>
    <button class="btn amber small" data-act="new-order" ${cap('order') ? '' : 'disabled'}>+ New order</button>
  </div>

  ${viewChips()}
  <div class="card flush order-book">
    <div class="card-head ob-head">
      <div class="lead">
        <span class="head-ico">${icon('box')}</span>
        <div>
          <p class="h-eyebrow">Order book</p>
          <h3>${rows.length} order${rows.length === 1 ? '' : 's'}</h3>
        </div>
      </div>
      <div class="strip">
        <span class="stat"><b>${n1(mt)}</b>MT to dispatch</span>
        <span class="stat"><b>${open.length}</b>open</span>
        <span class="stat late"><b>${rows.filter((o) => o.live.rag === 'RED').length}</b>late</span>
      </div>
    </div>
    <div class="table-wrap">
      <table class="rows-as-cards">
        <thead><tr>
          <th class="pick"><input type="checkbox" id="pickAll" ${rows.length && rows.every((o) => S.picked.has(o.id)) ? 'checked' : ''} title="Select all shown" /></th>
          <th>Order</th><th>Customer / project</th><th class="num">MT</th><th>Confirmed</th><th>Due</th>
          <th>With whom</th><th>Forecast dispatch</th><th class="num">Buffer</th><th>Progress</th><th>Status</th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map(orderRow).join('') : `<tr><td colspan="11" class="empty">${esc(emptyMsg)}${
            total ? ' <button type="button" class="link-btn small" data-act="orders-clear">Show everything</button>' : ''}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

function opt(value, label, current) {
  return `<option value="${esc(value)}" ${String(current) === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
}

function bufferCell(o) {
  if (o.live.rag === 'CLOSED') return '<span class="badge green">Closed</span>';
  const b = o.live.bufferDays;
  if (b === null) return '<span class="sub-line">-</span>';
  if (b < 0) return `<span class="badge red">${b}d</span>`;
  if (b < (S.d.settings.tight || 3)) return `<span class="badge amber">${b}d</span>`;
  return `<span class="badge green">${b}d</span>`;
}

function stageDots(o) {
  // 8 milestones: sales handover, then the seven steps through dispatch.
  const TOTAL = 8;
  const done = Math.round((o.live.progress / 100) * TOTAL);
  return `<span class="dots" title="${done} of ${TOTAL} milestones done">${
    Array.from({ length: TOTAL }, (_, i) => `<i class="${i < done ? 'on' : i === done && o.live.stageNo <= 7 ? 'now' : ''}"></i>`).join('')
  }</span>`;
}

/**
 * "kitne din bache" - the one number everyone asks for. Positive counts down,
 * zero is today, negative is already late, and a closed order says nothing.
 */
/**
 * "kon order liya" - the person who took the order, which is a Sales fact and
 * not the same thing as whoever happens to be holding the next stage.
 */
function salesOwnerCell(o) {
  const who = o.sales_owner || (o.created_by ? (S.d.users || []).find((u) => u.sub === o.created_by)?.name : '');
  return who ? `<span class="cust">${esc(who)}</span><small class="sub-line">took the order</small>` : '<span class="sub-line">not recorded</span>';
}

function daysLeftChip(o) {
  if (o.live.rag === 'CLOSED') return '';
  const d = o.live.daysLeft;
  if (d === null || d === undefined) return '';
  if (d < 0) return `<small class="dleft late">${Math.abs(d)}d late</small>`;
  if (d === 0) return '<small class="dleft today">due today</small>';
  if (d === 1) return '<small class="dleft">1 day left</small>';
  return `<small class="dleft">${d} days left</small>`;
}

/**
 * "Production late" - the one tag the CRM works out for itself.
 *
 * A stage that has not happened by the day it was planned to finish is not a
 * colour on a dashboard; it is the thing the shop asks about on the phone. So
 * it gets a name and it is derived, never typed: production is late when its
 * planned finish is behind today and the "Production done" row is still empty.
 * Nothing is stored, so nothing can go stale, and once Production is marked
 * done the tag is gone without anybody remembering to remove it.
 */
/**
 * The paperwork on a dispatch, in the place people look for it.
 *
 * Invoice, e-way bill and LR were already saved and then never shown: the
 * drawer printed the invoice inside a sentence and dropped the other two, so
 * "what is the e-way number?" meant opening the entry again - or the CSV.
 * Each one is a chip, and a chip only exists when there is a number in it,
 * because "E-way -" on every row is noise, not information.
 */
/**
 * Where this lorry got to - and the one button that makes it true.
 *
 * "Dispatched" is a departure. The customer's question is delivery, and the only
 * honest answer is a name and a date. The chip carries both; the control beside
 * it records them.
 */
function shipStateHtml(x) {
  const pod = x.pod_date || '';
  const by = x.pod_by || '';
  const left = x.adate || '';
  const today = (S.d && S.d.today) || '';
  const daysOut = left && today ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${left}T00:00:00Z`)) / 86400000) : 0;
  if (pod) {
    return `<span class="pod-chip done" title="Delivered${x.pod_no ? ' · POD ' + esc(x.pod_no) : ''}">
      ${icon('check')}<span>Delivered${by ? ' · ' + esc(by) : ''}${x.pod_date ? ' · ' + fmt(x.pod_date) : ''}</span></span>`;
  }
  if (!left) return '';
  return `<span class="pod-chip wait">
      ${icon('clock')}<span>In transit${daysOut > 0 ? ` · ${daysOut}d out` : ''}</span></span>
    ${cap('disp') ? `<button type="button" class="btn ghost small pod-btn" data-act="pod-open" data-id="${esc(x.id)}"
      title="Record who signed for this load">${icon('pencil')}<span>Signed?</span></button>` : ''}`;
}

/**
 * The manifest of one lorry, with its balance.
 *
 * On an order with a sheet, every row says what was ordered, what has gone and
 * what is left - which is the only way to answer "how much of this is still with
 * you" without walking to the yard.
 */
function shipManifestHtml(dispatchId) {
  const lines = shipLinesOf(dispatchId);
  if (!lines.length) {
    return `<div class="empty" style="padding:16px 10px">
      <span>No packing list on this lorry.</span>
      ${cap('disp') ? `<button class="btn small ghost" data-act="ship-edit" data-id="${esc(dispatchId)}" style="margin-top:8px">${icon('box')} Add the pieces</button>` : ''}
    </div>`;
  }
  const pieces = lines.filter((l) => (l.unit || 'Nos') === 'Nos')
    .reduce((n, l) => n + (Number(l.qty) || 0), 0);
  return `<div class="ship-list">
    ${lines.map((l) => `<div class="ship-row">
      <span class="ship-part"><b>${esc(l.component)}</b>${l.section ? `<small>${esc(l.section)}</small>` : ''}</span>
      <span class="ship-qty num">${n1(l.qty)} ${esc(l.unit || 'Nos')}</span>
    </div>`).join('')}
    <div class="ship-foot"><span>Total</span><b>${pieces} Nos</b></div>
    ${cap('disp') ? `<button class="btn ghost small" data-act="ship-edit" data-id="${esc(dispatchId)}">${icon('pencil')} Edit pieces</button>` : ''}
  </div>`;
}

function dispPapers(x) {
  const chips = [
    ['Invoice', x.invoice],
    ['E-way', x.eway],
    ['LR', x.lr],
    ['QC', x.qc_ref],
  ].filter(([, v]) => v && String(v).trim());
  if (!chips.length) return '';
  return `<span class="disp-papers">${chips.map(([label, v]) =>
    `<span class="disp-paper"><i>${esc(label)}</i>${esc(String(v).trim())}</span>`).join('')}</span>`;
}

function lateProduction(o) {
  const plan = (o.live && o.live.plan) || {};
  const due = plan.pf;
  if (!due) return null;
  if ((o.a && o.a.pf) || (o.live && o.live.rag === 'CLOSED')) return null;
  const days = daysBetween(due, S.d.today || new Date().toISOString().slice(0, 10));
  if (!Number.isFinite(days) || days <= 0) return null;
  return { due, days };
}

/** The tag itself, wherever the order is drawn. `title` carries the promise. */
function lateProductionTag(o, size) {
  const late = lateProduction(o);
  if (!late) return '';
  const what = late.days === 1 ? '1 day' : `${late.days} days`;
  return `<span class="late-production-tag${size ? ' ' + size : ''}" title="Production was planned to finish ${esc(late.due)} - ${what} ago">`
    + `<i></i>Production late<small>${late.days}d</small></span>`;
}

/* What the office calls this order.
 *
 * Our own id (ARS-2627-001) is the one in every link, report and Drive folder,
 * but nobody says it out loud: they say "OC /26-27/231". When the vendor's
 * number is on the record, that is the number on the screen, and our id sits
 * underneath it so it can still be found and quoted.
 */
function orderNo(o) {
  return String((o && (o.ref || o.id)) || '');
}

function orderRow(o) {
  const pct = clampPct(o.live.progress);
  // `data-label` is what the row calls each cell when the table folds into cards
  // on a phone: the head is gone there, and a number with no name is a riddle.
  return `<tr class="clickable ${S.picked.has(o.id) ? 'picked' : ''}" data-act="open-order" data-id="${esc(o.id)}">
    <td class="pick"><input type="checkbox" data-pick="${esc(o.id)}" ${S.picked.has(o.id) ? 'checked' : ''} /></td>
    <td data-label="Order"><div class="cell-id"><span class="oid">${esc(orderNo(o))}</span>${stageDots(o)}</div>
      ${o.ref ? `<small class="sub-line mono">${esc(o.id)}</small>` : ''}
      ${(o.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
      ${o.live.sopFlag ? '<small class="sub-line" style="color:#ffb47a">SOP flag</small>' : ''}</td>
    <td data-label="Customer"><span class="cust">${esc(o.customer || '-')}</span>
      <small class="sub-line">${esc(o.project || '')}${o.sales_owner ? (o.project ? ' · ' : '') + 'taken by ' + esc(o.sales_owner) : ''}</small></td>
    <td class="num" data-label="MT">${n1(o.mt)}<small class="unit">MT</small>${orderRate(o) === null ? '' : `<small class="sub-line" style="text-align:right">${inr(orderValue(o).basic)}</small>`}</td>
    <td data-label="Confirmed">${fmt(o.conf_date)}</td>
    <td data-label="Due">${fmt(o.due_date)}</td>
    <td data-label="With whom"><span class="cust">${esc(o.live.stage)}</span><small class="sub-line">${esc(o.live.dept)}${o.live.head ? ' · ' + esc(o.live.head) : ''}</small></td>
    <td data-label="Forecast">${fmt(o.live.forecastDispatch)}${daysLeftChip(o)}</td>
    <td class="num" data-label="Buffer">${bufferCell(o)}</td>
    <td data-label="Progress"><span class="prog"><span class="bar blue"><i style="width:${pct}%"></i></span><b>${pct}%</b></span></td>
    <td data-label="Status">${ragBadge(o.live.rag)}${o.live.rag === 'CLOSED' && o.approval !== 'approved' ? '<small class="sub-line">approval pending</small>' : ''}${lateProductionTag(o)}</td>
  </tr>`;
}


/* ── attachments ─────────────────────────────────────────────── */
function fmtBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1048576).toFixed(1) + ' MB';
}

const FILE_ICON = (name, mime) => {
  const n = String(name || '').toLowerCase();
  const m = String(mime || '');
  if (n.endsWith('.pdf') || m.includes('pdf')) return 'PDF';
  if (/\.(png|jpe?g|gif|webp|heic)$/.test(n) || m.startsWith('image/')) return 'IMG';
  if (/\.(xlsx?|csv)$/.test(n)) return 'XLS';
  if (/\.(docx?)$/.test(n)) return 'DOC';
  if (/\.(dwg|dxf)$/.test(n)) return 'DWG';
  return 'FILE';
};

/* A file has exactly one decision in its life, and a person makes it.
 *
 * It used to have two: first a machine check that wanted the weight, the
 * material grade and a drawing number, then a human "verify" on top. The shop
 * never has those numbers at upload time - a PO, a site photo or a part drawing
 * simply does not carry them - so every file that was not a fully-titled
 * drawing sat on an amber row forever, and the only way past it was to invent
 * a weight. The machine half is gone. What is left is the half that means
 * something: somebody from the team the order is waiting on looks at the file
 * and says yes, or sends it back with a reason. Attaching a file is one click
 * and no form; verifying it is one click and no form. Nothing else.
 *
 * Rows written by the old flow (`verified`, `details_pending`, `check_failed`)
 * mean the same thing now - waiting for that person - so they are read as such
 * instead of being stranded.
 */
const FILE_AWAITING = ['uploaded', 'verified', 'details_pending', 'check_failed'];
function fileState(f) {
  // A photo taken during the inspection is evidence, not a document waiting for
  // a signature: nobody verifies the QC of the QC photo.
  if (f.kind === 'qc') {
    return { tone: 'grey', label: 'QC photo', line: `Evidence for the inspection${f.uploaded_name ? ' · ' + f.uploaded_name : ''}` };
  }
  const s = String(f.status || '');
  const on = f.reviewed_at ? String(f.reviewed_at).slice(0, 10) : '';
  const who = f.reviewed_name || 'a team member';
  if (s === 'approved') {
    // "Verified", not "Accepted": a person put their name to this file, and that
    // signature is the last human check before the order moves on.
    return { tone: 'green', label: 'Verified', line: `Verified by ${who}${on ? ' · ' + on : ''}` };
  }
  if (s === 'rejected') {
    return {
      tone: 'red',
      label: 'Sent back',
      line: `${f.review_note || 'Not the right file'} - ${who}${on ? ' · ' + on : ''}`,
    };
  }
  // Waiting has a clock on it. Two working days is the plant's own rule, and it
  // was on this row before; without it a drawing sat in "Awaiting verify" until
  // somebody remembered, and the person who uploaded it had no way to tell
  // whether anyone had even opened it.
  const waited = String(f.created_at || '').slice(0, 10);
  const due = waited ? addWorkingDays(waited, 2) : '';
  const late = due ? String(due) < String((S.d && S.d.today) || new Date().toISOString().slice(0, 10)) : false;
  const watcher = f.checker ? `${f.checker} has to look at it` : 'an Admin has to look at it';
  return {
    tone: late ? 'red' : 'amber',
    label: late ? 'Verification overdue' : 'Awaiting verify',
    line: due
      ? `${late ? `Was due ${fmt(due)}` : `Verify by ${fmt(due)}`} - ${watcher}`
      : `Stored - ${watcher}`,
  };
}

function attachmentsHtml(orderId) {
  if (S.files.orderId !== orderId) {
    if (!S.files.loading) loadAttachments(orderId);
    return '<div class="empty" style="padding:12px">Loading files…</div>';
  }
  const rows = S.files.rows || [];
  const wait = S.files.pending && S.files.pending.orderId === orderId ? S.files.pending : null;
  // While the bytes are in flight the row is visible and orange, so nobody is
  // left wondering whether the click landed. Big files take a few seconds, and a
  // still screen reads as a stuck one: the row says where the file is going and
  // counts the seconds it has been going there for - the real elapsed time, not
  // a guessed percentage.
  const waited = wait ? Math.max(0, Math.round((Date.now() - (wait.at || Date.now())) / 1000)) : 0;
  // One circle, one pass. The ring turns while the bytes are going up and the
  // seconds run in the middle of it - a still row for eight seconds looks
  // broken, and a percentage would be a guess. Once the answer lands the ring is
  // gone and the row is in its final state.
  const pendingRow = wait
    ? `<div class="file-row pending">
         <span class="file-ring" role="status" aria-label="Uploading ${esc(wait.name)}">
           <svg viewBox="0 0 34 34" aria-hidden="true">
             <circle class="ring-track" cx="17" cy="17" r="14"></circle>
             <circle class="ring-sweep" cx="17" cy="17" r="14"></circle>
           </svg>
           <span class="ring-t">${waited}s</span>
         </span>
         <div class="file-main">
           <b>${esc(wait.name)}</b>
           <small>${S.files.archive === 'gdrive' ? 'Uploading to the private archive' : 'Uploading'} - then it is on the order.</small>
         </div>
         <span class="badge amber">Uploading</span>
       </div>`
    : '';
  if (!rows.length) {
    return (
      (pendingRow || '') +
      '<div class="empty" style="padding:12px">No files yet. Attach the PO, a drawing or a site photo - nothing to fill in.</div>'
    );
  }
  const list = rows.map((f) => {
    const st = fileState(f);
    return `
    <div class="file-row${st.tone === 'red' ? ' refused' : ''}">
      <span class="file-kind">${esc(FILE_ICON(f.filename, f.mime))}</span>
      <div class="file-main">
        <b>${esc(f.filename)}</b>
        <small>${fmtBytes(f.size)} · ${esc(f.uploaded_name || 'Someone')} · ${esc(String(f.created_at).slice(0, 10))} · ${f.storage === 'gdrive' ? 'Drive archive' : 'kept locally'}</small>
        <div class="file-check">
          <span class="badge ${st.tone}">${esc(st.label)}</span>
          <small>${esc(st.line)}</small>
        </div>
      </div>
      <div class="file-acts">
        ${f.can_review
          ? `<button class="btn primary small" data-act="file-ok" data-id="${esc(f.id)}" data-order="${esc(orderId)}" title="You looked at it - this is the right file">Verify</button>
             <button class="btn ghost small" data-act="file-no" data-id="${esc(f.id)}" data-order="${esc(orderId)}" title="Send it back with a reason">Send back</button>`
          : ''}
        ${canLook(f)
          // The drawing opens over the drawer, not in a tab: looking at it and
          // deciding about it are one act, and a tab is a place to lose the
          // order you were in the middle of.
          ? `<button type="button" class="btn ghost small" data-act="look" data-id="${esc(orderId)}" data-file="${esc(f.id)}" title="Look at it here">Look</button>`
          : `<a class="btn ghost small" href="/api/attachments/${esc(f.id)}/file?view=1" target="_blank" rel="noopener" title="Open the file in a new tab">View</a>`}
        <a class="btn ghost small" href="/api/attachments/${esc(f.id)}/file" download title="Save a copy">Download</a>
        <button class="icon-btn" data-act="del-file" data-id="${esc(f.id)}" data-order="${esc(orderId)}" title="Remove">×</button>
      </div>
    </div>`;
  }).join('');
  return `<div class="file-list">${pendingRow}${list}</div>`;
}

/**
 * Put a new list on screen without a second request.
 * The upload and review endpoints both answer with the whole list, already
 * carrying `can_review` per row, so the buttons a person sees are the ones the
 * server will honour.
 */
function paintFiles(orderId, rows) {
  if (!orderId) return;
  if (S.files.orderId !== orderId) S.files.rows = [];
  S.files.orderId = orderId;
  if (rows) S.files.rows = rows;
  S.files.loading = false;
  const host = document.querySelector(`[data-files="${orderId}"]`);
  if (host) host.innerHTML = attachmentsHtml(orderId);
}

/* ── a quick look at the drawing ────────────────────────────────
   The TL approves a drawing, so he has to see the drawing. The way to see it
   used to be: open the order, scroll to Files, open the PDF in a new tab, come
   back, find your place in the queue again. This is one click, with the decision
   under the drawing instead of three screens away from it.

   The file itself comes from the same session-checked route the Files card uses,
   so nothing about who may read a drawing changes: the viewer is a frame around
   a link that was already allowed. */

/** Can this file be read on screen, or does it have to be opened elsewhere? */
function canLook(f) {
  if (!f) return false;
  const mime = String(f.mime || '').toLowerCase();
  const name = String(f.filename || '').toLowerCase();
  return /^image\//.test(mime) || /^application\/pdf/.test(mime)
    || /\.(pdf|png|jpe?g|webp|gif|bmp|svg)$/.test(name);
}

/** Which file is in the frame right now. */
function lookAt() {
  const L = S.look || {};
  const rows = Array.isArray(L.rows) ? L.rows : [];
  if (!rows.length) return { rows, at: -1, file: null };
  const found = rows.findIndex((f) => f && f.id === L.fileId);
  const at = found >= 0 ? found : 0;
  return { rows, at, file: rows[at] };
}

/**
 * Open the viewer on an order, at a file if one was named.
 *
 * The frame is drawn at once with the file it was asked for, and the rest of the
 * list arrives behind it - a TL clicking the drawing should not wait for the PO
 * photograph's metadata to find out the drawing is there.
 */
async function lookOpen(orderId, fileId) {
  if (!orderId) return;
  S.look = { orderId, fileId: fileId || null, rows: null, error: '' };
  lookRender();
  try {
    const res = await api('/api/attachments?order=' + encodeURIComponent(orderId));
    // Closed, or opened on another order while this was in flight: the answer
    // belongs to a screen that is no longer there.
    if (!S.look || S.look.orderId !== orderId) return;
    S.look.rows = res.attachments || [];
    if (!S.look.fileId) {
      const first = S.look.rows.find(canLook) || S.look.rows[0];
      S.look.fileId = first ? first.id : null;
    }
  } catch (e) {
    if (S.look && S.look.orderId === orderId) S.look.error = e.message || 'The files could not be read';
  }
  lookRender();
}

/** Next or previous file in the same order. */
function lookStep(delta) {
  const { rows, at } = lookAt();
  if (rows.length < 2 || at < 0) return;
  const next = rows[(at + delta + rows.length) % rows.length];
  S.look.fileId = next.id;
  lookRender();
}

function lookRender() {
  const L = S.look || {};
  if (!L.orderId) return;
  const o = (S.d.orders || []).find((x) => x.id === L.orderId) || { id: L.orderId };
  const { rows, at, file } = lookAt();
  const view = file ? `/api/attachments/${encodeURIComponent(file.id)}/file?view=1` : '';
  const save = file ? `/api/attachments/${encodeURIComponent(file.id)}/file` : '';
  const isImage = !!file && (/^image\//i.test(String(file.mime || ''))
    || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(String(file.filename || '')));
  const waiting = !!(o.a && o.a.des && !o.a.apr);
  const decide = waiting && cap('apr');

  const body = L.rows === null
    ? '<div class="look-wait"><b>Reading the files…</b><span>One moment.</span></div>'
    : L.error
      ? `<div class="look-wait"><b>${esc(L.error)}</b><span>The order itself is fine - try again, or open the drawer.</span></div>`
      : !file
        ? '<div class="look-wait"><b>Nothing is attached to this order yet</b><span>Attach the drawing from the order drawer.</span></div>'
        : canLook(file)
          ? (isImage
            ? `<img class="look-img" src="${view}" alt="${esc(file.filename)}" />`
            : `<iframe class="look-frame" src="${view}" title="${esc(file.filename)}"></iframe>`)
          : `<div class="look-wait"><b>${esc(file.filename)}</b>
              <span>This one cannot be read on screen. Open it in a tab, or download it.</span>
              <a class="btn small" href="${view}" target="_blank" rel="noopener">Open in a tab</a></div>`;

  const head = `<div class="look-head">
    <div class="look-title">
      <b>${esc(file ? file.filename : 'Files')}</b>
      <small>${esc(o.id)}${o.customer ? ` · ${esc(o.customer)}` : ''}${file ? ` · ${fmtBytes(file.size)}` : ''}${rows.length > 1 ? ` · ${at + 1} of ${rows.length}` : ''}</small>
    </div>
    <div class="look-tools">
      ${rows.length > 1 ? `<button type="button" class="icon-btn" data-act="look-step" data-to="-1" title="The file before this one" aria-label="Previous file">&#8249;</button>
        <button type="button" class="icon-btn" data-act="look-step" data-to="1" title="The next file" aria-label="Next file">&#8250;</button>` : ''}
      ${file ? `<a class="btn ghost small" href="${view}" target="_blank" rel="noopener" title="Open it in its own tab - easier to print">Open</a>
        <a class="btn ghost small" href="${save}" download>Download</a>` : ''}
      <button type="button" class="modal-x look-x" data-modal-close aria-label="Close">&#10005;</button>
    </div>
  </div>`;

  const foot = decide
    ? `<div class="look-foot">
        <span class="look-foot-txt">${icon('clock')}This drawing is waiting on you.</span>
        <button type="button" class="btn small ghost" data-act="stage-changes" data-id="${esc(o.id)}" data-stage="apr" data-name="Design approval">${icon('reopen')} Changes</button>
        <button type="button" class="btn small primary" data-act="look-approve" data-id="${esc(o.id)}">${icon('check')} Approve</button>
      </div>`
    : '';

  modal({
    wide: true, plain: true, closeX: false, className: 'look',
    headHtml: '',
    body: head + `<div class="look-body">${body}</div>` + foot,
    onSubmit: () => {},
  });
}

async function loadAttachments(orderId) {
  if (S.files.loading) return;
  S.files.loading = true;
  try {
    const res = await api('/api/attachments?order=' + encodeURIComponent(orderId));
    S.files.orderId = orderId;
    S.files.rows = res.attachments || [];
    S.files.maxBytes = res.maxBytes || S.files.maxBytes;
    S.files.archive = res.archive || 'd1';
  } catch {
    S.files.orderId = orderId;
    S.files.rows = [];
  } finally {
    S.files.loading = false;
  }
  const host = document.querySelector(`[data-files="${orderId}"]`);
  if (host) host.innerHTML = attachmentsHtml(orderId);
}

async function uploadFile(orderId, file, kind) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('order_id', orderId);
  if (kind) fd.append('kind', kind);
  // Show the row before the request leaves: a file that is being read byte by
  // byte deserves a visible state, not a toast that fades while nothing has
  // happened yet.
  S.files.pending = { orderId, name: file.name, at: Date.now() };
  paintFiles(orderId);
  // A still row for ten seconds looks broken; a row whose clock moves does not.
  const tick = setInterval(() => {
    if (S.files.pending && S.files.pending.orderId === orderId) paintFiles(orderId);
  }, 1000);
  let res;
  let body = {};
  try {
    // No Content-Type header: the browser must set the multipart boundary.
    res = await fetch('/api/attachments', { method: 'POST', body: fd, credentials: 'same-origin' });
    body = await res.json().catch(() => ({}));
  } finally {
    clearInterval(tick);
    S.files.pending = null;
  }
  if (!res || !res.ok) {
    paintFiles(orderId);
    throw new Error(body.message || 'Upload failed');
  }
  paintFiles(orderId, body.attachments || []);
  if (body.snapshot) apply(body.snapshot);
  return body;
}

/* ── the checking panel ─────────────────────────────────────────
 * A file is scanned once, in front of the person who attached it.
 *
 * This panel existed once and was taken out with the weight-and-grade form that
 * sat behind it. It is back because the shop asked for it by name, and it is
 * different in the two ways that made it tiring the first time:
 *
 *   · one pass. The old flow showed four lines, then asked for a weight, a grade
 *     and a drawing number, then ran a second check and showed its report. There
 *     is nothing to fill in now and nothing is scanned twice: the name, the
 *     bytes, this order and the row are the whole check, and every one of them
 *     falls out of the single upload that was going to happen anyway.
 *   · no invented waiting. A line turns when its work is really finished, so a
 *     part drawing ticks in a few hundred milliseconds instead of the four
 *     seconds of staged pauses the old panel padded itself with.
 */
const CHECK_ICON = {
  idle: '<span class="check-dot"></span>',
  run: '<span class="check-spin"></span>',
  done: icon('check'),
  warn: '<span class="check-mark">!</span>',
  fail: '<span class="check-mark">x</span>',
};
const CHECK_RING = 2 * Math.PI * 18;
/** The panel's Escape key, so a closed panel never leaves one behind. */
let checkPanelKey = null;

function closeCheckPanel() {
  if (checkPanelKey) {
    document.removeEventListener('keydown', checkPanelKey, true);
    checkPanelKey = null;
  }
  closeModal();
}

function openCheckPanel(opts) {
  const host = $('#modal');
  // One panel at a time: a second upload while the first is still being read
  // closes the old one rather than stacking two dialogs on one element.
  closeCheckPanel();
  host.classList.add('open');
  host.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal check-panel" role="dialog" aria-modal="true" aria-label="${esc(opts.title)}">
        <button type="button" class="check-x" data-check-x aria-label="Close">x</button>
        <h3>${esc(opts.title)}</h3>
        <p class="modal-sub">${esc(opts.sub || '')}</p>
        <div class="check-hero" data-tone="run">
          <span class="check-ring">
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle class="ring-bg" cx="22" cy="22" r="18"></circle>
              <circle class="ring-fg" cx="22" cy="22" r="18"></circle>
            </svg>
            <b data-check-pct>0%</b>
          </span>
          <span class="check-file"><b>${esc(opts.name || '')}</b><small>${esc(opts.meta || '')}</small></span>
        </div>
        <ul class="check-list">
          ${(opts.steps || []).map((st) => `
            <li class="check-step" data-step="${esc(st.id)}" data-state="idle">
              <span class="check-ico">${CHECK_ICON.idle}</span>
              <div><b>${esc(st.label)}</b><small></small></div>
            </li>`).join('')}
        </ul>
        <div class="check-sum" data-check-sum aria-live="polite" hidden></div>
        <div class="form-actions" data-check-foot></div>
      </div>
    </div>`;

  const pctEl = host.querySelector('[data-check-pct]');
  const ring = host.querySelector('.ring-fg');
  const xBtn = host.querySelector('[data-check-x]');
  const backdrop = host.querySelector('.modal-backdrop');
  if (xBtn) xBtn.addEventListener('click', () => closeCheckPanel());
  if (backdrop) backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeCheckPanel(); });
  // Escape closes it, like every other dialog in the app, and the key is taken
  // off the document when the panel goes - a listener left behind closes the
  // *next* dialog from under the person using it.
  checkPanelKey = (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    closeCheckPanel();
  };
  document.addEventListener('keydown', checkPanelKey, true);
  if (xBtn) xBtn.focus();
  const hero = host.querySelector('.check-hero');
  const shell = host.querySelector('.check-panel');
  if (ring) {
    ring.style.strokeDasharray = String(CHECK_RING);
    ring.style.strokeDashoffset = String(CHECK_RING);
  }

  return {
    step(id, state, detail) {
      const li = host.querySelector(`[data-step="${id}"]`);
      if (!li) return;
      li.dataset.state = state;
      const ico = li.querySelector('.check-ico');
      if (ico) ico.innerHTML = CHECK_ICON[state] || CHECK_ICON.idle;
      const small = li.querySelector('small');
      if (small && detail !== undefined) small.textContent = detail || '';
    },
    pct(n) {
      const v = Math.max(0, Math.min(100, Math.round(n)));
      if (pctEl) pctEl.textContent = v + '%';
      if (ring) ring.style.strokeDashoffset = String(CHECK_RING - (CHECK_RING * v) / 100);
    },
    tone(t) {
      if (hero) hero.dataset.tone = t;
      if (shell) shell.dataset.tone = t;
    },
    summary(html) {
      const box = host.querySelector('[data-check-sum]');
      if (!box) return;
      box.hidden = !html;
      box.innerHTML = html || '';
    },
    foot(html) {
      const f = host.querySelector('[data-check-foot]');
      if (f) f.innerHTML = html;
      return f;
    },
  };
}

/** Where the bytes ended up, in the words the drawer uses. */
function storageWords(storage) {
  if (storage === 'gdrive') return 'archived in Drive';
  if (storage === 'r2') return 'in the archive';
  return 'kept in the database';
}

/**
 * Attach one file: scan it once, say what was found, put it on the order.
 *
 * Every line is a check that actually ran. The bytes line waits for the Worker
 * (which is where the real inspection happens - the type is decided by the
 * first bytes of the file, not by its name), the other three are read in the
 * browser from the same answer, so there is no second request and no second
 * screen. What is left after it closes is the human verify the next team owns.
 */
async function attachFile(orderId, file, kind) {
  const rows = (S.files.rows || []).slice();
  const twin = rows.find((f) => f && f.filename === file.name && Number(f.size) === Number(file.size));
  const type = String(file.type || '').split('/')[1] || 'file';
  const panel = openCheckPanel({
    title: 'Checking the file',
    sub: 'One pass - the name, the bytes, this order and the row. Nothing to fill in.',
    name: file.name,
    meta: `${type.toUpperCase()} - ${fmtBytes(file.size)}`,
    steps: [
      { id: 'name', label: 'Name and size read' },
      { id: 'bytes', label: 'Type read from the bytes, then stored' },
      { id: 'order', label: 'This order' },
      { id: 'ready', label: 'On the order' },
    ],
  });
  let done = 0;
  const mark = (id, state, detail) => {
    panel.step(id, state, detail);
    done += 1;
    panel.pct((done / 4) * 100);
  };

  try {
    // 1. The file the browser handed over. No network, no doubt.
    if (!(Number(file.size) > 0)) {
      mark('name', 'fail', '0 bytes - there is nothing in this file');
      throw new Error('That file is empty (0 bytes)');
    }
    const ext = /\.[a-z0-9]{2,5}$/i.test(String(file.name || ''));
    mark('name', ext ? 'done' : 'warn',
      `${fmtBytes(file.size)}${ext ? '' : ' - no file extension, so it will be stored as a plain file'}`);

    // 2. The one request: the Worker decides the type from the bytes and keeps
    //    the file. A refusal is this line, red, with the reason it gave.
    let body;
    try {
      body = await uploadFile(orderId, file, kind);
    } catch (e) {
      mark('bytes', 'fail', (e && e.message) || 'Refused');
      throw e;
    }
    const att = ((body && body.attachments) || []).find((a) => a && a.id === body.id) || {};
    mark('bytes', 'done',
      `${att.mime || 'file'} - ${fmtBytes(Number(att.size) || Number(file.size))}, ${storageWords(body && body.storage)}`);

    // 3. The same file already on this order is not a crime, and it is worth
    //    saying: two drawings with one name is how the shop floor picks the old
    //    revision.
    mark('order', twin ? 'warn' : 'done',
      twin ? `Already on this order as "${twin.filename}" - this is a second copy` : `New on ${orderId}`);

    // 4. Who picks it up next.
    const checker = body && body.checker;
    mark('ready', 'done', checker ? `${checker} can verify it` : 'An Admin can verify it');
    panel.pct(100);
    panel.tone(twin ? 'warn' : 'ok');
    panel.summary(twin
      ? `<b>Attached - a second copy</b><small>${esc(file.name)} is now on ${esc(orderId)} twice. Remove one if that was not meant.</small>`
      : `<b>Attached</b><small>${esc(file.name)} is on ${esc(orderId)}${checker ? ` - ${esc(checker)} can verify it` : ' - an Admin can verify it'}. Nothing else to fill in.</small>`);
    if (body && body.archiveNote) {
      toast('The file archive did not answer, so this file is kept locally for now', 'warn', 'Kept locally');
    }
    const foot = panel.foot('<button type="button" class="btn primary" data-check-close>Done</button>');
    const doneBtn = foot && foot.querySelector('[data-check-close]');
    if (doneBtn) {
      doneBtn.addEventListener('click', () => closeCheckPanel());
      doneBtn.focus();
    }
    return { ok: true, body };
  } catch (e) {
    panel.tone('bad');
    panel.summary(`<b>Not attached</b><small>${esc((e && e.message) || 'That file could not be added')}</small>`);
    const foot = panel.foot('<button type="button" class="btn ghost" data-check-close>Close</button>');
    const closeBtn = foot && foot.querySelector('[data-check-close]');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => closeCheckPanel());
      closeBtn.focus();
    }
    return { ok: false, error: e };
  }
}

/* ── QC inspection ───────────────────────────────────────────────
 *
 * Twelve fixed lines, one verdict each. Fixed on purpose: a free-form checklist
 * ends with four inspectors using four different words for "the weld is fine",
 * and then a fail in Design cannot be compared with a fail in Dispatch. If a
 * particular order needs to say more, the line's note and a photo can say it.
 */
const QC_ITEMS = [
  ['mtc', 'Material test certificate', 'Batch and grade on the MTC match the drawing'],
  ['dim', 'Cut lengths and holes', 'Within ±2 mm of the drawing; hole centres checked'],
  ['weld_size', 'Weld size', 'Leg length and run as per the drawing'],
  ['weld_quality', 'Weld quality', 'No undercut, porosity, spatter or slag'],
  ['galv', 'Galvanising', 'DFT ≥ 80 µm, uniform coat, no bare patches'],
  ['edges', 'Edges and surfaces', 'No burrs, sharp edges or dents on any member'],
  ['hardware', 'Hardware', 'Bolts, nuts and washers are the grade and count on the BOM'],
  ['threads', 'Threads and holes', 'Clean, free of galvanising dross'],
  ['trial', 'Trial fit', 'One frame assembles without forcing or reaming'],
  ['marking', 'Marking', 'Part numbers and bundle tags match the packing list'],
  ['packing', 'Packing', 'Bundles strapped, corners protected, coating not rubbed'],
  ['docs', 'Documents', 'Drawing and test certificates attached to this order'],
];

/**
 * The card itself.
 *
 * It is a record, so it is readable by everybody who can see the order, and it
 * only becomes editable for somebody the server says may tick QC - the same
 * `can_check` the write route enforces, so the buttons a person sees are the
 * ones that will be honoured.
 */
/**
 * Which lines this order has.
 *
 * The twelve fixed ones, in their fixed order, plus whatever the shop added to
 * this particular lot. A custom line is stored with its own key and a label, and
 * it is treated exactly like a fixed one: same three verdicts, same sheet, same
 * print. Nothing else in the app has to know which is which.
 */
function qcLines(orderId) {
  const custom = (S.qc.items || [])
    // A line added before anybody judged it is stored with result 'pending', so
    // it survives a reload - waiting for a verdict must not lose the line.
    .filter((r) => r.label)
    .map((r) => [r.item, r.label])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return [...QC_ITEMS, ...custom];
}

/** The numbers on the top of the sheet, so one click can repaint just them. */
function qcStats(orderId) {
  const items = S.qc.items || [];
  const counted = items.filter((r) => r.result !== 'pending');
  const total = qcLines(orderId).length;
  return {
    checked: counted.length,
    total,
    lines: total,
    fails: counted.filter((r) => r.result === 'fail').length,
    review: counted.filter((r) => r.result === 'review').length,
    pct: total ? Math.round((counted.length / total) * 100) : 0,
  };
}

function qcHeadHtml(orderId) {
  const { checked, total, fails, review } = qcStats(orderId);
  return fails
    ? `<span class="qc-score bad">${fails} failed</span>`
    : checked === total && total
      ? '<span class="qc-score good">All clear</span>'
      : `<span class="qc-score">${checked}/${total}${review ? ` · ${review} in review` : ''}</span>`;
}

function qcVerdictHtml(orderId) {
  const { checked, total, fails, review } = qcStats(orderId);
  const done = checked === total && total;
  return fails
    ? `<div class="qc-verdict bad">${fails} line${fails === 1 ? '' : 's'} failed. Fix and re-check before the QC stage is cleared.</div>`
    : review
      ? `<div class="qc-verdict review">${review} line${review === 1 ? '' : 's'} held for review - the batch does not leave until it is settled.</div>`
      : done
        ? `<div class="qc-verdict good">All ${total} lines clear. Clear the QC stage from the Stages card.</div>`
        : `<div class="qc-verdict">${checked ? `${checked} of ${total} checked` : 'Not started'} - pass, fail or review each line. The stage stays open until QC is cleared.</div>`;
}

function qcHtml(orderId) {
  if (S.qc.orderId !== orderId) {
    if (!S.qc.loading) loadQc(orderId);
    return '<div class="empty" style="padding:16px">Loading the inspection…</div>';
  }
  const byItem = new Map((S.qc.items || []).map((r) => [r.item, r]));
  const can = !!S.qc.canCheck;
  const lines = qcLines(orderId);
  const { pct } = qcStats(orderId);
  const sheetNote = S.qc.note || '';
  const head = qcHeadHtml(orderId);

  // No hint line per row. Twelve explanations under twelve labels is a form to
  // read; the label is the check, and the one note at the bottom is where a
  // person says what they actually saw.
  const rows = lines.map(([key, label]) => {
    const row = byItem.get(key);
    const custom = !!row?.label;
    const res = row && row.result !== 'pending' ? row.result : '';
    const btns = [['pass', 'Pass'], ['fail', 'Fail'], ['review', 'Review']].map(([v, text]) =>
      `<button type="button" class="qc-btn ${v}${res === v ? ' on' : ''}" data-act="qc-set"
        data-id="${esc(orderId)}" data-item="${key}" data-result="${v}"
        aria-pressed="${res === v ? 'true' : 'false'}"
        ${can ? '' : 'disabled'} title="${esc(text)} - ${esc(label)}">${esc(text)}</button>`).join('');
    return `<div class="qc-item${res ? ' is-' + res : ''}${custom ? ' is-custom' : ''}" data-qc-item="${key}">
      <b class="qc-label">${esc(label)}</b>
      <div class="qc-seg" role="group" aria-label="${esc(label)}">${btns}</div>
      ${custom && can ? `<button type="button" class="qc-x" data-act="qc-remove-line" data-id="${esc(orderId)}"
        data-item="${key}" title="Remove this check from the sheet" aria-label="Remove this check">×</button>` : ''}
    </div>`;
  }).join('');

  const photos = S.qc.photos || [];
  const shots = photos.length
    ? `<div class="qc-shots">${photos.map((f) => `<a class="qc-shot" href="/api/attachments/${esc(f.id)}/file?view=1"
         target="_blank" rel="noopener" title="${esc(f.filename)} · ${fmtBytes(f.size)}">
         <img src="/api/attachments/${esc(f.id)}/file?view=1" alt="${esc(f.filename)}" loading="lazy" />
         <span>${esc(String(f.filename).slice(0, 18))}</span></a>`).join('')}</div>`
    : `<div class="qc-shots-empty">${can ? 'No photos yet - a picture of the joint, the bundle tag or the gauge reading is worth more than a sentence.' : 'No photos on this inspection.'}</div>`;

  const verdict = qcVerdictHtml(orderId);

  const noteBox = can
    ? `<label class="qc-note-box"><span>Inspection note</span>
         <textarea data-qc-sheet-note maxlength="500" rows="2"
           placeholder="One sentence for the shop - what you saw, and what has to happen next">${esc(sheetNote)}</textarea></label>`
    : sheetNote
      ? `<p class="qc-sheet-note">${esc(sheetNote)}</p>`
      : '';

  // Three verdicts above the sheet, lined up with the Pass / Fail / Review
  // column they set: a lot that arrives right is twelve clicks otherwise, and
  // the twelfth is the one somebody skips.
  const bulk = can
    ? `<div class="qc-bulk" role="group" aria-label="Set every line at once">
         <span class="qc-bulk-lab">All lines</span>
         <span class="qc-bulk-btns">
           ${[['pass', 'All pass'], ['fail', 'All fail'], ['review', 'All review']].map(([v, text]) => `
             <button type="button" class="qc-all ${v}" data-act="qc-all" data-id="${esc(orderId)}" data-result="${v}"
               title="${esc(text)} - applies to every line on this sheet, including your own">${esc(text)}</button>`).join('')}
         </span>
       </div>`
    : '';

  // A check of the shop's own, at the end of the sheet. The twelve stay fixed;
  // this is for the thing about this lot that none of the twelve covers.
  const addLine = can
    ? `<div class="qc-add">
         <input type="text" data-qc-new-label="${esc(orderId)}" maxlength="80"
           placeholder="Add your own check - e.g. Site welding at column C4" aria-label="Name of the check to add" />
         <button type="button" class="btn ghost small" data-act="qc-add-line" data-id="${esc(orderId)}">+ Add check</button>
       </div>`
    : '';

  return `<div class="qc">
    <div class="qc-top">${head}<div class="qc-bar"><i style="width:${pct}%"></i></div></div>
    ${verdict}
    ${bulk}
    <div class="qc-list">${rows}</div>
    ${addLine}
    ${noteBox}
    <div class="qc-photos">
      <div class="qc-photos-head">
        <b>Photos</b><span>${photos.length || ''}</span>
        <div class="inline">
          ${can ? `<label class="btn ghost small" style="cursor:pointer" title="Attach a picture of the part, the joint or the gauge reading">
            + Add photo
            <input type="file" data-qc-photo="${esc(orderId)}" accept="image/*" hidden />
          </label>` : ''}
        </div>
      </div>
      ${shots}
    </div>
  </div>`;
}

async function loadQc(orderId) {
  if (S.qc.loading) return;
  S.qc.loading = true;
  try {
    const res = await api('/api/orders/' + encodeURIComponent(orderId) + '/qc');
    S.qc.orderId = orderId;
    S.qc.items = res.items || [];
    S.qc.note = res.note || '';
    S.qc.photos = res.photos || [];
    S.qc.canCheck = !!res.can_check;
  } catch {
    S.qc.orderId = orderId;
    S.qc.items = [];
    S.qc.note = '';
    S.qc.photos = [];
    S.qc.canCheck = false;
  } finally {
    S.qc.loading = false;
  }
  paintQc(orderId);
}

/** Repaint the card without touching the drawer around it. */
function paintQc(orderId) {
  const host = document.querySelector(`[data-qc-body="${orderId}"]`);
  if (host) host.innerHTML = qcHtml(orderId);
  const card = document.querySelector(`[data-qc="${orderId}"]`);
  const count = card && card.querySelector('.drawer-sec-head .hint');
  if (count) {
    const n = (S.qc.items || []).length;
    if (n) count.textContent = `${n} of ${QC_ITEMS.length} lines`;
    else count.remove();
  }
}

const QC_RESULTS_UI = ['pass', 'fail', 'review'];

/** Paint one row from state, without touching its neighbours. */
function qcPaintRow(item) {
  const el = document.querySelector(`[data-qc-item="${item}"]`);
  if (!el) return;
  const row = (S.qc.items || []).find((r) => r.item === item);
  const res = row && row.result !== 'pending' ? row.result : '';
  el.classList.remove('is-pass', 'is-fail', 'is-review');
  if (res) el.classList.add('is-' + res);
  el.querySelectorAll('.qc-btn').forEach((b) => {
    const on = b.dataset.result === res;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

/** Paint every row from state - bulk verdicts and a fresh load. */
function qcPaintRows(orderId) {
  for (const [item] of qcLines(orderId)) qcPaintRow(item);
}

/** The score and the sentence at the top, which are the only things a click changes. */
function qcPaintSummary(orderId) {
  const card = document.querySelector(`[data-qc-body="${orderId}"]`);
  if (!card) return;
  const top = card.querySelector('.qc-top');
  if (top) {
    const { pct } = qcStats(orderId);
    top.innerHTML = `${qcHeadHtml(orderId)}<div class="qc-bar"><i style="width:${pct}%"></i></div>`;
  }
  const host = document.createElement('div');
  host.innerHTML = qcVerdictHtml(orderId);
  const fresh = host.firstElementChild;
  if (!fresh) return;
  const verdict = card.querySelector('.qc-verdict');
  if (verdict) {
    verdict.replaceWith(fresh);
  } else {
    const qc = card.querySelector('.qc') || card;
    const top = qc.querySelector('.qc-top');
    if (top) top.after(fresh); else qc.prepend(fresh);
  }
}

/**
 * One save at a time, newest state wins.
 *
 * A QC sheet is a whole document: the write replaces every line. Two clicks a
 * second apart used to send two of those in parallel, and the answer to the
 * *first* one - which still had the line marked - could land last and repaint
 * the sheet with the verdict that had just been taken back. That is the "I
 * un-ticked it and a second later it came back" bug.
 *
 * So there is one writer. A click while a save is in flight marks the sheet
 * dirty; when the answer comes back the newest state goes out once more, and
 * only the answer to the last write is allowed to touch the sheet. A failed
 * write reloads from the server instead of guessing.
 */
async function qcWrite(orderId) {
  if (S.qc.writing) { S.qc.dirty = true; return; }
  S.qc.writing = true;
  try {
    do {
      S.qc.dirty = false;
      const seq = ++S.qc.seq;
      const payload = (S.qc.items || []).map((r) => ({
        item: r.item, result: r.result, note: r.note || '', label: r.label || '',
      }));
      try {
        const res = await api('/api/orders/' + encodeURIComponent(orderId) + '/qc', 'PUT', {
          items: payload,
          note: S.qc.note || '',
        });
        if (S.qc.orderId === orderId && seq === S.qc.seq && !S.qc.dirty && Array.isArray(res.items)) {
          // The server is the record; the local guess only has to last until it
          // answers. Lines added while the write was in flight are kept.
          const pendingCustom = (S.qc.items || []).filter(
            (r) => r.label && !res.items.some((x) => x.item === r.item),
          );
          S.qc.items = [...res.items, ...pendingCustom];
          if (typeof res.note === 'string') S.qc.note = res.note;
        }
      } catch (e) {
        if (S.qc.orderId === orderId) {
          toast(e.message || 'That line did not save', 'err');
          loadQc(orderId);
        }
        break;
      }
    } while (S.qc.dirty);
  } finally {
    S.qc.writing = false;
  }
}

/* ── order drawer ──────────────────────────────────────────── */
/**
 * The drawer rebuilds its whole panel, which is fine on a deliberate open and
 * destructive on a background refresh: replacing the node closes any input in
 * it, drops the text being typed, moves focus to <body> and kills the
 * slide-in transform so the panel re-renders in place with a flicker.
 *
 * `silent` already existed for this but was ignored. It now means what it says:
 * repaint the same record without tearing the panel down. Nothing on this
 * screen is worth a second `innerHTML` when the data merely refreshed.
 */
/**
 * Repaint a panel in place instead of replacing it.
 *
 * When a whole panel is re-rendered because one badge changed, replacing it
 * wholesale destroys every node inside it - the field being typed into, the
 * `<select>` the person has open, the scroll position. So the fresh markup is
 * walked against the live tree and only the nodes that actually differ are
 * swapped. Everything unchanged keeps its identity, its focus and its state.
 *
 * The guard is deep rather than shallow because the interesting node is always
 * nested: the stage list lives six levels inside the drawer panel. Only when an
 * element itself is different - a different tag, or different attributes - is it
 * replaced, and that is exactly when keeping it would be wrong.
 */
function openingTag(el) {
  const s = el.outerHTML;
  const cut = s.indexOf('>');
  return cut < 0 ? s : s.slice(0, cut + 1);
}

function isControl(el) {
  if (el.nodeType !== 1) return false;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return true;
  // A line being typed on is a control too: its caret lives in the node, not in
  // the markup, so replacing it would eat the word.
  return el.getAttribute('contenteditable') === 'true';
}

function patchNode(node, next) {
  if (node.nodeType !== next.nodeType) {
    node.replaceWith(document.importNode(next, true));
    return;
  }
  // Whatever has focus is never replaced, whatever its markup says. The caret
  // position, the selection and the open dropdown live in the node, not in the
  // string - and replacing it is what made typing in the order search feel
  // heavy: every keystroke re-rendered the whole table, threw the box away and
  // put focus back with a scroll into view.
  if (isControl(node) && node === node.ownerDocument.activeElement && node.tagName === next.tagName) {
    return;
  }
  // Text and comments: the string is the whole node.
  if (node.nodeType === 3 || node.nodeType === 8) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  if (node.nodeType !== 1) return;
  if (node.outerHTML === next.outerHTML) return;      // identical subtree: stop here
  if (node.tagName !== next.tagName || openingTag(node) !== openingTag(next)) {
    node.replaceWith(document.importNode(next, true));
    return;
  }
  patchChildren(node, next);
}

function patchChildren(from, to) {
  const a = Array.from(from.childNodes);
  const b = Array.from(to.childNodes);
  if (a.length !== b.length) {
    from.replaceChildren(...b.map((n) => document.importNode(n, true)));
    return;
  }
  a.forEach((n, i) => patchNode(n, b[i]));
}

function patchHtml(host, html) {
  // `__html` remembers the markup that was patched in, so a repaint with the
  // same markup costs nothing. But an empty host with a remembered string is
  // the closed-and-reopened case - the drawer was cleared, the markup is
  // identical, and skipping the paint left a blank panel that swallowed the
  // click. Same string is only a reason to skip when something is on screen.
  if (host.__html === html && host.children.length) return;
  const next = document.createElement('div');
  next.innerHTML = html;
  if (host.children.length !== next.children.length) {
    // Nothing in common - a different order, or a different panel entirely.
    host.replaceChildren(...Array.from(next.childNodes).map((n) => document.importNode(n, true)));
    host.__html = html;
    return;
  }
  patchChildren(host, next);
  host.__html = html;
}

/** Re-apply the data actions after a partial repaint. */
function refreshBlocks(html) {
  const notes = html.match(/data-notes="[^"]*"/g);
  if (notes) notes.forEach((m) => {
    const id = m.slice(13, -1);
    const host = document.querySelector(`[data-notes="${id}"]`);
    if (!host) return;
    // The panel patch above may already have rewritten this block from
    // build-time markup, so the cached string for it is no longer trustworthy.
    host.__html = null;
    patchHtml(host, notesHtml(id));
    const count = document.querySelector(`[data-notes-count="${id}"]`);
    if (count) count.textContent = S.notes.orderId === id && S.notes.rows ? S.notes.rows.length || '' : '';
  });
  const files = html.match(/data-files="[^"]*"/g);
  if (files) files.forEach((m) => {
    const id = m.slice(12, -1);
    const host = document.querySelector(`[data-files="${id}"]`);
    if (!host) return;
    host.__html = null;
    patchHtml(host, S.files.orderId === id ? attachmentsHtml(id) : '<div class="empty" style="padding:14px">Loading files…</div>');
  });
}

function openDrawer(id, silent) {
  const o = S.d.orders.find((x) => x.id === id);
  if (!o) return;
  const sameRecord = S.open === id;
  S.open = id;
  // A silent repaint of the record already on screen must not tear the panel
  // down - that is what dropped the text being typed and reset the slide-in.
  // It still has to show new data, though: a colleague moving a stage must be
  // visible without touching anything. So the markup is regenerated and patched
  // in place, element by element; anything unchanged keeps its nodes.
  const host = $('#drawer');
  if (silent && sameRecord && !host.innerHTML) return;
  const plan = o.live.plan;
  const stages = S.d.meta.stages;
  const disp = S.d.dispatches.filter((x) => x.order_id === id);
  // A sheet belongs to one order. Moving to another record drops it, so the card
  // can never show last order's verdicts under this order's name.
  if (S.qc.orderId && S.qc.orderId !== id) {
    S.qc = { orderId: null, items: [], note: '', photos: [], canCheck: false, loading: false, writing: false, dirty: false, seq: 0 };
  }
  // A verdict picked on one order must not follow you to the next one.
  if (S.notes.orderId && S.notes.orderId !== id) S.notes.verdict = null;
  const draftVerdict = S.notes.orderId === id ? S.notes.verdict : null;
  // A read-only account gets the conversation, not a box to type into. The
  // Worker refuses the write either way; this keeps the promise the role makes.
  const writable = canWriteBook();

  const html = `
  <div class="drawer-backdrop" data-drawer-close></div>
  <div class="drawer-panel">
    <div class="drawer-head">
      <div>
        <h3>${esc(o.customer || o.id)}</h3>
        <p class="sub"><span class="mono">${esc(orderNo(o))}</span>${o.ref ? ` · ${esc(o.id)}` : ''} · ${esc(o.project || 'No project')} ${S.d.meta ? '' : ''}</p>
      </div>
      <button class="icon-btn" data-act="close-drawer" title="Close">×</button>
    </div>

    <div class="inline" style="margin-bottom:16px">
      ${ragBadge(o.live.rag)}
      <span class="badge grey">${esc(o.live.stage)}</span>
      ${o.live.sopFlag ? `<span class="badge amber">${esc(o.live.sopFlag)}</span>` : ''}
      ${lateProductionTag(o)}
      ${(o.tags || []).map((t) => writable
        ? `<span class="tag" data-act="untag-order" data-id="${esc(o.id)}" data-tag="${esc(t)}" title="Remove tag">${esc(t)}</span>`
        : `<span class="tag" title="${esc(t)}">${esc(t)}</span>`).join('')}
      ${writable ? `<button class="btn ghost small" data-act="tag-order" data-id="${esc(o.id)}">${icon('tag')}<span>Tag</span></button>` : ''}
    </div>

    <div class="card tight note-card" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey note-head-ico">${icon('note')}</span>
          <div><p class="h-eyebrow">Conversation</p><h3>Notes &amp; updates</h3></div></div>
        <span class="count-pill note-pill" data-notes-count="${esc(o.id)}">${S.notes.orderId === o.id && S.notes.rows ? S.notes.rows.length || '' : ''}</span>
      </div>
      ${writable ? `<div class="note-compose">
        <textarea data-note-input="${esc(o.id)}" rows="2"
          placeholder="Add a public note - a call, a delay reason, or an update for the team..."></textarea>
        <div class="note-tools">
          <button type="button" class="note-tool" data-act="tag-order" data-id="${esc(o.id)}" title="Tag this order">${icon('tag')}<span>Tag</span></button>
          <button type="button" class="note-tool" data-act="note-attach" data-id="${esc(o.id)}" title="Attach a file to this order">${icon('paperclip')}</button>
          <button type="button" class="note-tool note-at" data-act="note-at" data-id="${esc(o.id)}" title="Mention a team member">${icon('at')}</button>
          <button type="button" class="note-verdict${draftVerdict ? ' v-' + draftVerdict : ' is-empty'}"
            data-act="note-verdict-menu" aria-expanded="${draftVerdict ? 'true' : 'false'}"
            title="Mark this entry Pass, Fail or Under review">
            ${draftVerdict ? VERDICT_LABEL[draftVerdict] : 'Verdict'}
          </button>
          <span class="note-chips">
            ${['pass', 'fail', 'review'].map((v) => `
              <button type="button" class="v-chip v-${v}${draftVerdict === v ? ' is-on' : ''}" data-act="note-verdict"
                data-id="${esc(o.id)}" data-v="${v}" aria-pressed="${draftVerdict === v ? 'true' : 'false'}"
                title="${v === 'review' ? 'Read it, not settled yet' : v === 'pass' ? 'It is right' : 'It is wrong'}">
                ${VERDICT_LABEL[v]}
              </button>`).join('')}
          </span>
          <button class="btn note-send" data-act="add-note" data-id="${esc(o.id)}">${icon('send')}<span>Add entry</span></button>
        </div>
      </div>` : ''}
      <p class="note-count" data-notes-caption="${esc(o.id)}">${S.notes.orderId === o.id && S.notes.rows
        ? `${S.notes.rows.length} ${S.notes.rows.length === 1 ? 'entry' : 'entries'}`
        : ''}</p>
      <div data-notes="${esc(o.id)}">${notesHtml(o.id)}</div>
    </div>

    <div class="card tight" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('file')}</span>
          <div><p class="h-eyebrow">Documents</p><h3>Files</h3>
            <small class="sub-line">Drawings, PDFs, photos or sheets - attach and it is on the order; the next team verifies it</small></div></div>
        ${writable ? `<div class="inline">
        <label class="btn ghost small" style="cursor:pointer" title="Drawings, PDFs, photos, sheets or a zip">
          + Attach
          <input type="file" data-file-input="${esc(o.id)}" hidden
            accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.dwg,.dxf,.stp,.step,.igs,.iges,.xlsx,.xls,.csv,.ods,.docx,.doc,.odt,.txt,.rtf,.zip,.rar,.7z" />
        </label>
        </div>` : ''}
      </div>
      <div data-files="${esc(o.id)}">${attachmentsHtml(o.id)}</div>
    </div>

    ${o.live.rag === 'CLOSED'
      ? (o.approval === 'approved'
        ? `<div class="card tight" style="margin-bottom:14px;border-color:rgba(74,222,128,.35)">
             <b>Final approval given</b>
             <p class="sub-line" style="margin-top:4px">All departments finished and an admin signed off${o.approved_at ? ' on ' + fmt(String(o.approved_at).slice(0, 10)) : ''}.</p>
           </div>`
        : `<div class="card tight" style="margin-bottom:14px;border-color:rgba(251,191,36,.4)">
             <b>Waiting for final approval</b>
             <p class="sub-line" style="margin-top:4px">Every department has finished. Admin / Manager signs off to close the order.</p>
             <div class="inline" style="margin-top:10px">
               ${cap('approve')
                 ? `<button class="btn primary small" data-act="approve-order" data-id="${esc(o.id)}">Give final approval</button>`
                 : '<span class="sub-line">Asked from the admin</span>'}
             </div>
           </div>`)
      : ''}

    <div class="card tight" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('box')}</span>
          <div><p class="h-eyebrow">Order</p><h3>Details</h3></div></div>
        <span class="hint">${esc(o.live.stage || '')}</span>
      </div>
      <div class="kv">
        <div><div class="k">Quantity</div><div class="v">${n1(o.mt)} MT</div></div>
        <div><div class="k">Capacity</div><div class="v">${n1(o.kwp)} kWp</div></div>
        <div><div class="k">Structure</div><div class="v">${esc(o.structure_type || '-')}</div></div>
        <div><div class="k">PO date</div><div class="v">${fmt(o.po_date)}</div></div>
        <div><div class="k">Confirmed</div><div class="v">${fmt(o.conf_date)}</div></div>
        <div><div class="k">Customer due</div><div class="v">${fmt(o.due_date)}</div></div>
        <div><div class="k">Forecast dispatch</div><div class="v">${fmt(o.live.forecastDispatch)}</div></div>
        <div><div class="k">Dispatched</div><div class="v">${n1(o.live.dispatchedMt)} / ${n1(o.mt)} MT</div></div>
        <div><div class="k">Priority</div><div class="v">${esc(o.priority || '-')}</div></div>
        ${(() => {
          const v = orderValue(o);
          return v.rate === null
            ? '<div><div class="k">Value</div><div class="v">not priced</div></div>'
            : `<div><div class="k">Rate</div><div class="v">${inr(v.rate)} / MT</div></div>
               <div><div class="k">Order value</div><div class="v">${inr(v.basic)}${v.gst === null ? '' : ` + ${v.gst}% GST`}</div></div>
               <div><div class="k">Invoiced</div><div class="v">${inr(v.sentValue)}</div></div>`;
        })()}
      </div>
    </div>

    <div class="card tight" style="margin-bottom:14px;padding-bottom:6px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('check')}</span>
          <div><p class="h-eyebrow">Project Progress</p><h3>Stages</h3></div></div>
        ${o.live.held
          ? `<span class="stage-badge hold">${icon('pause')}Paused - nothing is counting</span>`
          : o.live.daysOverdue > 0
            ? `<span class="stage-badge late">${icon('clock')}${o.live.daysOverdue} day(s) overdue at ${esc(o.live.stage)}</span>`
            : `<span class="stage-badge ok">${icon('check')}On schedule</span>`}
      </div>
      ${orderHoldBar(o)}
      <div class="stage-wrap">
        ${stageHeadHtml()}
        <div class="stage-list">
          ${stages.map((m) => stageRowHtml(o, m, plan)).join('')}
        </div>
      </div>
    </div>

    <div class="card tight" data-qc="${esc(o.id)}" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('shield')}</span>
          <div><p class="h-eyebrow">Quality</p><h3>QC inspection</h3></div></div>
        ${S.qc.orderId === o.id && (S.qc.items || []).length
          ? `<span class="hint">${(S.qc.items || []).length} of ${QC_ITEMS.length} lines</span>`
          : ''}
      </div>
      <div data-qc-body="${esc(o.id)}">${qcHtml(o.id)}</div>
    </div>

    <div class="card tight" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('box')}</span>
          <div><p class="h-eyebrow">Works</p><h3>Bill of material</h3></div></div>
        ${(S.d.bom && S.d.bom.orders && (S.d.bom.orders[o.id] || []).length)
          ? `<span class="hint">${(S.d.bom.orders[o.id] || []).length} parts</span>` : ''}
      </div>
      <div data-bom-body="${esc(o.id)}">${bomHtml(o.id)}</div>
    </div>

    <div class="card tight" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('rupee')}</span>
          <div><p class="h-eyebrow">Money</p><h3>Payment</h3></div></div>
        <div class="inline">${payTermsButton(o)}</div>
      </div>
      <div data-pay-body="${esc(o.id)}">${payHtml(o.id)}</div>
    </div>

    <div class="card tight" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('truck')}</span>
          <div><p class="h-eyebrow">Logistics</p><h3>Dispatches</h3></div></div>
        <div class="inline">
          ${disp.length ? `<span class="count-pill">${disp.length}</span>` : ''}
          <button class="btn primary small" data-act="new-dispatch" data-order="${esc(o.id)}" ${cap('disp') ? '' : 'disabled'}>+ Add dispatch</button>
        </div>
      </div>
      ${disp.length ? `<div class="disp-list">${disp.map((x) => `
        <div class="disp-row">
          <span class="disp-batch mono">${esc(x.batch || '-')}</span>
          <span class="disp-main">
            <b>${n1(x.qty)} MT</b>
            <small>${x.adate ? fmt(x.adate) : 'not dispatched yet'}${x.vehicle ? ' · ' + esc(x.vehicle) : ''}${x.transporter ? ' · ' + esc(x.transporter) : ''}</small>
            ${shipStateHtml(x)}
            ${dispPapers(x)}
            <div class="disp-manifest">${shipManifestHtml(x.id)}</div>
          </span>
          <a class="btn ghost small kit-link" href="#/report/invoice/${encodeURIComponent(x.id)}"
            title="${x.invoice ? 'Invoice ' + esc(x.invoice) : 'Invoice sheet - no number yet'}">${icon('file')}<span>${x.invoice ? 'Invoice' : 'Challan'}</span></a>
          <a class="btn ghost small kit-link" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(x.id)}"
            title="Dispatch note, packing list and signatures - printable">${icon('box')}<span>Kit</span></a>
          ${cap('delete') ? `<button class="icon-btn" data-act="del-dispatch" data-id="${esc(x.id)}" title="Delete this dispatch">×</button>` : ''}
        </div>`).join('')}</div>`
        : `<div class="empty" style="padding:22px 12px 18px">
             <span class="empty-ico">${icon('truck')}</span>
             <div>No dispatch recorded yet.</div>
             ${cap('disp') ? `<button class="btn primary small" data-act="new-dispatch" data-order="${esc(o.id)}" style="margin-top:10px">+ Add dispatch</button>` : ''}
           </div>`}
    </div>

    ${o.remarks ? `<div class="card tight" style="margin-top:14px"><div class="k" style="font-size:10.5px;text-transform:uppercase;letter-spacing:.9px;color:var(--dim);font-weight:700">Remarks</div><p style="margin-top:6px;font-size:13px;color:#c9d2e4;line-height:1.55">${esc(o.remarks)}</p></div>` : ''}

    <div class="drawer-foot">
      <a class="btn" href="#/report/order/${encodeURIComponent(o.id)}"
        title="This order's report, invoice and dispatch note - pick what you need">${icon('file')}<span>Report</span></a>
      ${cap('order') ? `<button class="btn primary" data-act="edit-order" data-id="${esc(o.id)}">${icon('pencil')}<span>Edit order</span></button>` : ''}
      ${cap('delete') ? `<button class="btn danger" data-act="delete-order" data-id="${esc(o.id)}">Delete order</button>` : ''}
    </div>
  </div>`;

  patchHtml(host, html);
  refreshBlocks(html);
  // The class is added a frame later so the slide-in has something to move from.
  // If the drawer is closed inside that frame - a click on the order, then the
  // address bar, or a route change - the panel is already empty, and the late
  // frame used to put `open` back on it: an invisible sheet over the whole
  // window that swallowed every click until the page was reloaded.
  requestAnimationFrame(() => {
    if (host.innerHTML && S.open === id) host.classList.add('open');
  });
  // The backdrop is replaced whenever anything above it changes, which takes
  // its listener with it - rebind every time rather than once.
  $$('[data-drawer-close]', host).forEach((el) => {
    el.onclick = el.onclick || closeDrawer;
  });
}

const VERDICT_LABEL = { pass: 'Pass', fail: 'Fail', review: 'Under review' };

function notesHtml(orderId) {
  if (S.notes.orderId !== orderId) {
    if (!S.notes.loading) loadNotes(orderId);
    return '<div class="empty" style="padding:16px">Loading notes...</div>';
  }
  const rows = S.notes.rows || [];
  if (!rows.length) {
    return `<div class="empty" style="padding:22px 12px">
      <div class="empty-ico">${icon('note')}</div>
      <div>Nothing yet. The first entry starts the record.</div>
    </div>`;
  }
  // Each entry is its own small card, the way a conversation reads: a face, who
  // said it and when, the department they belong to, then the line itself. The
  // old flat ledger saved a border per row and cost the thread its people.
  const hueOf = (s) => {
    let h = 0;
    for (const ch of String(s || '?')) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  };
  const deptOf = (n) => {
    const bySub = (S.d.users || []).find((u) => String(u.sub) === String(n.author_sub || ''));
    if (bySub) return bySub.dept || '';
    const byName = (S.d.users || []).find((u) => String(u.name || '') === String(n.author_name || ''));
    return byName ? (byName.dept || '') : '';
  };
  return `<div class="note-list">${rows.map((n) => {
    const v = n.verdict && VERDICT_LABEL[n.verdict] ? n.verdict : null;
    const dept = deptOf(n);
    return `
    <div class="note-row${v ? ' has-verdict' : ''}" title="${esc(String(n.created_at).slice(0, 16).replace('T', ' '))}">
      <span class="note-ava" style="--h:${hueOf(n.author_name)}">${esc(initials(n.author_name || '?', ''))}</span>
      <div class="note-body">
        <div class="note-head">
          <b>${esc(n.author_name || 'Someone')}</b>
          <span class="note-sep">·</span>
          <span>${esc(relTime(n.created_at))}</span>
          ${dept ? `<span class="note-dept">${esc(dept)}</span>` : ''}
          ${v ? `<span class="v-badge v-${v}">${VERDICT_LABEL[v]}</span>` : ''}
          ${n.kind === 'update' ? '<span class="note-kind">update</span>' : ''}
        </div>
        <p>${esc(n.body)}</p>
      </div>
      ${cap('delete') ? `<button class="note-x" data-act="del-note" data-id="${esc(n.order_id)}" data-note="${esc(n.id)}" title="Delete this note" aria-label="Delete note">×</button>` : ''}
    </div>`;
  }).join('')}</div>`;
}

/**
 * The @ token under the caret. Typing "@" starts one; a name narrows it.
 * Returns null when the caret is not inside a mention, so a normal note is
 * never interrupted by a list of names.
 */
function noteMentionAt(box) {
  const caret = box.selectionStart ?? box.value.length;
  const before = box.value.slice(0, caret);
  const m = before.match(/(^|\s)@([\p{L}\p{N}._-]*)$/u);
  if (!m) return null;
  return { start: before.length - m[2].length - 1, end: caret, query: m[2] };
}

/** The small list of people offered for the current @ token. */
function paintNoteMentions(box) {
  const compose = box.closest('.note-compose');
  if (!compose) return;
  const found = noteMentionAt(box);
  let menu = compose.querySelector('.note-mentions');
  if (!found) { if (menu) menu.remove(); return; }
  const q = found.query.toLowerCase();
  const people = (S.d.users || [])
    .filter((u) => u.active !== 0)
    .filter((u) => {
      if (!q) return true;
      return String(u.name || u.email || '').toLowerCase().includes(q);
    })
    .slice(0, 8);
  if (!people.length) { if (menu) menu.remove(); return; }
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'note-mentions';
    const tools = compose.querySelector('.note-tools');
    compose.insertBefore(menu, tools || null);
  }
  menu.dataset.start = String(found.start);
  menu.dataset.end = String(found.end);
  menu.innerHTML = people.map((u) => `
    <button type="button" class="note-mention" data-act="note-mention" data-name="${esc(u.name || u.email || '')}">
      <span class="note-mention-ava">${esc(initials(u.name || u.email || '?', u.email || ''))}</span>
      <span class="note-mention-txt"><b>${esc(u.name || u.email || '')}</b><small>${esc(u.dept || '')}</small></span>
    </button>`).join('');
  menu.querySelector('.note-mention')?.classList.add('is-on');
}

/** Replace the @ token with the chosen name, and leave the caret after it. */
function insertNoteMention(el) {
  const menu = el.closest('.note-mentions');
  const compose = el.closest('.note-compose');
  const box = compose && compose.querySelector('[data-note-input]');
  if (!menu || !box) return;
  const start = Number(menu.dataset.start);
  const end = Number(menu.dataset.end);
  const name = el.dataset.name || '';
  if (!Number.isFinite(start) || !Number.isFinite(end)) return;
  const v = box.value;
  box.value = v.slice(0, start) + '@' + name + ' ' + v.slice(end);
  const pos = start + name.length + 2;
  menu.remove();
  box.focus();
  box.setSelectionRange(pos, pos);
}

/**
 * Which verdict chip is chosen right now.
 *
 * The choice lives in state rather than in the DOM because the card is repainted
 * whenever anything else on the page changes, and a half-typed entry that loses
 * its verdict has to go back and pick again. Repainting only the chips keeps the
 * text in the box.
 */
function paintNoteChalk(orderId, verdict) {
  const card = document.querySelector(`[data-notes="${orderId}"]`)?.closest('.card') || document;
  card.querySelectorAll('[data-act="note-verdict"]').forEach((b) => {
    const on = b.dataset.v === verdict;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const btn = card.querySelector('[data-act="note-verdict-menu"]');
  if (btn) {
    btn.classList.remove('is-empty', 'v-pass', 'v-fail', 'v-review');
    btn.textContent = verdict ? VERDICT_LABEL[verdict] : 'Verdict';
    btn.classList.add(verdict ? 'v-' + verdict : 'is-empty');
    btn.setAttribute('aria-expanded', verdict ? 'true' : 'false');
  }
  const tools = card.querySelector('.note-tools');
  if (tools) tools.classList.toggle('chips-open', !!verdict);
}

async function loadNotes(orderId) {
  if (S.notes.loading) return;
  S.notes.loading = true;
  try {
    const res = await api('/api/orders/' + encodeURIComponent(orderId) + '/notes');
    S.notes.orderId = orderId;
    S.notes.rows = res.notes || [];
  } catch (e) {
    S.notes.orderId = orderId;
    S.notes.rows = [];
  } finally {
    S.notes.loading = false;
  }
  // redraw only the note block so the date pickers and scroll position survive
  const host = document.querySelector(`[data-notes="${orderId}"]`);
  if (host) host.innerHTML = notesHtml(orderId);
  paintNoteCount(orderId);
}

/** The count, written in three places: the head pill and the caption under it. */
function paintNoteCount(orderId) {
  const n = S.notes.orderId === orderId && S.notes.rows ? S.notes.rows.length : 0;
  const pill = document.querySelector(`[data-notes-count="${orderId}"]`);
  if (pill) pill.textContent = n || '';
  const cap = document.querySelector(`[data-notes-caption="${orderId}"]`);
  if (cap) cap.textContent = n ? `${n} ${n === 1 ? 'entry' : 'entries'}` : '';
}

/**
 * Who may be put on a step: the step's own department, and nobody else.
 *
 * Access control decides what a person may *do*; the department decides whose
 * names appear in whose list. The stage table and the Design desk both read this
 * one list, so the two screens can never offer different people.
 */
function stageTeam(m) {
  const seen = new Set();
  return (S.d.deptPeople || []).filter((p) => {
    if (!p.sub || p.account === false) return false;
    const role = String(p.role || '').toLowerCase();
    if (role === 'admin' || role === 'superadmin' || role === 'owner') return false;
    const works = (p.depts || []).some((d) => foldDeptUi(d) === foldDeptUi(m.dept))
      || foldDeptUi(p.dept) === foldDeptUi(m.dept);
    if (!works || seen.has(p.sub)) return false;
    seen.add(p.sub);
    return true;
  });
}

/**
 * The column names above the rows. Written once, so the header and the rows can
 * never drift apart.
 */
function stageHeadHtml() {
  return `<div class="stage-head">
    <span>#</span><span>Stage / Task</span><span>Status</span><span>Planned Date</span>
    <span>Assigned To</span><span>Done Date</span><span>Action</span>
  </div>`;
}

/**
 * A search box inside a picker with many names.
 *
 * Sixteen people in one menu is a list to scroll; one letter is a name. It only
 * appears when the list is long enough to need it.
 */
function pickFilterHtml(count, label) {
  if (Number(count) < 8) return '';
  return `<div class="pick-find"><input type="text" data-pick-find placeholder="Search ${esc(label || 'a name')}…" autocomplete="off" spellcheck="false" aria-label="Filter this list" /></div>`;
}

/**
 * The people on a step, in one line.
 *
 * The field never changes shape: the first name is written out and the rest are
 * counted - "Rohan Suryawanshi +2" - because two names stacked in the box made
 * a shared step look like a different control. Everybody is in the picker,
 * ticked, and in the title. Nobody is dropped from the record; only from the row.
 */
function whoLines(list) {
  const names = list || [];
  const first = names[0] || '';
  const more = names.length - 1;
  return `<span class="who-line" title="${esc(names.join(', '))}"><span class="avatar xs">${esc(initials(first))}</span><span class="who-name">${esc(first)}</span>${more > 0 ? `<span class="who-more" title="${esc(names.slice(1).join(', '))}">+${more}</span>` : ''}</span>`;
}

/**
 * Whether this account may move the names on a step of its own floor.
 *
 * Three ways in, and no more: a manager, somebody already working the step (a
 * team is a list, so a colleague on it may add one more), and the TL - the
 * `das` tick, "Design reassign" - who moves drawings between designers without
 * having to draw them. That last one is scoped to the step's own floor, because
 * a tick is a permission, not a passport: Purchase holding it must not be able
 * to write a designer's name onto a drawing. Everybody else asks.
 */
function stageAssignRight(m, onIt) {
  if (FULL_ROLES.includes(S.d.me.role)) return true;
  if (onIt) return true;
  if (m.key !== 'des' || !cap('das')) return false;
  // The TL is on the floor the step belongs to. `me.depts` is the stored string
  // of extra floors, not a list, so it is not read here; a person who looks after
  // a second floor is a manager, and a manager is `full`.
  return foldDeptUi(S.d.me.dept) === foldDeptUi(m.dept);
}

/**
 * Who works this step - a picker drawn by us rather than a native <select>.
 *
 * The native menu cannot be rounded, cannot show an avatar and drops a grey
 * system list over a dark panel, so the closed control and the list are both
 * ours. The value is applied on choose, exactly like the old select did.
 */
function stagePickHtml(o, m, team, asg, emptyLabel) {
  // The whole team on the step. A stage is worked by two or three people here, so
  // every name is kept and the button says how many more there are.
  const all = (Array.isArray(asg.all) ? asg.all : asg.sub ? [{ sub: asg.sub, name: asg.name }] : [])
    .filter((p) => p && p.sub);
  const names = all.map((p) => p.name || p.sub).filter(Boolean);
  const label = names[0] || emptyLabel || 'Who works this?';
  const mine = all.some((p) => p.sub === S.d.me.sub);
  const full = FULL_ROLES.includes(S.d.me.role);
  // Whoever is already on the step may add a colleague to it; a manager may too;
  // the TL may move drawings between designers. Everybody else asks.
  const canAssign = full || mine || stageAssignRight(m, false);
  const waiting = (S.d.stageRequests || [])
    .filter((r) => r.order_id === o.id && r.stage === m.key);
  const attr = `data-order="${esc(o.id)}" data-stage="${m.key}"`;
  const isOn = (p) => all.some((x) => x.sub === p.sub);
  const act = canAssign ? 'assign-toggle' : 'stage-request';
  return `<div class="pick">
    <button type="button" class="pick-btn${names.length ? ' set' : ''}" data-act="pick-open"
      aria-haspopup="listbox" aria-expanded="false" title="${esc(names.length ? names.join(', ') : 'Who works this step')}">
      ${names.length
        ? `<span class="who-stack pick-stack" title="${esc(names.join(', '))}">${whoLines(names)}</span>${icon('chevron')}`
        : `${icon('user')}<span class="pick-lbl">${esc(label)}</span>${icon('chevron')}`}
    </button>
    <div class="pick-menu" role="listbox" aria-label="Who works this step" hidden>
      ${pickFilterHtml(team.length, 'a name')}
      ${canAssign ? `<button type="button" class="pick-opt${all.length ? '' : ' on'}" role="option"
        aria-selected="${all.length ? 'false' : 'true'}" data-act="assign-toggle" ${attr} data-sub="" data-clear="1">
        ${icon('user')}<span>Nobody yet</span>
      </button>` : ''}
      ${team.map((p) => `
        <button type="button" class="pick-opt${isOn(p) ? ' on' : ''}" role="option"
          aria-selected="${isOn(p) ? 'true' : 'false'}" data-act="${act}" ${attr} data-sub="${esc(p.sub)}">
          <span class="avatar xs">${esc(initials(p.name, p.email))}</span><span>${esc(p.name || p.email)}</span>
        </button>`).join('')}
      ${team.length ? '' : '<span class="pick-empty">Nobody in this team yet</span>'}
      ${canAssign ? '' : `<span class="pick-empty">${all.length ? 'Ask someone to join this step' : 'Ask someone to take this step'}</span>`}
    </div>
    ${waiting.length ? `<span class="pick-waiting" title="${esc(waiting.map((r) => r.to_name || r.to_sub).join(', '))}">waiting: ${esc(waiting.map((r) => (r.to_name || '').split(' ')[0]).filter(Boolean).join(', '))}</span>` : ''}
  </div>`;
}

/**
 * "Design already done?" - the one answer that decides whether the Design step
 * opens finished, with the designer's name on it, or opens as work nobody has
 * taken yet.
 *
 * Two answers, no third: "not decided" read like a box that could be left alone,
 * and a drawing that is neither ready nor waiting is the ghost the shop kept
 * chasing. Yes needs a name beside it; No is honest and needs nothing.
 */
function designReadyField(v) {
  const yes = v === 'yes';
  const opt = (value, text) => `<option value="${value}"${yes === (value === 'yes') ? ' selected' : ''}>${text}</option>`;
  return `<label class="field"><span>Design already done?</span>
    <select name="design_ready" data-pick="design_ready">
      ${opt('no', 'No - a designer has to make it')}
      ${opt('yes', 'Yes - the drawing is ready')}
    </select>
    <small class="sub-line">${yes
      ? 'Design opens finished, dated the confirmation date, and the drawing goes straight to the TL for approval.'
      : 'Design opens as work: it sits in Open orders on the Design desk until a designer accepts it.'}</small></label>`;
}

/** The Design team, ticked at intake: the step opens already knowing whose it is. */
function designersField(o) {
  const team = (S.d.deptPeople || []).filter((p) => p.dept === 'Design' && p.sub);
  if (!team.length) return '';
  const chosen = ((o.asg && o.asg.des && Array.isArray(o.asg.des.all)) ? o.asg.des.all : [])
    .map((p) => p.sub)
    .filter(Boolean);
  return `<div class="field wide" data-designers-field>
    <input type="hidden" name="designers_pick" value="${esc(JSON.stringify(chosen))}" />
    <span>Who made it?</span>
    <div class="chip-picks">${team.map((p) => `
      <button type="button" class="chip-pick${chosen.includes(p.sub) ? ' on' : ''}" data-act="designer-toggle"
        data-sub="${esc(p.sub)}" aria-pressed="${chosen.includes(p.sub) ? 'true' : 'false'}">
        <span class="avatar xs">${esc(initials(p.name, p.email))}</span>${esc(p.name || p.email)}
      </button>`).join('')}</div>
    <p class="field-hint">Who made the drawing. Their names go on the Design row as the people who did it, and the order asks the TL for approval the moment it is saved.</p></div>`;
}

/** The ticked designers, as the ids the order is saved with. */
/**
 * "Already done" is the one answer that makes the designer names matter: they
 * are the people who made the drawing, and the step opens on their name.
 */
function syncDesignersField(form) {
  if (!form) return;
  const pick = form.querySelector('[data-pick="design_ready"]');
  const field = form.querySelector('[data-designers-field]');
  if (!pick || !field) return;
  const ready = pick.value === 'yes';
  field.hidden = !ready;
  field.querySelectorAll('button').forEach((b) => { b.disabled = !ready; });
}

/** The ticked designers, as the ids the order is saved with. */
function pickedDesigners(form) {
  const box = form && form.querySelector('[name="designers_pick"]');
  try {
    const v = JSON.parse((box && box.value) || '[]');
    return Array.isArray(v) ? v.filter(Boolean) : [];
  } catch { return []; }
}

/** Accept or decline an offer of work. */
async function answerWork(el, yes) {
  el.disabled = true;
  try {
    const res = await api('/api/stage-requests/' + encodeURIComponent(el.dataset.id) + (yes ? '/accept' : '/decline'), 'POST', {});
    apply(res); render(); if (S.open) openDrawer(S.open, true);
    toast(yes ? 'Work is yours - it is on you now' : 'Request declined', 'ok');
  } catch (e) {
    toast(e.message, 'err');
    el.disabled = false;
  }
}

/**
 * One step, one row of the stage table.
 *
 *   #   STAGE / TASK        PLANNED   ASSIGNED TO   DONE      PROGRESS  ACTION
 *   2   Design & BOM        03 Dec    Om, Rushi     05 Dec    100%      Reopen v
 *       (Designer) DONE
 *
 * Every row is the same height, whatever is inside it: one line of title, one
 * line of sub-name and state, one row of names. The heights used to follow the
 * content, and a row with two names stood taller than the row above it - a
 * table that changes step as you read it is not a table.
 */
function stageRowHtml(o, m, plan) {
  const actual = o.a ? o.a[m.key] : null;
  // The hand-over is due the moment the order is confirmed; every other stage
  // has a planned date from the planner.
  const planned = m.key === 'sal' ? o.conf_date : plan ? plan[m.key] : null;
  const allowed = cap(m.key);
  // Department-wise, and only that department: the Design step offers designers,
  // Purchase offers purchase, Production offers production. Access control
  // decides *what* a person may do, not who appears in somebody else's list -
  // an admin or the owner is never a candidate for a step's work.
  const team = stageTeam(m);
  const asg = (o.asg || {})[m.key] || {};
  // A step the shop has paused, with the sentence that says why.
  const hold = (o.hold || {})[m.key] || null;
  const by = (o.verif || {})[m.key] || {};
  const onStage = Array.isArray(asg.all) ? asg.all : asg.sub ? [{ sub: asg.sub, name: asg.name }] : [];
  const mine = onStage.some((p) => p.sub === S.d.me.sub);
  const full = FULL_ROLES.includes(S.d.me.role);
  // Steps are numbered by where they sit in the pipeline, 1..8, so a number
  // never repeats - the plan model gave two steps the same one.
  const seq = (S.d.meta.stages.findIndex((s) => s.key === m.key) + 1) || m.no;

  // A step above this one that is still open is what this row is waiting for.
  // Reading the pipeline in order is the only way a later step cannot look
  // further along than an earlier one.
  const idx = S.d.meta.stages.findIndex((s) => s.key === m.key);
  const earlierOpen = S.d.meta.stages.slice(0, Math.max(0, idx)).some((st) => !(o.a || {})[st.key]);
  const isCurrent = !actual && !earlierOpen;

  // The date alone. How long is left belongs with the state, not under the date,
  // because "3d late" is a fact about the step and not about the calendar.
  const planCell = `<span class="date-chip">${icon('calendar')}<span class="date-txt">${esc(planned ? fmt(planned) : '-')}</span></span>`;
  // The date and the person are one fact: this was signed on that day by them.
  const signer = actual ? by.name || asg.name || '' : '';
  const doneCell = actual
    ? `<span class="date-chip ok">${icon('check')}<span class="date-txt">${esc(fmt(actual))}</span></span>
       ${signer ? `<span class="done-by" title="Done by ${esc(signer)}">by ${esc(signer)}</span>` : ''}`
    : '<span class="date-none">-</span>';

  const teamNames = onStage.map((p) => p.name || p.sub).filter(Boolean);
  // Everybody the step is on, one per line, the same structure on every row -
  // the picker when it may still be changed, the names when it may not.
  // Every name is written, so nothing is hidden from the markup; the row shows
  // two and says how many more there are, because a row that grows with the
  // third name makes the table change height as you read it.
  const asgCell = allowed && !actual
    ? stagePickHtml(o, m, team, asg)
    : teamNames.length
      ? `<span class="who-stack${actual ? ' was' : ''}" title="${esc(teamNames.join(', '))}">${whoLines(teamNames)}</span>`
      : `<span class="who-line muted">${esc(actual ? '-' : m.dept + ' team')}</span>`;

  // Production completion before the start is refused by the pipeline order like
  // every other step: the row says Mark Done and the click names what it waits
  // for, instead of swapping its label for a second, different action.
  const verdict = (o.apr || {})[m.key] || null;
  const state = stageChip(o, m, actual, onStage, { earlierOpen, isCurrent });
  // On hold outranks whatever the pipeline would have said: the step is open,
  // somebody is on it, and the reason it is not moving is written down.
  const held = !actual && !!hold;
  const shown = held ? { label: 'On Hold', tone: 'hold', title: hold.note || '' } : state;
  // An icon beside the word, because a status is read before it is read: a tick,
  // a clock, a warning triangle, or two bars for a paused step.
  const stateIcon = shown.tone === 'done' ? 'check' : shown.tone === 'bad' ? 'warn' : shown.tone === 'hold' ? 'pause' : 'clock';
  const stateChip = `<span class="stage-chip ${esc(shown.tone)}" title="${esc(shown.title || '')}">${icon(stateIcon)}<span>${esc(shown.label)}</span></span>`;
  // How long is left sits under the state, in words: a second box beside the
  // date made the row look like a form.
  // An order on hold stops its open steps too: the countdown is not zero, it is
  // not running, and a row that said "-" would read as "no date".
  const orderHeld = !!(o.live && o.live.held);
  const stateCell = `${stateChip}${held
    ? '<span class="cd hold">on hold</span>'
    : orderHeld && !actual
      ? '<span class="cd hold">paused</span>'
      : stageCountdown(o, m.key)}`;
  const changesNote = verdict && verdict.state === 'changes' && verdict.note
    ? `<span class="stage-note" title="${esc(verdict.note)}">"${esc(verdict.note)}"</span>`
    : '';

  // There is no progress bar on a step. The percentage it used to show was not
  // measured - it was derived from the state (0, 10, 25, 55, 100) - so it said
  // the same thing as the chip beside it, in a second language, and cost the
  // row a whole column. The state chip is the truth; the order's own progress
  // is in the drawer header.

  // ── the action, as one control with a menu
  //
  // A row used to grow a second and third button beside the first, and the
  // buttons said different things on different rows. One control, one label for
  // the thing this row is asking for, and the rest of the steps behind a caret.
  const act = [];
  // Every open row carries the same three choices, in the same order - Mark
  // Done, On Hold, Need Changes - because a shop reads one column the same way
  // eight times. A row further down the line used to show nothing at all; now
  // it offers the button and says what it is waiting for.
  const mayMark = allowed && (onStage.length ? (mine || full) : true);
  // The step in front of this one that is still open, if there is one. Until it
  // is done this row cannot be signed off: a drawing cannot be approved before
  // it is drawn, and a batch cannot be inspected before it is made.
  const firstOpenAbove = S.d.meta.stages.slice(0, Math.max(0, idx))
    .find((st) => !(o.a || {})[st.key]);
  const waitLabel = firstOpenAbove ? (firstOpenAbove.label || firstOpenAbove.actual || 'the step above') : '';
  const blockedExtra = `data-wait="${esc(waitLabel)}"`;
  const doneOpt = (label, tone) => (firstOpenAbove
    ? { label, act: 'stage-blocked', icon: 'check', tone: `${tone} blocked`, extra: `${blockedExtra} data-name="${esc(m.label)}"` }
    : { label, act: 'stage-set', icon: 'check', tone, extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}"` });
  const holdOpt = held
    ? { label: 'Resume', act: 'stage-resume', icon: 'play', tone: 'hold', extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}"` }
    : { label: 'On Hold', act: 'stage-hold', icon: 'pause', tone: 'hold', extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}" data-name="${esc(m.label)}"` };
  const changesOpt = {
    label: 'Need Changes', act: 'stage-changes', icon: 'reopen', tone: 'bad',
    extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}" data-name="${esc(m.label)}"`,
  };
  if (!actual && mayMark) {
    act.push(m.key === 'apr' ? doneOpt('Approve', 'ok') : doneOpt('Mark Done', 'ok'));
    // The pause, or the release from it: a step that has said why it is not
    // moving has to be able to say it is moving again. These two are always the
    // second and third line, whatever else the row has to offer.
    act.push(holdOpt, changesOpt);
    if (!onStage.length) {
      act.push({ label: 'Accept', act: 'stage-claim', icon: 'user', tone: 'take', extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}"` });
    }
  }
  if (actual) {
    const mayWithdraw = m.key === 'des' && (!verdict || verdict.state !== 'approved') && mine;
    const mayReopen = full;
    if (mayReopen) act.push({ label: 'Reopen', act: 'stage-reopen', icon: 'reopen', tone: '', extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}" data-name="${esc(m.label)}"` });
    act.push(changesOpt);
    if (mayWithdraw) act.push({ label: 'Withdraw', act: 'stage-clear', icon: 'withdraw', tone: '', extra: `data-id="${esc(o.id)}" data-stage="${esc(m.key)}"` });
  }
  // Always a menu, and the menu repeats the button's own choice first: the three
  // lines the shop asked for are the same three lines on every row.
  const actCell = act.length
    ? `<div class="act-menu">
        <button type="button" class="act-btn ${esc(act[0].tone)}" data-act="act-menu-open"
          aria-haspopup="menu" aria-expanded="false" title="${esc(act.map((a) => a.label).join(' / '))}">
          ${icon(act[0].icon)}<span>${esc(act[0].label)}</span>${icon('chevron')}
        </button>
        <div class="act-list" role="menu" hidden>${act.map((a) => `
          <button type="button" class="act-opt ${esc(a.tone)}" role="menuitem" data-act="${a.act}" ${a.extra}>
            ${icon(a.icon)}<span>${esc(a.label)}</span>
          </button>`).join('')}</div>
      </div>`
    : '<span class="date-none">-</span>';

  return `<div class="stage-row ${actual ? 'done' : ''} ${isCurrent ? 'current' : ''} ${held ? 'held' : ''}">
    <div class="stage-rail" data-lbl="#"><span class="stage-dot ${actual ? 'ok' : isCurrent ? 'now' : ''}">${actual ? icon('check') : esc(String(seq))}</span></div>
    <div class="stage-cell">
      <span class="stage-name">${esc(m.label)}</span>
      <span class="stage-sub">(${esc(m.actual)})</span>
      ${changesNote}
    </div>
    <div class="stage-state" data-lbl="Status">${stateCell}</div>
    <div class="stage-plan" data-lbl="Planned">${planCell}</div>
    <div class="stage-who" data-lbl="Assigned to">${asgCell}</div>
    <div class="stage-done-cell" data-lbl="Done">${doneCell}</div>
    <div class="stage-act">${actCell}</div>
  </div>`;
}

/**
 * Where this step has got to, in one chip.
 *
 * The title of a row is the work ("Material procurement"); this is the state of
 * it, and it is the only place the state is written - a row that repeats itself
 * in two lines is the row nobody reads. Design approval is the one stage with a
 * verdict of its own, because "approved" and "sent back with points" are not the
 * same as "done": the first sends the order on, the second puts it back in a
 * designer's hands.
 */
function stageChip(o, m, actual, onStage, view) {
  // Any step can be sent back with a note, not only the approval: QC finds a
  // crack, Dispatch finds a bent frame. The note is the reason and it outranks
  // whatever the pipeline would otherwise have said.
  const verdict = (o.apr || {})[m.key] || null;
  const state = verdict && verdict.state;
  if (state === 'changes') {
    return { label: m.key === 'apr' ? 'Changes Requested' : 'Changes Needed', tone: 'bad', title: verdict.note || '' };
  }
  if (actual) {
    const words = { sal: 'Done', des: 'Done', apr: 'Approved', mat: 'Done', ps: 'Started', pf: 'Done', qc: 'Cleared', dsp: 'Dispatched' };
    return { label: words[m.key] || 'Done', tone: 'done' };
  }
  if (m.key === 'apr' && state === 'pending') return { label: 'Awaiting', tone: 'wait' };
  // Reading the pipeline in order: a step above this one still open means this
  // one has not started, whatever names happen to be sitting on it.
  if (view && view.earlierOpen) return { label: 'Not Started', tone: 'idle' };
  if ((onStage || []).length) return { label: m.key === 'ps' ? 'In Production' : 'In Progress', tone: 'on' };
  return { label: 'Waiting', tone: 'wait' };
}

/**
 * "kaunsa kaam kitne din mein" - how long this particular step has left.
 * Silent for a finished step, and silent when there is no planned date to
 * measure against, because a made-up number is worse than no number.
 */
function stageCountdown(o, key) {
  if (o.live.rag === 'CLOSED') return '';
  if ((o.a || {})[key]) return '';
  // Only the step the order is actually sitting on gets a countdown. A future
  // step reading "9d late" because an earlier step slipped is just noise.
  const pendingKeys = S.d.meta.stages.filter((m) => m.key !== 'ps' && !(o.a || {})[m.key]).map((m) => m.key);
  if (pendingKeys[0] !== key) return '';
  const d = (o.live.countdown || {})[key];
  if (d === null || d === undefined) return '';
  if (d < 0) return `<span class="cd late">${Math.abs(d)}d late</span>`;
  if (d === 0) return '<span class="cd today">due today</span>';
  return `<span class="cd">${d}d left</span>`;
}

/**
 * How tall a picker's list may be without leaving the card it lives in.
 *
 * Nine departments under a button near the bottom of a card used to run straight
 * past the card's edge and off the screen, with the last row - "+ Custom
 * department…" - out of reach. The list now stops at the card, stops at the
 * window if the card runs past it, and scrolls inside itself instead. A long list
 * of members is a scroll, never a menu hanging over the page.
 */
function pickMenuCap(hostBottom, menuTop, viewportBottom, gap = 10) {
  const bottom = Math.min(hostBottom || 0, viewportBottom || 0);
  const room = Math.floor(bottom - menuTop - gap);
  // Never smaller than a glance, never taller than the screen can take.
  return Math.max(140, Math.min(320, room));
}

/** Sets that height on a real menu (and opens it upwards if the card is short). */
function fitPickMenu(menu, wrap) {
  menu.style.maxHeight = '';
  menu.style.top = '';
  menu.style.bottom = '';
  menu.style.transform = '';
  // A picker on the right-hand side of a narrow screen hangs off the edge, and
  // the page grows a sideways scrollbar that was never there before the click.
  // It is shifted back inside the glass instead - the arrow moves, the menu
  // stays under the button it belongs to.
  const edge = menu.getBoundingClientRect();
  const glass = window.innerWidth || 0;
  if (glass && edge.width) {
    let dx = 0;
    if (edge.right > glass - 8) dx = glass - 8 - edge.right;
    if (edge.left + dx < 8) dx = 8 - edge.left;
    if (Math.abs(dx) > 0.5) menu.style.transform = `translateX(${Math.round(dx)}px)`;
  }
  const host = wrap.closest('.card, .modal, .drawer, .sheet') || document.body;
  const box = host.getBoundingClientRect();
  const top = menu.getBoundingClientRect().top;
  const viewBottom = window.innerHeight || 0;
  menu.style.maxHeight = pickMenuCap(box.bottom, top, viewBottom) + 'px';
  menu.style.overflowY = 'auto';
  const below = Math.min(box.bottom || 0, viewBottom || 0) - top - 10;
  const above = top - 6 - Math.max(box.top || 0, 0);
  if (below < 160 && above > below) {
    menu.style.top = 'auto';
    menu.style.bottom = 'calc(100% + 6px)';
    menu.style.maxHeight = Math.max(140, Math.min(320, Math.floor(above))) + 'px';
  }
}

/** Shut every open picker. Cheap enough to call on any click. */
/**
 * The action menu on a step row.
 *
 * One control per row, and the rest of the step's own actions behind its caret:
 * a done step can still be reopened, a drawing can still be sent back, but none
 * of that sits on the row as a second and third button competing with the one
 * thing the row is asking for.
 */
function closeActMenus() {
  $$('.act-menu.open').forEach((wrap) => {
    wrap.classList.remove('open');
    const list = wrap.querySelector('.act-list');
    if (list) list.hidden = true;
    const btn = wrap.querySelector('.act-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
}

/**
 * Repaint the closed picker from its own ticked options.
 *
 * The menu stays open while names are added, so the button behind it has to say
 * what the list says - otherwise the row reads "one person" until the drawer is
 * reopened, and the second name looks like it did not take.
 */
function paintPick(pick) {
  const btn = pick && pick.querySelector('.pick-btn');
  if (!btn) return;
  const names = Array.from(pick.querySelectorAll('.pick-opt[data-sub]'))
    .filter((o) => o.dataset.sub && o.getAttribute('aria-selected') === 'true')
    .map((o) => (o.querySelector('span:last-child')?.textContent || '').trim())
    .filter(Boolean);
  btn.classList.toggle('set', names.length > 0);
  btn.title = names.length ? names.join(', ') : 'Who works this step';
  btn.innerHTML = names.length
    ? `<span class="who-stack pick-stack" title="${esc(names.join(', '))}">${whoLines(names)}</span>${icon('chevron')}`
    : `${icon('user')}<span class="pick-lbl">Who works this?</span>${icon('chevron')}`;
}

/**
 * Save the ticked team 250ms after the last tick.
 *
 * One call for the whole list rather than one per name: three designers are one
 * write, and a person who ticks two names before the first answer comes back
 * still ends up with both on the step.
 */
const assignSaves = new WeakMap();
function queueAssignSave(pick) {
  const first = pick.querySelector('.pick-opt[data-stage]');
  if (!first) return;
  const { order, stage } = first.dataset;
  const subs = Array.from(pick.querySelectorAll('.pick-opt[data-sub]'))
    .filter((o) => o.dataset.sub && o.getAttribute('aria-selected') === 'true')
    .map((o) => o.dataset.sub);
  clearTimeout(assignSaves.get(pick));
  assignSaves.set(pick, setTimeout(async () => {
    // The tick is already drawn in the menu; the state beside it moves in the
    // same frame, because the row is repainted from the new team and not after
    // the answer. Only the one chip is touched, so the open menu survives.
    const before = (() => {
      const o = (S.d.orders || []).find((x) => x.id === order);
      const a = o && o.asg && o.asg[stage];
      return a ? { ...a } : null;
    })();
    previewStage(order, stage, { subs });
    refreshRowState(pick, order, stage);
    try {
      const res = await api(`/api/orders/${encodeURIComponent(order)}/stages/${encodeURIComponent(stage)}/assign`, 'POST', { subs });
      apply(res);
      refreshRowState(pick, order, stage);
    } catch (e) {
      // Put the step back the way it was before the tick, then say why.
      const o = (S.d.orders || []).find((x) => x.id === order);
      if (o) {
        const next = { ...o, asg: { ...(o.asg || {}) } };
        if (before) next.asg[stage] = before; else delete next.asg[stage];
        S.d.orders = S.d.orders.map((x) => (x.id === order ? next : x));
      }
      refreshRowState(pick, order, stage);
      toast(e.message, 'err');
      if (S.open === order) openDrawer(order, true);
    }
  }, 250));
}

/**
 * The state chip on the row, after a name was added or taken off.
 *
 * The picker itself is left alone - the menu is still open - but the state it
 * feeds ("Waiting" / "In Progress") has to move with it. The chip is the only
 * thing that changes: the row carries no progress bar to re-draw.
 */
function refreshRowState(pick, orderId, stageKey) {
  const holder = pick && pick.closest('.stage-row');
  const o = (S.d.orders || []).find((x) => x.id === orderId);
  const m = ((S.d.meta && S.d.meta.stages) || []).find((x) => x.key === stageKey);
  if (!holder || !o || !m) return;
  const fresh = document.createElement('div');
  fresh.innerHTML = stageRowHtml(o, m, (o.live && o.live.plan) || {});
  const src = fresh.firstElementChild;
  if (!src) return;
  const a = holder.querySelector('.stage-state');
  const b = src.querySelector('.stage-state');
  if (a && b) a.innerHTML = b.innerHTML;
}

function closePicks() {
  $$('.pick.open').forEach((wrap) => {
    wrap.classList.remove('open');
    const menu = wrap.querySelector('.pick-menu');
    if (menu) menu.hidden = true;
    const btn = wrap.querySelector('.pick-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
}

/**
 * An open dialog host with nothing inside it covers the window and eats clicks.
 *
 * Both hosts are full-window boxes: while they carry `open`, every pointer down
 * lands on them and nothing behind them can be pressed. Normally they are
 * closed by their own button, but a late animation frame, a route change in the
 * middle of opening, or an error between drawing and closing can leave one open
 * and empty - the "nothing responds any more" state. This puts the window back:
 * no handler, no dialog, no overlay.
 */
function healOverlays() {
  const modalHost = $('#modal');
  if (modalHost && modalHost.classList.contains('open') && !modalHost.querySelector('.modal, .check-panel')) {
    modalHost.classList.remove('open');
    modalHost.innerHTML = '';
  }
  const drawerHost = $('#drawer');
  if (drawerHost && drawerHost.classList.contains('open') && !drawerHost.innerHTML.trim()) {
    drawerHost.classList.remove('open');
    S.open = null;
    S.openStage = null;
  }
  // The search palette is a third full-window layer, and it closes by hiding
  // itself. Hidden with nothing in it is the same trap.
  const paletteHost = $('#palette');
  if (paletteHost && paletteHost.hidden === false && !paletteHost.innerHTML.trim()) {
    paletteHost.hidden = true;
    if (typeof PALETTE !== 'undefined') PALETTE.open = false;
  }
}
// Captured before the event reaches the overlay, so even the click that found
// the page dead is the one that brings it back.
document.addEventListener('pointerdown', healOverlays, true);

function closeDrawer() {
  S.open = null;
  S.openStage = null;
  const host = $('#drawer');
  host.classList.remove('open');
  host.innerHTML = '';
  // The markup cache has to go with the markup. It used to stay, so opening the
  // same order again found "nothing to paint" and left an empty drawer: the row
  // was clickable and every click did nothing until the page was reloaded.
  host.__html = null;
}

/* ── dispatch log ──────────────────────────────────────────── */
function viewDispatch() {
  const rows = S.d.dispatches;
  const mt = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  const pending = rows.filter((r) => !r.adate).length;
  const byOrder = new Map(S.d.orders.map((o) => [o.id, o]));

  return `
  <div class="grid cols-4">
    ${kpiTile('Dispatch entries', rows.length, 'batches recorded', 'accent')}
    ${kpiTile('Quantity', n1(mt), 'MT dispatched in total', 'green')}
    ${kpiTile('In transit', pending, 'without an actual date', 'amber')}
    ${kpiTile('Orders covered', new Set(rows.map((r) => r.order_id)).size, 'at least one dispatch', 'blue')}
  </div>

  <div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('truck')}</span>
        <div><p class="h-eyebrow">Logistics</p><h3>Dispatch log</h3></div>
      </div>
      <div class="inline">
        <div class="strip">
          <span><b>${rows.length}</b> entries</span>
          <span><b>${n1(mt)}</b> MT</span>
          <span><b>${pending}</b> pending</span>
        </div>
        <a class="btn ghost small" href="#/report/dispatch" title="A4 lorry register - print or save as PDF">Report</a>
        <button class="btn ghost small" data-act="export">Export CSV</button>
        <button class="btn ghost small" data-act="import-dispatches" ${cap('disp') ? '' : 'disabled'}
          title="Import invoices and lorry rows from a CSV">Import</button>
        <button class="btn primary small" data-act="new-dispatch" ${cap('disp') ? '' : 'disabled'}>+ Dispatch entry</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Dispatch</th><th>Order</th><th>Customer</th><th class="num">MT</th><th>Planned</th><th>Actual</th>
          <th>Vehicle</th><th>Transporter</th><th>Invoice</th><th>E-way</th><th>LR</th><th></th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => {
            const o = byOrder.get(r.order_id);
            return `<tr>
              <td><span class="mono">${esc(r.id)}</span>${r.batch ? `<small class="sub-line">${esc(r.batch)}</small>` : ''}</td>
              <td><span class="mono" style="color:var(--accent)">${esc(r.order_id)}</span></td>
              <td>${esc(o ? o.customer : '-')}</td>
              <td class="num">${n1(r.qty)}</td>
              <td>${fmt(r.pdate)}</td>
              <td>${r.adate ? fmt(r.adate) : '<span class="badge amber">pending</span>'}</td>
              <td>${esc(r.vehicle || '-')}</td>
              <td>${esc(r.transporter || '-')}</td>
              <td>${r.invoice
                ? `<a class="mono inv-link" href="#/report/invoice/${encodeURIComponent(r.id)}"
                     title="Invoice for this lorry - print or save as PDF">${esc(r.invoice)}</a>`
                : `<a class="inv-link grey" href="#/report/invoice/${encodeURIComponent(r.id)}"
                     title="No invoice number yet - open the sheet">challan</a>`}</td>
              <td>${esc(r.eway || '-')}</td>
              <td>${esc(r.lr || '-')}</td>
              <td class="num">${cap('delete') ? `<button class="icon-btn" data-act="del-dispatch" data-id="${esc(r.id)}" title="Delete">×</button>` : ''}</td>
            </tr>`;
          }).join('') : `<tr><td colspan="12" class="empty">No dispatch entries yet.</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

/* ── capacity ──────────────────────────────────────────────── */
function viewCapacity() {
  const weeks = S.d.dashboard.capacity;
  const overload = weeks.filter((w) => w.status === 'OVERLOADED').length;
  const free = weeks.reduce((s, w) => s + Math.max(0, w.freeMt), 0);

  return `
  <div class="grid cols-4">
    ${kpiTile('Weeks shown', weeks.length, 'rolling 16-week window', 'accent')}
    ${kpiTile('Overloaded', overload, 'weeks above plant capacity', overload ? 'red' : 'green')}
    ${kpiTile('Free capacity', n1(free), 'MT available in the window', 'green')}
    ${kpiTile('Daily capacity', n1(S.d.settings.cap), 'MT per working day', 'blue')}
  </div>

  <div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('chart')}</span>
        <div><p class="h-eyebrow">Plant</p><h3>Weekly load vs capacity</h3></div>
      </div>
      <span class="hint">Working-day overlap only (weekends and holidays excluded)</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Week</th><th class="num">Working days</th><th class="num">Capacity MT</th>
          <th class="num">Planned load MT</th><th style="width:180px">Utilisation</th><th class="num">Free MT</th><th>Status</th>
        </tr></thead>
        <tbody>
          ${weeks.map((w) => {
            const pct = clampPct(w.utilisation * 100);
            const cls = w.status === 'OVERLOADED' ? 'red' : w.status === 'HIGH' ? 'amber' : '';
            return `<tr>
              <td>${fmt(w.start)} - ${fmt(w.end)}</td>
              <td class="num">${w.workingDays}</td>
              <td class="num">${n1(w.capacityMt)}</td>
              <td class="num">${n1(w.loadMt)}</td>
              <td><span class="prog"><span class="bar ${cls}" style="width:110px"><i style="width:${pct}%"></i></span><b>${pct}%</b></span></td>
              <td class="num">${n1(w.freeMt)}</td>
              <td>${w.status === 'OVERLOADED' ? '<span class="badge red">Overloaded</span>' : w.status === 'HIGH' ? '<span class="badge amber">High</span>' : '<span class="badge green">OK</span>'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  </div>`;
}

/* ── users ─────────────────────────────────────────────────── */
/**
 * The search above a list of people.
 *
 * Filtering happens in the DOM, not in a re-render: the person is typing, and
 * rebuilding the page would take the caret out from under them - on a phone it
 * would take the keyboard with it. The query is remembered under `data-search-key`
 * so a background refresh of the page puts the box back with the same words in
 * it, already filtered.
 *
 * A row is matched on everything it shows plus what people actually type: name,
 * email, phone, every department, the role and the state.
 */
function applySearch(input) {
  const scope = input.closest('[data-search-scope]');
  if (!scope) return;
  const q = String(input.value || '').trim().toLowerCase();
  const rows = [...scope.querySelectorAll('[data-search]')];
  let shown = 0;
  for (const el of rows) {
    // The same ranker the palette and the pickers use: a prefix, a word start,
    // initials and any-order words all match, so one letter already shows names.
    const hit = !q || matchScore(el.dataset.search, q) > 0;
    el.classList.toggle('is-hidden', !hit);
    if (hit) shown += 1;
  }
  // A block whose people have all been filtered out goes away with them,
  // rather than standing there as a heading over nothing.
  for (const group of scope.querySelectorAll('[data-search-group]')) {
    const any = [...group.querySelectorAll('[data-search]')].some((el) => !el.classList.contains('is-hidden'));
    group.classList.toggle('is-hidden', !any);
  }
  const empty = scope.querySelector('[data-search-empty]');
  if (empty) empty.classList.toggle('is-hidden', !q || shown > 0);
  const count = scope.querySelector('[data-search-count]');
  if (count) count.textContent = q ? `${shown} of ${rows.length}` : '';
  if (input.dataset.searchKey) S[input.dataset.searchKey] = input.value;
}

/** Paint every search box on a freshly drawn page from its remembered query. */
function applySearches(root = document) {
  for (const input of root.querySelectorAll('[data-search-input]')) {
    if (input.value) applySearch(input);
  }
}

/**
 * One search box, drawn the same on every page that has a list of people in it.
 *
 * Small and above the card: a list of thirty names does not need a toolbar, it
 * needs somewhere to type a name.
 */
function searchBarHtml(opts = {}) {
  const key = String(opts.key || '');
  const value = key ? String(S[key] || '') : '';
  return `<label class="search-bar">
    <span class="search-ico" aria-hidden="true">${icon('search')}</span>
    <input class="search-input" type="search" data-search-input${key ? ` data-search-key="${esc(key)}"` : ''}
           value="${esc(value)}" placeholder="${esc(opts.placeholder || 'Search people')}"
           aria-label="${esc(opts.label || 'Search people')}" autocomplete="off" spellcheck="false" />
    <span class="search-count" data-search-count></span>
  </label>`;
}

function viewUsers() {
  // Owners first, then A to Z - a directory is read by name, not by creation.
  const users = peopleSorted(S.d.users);
  const canManage = cap('users');
  const depts = S.d.meta.depts;
  const owners = users.filter((u) => u.role === 'owner');
  // The five roles, Owner included: a shop has several owners, and the grant is
  // guarded by the actor's password rather than by leaving it off the list.
  const presets = ['owner', 'admin', 'manager', 'editor', 'viewer'];
  const customs = [...new Set(users.map((u) => u.role))]
    .filter((r) => r && r !== 'owner' && !presets.includes(r));
  const reqs = S.d.accessRequests || [];
  const pending = reqs.filter((r) => r.status === 'pending');
  const decided = reqs.filter((r) => r.status !== 'pending').slice(0, 5);
  // The numbers first, the tables second. "How many people are we?" was a
  // question this page could not answer without counting rows, and the answer
  // sat in a column of avatars somebody had to scroll.
  const activeCount = users.filter((u) => u.active).length;
  // Two switches hold one mailbox: the person's own `mail_off` column and the
  // admin's list in the settings JSON. This page has to show both, because a
  // single "mail off" badge could not say whose decision it was - and an admin
  // reading it had no way to act on the one they own.
  const notify = (S.d.settings && S.d.settings.notify) || {};
  const muteSet = new Set((notify.mailMute || []).map(String));
  const mailWhy = (u) => {
    if (!u.active) return 'disabled';
    if (u.mail_off) return 'self';
    if (muteSet.has(String(u.sub))) return 'admin';
    if (!String(u.email || '').trim()) return 'noemail';
    return '';
  };
  const mailOffCount = users.filter((u) => ['self', 'admin'].includes(mailWhy(u))).length;
  const mailOffNames = users.filter((u) => ['self', 'admin'].includes(mailWhy(u)))
    .map((u) => u.name || u.email || u.sub);
  const mailOffHint = mailOffNames.length
    ? mailOffNames.slice(0, 2).join(', ') + (mailOffNames.length > 2 ? ` +${mailOffNames.length - 2}` : '')
    : 'everybody still gets mail';

  const reqRow = (r, withActions) => `<div class="req-row">
    ${avatarOf(r.sub, r.name, r.email, 'team-ava')}
    <div class="req-main">
      <b>${esc(r.name || r.email || 'User')}</b>
      <span>${esc(reqAsk(r))}${r.note ? ' - ' + esc(r.note) : ''}</span>
      <em>${esc(String(r.created_at).slice(0, 16).replace('T', ' '))}</em>
    </div>
    ${withActions
      ? (r.kind === 'mail'
          ? `<div class="req-actions">
               <button class="btn primary small" data-act="req-approve" data-id="${esc(r.id)}" data-kind="mail" title="Accept it: they get no work email">Keep it off</button>
               <button class="btn ghost small" data-act="req-deny" data-id="${esc(r.id)}" data-kind="mail" title="Switch their work email back on">Turn mail back on</button>
             </div>`
          : r.kind === 'mail-on'
            ? `<div class="req-actions">
                 <button class="btn primary small" data-act="req-approve" data-id="${esc(r.id)}" data-kind="mail-on" title="Take them off the mute list">Switch mail back on</button>
                 <button class="btn ghost small" data-act="req-deny" data-id="${esc(r.id)}" data-kind="mail-on" title="Leave them switched off">Keep it off</button>
               </div>`
          : `<div class="req-actions">
               <button class="btn primary small" data-act="req-approve" data-id="${esc(r.id)}">Approve</button>
               <button class="btn ghost small" data-act="req-deny" data-id="${esc(r.id)}">Deny</button>
             </div>`)
      : `<span class="badge ${r.status === 'approved' ? 'green' : ((r.kind === 'mail' || r.kind === 'mail-on') && r.status === 'denied' ? 'amber' : 'grey')}">${esc(
          r.kind === 'mail'
            ? (r.status === 'approved' ? 'kept off' : r.status === 'denied' ? 'back on' : r.status)
            : r.kind === 'mail-on'
              ? (r.status === 'approved' ? 'back on' : r.status === 'denied' ? 'kept off' : r.status)
              : r.status,
        )}</span>`}
  </div>`;

  const roleList = (current) => {
    // Owner is in every row's list, so a second or third owner is a dropdown
    // away - and the change asks for the actor's own password (see data-user-role).
    const list = presets.slice();
    for (const r of customs) if (!list.includes(r)) list.push(r);
    if (current && !list.includes(current)) list.push(current);
    return list.map((r) => `<option value="${esc(r)}" ${r === current ? 'selected' : ''}>${esc(roleOptionLabel(r))}</option>`).join('')
      + '<option value="__custom__">+ Custom role…</option>';
  };

  const load = S.d.workload || { rows: [], unassigned: 0 };
  // Same order as the directory: owners first, then A to Z.
  const loadRows = peopleSorted(load.rows);

  // People who exist but have never been told: added while the welcome was on
  // hold, or the provider refused the mail. One send reaches exactly them, so
  // pressing it a second time mails nobody twice.
  const held = welcomeHeldSet();
  const owed = welcomeOwed().filter((u) => !held.has(String(u.sub)));
  const owedStrip = canManage && owed.length ? `
  <div class="card welcome-owed" style="margin-bottom:14px">
    <div class="lead">
      <span class="head-ico amber">${icon('mail')}</span>
      <div>
        <p class="h-eyebrow">Welcome mail</p>
        <h3>${owed.length} ${owed.length === 1 ? 'person has' : 'people have'} not been told yet</h3>
        <p class="sub-line" style="margin-top:4px">${esc(owed.slice(0, 3).map((u) => u.name || u.email).join(', '))}${owed.length > 3 ? ` +${owed.length - 3} more` : ''} - each gets their own login and their own password (first name, capital letter, @123). Nobody is mailed twice.</p>
      </div>
    </div>
    <div class="inline" style="gap:8px">
      <button type="button" class="btn primary small" data-act="welcome-pending">Send ${owed.length === 1 ? 'it' : 'them all'} now</button>
      <button type="button" class="btn ghost small" data-act="welcome-later"
        title="Keep the mail waiting and send it from Settings - Mail">Send it later</button>
    </div>
  </div>` : '';

  return `
  <div class="grid cols-4 team-kpis">
    ${kpiTile('Team members', users.length, `${activeCount} active account${activeCount === 1 ? '' : 's'}`, 'accent')}
    ${kpiTile('Waiting on you', pending.length, pending.length ? 'request' + (pending.length === 1 ? '' : 's') + ' to decide' : 'nothing pending', pending.length ? 'amber' : 'green')}
    ${kpiTile('Departments', depts.length, 'each with its own access matrix', 'blue')}
    ${kpiTile('Work email off', mailOffCount, mailOffHint, mailOffCount ? 'amber' : 'green')}
  </div>
  ${owedStrip}

  <div class="card flush" style="margin-bottom:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('chart')}</span>
        <div><p class="h-eyebrow">Workload</p><h3>Who is carrying what</h3></div>
      </div>
      <span class="hint">${load.unassigned} current stage${load.unassigned === 1 ? '' : 's'} unassigned</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Person</th><th>Department</th><th class="num">Open</th><th class="num">Late</th><th class="num">Done · 30d</th></tr></thead>
        <tbody>
          ${loadRows.length ? loadRows.map((r) => `<tr>
            <td>
              <div class="who">
                ${avatarOf(r.sub, r.name, r.email, 'team-ava')}
                <span><span class="cust">${esc(r.name)}</span><small class="sub-line">${esc(roleLabel(r.role))}</small></span>
              </div>
            </td>
            <td>${esc(r.dept || '-')}</td>
            <td class="num">${r.open}</td>
            <td class="num">${r.late ? `<span class="badge amber">${r.late}</span>` : '0'}</td>
            <td class="num">${r.done}</td>
          </tr>`).join('') : '<tr><td colspan="5"><div class="empty">No active accounts yet.</div></td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="sub-line" style="margin:8px 18px 14px">Counts come from stage assignments: open = still to do, late = past its planned date, done = finished in the last 30 days.</p>
  </div>

  <div class="card flush" style="margin-bottom:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico">${icon('users')}</span>
        <div><p class="h-eyebrow">Access control</p><h3>Access requests</h3></div>
      </div>
      <div class="inline">
        <span class="badge ${pending.length ? 'amber' : 'grey'}">${pending.length} pending</span>
        ${canManage ? '<button class="btn ghost small" data-act="request-access">Request for someone</button>' : '<button class="btn primary small" data-act="request-access">Request access</button>'}
      </div>
    </div>
    ${pending.length
      ? `<div class="req-list">${pending.map((r) => reqRow(r, canManage)).join('')}</div>`
      : '<div class="empty">No open requests. A person who needs more access can ask for it themselves and it lands here.</div>'}
    ${decided.length ? `<div class="req-list decided">${decided.map((r) => reqRow(r, false)).join('')}</div>` : ''}
  </div>

  <div class="people-search" data-search-scope>
    ${searchBarHtml({
      key: 'userSearch',
      placeholder: 'Search people - name, email, phone, department, role…',
      label: 'Search the directory',
    })}
  <div class="card flush">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico">${icon('users')}</span>
        <div><p class="h-eyebrow">Directory</p><h3>Accounts</h3></div>
      </div>
      <div class="inline">
        <span class="hint">${owners.length
          ? (owners.length === 1 ? 'Owner: ' : 'Owners: ')
            + esc(owners.slice(0, 3).map((u) => u.name || u.email || u.sub).join(', '))
            + (owners.length > 3 ? ` +${owners.length - 3}` : '')
          : 'No owner account'}</span>
        <a class="btn small ghost" href="#/settings" title="Work email switches live in Settings → Email & AI Dispatch">Mail settings</a>
        ${canManage ? '<button class="btn primary small" data-act="add-user">+ Add user</button>' : ''}
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Person</th><th>Department</th><th>Role</th><th>Status</th><th class="num">Actions</th></tr></thead>
        <tbody>
          ${users.map((u) => {
            const selfFixed = u.sub === S.d.me.sub && (u.role === 'admin' || u.role === 'owner');
            // Everything the row shows, plus the words people actually type:
            // the email without its domain, and every department, not only the
            // first one.
            const hay = [
              u.name, u.email, String(u.email || '').split('@')[0], u.phone,
              u.role, roleLabel(u.role), u.active ? 'enabled active' : 'disabled inactive',
              u.mail_off ? 'mail off' : '', ...deptListOf(u),
            ].filter(Boolean).join(' ').toLowerCase();
            return `<tr data-search="${esc(hay)}">
              <td>
                <div class="who">
                  ${avatarFor(u, 'team-ava')}
                  <span>
                    <span class="cust">${esc(u.name || 'Unnamed')}${u.sub === S.d.me.sub ? ' <span class="badge blue">you</span>' : ''}${u.mail_off ? ` <span class="badge grey" title="They switched work email off themselves${u.mail_off_note ? ': ' + esc(u.mail_off_note) : ''}. Their request is in the list above.">mail off</span>` : ''}${u.welcome_pending && u.email && u.active ? ` <span class="badge amber" title="No welcome mail has reached them yet. Send welcome tries again, and Dispatch logs says what the provider answered.">welcome pending</span>` : ''}</span>
                    <small class="sub-line">${esc(u.email || 'no email on account')}${u.phone ? ' · ' + esc(u.phone) : ''}</small>
                  </span>
                </div>
              </td>
              <td>
                ${(() => {
                  // The primary stays one click away in the select - it is the one
                  // on the card - and everything else is on the row underneath.
                  const list = deptListOf(u);
                  const extra = list.slice(1);
                  return `<select class="role-input" data-user-dept="${esc(u.sub)}" data-current="${esc(u.dept || '')}" ${canManage ? '' : 'disabled'}>
                    <option value="">- none -</option>
                    ${[...new Set([...depts, ...(u.dept ? [u.dept] : []), ...list])].map((d) => opt(d, d, u.dept)).join('')}
                    <option value="__custom__">+ Custom department…</option>
                  </select>
                  ${extra.length ? `<small class="sub-line dept-also" title="Given to this person in Access control">also ${extra.map((d) => `<span class="dept-chip">${esc(d)}</span>`).join(' ')}</small>` : ''}`;
                })()}
              </td>
              <td>
                ${`<select class="role-input" data-user-role="${esc(u.sub)}" data-current="${esc(u.role)}" ${canManage && !selfFixed ? '' : 'disabled'}${selfFixed ? ` title="Your own ${esc(roleLabel(u.role))} role is fixed"` : ''}>
                       ${roleList(u.role)}
                     </select>`}
              </td>
              <td><span class="badge ${u.active ? 'green' : 'grey'}">${u.active ? 'Enabled' : 'Disabled'}</span></td>
              <td class="num">
                ${canManage
                  ? `<div class="inline" style="justify-content:flex-end">
                       <button class="icon-btn" data-act="view-person" data-sub="${esc(u.sub)}" title="View profile" aria-label="View the profile of ${esc(u.name || u.email || 'this person')}">${icon('eye')}</button>
                       <button class="btn ghost small" data-act="reset-password" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Change password</button>
                       <button class="btn small ${u.active ? 'ghost' : 'danger'}" data-act="toggle-user" data-id="${esc(u.sub)}" data-active="${u.active}">${u.active ? 'Disable' : 'Enable'}</button>
                     </div>`
                  : '<span class="sub-line">-</span>'}
              </td>
            </tr>`;
          }).join('')}
          <tr data-search-empty class="is-hidden">
            <td colspan="5"><div class="empty">No one in the directory matches that.</div></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div style="padding:13px 18px;border-top:1px solid var(--line);background:var(--surface-2)">
      <p class="sub-line" style="margin:0">
        Department mapping: ${S.d.meta.depts.map((d) => esc(d)).join(' · ')}.
        A custom role keeps Editor-level access inside that department. Access control is edited per department,
        and only an Owner or an Admin can change it.
      </p>
    </div>
  </div>
  </div>`;
}


/* ── sessions & devices ────────────────────────────────────── */
async function loadSessions() {
  if (S.sessions.loading) return;
  S.sessions.loading = true;
  try {
    const res = await api('/api/sessions');
    S.sessions.rows = res.sessions || [];
    S.sessions.scope = res.scope || 'own';
  } catch (e) {
    S.sessions.rows = [];
    toast(e.message || 'Could not load devices', 'err');
  } finally {
    S.sessions.loading = false;
  }
  await loadPresence();
  if (S.view === 'sessions') render();
}

/**
 * Who has a tab open, straight from the live room.
 *
 * The socket already pushes this list on every connect, close and heartbeat, so
 * this call is the backstop rather than the source: a tab whose upgrade was
 * eaten by a proxy, a laptop that just woke, and the Refresh button all need an
 * answer that does not wait 30 seconds for a frame. Failure is not an error -
 * an empty list is honest, and the socket keeps working on its own.
 */
async function loadPresence() {
  try {
    const res = await api('/api/presence');
    S.sessions.live = Array.isArray(res.here) ? res.here : [];
  } catch {
    S.sessions.live = S.sessions.live || [];
  }
  S.sessions.liveAt = Date.now();
  paintLiveNow();
  // The tiles are drawn from the same list, so the first answer has to reach
  // them; after this one render the socket keeps the panel current by itself.
  if (S.view === 'sessions') render();
}

/** A stage key in the words the rest of the app uses ("des" → "Design"). */
function stageWord(key) {
  const k = String(key || '');
  if (!k) return '';
  const meta = ((S.d && S.d.meta && S.d.meta.stages) || []).find((m) => m.key === k);
  return meta ? (meta.label || meta.name || k) : k;
}

/** The screen a presence entry says it is on, in words a person would use. */
function screenLabel(view) {
  const key = String(view || '').toLowerCase();
  if (!key) return 'the dashboard';
  return (VIEWS[key] && VIEWS[key].title) || (key[0].toUpperCase() + key.slice(1));
}

/**
 * Who is on the dashboard right now, joined to the roster.
 *
 * The socket's own list wins over the fetched one when it is non-empty: it is
 * the newer of the two, because every heartbeat lands there. Two tabs of one
 * account collapse to one row - the server already dedupes them, and this does
 * it again so a reconnect frame cannot briefly show a person twice.
 */
function liveNow() {
  const users = (S.d && S.d.users) || [];
  const bySub = new Map(users.map((u) => [String(u.sub), u]));
  const socket = (typeof LIVE !== 'undefined' && Array.isArray(LIVE.here)) ? LIVE.here : [];
  const list = socket.length ? socket : ((S.sessions && S.sessions.live) || []);
  const seen = new Set();
  const out = [];
  for (const p of list) {
    const sub = String((p && p.sub) || '');
    if (!sub || seen.has(sub)) continue;
    seen.add(sub);
    out.push({ ...p, sub, user: bySub.get(sub) || null });
  }
  return out.sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
}

/** One row per person with a tab open. Re-rendered in place, never a view render. */
function liveNowRows() {
  const me = (S.d && S.d.me && S.d.me.sub) || null;
  const list = liveNow();
  if (!list.length) {
    return `<div class="live-empty">Nobody has the dashboard open right now. A tab shows up here within a second of opening it.</div>`;
  }
  return list.map((p) => {
    const u = p.user || {};
    const name = u.name || p.name || u.email || 'Someone';
    const meta = [u.role ? roleLabel(u.role) : '', u.dept || ''].filter(Boolean).join(' · ');
    const where = screenLabel(p.view);
    const open = p.orderId ? ` · ${esc(String(p.orderId))}` : '';
    const at = Number(p.at) || Date.now();
    // When their session started, if the devices list is loaded - "live 2h 14m"
    // answers "since when", which the heartbeat time alone never does.
    const session = ((S.sessions && S.sessions.rows) || []).find((r) => String(r.sub) === String(p.sub));
    const since = session ? ` · live ${spanWord(session.minutes)}` : '';
    return `<button type="button" class="live-row" data-act="live-person" data-sub="${esc(p.sub)}"
                    title="Device, screen and recent changes for ${esc(name)}">
      ${avatarOf(p.sub, name, u.email || '', 'team-ava')}
      <span class="live-main">
        <b>${esc(name)}${me && String(p.sub) === String(me) ? ' <span class="badge blue">you</span>' : ''}</b>
        <span class="live-meta">${esc(meta ? meta + ' · ' : '')}on ${esc(where)}${open}${esc(since)}</span>
      </span>
      <span class="live-when"><span class="live-dot"></span>${esc(relTime(new Date(at).toISOString()))}</span>
      <span class="live-go">Details →</span>
    </button>`;
  }).join('');
}

/** Writes the live list into whatever is on screen, if it is the devices view. */
function paintLiveNow() {
  const host = typeof document !== 'undefined' ? document.querySelector('[data-live-now]') : null;
  if (!host) return;
  host.innerHTML = liveNowRows();
  const n = liveNow().length;
  const badge = document.querySelector('[data-live-count]');
  if (badge) {
    badge.textContent = `${n} online`;
    badge.classList.toggle('green', n > 0);
    badge.classList.toggle('grey', n === 0);
  }
  const stamp = document.querySelector('[data-live-at]');
  if (stamp) stamp.textContent = 'live · ' + relTime(new Date().toISOString());
}

function relTime(iso) {
  if (!iso) return '-';
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return '-';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function viewSessions() {
  if (!S.sessions.rows && !S.sessions.loading) {
    loadSessions();
    return `<div class="empty">Loading devices…</div>`;
  }
  const rows = S.sessions.rows || [];
  const mine = rows.filter((r) => !r.current);
  const isAdmin = S.sessions.scope === 'all';
  // One presence read per visit; after that the socket frames keep the list
  // current, and Refresh asks again on purpose.
  if (isAdmin && !S.sessions.liveAt) loadPresence();
  const online = liveNow();

  return `
  <div class="grid cols-4">
    ${kpiTile('On the dashboard now', online.length, online.length ? 'open tabs, updating live' : 'nobody has a tab open', online.length ? 'green' : 'blue')}
    ${kpiTile('Signed-in devices', rows.length, isAdmin ? 'across every account' : 'on your account', 'accent')}
    ${kpiTile('This device', 'Active', 'the one you are using now', 'green')}
    ${kpiTile('Others', mine.length, mine.length ? 'sign out anything you do not recognise' : 'nothing else is signed in', mine.length ? 'amber' : 'green')}
  </div>

  ${isAdmin ? `
  <div class="card flush live-card" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico"><span class="live-pulse"></span></span>
        <div>
          <p class="h-eyebrow">Live</p>
          <h3>Who has the dashboard open</h3>
        </div>
      </div>
      <div class="inline" style="gap:10px">
        <span class="badge ${online.length ? 'green' : 'grey'}" data-live-count>${online.length} online</span>
        <span class="hint" data-live-at>live · just now</span>
        <button class="btn ghost small" data-act="sessions-refresh">Refresh</button>
      </div>
    </div>
    <div class="live-list" data-live-now>${liveNowRows()}</div>
    <p class="sub-line" style="margin:10px 18px 14px">
      A heartbeat every 30 seconds, and the moment a tab opens or closes. A tab that goes quiet for 90 seconds drops off on its own.
      Click a name for the device, the screen and what they changed last.
    </p>
  </div>` : ''}

  <div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('shield')}</span>
        <div><p class="h-eyebrow">Security</p><h3>${isAdmin ? 'Every signed-in device' : 'Where you are signed in'}</h3></div>
      </div>
      <div class="inline">
        <button class="btn ghost small" data-act="sessions-refresh">Refresh</button>
        <button class="btn danger small" data-act="revoke-others" ${mine.length ? '' : 'disabled'}>Sign out other devices</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Device</th>${isAdmin ? '<th>Account</th>' : ''}<th>Address</th><th>Signed in</th><th>Last active</th><th></th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr>
            <td>
              <div class="cell-id">
                <span class="dev-ico">${icon(/phone|android|ios/i.test(r.device) ? 'phone' : 'monitor')}</span>
                <div><span class="cust">${esc(r.device)}</span>${r.current ? '<small class="sub-line" style="color:var(--green,#4ade80)">this device</small>' : ''}</div>
              </div>
            </td>
            ${isAdmin ? `<td><span class="cust">${esc((r.user && (r.user.name || r.user.email)) || '-')}</span>${r.user ? `<small class="sub-line">${esc(r.user.email || '')}</small>` : ''}</td>` : ''}
            <td class="mono" style="font-size:11.5px">${esc(r.ip || '-')}</td>
            <td>
              <span>${esc(stampLong(r.created_at))}</span>
              <small class="sub-line">live ${esc(spanWord(r.minutes))}${r.current ? ' · this tab' : ''}</small>
            </td>
            <td title="${esc(stampLong(r.last_seen))}"><span data-rel="${esc(r.last_seen)}">${relTime(r.last_seen)}</span></td>
            <td class="num">
              ${r.current
                ? '<span class="badge green">Current</span>'
                : `<button class="btn ghost small" data-act="revoke-session" data-id="${esc(r.id)}">Sign out</button>`}
            </td>
          </tr>`).join('') : '<tr><td colspan="6" class="empty">No devices found.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div style="padding:13px 18px;border-top:1px solid var(--line);background:var(--surface-2)">
      <p class="sub-line" style="margin:0">
        If you see a device you do not recognise, sign it out and change your password - changing it signs out every other device automatically.
      </p>
    </div>
  </div>`;
}


/**
 * One person's live detail: the device they are on, the screen, the order, and
 * what they changed last.
 *
 * A name in the list answers "who is here"; this answers "what are they doing"
 * - which is the question an owner actually has when two people are editing the
 * same order. The change log is read through /api/activity, the same endpoint
 * and the same permission as the Activity screen, so a person who may not read
 * the audit trail is told that instead of being shown a guess.
 */
async function livePersonModal(sub) {
  const u = ((S.d && S.d.users) || []).find((x) => String(x.sub) === String(sub)) || null;
  const online = liveNow().find((p) => String(p.sub) === String(sub)) || null;
  const devices = (S.sessions.rows || []).filter((r) => String(r.sub) === String(sub));
  const name = (u && (u.name || u.email)) || (online && online.name) || 'Person';

  let changes = null;
  try {
    const res = await api('/api/activity?actor=' + encodeURIComponent(sub) + '&limit=6');
    changes = Array.isArray(res.activity) ? res.activity : [];
  } catch {
    changes = null;
  }

  const row = (k, v, muted) => `<div class="prof-row"><span>${esc(k)}</span><b${muted ? ' class="muted"' : ''}>${v}</b></div>`;
  const beat = online ? relTime(new Date(Number(online.at) || Date.now()).toISOString()) : '-';
  const devRows = devices.length
    ? devices.map((d) => `<div class="live-dev">
        <span class="dev-ico">${icon(/phone|android|ios/i.test(d.device) ? 'phone' : 'monitor')}</span>
        <span class="live-dev-main">
          <b>${esc(d.device)}</b>
          <small>${esc(d.ip || '-')}${
            // touchSession only writes once an hour, so the honest wording is
            // "around": a minute-precise claim here would be a lie most of the
            // time.
            d.last_seen ? ' · last active around ' + esc(relTime(d.last_seen)) : ''}${d.current ? ' · this device' : ''}</small>
        </span>
        ${d.current ? '<span class="badge green">Current</span>'
          : `<button type="button" class="btn ghost small" data-act="revoke-session" data-id="${esc(d.id)}">Sign out</button>`}
      </div>`).join('')
    : '<p class="sub-line" style="margin:0">No device is signed in for this account.</p>';

  const changeRows = changes === null
    ? '<p class="sub-line" style="margin:0">The change log is for the owner and admins.</p>'
    : changes.length
      ? changes.map((e) => `<div class="live-change">
          <span class="live-change-what">${esc(e.detail || e.action || 'changed something')}</span>
          <span class="live-change-when">${esc(relTime(e.at))}</span>
        </div>`).join('')
      : '<p class="sub-line" style="margin:0">Nothing has been changed from this account yet.</p>';

  const body = `
    <div class="prof">
      <div class="prof-head">
        <span class="prof-ava">${avatarOf(sub, name, u ? u.email : '', 'avatar lg')}</span>
        <div class="prof-id">
          <div class="prof-badges">
            <span class="badge ${online ? 'green' : 'grey'}">${online ? 'On the dashboard' : 'Not open'}</span>
            ${u ? `<span class="badge grey">${esc(roleLabel(u.role))}</span>` : ''}
            ${u && u.dept ? `<span class="badge grey">${esc(u.dept)}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="prof-rows">
        ${row('Screen right now', online ? esc(screenLabel(online.view)) : 'closed', !online)}
        ${row('Order open', online && online.orderId
          ? esc(String(online.orderId)) + (online.stage ? ' · ' + esc(stageWord(online.stage)) : '')
          : 'none', !(online && online.orderId))}
        ${row('Last heartbeat', esc(beat), !online)}
        ${row('Devices signed in', String(devices.length), devices.length === 0)}
      </div>
      <h4 class="live-h">Devices</h4>
      <div class="live-devs">${devRows}</div>
      <h4 class="live-h">Recent changes</h4>
      <div class="live-changes">${changeRows}</div>
    </div>`;

  modal({
    title: name,
    sub: [u && u.email, online ? 'on ' + screenLabel(online.view) : 'not on the dashboard'].filter(Boolean).join(' · '),
    wide: true,
    body,
    submit: 'Done',
    onSubmit: async () => closeModal(),
  });
}

/* ── customers ─────────────────────────────────────────────── */
async function loadCustomers() {
  if (S.customers.loading) return;
  S.customers.loading = true;
  try {
    const res = await api('/api/customers');
    S.customers.rows = res.customers || [];
    S.customers.missing = res.missing || [];
    S.customers.fresh = true;
    S.customers.failed = false;
  } catch (e) {
    // One refusal must not turn into a request on every repaint: the table is
    // already drawn from the order book, so the page stays usable and the tile
    // says the master was not read rather than pretending it is empty.
    S.customers.failed = true;
    toast(e.message || 'Could not load customers', 'err');
  } finally {
    S.customers.loading = false;
  }
  if (S.view === 'customers' || S.view === 'report') render();
}

/**
 * The customer list the order book already knows.
 *
 * Every name, its orders and its MT are in the snapshot this page boots from, so
 * the table can be drawn before the server has joined the master to the order
 * book. Contacts, GSTIN and the "not in the master" list are the only things
 * that have to wait - and they arrive on top of this, a moment later.
 */
function customersFromOrders() {
  const by = new Map();
  for (const o of (S.d.orders || [])) {
    const name = String(o.customer || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const row = by.get(key) || {
      id: '', name, orders: 0, open_orders: 0, total_mt: 0, last_order_at: null, active: 1, estimate: true,
    };
    row.orders += 1;
    if (o.status === 'open') row.open_orders += 1;
    row.total_mt += Number(o.mt) || 0;
    const at = String(o.created_at || o.conf_date || '');
    if (at > String(row.last_order_at || '')) row.last_order_at = at;
    by.set(key, row);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/* ── the Design desk ──────────────────────────────────────────
   The designer's own screen, and the TL's board, on one page: what is on your
   desk, what is still in the pool for anybody to take, and which drawings are
   waiting on the TL. It reads the same stage rows the order's Stages card reads,
   so a name accepted here is the name that appears on the pipeline - there is no
   second place to keep in step. */

/** The Design & BOM step, as the plan model defines it. */
function designStage() {
  return ((S.d.meta && S.d.meta.stages) || []).find((m) => m.key === 'des')
    || { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' };
}

/** Everybody on a drawing, however the row happens to be written. */
function designPeople(o) {
  const a = ((o.asg || {}).des) || {};
  if (Array.isArray(a.all) && a.all.length) return a.all.filter((p) => p && p.sub);
  return a.sub ? [{ sub: a.sub, name: a.name }] : [];
}

/** Where this drawing has got to, in the words the desk uses. */
function designState(o) {
  if ((((o.apr || {}).des) || {}).state === 'changes') return { label: 'Changes needed', tone: 'bad', icon: 'warn' };
  if (o.a && o.a.apr) return { label: 'Approved', tone: 'done', icon: 'check' };
  if (o.a && o.a.des) return { label: 'With the TL', tone: 'wait', icon: 'clock' };
  if (designPeople(o).length) return { label: 'In progress', tone: 'on', icon: 'clock' };
  return { label: 'Not started', tone: 'idle', icon: 'clock' };
}

/** How long is left on the drawing - the same number the Stages card shows. */
function designDue(o) {
  const d = (o.live && o.live.countdown || {}).des;
  if (d === null || d === undefined) return { text: '', tone: '' };
  if (d < 0) return { text: `${Math.abs(d)}d late`, tone: 'late' };
  if (d === 0) return { text: 'due today', tone: 'today' };
  return { text: `${d}d left`, tone: '' };
}

/**
 * A person's name from their sub, for the one place a row carries a sub and
 * nothing else: the note on a drawing that was sent back says who asked.
 */
function nameOfSub(sub) {
  if (!sub) return '';
  const people = [...((S.d && S.d.deptPeople) || []), ...((S.d && S.d.users) || [])];
  const hit = people.find((p) => p && p.sub === sub);
  return hit ? String(hit.name || hit.email || '') : '';
}

/**
 * What the Design desk counts in the sidebar.
 *
 * The number that is worth a badge is the work waiting for *this* person on that
 * page: the TL's approval queue if he approves, otherwise his own drawings. A
 * badge on a page you cannot act on is a red dot that never goes away.
 */
function designBadge() {
  if (!S.d || !Array.isArray(S.d.orders)) return 0;
  // Drawn from whatever the snapshot holds: a row without a done-map is a row
  // with nothing done, not a reason to throw on every page in the app.
  const done = (o) => o.a || {};
  const orders = S.d.orders.filter((o) => o && o.status === 'open');
  if (cap('apr')) return orders.filter((o) => done(o).des && !done(o).apr).length;
  const me = (S.d.me || {}).sub;
  return orders.filter((o) => !done(o).des && designPeople(o).some((p) => p.sub === me)).length;
}

/**
 * The desk.
 *
 * Three lists, because there are three questions a design department asks: what
 * is mine, what is nobody's yet, and what is the TL holding. A designer sees the
 * first two; the TL sees the queue and every drawing, with the load on each
 * designer beside it.
 */
function viewDesign() {
  const m = designStage();
  const team = stageTeam(m);
  const me = (S.d.me || {}).sub;
  const full = FULL_ROLES.includes(S.d.me.role);
  const mayApprove = cap('apr');
  const mayAssign = stageAssignRight(m, false);
  // A closed order has nothing left to draw, so it is not on this screen.
  const orders = (S.d.orders || []).filter((o) => o.status === 'open');
  const open = orders.filter((o) => !o.a.des);
  const mine = open.filter((o) => designPeople(o).some((p) => p.sub === me));
  const pool = open.filter((o) => !designPeople(o).length);
  const withTl = orders.filter((o) => o.a.des && !o.a.apr);
  const changes = orders.filter((o) => (((o.apr || {}).des) || {}).state === 'changes');
  const drawing = open.filter((o) => designPeople(o).length);

  // The tabs, in the order the work arrives: the pool first (work nobody has
  // taken), then what is already yours, then the queue, then everything. The
  // order is the workflow, so it is also the order of the cards above.
  const tabs = [
    { id: 'pool', label: 'Open orders', count: pool.length, show: true },
    { id: 'mine', label: 'My work', count: mine.length, show: true },
    { id: 'approve', label: 'Approvals', count: withTl.length, show: mayApprove },
    // Sent back with points is its own list, not the approval queue with a
    // different card above it: these are drawings that need work doing, and a
    // figure that names a list has to open that list.
    { id: 'changes', label: 'Changes needed', count: changes.length, show: true },
    { id: 'all', label: 'All design', count: open.length, show: mayAssign || mayApprove },
  ].filter((t) => t.show);
  // It opens on the pool, every time: the first question of a design floor is
  // "what is not taken yet". My work is one click away and still carries its
  // count, so nothing is hidden by the choice.
  const wanted = S.designTab || 'pool';
  const tab = tabs.some((t) => t.id === wanted) ? wanted : tabs[0].id;
  const isApproval = tab === 'approve';
  const isChanges = tab === 'changes';

  const list = tab === 'mine' ? mine : tab === 'pool' ? pool
    : tab === 'approve' ? withTl : tab === 'changes' ? changes : open;
  const urgency = (o) => {
    const d = (o.live && o.live.countdown || {}).des;
    return d === null || d === undefined ? 9999 : d;
  };
  const ordered = list.slice().sort((a, b) => urgency(a) - urgency(b) || String(a.id).localeCompare(String(b.id)));
  // "Late only" is a switch on the list in front of you, not a fourth tab: the
  // same question is asked of the pool, of your own desk and of the TL's queue.
  const lateAll = ordered.filter((o) => urgency(o) < 0);
  const late = !!S.designLate;
  const shown = late ? lateAll : ordered;
  // The selection is a set of order ids that survives the poll, and it is read
  // back against the list on screen so a drawing that moved off this tab does
  // not stay ticked out of sight.
  const shownIds = new Set(shown.map((o) => o.id));
  const picked = [...(S.dsgPicked || [])].filter((id) => shownIds.has(id));

  // Who is carrying what, for the TL: the list is only useful if it says where
  // the work already sits.
  const load = new Map();
  for (const o of open) {
    for (const p of designPeople(o)) {
      const key = p.name || p.sub;
      load.set(key, (load.get(key) || 0) + 1);
    }
  }
  const loadChips = [...load.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => `<span class="dsg-load">${esc(name)} <b>${n}</b></span>`).join('');

  const empty = {
    mine: ['Nothing on your desk', 'A drawing you accept lands here, with its planned date.'],
    pool: ['No order is waiting for a designer', 'New orders arrive here the moment Sales takes them.'],
    approve: ['Nothing waiting for approval', 'A drawing shows up here the moment its designer submits it.'],
    changes: ['Nothing needs changes', 'A drawing sent back with points sits here until it is redrawn.'],
    all: ['No drawing is open', 'Every order on the book has its design finished and approved.'],
  }[tab];

  const rowHtml = (o) => {
    const st = designState(o);
    const due = designDue(o);
    const plan = ((o.live || {}).plan || {}).des;
    const people = designPeople(o);
    const onIt = people.some((p) => p.sub === me);
    const assignRight = stageAssignRight(m, onIt);
    // A TL may draw too. Accepting is the same act for him as for anybody else -
    // his name on the row - so the button is there whenever he can work the
    // drawing, or move it on his own floor. The floor check is the same one the
    // picker uses, so a `das` tick held by another department opens nothing.
    const canTake = !o.a.des && !people.length && (cap('des') || stageAssignRight(m, false));
    // Who made it, named on the queue rows: those rows carry the decision
    // instead of the picker, so the name has to live in the line above.
    const byLine = people.length
      ? `<span class="dsg-by" title="Drawn by ${esc(people.map((p) => p.name || p.sub).join(', '))}">${icon('user')}${esc(people.map((p) => (p.name || p.sub || '').split(' ')[0]).filter(Boolean).join(', '))}</span>`
      : '';
    // A TL handing out a morning's drawings should not click ten times. The box
    // is on the rows he can move, and only when he can move them.
    // What was asked for, on the row itself: the note is the whole reason the
    // drawing is on this list, and hunting for it in the drawer is how a point
    // gets missed twice.
    const apr = ((o.apr || {}).des) || {};
    const why = isChanges && apr.note
      ? `<div class="dsg-why">${icon('reopen')}
          <div class="dsg-why-txt">
            <b title="${esc(apr.note)}">${esc(apr.note)}</b>
            <small>${esc(nameOfSub(apr.by) || 'Design TL')}${apr.at ? ` · ${fmt(String(apr.at).slice(0, 10))}` : ''}</small>
          </div>
        </div>`
      : '';
    const pickable = assignRight && !isApproval;
    const isPicked = (S.dsgPicked || new Set()).has(o.id);
    return `<div class="dsg-row${pickable ? ' pickable' : ''}">
      ${pickable ? `<label class="dsg-check" title="Select ${esc(o.id)}">
        <input type="checkbox" data-dsg-pick="${esc(o.id)}" ${isPicked ? 'checked' : ''} />
        <i aria-hidden="true">&#10003;</i></label>` : ''}
      <div class="dsg-main">
        <div class="dsg-line">
          <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
          <span class="dsg-cust" title="${esc(o.customer || 'Customer')}">${esc(o.customer || 'Customer')}</span>
          <span class="stage-chip ${esc(st.tone)}">${icon(st.icon)}<span>${esc(st.label)}</span></span>
        </div>
        <div class="dsg-meta">
          <span>${esc(n1(o.kwp))} kWp</span><span class="dot">·</span>
          <span>${esc(n1(o.mt))} MT</span><span class="dot">·</span>
          <span class="dsg-date">${icon('calendar')}${esc(plan ? fmt(plan) : '-')}</span>
          ${due.text ? `<span class="dsg-when ${esc(due.tone)}">${esc(due.text)}</span>` : ''}
          ${isApproval ? byLine : ''}
          ${o.files ? `<button type="button" class="dsg-files" data-act="look" data-id="${esc(o.id)}"
            title="Look at the ${o.files === 1 ? 'file' : o.files + ' files'} on ${esc(o.id)}">${icon('paperclip')}${o.files}</button>` : ''}
          ${(o.priority && o.priority !== 'Normal') ? `<span class="badge grey">${esc(o.priority)}</span>` : ''}
        </div>
        ${why}
      </div>
      <div class="dsg-side">
        ${isApproval
          // The TL's queue is a decision, not a list of names: approve it, or
          // send it back with the points that are wrong. The picker stays on
          // the other tabs, where the question is who does this.
          ? `<div class="dsg-acts">
              <button type="button" class="btn small primary" data-act="stage-set" data-id="${esc(o.id)}" data-stage="apr">${icon('check')} Approve</button>
              <button type="button" class="btn small ghost" data-act="stage-changes" data-id="${esc(o.id)}" data-stage="apr" data-name="Design approval">${icon('reopen')} Changes</button>
            </div>`
          : `${people.length || assignRight
              ? `<div class="dsg-who stage-who">${assignRight
                  ? stagePickHtml(o, m, team, (o.asg || {}).des || {}, 'Assign to')
                  : `<span class="who-stack">${whoLines(people.map((p) => p.name || p.sub))}</span>`}</div>`
              : '<span class="dsg-none">Nobody yet</span>'}
            ${canTake ? `<button type="button" class="btn small primary" data-act="stage-claim" data-id="${esc(o.id)}" data-stage="des">${icon('user')} Accept</button>` : ''}`}
      </div>
    </div>`;
  };

  const waiting = cap('apr')
    ? kpiTile('Awaiting approval', withTl.length, 'drawn, waiting on the TL', withTl.length ? 'blue' : 'green')
    : kpiTile('In progress', drawing.length, 'being drawn right now', 'blue');

  // A figure that names a list opens that list. Each card is the same tab with a
  // number on it, so the number is a way in rather than a thing to read and then
  // go hunting for. A card whose list this account cannot see stays a card.
  //
  // The card never marks itself as the one you are on: the tab above the list
  // says that, and a card lighting up for a tab somebody pressed gives the desk
  // two answers to "where am I", one of them round the wrong way.
  const card = (tabId, html) => (tabs.some((t) => t.id === tabId)
    ? `<button type="button" class="dsg-kpi" data-act="dsg-tab" data-tab="${tabId}"
        title="Show ${esc(tabs.find((t) => t.id === tabId).label)}">${html}</button>`
    : `<div class="dsg-kpi flat">${html}</div>`);

  return `
  <div class="grid cols-4">
    ${card('mine', kpiTile('My work', mine.length, mine.length === 1 ? 'drawing on your desk' : 'drawings on your desk', 'accent'))}
    ${card('pool', kpiTile('Open orders', pool.length, 'waiting to be taken', pool.length ? 'amber' : 'green'))}
    ${card(mayApprove ? 'approve' : 'mine', waiting)}
    ${card('changes', kpiTile('Changes needed', changes.length, 'sent back with points', changes.length ? 'red' : 'green'))}
  </div>

  <div class="card" style="margin-top:14px">
    <div class="dsg-head">
      <div class="lead"><span class="head-ico grey">${icon('pen')}</span>
        <div><p class="h-eyebrow">Design desk</p><h3>${esc(m.label)}</h3></div></div>
      <div class="set-tabs" role="tablist" aria-label="Design desk">
        ${tabs.map((t) => `<button type="button" class="set-tab${t.id === tab ? ' on' : ''}"
          role="tab" aria-selected="${t.id === tab ? 'true' : 'false'}"
          data-act="dsg-tab" data-tab="${esc(t.id)}">${esc(t.label)} <span class="tab-n">${t.count}</span></button>`).join('')}
      </div>
    </div>
    <div class="dsg-bar">
      ${picked.length ? `<div class="dsg-sel">
        <span class="dsg-sel-n">${picked.length} selected</span>
        <label class="dsg-sel-team">
          <select data-dsg-bulk aria-label="Give the selected drawings to">
            <option value="">Assign to…</option>
            ${team.map((p) => `<option value="${esc(p.sub)}">${esc(p.name || p.email || p.sub)}</option>`).join('')}
          </select>
        </label>
        <button type="button" class="btn small primary" data-act="dsg-bulk">${icon('user')} Assign</button>
        <button type="button" class="btn small ghost" data-act="dsg-clear">Clear</button>
      </div>` : ''}
      <button type="button" class="dsg-filter${late ? ' on' : ''}" data-act="dsg-late"
        aria-pressed="${late ? 'true' : 'false'}"
        title="${late ? 'Show every drawing again' : 'Show only the drawings that are late'}">
        ${icon('clock')}<span>Late only</span><b>${lateAll.length}</b>
      </button>
    </div>
    ${tab === 'all' && loadChips ? `<div class="dsg-loads"><span class="dsg-load-lbl">With the designers</span>${loadChips}</div>` : ''}
    ${shown.length
      ? `<div class="dsg-list">${shown.map(rowHtml).join('')}</div>`
      : `<div class="dsg-empty"><strong>${esc(late ? 'Nothing is late' : empty[0])}</strong><span>${esc(late ? 'Every drawing on this list is on time.' : empty[1])}</span></div>`}
  </div>`;
}

/* ── the department desks ───────────────────────────────────────
 *
 * Five floors ask the same question every morning: what is on my desk, what is
 * in the pool, and what is late. The Design desk answered it first and its
 * shape was right, so this is that shape written once and driven from a
 * profile - not four more copies of it.
 *
 * The Design desk keeps its own function and its own words; `viewDesk` is the
 * same idea for the floors that had no screen and no word yet. Every tab here
 * is a question the floor actually asks, and every list is read from the same
 * snapshot the rest of the app draws from: no new endpoint, no new table.
 */

/** The numbered stage meta for a key, or a fallback that still renders. */
function stageMetaFor(key) {
  const meta = (S.d && S.d.meta && Array.isArray(S.d.meta.stages)) ? S.d.meta.stages : [];
  const hit = meta.find((m) => m.key === key);
  if (hit) return hit;
  const fallback = {
    mat: { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' },
    ps: { key: 'ps', no: 4, label: 'Production start', actual: 'Production', dept: 'Production' },
    pf: { key: 'pf', no: 4, label: 'Production completion', actual: 'Production', dept: 'Production' },
    qc: { key: 'qc', no: 5, label: 'QC inspection', actual: 'Quality inspection', dept: 'QA / QC' },
    dsp: { key: 'dsp', no: 6, label: 'Dispatch', actual: 'Packing & dispatch', dept: 'Dispatch' },
  }[key];
  return fallback || { key, no: 0, label: key, actual: key, dept: '' };
}

/** Which floor is the one after this step - the people who find the fault. */
const NEXT_STAGE_OF = { des: 'apr', sal: 'des', apr: 'mat', mat: 'ps', ps: 'pf', pf: 'qc', qc: 'dsp' };

/**
 * The four floors, and the two facts each of them needs.
 *
 * `arrived` is when the order has actually reached this floor - the step before
 * is done, so there is something to work on. `open` is when the floor still has
 * work: a batch stays on the Production floor from the moment it starts until
 * Production is *complete*, which is two ticks, not one. Getting that wrong is
 * how a running batch falls off the floor it is sitting on.
 *
 * `poolKey` is the tick that takes the work into somebody's hands, so the pool
 * and "my work" are cut from the same seam the stage table uses.
 */
const DESK_PROFILES = {
  purchase: {
    stage: 'mat',
    page: 'page_purchase',
    title: 'Purchase desk',
    sub: 'Material to raise, material on its way, and material that is late',
    icon: 'box',
    eyebrow: 'Purchase desk',
    // Material can be raised once the drawing exists - it runs beside approval,
    // which is the same overlap the plan itself makes.
    arrived: (o) => !!((o.a || {}).des),
    open: (o) => !(o.a || {}).mat,
    poolKey: 'mat',
    empty: {
      pool: ['Nothing to raise', 'New orders arrive here as soon as the drawing is done.'],
      mine: ['Nothing on your desk', 'Material you take lands here, with its planned date.'],
      late: ['Nothing is late', 'Every order on this desk is inside its date.'],
      all: ['No material is pending', 'Every order on the book has its material in.'],
    },
    labels: { pool: 'To raise', mine: 'My work', late: 'Late', all: 'All purchase' },
    defaultTab: 'pool',
  },
  production: {
    stage: 'ps',
    page: 'page_production',
    title: 'Production floor',
    sub: 'Batches to start, batches on the floor, and what is running late',
    icon: 'gear',
    eyebrow: 'Production floor',
    arrived: (o) => !!((o.a || {}).mat),
    // Two ticks make one floor: it opens at Production start and closes only at
    // Production completion. Until then the batch is standing in the shop.
    open: (o) => !((o.a || {}).pf),
    poolKey: 'ps',
    empty: {
      pool: ['Nothing to start', 'A batch arrives here when its drawing is approved and its material is in.'],
      mine: ['Nothing on the floor', 'A batch you start lands here until it is finished.'],
      late: ['Nothing is late', 'Every batch on the floor is inside its date.'],
      all: ['No batch is open', 'Every order on the book has been produced.'],
    },
    labels: { pool: 'To start', mine: 'Running', late: 'Late', all: 'All production' },
    defaultTab: 'pool',
  },
  qc: {
    stage: 'qc',
    page: 'page_qc',
    title: 'QC desk',
    sub: 'Inspection coming in, inspection on the sheet, and what failed',
    icon: 'shield',
    eyebrow: 'QC desk',
    arrived: (o) => !!((o.a || {}).pf),
    open: (o) => !(o.a || {}).qc,
    // An inspection is a pool by nature: whoever is free picks it up. There is
    // no "my work" here, and inventing one would draw a second Design desk.
    poolKey: 'qc',
    noMine: true,
    empty: {
      pool: ['Nothing to inspect', 'A batch arrives here the moment Production finishes it.'],
      late: ['Nothing is late', 'Every inspection on this desk is inside its date.'],
      all: ['No inspection is pending', 'Every order on the book has been cleared.'],
    },
    labels: { pool: 'To inspect', late: 'Late', all: 'All inspections' },
    defaultTab: 'pool',
  },
  dispatch: {
    stage: 'dsp',
    page: 'page_dispatchdesk',
    title: 'Dispatch desk',
    sub: 'Ready to load, partly gone, and what is still standing in the yard',
    icon: 'truck',
    eyebrow: 'Dispatch desk',
    arrived: (o) => !!((o.a || {}).qc),
    open: (o) => !(o.a || {}).dsp,
    poolKey: 'dsp',
    empty: {
      pool: ['Nothing is ready', 'An order arrives here when QC clears it.'],
      mine: ['Nothing is being loaded', 'A load you take lands here until the lorry leaves.'],
      late: ['Nothing is late', 'Every load on this desk is inside its date.'],
      all: ['Nothing is waiting to go', 'Every order on the book has left the yard.'],
    },
    labels: { pool: 'Ready to load', mine: 'Loading', late: 'Late', all: 'All dispatch' },
    defaultTab: 'pool',
  },
};

/** The profile for a page, or null when the page is not a desk. */
function deskProfileFor(view) {
  return DESK_PROFILES[view] || null;
}

/** The people on a stage of an order, the same shape the stage table reads. */
function deskPeople(o, stage) {
  const a = ((o.asg || {})[stage]) || {};
  if (Array.isArray(a.all) && a.all.length) return a.all.filter((p) => p && p.sub);
  return a.sub ? [{ sub: a.sub, name: a.name }] : [];
}

/** How long is left on this step - the same number the Stages card shows. */
function deskDue(o, stage) {
  const d = ((o.live && o.live.countdown) || {})[stage];
  if (d === null || d === undefined) return { text: '', tone: '', days: 9999 };
  if (d < 0) return { text: `${Math.abs(d)}d late`, tone: 'late', days: d };
  if (d === 0) return { text: 'due today', tone: 'today', days: d };
  return { text: `${d}d left`, tone: '', days: d };
}

/** Where this order has got to on this step, in the words the floor uses. */
function deskState(o, stage) {
  const appr = ((o.apr || {})[stage]) || {};
  if (appr.state === 'changes') return { label: 'Changes needed', tone: 'bad', icon: 'warn' };
  if ((o.hold || {})[stage]) return { label: 'On hold', tone: 'wait', icon: 'clock' };
  if (o.a && o.a[stage]) return { label: 'Done', tone: 'done', icon: 'check' };
  if (deskPeople(o, stage).length) return { label: 'In progress', tone: 'on', icon: 'clock' };
  return { label: 'Not started', tone: 'idle', icon: 'clock' };
}

/**
 * One floor's desk.
 *
 * Read top to bottom: who am I on this floor, what can I do, which list am I
 * looking at, then draw four cards and the rows behind them. Nothing here
 * writes; accepting, assigning and finishing are the same handlers the stage
 * table already uses, so a desk cannot drift from the drawer.
 */
function viewDesk(view) {
  const P = DESK_PROFILES[view];
  if (!P) return '';
  const m = stageMetaFor(P.stage);
  const stage = P.stage;
  const team = stageTeam(m);
  const me = (S.d.me || {}).sub;
  const mayAct = cap(stage);
  const all = (S.d.orders || []).filter((o) => o && o.status === 'open');

  // What this floor actually has in front of it: the order has reached the
  // floor, and the floor has not finished with it. A closed order is on no
  // desk at all, and an order that has not arrived is on a floor below.
  const live = all.filter((o) => P.arrived(o) && P.open(o));
  const pool = live.filter((o) => !(o.a || {})[P.poolKey] && !deskPeople(o, P.poolKey).length);
  const mine = P.noMine
    ? []
    : live.filter((o) => deskPeople(o, P.poolKey).some((p) => p.sub === me));
  // "Late" is its own list, drawn from the same rows, so the tab and the card
  // above it can never disagree about how many are late.
  const lateAll = live.filter((o) => deskDue(o, stage).days < 0);
  const changes = live.filter((o) => (((o.apr || {})[stage]) || {}).state === 'changes');

  const wanted = (S.deskTab || {})[view];
  const tabIds = ['pool', 'mine', 'late', 'changes', 'all']
    .filter((id) => P.labels[id] && !(id === 'mine' && P.noMine)
      && !(id === 'changes' && !changes.length));
  const countOf = (id) => (id === 'pool' ? pool.length : id === 'mine' ? mine.length
    : id === 'late' ? lateAll.length : id === 'changes' ? changes.length : live.length);
  const tabs = tabIds.map((id) => ({ id, label: P.labels[id], count: countOf(id) }));

  const tab = tabs.some((t) => t.id === wanted) ? wanted : P.defaultTab;
  const list = tab === 'mine' ? mine : tab === 'pool' ? pool
    : tab === 'late' ? lateAll : tab === 'changes' ? changes : live;
  const ordered = list.slice().sort((a, b) =>
    deskDue(a, stage).days - deskDue(b, stage).days || String(a.id).localeCompare(String(b.id)));

  const empty = P.empty[tab] || P.empty.all;
  const load = new Map();
  for (const o of live) {
    for (const p of deskPeople(o, stage)) {
      const key = p.name || p.sub;
      load.set(key, (load.get(key) || 0) + 1);
    }
  }
  const loadChips = [...load.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => `<span class="dsg-load">${esc(name)} <b>${n}</b></span>`).join('');

  const rowHtml = (o) => {
    const st = deskState(o, stage);
    const due = deskDue(o, stage);
    const plan = ((o.live || {}).plan || {})[stage];
    const people = deskPeople(o, stage);
    const onIt = people.some((p) => p.sub === me);
    const assignRight = stageAssignRight(m, onIt);
    const canTake = !(o.a || {})[stage] && !people.length && mayAct;
    const appr = ((o.apr || {})[stage]) || {};
    const why = appr.note
      ? `<div class="dsg-why">${icon('reopen')}
          <div class="dsg-why-txt">
            <b title="${esc(appr.note)}">${esc(appr.note)}</b>
            <small>${esc(nameOfSub(appr.by) || 'a colleague')}${appr.at ? ` · ${fmt(String(appr.at).slice(0, 10))}` : ''}</small>
          </div>
        </div>`
      : '';
    const attr = `data-order="${esc(o.id)}" data-stage="${esc(stage)}"`;
    return `<div class="dsg-row">
      <div class="dsg-main">
        <div class="dsg-line">
          <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
          <span class="dsg-cust" title="${esc(o.customer || 'Customer')}">${esc(o.customer || 'Customer')}</span>
          <span class="stage-chip ${esc(st.tone)}">${icon(st.icon)}<span>${esc(st.label)}</span></span>
        </div>
        <div class="dsg-meta">
          <span>${esc(n1(o.kwp))} kWp</span><span class="dot">·</span>
          <span>${esc(n1(o.mt))} MT</span><span class="dot">·</span>
          <span class="dsg-date">${icon('calendar')}${esc(plan ? fmt(plan) : '-')}</span>
          ${due.text ? `<span class="dsg-when ${esc(due.tone)}">${esc(due.text)}</span>` : ''}
          ${o.files ? `<button type="button" class="dsg-files" data-act="look" data-id="${esc(o.id)}"
            title="Look at the ${o.files === 1 ? 'file' : o.files + ' files'} on ${esc(o.id)}">${icon('paperclip')}${o.files}</button>` : ''}
          ${(o.priority && o.priority !== 'Normal') ? `<span class="badge grey">${esc(o.priority)}</span>` : ''}
        </div>
        ${why}
      </div>
      <div class="dsg-side">
        ${people.length || assignRight
          ? `<div class="dsg-who stage-who">${assignRight
              ? stagePickHtml(o, m, team, (o.asg || {})[stage] || {}, 'Assign to')
              : `<span class="who-stack">${whoLines(people.map((p) => p.name || p.sub))}</span>`}</div>`
          : '<span class="dsg-none">Nobody yet</span>'}
        ${canTake ? `<button type="button" class="btn small primary" data-act="stage-claim" data-id="${esc(o.id)}" data-stage="${esc(stage)}">${icon('user')} Accept</button>` : ''}
      </div>
    </div>`;
  };

  const card = (tabId, html) => (tabs.some((t) => t.id === tabId)
    ? `<button type="button" class="dsg-kpi" data-act="desk-tab" data-tab="${tabId}"
        title="Show ${esc(P.labels[tabId] || tabId)}">${html}</button>`
    : `<div class="dsg-kpi flat">${html}</div>`);

  return `
  <div class="grid cols-4">
    ${card('mine', kpiTile(P.labels.mine || 'My work', mine.length, mine.length === 1 ? 'order on your desk' : 'orders on your desk', 'accent'))}
    ${card('pool', kpiTile(P.labels.pool, pool.length, 'waiting to be taken', pool.length ? 'amber' : 'green'))}
    ${card('late', kpiTile('Late', lateAll.length, 'past their date', lateAll.length ? 'red' : 'green'))}
    ${card('all', kpiTile(P.labels.all, live.length, 'open on this floor', 'blue'))}
  </div>

  <div class="card" style="margin-top:14px">
    <div class="dsg-head">
      <div class="lead"><span class="head-ico grey">${icon(P.icon)}</span>
        <div><p class="h-eyebrow">${esc(P.eyebrow)}</p><h3>${esc(m.label)}</h3></div></div>
      <div class="set-tabs" role="tablist" aria-label="${esc(P.title)}">
        ${tabs.map((t) => `<button type="button" class="set-tab${t.id === tab ? ' on' : ''}"
          role="tab" aria-selected="${t.id === tab ? 'true' : 'false'}"
          data-act="desk-tab" data-tab="${esc(t.id)}">${esc(t.label)} <span class="tab-n">${t.count}</span></button>`).join('')}
      </div>
    </div>
    ${tab === 'all' && loadChips ? `<div class="dsg-loads"><span class="dsg-load-lbl">With the team</span>${loadChips}</div>` : ''}
    ${ordered.length
      ? `<div class="dsg-list">${ordered.map(rowHtml).join('')}</div>`
      : `<div class="dsg-empty"><strong>${esc(empty[0])}</strong><span>${esc(empty[1])}</span></div>`}
  </div>`;
}

/* ── when the lorry leaves ──────────────────────────────────────
 *
 * A load is not dispatched because a step was ticked; it is dispatched when the
 * lorry leaves. These list the orders that are past QC, so the person loading
 * the truck works from the same rows as the person who cleared it.
 */
function dispatchQueue() {
  return (S.d.orders || [])
    .filter((o) => o && o.status === 'open' && (o.a || {}).qc && !(o.a || {}).dsp)
    .sort((a, b) => deskDue(a, 'dsp').days - deskDue(b, 'dsp').days);
}

/** Orders that have started going but not finished: the balance still in the yard. */
function dispatchPartly() {
  return (S.d.orders || [])
    .filter((o) => o && o.status === 'open' && ((o.live || {}).dispatchedMt > 0))
    .sort((a, b) => ((b.live || {}).balanceMt || 0) - ((a.live || {}).balanceMt || 0));
}

/* ── the bill of material, on the order ─────────────────────────
 *
 * The order already says what it weighs. This says what it is made of: the parts
 * on one table, the finish each one needs, and - when it is priced - what the
 * sheet comes to. The sheet is loaded on demand, because a drawer that fetched
 * fourteen lines for every order would cost a request nobody asked for.
 */
const BOM_FINISHES = ['HDG', 'GP', 'GL', 'MS', 'SS', 'Paint'];

function bomLines() {
  return (S.d.bom && S.d.bom.orders && S.d.bom.orders[S.bom.orderId]) || S.bom.lines || [];
}

/** The same arithmetic the Worker uses, on the rows already on screen. */
function bomWeigh(lines, tables) {
  const t = Math.max(1, Number(tables) || 1);
  let kg = 0;
  let pieces = 0;
  for (const l of lines || []) {
    const code = String(l.part_code || '').toUpperCase();
    const name = String(l.component || '').toUpperCase();
    const hardware = code.startsWith('HW') || /\b(BOLT|NUT|WASHER|FASTENER)\b/.test(name);
    const per = Number(l.pc_wt) || (Number(l.length_m) > 0 && Number(l.unit_wt) > 0
      ? Number(l.length_m) * Number(l.unit_wt) : Number(l.unit_wt) || 0);
    if (!hardware) kg += per * (Number(l.qty) || 0) * t;
    pieces += (Number(l.qty) || 0) * t;
  }
  return { kg: Math.round(kg * 100) / 100, pieces };
}

function bomHtml(orderId) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const loaded = S.bom.orderId === orderId;
  // The snapshot carries a sheet only for the orders that have one - an order
  // with no BOM has no key at all, and an older snapshot has no `bom` at all.
  const sent = (S.d.bom && S.d.bom.orders) || {};
  const lines = sent[orderId] || (loaded ? S.bom.lines : []) || [];
  const tables = Math.max(1, Number(o.tables) || 1);
  const can = cap('order');
  if (!lines.length) {
    return `<div class="bom-empty">
      <span>No bill of material on this order.</span>
      ${can ? `<div class="inline" style="margin-top:10px">
        <button class="btn small primary" data-act="bom-pick" data-id="${esc(orderId)}">${icon('box')} Use a configuration</button>
        <button class="btn small ghost" data-act="bom-paste" data-id="${esc(orderId)}">${icon('file')} Paste a sheet</button>
      </div>` : ''}
    </div>`;
  }
  const w = bomWeigh(lines, tables);
  const kwpOf = Number(o.kwp) || 0;
  const perKwp = kwpOf > 0 ? Math.round((w.kg / kwpOf) * 10) / 10 : null;
  return `
  <div class="bom-sum">
    <span class="bom-fig"><b>${n1(w.kg)}</b> kg</span>
    <span class="bom-fig"><b>${w.pieces}</b> pieces</span>
    <span class="bom-fig"><b>${tables}</b> table${tables === 1 ? '' : 's'}</span>
    ${perKwp ? `<span class="bom-fig" title="Kilograms of steel per kWp - the number that catches a wrong sheet"><b>${perKwp}</b> kg/kWp</span>` : ''}
  </div>
  <div class="bom-table">
    <div class="bom-head"><span>#</span><span>Part</span><span>Section</span><span>Finish</span><span class="num">L (m)</span><span class="num">Qty</span></div>
    ${lines.map((l, i) => `<div class="bom-row">
      <span class="mono dim">${esc(l.item_no || i + 1)}</span>
      <span class="bom-part"><b>${esc(l.component)}</b>${l.part_code ? `<small>${esc(l.part_code)}</small>` : ''}</span>
      <span class="bom-sec">${esc(l.section || '-')}</span>
      <span class="fin ${esc(String(l.finish || 'HDG').toLowerCase())}">${esc(l.finish || 'HDG')}</span>
      <span class="num">${l.length_m ? n1(l.length_m) : '-'}</span>
      <span class="num">${n1((Number(l.qty) || 0) * tables)}</span>
    </div>`).join('')}
  </div>
  ${can ? `<div class="inline" style="margin-top:10px">
    <button class="btn small ghost" data-act="bom-pick" data-id="${esc(orderId)}">${icon('box')} Change configuration</button>
    <button class="btn small ghost" data-act="bom-clear" data-id="${esc(orderId)}">Clear sheet</button>
  </div>` : ''}`;
}

/**
 * Pick a configuration for this order.
 *
 * The list is the shop's own product list, and each row carries its weight, so
 * the person choosing can see which sheet is the right one without opening it.
 */
function bomPickModal(orderId) {
  const configs = (S.d.bom && S.d.bom.configs) || [];
  if (!configs.length) {
    toast('No configuration saved yet - paste a sheet instead', 'warn', 'Bill of material');
    return bomPasteModal(orderId);
  }
  modal({
    title: 'Which configuration?',
    sub: 'The sheet is copied onto the order, so editing it later cannot change this order.',
    body: `<div class="bom-picks">${configs.map((c) => {
      const w = bomWeigh(c.lines || [], 1);
      return `<button type="button" class="bom-pick-row" data-act="bom-apply"
        data-id="${esc(orderId)}" data-cfg="${esc(c.id)}">
        <span class="bom-pick-code mono">${esc(c.code)}</span>
        <span class="bom-pick-name">${esc(c.name || c.code)}</span>
        <span class="bom-pick-meta">${(c.lines || []).length} parts · ${n1(w.kg)} kg${c.module_wp ? ` · ${c.module_wp} Wp` : ''}</span>
      </button>`;
    }).join('')}</div>
    <div class="modal-foot-line">
      <button type="button" class="btn ghost small" data-act="bom-paste" data-id="${esc(orderId)}">Paste a one-off sheet instead</button>
    </div>`,
    submit: null,
  });
}

/** Paste the sheet the design floor already keeps. */
function bomPasteModal(orderId) {
  modal({
    title: 'Paste the sheet',
    sub: 'Copy the rows out of Excel and paste them here - tab or comma separated. A heading row is ignored.',
    body: `<textarea class="bom-paste" rows="12" spellcheck="false"
        data-bom-paste placeholder="ITEM NO&#9;PART CODE&#9;COMPONENT DESCRIPTION&#9;PROFILE/SECTION&#9;FINISH&#9;LENGTH (M)&#9;UNIT WT.&#9;WT./PC&#9;ACTUAL WEIGHT&#9;QTY">${esc(S.bomPaste || '')}</textarea>
      <p class="hint">Columns: item no, part code, component, section, finish, length, unit weight, per-piece weight, qty.</p>`,
    submit: 'Save the sheet',
    submitClass: 'primary',
    onSubmit: async (body) => {
      const sheet = body.querySelector('[data-bom-paste]')?.value || '';
      await apiWithDelta(`/api/orders/${encodeURIComponent(orderId)}/bom/paste`, 'POST', {
        sheet, tables: 1, modules: 0, module_wp: 0,
      }).then((res) => {
        loadBom(orderId, true);
        toast('Sheet saved', 'ok', 'Bill of material');
        return res;
      });
    },
  });
}

/** Read the order's sheet, once. */
async function loadBom(orderId, force) {
  if (!force && S.bom.orderId === orderId) return;
  S.bom = { ...S.bom, orderId, loading: true, error: '', lines: [] };
  try {
    const res = await api(`/api/orders/${encodeURIComponent(orderId)}/bom`);
    if (S.bom.orderId !== orderId) return;
    S.bom = { orderId, lines: res.lines || [], totals: res.totals || null, loading: false, error: '' };
    render();
  } catch (e) {
    S.bom = { orderId, lines: [], totals: null, loading: false, error: e.message };
    render();
  }
}

/* ── what the lorry is carrying ─────────────────────────────────
 *
 * The manifest is edited where the lorry is: one row per part, add a row, take a
 * row off, and the footer counts the pieces the way the challan does.
 */
function shipLinesOf(dispatchId) {
  return ((S.d.ship && S.d.ship.lines && S.d.ship.lines[dispatchId]) || [])
    .concat(S.ship.dispatchId === dispatchId ? S.ship.lines : []);
}

/**
 * Edit what a lorry is carrying.
 *
 * A table rather than a form: a lorry holds five to twenty rows, and a form per
 * row is how a feature like this stops being used. Rows can be added, removed and
 * the footer counts the pieces the way the challan's own footer does.
 */
function shipEditModal(dispatchId) {
  const d = (S.d.dispatches || []).find((x) => x.id === dispatchId) || {};
  const start = shipLinesOf(dispatchId).map((l) => ({ ...l }));
  const rows = start.length ? start : [{ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' }];
  shipRows = rows;
  modal({
    title: `What is on ${dispatchId}?`,
    sub: 'One row per part, the way the challan writes it. The total is what the customer counts at the gate.',
    wide: true,
    body: `<div class="ship-edit" data-ship-edit>
      ${shipEditRowsHtml()}
    </div>
    <div class="inline" style="margin-top:10px">
      <button type="button" class="btn ghost small" data-act="ship-add">+ Add a row</button>
      <button type="button" class="btn ghost small" data-act="ship-from-bom" data-id="${esc(dispatchId)}"
        title="Start from the order's sheet, with what is still to go">Fill from the BOM balance</button>
      <span class="hint" data-ship-total>${shipEditTotal()}</span>
    </div>`,
    submit: 'Save the pieces',
    submitClass: 'primary',
    onSubmit: async () => {
      const lines = readShipRows();
      await apiWithDelta(`/api/dispatches/${encodeURIComponent(dispatchId)}/lines`, 'PUT', { lines })
        .then((res) => {
          S.ship = { dispatchId: null, lines: [], loading: false, saving: false };
          toast(`${lines.length} line${lines.length === 1 ? '' : 's'} on the lorry`, 'ok', 'Packing list');
          return res;
        });
    },
  });
}

let shipRows = [];

function shipEditRowsHtml() {
  return `<div class="se-head"><span>Part</span><span>Section</span><span class="num">L (m)</span><span class="num">Qty</span><span>Unit</span><span></span></div>
  ${shipRows.map((r, i) => `<div class="se-row" data-row="${i}">
    <input data-se="component" value="${esc(r.component || '')}" placeholder="Column 100x50x15" aria-label="Part" />
    <input data-se="section" value="${esc(r.section || '')}" placeholder="CLS 100X50X15" aria-label="Section" />
    <input data-se="length_m" value="${r.length_m ?? ''}" type="number" step="0.001" placeholder="1.600" aria-label="Length in metres" />
    <input data-se="qty" value="${r.qty ?? 0}" type="number" step="1" min="0" aria-label="Quantity" />
    <select data-se="unit" aria-label="Unit">
      ${['Nos', 'Mtr', 'Kg', 'Set'].map((u) => `<option value="${u}"${(r.unit || 'Nos') === u ? ' selected' : ''}>${u}</option>`).join('')}
    </select>
    <button type="button" class="icon-btn" data-act="ship-del" data-row="${i}" title="Remove this row">×</button>
  </div>`).join('')}`;
}

function readShipRows() {
  const host = document.querySelector('[data-ship-edit]');
  if (!host) return [];
  return [...host.querySelectorAll('.se-row')].map((row) => {
    const get = (k) => row.querySelector(`[data-se="${k}"]`)?.value || '';
    return {
      component: get('component').trim(),
      section: get('section').trim(),
      length_m: get('length_m') ? Number(get('length_m')) : null,
      qty: Number(get('qty')) || 0,
      unit: get('unit') || 'Nos',
    };
  }).filter((r) => r.component);
}

function shipEditTotal() {
  const rows = readShipRows();
  const pieces = rows.filter((r) => (r.unit || 'Nos') === 'Nos').reduce((n, r) => n + r.qty, 0);
  return `${rows.length} row${rows.length === 1 ? '' : 's'} · ${pieces} Nos`;
}

/**
 * The signature.
 *
 * Three fields, because that is what a POD is: a number, a name, a date. The date
 * defaults to today when a name is given, because the person typing it is holding
 * the paper and today is nearly always right.
 */
function podModal(dispatchId) {
  const d = (S.d.dispatches || []).find((x) => x.id === dispatchId) || {};
  const today = (S.d && S.d.today) || '';
  modal({
    title: 'Proof of delivery',
    sub: 'What the customer signed. This is what makes the load delivered rather than in transit.',
    body: `<div class="pod-form">
      <label class="field"><span>Signed by</span>
        <input data-pod="by" value="${esc(d.pod_by || '')}" placeholder="R. Jadhav, site engineer" /></label>
      <label class="field"><span>On</span>
        <input data-pod="date" type="date" value="${esc(d.pod_date || today)}" /></label>
      <label class="field"><span>POD / LR number</span>
        <input data-pod="no" value="${esc(d.pod_no || '')}" placeholder="Optional" /></label>
      ${d.pod_date ? `<button type="button" class="btn ghost small" data-act="pod-clear" data-id="${esc(dispatchId)}">Remove the signature</button>` : ''}
    </div>`,
    submit: 'Record delivery',
    submitClass: 'primary',
    onSubmit: async () => {
      const get = (k) => document.querySelector(`[data-pod="${k}"]`)?.value || '';
      await apiWithDelta(`/api/dispatches/${encodeURIComponent(dispatchId)}/pod`, 'POST', {
        pod_by: get('by').trim(),
        pod_date: get('date'),
        pod_no: get('no').trim(),
      }).then((res) => {
        toast('Delivery recorded', 'ok', 'Proof of delivery');
        return res;
      });
    },
  });
}

/* ── when the money comes in ──────────────────────────────────
 *
 * The order has carried a value since it was priced. This is when that value is
 * payable, and what has actually arrived against it.
 *
 * The arithmetic below is the same arithmetic as src/pay.ts, mirrored for the
 * same reason orderValue() is mirrored from money.ts: the card must move on the
 * press, and a round trip to divide a number by a hundred is not a feature. The
 * Worker's copy is the one that decides an invoice; this one decides a colour.
 */
const PAY_META = [
  { kind: 'advance', label: 'Advance with the order', short: 'Advance', when: 'buys the steel' },
  { kind: 'before_dispatch', label: 'Before dispatch', short: 'Before dispatch', when: 'lets the lorry out' },
  { kind: 'after_delivery', label: 'After delivery', short: 'After delivery', when: 'follows the signature' },
];

/** The terms on this order, read the way the Worker reads them. */
function payTerms(o) {
  const one = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : 0;
  };
  return {
    advance: one(o && o.pay_advance),
    before_dispatch: one(o && o.pay_before_dispatch),
    after_delivery: one(o && o.pay_after_delivery),
  };
}

/** Every payment recorded against this order, from the snapshot. */
function payRowsOf(orderId) {
  return ((S.d.payments && S.d.payments[orderId]) || []);
}

/**
 * The whole picture: agreed, worth, received.
 *
 * Mirrors `payPlan` in src/pay.ts. Amounts are rounded to the paisa, and a
 * milestone agreed at zero keeps a null amount only when the order is unpriced -
 * a zero-per-cent tranche on a priced order is worth nothing, which is a fact.
 */
function payState(o) {
  const terms = payTerms(o);
  const pct = Math.round((terms.advance + terms.before_dispatch + terms.after_delivery) * 100) / 100;
  const v = orderValue(o);
  const basic = v.rate === null ? null : v.basic;
  const gst = v.gst;
  const contract = basic === null ? null
    : Math.round((basic + (gst === null ? 0 : (basic * gst) / 100)) * 100) / 100;
  const rows = payRowsOf(o.id);
  const received = Math.round(rows.reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
  const milestones = PAY_META.map((m) => {
    const share = terms[m.kind] || 0;
    const amount = contract === null ? null : Math.round(((contract * share) / 100) * 100) / 100;
    const got = Math.round(rows.filter((r) => String(r.kind) === m.kind)
      .reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
    let state = 'open';
    if (amount === null) state = 'unknown';
    else if (amount <= 0) state = 'open';
    else if (got >= amount - 0.005) state = 'paid';
    else if (got > 0) state = 'part';
    return { ...m, pct: share, amount, received: got, remaining: amount === null ? null : Math.round((amount - got) * 100) / 100, state };
  });
  const remaining = contract === null ? null : Math.round((contract - received) * 100) / 100;
  let state;
  if (contract === null) state = 'unpriced';
  else if (pct <= 0) state = 'unset';
  else if (Math.abs(pct - 100) >= 0.005) state = 'short';
  else if (received >= contract - 0.005) state = 'paid';
  else if (received > 0) state = 'part';
  else state = 'due';
  return { terms, pct, whole: Math.abs(pct - 100) < 0.005, basic, gst, contract, milestones, received, remaining, state };
}

/** A share as a person writes it: 10, 12.5, never 10.00. */
function pctLabel(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : String(v);
}

/**
 * The next thing to ask for, in one sentence.
 *
 * Three milestones in a table are decoration. The reason to put terms on the
 * order at all is that somebody can look at it and know what to chase - and a
 * milestone the order has not physically reached is not chased yet.
 */
function payChaseOf(o, p) {
  if (!p || p.state === 'unpriced' || p.state === 'unset' || p.state === 'paid') return null;
  const open = p.milestones.filter((m) => (m.state === 'part' || m.state === 'open')
    && m.remaining !== null && m.remaining > 0);
  if (!open.length) return null;
  const dispatched = (o.live && Number(o.live.dispatchedMt) > 0)
    || (S.d.dispatches || []).some((d) => d.order_id === o.id && d.adate);
  const delivered = (S.d.dispatches || []).some((d) => d.order_id === o.id && d.pod_date);
  const pick = open.find((m) => m.state === 'part')
    || open.find((m) => m.kind === 'advance')
    || (dispatched ? open.find((m) => m.kind === 'before_dispatch') : null)
    || (delivered ? open.find((m) => m.kind === 'after_delivery') : null);
  return pick || null;
}

/**
 * Whether the lorry may leave.
 *
 * The advance counts towards the same gate, so a customer who paid 60% up front
 * has nothing left to pay before dispatch. Read as a fact, not a rule: the shop
 * can always send a lorry when a director says so on the phone, so this draws a
 * warning and never a disabled button.
 */
function payGateCleared(p) {
  if (!p || p.state === 'unpriced' || p.state === 'unset') return true;
  const gate = p.milestones.find((m) => m.kind === 'before_dispatch');
  if (!gate || !gate.amount || gate.amount <= 0) return true;
  const advance = p.milestones.find((m) => m.kind === 'advance');
  return (advance?.received || 0) + (gate.received || 0) >= (advance?.amount || 0) + gate.amount - 0.005;
}

/** The chip that says where the money stands, in one word. */
function payChip(p) {
  if (p.state === 'unpriced') return `<span class="pay-chip plain">${icon('rupee')}Not priced</span>`;
  if (p.state === 'unset') return `<span class="pay-chip plain">${icon('rupee')}No terms yet</span>`;
  if (p.state === 'short') return `<span class="pay-chip warn">${icon('warn')}Adds to ${pctLabel(p.pct)}%</span>`;
  if (p.state === 'paid') return `<span class="pay-chip done">${icon('check')}Paid in full</span>`;
  if (p.state === 'part') return `<span class="pay-chip part">${icon('clock')}${inr(p.received)} of ${inr(p.contract)}</span>`;
  return `<span class="pay-chip due">${icon('clock')}${inr(p.contract)} due</span>`;
}

function payTermsButton(o) {
  const p = payState(o);
  if (!cap('order')) return payChip(p);
  const labels = p.pct > 0
    ? `${pctLabel(p.terms.advance)}/${pctLabel(p.terms.before_dispatch)}/${pctLabel(p.terms.after_delivery)}`
    : 'Set terms';
  return `<div class="inline">${payChip(p)}<button class="btn ghost small" data-act="pay-terms" data-id="${esc(o.id)}"
    title="How this customer pays - a share of the contract at each milestone">${icon('pencil')}<span>${esc(labels)}</span></button></div>`;
}

/**
 * The card.
 *
 * One chip, one sentence saying what is next, and then the three tranches. The
 * sentence is the point: a shop reads it and rings somebody. The table is what
 * they check it against.
 */
function payHtml(orderId) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const p = payState(o);
  const can = cap('order');

  if (p.state === 'unpriced') {
    return `<div class="pay-empty">
      <span>This order has no rate yet, so there is nothing to invoice against it.</span>
      ${can ? `<button class="btn small ghost" data-act="edit-order" data-id="${esc(orderId)}" style="margin-top:10px">${icon('pencil')} Price the order</button>` : ''}
    </div>`;
  }

  const chase = payChaseOf(o, p);
  const gate = payGateCleared(p);
  const rows = payRowsOf(orderId);
  const bar = p.contract && p.contract > 0
    ? Math.min(100, Math.round((p.received / p.contract) * 100))
    : 0;

  return `
  <div class="pay-top">
    <div class="pay-figs">
      <div><span>Contract</span><b>${inr(p.contract)}</b><small>${inr(p.basic)} + ${p.gst === null ? 'no GST' : pctLabel(p.gst) + '% GST'}</small></div>
      <div><span>Received</span><b>${inr(p.received)}</b><small>${rows.length} payment${rows.length === 1 ? '' : 's'} recorded</small></div>
      <div><span>${p.remaining < 0 ? 'Overpaid by' : 'Outstanding'}</span>
        <b class="${p.remaining < 0 ? 'good' : p.remaining > 0 ? 'owed' : ''}">${inr(Math.abs(p.remaining))}</b>
        <small>${p.remaining < 0 ? 'check the payments below' : 'still to come'}</small></div>
    </div>
    <div class="pay-bar" title="${esc(inr(p.received))} of ${esc(inr(p.contract))}">
      <i style="width:${bar}%"></i>
    </div>
  </div>

  ${chase ? `<div class="pay-chase">
      <span class="pay-chase-ico">${icon('clock')}</span>
      <span><b>${esc(chase.short)}</b> - ${inr(chase.remaining)} ${chase.state === 'part' ? 'still outstanding' : 'due'}${chase.kind === 'before_dispatch' ? ', and it is what holds the lorry' : chase.kind === 'after_delivery' ? ', against the signed POD' : ', before steel is bought'}.</span>
    </div>`
    : p.state === 'paid' ? `<div class="pay-chase done"><span class="pay-chase-ico">${icon('check')}</span><span>Paid in full - nothing left to ask for.</span></div>`
    : ''}

  ${!gate ? `<div class="pay-gate">${icon('warn')}<span>Before-dispatch money is not in yet. The lorry can still go - that is the shop's call - but the card will say so until it lands.</span></div>` : ''}

  <div class="pay-miles">
    ${p.milestones.map((m) => {
      const share = m.amount === null ? '-' : inr(m.amount);
      const canAdd = can && m.amount !== null && m.remaining !== null && m.remaining > 0;
      return `<div class="pay-mile ${m.state}">
        <div class="pm-head"><b>${esc(m.short)}</b><span class="pm-pct">${pctLabel(m.pct)}%</span></div>
        <div class="pm-bar"><i style="width:${m.amount && m.amount > 0 ? Math.min(100, Math.round((m.received / m.amount) * 100)) : 0}%"></i></div>
        <div class="pm-foot">
          <span>${m.received > 0 ? inr(m.received) : 'nothing'} of ${share}</span>
          ${m.state === 'paid' ? `<span class="pm-state done">${icon('check')}paid</span>`
            : m.remaining !== null && m.remaining > 0 ? `<span class="pm-state">${inr(m.remaining)} left</span>` : ''}
        </div>
        ${canAdd ? `<button class="btn ghost small pm-add" data-act="pay-add" data-id="${esc(orderId)}" data-kind="${esc(m.kind)}"
          title="Record money received against this tranche">+ Record</button>` : ''}
      </div>`;
    }).join('')}
  </div>

  ${rows.length ? `<div class="pay-rows">
    <div class="pr-head"><span>Received</span><span>Tranche</span><span>Reference</span><span class="num">Amount</span><span></span></div>
    ${rows.map((r) => `<div class="pr-row">
      <span>${r.paid_on ? fmt(r.paid_on) : '-'}</span>
      <span class="dim">${esc((PAY_META.find((m) => m.kind === r.kind) || {}).short || r.kind)}</span>
      <span class="dim">${esc(r.ref || '-')}</span>
      <span class="num">${inr(r.amount)}</span>
      ${cap('order') ? `<button class="icon-btn" data-act="pay-del" data-id="${esc(orderId)}" data-pay="${esc(r.id)}" title="Remove this payment">×</button>` : '<span></span>'}
    </div>`).join('')}
  </div>` : ''}`;
}

/** The three shares, as three numbers. */
function payTermsModal(orderId) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const t = payTerms(o);
  const any = t.advance + t.before_dispatch + t.after_delivery > 0;
  const start = any ? t : { advance: 10, before_dispatch: 50, after_delivery: 40 };
  const field = (k, label, hint, val) => `<label class="field">
    <span>${label}</span>
    <div class="pct-in"><input data-terms="${k}" type="number" min="0" max="100" step="0.5" value="${val}" /> <i>%</i></div>
    <small class="hint">${hint}</small></label>`;
  modal({
    title: 'How does this customer pay?',
    sub: 'A share of the contract at each milestone. The three have to add up to a hundred - anything else is a term that cannot be invoiced against.',
    body: `<div class="terms-form">
      ${field('advance', 'Advance with the order', 'Buys the steel.', start.advance)}
      ${field('before_dispatch', 'Before dispatch', 'What lets the lorry out of the yard.', start.before_dispatch)}
      ${field('after_delivery', 'After delivery', 'Against the signed POD.', start.after_delivery)}
      <div class="terms-sum" data-terms-sum></div>
      <div class="inline" style="margin-top:2px">
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="10,50,40">10 / 50 / 40</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="30,60,10">30 / 60 / 10</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="50,50,0">50 / 50 / 0</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="0,0,100">On delivery</button>
      </div>
    </div>`,
    submit: 'Save terms',
    submitClass: 'primary',
    onSubmit: async (body) => {
      const get = (k) => Number(body.querySelector(`[data-terms="${k}"]`)?.value) || 0;
      const terms = { advance: get('advance'), before_dispatch: get('before_dispatch'), after_delivery: get('after_delivery') };
      // A term that does not add up is saved anyway - it is the shop's commercial
      // record, and the card reports it as short rather than refusing the write.
      await apiWithDelta(`/api/orders/${encodeURIComponent(orderId)}/pay/terms`, 'PUT', { terms })
        .then((res) => {
          previewPatch(o, { pay_advance: terms.advance, pay_before_dispatch: terms.before_dispatch, pay_after_delivery: terms.after_delivery });
          toast('Terms saved', 'ok', 'Payment');
          return res;
        });
    },
  });
  // The sum follows the typing, so a term that does not add up is seen before it
  // is saved rather than after.
  const paintSum = () => {
    const host = document.querySelector('[data-terms-sum]');
    if (!host) return;
    const get = (k) => Number(document.querySelector(`[data-terms="${k}"]`)?.value) || 0;
    const total = Math.round((get('advance') + get('before_dispatch') + get('after_delivery')) * 100) / 100;
    const whole = Math.abs(total - 100) < 0.005;
    host.className = 'terms-sum' + (whole ? ' ok' : ' off');
    host.innerHTML = whole
      ? `${icon('check')} Adds to <b>100%</b> - a whole contract.`
      : `${icon('warn')} Adds to <b>${pctLabel(total)}%</b>${total > 100 ? ' - more than the contract' : ` - ${pctLabel(100 - total)}% short of it`}.`;
  };
  requestAnimationFrame(paintSum);
  document.addEventListener('input', (e) => {
    if (e.target && e.target.closest && e.target.closest('.terms-form')) paintSum();
  }, { once: true });
}

/** Record one transfer. */
function payAddModal(orderId, kind) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const p = payState(o);
  const m = p.milestones.find((x) => x.kind === kind) || p.milestones[0];
  const today = (S.d && S.d.today) || '';
  modal({
    title: `Money received - ${m.short}`,
    sub: m.remaining !== null && m.remaining > 0
      ? `${inr(m.remaining)} is still outstanding on this tranche.`
      : 'This tranche is settled; anything recorded here is extra.',
    body: `<div class="pod-form">
      <label class="field"><span>Amount received</span>
        <input data-pay-field="amount" type="number" min="0" step="0.01"
          value="${m.remaining !== null && m.remaining > 0 ? m.remaining : ''}" placeholder="0.00" /></label>
      <label class="field"><span>Tranche</span>
        <select data-pay-field="kind">${PAY_META.map((x) =>
          `<option value="${x.kind}"${x.kind === kind ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <label class="field"><span>On</span>
        <input data-pay-field="paid_on" type="date" value="${esc(today)}" /></label>
      <label class="field"><span>Reference</span>
        <input data-pay-field="ref" placeholder="NEFT / UTR / cheque number" /></label>
    </div>`,
    submit: 'Record the payment',
    submitClass: 'primary',
    onSubmit: async () => {
      const get = (k) => document.querySelector(`[data-pay-field="${k}"]`)?.value || '';
      const amount = Number(get('amount')) || 0;
      if (!(amount > 0)) { toast('An amount above zero, please', 'err', 'Payment'); return; }
      await apiWithDelta(`/api/orders/${encodeURIComponent(orderId)}/payments`, 'POST', {
        kind: get('kind'), amount, paid_on: get('paid_on'), ref: get('ref').trim(),
      }).then((res) => {
        toast(`${inr(amount)} recorded`, 'ok', 'Payment');
        return res;
      });
    },
  });
}

function viewCustomers() {
  const C = S.customers;
  // This page used to open on "Loading customers…" and stay there until the
  // server had joined the master to the order book - the one screen that made
  // you wait, while every other screen drew from the snapshot it already had.
  // The names and their numbers are in that snapshot too, so the table is drawn
  // from it at once and the master's contacts fill in behind.
  if (!C.fresh && !C.loading && !C.failed) loadCustomers();
  const source = C.rows || customersFromOrders();
  const q = C.q.trim().toLowerCase();
  const rows = source.filter((c) => {
    if (!q) return true;
    return [c.name, c.contact, c.city, c.email, c.phone, c.gstin].filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const totalMt = rows.reduce((s, c) => s + (Number(c.total_mt) || 0), 0);
  const active = source.filter((c) => c.active).length;

  return `
  <div class="grid cols-4">
    ${kpiTile('Customers', source.length, `${active} active`, 'accent')}
    ${kpiTile('Order book', n1(totalMt) + ' MT', 'across the customers shown', 'blue')}
    ${kpiTile('Repeat', source.filter((c) => c.orders > 1).length, 'with more than one order', 'green')}
    ${C.fresh
      ? kpiTile('Not in master', (C.missing || []).length, 'names found in the order book', (C.missing || []).length ? 'amber' : 'green')
      : C.failed
        ? kpiTile('Not in master', 'unknown', 'the master could not be read', 'amber')
        : kpiTile('Not in master', 'checking', 'against the customer master', 'blue')}
  </div>

  ${C.fresh && (C.missing || []).length ? `<div class="note" style="margin-top:14px">
    <strong>${C.missing.length} customer name${C.missing.length === 1 ? '' : 's'} from the order book are not in the master yet.</strong>
    They are already on orders - adding them here just lets you keep contacts, GSTIN and history in one place.
    <div style="flex:1"></div>
    <button class="btn primary small" data-act="customers-backfill">Add all ${C.missing.length} in one click</button>
  </div>` : ''}

  <div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('building')}</span>
        <div><p class="h-eyebrow">Customer master</p><h3>${rows.length} customer${rows.length === 1 ? '' : 's'}</h3></div>
      </div>
      <div class="inline">
        <label class="search-wrap">${icon('search')}
          <input class="search" id="custQ" placeholder="Search name, city, GSTIN…" value="${esc(C.q)}" />
        </label>
        ${cap('order') ? '<button class="btn primary small" data-act="new-customer">+ New customer</button>' : ''}
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Customer</th><th>Contact</th><th>Location</th><th>GSTIN</th>
          <th class="num">Orders</th><th class="num">MT</th><th>Last order</th><th></th></tr></thead>
        <tbody>
          ${rows.length ? rows.map((c) => `<tr class="${c.active ? '' : 'muted'}">
            <td><span class="cust">${esc(c.name)}</span>${c.active ? '' : '<small class="sub-line">inactive</small>'}</td>
            <td>${esc(c.contact || '-')}${c.phone ? `<small class="sub-line">${esc(c.phone)}</small>` : ''}</td>
            <td>${esc([c.city, c.state].filter(Boolean).join(', ') || '-')}</td>
            <td class="mono" style="font-size:11.5px">${esc(c.gstin || '-')}</td>
            <td class="num">${c.orders || 0}${c.open_orders ? `<small class="sub-line">${c.open_orders} open</small>` : ''}</td>
            <td class="num">${n1(c.total_mt)}</td>
            <td>${c.last_order_at ? fmt(String(c.last_order_at).slice(0, 10)) : '-'}</td>
            <td class="num inline" style="justify-content:flex-end">
              ${c.id ? `${cap('order') || cap('send') ? `<a class="btn ghost small" href="#/statement/${encodeURIComponent(c.id)}"
                title="Every invoice against this customer, and what is still to invoice">Statement</a>` : ''}
              ${cap('order') ? `<button class="btn ghost small" data-act="edit-customer" data-id="${esc(c.id)}">Edit</button>` : ''}
              ${cap('delete') ? `<button class="icon-btn" data-act="del-customer" data-id="${esc(c.id)}" data-name="${esc(c.name)}" title="Delete">×</button>` : ''}`
                // A row drawn from the order book has no master record yet, so
                // there is nothing to open yet either: the actions arrive with
                // the master, a moment later.
                : '<span class="hint">reading…</span>'}
            </td>
          </tr>`).join('') : `<tr><td colspan="8" class="empty">${source.length ? 'Nothing matches that search.' : (C.fresh ? 'No customers yet. Add one, or import the names already on your orders.' : 'Reading the customer master…')}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}



/* ── saved views ──────────────────────────────────────────���────
   Filters people rebuild every morning ("my late orders", "this month's
   dispatch") should be a click, not five dropdowns. Stored per browser, which
   keeps it private and needs no migration. */
const VIEW_KEY = 'ars-saved-views';

function savedViews() {
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeSavedViews(list) {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify(list.slice(0, 12))); } catch { /* private mode */ }
}

function currentFilterState() {
  return { q: S.q, status: S.status, rag: S.rag, stage: S.stage };
}

function applyView(id) {
  const v = savedViews().find((x) => x.id === id);
  if (!v) return;
  S.q = v.f.q || '';
  S.status = v.f.status || 'all';
  S.rag = v.f.rag || 'all';
  S.stage = v.f.stage || 'all';
  if (S.view !== 'orders') location.hash = '#/orders';
  render();
  toast(`View “${v.name}” applied`, 'ok');
}

function deleteView(id) {
  writeSavedViews(savedViews().filter((x) => x.id !== id));
  render();
}

function saveViewModal() {
  modal({
    title: 'Save this view',
    sub: 'The filter you are looking at, available in one click next time.',
    body: field('Name *', 'name', '', 'text', 'required maxlength="40" placeholder="Late design work"'),
    submit: 'Save view',
    async onSubmit(data) {
      const name = String(data.name || '').trim();
      if (!name) throw new Error('Give the view a name');
      const list = savedViews().filter((v) => v.name.toLowerCase() !== name.toLowerCase());
      list.unshift({ id: 'v' + Date.now(), name, f: currentFilterState() });
      writeSavedViews(list);
      closeModal();
      render();
      toast('View saved', 'ok');
    },
  });
}

/**
 * The three lines the assistant offered, as buttons.
 *
 * A separate dialog rather than radio buttons inside the first one: the answer
 * to "suggest" is content, and content needs room to be read. Each button is
 * the line itself, so choosing is one tap on the words you liked.
 */
function openNoticeIdeas(ideas) {
  modal({
    title: 'Pick a line',
    sub: 'Added as a notice. It rides at the foot of the briefing on the days you tick.',
    plain: true,
    body: `<div class="notice-ideas">
      ${ideas.map((t) => `<button type="button" class="notice-idea" data-act="notice-idea" data-text="${esc(t)}">${esc(t)}</button>`).join('')}
    </div>
    <div class="form-actions">
      <button type="button" class="btn ghost" data-modal-close>Cancel</button>
    </div>`,
  });
}

function viewChips() {
  const list = savedViews();
  if (!list.length) return '';
  return `<div class="view-chips">
    <span class="vc-label">Saved</span>
    ${list.map((v) => `<span class="view-chip" data-act="apply-view" data-view="${esc(v.id)}" title="${esc(describeFilters(v.f))}">
      ${esc(v.name)}
      <button class="vc-x" data-act="del-view" data-view="${esc(v.id)}" title="Remove this view">×</button>
    </span>`).join('')}
  </div>`;
}

function describeFilters(f) {
  const parts = [];
  if (f.q) parts.push(`search “${f.q}”`);
  if (f.status && f.status !== 'all') parts.push(f.status);
  if (f.rag && f.rag !== 'all') parts.push(f.rag.toLowerCase());
  if (f.stage && f.stage !== 'all') parts.push('stage ' + f.stage);
  return parts.length ? parts.join(' · ') : 'everything';
}

/* ── analytics ─────────────────────────────────────────────── */
const ANALYTICS_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh enough

/* How long a failed analytics read is left alone before trying again. */
const ANALYTICS_RETRY_MS = 20000;

async function loadAnalytics(force = false) {
  const A = S.analytics;
  if (A.loading) return;
  const now = Date.now();
  // A read that failed is remembered. The tab asks again on every repaint while
  // it has no data, so without this a server that keeps refusing turned the
  // screen into a request per frame - a tab that looks frozen and answers no
  // clicks. Twenty seconds, or the Try again button, is the whole backoff.
  if (!force && A.failedAt && now - A.failedAt < ANALYTICS_RETRY_MS) return;
  // If we have fresh data (within TTL), skip the fetch and just render
  if (A.data && now - A.lastFetch < ANALYTICS_TTL_MS) {
    if (S.view === 'analytics') render();
    return;
  }
  A.loading = true;
  try {
    const res = await api('/api/analytics');
    A.data = res.analytics;
    A.lastFetch = now;
    A.failedAt = 0;
    A.error = '';
  } catch (e) {
    A.failedAt = now;
    A.error = e.message || 'Could not load analytics';
    toast(A.error, 'err');
  } finally {
    A.loading = false;
  }
  if (S.view === 'analytics') render();
}

/** A tiny inline bar chart - no chart library, no build weight. */
function bars(rows, pick, opts = {}) {
  const max = Math.max(1, ...rows.map((r) => Number(pick.value(r)) || 0));
  const fmtv = opts.format || ((v) => n1(v));
  return `<div class="bars">${rows.map((r) => {
    const v = Number(pick.value(r)) || 0;
    const w = Math.max(v > 0 ? 3 : 0, Math.round((v / max) * 100));
    return `<div class="bar-row" title="${esc(pick.label(r))}: ${esc(fmtv(v))}">
      <span class="bar-lbl">${esc(pick.label(r))}</span>
      <span class="bar-track"><i class="${pick.tone ? pick.tone(r) : ''}" style="width:${w}%"></i></span>
      <b class="bar-val">${esc(fmtv(v))}</b>
    </div>`;
  }).join('')}</div>`;
}

function viewAnalytics() {
  const A = S.analytics;
  // The snapshot already carries these numbers, so this tab paints in the same
  // frame as every other one instead of waiting on a request of its own. The
  // separate call still runs, but behind the paint: it refreshes what is on
  // screen and never holds it.
  if (!A.data && S.d && S.d.analytics) {
    A.data = S.d.analytics;
    if (!A.loading) loadAnalytics();
  }
  if (!A.data && A.failedAt) {
    // An honest box with a way forward, instead of a spinner that never ends.
    return `<div class="card"><div class="empty" style="padding:26px 18px;gap:10px">
      <div class="empty-ico">${icon('chart')}</div>
      <div><b>Analytics could not be read.</b><br>${esc(A.error || 'The server did not answer.')}</div>
      <button type="button" class="btn primary small" data-act="analytics-retry">Try again</button>
    </div></div>`;
  }
  if (!A.data && !A.loading) {
    loadAnalytics();
    return `<div class="empty">Loading analytics…</div>`;
  }
  // Whatever the server sent, the shape below has a month list, a cycle list and
  // a load list: an empty answer must draw an empty chart, not throw.
  const d = { months: [], cycle: [], load: [], delivery: {}, ...(A.data || {}) };
  const del = d.delivery || {};
  const peak = d.months.reduce((m, x) => (x.mt > (m.mt || 0) ? x : m), { mt: 0 });

  return `
  <div class="grid cols-4">
    ${kpiTile('On-time delivery', del.otif === null ? '-' : del.otif + '%', del.decided ? `${del.onTime} of ${del.decided} closed orders` : 'no closed orders yet', del.otif === null ? 'blue' : del.otif >= 90 ? 'green' : del.otif >= 75 ? 'amber' : 'red')}
    ${kpiTile('Lead time', del.leadTime === null ? '-' : del.leadTime + ' d', 'confirmation to dispatch', 'accent')}
    ${kpiTile('Book to ship', del.monthsOfBook === null ? '-' : del.monthsOfBook + ' mo', 'open MT at recent throughput', 'blue')}
    ${kpiTile('Peak month', n1(peak.mt) + ' MT', peak.label || '-', 'dispatched in the window', 'green')}
  </div>

  <div class="split-2" style="margin-top:14px">
    <div class="card">
      <div class="card-head">
        <div class="lead"><span class="head-ico grey">${icon('chart')}</span>
          <div><p class="h-eyebrow">Throughput</p><h3>Production completed per month</h3></div></div>
        <span class="hint">MT, by production-done date</span>
      </div>
      ${d.months.length ? bars(d.months, {
        label: (r) => r.label,
        value: (r) => r.mt,
        tone: (r) => (r.mt >= (peak.mt || 0) && r.mt > 0 ? 'good' : ''),
      }) : '<div class="empty">No completed production yet.</div>'}
    </div>

    <div class="card">
      <div class="card-head">
        <div class="lead"><span class="head-ico grey">${icon('clock')}</span>
          <div><p class="h-eyebrow">Departments</p><h3>Where the work is sitting</h3></div></div>
        <span class="hint">open orders by current department</span>
      </div>
      ${d.load.length ? bars(d.load, {
        label: (r) => r.dept,
        value: (r) => r.open,
        tone: (r) => (r.late > 0 ? 'bad' : ''),
      }, { format: (v) => String(v) }) : '<div class="empty">Nothing open right now.</div>'}
      ${d.load.some((l) => l.late) ? `<p class="sub-line" style="margin-top:10px">${d.load.filter((l) => l.late).map((l) => `${esc(l.dept)}: ${l.late} late`).join(' · ')}</p>` : ''}
    </div>
  </div>

  <div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead"><span class="head-ico grey">${icon('clock')}</span>
        <div><p class="h-eyebrow">Cycle time</p><h3>How long each stage really takes</h3></div></div>
      <span class="hint">committed date minus the previous stage</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Stage</th><th>Department</th><th class="num">Samples</th><th class="num">Average</th>
          <th class="num">Slowest</th><th class="num">Plan</th><th>Verdict</th></tr></thead>
        <tbody>
          ${d.cycle.length ? d.cycle.map((c) => {
            const over = c.target > 0 && c.avg > c.target;
            return `<tr>
              <td><span class="cust">${esc(c.label)}</span></td>
              <td>${esc(c.dept)}</td>
              <td class="num">${c.samples}</td>
              <td class="num"><b>${c.avg} d</b></td>
              <td class="num">${c.worst} d</td>
              <td class="num">${c.target ? c.target + ' d' : '-'}</td>
              <td>${!c.target ? '<span class="badge grey">no plan</span>'
                : over ? `<span class="badge amber">${Math.round((c.avg - c.target) * 10) / 10} d over</span>`
                : '<span class="badge green">within plan</span>'}</td>
            </tr>`;
          }).join('') : '<tr><td colspan="7" class="empty">Mark some stages done - the cycle times appear here.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div style="padding:13px 18px;border-top:1px solid var(--line);background:var(--surface-2)">
      <p class="sub-line" style="margin:0">
        Average is the arithmetic mean of every completed order; the slowest is the worst single case - that is the one to look at when a customer complains.
      </p>
    </div>
  </div>`;
}

/* ── settings ──────────────────────────────────────────────── */
/**
 * "Email & AI Dispatch" - the card that answers one question: what mail will
 * this workspace send, and who will receive it.
 *
 * Every control below is wired to something the Worker actually enforces, and
 * every control that is not enforced is absent. A dropdown that saves a value
 * nothing reads is worse than no dropdown: it teaches the operator that the
 * screen lies, and they stop trusting the parts that work.
 */
function mailDispatchCard(s, nfy, canEdit, tzNow, channels) {
  const dis = canEdit ? '' : 'disabled';
  // The master switch owns the three below it. While it is off they are shown
  // off and cannot be switched: a lit switch under "System Paused" is a control
  // that lies, and one switch governing the section is the whole point.
  const mailOn = !!nfy.email;
  const kidsDis = mailOn ? dis : 'disabled';
  const days = Array.isArray(nfy.digestDays) && nfy.digestDays.length === 7
    ? nfy.digestDays
    : [false, true, true, true, true, true, true];
  const limit = Number(nfy.mailLimit) || 0;
  const LIMITS = [
    [1, '1 mail / day (Digest only)'],
    [3, 'Up to 3 mails / day'],
    [5, 'Up to 5 mails / day'],
    [0, 'Unlimited critical alerts'],
  ];
  const preset = LIMITS.some(([n]) => n === limit);
  // ── who gets mail ───────────────────────────────────────────────────
  // A blocklist, not an allowlist: everyone with an address is on unless they
  // are muted, so a person added to the CRM tomorrow starts getting the
  // briefing without anyone remembering to switch them on. The list is built
  // from S.d.users, which is the live roster - it is not a saved copy, so it
  // cannot go stale as people join or leave.
  loadMailToday();
  const mute = new Set((nfy.mailMute || []).map(String));
  // Somebody who switched their own work email off is not a switch on this
  // card: the server refuses to put it back on from here, so a checkbox would
  // be a control that lies. They are named under the list instead, with the one
  // fact that matters - the decision was theirs.
  const selfOff = (S.d.users || []).filter((u) => u.active && u.mail_off);
  const recipients = (S.d.users || [])
    .filter((u) => u.active && u.email && !u.mail_off)
    .sort((a, b) => String(a.dept || '~').localeCompare(String(b.dept || '~')) || String(a.name || a.email).localeCompare(String(b.name || b.email)));
  const byDept = new Map();
  for (const u of recipients) {
    const key = u.dept ? String(u.dept) : 'No department';
    if (!byDept.has(key)) byDept.set(key, []);
    byDept.get(key).push(u);
  }
  const mutedCount = recipients.filter((u) => mute.has(String(u.sub))).length;
  const activeNoEmail = (S.d.users || []).filter((u) => u.active && !u.email).length;
  const live = !!nfy.email && !!nfy.digest;
  const timeValue = (nfy.digestAt || '09:00');
  const adminAt = nfy.adminReportAt || timeValue;
  // The routing table: one purpose, one address. The hint under each name says
  // what that stream actually is, so nobody has to guess which one the customer
  // sees.
  const routes = nfy.routes || {};
  const routeRow = (key, label, hint) => {
    const r = routes[key] || {};
    return `<div class="mail-route">
      <div class="mail-route-name"><b>${esc(label)}</b><span>${esc(hint)}</span></div>
      <label class="field"><span>From</span>
        <input data-route="${esc(key)}.from" value="${esc(r.from || '')}" placeholder="name@yourdomain"
               spellcheck="false" autocomplete="off" ${dis} /></label>
      <label class="field"><span>Reply-to</span>
        <input data-route="${esc(key)}.replyTo" value="${esc(r.replyTo || '')}" placeholder="briefing default"
               spellcheck="false" autocomplete="off" ${dis} /></label>
    </div>`;
  };
  const routeRows = [
    routeRow('briefing', 'Morning briefing', 'to everyone, every working morning'),
    routeRow('alert', 'Stage alerts', 'when a step is late or due today'),
    routeRow('admin', 'Admin report', 'the system mail, to the admin - not the owner'),
    routeRow('accounts', 'Accounts mail', 'invoices and challans sent to a customer'),
  ].join('');

  // Notices: lines the admin writes once. They ride at the foot of the briefing
  // on the days chosen, at most one a day - never a second envelope for one
  // sentence.
  const notices = Array.isArray(nfy.notices) ? nfy.notices : [];
  const noticeRow = (n) => `<div class="mail-notice ${n.on ? '' : 'is-off'}">
      <div class="mail-notice-text">${esc(n.text)}</div>
      <div class="day-row">${[1, 2, 3, 4, 5, 6, 0].map((d) =>
        `<button type="button" class="day-pill ${(n.days || []).includes(d) ? 'on' : 'off'}"
                 data-act="notice-day" data-notice="${esc(n.id)}" data-day="${d}" ${dis}
                 title="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}"
           >${'MTWTFSS'[d === 0 ? 6 : d - 1]}</button>`).join('')}</div>
      <label class="switch small" title="${mailOn ? (n.on ? 'In the briefing' : 'Saved, not sent') : 'Mail is paused - saved, not sent'}">
        <input type="checkbox" data-notice-on="${esc(n.id)}" ${mailOn && n.on ? 'checked' : ''} ${kidsDis} />
        <span class="switch-track"><span class="switch-dot"></span></span></label>
      <button type="button" class="icon-btn" data-act="notice-del" data-notice="${esc(n.id)}" ${dis}
              aria-label="Delete this line">✕</button>
    </div>`;
  const noticeRows = notices.length
    ? notices.map(noticeRow).join('')
    : `<p class="sub-line" style="margin:0 0 4px">Nothing saved yet. Type a line, tick the days it should ride on, then press <b>Add line</b> - it appears at the foot of that morning's briefing, never as a separate mail.</p>`;

  return `
  <div class="card mail-card" style="margin-top:14px">
    <div class="mail-head">
      <div class="lead">
        <span class="mail-ico">${icon('send')}</span>
        <div>
          <div class="inline" style="gap:8px">
            <h3 style="margin:0">Email &amp; AI Dispatch</h3>
            <span class="pill-amber">Admin Only</span>
          </div>
          <p class="sub-line" style="margin-top:3px">Automated morning briefings &amp; smart AI delay alerts</p>
        </div>
      </div>
      <div class="inline" style="gap:10px">
        <label class="switch" title="${live ? 'Pause all mail' : 'Turn mail on'}">
          <input type="checkbox" data-notify="email" ${nfy.email ? 'checked' : ''} ${dis} />
          <span class="switch-track"><span class="switch-dot"></span></span>
        </label>
        <span class="pill-status ${nfy.email ? 'on' : 'off'}" data-mail-status>
          <span class="dot"></span>${nfy.email ? 'System Active' : 'System Paused'}
        </span>
      </div>
    </div>

    <div class="mail-body">
      <section class="mail-sect">
        <div class="mail-sect-head"><b>Schedule</b><span class="hint">when the briefing goes out</span></div>
        <div class="mail-sched">
          <label class="field">
            <span>Dispatch Time</span>
            <span class="input-affix">
              <span class="affix-l">${icon('clock')}</span>
              <input type="time" data-notify="digestAt" value="${esc(timeValue)}" ${dis} />
              <span class="affix-r">${esc(tzShort(nfy.tz))}</span>
            </span>
          </label>

          <label class="field">
            <span>Daily Mail Limit</span>
            <select data-notify="mailLimit" ${dis}>
              ${LIMITS.map(([n, label]) => `<option value="${n}" ${limit === n ? 'selected' : ''}>${esc(label)}</option>`).join('')}
              <option value="custom" ${!preset ? 'selected' : ''}>Custom…</option>
            </select>
            <input type="number" min="1" max="50" step="1" data-notify="mailLimitCustom"
                   value="${!preset && limit > 0 ? limit : 3}"
                   style="margin-top:7px;${preset ? 'display:none' : ''}" ${dis}
                   aria-label="Custom daily mail limit" />
          </label>

          <div class="field">
            <span>Active Dispatch Days</span>
            <div class="day-row">
              ${[1, 2, 3, 4, 5, 6, 0].map((d) =>
                `<button type="button" class="day-pill ${days[d] ? 'on' : 'off'}" data-act="mail-day" data-digest-day="${d}" ${dis}
                         title="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}">
                   ${'MTWTFSS'[d === 0 ? 6 : d - 1]}
                 </button>`).join('')}
            </div>
            <p class="sub-line" style="margin-top:6px;font-size:11.5px">Urgent alerts still send on a day the briefing is off.</p>
          </div>
        </div>
      </section>

      <section class="mail-sect">
        <div class="mail-sect-head"><b>What goes out</b><span class="hint">each switch is one kind of mail</span></div>
        <div class="mail-features">
          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="digest" ${mailOn && nfy.digest ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Daily Morning Briefing</b>
              <p>Your tasks and your board, every morning.</p>
            </div>
            <span class="pill-time${mailOn ? '' : ' is-off'}" data-digest-time>${esc(timeValue)}</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="urgent" ${mailOn && nfy.urgent ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>AI Smart Slip &amp; Escalation Routing</b>
              <p>A late stage is mailed to its team and to the person on it.</p>
            </div>
            <span class="pill-ai">${mailOn && nfy.urgent ? 'AI Enabled' : 'Off'}</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="adminReport" ${mailOn && nfy.adminReport ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Admin Report</b>
              <p>Sign-ins, access requests, refused mail, late steps and gaps - to the admin, not the owner.</p>
            </div>
            <span class="pill-time${mailOn && nfy.adminReport ? '' : ' is-off'}">${esc(adminAt)}</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="digestOnlyWithWork" ${mailOn && nfy.digestOnlyWithWork !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Skip people who have nothing to read</b>
              <p>Nothing of their own and nothing waiting in their department - no mail that morning.</p>
            </div>
            <span class="pill-time${mailOn ? '' : ' is-off'}">${mailOn && nfy.digestOnlyWithWork !== false ? 'Quiet' : 'Everyone'}</span>
          </div>

          <div class="mail-feat-head">
            <b>Event mail</b>
            <span>The facts that cannot wait for tomorrow</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="adminInstant" ${mailOn && nfy.adminInstant !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Security &amp; user incidents</b>
              <p>An account created, a role or password changed, repeated wrong passwords - to the admin, the moment it happens. Never the owner.</p>
            </div>
            <span class="pill-time${mailOn && nfy.adminInstant !== false ? '' : ' is-off'}">Instant</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="salesMail" ${mailOn && nfy.salesMail !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>New orders to Sales</b>
              <p>Whoever owns the order hears first. Five entered in one sitting are one mail, not five.</p>
            </div>
            <span class="pill-time${mailOn && nfy.salesMail !== false ? '' : ' is-off'}">Half hour</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="turnMail" ${mailOn && nfy.turnMail !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>“This step is yours now”</b>
              <p>When a step becomes one person's turn that person hears, and nobody else does.</p>
            </div>
            <span class="pill-time${mailOn && nfy.turnMail !== false ? '' : ' is-off'}">One person</span>
          </div>

        </div>
      </section>

    </div>

    <details class="mail-people" data-drawer="briefing" ${S.doors.briefing ? 'open' : ''}>
      <summary class="mail-people-head">
        <span class="summary-chev" aria-hidden="true">${icon('chevron')}</span>
        <div>
          <b>Who gets the morning briefing</b>
          <p class="sub-line" style="margin-top:3px">
            Everyone with an address, by department. New joiners are added by themselves - switch off only
            the people who should <b>not</b> get mail.
          </p>
        </div>
        <span class="pill-status ${mutedCount ? 'off' : 'on'}" data-mute-count>
          <span class="dot"></span>${recipients.length - mutedCount} of ${recipients.length} on
        </span>
      </summary>

      <div class="mail-people-body">

      ${recipients.length === 0
        ? `<p class="sub-line" style="padding:10px 2px">Nobody has an email address yet. Add one on a person in <b>Users</b> and they will appear here automatically.</p>`
        : `<div class="mail-people-list">
            ${[...byDept.entries()].map(([dept, people]) => {
              const on = people.filter((u) => !mute.has(String(u.sub))).length;
              return `
              <div class="mail-dept">
                <div class="mail-dept-head">
                  <span class="mail-dept-name">${esc(dept)}</span>
                  <span class="mail-dept-count">${mailOn ? on : 0}/${people.length}</span>
                  <button type="button" class="link-btn small" data-act="mail-dept-all" data-dept="${esc(dept)}" ${kidsDis}>
                    All on
                  </button>
                  <button type="button" class="link-btn small" data-act="mail-dept-none" data-dept="${esc(dept)}" ${kidsDis}>
                    All off
                  </button>
                </div>
                ${people.map((u) => {
                  // With the master off nobody gets mail, so every switch here
                  // reads off too: a lit row under "System Paused" is the same
                  // lie as a lit switch under it.
                  const off = !mailOn || mute.has(String(u.sub));
                  return `
                  <label class="mail-person ${off ? 'is-off' : ''}" title="${mailOn ? (off ? 'Off - gets no mail at all' : 'On - gets the morning briefing') : 'Mail is paused for everybody'}">
                    <span class="mail-person-name">
                      ${esc(u.name || u.email)}
                      <span class="mail-person-role">${esc(roleLabel(u.role))}</span>
                    </span>
                    <span class="mail-person-mail">${esc(u.email)}${mailTodayChip(u.sub)}</span>
                    <input type="checkbox" data-mail-person="${esc(u.sub)}" ${off ? '' : 'checked'} ${kidsDis}
                           aria-label="${esc(u.name || u.email)} gets mail" />
                    <span class="switch-track"><span class="switch-dot"></span></span>
                  </label>`;
                }).join('')}
              </div>`;
            }).join('')}
          </div>`}
      ${activeNoEmail
        ? `<p class="sub-line" style="margin-top:9px;font-size:11.5px">${activeNoEmail} active ${activeNoEmail === 1 ? 'person has' : 'people have'} no email address and cannot get mail.</p>`
        : ''}
      ${selfOff.length
        ? `<div class="mail-selfoff">
             ${selfOff.map((u) => `<div class="mail-selfoff-row">
               <span>${esc(u.name || u.email)}${u.dept ? ` <span class="mail-selfoff-dept">${esc(u.dept)}</span>` : ''}</span>
               <span class="badge amber">Off · they asked</span>
             </div>`).join('')}
             <p class="sub-line" style="margin-top:7px;font-size:11.5px">
               They switched their own work email off - only they can switch it back on, from their own card.
             </p>
           </div>`
        : ''}
      </div>
    </details>

      <details class="mail-people" data-drawer="addresses" ${S.doors.addresses ? 'open' : ''}>
        <summary class="mail-people-head">
          <span class="summary-chev" aria-hidden="true">${icon('chevron')}</span>
          <div>
            <b>Sending addresses</b>
            <p class="sub-line" style="margin-top:3px">
              Four kinds of mail, four senders. Every domain here must be verified with the mail provider -
              a refusal shows up in the alert log.
            </p>
          </div>
          <span class="pill-time">${['briefing', 'alert', 'admin', 'accounts'].filter((k) => (routes[k] || {}).from).length} of 4 set</span>
        </summary>
        <div class="mail-people-body">
          <div class="mail-routes">${routeRows}</div>
          <div class="inline" style="margin-top:11px">
            <button type="button" class="btn primary small" data-act="save-routes" ${dis}>Save addresses</button>
            <span class="hint">A reply lands on the row's Reply-to; empty means the briefing's default.</span>
          </div>
        </div>
      </details>

      <details class="mail-people" data-drawer="notices" ${S.doors.notices ? 'open' : ''}>
        <summary class="mail-people-head">
          <span class="summary-chev" aria-hidden="true">${icon('chevron')}</span>
          <div>
            <b>Notices &amp; light lines</b>
            <p class="sub-line" style="margin-top:3px">
              Up to one line a day at the foot of the briefing - a reminder, a thank-you, a Friday note.
              Never a separate envelope.
            </p>
          </div>
          <span class="pill-status ${notices.some((n) => n.on) ? 'on' : 'off'}">
            <span class="dot"></span>${notices.filter((n) => n.on).length} on
          </span>
        </summary>
        <div class="mail-people-body">
          <div class="mail-notices">${noticeRows}</div>
          <div class="notice-add">
            <div class="notice-add-row">
              <input data-notice-new maxlength="240" placeholder="One line for the team…"
                     value="${esc(S.noticeDraft || '')}" ${dis} />
              <button type="button" class="btn primary small" data-act="notice-add" ${dis}>Add line</button>
              <button type="button" class="btn ghost small" data-act="notice-suggest" ${dis}
                      title="Ask the assistant for a few options">Suggest</button>
            </div>
            <div class="notice-add-days">
              <span class="hint">Show it on</span>
              <div class="day-row">${[1, 2, 3, 4, 5, 6, 0].map((d) => {
                const on = (S.noticeDays || []).includes(d);
                return `<button type="button" class="day-pill ${on ? 'on' : 'off'}"
                          data-act="notice-day-pick" data-day="${d}" ${dis}
                          aria-pressed="${on ? 'true' : 'false'}"
                          title="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}"
                        >${'MTWTFSS'[d === 0 ? 6 : d - 1]}</button>`;
              }).join('')}</div>
              <span class="hint">${noticeDaySummary(S.noticeDays)}</span>
            </div>
          </div>
          <div class="mail-feature" style="margin-top:10px">
            <label class="switch small"><input type="checkbox" data-notify="aiWording" ${nfy.aiWording !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Assistant wording</b>
              <p>The opening line of the briefing and the suggestion button. It may reword a line; it never supplies a date, an amount or a name.</p>
            </div>
            <span class="pill-time${nfy.aiWording !== false ? '' : ' is-off'}">${nfy.aiWording !== false ? 'Words only' : 'Off'}</span>
          </div>
          <div class="mail-feature" style="margin-top:12px">
            <label class="switch small"><input type="checkbox" data-notify="noticeAuto" ${nfy.noticeAuto ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>A line from the app, on Fridays</b>
              <p>Only on a Friday, only when you have not written one yourself.</p>
            </div>
            <span class="pill-time">Fridays</span>
          </div>
        </div>
      </details>

      <details class="mail-people" data-drawer="broadcast" ${S.doors.broadcast ? 'open' : ''}>
        <summary class="mail-people-head">
          <span class="summary-chev" aria-hidden="true">${icon('chevron')}</span>
          <div>
            <b>Message everyone</b>
            <p class="sub-line" style="margin-top:3px">
              One mail from the admin address to the team, or to one department. Somebody who switched
              mail off does not get it.
            </p>
          </div>
          <span class="pill-time">Admin</span>
        </summary>
        <div class="mail-people-body">
          <div class="inline" style="gap:8px;margin-bottom:8px">
            <select data-bc-dept ${dis} style="min-width:170px" aria-label="Who to send to">
              <option value="">Everyone</option>
              ${accessDepts().map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
            </select>
            <input data-bc-subject maxlength="110" placeholder="Subject (optional)" style="flex:1;min-width:180px" ${dis} />
          </div>
          <textarea data-bc-message rows="3" maxlength="1500" ${dis}
                    placeholder="What do you want the team to know? One or two sentences is usually enough."
                    style="width:100%;resize:vertical"></textarea>
          <div class="inline" style="margin-top:9px">
            <button type="button" class="btn primary small" data-act="mail-broadcast" ${dis}>Send message</button>
            <span class="hint">Goes to everyone with an address, once. The same message is never sent twice in a day.</span>
          </div>
        </div>
      </details>

      <details class="mail-people" data-drawer="welcome" ${S.doors.welcome ? 'open' : ''}>
        <summary class="mail-people-head">
          <span class="summary-chev" aria-hidden="true">${icon('chevron')}</span>
          <div>
            <b>Welcome mail</b>
            <p class="sub-line" style="margin-top:3px">
              One mail per person in the approved letterhead: their login, their password, the four things
              the software does, and one button into it. The office inbox gets a copy.
            </p>
          </div>
          <span class="pill-time">Admin</span>
        </summary>
        <div class="mail-people-body">
          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="holdWelcome" data-notify-invert ${nfy.holdWelcome ? '' : 'checked'} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Mail a welcome to every new account</b>
              <p>On: the mail goes by itself the moment an account is added, with the password already set.
                 Off: accounts are added quietly and marked as waiting, and one send below reaches exactly them.</p>
            </div>
            <span class="pill-time${nfy.holdWelcome ? ' is-off' : ''}">${nfy.holdWelcome ? 'Held' : 'Sent at once'}</span>
          </div>
          <div class="mail-feature">
            <div class="feature-main">
              <b>The password in every mail</b>
              <p>First name, capital letter, then <code>@123</code> - <b>Amit@123</b> for Amit Pawar, <b>Ktm@123</b> for ktm.
                 It is set on the account at the moment the mail goes, so what they read always opens the door.
                 Nobody types a password anywhere.</p>
            </div>
            <span class="pill-time">Automatic</span>
          </div>
          ${(() => {
            // The mails that were put off with "Send it later" wait here, one Send
            // per person: the reminder leaves the Team card and lands where the
            // mail is set up, instead of chasing the same names forever.
            const waiting = welcomeOwed();
            if (!waiting.length) return '';
            return `<div class="welcome-wait">
              <div class="welcome-wait-head">
                <b>${waiting.length} waiting to be sent</b>
                <span class="hint">Put off for later. Each one goes with their own login and password.</span>
              </div>
              <ul class="welcome-wait-list">
                ${waiting.map((u) => `<li>
                  <span class="cust">${esc(u.name || u.email)}</span>
                  <small class="sub-line">${esc(u.email || '')}</small>
                  <button type="button" class="btn ghost small" data-act="welcome-person"
                    data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}"
                    ${dis}>Send</button>
                </li>`).join('')}
              </ul>
            </div>`;
          })()}
          <div class="inline" style="gap:8px;margin-top:12px;align-items:flex-end">
            <label style="flex:1;min-width:200px">
              <span class="hint" style="display:block;margin-bottom:4px">Copy every welcome to</span>
              <input data-notify="welcomeCc" maxlength="120" value="${esc(nfy.welcomeCc || '')}"
                     placeholder="info@arssolartech.co.in" ${dis} />
            </label>
            <button type="button" class="btn primary small" data-act="welcome-all" ${dis}>Send a welcome to everyone</button>
          </div>
          <p class="hint" style="margin:8px 0 0">
            One mail per person, each with their own login and their own password. The owner's own account
            keeps its password and is never mailed.
          </p>
        </div>
      </details>

    <div class="mail-foot">
      <div class="inline" style="gap:12px">
        <button type="button" class="link-btn" data-act="mail-logs">View Dispatch Logs →</button>
        <button type="button" class="link-btn" data-act="mail-events-run" title="Check the security, new-order and hand-off mail right now">Run event mail now</button>
      </div>
      <div class="inline" style="gap:8px">
        <button type="button" class="btn ghost small" data-act="mail-preview">Preview Mail</button>
        <button type="button" class="btn ghost small" data-act="mail-test" ${dis}>Send Test</button>
        <button type="button" class="btn primary small" data-act="mail-save" ${dis}>Save Settings</button>
      </div>
    </div>
  </div>`;
}

// The "6 of 6 on" pill and each department's on/total counter are drawn from the
// checkboxes, but a checkbox click does not rebuild the card. Recompute them in
// place so the number the operator reads is the number they will save.
function refreshMailPeopleCount() {
  const boxes = Array.from(document.querySelectorAll('[data-mail-person]'));
  if (!boxes.length) return;
  const on = boxes.filter((b) => b.checked).length;
  const total = boxes.length;
  const pill = document.querySelector('[data-mute-count]');
  if (pill) {
    const allOn = on === total;
    pill.classList.toggle('on', allOn);
    pill.classList.toggle('off', !allOn);
    pill.innerHTML = `<span class="dot"></span>${on} of ${total} on`;
  }
  for (const b of boxes) {
    const row = b.closest('.mail-person');
    if (row) row.classList.toggle('is-off', !b.checked);
  }
}

// Switching a whole department on or off in one click. It only touches the
// checkboxes in the DOM, exactly as if each had been clicked; nothing is saved
// until the card's own Save, so a mis-click is one Cancel away.
function toggleDept(dept, on) {
  const boxes = Array.from(document.querySelectorAll('[data-mail-person]'));
  if (!boxes.length) return;
  const groups = document.querySelectorAll('[data-act="mail-dept-all"]');
  let touched = 0;
  for (const g of groups) {
    if (g.getAttribute('data-dept') !== dept) continue;
    const block = g.closest('.mail-dept');
    if (!block) continue;
    for (const b of block.querySelectorAll('[data-mail-person]')) {
      if (b.checked !== on) { b.checked = on; touched++; }
    }
  }
  // Keep the "on / off" look of each row in step with its checkbox, and the
  // badge/counters above in step with the rows.
  refreshMailPeopleCount();
  if (touched) toast(`${dept}: ${on ? 'all on' : 'all off'} - press Save Settings to keep it`, 'ok');
}

/* ── access control, one person at a time ─────────────────────── */

/**
 * The fifteen actions the app itself checks, in the order the floor reads them:
 * what comes in (New order), the stages in order, the paper, then the powers.
 * Delete is last on purpose - everything an admin invents is added under it.
 */
const ACCESS_BASE = [
  ['order', 'New order'], ['sal', 'Sales handover'], ['des', 'Design'], ['apr', 'Design approval'],
  ['das', 'Design reassign'],
  ['mat', 'Material'], ['ps', 'Prod start'], ['pf', 'Prod done'], ['qc', 'QC'],
  ['dsp', 'Dispatch ready'], ['disp', 'Dispatch log'], ['send', 'Send documents'],
  ['hold', 'Hold order'], ['ovr', 'Overrides'], ['users', 'Users'],
  ['settings', 'Settings'], ['approve', 'Final approval'], ['delete', 'Delete'],
];
const ACCESS_POWER = ['users', 'settings', 'delete', 'approve'];

/**
 * The screens, as ticks - the same keys the Worker answers (`PAGE_ACTIONS`).
 *
 * Deciding what a person may *do* is not the same as deciding what they may
 * *see*: Activity and Sessions are the admin's own work, and an owner reading
 * them is reading over a shoulder. Grouped the way the sidebar groups them, so
 * the box and the menu say the same words.
 */
const ACCESS_PAGES = [
  ['page_dashboard', 'Dashboard', 'Work pages'],
  ['page_orders', 'Orders', 'Work pages'],
  ['page_design', 'Design desk', 'Work pages'],
  ['page_purchase', 'Purchase desk', 'Work pages'],
  ['page_production', 'Production floor', 'Work pages'],
  ['page_qc', 'QC desk', 'Work pages'],
  ['page_dispatchdesk', 'Dispatch desk', 'Work pages'],
  ['page_dispatch', 'Dispatch log', 'Work pages'],
  ['page_reports', 'Reports', 'Work pages'],
  ['page_customers', 'Customers', 'Work pages'],
  ['page_capacity', 'Capacity plan', 'Work pages'],
  ['page_analytics', 'Analytics', 'Work pages'],
  ['page_users', 'Users & roles', 'Administration'],
  ['page_settings', 'Settings', 'Administration'],
  ['page_activity', 'Activity', 'Administration'],
  ['page_sessions', 'Sessions & devices', 'Administration'],
];
const PAGE_OF_VIEW = {
  dashboard: 'page_dashboard', orders: 'page_orders', design: 'page_design', dispatch: 'page_dispatch',
  purchase: 'page_purchase', production: 'page_production', qc: 'page_qc', dispatchdesk: 'page_dispatchdesk',
  reports: 'page_reports', report: 'page_reports', customers: 'page_customers',
  capacity: 'page_capacity', analytics: 'page_analytics', users: 'page_users',
  settings: 'page_settings', activity: 'page_activity', sessions: 'page_sessions',
  kit: 'page_dispatch',
};
const isPageKey = (key) => String(key).startsWith('page_');
/** May this account open that screen? The Worker answered it for everybody. */
function canPage(view) {
  const key = PAGE_OF_VIEW[view];
  if (!key) return true;          // the order drawer, a document: not screens
  const caps = (S.d && S.d.capabilities) || {};
  // A build of the Worker that has never heard of page ticks sends no such key,
  // and a tab newer than the Worker must not lock itself out of every screen
  // while the deploy lands: a key that is absent means "no opinion, show it".
  // An explicit false - the server's own answer - is what hides a page.
  if (!(key in caps)) return true;
  if (!caps[key]) return false;
  // The Design desk is one floor's desk, so the tick is not the whole answer: a
  // Sales editor holding it would open a screen where every button refuses them.
  // It opens for the people who draw, approve or hand out drawings, and for
  // management. Unticking the page still closes it for all of them - the tick
  // stays the outer door, this only keeps the room from being shown to the wrong
  // floor. A snapshot that has not arrived yet is not a reason to hide a tab.
  if (view === 'design' && S.d && S.d.me) {
    const me = S.d.me;
    const works = cap('des') || cap('apr') || cap('das') || FULL_ROLES.includes(me.role);
    if (!works) return false;
  }
  return true;
}
/**
 * The five steps that are somebody's day job, in pipeline order. Approval and QC
 * are not here on purpose: a pool is what they are.
 */
const ASSIGN_STAGE_ROWS = [
  { key: 'des' }, { key: 'mat' }, { key: 'ps' }, { key: 'pf' }, { key: 'dsp' },
];
const ASSIGN_MODES = [
  { id: 'off', label: 'Off - nobody is put on it' },
  { id: 'pool', label: 'Pool - whoever accepts' },
  { id: 'busy', label: 'Least busy on the floor' },
  { id: 'named', label: 'A named person' },
];

const ACCESS_PRESET_ROLES = ['owner', 'admin', 'manager', 'editor', 'viewer'];

/** Everything tickable: the built-ins, then whatever the admin invented. */
/**
 * Does the matrix hand `key` to this person on purpose?
 *
 * The same order the server reads (`matrixGranted` in db.ts): their own list
 * first, then the rule for their department. A role's preset is not an answer
 * here - every preset ships with `users` on, and "the default" is the thing this
 * screen exists to overrule.
 */
function matrixGrantedFor(person, key) {
  if (!person) return false;
  const s = (S.d && S.d.settings) || {};
  const own = (s.accessPeople || {})[person.sub];
  if (Array.isArray(own)) return own.includes(key);
  const mine = deptListOf(person);
  if (!mine.length) return false;
  for (const dept of mine) {
    for (const [name, list] of Object.entries(s.accessDept || {})) {
      if (foldDeptUi(name) === dept && Array.isArray(list) && list.includes(key)) return true;
    }
  }
  return false;
}

function accessCatalogue() {
  const defs = (S.d && S.d.settings && Array.isArray(S.d.settings.accessCustom)) ? S.d.settings.accessCustom : [];
  return [...ACCESS_BASE, ...defs.map((d) => [d.key, d.label])];
}

/** Every key the card can save: the actions, then the screens. */
function accessKeys() {
  return [...accessCatalogue().map(([k]) => k), ...ACCESS_PAGES.map(([k]) => k)];
}

function accessRoles() {
  const map = (S.d && S.d.settings && S.d.settings.access) || {};
  return [...ACCESS_PRESET_ROLES, ...Object.keys(map).filter((r) => !ACCESS_PRESET_ROLES.includes(r))];
}

/**
 * Old department spellings, folded onto the eight the dropdown shows.
 *
 * The server owns this rule (`foldDept` in plan.ts) and every permission check
 * goes through it; this copy exists only so the Access screen can group people
 * into the right department. If the two ever disagree, the server's answer is
 * the one that counts.
 */
const DEPT_FOLD = {
  'Sales / Coordination': 'Sales', 'Sales Coordination': 'Sales', Coordination: 'Sales',
  // The office wrote this one down as "Sales and Cordination" for a year, and
  // every spelling of it has to land on Sales: a second Sales department with
  // its own empty access list is the thing this map exists to stop.
  'Sales and Coordination': 'Sales', 'Sales And Coordination': 'Sales',
  'Sales & Coordination': 'Sales', 'Sales and Cordination': 'Sales',
  'Sales / Cordination': 'Sales', 'Sales Co-ordination': 'Sales',
  Cordination: 'Sales', 'Co-ordination': 'Sales',
  'Production Planning': 'Production', Planning: 'Production',
  Stores: 'Store', 'Store Keepers': 'Store',
  'QA/QC': 'QA / QC', 'QA-QC': 'QA / QC', 'QA QC': 'QA / QC', Qc: 'QA / QC',
};
/** The eight, in the plant's order. The server's DEPTS is the same list. */
const DEPT_BUILTINS = ['Sales', 'Design', 'Purchase', 'Store', 'Production', 'QA / QC', 'Dispatch', 'Management'];

/** One spelling for a department. Pure: no lookups, so it cannot recurse. */
function foldDeptUi(name) {
  const raw = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  if (!raw) return '';
  if (DEPT_FOLD[raw]) return DEPT_FOLD[raw];
  // Case-blind, because nobody types a department the same way twice.
  const key = Object.keys(DEPT_FOLD).find((k) => k.toLowerCase() === raw.toLowerCase());
  if (key) return DEPT_FOLD[key];
  return DEPT_BUILTINS.find((d) => d.toLowerCase() === raw.toLowerCase()) || raw;
}

/** The departments this screen offers: the eight, then anything in use. */
function accessDepts() {
  const meta = (S.d && S.d.meta && Array.isArray(S.d.meta.depts)) ? S.d.meta.depts : [];
  // Every floor anybody works, not only their first: a department that exists
  // solely as somebody's second one still needs its rule on this screen.
  const used = (S.d.users || []).flatMap((u) => deptListOf(u));
  const rules = Object.keys((S.d.settings && S.d.settings.accessDept) || {});
  const seen = new Set();
  const out = [];
  for (const d of [...DEPT_BUILTINS, ...meta, ...used, ...rules]) {
    const f = foldDeptUi(d);
    if (!f) continue;
    // A department is a place in the plant. An old account may still carry a
    // department called "Super Admin" from before roles did this job; it is not
    // offered as one, and nothing about it is edited here.
    if (/^(super[\s_-]*admin|admin)$/i.test(f)) continue;
    const k = f.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

/**
 * Which department is open and, inside it, whose ticks.
 *
 * The screen is organised the way the plant is: a department first, because
 * "everyone in Store may book material" is a sentence someone says, and a role is
 * a second question that most people never ask. Inside a department "All" edits
 * the department's own rule; picking a person edits that one account.
 */
function accessUi() {
  if (!S.accessUI) S.accessUI = { dept: '', sub: '', scope: '', draft: null };
  const ui = S.accessUI;
  const depts = accessDepts();
  const shown = foldDeptUi(ui.dept);
  const hit = depts.find((d) => d.toLowerCase() === String(shown).toLowerCase());
  if (hit) ui.dept = hit;
  else if (shown && /^[A-Za-z0-9]/.test(shown)) ui.dept = shown;
  else {
    const mine = foldDeptUi(S.d.me.dept);
    // Own department first; failing that the first one that actually has people
    // in it, so the card opens on something real instead of an empty Sales.
    ui.dept = depts.find((d) => d.toLowerCase() === mine.toLowerCase())
      || depts.find((d) => accessPeopleInDept(d).length)
      || depts[0];
  }
  const people = accessPeopleInDept(ui.dept);
  if (ui.sub && !people.some((p) => p.sub === ui.sub)) ui.sub = '';
  // `scope` is the department inside one person: no scope means their own, a
  // scope means a department they have been given. It is dropped the moment it
  // is not a department of theirs any more, so a stale name cannot edit a floor
  // the person has left.
  if (!ui.sub) {
    ui.scope = '';
    ui.pending = '';
  } else {
    const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    const granted = person ? grantDeptsOf(person) : [];
    const wanted = foldDeptUi(ui.scope).toLowerCase();
    const hit = wanted ? granted.find((d) => foldDeptUi(d).toLowerCase() === wanted) : null;
    // A department this person does not have (any more) cannot be edited: the
    // grant is what puts it on the account, so the scope follows the grant.
    ui.scope = hit || '';
  }
  return ui;
}

function accessPeopleInDept(dept) {
  const want = String(dept || '').toLowerCase();
  return (S.d.users || []).filter((p) => p.active !== 0
    && deptListOf(p).some((d) => String(d).toLowerCase() === want));
}

/** The role list a department's people follow, unioned - only as a preview. */
function accessRolePreview(dept) {
  const access = (S.d.settings && S.d.settings.access) || {};
  const out = new Set();
  for (const p of accessPeopleInDept(dept)) {
    for (const k of access[p.role] || []) out.add(k);
  }
  return [...out];
}

/**
 * The two pickers on the access card, drawn with the same component as the
 * "Who works this step" picker rather than a native select.
 *
 * A native select could not show "All (Everyone in this department)" without
 * clipping it, and its list was the one thing on this card that looked nothing
 * like the rest of the app - the browser's blue highlight over a page that is
 * otherwise ours.
 */
function accessPickHtml(hook, act, current, options, opts = {}) {
  const cur = options.find((o) => o.value === current) || options[0] || { value: '', label: '' };
  return `<div class="pick access-pick" ${hook}>
    <button type="button" class="pick-btn set" data-act="pick-open" aria-haspopup="listbox" aria-expanded="false"
      title="${esc(opts.title || '')}" ${opts.disabled ? 'disabled' : ''}>
      <span class="pick-lbl">${esc(cur.label)}</span>
      ${icon('chevron')}
    </button>
    <div class="pick-menu" role="listbox" aria-label="${esc(opts.title || '')}" hidden>
      ${pickFilterHtml(options.length, 'this list')}
      ${options.map((o) => `<button type="button" class="pick-opt${o.value === current ? ' on' : ''}${o.disabled ? ' is-off' : ''}"
        role="option" aria-selected="${o.value === current ? 'true' : 'false'}" aria-disabled="${o.disabled ? 'true' : 'false'}"
        ${o.disabled ? 'disabled' : ''} data-act="${esc(act)}" data-value="${esc(o.value)}">
        <span>${esc(o.label)}</span></button>`).join('')}
    </div>
  </div>`;
}

/** One selection's key, so a draft of unsaved ticks cannot follow you around. */
function accessSelKey(ui) {
  if (!ui.sub) return 'dept:' + ui.dept;
  return 'sub:' + ui.sub + (ui.scope ? '|' + foldDeptUi(ui.scope) : '');
}

function accessTicked(ui) {
  const s = (S.d && S.d.settings) || {};
  const cat = accessKeys();
  const sel = accessSelKey(ui);
  if (S.accessUI && S.accessUI.draft && S.accessUI.draft.sel === sel) return S.accessUI.draft.keys.slice();
  if (!ui.sub) {
    // "All" edits the department's own rule. With no rule yet, the screen shows
    // what those people can do today (their roles) so nothing looks empty that
    // is not - saving is what turns the preview into a rule.
    const rules = s.accessDept || {};
    const key = Object.keys(rules).find((d) => foldDeptUi(d).toLowerCase() === String(ui.dept).toLowerCase());
    if (key && Array.isArray(rules[key])) return rules[key].filter((k) => cat.includes(k));
    return accessRolePreview(ui.dept).filter((k) => cat.includes(k));
  }
  // A department this person was given in Access control: what was ticked for
  // them there *is* the floor's rule, so the panel shows it instead of the
  // floor's own list. Nothing ticked yet shows the floor's rule, so adding a
  // department never starts from a blank sheet somebody has to guess at.
  if (ui.scope) {
    const granted = (((s.accessGrants || {})[ui.sub] || {})[ui.scope]);
    if (Array.isArray(granted)) return granted.filter((k) => cat.includes(k));
    const rules = s.accessDept || {};
    const key = Object.keys(rules).find((d) => foldDeptUi(d).toLowerCase() === foldDeptUi(ui.scope).toLowerCase());
    if (key && Array.isArray(rules[key])) return rules[key].filter((k) => cat.includes(k));
    const who = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    return (((s.access || {})[who ? who.role : 'editor'] || []).slice());
  }
  const own = (s.accessPeople || {})[ui.sub];
  if (Array.isArray(own)) return own.slice();
  const person = (S.d.users || []).find((p) => p.sub === ui.sub);
  // No list of their own, so they follow their department's rule - take it off
  // the screen the same way the server reads it, in the same order: own list,
  // then department, then role. Showing the role here was the lie that made
  // "untick New order for Design" look like it had not worked: the department
  // had already lost it, and this panel kept drawing the role's tick.
  const rules = (s && s.accessDept) || {};
  const dept = foldDeptUi(person && person.dept) || ui.dept;
  const ruleKey = Object.keys(rules).find((k) => foldDeptUi(k).toLowerCase() === String(dept).toLowerCase());
  if (ruleKey && Array.isArray(rules[ruleKey])) return rules[ruleKey].filter((k) => cat.includes(k));
  return (((s.access || {})[person ? person.role : 'editor'] || []).slice());
}

/** Remember the ticks on screen, so a repaint mid-edit cannot lose them. */
function rememberAccessTicks() {
  const ui = accessUi();
  const keys = Array.from(document.querySelectorAll('[data-access-tick]'))
    .filter((b) => b.checked)
    .map((b) => b.dataset.accessTick);
  S.accessUI.draft = { sel: accessSelKey(ui), keys };
}

function refreshAccessCard() {
  const host = document.querySelector('[data-access-card]');
  if (!host) return;
  host.innerHTML = accessCardHtml(cap('settings'), cap('users'));
}

/**
 * The access card.
 *
 * Department → (All | one person) → the ticks that apply. "All" edits the
 * department's own rule, which every account in that department follows; a person
 * overrides it for themselves. The screen says which of the two is in force.
 */
function accessCardHtml(canEdit, canPower) {
  const s = (S.d && S.d.settings) || {};
  const peopleAccess = s.accessPeople || {};
  const deptRules = s.accessDept || {};
  const ui = accessUi();
  const cat = accessCatalogue();
  const body = accessTicked(ui);
  const people = accessPeopleInDept(ui.dept);
  const person = ui.sub ? people.find((p) => p.sub === ui.sub) : null;
  const isMe = !!(person && person.sub === S.d.me.sub);
  const ownList = !!(person && Array.isArray(peopleAccess[person.sub]));
  const ruleKey = Object.keys(deptRules).find((d) => foldDeptUi(d).toLowerCase() === String(ui.dept).toLowerCase());
  const deptRule = ruleKey ? deptRules[ruleKey] : null;
  // Owner is full by definition, and nobody may edit their own ticks - the one
  // account you can lock out of the access screen is your own.
  // An Owner is full access by role, so their list of ticks means nothing - with
  // one exception, and it is the reason this screen exists: the Users tick is what
  // lets that owner open this screen. That one box stays live for an admin to set.
  const ownerSel = !!(person && person.role === 'owner');
  const locked = !canEdit || (isMe && !ui.scope);
  const roleLocked = !canPower && (!!person && (person.role === 'admin' || person.role === 'manager'));
  const customKeys = new Set(((s.accessCustom) || []).map((d) => d.key));

  // Whatever is on screen stays in the list - including a department typed here a
  // moment ago, which has no account and no rule of its own yet.
  const deptList = accessDepts();
  if (!deptList.some((d) => d.toLowerCase() === String(ui.dept).toLowerCase())) deptList.push(ui.dept);
  const deptOptions = deptList.map((d) => ({ value: d, label: d }));
  // Custom is the last thing in the list, the way it reads in every other
  // picker here - not a button off to the side.
  if (canEdit) deptOptions.push({ value: '__custom__', label: '+ Custom department…' });
  // What the ticks under this line are about to change, in five words. Which
  // person and which departments, nothing else - no explanation of the model on
  // the screen that edits it.
  const personDepts = person ? deptListOf(person) : [];
  const whoName = person ? (person.name || person.email || 'This person') : '';
  // The departments this person has, as chips: their own is where they sit, the
  // rest were given to them here. Picking one decides which floor the ticks below
  // belong to, which is the whole point of one person covering two departments.
  const ownDept = person ? (foldDeptUi(person.dept) || ui.dept) : '';
  const grantedDepts = person ? grantDeptsOf(person) : [];
  const scope = person ? (ui.scope || '') : '';
  // The menu offers every department; the ones this person already has are shown
  // and disabled, so a department cannot be added twice and the list never looks
  // as if a name disappeared.
  const heldDepts = person ? deptListOf(person) : [];
  const deptMenu = accessDepts().map((d) => {
    const has = heldDepts.some((x) => foldDeptUi(x).toLowerCase() === d.toLowerCase());
    return { value: has ? '' : d, label: has ? d + ' - added' : d, disabled: has };
  });
  // One pill per department. The name is the department whose ticks are below;
  // the little circle on its left is the card - filled, that department shows on
  // this person's profile, and more than one can be filled.
  const shownNow = person ? profileDeptsOf(person) : [];
  const shownOn = (d) => shownNow.some((x) => foldDeptUi(x).toLowerCase() === foldDeptUi(d).toLowerCase());
  const pill = (label, value, on, dept, removable) => `<span class="dept-pill${on ? ' is-on' : ''}">
      ${dept ? `<button type="button" class="pill-dot${shownOn(dept) ? ' is-on' : ''}"
        data-act="access-card-dept" data-dept="${esc(dept)}" ${canEdit ? '' : 'disabled'}
        aria-pressed="${shownOn(dept) ? 'true' : 'false'}"
        aria-label="Show ${esc(dept)} on this person's card"
        title="${shownOn(dept) ? 'On the profile card' : 'Add to the profile card'}"></button>` : ''}
      <button type="button" class="pill-name" data-act="access-scope" data-dept="${esc(value)}"
        ${canEdit ? '' : 'disabled'} aria-pressed="${on ? 'true' : 'false'}">${esc(label)}</button>
      ${removable ? `<button type="button" class="pill-x" data-act="access-grant-off" data-dept="${esc(dept)}"
        ${canEdit ? '' : 'disabled'} aria-label="Take ${esc(dept)} away from this person"
        title="Take ${esc(dept)} away">&times;</button>` : ''}
    </span>`;
  // One list: the departments this person holds, each with its circle for the
  // profile card, and the add picker beside them. No second row saying the same
  // thing in words.
  const grantRow = person ? `<div class="grant-row">
      <span class="grant-label">Departments</span>
      <span class="grant-chips">
        ${pill(ownDept || 'No department', '', !scope, ownDept, false)}
        ${grantedDepts.map((d) => pill(d, d, foldDeptUi(scope).toLowerCase() === foldDeptUi(d).toLowerCase(), d, true)).join('')}
      </span>
      ${canEdit ? accessPickHtml('data-grant-pick', 'access-grant-add', '',
        [{ value: '', label: '+ Department' }, ...deptMenu],
        { title: 'Give this person another department' }) : ''}
    </div>` : '';

  const scopeLine = person
    ? (scope
      ? `<p class="sub-line access-scope">${esc(whoName)} gets these ticks in ${esc(scope)}.</p>`
      : `<p class="sub-line access-scope">${esc(whoName)} gets these ticks.</p>`)
    : `<p class="sub-line access-scope">Everyone in ${esc(ui.dept)} gets these ticks.</p>`;
  const personOptions = [
    { value: '', label: 'All (Everyone in this department)' },
    ...people.map((p) => ({ value: p.sub, label: `${p.name || p.email || 'Unnamed'} · ${roleLabel(p.role)}` })),
  ];

  const who = person
    ? `<span class="access-who"><span class="team-ava">${esc(initials(person.name, person.email))}</span>
        <span><b>${esc(person.name || person.email || 'Unnamed')}</b>${isMe ? ' <span class="badge blue">you</span>' : ''}
        <small class="sub-line">${esc(roleLabel(person.role))}${person.role === 'owner' ? ' · full access by role' : (ownList ? ' · own list' : (deptRule ? ' · follows the department' : ' · follows the role'))}</small></span></span>`
    : `<span class="access-who"><span class="team-ava">${esc(initials(ui.dept, ''))}</span>
        <span><b>All of ${esc(ui.dept)}</b>
        <small class="sub-line">${people.length} active ${people.length === 1 ? 'person' : 'people'}${deptRule ? ' · department rule' : ' · no department rule yet - everyone here follows their role'}</small></span></span>`;

  const tickBox = (key, label) => {
    // For an owner, the Users box shows the truth about this screen rather than
    // the role's preset - otherwise it would read "ticked" for every owner while
    // none of them could open it.
    const on = ownerSel && key === 'users' ? matrixGrantedFor(person, 'users') : body.includes(key);
    // What an owner may *do* is full by role, so those boxes stay locked. Which
    // screens it may *open* is exactly what an admin decides here, so the page
    // boxes - and the Users box, which is this screen - stay live.
    const off = locked || roleLocked || (!canPower && ACCESS_POWER.includes(key))
      || (ownerSel && key !== 'users' && !isPageKey(key));
    const custom = customKeys.has(key);
    return `<label class="access-tick${on ? ' on' : ''}${custom ? ' custom' : ''}">
      <input type="checkbox" data-access-tick="${esc(key)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''} />
      <span>${esc(label)}</span>
      ${custom && canEdit ? `<button type="button" class="access-x" data-act="del-access-key" data-key="${esc(key)}" title="Remove this access control">×</button>` : ''}
    </label>`;
  };
  const ticks = cat.map(([key, label]) => tickBox(key, label)).join('');
  const pageGroup = (group) => ACCESS_PAGES.filter((p) => p[2] === group)
    .map(([key, label]) => tickBox(key, label)).join('');

  return `
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('gear')}</span>
        <div><p class="h-eyebrow">By department</p><h3>Access control</h3></div>
      </div>
      <div class="inline">
        ${canEdit ? `<button class="btn primary small" data-act="save-access">Save access</button>` : ''}
      </div>
    </div>
    <div class="access-top">
      <div class="field"><span>Department</span>
        ${accessPickHtml('data-access-dept', 'access-dept-set', ui.dept, deptOptions,
          { title: 'Department', disabled: !canEdit })}
      </div>
      <div class="field wide"><span>Members</span>
        ${accessPickHtml('data-access-person-pick', 'access-person-set', ui.sub, personOptions,
          { title: 'Members', disabled: !canEdit })}
      </div>
      ${!person && deptRule && canEdit ? `<button class="link-btn access-default" data-act="reset-dept-access" data-dept="${esc(ui.dept)}" aria-label="Let ${esc(ui.dept)} follow their roles">Follow roles instead</button>` : ''}
      ${person && ownList && !isMe && canEdit ? `<button class="link-btn access-default" data-act="reset-person-access" data-sub="${esc(person.sub)}" data-role="${esc(accessDefaultLabel(person.role))}" aria-label="Use ${esc(accessDefaultLabel(person.role))} role default">Default-${esc(accessDefaultLabel(person.role))}</button>` : ''}
    </div>
    <div class="access-person">${who}</div>
    ${grantRow}
    ${scopeLine}
    ${ownerSel ? `<p class="sub-line access-owner-note" style="margin:2px 0 0">An Owner has full access by role, so the other boxes change nothing for them. <b>Users</b> is the one that does: ticked, that owner opens this screen for themselves; unticked, this screen belongs to the Admin login alone.</p>` : ''}
    <div class="access-ticks">${ticks}
      <div class="access-add">
        <input class="role-input" data-access-new maxlength="40" autocomplete="off" placeholder="New access, e.g. Login" ${canEdit ? '' : 'disabled'} />
        <button class="btn ghost small" data-act="add-access-key" ${canEdit ? '' : 'disabled'}>+ Add access</button>
      </div>
    </div>
    ${customKeys.has('login') ? `<p class="sub-line access-login-note" style="margin:2px 0 0">Login is the door, not a task: ticked, this person gets in at the sign-in screen; unticked, they are told Access denied and the sessions they already have are closed when you save. A new access control arrives ticked for everybody - take it away from the people who should not have it.</p>` : ''}
    <div class="access-pages">
      <p class="access-group">Work pages <span>what they see on the sidebar</span></p>
      <div class="access-ticks">${pageGroup('Work pages')}</div>
      <p class="access-group">Administration <span>your backend - given only when you tick it</span></p>
      <div class="access-ticks">${pageGroup('Administration')}</div>
    </div>`;
}

/**
 * Everything the mail card would save, read straight off its own controls.
 *
 * Both entry points use it: the Save button (which is there for the text fields
 * - sender address, reply-to, send time) and the four switches, which now save
 * themselves. A key whose control is not on screen keeps what is stored, because
 * "absent" must never mean "off": that is how a card that edits one thing wipes
 * another.
 */
function mailNotifyFromDom() {
  const stored = (S.d && S.d.settings && S.d.settings.notify) || {};
  const val = (k, fallback) => {
    const el = $(`[data-notify="${k}"]`);
    return el && el.value !== undefined ? String(el.value).trim() : (fallback || '');
  };
  const chk = (k, absentOn = false) => {
    const el = $(`[data-notify="${k}"]`);
    // A switch drawn from the other side ("mail new accounts" for a `hold` key)
    // says its stored value inverted.
    if (el && el.hasAttribute && el.hasAttribute('data-notify-invert')) return !el.checked;
    if (el) return !!el.checked;
    if (stored[k] === undefined || stored[k] === null) return absentOn;
    return !!stored[k];
  };
  const chosen = val('mailLimit', String(stored.mailLimit ?? 3));
  const people = document.querySelectorAll('[data-mail-person]');
  const days = Array.from({ length: 7 }, (_, d) => {
    const el = document.querySelector(`[data-digest-day="${d}"]`);
    return el ? el.classList.contains('on') : (Array.isArray(stored.digestDays) ? stored.digestDays[d] !== false : d !== 0);
  });
  return {
    ...stored,
    email: chk('email'),
    digest: chk('digest'),
    urgent: chk('urgent'),
    adminReport: chk('adminReport'),
    noticeAuto: chk('noticeAuto'),
    // Absent means on, exactly as the server reads it: a card opened before this
    // build must not save the new switches off by omission.
    adminInstant: chk('adminInstant', true),
    salesMail: chk('salesMail', true),
    turnMail: chk('turnMail', true),
    aiWording: chk('aiWording', true),
    // The switch is gone: a welcome always carries its password now, so a value
    // stored when it was still a choice must never be able to turn that off.
    welcomePassword: true,
    holdWelcome: chk('holdWelcome', false),
    welcomeSubject: val('welcomeSubject', stored.welcomeSubject || ''),
    welcomeMessage: val('welcomeMessage', stored.welcomeMessage || ''),
    welcomeCc: val('welcomeCc', stored.welcomeCc || 'info@arssolartech.co.in'),
    digestAt: val('digestAt', stored.digestAt || '09:00') || '09:00',
    mailLimit: chosen === 'custom'
      ? Math.max(1, Math.min(50, Number(val('mailLimitCustom')) || 3))
      : Number(chosen) || 0,
    // Nothing on this card edits it any more, so what is stored is what is
    // sent back: Save must never be the reason a saved list disappears.
    leadership: stored.leadership || [],
    // Read straight off the checkboxes: whatever the operator left switched on is
    // what gets mailed tomorrow.
    mailMute: people.length
      ? Array.from(people).filter((el) => !el.checked).map((el) => el.getAttribute('data-mail-person'))
      : (stored.mailMute || []),
    digestOnlyWithWork: chk('digestOnlyWithWork'),
    digestDays: days,
    fromEmail: val('fromEmail', stored.fromEmail) || stored.fromEmail || 'noreply@arssolartech.co.in',
    alertFromEmail: val('alertFromEmail', stored.alertFromEmail) || stored.alertFromEmail || 'alerts@arssolartech.co.in',
    replyTo: val('replyTo', stored.replyTo) || stored.replyTo || '',
  };
}

/** The switches that save the moment they are clicked, and what to say about it. */
const MAIL_TOGGLES = [
  'email', 'digest', 'urgent', 'digestOnlyWithWork', 'adminReport', 'noticeAuto',
  'adminInstant', 'salesMail', 'turnMail', 'aiWording',
];

/**
 * The switches a master switch owns.
 *
 * "System Paused" with "Daily Morning Briefing" still lit is the one state this
 * card must never show: an operator reads the lit switch, not the pill. So the
 * master write carries its dependents with it - off takes them all off, on puts
 * them back on - and the small switches still work individually while it is on,
 * with one exception in the other direction: turning every kind off turns the
 * system off, because that is what it now is.
 */
const MAIL_CHILDREN = ['digest', 'urgent', 'digestOnlyWithWork', 'adminReport', 'adminInstant', 'salesMail', 'turnMail'];

/** Paint the switches from a value, before the request lands. */
function paintMailSwitches(on) {
  for (const key of MAIL_CHILDREN) {
    const box = document.querySelector(`[data-notify="${key}"]`);
    if (box) box.checked = on;
  }
  // Everything below the master: the people list and the saved notice lines.
  // Off is off - and while it is off none of them can be switched, because the
  // Worker would not send their mail anyway.
  for (const box of document.querySelectorAll('[data-mail-person], [data-notice-on]')) {
    box.checked = on;
    box.disabled = !on;
  }
  for (const row of document.querySelectorAll('.mail-person')) row.classList.toggle('is-off', !on);
  for (const link of document.querySelectorAll('[data-act="mail-dept-all"], [data-act="mail-dept-none"]')) {
    link.disabled = !on;
  }
  const pill = document.querySelector('.pill-ai');
  const urgent = document.querySelector('[data-notify="urgent"]');
  if (pill && urgent) pill.textContent = urgent.checked ? 'AI Enabled' : 'Off';
  const digestPill = document.querySelector('[data-digest-time]');
  if (digestPill) digestPill.classList.toggle('is-off', !on);
}

function paintMailStatus(on) {
  const pill = document.querySelector('[data-mail-status]');
  if (!pill) return;
  pill.classList.toggle('on', on);
  pill.classList.toggle('off', !on);
  pill.innerHTML = `<span class="dot"></span>${on ? 'System Active' : 'System Paused'}`;
}

/**
 * A single person switched on or off.
 *
 * Same argument as the master switches: it is a switch, it is three screens away
 * from the Save button, and it looked like it did nothing. The whole list travels
 * with the save - that is what makes "switch on while a colleague switches off"
 * order-independent instead of last-save-wins on one entry.
 */
async function saveMailPerson(sub, on) {
  if (!S.d || !S.d.settings) return;
  const before = { ...S.d.settings.notify };
  const notify = mailNotifyFromDom();
  S.d.settings.notify = { ...before, mailMute: notify.mailMute };
  try {
    const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, notify });
    apply(res);
    render();
    toast(on ? 'They will get the briefing.' : 'They will get no mail at all.', on ? 'ok' : 'warn');
  } catch (e) {
    S.d.settings.notify = before;
    render();
    toast(e.message || 'That person could not be saved', 'err');
  }
}

function mailToggleMessage(key, on) {
  if (key === 'digestOnlyWithWork') {
    return on
      ? 'Only people with something to read get the briefing.'
      : 'Everyone gets the briefing from now on - even with nothing to read.';
  }
  if (key === 'email') {
    return on ? 'Mail is on: briefings and alerts will go out.' : 'Mail is off: no briefing and no alert will be sent.';
  }
  if (key === 'digest') {
    return on ? 'Daily briefing is on.' : 'Daily briefing is off: nobody gets the morning briefing.';
  }
  return on ? 'Urgent alerts are on.' : 'Urgent alerts are off.';
}

/**
 * Save one switch immediately.
 *
 * These four decide whether people get mail at all, and until now they only took
 * effect if the operator found the Save button in the far corner of the card:
 * clicking a switch changed a checkbox, showed nothing, and the next reload put
 * it back. It read as "the toggle is broken" - from the outside that is exactly
 * what it was. The local copy is updated before the request, so a reload straight
 * after a click cannot show the old value even if the tab is closed mid-save.
 */
async function saveMailToggle(key, on) {
  if (!S.d || !S.d.settings) return;
  const before = { ...S.d.settings.notify };
  // The master carries its children; a child that is switched off while it is
  // the last one standing switches the master off.
  const fromDom = mailNotifyFromDom();
  const notify = { ...fromDom, [key]: on };
  let cascade = null;
  if (key === 'email') {
    // The master is the section: off takes every kind with it, on gives them
    // all back. One write, so the four switches can never be half-saved.
    cascade = on;
    for (const child of MAIL_CHILDREN) notify[child] = on;
    notify.email = on;
    // ...and the people list is part of the section. Paused means the roster is
    // muted as a whole, exactly as the switches below now read; switched back on
    // hands the whole roster its mail back. Somebody who switched their own
    // address off stays off either way - that decision is theirs, not this card's.
    notify.mailMute = on
      ? []
      : (S.d.users || []).filter((u) => u.active).map((u) => String(u.sub));
    paintMailSwitches(on);
    paintMailStatus(on);
  } else {
    // A kind switched off while it is the last one on means nothing will ever
    // be sent - say so by switching the master off too, rather than leaving a
    // lit switch above an empty section.
    const anyOn = MAIL_CHILDREN.some((child) => !!notify[child]);
    if (notify.email !== anyOn) {
      notify.email = anyOn;
      paintMailStatus(anyOn);
    }
  }
  S.d.settings.notify = { ...S.d.settings.notify, ...notify };
  try {
    const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, notify });
    apply(res);
    render();
    const quiet = key === 'email' && !on;
    toast(
      cascade === null
        ? mailToggleMessage(key, on)
        : cascade
          ? 'Mail is on - briefing, alerts and the quiet rule came back with it.'
          : 'Mail is off - every switch below is off and nothing is sent until this is back on.',
      quiet ? 'warn' : 'ok',
    );
  } catch (e) {
    S.d.settings.notify = before;
    render();
    toast(e.message || 'That switch could not be saved', 'err');
  }
}

/**
 * Save one part of the mail settings on its own.
 *
 * The card saves switches the moment they move; the address table and the
 * notices list are text, so they save on one button or one click. Both go
 * through the same PUT as everything else, because a half-saved notify block is
 * how a workspace ends up sending from an address nobody chose.
 */
async function saveNotifyExtra(patch, message = 'Saved') {
  if (!S.d || !S.d.settings) return;
  const notify = { ...mailNotifyFromDom(), ...patch };
  try {
    const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, notify });
    apply(res);
    render();
    if (message) toast(message, 'ok');
  } catch (e) {
    toast(e.message || 'That could not be saved', 'err');
    try { apply(await api('/api/bootstrap')); render(); } catch {}
  }
}

/** The address table as it is in the inputs right now. */
function routesFromDom() {
  const out = {};
  for (const el of $$('[data-route]')) {
    const [stream, field] = String(el.dataset.route).split('.');
    if (!stream || !field) continue;
    if (!out[stream]) out[stream] = { from: '', replyTo: '' };
    out[stream][field] = String(el.value || '').trim();
  }
  return out;
}

/**
 * What actually happened to today's mail, per person.
 *
 * The card already said who is switched on; it could not say who received
 * anything, so "his mail did not come" had to be answered by reading the code
 * and guessing. This is one small read of mail_log for the current day, shown
 * next to each person: sent, failed with the provider's own words, or nothing
 * yet. A person who was skipped because there was nothing to read shows nothing,
 * which is exactly what happened to them.
 */
let MAIL_TODAY_AT = 0;
async function loadMailToday() {
  // Five minutes, not one: the answer only changes when the briefing runs, and
  // working it out costs a full read of the order book for every person on it.
  if (Date.now() - MAIL_TODAY_AT < 300000) return;
  MAIL_TODAY_AT = Date.now();
  try {
    const res = await api('/api/mail/today');
    const rows = (res && res.people) || [];
    const key = JSON.stringify(rows.map((r) => [r.sub, r.status, r.error]));
    if (key === S.mailTodayKey) return;
    S.mailTodayKey = key;
    S.mailToday = rows;
    if (S.view === 'settings') render();
  } catch { /* not an admin, or offline: the card simply shows no status */ }
}

/** One person's state for today, or null while the card is still loading. */
function mailTodayFor(sub) {
  for (const r of S.mailToday || []) if (String(r.sub) === String(sub)) return r;
  return null;
}

/**
 * The little mark after a person's address.
 *
 * Five states, because each one needs a different answer: sent (nothing to do),
 * failed (the provider said why - hover it), sending (wait), quiet (nothing to
 * read today and the skip switch is on - turn it off to change that), off (an
 * admin switched this person off), pending (not reached yet today).
 */
function mailTodayChip(sub) {
  const r = mailTodayFor(sub);
  if (!r) return '';
  if (r.status === 'sent') return `<span class="mail-sent ok" title="Sent to ${esc(r.to || '')}${r.sent_at ? ' at ' + esc(String(r.sent_at).slice(11, 16)) : ''}">✓ sent</span>`;
  if (r.status === 'failed') return `<span class="mail-sent bad" title="${esc(r.error || 'The provider refused it')} - hover for the exact error">! failed</span>`;
  if (r.status === 'sending') return '<span class="mail-sent" title="A send is in flight right now">… sending</span>';
  if (r.status === 'quiet') return '<span class="mail-sent quiet" title="Nothing assigned to them and nothing waiting in their department - so no mail today. Turn off “Skip people who have nothing to read” above to mail everyone regardless.">· skipped</span>';
  if (r.status === 'muted') return '<span class="mail-sent none" title="Switched off above: gets no mail at all, on any channel.">off</span>';
  if (r.status === 'self') return '<span class="mail-sent none" title="They switched their own work email off from their settings, and an admin was told. Nothing to do unless you disagree - an admin can turn it back on.">off · their call</span>';
  if (r.status === 'pending') return '<span class="mail-sent" title="No mail yet today. The briefing has not run at their hour yet, or the run is still going.">… not sent yet</span>';
  return `<span class="mail-sent">${esc(r.status)}</span>`;
}

/* ── your own settings ────────────────────────────────────────
   Everything else in Settings is somebody's job - planning days, the mail
   server, the backup. This part is not: it is the account you signed in with,
   and it belongs to you whatever your role says. It used to be a grey
   "Signed in as" badge, which is why a person could not fix their own name and
   could not change their own password at all. */

/* ── your own mail switch ──────────────────────────────────────
   The mailbox has two owners: the person who receives the mail, and the admin
   who pays for it. Until now only the second one had a switch, in Settings,
   under a list of colleagues - which is why somebody who wanted to stop the 9am
   briefing had to ask an admin to untick them. This one is theirs.

   It is not a silent switch. Turning it off files a request with an admin (it
   lands in Access control, where they already look) and says so on the card, so
   "nobody told me" stays a bad excuse in both directions. */

/** This person's mail state, and what the admins have made of it. */
function myMailState() {
  const me = S.d.me || {};
  const mine = (S.d.accessRequests || [])
    .filter((r) => String(r.sub) === String(me.sub) && (r.kind === 'mail' || r.kind === 'mail-on'))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  // Two silences, and the card has to tell them apart: the person switched
  // themselves off, or an admin unticked them in Settings. The second one used
  // to be invisible here - the switch said "on" while nothing arrived.
  const muted = (S.d.settings && S.d.settings.notify && S.d.settings.notify.mailMute) || [];
  const adminMuted = muted.some((x) => String(x) === String(me.sub));
  return {
    adminMuted,
    off: !!me.mail_off || adminMuted,
    note: me.mail_off_note || '',
    since: me.mail_off_at || '',
    pending: mine.find((r) => r.status === 'pending') || null,
    last: mine.find((r) => r.status === 'approved' || r.status === 'denied') || null,
  };
}

/** The one row in the account card. */
function myMailRow() {
  const m = myMailState();
  const when = m.since ? fmt(String(m.since).slice(0, 10)) : '';
  const askedOn = m.pending && m.pending.created_at ? fmt(String(m.pending.created_at).slice(0, 10)) : '';
  const tail = m.adminMuted
    ? `<small class="me-mail-why">Switched off by an admin${m.pending ? ` · asked for it back on ${esc(askedOn)}` : ' · switch it on to ask for it back'}</small>`
    : m.off
      ? `<small class="me-mail-why">Off${when ? ' since ' + esc(when) : ''}${m.note ? ' · ' + esc(m.note) : ''}${
          m.pending ? ' · an admin has been told' : m.last && m.last.status === 'approved' ? ' · an admin agreed' : ''
        }</small>`
      : (m.last && m.last.status === 'denied' && m.last.kind === 'mail')
          || (m.last && m.last.status === 'approved' && m.last.kind === 'mail-on')
        ? `<small class="me-mail-why">An admin switched it back on${m.last.decision_note ? ' - ' + esc(m.last.decision_note) : ''}</small>`
        : '';
  const title = m.off
    ? (m.adminMuted ? 'Ask an admin to switch it back on' : 'Turn email back on')
    : 'Turn email off - an admin is told';
  const mode = String((S.d.me && S.d.me.mail_mode) || 'all') === 'digest' ? 'digest' : 'all';
  return `
        <div class="me-mail${m.off ? ' is-off' : ''}">
          <div class="me-mail-row me-mail-mode">
            <div class="me-mail-txt">
              <b class="me-mail-label">Delivery frequency: <span>${mode === 'digest' ? 'Daily morning mail' : 'All mails'}</span></b>
            </div>
            <span class="me-mail-pick">
              <select data-mail-mode aria-label="Delivery frequency" ${m.off ? 'disabled' : ''}>
                <option value="all"${mode === 'all' ? ' selected' : ''}>All mails</option>
                <option value="digest"${mode === 'digest' ? ' selected' : ''}>Daily morning mail</option>
              </select>
            </span>
          </div>
          <div class="me-mail-row me-mail-offrow">
            <div class="me-mail-txt">
              <b class="me-mail-title"><span class="me-mail-ico">${icon('mail')}</span>Incoming mails</b>
              <small>${mode === 'digest'
                ? 'The morning briefing and slip alerts. Nothing during the day.'
                : 'The daily briefing, tasks assigned to you and slip alerts.'}${m.off ? ' Password-reset codes still arrive - those are security mail.' : ''}</small>
              ${tail}
            </div>
            <label class="switch small" title="${title}">
              <input type="checkbox" data-mail-self aria-label="Incoming mails" ${m.off ? '' : 'checked'} />
              <span class="switch-track"><span class="switch-dot"></span></span>
            </label>
          </div>
        </div>`;
}

/**
 * Your own mail switch, in Settings.
 *
 * It used to sit on the account card, between the avatar and the buttons, where
 * it read as a profile field. It is not one: it is a delivery preference, and
 * delivery lives in Settings - beside the switches for everyone else.
 */
function mailPrefCard() {
  return `<div class="card tight"><div class="card-head">
      <div class="lead"><span class="head-ico grey">${icon('send')}</span>
        <div><p class="h-eyebrow">Mail</p><h3>Your briefings</h3></div></div>
    </div>${myMailRow()}</div>`;
}

/**
 * Turning it off.
 *
 * A switch that silently stops the 6am slip alert is a switch somebody flips by
 * accident on a Friday and blames on the system on Monday. The dialog says what
 * stops, what does not, and asks for the one line that saves the admin a phone
 * call - and it is the same request that shows up on the other side.
 */
function mailOffModal() {
  modal({
    title: 'Stop getting work email?',
    sub: 'An admin is told, so this is not silent. You can switch it back on here whenever you like.',
    body: `<label class="field"><span>Why? (optional - the admin sees this)</span>
        <textarea name="note" rows="2" maxlength="300" placeholder="e.g. I work off the dashboard, the mailbox fills up"></textarea></label>
      <p class="sub-line">What stops: the daily briefing, tasks assigned to you, slip and escalation alerts.
      What still arrives: a password-reset code if you ask for one - that is security mail, not work mail.
      If you lose your password with mail off, ask an admin to reset it.</p>`,
    submit: 'Turn email off',
    async onSubmit(data) {
      await saveMyMail(false, String(data.note || '').trim());
      closeModal();
    },
  });
}

/** One call for both directions, so the two paths cannot drift. */
async function saveMyMail(on, note) {
  const wasAdminMuted = myMailState().adminMuted;
  const res = await apiWithDelta('/api/me', 'PATCH', { mailOff: !on, note: note || '' });
  if (res && res.user) patchUserLocal(res.user);
  apply(res);
  saveCache();
  render();
  if (!on) toast('Work email off - an admin has been told.', 'warn');
  else if (wasAdminMuted) toast('Asked an admin to switch it back on.', 'ok');
  else toast('Work email is back on.', 'ok');
}

/** The one card every person gets, whatever their permissions. */
/**
 * Two-step sign-in, on the account card.
 *
 * The switch is the person's own: nobody enrolls anybody else, because a secret
 * an admin generated is a secret that admin still has. Setting it up hands out
 * the folder key once, proves it with a code, and only then is it on - with
 * eight recovery codes that are shown once and stored as hashes.
 */
function twoStepCard() {
  const st = S.twoStep || null;
  const on = !!(st && st.on);
  const codes = S.twoStepRecovery || [];
  const parts = [];

  if (codes.length) {
    // Shown once, on the frame the codes are minted. Nothing here can show them
    // again, because the server only ever kept their hashes.
    parts.push('<p class="sub-line" style="margin-top:10px"><b>Recovery codes</b> - write these down now, they are never shown again:</p>');
    parts.push(`<p class="mono" data-2fa-recovery style="line-height:1.9">${codes.map((c) => esc(c)).join(' &nbsp; ')}</p>`);
  }

  if (on) {
    const left = Number(st.recovery_left) || 0;
    parts.push(`<p class="sub-line">A code from your authenticator app is asked for after the password. ${left
      ? `${left} recovery code(s) left.`
      : '<b>No recovery codes left</b> - switch it off and on again for a new set.'}</p>`);
    if (S.twoStepOff) {
      parts.push(`<div class="inline" style="margin-top:10px">
        <input class="input" data-2fa-off-code inputmode="numeric" maxlength="12" placeholder="123456" style="max-width:160px" />
        <button class="btn small" data-act="2fa-off-confirm">Switch off</button>
        <button class="btn ghost small" data-act="2fa-off-cancel">Keep it on</button>
      </div>`);
    } else {
      parts.push('<div class="inline" style="margin-top:10px"><button class="btn ghost small" data-act="2fa-off">Switch off</button></div>');
    }
  } else if (st && st.secret) {
    const grouped = String(st.secret).replace(/(.{4})/g, '$1 ').trim();
    parts.push('<p class="sub-line">Add this key to your authenticator app (Google Authenticator, Authy, Microsoft Authenticator), then type the six digits it shows.</p>');
    parts.push(`<p class="mono" data-2fa-secret style="letter-spacing:2px;font-size:15px;margin:8px 0">${esc(grouped)}</p>`);
    parts.push(`<p class="sub-line">Or open <a href="${esc(st.otpauth || '#')}" rel="noopener">this link</a> on the phone that has the app.</p>`);
    parts.push(`<div class="inline" style="margin-top:10px">
      <input class="input" data-2fa-code inputmode="numeric" maxlength="6" placeholder="123456" style="max-width:140px" />
      <button class="btn primary small" data-act="2fa-confirm">Turn it on</button>
      <button class="btn ghost small" data-act="2fa-cancel">Cancel</button>
    </div>`);
  } else {
    const admin = ['admin', 'owner'].includes(String((S.d.me && S.d.me.role) || ''));
    parts.push(`<p class="sub-line">A code from an app on your phone, after the password. It is the difference between somebody guessing a password and somebody getting into the workspace.${admin ? ' <b>Recommended for an admin account.</b>' : ''}</p>`);
    parts.push('<div class="inline" style="margin-top:10px"><button class="btn small" data-act="2fa-start">Set up two-step sign-in</button></div>');
  }

  return `<div class="card" style="margin-top:14px" data-two-step>
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('lock')}</span>
        <div><p class="h-eyebrow">Security</p><h3>Two-step sign-in</h3></div>
      </div>
      <span class="badge ${on ? 'green' : 'grey'}">${on ? 'On for this account' : 'Off'}</span>
    </div>
    ${parts.join('\n')}
  </div>`;
}

/** Reads the account's own two-step state, once per visit to the card. */
function loadTwoStep(force) {
  if (S.twoStep && !force) return;
  api('/api/account/2fa').then((res) => {
    S.twoStep = res;
    if (S.view === 'settings') render();
  }).catch(() => { S.twoStep = { on: false, recovery_left: 0, has_secret: false }; });
}

function accountCard() {
  const me = S.d.me || {};
  const full = FULL_ROLES.includes(me.role);
  return `
      <div class="card me-card">
        <div class="me-top">
          ${avatarFor(me, 'avatar lg')}
          <div class="me-id">
            <h3>${esc(me.name || me.email || 'Signed in')}</h3>
            <p class="sub-line">${esc(me.email || '')}</p>
          </div>
          <span class="badge blue role-pill"><i aria-hidden="true"></i>${esc(roleLabel(me.role))}</span>
        </div>
        <div class="me-facts">
          <div><span>Department</span><b>${esc(deptLineOf(me) || 'not set')}</b></div>
          <div><span>First signed in</span><b>${me.first_login_at ? esc(stampLong(me.first_login_at)) : '-'}</b></div>
        </div>
        ${myMailRow()}
        <div class="me-actions">
          <button class="btn small" data-act="edit-profile">Edit profile</button>
          <button class="btn ghost small" data-act="change-my-password">Change password</button>
          ${canPage('sessions') ? '<a class="btn ghost small" href="#/sessions">My devices</a>' : ''}
          ${full ? '' : '<button class="btn ghost small" data-act="request-access">Request more access</button>'}
        </div>
        <p class="sub-line" style="margin-top:12px">${full
          ? (canPage('users')
            ? 'Full control · roles and departments are set from <a href="#/users">Users &amp; roles</a>.'
            : 'Full control.' )
          : 'Your role and department are an admin&rsquo;s call - ask for what you need, and it lands with them.'}</p>
      </div>`;
}

/**
 * What you may do, and what you have asked for.
 *
 * "Request access" lived only in the account menu, so a person who asked on
 * Monday had no way to learn on Wednesday whether it was pending or declined
 * without opening that menu again.
 */
function myAccessCard() {
  const mine = (S.d.accessRequests || []).filter((r) => String(r.sub) === String(S.d.me.sub));
  const pending = mine.filter((r) => r.status === 'pending');
  const decided = mine.filter((r) => r.status !== 'pending').slice(0, 4);
  const chip = (r) => {
    const mail = r.kind === 'mail';
    const mailOn = r.kind === 'mail-on';
    const what = mail
      ? 'Work email off'
      : mailOn
        ? 'Work email back on'
        : ([r.ask_role, r.ask_dept].filter(Boolean).join(' · ') || 'more access');
    const when = r.created_at ? fmt(String(r.created_at).slice(0, 10)) : '';
    if (r.status === 'pending') return `<div class="ask-row"><span class="badge amber">Waiting</span><span>${esc(what)}</span><small>${esc(r.note || when)}</small></div>`;
    // For a mail ask the two decisions are not approve/decline: they are
    // "your call stands" and "mail is back on". Saying otherwise is how a
    // person reads "declined" as a telling-off about a mailbox.
    const tone = r.status === 'approved' ? 'green' : (mail || mailOn ? 'grey' : 'red');
    const label = mail
      ? (r.status === 'approved' ? 'Kept off' : 'Back on')
      : mailOn
        ? (r.status === 'approved' ? 'Back on' : 'Kept off')
        : (r.status === 'approved' ? 'Approved' : 'Declined');
    return `<div class="ask-row"><span class="badge ${tone}">${label}</span><span>${esc(what)}</span><small>${esc(r.decision_note || when)}</small></div>`;
  };
  return `
      <div class="card">
        <div class="card-head">
          <div class="lead">
            <span class="head-ico grey">${icon('shield')}</span>
            <div><p class="h-eyebrow">Access</p><h3>What you can do</h3></div>
          </div>
          ${pending.length ? `<span class="badge amber">${pending.length} waiting</span>` : ''}
        </div>
        ${mine.length
          ? `<div class="ask-list">${pending.map(chip).join('')}${decided.map(chip).join('')}</div>`
          : '<p class="sub-line">You have not asked for anything yet. If a screen is missing, ask for the role or department behind it.</p>'}
        <div class="me-actions">
          <button class="btn small" data-act="request-access">Request access</button>
        </div>
      </div>`;
}

/** The SOP card: the plan, written out, for everyone who has to follow it. */
function sopCard(draft) {
  // `draft` is what is in the inputs right now. Reading the saved settings here
  // meant the reference column sat one save behind the form beside it: change 7
  // to 4 and the card still said 7. The form is the truth until Save.
  const saved = S.d.settings;
  const s = {
    ...saved,
    dur: { ...saved.dur, ...(draft && draft.dur ? draft.dur : {}) },
    cap: draft && draft.cap !== undefined ? draft.cap : saved.cap,
  };
  return `
    <div class="card">
      <div class="card-head"><div class="lead"><span class="head-ico grey">${icon('gear')}</span><div><p class="h-eyebrow">Reference</p><h3>The SOP</h3></div></div></div>
      <div class="stage-list sop-list">
        <div class="stage-row"><div class="stage-no">1</div><div><div class="stage-name">Design &amp; BOM</div><div class="stage-meta">${s.dur.des} working days after confirmation</div></div></div>
        <div class="stage-row"><div class="stage-no">2</div><div><div class="stage-name">Drawing approval + procurement</div><div class="stage-meta">parallel - approval ${s.dur.apr}d, materials ${s.dur.pro}d</div></div></div>
        <div class="stage-row on"><div class="stage-no">3</div><div><div class="stage-name">Production</div><div class="stage-meta">starts next working day - ${n1(s.cap)} MT/day</div></div></div>
        <div class="stage-row"><div class="stage-no">4</div><div><div class="stage-name">QC inspection</div><div class="stage-meta">${s.dur.qc} working day</div></div></div>
        <div class="stage-row"><div class="stage-no">5</div><div><div class="stage-name">Packing &amp; dispatch</div><div class="stage-meta">${s.dur.dsp} working day</div></div></div>
      </div>
      <p class="sop-base"><span>${icon('clock')}</span>Base lead time: ${s.dur.des + Math.max(s.dur.apr, s.dur.pro) + s.dur.qc + s.dur.dsp} working days + Production</p>
      <p class="sub-line" style="margin-top:12px">Forecast dispatch = latest of approval/material + production days + QC + dispatch. Buffer compares it with the customer due date.</p>
    </div>`;
}

/**
 * Settings for someone with no workspace powers at all.
 *
 * This is the page an Editor or a Viewer gets: their own account, what they may
 * ask for, and the SOP. No planning inputs they cannot move, no mail server, no
 * backup button - those used to appear disabled, which reads as "not allowed"
 * on a screen they had no reason to be on.
 */
function mySettingsPage() {
  return `
  <div class="split">
    <div style="display:grid;gap:14px">
      ${accountCard()}
      ${mailPrefCard()}
      ${myAccessCard()}
    </div>
    <div data-sop-ref>${sopCard()}</div>
  </div>`;
}

/**
 * The picture, shrunk in the browser.
 *
 * A phone photo is 3-8 MB; the account row is not the place for one. This crops
 * it square around the middle, draws it at 176×176 and encodes JPEG - about
 * 12 KB, which is a tenth of what the server will accept. The crop is centred
 * because a face is usually in the middle of the frame, and no crop at all would
 * squash it.
 *
 * Everything here degrades: a browser with no canvas throws a message a person
 * can act on instead of silently uploading nothing.
 */
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(String(file.type || ''))) {
      reject(new Error('Pick a picture - JPG, PNG or WebP'));
      return;
    }
    if (file.size > 12_000_000) {
      reject(new Error('That file is very large. Pick a picture under 12 MB.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture could not be read')); };
    img.onload = () => {
      try {
        const size = 176;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('This browser cannot resize a picture - try another one');
        const side = Math.min(img.width || size, img.height || size);
        ctx.drawImage(
          img,
          Math.max(0, ((img.width || side) - side) / 2),
          Math.max(0, ((img.height || side) - side) / 2),
          side, side, 0, 0, size, size,
        );
        const out = canvas.toDataURL('image/jpeg', 0.82);
        if (!out || out.length < 200) throw new Error('That picture could not be read');
        resolve(out);
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.src = url;
  });
}

/**
 * Settings → Edit profile is the card's pencil.
 *
 * It used to be a smaller form that only knew a name, a number and a photo,
 * while the card's pencil knew the links as well - two editors for one profile,
 * and whichever you opened decided which fields you could fix. There is one now.
 */
function profileModal() {
  editPersonModal(S.d.me || {});
}

/**
 * Changing your own password.
 *
 * The route has existed since sign-in was built; nothing in the UI ever called
 * it, so the only way to change a password was to ask an admin to reset it. The
 * strength meter is the same one the admin uses, because "strong enough" must
 * not mean two different things on two screens.
 */
function myPasswordModal() {
  /**
   * Three fields, each readable through its own eye, and the way out on the
   * first label: "Forgot password?" mails a 6-digit code to the address on the
   * account, which is the same code card the sign-in screen opens.
   *
   * The card is drawn to the shop's own sketch: a title, three plain labels, a
   * four-segment meter under the new password and two buttons at the foot. No
   * paragraph of explanation above it - the fields say what they want, and the
   * meter says how the password reads.
   */
  const eye = `<button type="button" class="pw-eye" data-act="pw-eye" title="View password" aria-label="View password">${icon('eye')}</button>`;
  modal({
    title: 'Change your password',
    className: 'pw-modal',
    closeX: true,
    body: `<div class="pw-form">
      <label class="field pw-field">
        <span class="pw-label"><span>Current password</span>
          <button type="button" class="pw-forgot" data-act="reset-via-email">Forgot password?</button>
        </span>
        <span class="pw-wrap">
          <input name="current" type="password" autocomplete="current-password" required autofocus />
          ${eye}
        </span>
      </label>
      ${pwField('New password', 'next', 'required minlength="8"', { segs: 4 })}
      <label class="field pw-field">
        <span>Confirm new password</span>
        <span class="pw-wrap">
          <input name="confirm" type="password" autocomplete="new-password" required minlength="8" />
          ${eye}
        </span>
      </label>
    </div>`,
    submitClass: 'primary pw-submit',
    submit: 'Change password',
    async onSubmit(data) {
      const next = String(data.next || '');
      if (next !== String(data.confirm || '')) throw new Error('The two new passwords do not match');
      const res = await api('/api/auth/password', 'POST', { current: data.current, next });
      closeModal();
      toast(res && res.signedOut
        ? `Password changed · ${res.signedOut} other device${res.signedOut === 1 ? '' : 's'} signed out`
        : 'Password changed', 'ok');
    },
  });
}

/**
 * The longer stamp the profile card uses: "Nov 27, 2026, 12:10 PM".
 *
 * Timestamps are stored as UTC ISO strings. The card shows them in the
 * viewer's own clock, because "when did they last sign in" is a question about
 * a moment, not about a string - and a person reading it compares it with the
 * clock on their own wall.
 */
function stampLong(v) {
  if (!v) return '';
  const raw = String(v);
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10);
  return d.toLocaleString('en-US', {
    month: 'short', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

/** The clock alone: "12:10 PM". For a timeline that already says which day. */
function clockOf(v) {
  const raw = String(v || '');
  if (!raw) return '';
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

/** "2h 14m" - how long something has been open. */
function spanWord(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/**
 * Links to a person, built from what the card knows.
 *
 * A handle and a full link both work, for every network - not just Teams. The
 * old version concatenated blindly, so pasting `https://instagram.com/amol` into
 * the field produced `instagram.com/https://instagram.com/amol`, which is a link
 * that only looks like one.
 */
function personLinks(u) {
  const asLink = (raw, build) => (/^https?:\/\//i.test(String(raw).trim()) ? String(raw).trim() : build(String(raw).trim()));
  const out = [];
  if (u.phone) {
    const digits = String(u.phone).replace(/[^0-9]/g, '');
    out.push(`<a class="prof-link wa" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener noreferrer"
      title="WhatsApp ${esc(u.phone)}" aria-label="WhatsApp ${esc(u.name || '')}">${icon('whatsapp')}</a>`);
  }
  if (u.instagram) {
    // `@handle`, `handle` or a full profile link - all three end up at the same
    // place, and the title says which one was stored so a wrong profile is easy
    // to spot.
    const raw = String(u.instagram).trim();
    const handle = raw.replace(/^@+/, '');
    const href = asLink(raw, (h) => `https://instagram.com/${h.replace(/^@+/, '')}`);
    out.push(`<a class="prof-link ig" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(/^https?:/i.test(raw) ? raw : '@' + handle + ' on Instagram')}" aria-label="Instagram">${icon('instagram')}</a>`);
  }
  if (u.linkedin) {
    const href = asLink(u.linkedin, (h) => `https://linkedin.com/in/${h.replace(/^\/+/, '')}`);
    out.push(`<a class="prof-link li" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(href)}" aria-label="LinkedIn">${icon('linkedin')}</a>`);
  }
  if (u.email) {
    out.push(`<a class="prof-link mail" href="mailto:${esc(u.email)}" title="${esc(u.email)}"
      aria-label="Email ${esc(u.name || '')}">${icon('mail')}</a>`);
  }
  if (u.custom_url) {
    const href = asLink(u.custom_url, (h) => `https://${h}`);
    out.push(`<a class="prof-link custom" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(href)}" aria-label="${esc(u.custom_label || 'Link')}">${icon('link')}<span>${esc(u.custom_label || 'Link')}</span></a>`);
  }
  if (u.teams) {
    // A full chat link wins; a work email or a handle opens a chat with them.
    const href = asLink(u.teams, (h) => `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(h)}`);
    out.push(`<a class="prof-link teams" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="Microsoft Teams" aria-label="Teams ${esc(u.name || '')}">${icon('teams')}</a>`);
  }
  return out.length ? `<div class="prof-links">${out.join('')}</div>` : '';
}

/**
 * One person, opened.
 *
 * The card has to answer "who is this, and how do I reach them?" without a
 * scroll: a dialog that runs past the bottom of the screen hides exactly the
 * thing people opened it for - the buttons. So the sign-in fact lives in the
 * header rather than as another row, every fact is one strip of the same
 * height, and the actions are a single line under a hairline.
 *
 * The pencil is for the person themselves as well as an admin: your own number,
 * photo and links are yours to correct, and the dialog behind the pencil is the
 * same one Settings → Edit profile opens.
 */
function personCardModal(u) {
  const canManage = cap('users');
  const me = S.d.me || {};
  const isMe = String(u.sub) === String(me.sub);
  const canEdit = canManage || isMe;
  // One labelled strip per fact, in the order the card was asked for: reach them
  // (email, number), place them (department, then the role inside it), and when
  // they first signed in. A job title used to sit between department and role -
  // a third answer to "what do they do", usually blank, so it is gone.
  const row = (label, value, muted) =>
    `<div class="prof-row"><span>${esc(label)}</span><b${muted ? ' class="muted"' : ''}>${value}</b></div>`;
  const roleCell = esc(roleLabel(u.role));
  const rows = [
    row('Email', u.email ? esc(u.email) : 'not set', !u.email),
    row('Contact number', u.phone ? esc(u.phone) : 'not set', !u.phone),
    row('Department', deptListOf(u).length ? profileDeptTagsOf(u) : 'none', !deptListOf(u).length),
    row('Role', roleCell, false),
    row('First sign-in', u.first_login_at ? esc(stampLong(u.first_login_at)) : 'never', !u.first_login_at),
  ];
  // Department first, then role - the order the card reads in.
  // "Welcome pending" belongs on this line with the rest of the facts about the
  // account: a person whose mail never arrived looks identical to one who was
  // told, until somebody opens the log.
  const meta = [profileDeptTagsOf(u), esc(roleLabel(u.role)), u.active ? '' : 'Disabled',
    u.welcome_pending && u.email && u.active ? 'welcome mail pending' : '']
    .filter(Boolean).join(' · ');
  const lastSeen = u.last_login_at ? esc(stampLong(u.last_login_at)) : 'never';
  // The heart is a shape, not a paragraph: filled when it is on, an outline when
  // it is not, and the number beside it is the whole count. Nothing flies out of
  // it - the click already answered, instantly, in the button itself.
  const heart = `<svg class="heart-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.1 20.6c-.3 0-.6-.1-.8-.3C7.9 17.4 2 13.3 2 8.6 2 5.5 4.4 3 7.4 3c1.9 0 3.6 1 4.7 2.6C13 4 14.7 3 16.6 3 19.6 3 22 5.5 22 8.6c0 4.7-5.9 8.8-9.3 11.7-.2.2-.5.3-.6.3z"/></svg>`;
  const body = `
    <div class="prof2">
      <div class="prof2-top">
        <span class="prof2-ava">${avatarFor(u, 'avatar')}</span>
        <div class="prof2-id">
          <div class="prof2-meta">${meta}</div>
          <div class="prof2-last"><i></i>Last sign-in ${lastSeen}</div>
        </div>
        <div class="prof2-tools">
          <button type="button" class="prof2-like" data-act="like-person" data-id="${esc(u.sub)}"
            aria-pressed="false" aria-label="Like this profile" title="Like">
            ${heart}<b data-like-count hidden></b>
          </button>
          ${canEdit ? `<button type="button" class="prof2-edit" data-act="edit-person" data-sub="${esc(u.sub)}" title="Edit profile" aria-label="Edit profile">${icon('pencil')}</button>` : ''}
        </div>
      </div>
      ${personLinks(u)}
      <div class="prof-rows prof2-fields">${rows.join('')}</div>
      ${canManage ? `<div class="prof2-actions">
        ${u.email && u.active ? `<button type="button" class="btn ghost" data-act="welcome-person" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Send welcome</button>` : ''}
        <button type="button" class="btn ghost" data-act="reset-password" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Reset password</button>
        ${isMe ? '' : `<button type="button" class="btn delete" data-act="delete-person" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Delete this User</button>`}
      </div>` : ''}
      ${canManage ? '<p class="prof2-note">Only an admin or manager can manage members. Resetting a password or removing an account signs that member out everywhere.</p>' : ''}
    </div>`;

  modal({
    title: u.name || u.email || 'Person',
    profile: true,
    closeX: true,
    plain: true,
    body,
    onSubmit() { closeModal(); },
  });
  wirePersonLikes(u.sub);
}

/**
 * "Aaj tak kitne likes mile" - the count on your own profile, read when the
 * account menu opens.
 *
 * It sits in the menu rather than on a screen of its own because it is one
 * number, and the heart on the card it belongs to already shows the same one.
 */
async function refreshMyLikes() {
  const me = (S.d && S.d.me) || {};
  const out = $('#acctLikes');
  if (!me.sub || !out) return;
  try {
    const r = await api('/api/users/' + encodeURIComponent(me.sub) + '/likes');
    const n = Number((r && r.likes) || 0) || 0;
    out.textContent = n > 0 ? `${n} like${n === 1 ? '' : 's'} till date` : 'No likes yet';
    out.classList.toggle('on', n > 0);
  } catch { /* the menu works without the number */ }
}

/**
 * The heart's number. Zero is not printed: an empty heart already says "nobody
 * yet", and a row of zeros on every card is noise. When there is a number it is
 * small, and it sits with the heart it belongs to.
 */
function setLikeCount(el, n) {
  const count = Number(n) || 0;
  el.textContent = count > 0 ? String(count) : '';
  el.hidden = count <= 0;
}

/** The heart's number, read once when the card opens (never on the poll). */
async function wirePersonLikes(sub) {
  const host = $('#modal');
  if (!host) return;
  const btn = host.querySelector('[data-act="like-person"]');
  const count = host.querySelector('[data-like-count]');
  if (!btn || !count) return;
  try {
    const r = await api('/api/users/' + encodeURIComponent(sub) + '/likes');
    if (!btn.isConnected) return;
    // A click that landed while this read was in flight already owns the number;
    // overwriting it here would make the count jump backwards for a frame.
    if (btn.dataset.dirty === '1') return;
    const n = Number(r.likes) || 0;
    // The number the click starts from. Without it a click has to wait for the
    // server before it can show anything - which is the lag being fixed.
    btn.dataset.likes = String(n);
    setLikeCount(count, n);
    btn.classList.toggle('on', !!r.liked);
    btn.setAttribute('aria-pressed', r.liked ? 'true' : 'false');
  } catch { /* the card is still readable without the count */ }
}

/**
 * The one bit of motion a like gets: the heart itself, once.
 *
 * It used to throw seven ❤ characters out of the button. It looked like a phone
 * chat, not like a plant's CRM - and the animation was the thing standing
 * between the click and the number. The class is removed by the animation's own
 * `animationend`, so a second click restarts it instead of stacking timers.
 */
function popHeart(el) {
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth;              // restart the keyframes on a second click
  el.classList.add('pop');
}

/**
 * The hearts, on the way out.
 *
 * They were removed because they stood between the click and the number, and
 * that is still the rule this follows: the like, the count and the heart's own
 * state all happen first, synchronously. These are six spans with a CSS
 * animation and no timers of their own - one frame later, and they are gone.
 * Nothing here can delay the number; if the browser is busy, the hearts are the
 * thing that gets dropped, which is the right way round.
 */
function burstHearts(el) {
  if (!el || typeof el.appendChild !== 'function') return;
  // Respect the one preference that means "do not move things at me".
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch { /* no media query support: the hearts are harmless */ }
  const layer = el.querySelector('.heart-burst') || document.createElement('span');
  layer.className = 'heart-burst';
  if (!layer.parentNode) el.appendChild(layer);
  for (let i = 0; i < 6; i += 1) {
    const h = document.createElement('i');
    // A spread, not a fountain: two on the left, two on the right, two up.
    const dx = (i % 2 ? 1 : -1) * (14 + Math.random() * 26);
    const lift = 34 + Math.random() * 26;
    h.style.setProperty('--dx', `${Math.round(dx)}px`);
    h.style.setProperty('--dy', `${Math.round(-lift)}px`);
    h.style.animationDelay = `${i * 22}ms`;
    h.textContent = '❤';
    h.addEventListener('animationend', () => h.remove(), { once: true });
    layer.appendChild(h);
  }
  // A second click while the first burst is alive reuses the layer instead of
  // stacking dozens of spans on the button.
  setTimeout(() => { if (!layer.childElementCount) layer.remove(); }, 1400);
}

/**
 * The form behind the pencil, and behind Settings → Edit profile.
 *
 * One dialog, two audiences: you editing yourself, or an admin editing somebody
 * else. Everything that is *about the person* lives here - face, name, number
 * and the three links - and everything that is about their *powers*
 * (role, department, password) stays out, because those belong to Users & roles
 * and to the password check there.
 *
 * The email is the login, so only an admin can change it; your own card shows it
 * as read-only rather than pretending it can be typed into.
 */
function editPersonModal(u) {
  const me = S.d.me || {};
  const isMe = String(u.sub) === String(me.sub);
  const canManage = cap('users');
  if (!isMe && !canManage) return;

  // undefined = untouched, null = removed, string = a new picture waiting for
  // Save. Picking a file must not upload it: half the time it is the wrong one.
  S.photoDraft = undefined;

  const photo = isMe
    ? `<div class="photo-pick">
        <span class="photo-preview" id="photoPreview">${avatarFor(u, 'avatar lg')}</span>
        <div class="photo-acts">
          <button type="button" class="btn small" data-act="pick-photo">${u.photo_at ? 'Change photo' : 'Add a photo'}</button>
          <button type="button" class="btn ghost small" data-act="clear-photo" ${u.photo_at ? '' : 'hidden'}>Remove</button>
          <small class="sub-line">Square is best - it is shrunk to 176×176 in this browser.</small>
        </div>
        <input type="file" id="photoInput" data-photo-input accept="image/png,image/jpeg,image/webp" hidden />
      </div>`
    : '';

  modal({
    title: 'Edit profile',
    sub: isMe ? 'What your colleagues see on your card.' : `What the card for ${u.name || u.email || 'this person'} shows.`,
    wide: true,
    body: `
      ${photo}
      <div class="form-grid">
        <label class="field"><span>Full name</span>
          <input name="name" value="${esc(u.name || '')}" maxlength="80" required autofocus /></label>
        ${canManage && !isMe
          ? `<label class="field"><span>Email (their login)</span>
              <input name="email" type="email" value="${esc(u.email || '')}" maxlength="120" required /></label>`
          : `<label class="field"><span>Email (your login)</span>
              <input name="email" value="${esc(u.email || '')}" readonly disabled /></label>`}
        <label class="field"><span>Contact number</span>
          <input name="phone" type="tel" value="${esc(u.phone || '')}" maxlength="30" placeholder="+91 98765 43210" /></label>
        <label class="field"><span>Instagram</span>
          <input name="instagram" value="${esc(u.instagram || '')}" maxlength="120" placeholder="@handle or a profile link" /></label>
        <label class="field"><span>LinkedIn</span>
          <input name="linkedin" value="${esc(u.linkedin || '')}" maxlength="200" placeholder="in/handle or a profile link" /></label>
        <label class="field"><span>Microsoft Teams</span>
          <input name="teams" value="${esc(u.teams || '')}" maxlength="200" placeholder="Work email, handle, or chat link" /></label>
        <label class="field"><span>Your own link - label</span>
          <input name="custom_label" value="${esc(u.custom_label || '')}" maxlength="40" placeholder="Portfolio, drawing folder, shop page" /></label>
        <label class="field"><span>…and where it goes</span>
          <input name="custom_url" value="${esc(u.custom_url || '')}" maxlength="300" placeholder="arssolartech.in/portfolio" /></label>
      </div>
      <p class="sub-line" style="margin-top:10px">
        A handle or a full link both work - the card builds the right link itself.
        ${canManage && !isMe ? 'Role and department are set in <a href="#/users">Users &amp; roles</a>.' : 'Role and department are an admin&rsquo;s call.'}
      </p>`,
    submit: 'Save profile',
    async onSubmit(data) {
      const body = {};
      for (const k of ['name', 'phone', 'instagram', 'linkedin', 'teams', 'custom_label', 'custom_url']) {
        body[k] = String(data[k] ?? '').trim();
      }
      if (!body.custom_label && !body.custom_url) {
        body.custom_label = '';
        body.custom_url = '';
      } else if (!body.custom_label || !body.custom_url) {
        throw new Error('A link needs both a label and an address');
      }
      if (!body.name) throw new Error('A person needs a name');
      if (canManage && !isMe) body.email = String(data.email || '').trim();
      if (isMe && S.photoDraft !== undefined) body.photo = S.photoDraft;

      const path = isMe ? '/api/me' : '/api/users/' + encodeURIComponent(u.sub);
      const res = await apiWithDelta(path, 'PATCH', body);
      const saved = res.user || { ...u, ...body };
      patchUserLocal(saved);
      apply(res);
      closeModal();
      render();
      toast(isMe
        ? (S.photoDraft === undefined ? 'Profile saved' : S.photoDraft ? 'Profile and photo saved' : 'Profile saved, photo removed')
        : 'Profile updated', 'ok');
      if (res.user) personCardModal(res.user);
    },
  });
}

/** A department contact: no login, but still somebody the plant calls. */
/**
 * A department contact - somebody on the floor with no login of their own.
 *
 * Same card as an account holder, deliberately: a person is a person whether or
 * not they have an account, and two different-looking cards for the same
 * question ("who is this and how do I reach them?") is the kind of inconsistency
 * that makes an app feel older than it is. What a contact does not get is the
 * things it cannot have - no heart to like, no sign-in times, no password, no
 * delete. Each one of those is absent because there is nothing behind it.
 */
function departmentContactModal(p) {
  const row = (label, value, muted) =>
    `<div class="prof-row"><span>${esc(label)}</span><b${muted ? ' class="muted"' : ''}>${value}</b></div>`;
  const rows = [
    row('Department', deptLineOf(p) ? esc(deptLineOf(p)) : 'none', !deptLineOf(p)),
    row('Email', p.email ? esc(p.email) : 'not set', !p.email),
    row('Contact number', p.phone ? esc(p.phone) : 'not set', !p.phone),
  ];
  const links = [];
  if (p.phone) links.push(`<a class="prof-link wa" href="https://wa.me/${esc(String(p.phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener noreferrer" title="WhatsApp ${esc(p.phone)}" aria-label="WhatsApp">${icon('phone')}</a>`);
  if (p.email) links.push(`<a class="prof-link mail" href="mailto:${esc(p.email)}" title="${esc(p.email)}" aria-label="Email">${icon('send')}</a>`);
  const who = { name: p.name || 'Contact', email: p.email || '', photo_at: null };
  modal({
    title: p.name || 'Department contact',
    profile: true,
    closeX: true,
    plain: true,
    body: `
      <div class="prof2">
        <div class="prof2-top">
          <span class="prof2-ava">${avatarFor(who, 'avatar')}</span>
          <div class="prof2-id">
            <div class="prof2-meta">${esc([p.dept, 'Contact · no login'].filter(Boolean).join(' · '))}</div>
            <div class="prof2-last"><i></i>No account - reached by phone or mail</div>
          </div>
        </div>
        ${links.length ? `<div class="prof-links">${links.join('')}</div>` : ''}
        <div class="prof-rows prof2-fields">${rows.join('')}</div>
        <p class="prof2-note">A contact has no login and gets no mail. Their name, number and department live in
          <a href="#/settings" data-modal-close>Settings → People</a>.</p>
      </div>`,
    onSubmit() { closeModal(); },
  });
}

/**
 * The team - as people you can open.
 *
 * This card used to be one row per department with a stack of faces: it answered
 * "how many in Design?" and nothing else. The names were not there to read, and
 * a face could not be clicked. It is now one tile per person - name, role and
 * department, with an eye that opens their card - and the department counts sit
 * underneath as chips, small enough to scan but not the point of the card.
 */
/**
 * The team - grouped the way the plant is: one block per department.
 *
 * A single grid of everybody answered "who works here?" but not "who is in
 * Design?" - the question that actually gets asked, because that is the
 * department you walk to with a drawing. So the tiles are grouped under their
 * department, with the count beside the name, and the departments that have
 * nobody are named once underneath instead of being drawn as empty boxes.
 *
 * One tile per person, and a contact without a login is a person too.
 */
function teamSummaryCard(roster) {
  const users = S.d.users || [];
  const depts = (S.d.meta.depts || []);
  const accounts = users.filter((u) => u.active).length;
  const contacts = roster.filter((p) => p && !p.account).length;
  const people = users.length + contacts;
  const me = S.d.me || {};
  const key = (d) => String(d || '').trim().toLowerCase();

  const order = peopleSorted(users);
  const contactRows = roster
    .filter((p) => p && !p.account)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const hay = (name, role, depts, extra = '') => [name, role, extra, ...(depts || [])]
    .filter(Boolean).join(' ').toLowerCase();
  // `only`: the department whose block this tile is drawn in. A person who
  // covers two floors is on both lists - that is the point of the list - but
  // each card names the floor it is standing on, not the pair.
  const tile = (u) => `<button type="button" class="person-tile${u.active ? '' : ' is-off'}"
      data-search="${esc(hay(u.name, roleLabel(u.role), deptListOf(u), u.email || ''))}"
      data-act="view-person" data-sub="${esc(u.sub)}"
      aria-label="View the profile of ${esc(u.name || u.email || 'this person')}">
      <span class="person-tile-ava">${avatarFor(u, 'avatar')}</span>
      <span class="person-tile-main">
        <b>${esc(u.name || 'Unnamed')}${u.sub === me.sub ? ' <span class="badge blue">you</span>' : ''}</b>
        <small>${esc(roleLabel(u.role))}${deptListOf(u).length ? ' · ' + profileDeptTagsOf(u) : ''}</small>
      </span>
      <span class="person-tile-eye" aria-hidden="true">${icon('eye')}</span>
    </button>`;

  const contactTile = (p) => `<button type="button" class="person-tile is-contact"
      data-search="${esc(hay(p.name, 'contact', deptListOf(p), p.email || ''))}"
      data-act="view-contact" data-id="${esc(p.id || '')}"
      aria-label="View ${esc(p.name || 'this contact')}">
      <span class="person-tile-ava">${avatarOf(p.sub, p.name, p.email, 'avatar')}</span>
      <span class="person-tile-main">
        <b>${esc(p.name || 'Unnamed')}</b>
        <small>Contact${deptLineOf(p) ? ' · ' + deptTagsOf(p) : ''}</small>
      </span>
      <span class="person-tile-eye" aria-hidden="true">${icon('eye')}</span>
    </button>`;

  // One list of everyone, then bucketed. `dept` is free text, so the comparison
  // is case-insensitive: "Design" and "design" are one department - and a
  // department the settings list does not know about still gets its own block
  // rather than being swept into a bin nobody reads.
  const buckets = new Map();
  for (const d of depts) buckets.set(key(d), { dept: d, tiles: [] });
  const homeless = { dept: 'No department', tiles: [] };
  const bucketFor = (dept) => {
    const k = key(dept);
    if (!k) return homeless;
    if (!buckets.has(k)) buckets.set(k, { dept: String(dept).trim(), tiles: [] });
    return buckets.get(k);
  };
  // One person, one card: they sit in the department they belong to, and any
  // other department they have been given is a chip under their name. A person
  // who covers two departments used to be drawn under both, so the block counts
  // added up to more than the number of people on the page.
  for (const u of order) {
    const home = String(u.dept || '').trim();
    bucketFor(home).tiles.push(tile(u));
  }
  for (const p of contactRows) bucketFor(p.dept).tiles.push(contactTile(p));

  const groups = [...buckets.values()].filter((g) => g.tiles.length);
  // Departments are counted by the people filed in them; a granted department
  // shows on the card as a chip, not as a second person.
  const deptsWithPeople = new Set(groups.filter((g) => g !== homeless).map((g) => g.dept));
  const empty = depts.filter((d) => !deptsWithPeople.has(d));

  return `
      <div class="people-search" data-search-scope>
        ${searchBarHtml({
          key: 'teamSearch',
          placeholder: 'Search the team - name, department, role…',
          label: 'Search the team',
        })}
      <div class="card">
        <div class="card-head">
          <div class="lead">
            <span class="head-ico grey">${icon('users')}</span>
            <div>
              <p class="h-eyebrow">Team</p>
              <h3>${people} ${people === 1 ? 'person' : 'people'} in ${deptsWithPeople.size} ${deptsWithPeople.size === 1 ? 'department' : 'departments'}</h3>
            </div>
          </div>
          <div class="inline">
            <span class="hint">${accounts} with an account${contacts ? ` · ${contacts} contact${contacts === 1 ? '' : 's'} without one` : ''}</span>
            <a class="btn small" href="#/users">Users &amp; roles</a>
          </div>
        </div>
        <div class="team-groups">
          ${groups.map((g) => `
            <section class="team-group" data-search-group>
              <div class="team-group-head">
                <span class="team-group-name">${esc(g.dept)}</span>
                <span class="team-group-n">${g.tiles.length}</span>
              </div>
              <div class="people-grid">${g.tiles.join('')}</div>
            </section>`).join('') || '<p class="sub-line" style="padding:4px 18px 10px">Nobody yet - add the first account in Users &amp; roles.</p>'}
        </div>
        ${empty.length ? `<p class="team-empty">No one yet: ${empty.map((d) => esc(d)).join(' · ')}</p>` : ''}
        <p class="team-empty is-hidden" data-search-empty>Nobody matches that search.</p>
        <p class="sub-line" style="margin:12px 18px 16px">
          Open anyone to see their details. Roles, departments and passwords are set in
          <a href="#/users">Users &amp; roles</a>.
        </p>
      </div>
      </div>`;
}

/**
 * Settings → Documents: the letterhead.
 *
 * Everything here is printed on an invoice, so nothing here is guessed. The
 * GSTIN field says out loud what shape it expects - a mistyped one is refused
 * before it reaches a sheet, and the invoice keeps saying "not recorded" until a
 * real one is in place.
 */
const IN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka', 'Kerala',
  'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland',
  'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman & Nicobar Islands', 'Chandigarh',
  'Dadra & Nagar Haveli and Daman & Diu', 'Other'];

function documentsPanel(canEdit) {
  const c = (S.d.settings && S.d.settings.company) || {};
  const mailsReady = !!((S.d.meta && S.d.meta.channels) || {}).email;
  const ro = canEdit ? '' : 'disabled';
  const states = IN_STATES.includes(c.state) || !c.state ? IN_STATES : [c.state, ...IN_STATES];
  return `<div class="split">
    <div style="display:grid;gap:14px">
      <div class="card">
        <div class="card-head">
          <div class="lead"><span class="head-ico grey">${icon('file')}</span>
            <div><p class="h-eyebrow">Letterhead</p><h3>ARS Solartech, as printed</h3></div></div>
          <span class="hint">every invoice and challan reads this</span>
        </div>
        <div class="form-grid">
          ${field('Firm name', 'co_name', c.name, 'text', `maxlength="120" ${ro}`)}
          ${field('GSTIN', 'co_gstin', c.gstin, 'text', `maxlength="15" spellcheck="false" placeholder="27ABCDE1234F1Z5" ${ro}`)}
          ${field('Phone', 'co_phone', c.phone, 'tel', ro)}
          ${field('Email', 'co_email', c.email, 'email', ro)}
          ${field('City', 'co_city', c.city, ro)}
          <label class="field"><span>State</span>
            <select name="co_state" ${ro}>
              ${opt('', 'Not set', c.state)}
              ${states.map((x) => opt(x, x, c.state)).join('')}
            </select></label>
          ${field('PIN', 'co_pincode', c.pincode, 'text', `maxlength="6" inputmode="numeric" ${ro}`)}
        </div>
        <label class="field" style="margin-top:10px"><span>Address</span>
          <textarea name="co_address" rows="3" ${ro} placeholder="Plot / gat no, street, area">${esc(c.address || '')}</textarea></label>
        <div class="inline" style="margin-top:12px">
          <button class="btn primary small" data-act="save-company" ${canEdit ? '' : 'disabled'}>Save letterhead</button>
          <span class="hint">A GSTIN must be 15 characters; anything else is left blank rather than printed.</span>
        </div>
      </div>

      <div class="card tight">
        <p class="sub-line" style="margin:0">
          <b>Why the state matters.</b> When the firm's state and the customer's state differ, the invoice
          charges IGST; when they match, it splits the same amount into CGST and SGST. If either state is
          missing, the invoice prints one GST line instead of guessing a place of supply.
        </p>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="lead"><span class="head-ico grey">${icon('building')}</span>
            <div><p class="h-eyebrow">Bank &amp; terms</p><h3>What every invoice carries below the items</h3></div></div>
          <span class="hint">printed when filled</span>
        </div>
        <div class="form-grid">
          ${field('Bank', 'co_bank_name', (c.bank || {}).name, 'text', ro)}
          ${field('Account number', 'co_bank_account', (c.bank || {}).account, 'text', ro)}
          ${field('IFSC', 'co_bank_ifsc', (c.bank || {}).ifsc, 'text', `maxlength="11" spellcheck="false" ${ro}`)}
          ${field('Branch', 'co_bank_branch', (c.bank || {}).branch, 'text', ro)}
          ${field('UPI ID', 'co_bank_upi', (c.bank || {}).upi, 'text', `spellcheck="false" ${ro}`)}
        </div>
        <label class="field" style="margin-top:10px"><span>Terms &amp; conditions</span>
          <textarea name="co_terms" rows="3" ${ro} placeholder="One term per line">${esc(c.terms || '')}</textarea></label>
        <label class="field" style="margin-top:10px"><span>Declaration</span>
          <textarea name="co_declaration" rows="2" ${ro} placeholder="Printed above the signature on a tax invoice">${esc(c.declaration || '')}</textarea></label>
        <div class="inline" style="margin-top:12px">
          <button class="btn primary small" data-act="save-company" ${canEdit ? '' : 'disabled'}>Save bank &amp; terms</button>
          <span class="hint">A single document can override any of these lines without changing the standing ones.</span>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="lead"><span class="head-ico grey">${icon('send')}</span>
            <div><p class="h-eyebrow">Sending</p><h3>How customer mail appears</h3></div></div>
          <span class="hint">${mailsReady ? 'mail is configured' : 'no mail key on the server yet'}</span>
        </div>
        <div class="form-grid">
          ${field('Sender name', 'co_from_name', c.sendFromName, 'text', `placeholder="${esc(c.name || 'ARS Solartech')}" ${ro}`)}
          ${field('Sender address', 'co_from_email', c.sendFromEmail, 'email', `placeholder="accounts@yourdomain" ${ro}`)}
          ${field('Reply-to', 'co_reply_to', c.sendReplyTo, 'email', `placeholder="where a reply should land" ${ro}`)}
        </div>
        <div class="inline" style="margin-top:12px">
          <button class="btn primary small" data-act="save-company" ${canEdit ? '' : 'disabled'}>Save sending</button>
          <span class="hint">The sending address must be on a domain verified with the mail provider; until it is, mail is sent from the alerts address.</span>
        </div>
      </div>
    </div>
  </div>`;
}

/**
 * "Mon-Sat", "Every day", "Sunday only" - the days as a sentence.
 *
 * Seven pills say which days at a glance; the words are for the question people
 * actually ask out loud ("is that every day?"), and they cost one line.
 */
function noticeDaySummary(days) {
  const set = [...new Set((days || []).map(Number))].sort((a, b) => a - b);
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (!set.length) return 'no day picked yet';
  if (set.length === 7) return 'every day';
  if (set.join(',') === '1,2,3,4,5') return 'Mon-Fri';
  if (set.join(',') === '1,2,3,4,5,6') return 'Mon-Sat';
  return set.map((d) => names[d]).join(', ');
}

function viewSettings() {
  // The two-step card needs one read of its own; it is a fact about this
  // account, not part of the workspace snapshot.
  loadTwoStep();
  const s = S.d.settings;
  const canEdit = cap('settings');
  // Access control belongs to the Admin login, and to the one person or one
  // department an admin has ticked the Users power for. Not to Owners, and not
  // to a department name: the Worker applies the same rule (`canEditAccess`),
  // which is the only way the card can be trusted. Planning, calendar, teams and
  // alerts stay open to everyone with the Settings power.
  const canAccess = canEditAccess(S.d && S.d.me);
  const canPower = cap('users');
  // The access card reads the same lists through accessCatalogue().
  const roster = S.d.deptPeople || [];
  const nfy = s.notify || { email: false, whatsapp: false, webhook: '', escalate: 2 };
  const DIGEST_ROLES = ['owner', 'admin', 'manager'];
  const leadRoles = Array.isArray(nfy.leadership) && nfy.leadership.length ? nfy.leadership : DIGEST_ROLES;
  const tzList = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
  const tzNow = tzList.includes(nfy.tz) ? nfy.tz : 'Asia/Kolkata';
  const channels = (S.d.meta && S.d.meta.channels) || {};
  const outbox = S.d.notifications || [];

  // No workspace powers at all: there is nothing on the long page they could
  // change, so they get their own account and the SOP instead of a wall of
  // disabled inputs.
  if (!canEdit && !canAccess && !canPower) return mySettingsPage();

  // Three tabs, in the order a shop uses them: the plan it runs on, the people
  // it runs with, and the one mail it sends to all of them. Nothing else belongs
  // on a shopkeeper's screen - the mail server, the roster buttons and the
  // backup are the Admin login's, and they are not here to be looked at and not
  // touched.
  //
  // The letterhead (Documents) is the one exception: it prints on every invoice,
  // so the account that runs the documents keeps it - that is the Admin, or
  // whoever an admin has ticked Access control for.
  //
  // A workspace with no Admin yet has nobody else to finish the setup, so the
  // owner keeps Documents until one exists. The Worker applies the same rule to
  // the API, so a hidden tab is a closed door and not just a hidden tab.
  const hasAdmin = (S.d.users || []).some((x) => x.active && String(x.role || '') === 'admin');
  const backOffice = canAccess || !hasAdmin;
  const ALL_TABS = [
    { id: 'planning', label: 'Planning', icon: 'chart' },
    { id: 'team', label: 'Team', icon: 'users' },
    { id: 'mail', label: 'Mail', icon: 'send' },
    // The firm's own letterhead: what every invoice and challan prints at the
    // top. It lives in Settings because it changes once and then applies to
    // every document, not per order.
    { id: 'documents', label: 'Documents', icon: 'file' },
  ];
  const TABS = ALL_TABS.filter((t) => {
    if (t.id === 'documents') return backOffice;
    // Mail to the whole team is the Settings power, which is what sends it.
    if (t.id === 'mail') return canEdit;
    return true;
  });
  const tab = TABS.some((t) => t.id === S.settingsTab) ? S.settingsTab : 'planning';
  const panel = (id, html) => `<div class="set-panel" data-set-panel="${id}"${tab === id ? '' : ' hidden'}>${html}</div>`;

  const mailFull = `
  ${mailPrefCard()}
    ${mailDispatchCard(s, nfy, canEdit, tzNow, channels)}
  <div class="card" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('phone')}</span>
        <div><p class="h-eyebrow">Delivery</p><h3>WhatsApp, webhook &amp; escalation</h3></div>
      </div>
      <span class="badge ${channels.email || channels.whatsapp || channels.webhook ? 'green' : 'grey'}">${channels.email || channels.whatsapp || channels.webhook ? 'Channel ready' : 'In-app only'}</span>
    </div>
    <div class="del-grid">
      <label class="del-box">
        <span class="del-box-txt"><b>WhatsApp to account mobile</b><small>Send alerts to your phone</small></span>
        <span class="switch"><input type="checkbox" data-notify="whatsapp" ${nfy.whatsapp ? 'checked' : ''} ${canEdit ? '' : 'disabled'} /><span class="switch-track"><span class="switch-dot"></span></span></span>
      </label>
      <label class="field"><span>Automation webhook (optional)</span>
        <input type="url" data-notify="webhook" value="${esc(nfy.webhook || '')}" placeholder="https://api.yourdomain.com/webhook..." ${canEdit ? '' : 'disabled'} />
      </label>
      <label class="field"><span>Escalate after</span>
        <span class="set-unitbox"><input type="number" min="1" max="60" step="1" data-notify="escalate" value="${esc(nfy.escalate || 2)}" ${canEdit ? '' : 'disabled'} /><i>days late</i></span>
      </label>
    </div>
    <div class="del-foot">
      <p class="sub-line">Missing API keys are logged as failed sends. The bell in the app always works.</p>
      <div class="inline">
        ${canEdit ? '<button class="btn ghost small" data-act="test-alert">Send test alert</button>' : ''}
        ${canEdit ? '<button class="btn ghost small" data-act="run-sweep">Run daily sweep</button>' : ''}
        ${canEdit ? '<button class="btn ghost small" data-act="run-escalations">Run escalation</button>' : ''}
        ${canEdit ? '<button class="btn primary" data-act="save-alerts">Save delivery settings</button>' : ''}
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('clock')}</span>
        <div><p class="h-eyebrow">Logs</p><h3>Recent alert logs</h3></div>
      </div>
      <div class="inline">
        <span class="badge grey">All channels · ${outbox.length} sent</span>
        ${canEdit && (outbox || []).some((n) => n.status === 'failed') ? '<button class="btn ghost small" data-act="retry-alerts">Retry failed</button>' : ''}
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>When</th><th>Channel</th><th>To</th><th>Alert</th><th>Status</th></tr></thead>
        <tbody>
          ${outbox.length ? outbox.slice(0, 12).map((n) => `<tr>
            <td class="mono">${esc(String(n.at).slice(0, 16).replace('T', ' '))}</td>
            <td><span class="chan-tag">${esc(n.channel)}</span></td>
            <td>${esc(n.target || '-')}</td>
            <td>${esc(n.title || '')}<small class="sub-line">${esc(n.body || '')}</small></td>
            <td>
              <span class="badge ${n.status === 'sent' ? 'green' : n.status === 'failed' ? 'red' : 'grey'}" title="${esc(n.error || '')}">${esc(n.status)}</span>
              ${n.wa_status ? `<small class="sub-line" title="What WhatsApp reported afterwards">${esc(n.wa_status === 'read' ? 'read on the phone' : n.wa_status === 'delivered' ? 'delivered' : 'accepted')}</small>` : ''}
              ${n.status === 'failed' && n.channel === 'whatsapp'
                ? `<button class="btn ghost small" data-act="resend-email" data-id="${esc(n.id)}"
                     title="Send these words by email instead - WhatsApp is for messages, mail is for records">Send by email</button>` : ''}
            </td>
          </tr>`).join('') : '<tr><td colspan="5"><div class="empty">No alerts sent yet. Assign a stage or run an escalation.</div></td></tr>'}
        </tbody>
      </table>
    </div>
  </div>
`;

  const broadcastCard = `
      <div class="card">
        <div class="card-head">
          <div class="lead"><span class="head-ico grey">${icon('send')}</span>
            <div><p class="h-eyebrow">Mail</p><h3>Mail everyone</h3></div></div>
          <span class="badge grey">${(S.d.users || []).filter((u) => u.active && u.email).length} on the list</span>
        </div>
        <label class="field"><span>Subject</span>
          <input data-bc2-subject maxlength="110" placeholder="A message from the office" ${canEdit ? '' : 'disabled'} /></label>
        <label class="field" style="margin-top:10px"><span>Message</span>
          <textarea data-bc2-message rows="5" maxlength="1500" ${canEdit ? '' : 'disabled'}
            placeholder="What do you want the team to know? One or two sentences is usually enough."
            style="width:100%;resize:vertical"></textarea></label>
        <div class="inline" style="margin-top:12px">
          ${canEdit ? '<button type="button" class="btn primary" data-act="broadcast-all">Send to everyone</button>' : ''}
          <span class="hint">One mail, once, to every active account with an address. Somebody who switched mail off is skipped.</span>
        </div>
      </div>`;

  return `
  <div class="set-tabs" role="tablist" aria-label="Settings">
    ${TABS.map((t) => `<button type="button" role="tab" aria-selected="${tab === t.id}"
      class="set-tab${tab === t.id ? ' on' : ''}" data-act="set-tab" data-tab="${t.id}">
      ${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}
  </div>

  ${panel('planning', `
  <div class="split set-plan">
    <div class="set-col">
      <div class="card set-card">
        <p class="set-eyebrow">Stage rules</p>
        <h3 class="set-h">Lead Times &amp; Plant Capacity</h3>
        <div class="set-grid">
          ${unitField('Design &amp; BOM', 'dur_des', s.dur.des, 'days', canEdit)}
          ${unitField('Drawing approval', 'dur_apr', s.dur.apr, 'days', canEdit)}
          ${unitField('Material procurement', 'dur_pro', s.dur.pro, 'days', canEdit)}
          ${unitField('QC inspection', 'dur_qc', s.dur.qc, 'day', canEdit)}
          ${unitField('Packing &amp; dispatch', 'dur_dsp', s.dur.dsp, 'day', canEdit)}
          ${unitField('Plant capacity (MT / working day)', 'cap', s.cap, 'MT / day', canEdit, 0.1, true)}
          ${unitField('Tight buffer alert (days)', 'tight', s.tight, 'days', canEdit)}
          <p class="set-note">Production days are calculated as ROUNDUP(MT ÷ capacity) unless an order overrides them.</p>
        </div>
      </div>

      <div class="card set-card">
        <p class="set-eyebrow">Chase</p>
        <h3 class="set-h">How long a stage may sit</h3>
        <p class="set-sub">Days past its date before it counts as late, and how often the people on
          it are mailed while it sits. A drawing and a QC check are not the same wait.</p>
        <div class="sla-rows">
          ${(S.d.meta.stages || []).map((st) => {
            const row = (s.stageSla || {})[st.key] || { days: 1, mailEvery: 4 };
            return `<div class="sla-row">
              <span class="sla-name">${esc(st.label)}<small>${esc(st.dept)}</small></span>
              <label class="sla-field"><input type="number" min="0" max="60" step="1"
                data-sla="${esc(st.key)}:days" value="${esc(row.days)}" ${canEdit ? '' : 'disabled'} /><i>days late</i></label>
              <label class="sla-field"><input type="number" min="1" max="168" step="1"
                data-sla="${esc(st.key)}:hours" value="${esc(row.mailEvery)}" ${canEdit ? '' : 'disabled'} /><i>mail every h</i></label>
            </div>`;
          }).join('')}
        </div>
      </div>

      <div class="card set-card" data-assign-card>
        <p class="set-eyebrow">Assignment</p>
        <h3 class="set-h">Who gets the work</h3>
        <p class="set-sub">A step that is nobody's sits until somebody takes it. Say who should get
          it the moment it becomes live: the least busy person on that floor, one named person, or
          leave it in the pool for whoever accepts. Approval and QC are always a pool - they are a
          signature, not a queue of one.</p>
        <div class="asg-rows">
          ${ASSIGN_STAGE_ROWS.map((row) => {
            const st = (S.d.meta.stages || []).find((m) => m.key === row.key) || { label: row.key, dept: '' };
            const rule = (s.assign || {})[row.key] || { mode: 'off' };
            const mode = ASSIGN_MODES.some((m) => m.id === rule.mode) ? rule.mode : 'off';
            const team = (S.d.deptPeople || []).filter((p) => p.sub && p.dept === st.dept);
            const who = team.find((p) => p.sub === rule.sub);
            return `<div class="asg-row">
              <span class="asg-name">${esc(st.label)}<small>${esc(st.dept)}</small></span>
              <label class="asg-field">
                <select data-assign="${esc(row.key)}" ${canEdit ? '' : 'disabled'}>
                  ${ASSIGN_MODES.map((m) => `<option value="${m.id}"${m.id === mode ? ' selected' : ''}>${m.label}</option>`).join('')}
                </select>
              </label>
              <label class="asg-field asg-who"${mode === 'named' ? '' : ' hidden'}>
                <select data-assign-sub="${esc(row.key)}" ${canEdit ? '' : 'disabled'}>
                  <option value="">Pick a person</option>
                  ${team.map((p) => `<option value="${esc(p.sub)}"${who && who.sub === p.sub ? ' selected' : ''}>${esc(p.name || p.email)}</option>`).join('')}
                </select>
              </label>
            </div>`;
          }).join('')}
        </div>
        <p class="set-note">A step somebody has already accepted is never reassigned. A named person
          who is switched off falls back to the least busy on that floor.</p>
      </div>

      <div class="card set-card">
        <div class="set-card-top">
          <div>
            <p class="set-eyebrow">Calendar / Working days</p>
            <h3 class="set-h">Working Days</h3>
          </div>
          <div class="set-card-tags">
            <span class="set-pill" data-workweek>${DAYS.length - s.off.length} working days / week</span>
            <span class="set-hint">Unchecked days are treated as weekly off</span>
          </div>
        </div>
        <div class="set-days">
          ${DAYS.map((d, i) => `<label class="set-day${s.off.includes(i) ? '' : ' on'}">
            <input type="checkbox" data-off="${i}" ${s.off.includes(i) ? 'checked' : ''} ${canEdit ? '' : 'disabled'} />
            <i aria-hidden="true">&#10003;</i><span>${d}</span></label>`).join('')}
        </div>
        <p class="set-eyebrow set-eyebrow-gap">Holidays</p>
        <div class="inline">
          <input type="date" id="holidayDate" ${canEdit ? '' : 'disabled'} />
          <button class="btn small ghost" data-act="add-holiday" ${canEdit ? '' : 'disabled'}>+ Add holiday</button>
        </div>
        <div class="holiday-tags" id="holidayTags" style="margin-top:10px">
          ${s.holidays.length ? s.holidays.map((h) => `<span class="tag">${fmt(h)}<button data-act="del-holiday" data-date="${esc(h)}">×</button></span>`).join('') : '<span class="sub-line">No holidays added.</span>'}
        </div>
      </div>
    </div>

    <div data-sop-ref>${sopCard()}</div>
  </div>

  <div class="set-savebar">
    <button class="btn ghost" data-act="reset-planning" ${canEdit ? '' : 'disabled'}>Reset defaults</button>
    ${canEdit ? '<button class="btn primary" data-act="save-settings">Save planning settings</button>'
      : '<span class="sub-line">Read-only: an admin holds this form.</span>'}
  </div>
  `)}

  ${panel('team', `
  <div style="display:grid;gap:14px">
      ${accountCard()}
      ${twoStepCard()}
      ${teamSummaryCard(roster)}
      ${canAccess ? `<div class="card">
        <div class="card-head"><div class="lead"><span class="head-ico grey">${icon('box')}</span><div><p class="h-eyebrow">Data</p><h3>Backup &amp; import</h3></div></div></div>
        <div class="inline">
          <a class="btn small" href="/api/backup" download>Download full backup</a>
          <button class="btn ghost small" data-act="backup-verify"
            title="Compare a backup's manifest with this workspace">Check a backup</button>
          <input type="file" data-backup-manifest accept=".json,application/json" hidden />
          <button class="btn ghost small" data-act="export">Export orders CSV</button>
          <button class="btn ghost small" data-act="import" ${cap('order') ? '' : 'disabled'}>Import orders</button>
        </div>
        <p class="sub-line" style="margin-top:10px">The backup is every table in the workspace as a zip - the order book, the notes, the invoices and who did what - with an Excel copy of each list. Passwords and photographs stay on the server. Export before a bulk import: imports always create new orders.</p>
      </div>` : ''}
      ${myAccessCard()}
  </div>
  ${canAccess ? `<div class="card flush access-card" style="margin-top:14px" data-access-card>
    ${accessCardHtml(canEdit, canPower)}
  </div>` : `<p class="sub-line access-note" style="margin-top:14px">
    <b>Access control</b> - who may do what, department by department - is edited by the Admin login.
    An owner can be given it from there, one person at a time, by ticking <b>Users</b> for them.
    ${hasAdmin ? '' : 'This workspace has no Admin account yet: add one from Users (Add user, role Admin), and that login holds Access control.'}
  </p>`}
  `)}

  ${panel('documents', documentsPanel(canEdit))}

  ${panel('mail', `${broadcastCard}${canAccess ? mailFull : ''}`)}

  `;
}

/* A number and its unit in one box: the unit is part of the question ("days",
 * "MT / day"), and reading it inside the field is faster than a column header. */
function unitField(label, name, value, unit, enabled, step, highlight) {
  return `<label class="set-field${highlight ? ' focus' : ''}">
    <span>${label}</span>
    <span class="set-unitbox">
      <input type="number" step="${step || 1}" min="0" data-set="${name}" value="${esc(value)}" ${enabled ? '' : 'disabled'} />
      <i>${esc(unit)}</i>
    </span>
  </label>`;
}

function numField(label, name, value, enabled, step) {
  return `<label class="field"><span>${esc(label)}</span>
    <input type="number" step="${step || 1}" min="0" data-set="${name}" value="${esc(value)}" ${enabled ? '' : 'disabled'} /></label>`;
}

/* ── activity ──────────────────────────────────────────────── */
async function loadActivity(append = false) {
  const A = S.activity;
  if (!canSeeActivity()) { A.rows = []; return; }
  if (A.loading) return;
  A.loading = true;
  try {
    const before = append && A.rows && A.rows.length ? A.rows[A.rows.length - 1].id : '';
    const qs = new URLSearchParams({ limit: '150', entity: A.entity === 'all' ? '' : A.entity, q: A.q });
    if (A.actor) qs.set('actor', A.actor);
    if (A.from) qs.set('from', A.from);
    if (A.to) qs.set('to', A.to);
    if (before) qs.set('before', String(before));
    const res = await api('/api/activity?' + qs.toString());
    A.rows = append ? [...(A.rows || []), ...(res.activity || [])] : res.activity || [];
    A.entities = res.entities || A.entities;
    A.actors = res.actors || A.actors;
    A.at = Date.now();
    A.dirty = false;
  } catch (e) {
    toast(e.message || 'Could not load activity', 'err');
    if (!append) A.rows = [];
  } finally {
    A.loading = false;
  }
  if (S.view === 'activity') render();
}

const ENTITY_LABEL = {
  order: 'Orders', dispatch: 'Dispatches', user: 'Users', settings: 'Settings',
  session: 'Sessions', stakeholder: 'Teams', person: 'People', access: 'Access requests',
  notify: 'Alerts', import: 'Imports', replan: 'Planning', workspace: 'Workspace', dept: 'Departments',
};

/**
 * The action in words, for the rows whose detail the server did not write.
 *
 * A log is read by a person, and `stage_done` is not a sentence. Most events
 * already carry their own line; this is the floor, so no row can ever read as a
 * code somebody has to decode.
 */
const ACTION_WORD = {
  create: 'created it',
  update: 'changed it',
  delete: 'deleted it',
  stage_done: 'ticked a stage',
  stage_reopen: 'reopened a stage',
  assign: 'changed who holds a stage',
  approved: 'gave final approval',
  approval_reset: 'reopened the approval',
  note: 'added a note',
  note_delete: 'deleted a note',
  tags: 'changed the tags',
  person_add: 'added a department contact',
  person_remove: 'removed a department contact',
  import: 'imported rows',
  import_check: 'checked an import',
  backup: 'downloaded a backup',
  broadcast: 'sent a message to the team',
  sweep: 'ran the alert sweep',
  event_sweep: 'ran the event-mail sweep',
  digest: 'sent the briefing',
  retry: 're-sent messages that had failed',
  escalation: 'ran the escalation sweep',
  request: 'asked for access',
  signin: 'signed in',
  signin_fail: 'failed a sign-in',
  signout: 'signed out',
  password: 'changed a password',
  role: 'changed a role',
  profile: 'changed a profile',
  photo: 'changed a profile photo',
  'access-changed': 'changed the permission matrix',
  settings: 'changed the settings',
};

function eventText(e, fallback) {
  if (e.detail) return e.detail;
  const verb = ACTION_WORD[e.action];
  if (!verb) return String(e.action || '').replace(/_/g, ' ') || fallback || 'changed something';
  const what = ENTITY_LABEL[e.entity] ? ` - ${ENTITY_LABEL[e.entity].toLowerCase()}` : '';
  return `${verb}${what}`;
}

function viewActivity() {
  const A = S.activity;
  // Opened, or something moved while it was open: read it again. The list is
  // kept on screen while that happens, so the page never blanks between reads.
  if ((A.dirty || A.rows === null) && !A.loading) {
    A.dirty = false;
    loadActivity();
    if (A.rows === null) return `<div class="empty">Loading activity…</div>`;
  }
  const rows = A.rows || [];
  const today = new Date().toISOString().slice(0, 10);
  return `<div class="card flush">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('clock')}</span>
        <div>
          <p class="h-eyebrow">Audit trail</p><h3>Who changed what</h3>
          <p class="sub-line" style="margin:2px 0 0">${
  A.at ? `Read again ${relTime(new Date(A.at).toISOString())} - it re-reads itself whenever anything changes` : 'Reading…'}</p>
        </div>
      </div>
      <div class="inline">
        <button type="button" class="btn ghost small" data-act="audit-refresh"
          title="Read the trail again">${icon('clock')}<span>Read again</span></button>
        <label class="search-wrap">
          ${icon('search')}
          <input class="search" id="auditQ" placeholder="Search activity…" value="${esc(A.q)}" />
        </label>
        <select id="auditEntity">
          <option value="all">Everything</option>
          ${A.entities.map((e) => `<option value="${esc(e)}" ${A.entity === e ? 'selected' : ''}>${esc(ENTITY_LABEL[e] || e)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="audit-filters">
      <label class="field compact"><span>Whose change</span>
        <select id="auditActor">
          <option value="">Anyone</option>
          ${(A.actors || []).map((a) => `<option value="${esc(a.sub)}" ${A.actor === a.sub ? 'selected' : ''}>${esc(a.name || a.sub)}</option>`).join('')}
        </select>
      </label>
      <label class="field compact"><span>From</span>
        <input type="date" id="auditFrom" value="${esc(A.from)}" max="${esc(today)}" />
      </label>
      <label class="field compact"><span>To</span>
        <input type="date" id="auditTo" value="${esc(A.to)}" max="${esc(today)}" />
      </label>
      ${A.actor || A.from || A.to || A.q || A.entity !== 'all'
        ? '<button class="btn ghost small" data-act="audit-clear">Clear filters</button>'
        : ''}
    </div>
    <div style="padding:6px 18px 16px">
    ${rows.length ? `<div class="timeline">${rows.map((e) => `
      <div class="tl-row">
        <div class="tl-time" title="${esc(stampLong(e.at))}">
          <span data-rel="${esc(e.at)}">${esc(relTime(e.at))}</span>
          <b class="tl-clock">${esc(clockOf(e.at))}</b>
        </div>
        <div class="tl-body">
          <span class="tl-badge">${esc(ENTITY_LABEL[e.entity] || e.entity)}</span>
          <strong>${esc(e.actor_name || 'System')}</strong> ${esc(eventText(e, 'changed something'))}
          ${e.entity_id ? `<span class="mono" style="color:var(--text-3)"> · ${esc(e.entity_id)}</span>` : ''}
        </div>
      </div>`).join('')}</div>
      <div class="inline" style="justify-content:center;margin-top:16px">
        <button class="btn ghost small" data-act="audit-more">Load older</button>
      </div>`
      : `<div class="empty">${A.q || A.entity !== 'all' || A.actor || A.from || A.to ? 'Nothing matches that filter.' : 'No activity yet.'}</div>`}
    </div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════
   modals
   ══════════════════════════════════════════════════════════════ */
/**
 * Remember a drawer's open state as it is used.
 *
 * `toggle` does not bubble, so it is caught on the way down. Nothing is saved to
 * the server: this is the shape of the page, not a setting - the next person who
 * signs in on this browser starts with the drawers as the page defines them.
 */
/** A "typing" hint goes out at most once every two seconds, and never waits. */
const TYPING = { at: 0, doc: '' };
function sayTyping() {
  const doc = S.docEdit;
  if (!doc || !doc.kind || !doc.id) return;
  const key = `${doc.kind}:${doc.id}`;
  const now = Date.now();
  if (TYPING.doc === key && now - TYPING.at < 2000) return;
  if (!LIVE.ws || LIVE.ws.readyState !== 1) return;
  TYPING.doc = key;
  TYPING.at = now;
  try { LIVE.ws.send(JSON.stringify({ t: 'typing', doc: key })); } catch { /* socket closing */ }
}

document.addEventListener('input', (ev) => {
  // Writing on a sheet somebody else may also have open: the hint is a courtesy,
  // the 409 on save is the guard.
  if (S.docEdit && ev.target && ev.target.closest && ev.target.closest('#view [contenteditable]')) sayTyping();
  const box = ev.target && ev.target.closest ? ev.target.closest('[data-notice-new]') : null;
  if (box) S.noticeDraft = String(box.value || '');
  // The project list filters under the cursor: only the list is rewritten, so
  // the box keeps focus and the page does not move while somebody types.
  const search = ev.target && ev.target.closest ? ev.target.closest('[data-rep-search]') : null;
  if (search) {
    S.repPick = String(search.value || '');
    const host = $('#repPickList');
    if (host) host.innerHTML = repPickRows();
  }
});

document.addEventListener('change', (ev) => {
  const status = ev.target && ev.target.closest ? ev.target.closest('[data-rep-status]') : null;
  if (status) {
    S.repStatus = status.value || '';
    render();
    return;
  }
  const pick = ev.target && ev.target.closest ? ev.target.closest('[data-report-order]') : null;
  if (!pick) return;
  location.hash = '#/report/order/' + encodeURIComponent(pick.value) + '/sheet';
});

document.addEventListener('change', (ev) => {
  const pick = ev.target && ev.target.closest ? ev.target.closest('[data-statement-customer]') : null;
  if (!pick) return;
  location.hash = '#/statement/' + encodeURIComponent(pick.value);
});

document.addEventListener('toggle', (ev) => {
  const el = ev.target;
  if (!el || el.tagName !== 'DETAILS' || !el.dataset || !el.dataset.drawer) return;
  S.doors[el.dataset.drawer] = !!el.open;
}, true);

function closeModal() {
  // The viewer forgets its order with the panel: a stale id would let an arrow
  // key step through files on a screen that is no longer there.
  if (S.look) S.look.orderId = null;
  const host = $('#modal');
  if (pendingPasswordResolve) { const r = pendingPasswordResolve; pendingPasswordResolve = null; r(null); }
  host.classList.remove('open');
  host.innerHTML = '';
}


/* ── command palette (Ctrl/⌘ K) ────────────────────────────────
   The fastest way through the app: jump to a screen, find an order or a
   customer, or run an action you already know you want. Same idea as Linear,
   Notion and GitHub. */
const PALETTE = { open: false, q: '', index: 0, items: [] };

function paletteItems(query) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  const screens = Object.entries(VIEWS).filter(([id]) => {
    if (id === 'users' || id === 'settings') return !!(cap('users') || cap('settings'));
    return true;
  });
  for (const [id, v] of screens) {
    out.push({ kind: 'Go to', label: v.title, hint: v.sub, run: () => { location.hash = '#/' + id; } });
  }
  if (cap('order')) out.push({ kind: 'Action', label: 'New order', hint: 'Create an order from a customer PO', run: () => orderModal(null) });
  if (cap('order')) out.push({ kind: 'Action', label: 'New customer', hint: 'Add to the customer master', run: () => customerModal(null) });
  if (cap('disp')) out.push({ kind: 'Action', label: 'Dispatch entry', hint: 'Record a batch, vehicle and invoice', run: () => dispatchModal(null) });
  out.push({ kind: 'Action', label: 'Export orders', hint: 'Download the order book as CSV', run: () => exportOrders() });
  // The order book's toolbar is two buttons now, so the third tool it used to
  // carry - save the current filters under a name - lives here instead.
  out.push({ kind: 'Action', label: 'Save this view', hint: 'Keep the order book filters as a named view', run: () => saveViewModal() });
  // The paper is a command too: Cmd-K then "report" is how the office will use it.
  out.push({ kind: 'Action', label: 'The Whole Book', hint: 'Every register on A4, ready to print or save as PDF', run: () => { location.hash = '#/report/full'; } });
  out.push({ kind: 'Action', label: 'Order register', hint: 'A4 register of the order book', run: () => { location.hash = '#/report/orders'; } });
  out.push({ kind: 'Action', label: 'Dispatch register', hint: 'A4 register of every lorry load', run: () => { location.hash = '#/report/dispatch'; } });
  out.push({ kind: 'Action', label: 'Toggle theme', hint: 'Light / dark', run: () => toggleTheme() });

  const orders = (S.d && S.d.orders) || [];
  const customers = S.customers.rows || [];
  const orderItem = (o) => ({
    kind: 'Order',
    label: `${o.id} · ${o.customer || 'No customer'}`,
    hint: `${o.live.stage} · ${n1(o.mt)} MT · ${o.live.rag}`,
    run: () => { location.hash = '#/orders'; openDrawer(o.id); },
  });
  const custItem = (c) => ({
    kind: 'Customer',
    label: c.name,
    hint: [c.city, c.contact, c.orders ? `${c.orders} orders` : ''].filter(Boolean).join(' · '),
    run: () => { S.customers.q = c.name; location.hash = '#/customers'; },
  });

  // People are searchable from here too. "rushikesh" used to find nothing in the
  // one search box the app calls "search everything", which is the whole reason
  // it felt broken.
  const people = (S.d.users || []).filter((u) => u.active !== 0);
  const personItem = (u) => ({
    kind: 'Person',
    label: `${u.name || u.email || 'Unnamed'}${u.dept ? ' · ' + u.dept : ''}`,
    hint: `${roleLabel(u.role)}${u.email ? ' · ' + u.email : ''}`,
    run: () => { location.hash = '#/users'; setTimeout(() => personCardModal(u), 160); },
  });

  if (!q) return out.slice(0, 9).concat(orders.slice(0, 3).map(orderItem));
  // Closest match first, so the first letter already lifts the right row.
  const rank = (items, textOf) => items
    .map((it) => ({ it, s: Math.max(0, ...textOf(it).map((t) => matchScore(t, q))) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.it);
  return [
    ...rank(out, (i) => [i.label, i.hint]),
    ...rank(orders, (o) => [o.id, o.customer, o.project, o.ref]).slice(0, 6).map(orderItem),
    ...rank(customers, (c) => [c.name, c.city, c.contact, c.email, c.gstin]).slice(0, 4).map(custItem),
    ...rank(people, (u) => [u.name, u.email, u.dept, roleLabel(u.role)]).slice(0, 5).map(personItem),
  ].slice(0, 24);
}

function paletteRender() {
  const host = $('#palette');
  if (!host) return;
  const items = PALETTE.items;
  if (PALETTE.index >= items.length) PALETTE.index = Math.max(0, items.length - 1);
  host.innerHTML = `
    <div class="palette-backdrop" data-act="palette-close"></div>
    <div class="palette" role="dialog" aria-label="Command palette">
      <div class="palette-input">
        ${icon('search')}
        <input id="paletteQ" value="${esc(PALETTE.q)}" placeholder="Search orders, customers, screens, actions…" autocomplete="off" spellcheck="false" />
        <kbd class="palette-esc">esc</kbd>
        <!-- A pointer user had no way out of this dialog. Esc, the backdrop and
             ⌘K were all available and all invisible, so the only exit anyone
             found was pressing Esc on a keyboard they were not using. -->
        <button class="palette-x" type="button" data-act="palette-close"
                aria-label="Close search" title="Close - Esc">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18"/>
          </svg>
        </button>
      </div>
      <div class="palette-list">
        ${items.length ? items.map((it, i) => `
          <button class="palette-item ${i === PALETTE.index ? 'sel' : ''}" data-palette-i="${i}">
            <span class="pi-kind">${esc(it.kind)}</span>
            <span class="pi-main"><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</span>
            ${i === PALETTE.index ? '<span class="pi-enter">↵</span>' : ''}
          </button>`).join('') : '<div class="empty" style="padding:22px">Nothing matches that.</div>'}
      </div>
      <div class="palette-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span>
      </div>
    </div>`;
  host.hidden = false;
  const input = $('#paletteQ');
  if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

function paletteOpen() {
  if (!S.d) return;
  PALETTE.open = true;
  PALETTE.q = '';
  PALETTE.index = 0;
  PALETTE.items = paletteItems('');
  paletteRender();
  if (!S.customers.rows) api('/api/customers').then((r) => { S.customers.rows = r.customers || []; }).catch(() => {});
}

function paletteClose() {
  PALETTE.open = false;
  const host = $('#palette');
  if (host) { host.hidden = true; host.innerHTML = ''; }
}

function paletteMove(delta) {
  if (!PALETTE.items.length) return;
  PALETTE.index = (PALETTE.index + delta + PALETTE.items.length) % PALETTE.items.length;
  paletteRender();
}

function paletteRun(i) {
  const item = PALETTE.items[i];
  if (!item) return;
  paletteClose();
  try { item.run(); } catch (e) { toast(e.message || 'Could not run that', 'err'); }
}

let pendingPasswordResolve = null;

/**
 * The password that is checked before a key changes hands.
 *
 * Granting Owner or Admin asks the person doing it for **their own** password. It is sent as `confirm` and
 * verified on the server (see `confirmPromotion` in the Worker) - the check
 * cannot live in this file, because this file is served to every browser. The
 * old gate was exactly that: a constant inside the app, compared in the page,
 * with its default password written in the source.
 *
 * Cancel resolves to null, so the caller can put the control back where it was.
 */
async function askPromotionPassword(what) {
  const pw = await askPassword(
    'Confirm with password',
    `Making somebody ${what} needs your own password. It is checked on the server, not in this page.`,
  );
  if (pw === null || pw === '') return { cancelled: true };
  return { confirm: pw };
}
function askPassword(title, sub) {
  return new Promise((resolve) => {
    pendingPasswordResolve = resolve;
    modal({ title, sub, body: field('Your password', 'pw', '', 'password', 'required autofocus'), submit: 'Confirm',
      async onSubmit(data) { pendingPasswordResolve = null; resolve(String(data.pw || '')); closeModal(); }
    });
  });
}
function modal(opts) {
  const host = $('#modal');
  host.classList.add('open');
  // data-modal-close on the backdrop: clicking outside a dialog is the first
  // thing a pointer user tries, and it did nothing here - leaving Cancel as the
  // only exit on a form that may be several fields long.
  host.innerHTML = `<div class="modal-backdrop" ${opts.backdropClose === false ? '' : 'data-modal-close'}>
    <form class="${['modal', opts.wide ? 'wide' : '', opts.centerTitle ? 'center-title' : '', opts.profile ? 'profile' : '', opts.className || ''].filter(Boolean).join(' ')}" id="modalForm" autocomplete="off">
      ${opts.closeX ? '<button type="button" class="modal-x" data-modal-close aria-label="Close">✕</button>' : ''}
      ${opts.headHtml || `<h3>${esc(opts.title)}</h3>
      ${opts.sub ? `<p class="modal-sub">${esc(opts.sub)}</p>` : ''}`}
      ${opts.body}
      ${opts.plain ? '' : `<div class="form-actions">
        ${opts.footNote ? `<p class="form-foot-note">${opts.footNote}</p>` : ''}
        <button type="button" class="btn ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn ${opts.submitClass || 'primary'}">${opts.submitHtml || esc(opts.submit || 'Save')}</button>
      </div>`}
    </form>
  </div>`;
  const form = $('#modalForm');
  wirePwMeters(host);
  wireDeptPickers(host);
  syncDesignersField(form);
  // The Add-user card carries the password it will set, in a field, following the
  // name as it is typed. The field is there to be read and copied before the mail
  // goes - and to be typed over, which is what "password dalne ka option hi nahi
  // hai" was asking for. Once somebody touches it, it stops following: a typed
  // password is theirs, not the office rule's.
  const autoPwField = form.querySelector('[data-auto-pw-input]');
  if (autoPwField) {
    const nameField = form.querySelector('[name="name"]');
    const emailField = form.querySelector('[name="email"]');
    const follow = () => {
      if (autoPwField.dataset.touched === '1') return;
      autoPwField.value = standardPassword(
        nameField ? nameField.value : '',
        emailField ? emailField.value : '',
      );
    };
    autoPwField.addEventListener('input', () => { autoPwField.dataset.touched = '1'; });
    if (nameField) nameField.addEventListener('input', follow);
    if (emailField) emailField.addEventListener('input', follow);
    follow();
  }
  // Only a click on the backdrop itself closes. `$$('[data-modal-close]')` would
  // also bind the form's children, because a click inside the form bubbles to
  // the backdrop - so Save, Cancel and every input would dismiss the dialog.
  $$('[data-modal-close]', host).forEach((b) => {
    b.addEventListener('click', (ev) => {
      if (ev.target !== b) return;      // a click that landed inside the panel
      closeModal();
    });
  });
  // Keyboard: a dialog that opens with focus still on the page behind it is a
  // dialog a keyboard user has to Tab *into* - and one that lets Tab walk back
  // out into the page behind it is a trap in the other direction. So the first
  // real control takes focus, and Tab cycles inside the panel: the close button,
  // the fields, Cancel and Save, and back to the start.
  // Everything focusable, preferring what is actually painted: a control behind
  // a hidden row is not a Tab stop. When nothing reports a layout (an engine or
  // a test DOM that does not paint), every control counts rather than none.
  const focusables = () => {
    const all = $$(
      'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      form,
    );
    const shown = all.filter((el) => el.offsetParent !== null || typeof el.offsetParent === 'undefined');
    return shown.length ? shown : all;
  };
  const first = focusables()[0];
  if (first) {
    try { first.focus({ preventScroll: true }); } catch { /* older engines */ }
  }
  form.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const head = list[0];
    const tail = list[list.length - 1];
    // Shift-Tab on the first control wraps to the last, Tab on the last wraps to
    // the first - the two ends where a browser would otherwise leave the panel.
    if (ev.shiftKey && (document.activeElement === head || !form.contains(document.activeElement))) {
      ev.preventDefault();
      tail.focus();
    } else if (!ev.shiftKey && document.activeElement === tail) {
      ev.preventDefault();
      head.focus();
    }
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    // A second click while the first is still in flight used to post twice.
    // The server owns the order id, so "Create order" pressed twice really did
    // make two orders. One submit at a time, and the button says so.
    if (form.dataset.busy === '1') return;
    const data = Object.fromEntries(new FormData(form).entries());
    const btn = form.querySelector('button[type="submit"]');
    const label = btn ? btn.innerHTML : '';
    form.dataset.busy = '1';
    if (btn) { btn.disabled = true; btn.innerHTML = esc(opts.busyLabel || 'Saving…'); }
    try {
      await opts.onSubmit(data, form);
    } catch (err) {
      toast(err.message || 'Something went wrong', 'err');
    } finally {
      // The dialog may already be gone on success, so guard the button too.
      form.dataset.busy = '';
      if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; }
    }
  });
}

function field(label, name, value, type = 'text', extra = '') {
  return `<label class="field"><span>${esc(label)}</span>
    <input name="${name}" type="${type}" value="${esc(value)}" ${extra} /></label>`;
}

/**
 * Same rules as the server (auth.ts passwordScore), so the meter never says
 * "strong" about something the API will reject.
 */
function pwScore(pw) {
  const s = String(pw || '');
  if (!s) return 0;
  const WEAK = new Set(['password', 'password1', 'password123', 'passw0rd', '12345678', '1234567890',
    'qwerty123', 'admin123', 'welcome1', 'letmein1', 'changeme', 'solar1234']);
  if (WEAK.has(s.toLowerCase().trim())) return 1;
  let score = 0;
  if (s.length >= 8) score += 1;
  if (s.length >= 12) score += 1;
  if (s.length >= 16) score += 1;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  if (classes >= 2) score += 1;
  return Math.min(4, score);
}

/** A password input with a live strength bar underneath. */
function pwField(label, name, extra = '', opts = {}) {
  // The bar count is part of the design, not an accident: the change-password
  // card shows four segments, the sign-up cards five. `tone` marks the meter
  // that paints its first segment red and the rest green, as the sketch does.
  const segs = Math.max(1, Math.min(6, Number(opts.segs) || 5));
  const tone = opts.segs ? ' data-tone-mode="1"' : '';
  const bars = Array.from({ length: segs }, () => '<i></i>').join('');
  return `<label class="field"><span>${esc(label)}</span>
    <span class="pw-wrap">
      <input name="${name}" type="password" autocomplete="new-password" data-pw-meter="${name}" ${extra} />
      <button type="button" class="pw-eye" data-act="pw-eye" title="View password" aria-label="View password">${icon('eye')}</button>
    </span>
    <div class="pw-meter" data-pw-bar="${name}" style="--pw-segs:${segs}"${tone} aria-hidden="true">${bars}</div>
    <small class="pw-hint" data-pw-hint="${name}"${tone}><span>At least 8 characters</span><em data-pw-word="${name}"></em></small>
  </label>`;
}

function wirePwMeters(root = document) {
  const WORDS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];
  $$('[data-pw-meter]', root).forEach((input) => {
    const name = input.dataset.pwMeter;
    const bar = root.querySelector(`[data-pw-bar="${name}"]`);
    const hint = root.querySelector(`[data-pw-hint="${name}"]`);
    const paint = () => {
      const score = pwScore(input.value);
      if (bar) {
        bar.dataset.score = String(score);
        const segs = $$('i', bar);
        // Two readings, both of them the shop's: the older meters fill one step
        // ahead so a merely long enough password still shows something, and the
        // change-password meter fills exactly one segment per point - red first,
        // green after, grey for what is still missing.
        const filled = !input.value ? 0
          : (bar.dataset.toneMode === '1' ? Math.min(segs.length, score) : Math.min(5, score + 1));
        segs.forEach((seg, i) => {
          seg.classList.toggle('on', i < filled);
          if (!seg.dataset.tone) seg.dataset.tone = i === 0 ? 'w' : 'g';
        });
      }
      if (hint) {
        // The rule stays on the left and the verdict appears beside it:
        // "At least 8 characters · Strong", the way the card reads.
        const own = hint.querySelector('[data-pw-word]');
        if (own) {
          own.textContent = input.value ? (WORDS[score] || '') : '';
          own.dataset.score = String(score);
        } else {
          hint.textContent = input.value ? WORDS[score] || '' : 'At least 8 characters';
        }
        hint.dataset.score = String(score);
      }
      // The same reading, placed on the other side of the bar: the reset dialog
      // keeps "At least 8 characters" on the left as the rule and the word on
      // the right as the verdict.
      const word = root.querySelector(`[data-pw-word="${name}"]`);
      if (word) {
        word.textContent = input.value ? (WORDS[score] || '') : '';
        word.dataset.score = String(score);
      }
    };
    input.addEventListener('input', paint);
    paint();
  });
}

/* Who can own an order, as a suggestion list.
 *
 * Sales people first, because that is who normally owns an order - and the
 * management people after them, because management carries every department's
 * roles and often takes the order itself. A name is only a suggestion: the box
 * still takes a name that is not on the list, since a new joiner has to be able
 * to own an order before their account has caught up.
 */
function orderOwnerNames() {
  // The review card is also built before a snapshot has arrived (a file dropped
  // on a fresh tab), so a missing state is an empty list, not a crash.
  const state = S.d || {};
  const people = [...(state.users || []), ...(state.deptPeople || [])];
  const seen = new Set();
  const sales = [];
  const rest = [];
  for (const p of people) {
    const name = String((p && p.name) || '').trim();
    if (!name) continue;
    if (p.active === 0) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const dept = foldDeptUi(p.dept);
    if (dept === 'Sales') sales.push(name);
    else if (dept === 'Management') rest.push(name);
  }
  return [...sales.sort((a, b) => a.localeCompare(b)), ...rest.sort((a, b) => a.localeCompare(b))];
}

/* The input plus its datalist. Both live in the same markup, so the browser
 * offers names the moment the field is touched - no second request. */
function salesOwnerField(id, value) {
  const names = orderOwnerNames();
  return `<label class="field"><span>Sales owner</span>
    <input name="sales_owner" type="text" list="${id}" autocomplete="off"
      value="${esc(value || '')}" placeholder="Start typing a name" />
    <datalist id="${id}">${names.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
  </label>`;
}

function selectField(label, name, value, options) {
  return `<label class="field"><span>${esc(label)}</span>
    <select name="${name}">${options.map(([v, l]) => opt(v, l, value)).join('')}</select></label>`;
}

function orderModal(existing) {
  const o = existing || {};
  const s = S.d.settings;
  const body = `<div class="form-grid">
    ${field('Customer *', 'customer', o.customer)}
    ${field('Project / site', 'project', o.project)}
    ${field('OC / PO number', 'ref', o.ref, 'text', 'placeholder="OC/26-27/231"')}
    ${field('Structure type', 'structure_type', o.structure_type)}
    ${field('kWp', 'kwp', o.kwp, 'number', 'step="0.01" min="0"')}
    ${field('Quantity (MT) *', 'mt', o.mt, 'number', 'step="0.001" min="0"')}
    ${field('How many tables', 'tables', o.tables || 1, 'number', 'step="1" min="1" placeholder="1"')}
    ${designReadyField(o.design_ready)}
    ${designersField(o)}
    ${field('Rate ₹ per MT', 'rate', o.rate, 'number', 'step="0.01" min="0" placeholder="ex-works"')}
    ${field('GST %', 'gst', o.gst, 'number', 'step="0.01" min="0" max="50" placeholder="0 - 50"')}
    ${selectField('Priority', 'priority', o.priority || 'Medium', [['High', 'High'], ['Medium', 'Medium'], ['Low', 'Low']])}
    ${field('PO date', 'po_date', o.po_date, 'date')}
    ${field('ERP confirmation date', 'conf_date', o.conf_date, 'date')}
    ${field('Customer due date', 'due_date', o.due_date, 'date')}
    ${salesOwnerField('pushOwnerList', o.sales_owner)}
    ${field('Design days override', 'o_des', o.o_des, 'number', `step="1" min="0" placeholder="${s.dur.des}"`)}
    ${field('Procurement days override', 'o_pro', o.o_pro, 'number', `step="1" min="0" placeholder="${s.dur.pro}"`)}
    ${field('Production days override', 'o_prd', o.o_prd, 'number', 'step="1" min="0" placeholder="auto"')}
    <label class="field wide"><span>Remarks</span><textarea name="remarks">${esc(o.remarks)}</textarea></label>
  </div>`;

  modal({
    title: existing ? `Edit ${o.id}` : 'New order',
    sub: existing ? 'Changing any field re-plans every downstream date.' : 'The schedule is built from the confirmation date and the MT quantity.',
    body,
    submit: existing ? 'Save changes' : 'Create order',
    wide: true,
    async onSubmit(data, form) {
      if (!data.customer || !data.customer.trim()) throw new Error('Customer is required');
      if (!data.mt || Number(data.mt) <= 0) throw new Error('Quantity (MT) must be greater than zero');
      // Blank is "not priced yet" and is allowed. A number that is not a price
      // is refused here rather than stored and printed on an invoice later.
      if (data.rate !== '' && data.rate !== undefined && !(Number(data.rate) >= 0)) {
        throw new Error('Rate must be a number of rupees per MT, or left blank');
      }
      if (data.gst !== '' && data.gst !== undefined && !(Number(data.gst) >= 0 && Number(data.gst) <= 50)) {
        throw new Error('GST must be between 0 and 50 percent, or left blank');
      }
      // The ticked designers travel as ids; the server drops any account that has
      // since been switched off rather than refusing the whole order.
      const ready = String(data.design_ready || '') === 'yes';
      const designers = ready ? pickedDesigners(form) : [];
      if (ready && !designers.length) throw new Error('Tick the designers who made the drawing');
      data.designers = designers;
      // Move the screen before the network answers. An edit previews its new
      // values on the row; a new order cannot be invented (the server owns the
      // id and the derived dates), so it waits for the delta instead.
      const preview = existing ? optimistic(() => { previewPatch(o, data); }) : null;
      // An edit closes its dialog the moment the row is updated, and the request
      // lands behind it. A new order cannot: the id and the whole plan come from
      // the server, so that one keeps its dialog until the answer.
      if (existing) closeModal();
      try {
        const res = existing
          ? await apiWithDelta('/api/orders/' + encodeURIComponent(o.id), 'PATCH', data)
          : await apiWithDelta('/api/orders', 'POST', data);
        if (preview) preview.commit();
        apply(res);
        closeModal();
        render();
        toast(existing ? `Order ${o.id} updated` : `Order ${res.id || ''} created`, 'ok');
      } catch (e) {
        // Put the row back exactly as it was, so nothing on screen lies.
        if (preview) preview.rollback();
        throw e;
      }
    },
  });
}

function dispatchModal(orderId) {
  const open = S.d.orders.filter((o) => o.live.rag !== 'CLOSED' || o.status === 'open');
  const body = `<div class="form-grid">
    ${selectField('Order *', 'order_id', orderId || '', open.map((o) => [o.id, `${o.id} - ${o.customer || ''} (${n1(o.mt)} MT)`]))}
    ${field('Batch / lot', 'batch', '')}
    ${field('Quantity MT *', 'qty', '', 'number', 'step="0.001" min="0"')}
    ${field('Planned date', 'pdate', S.d.today, 'date')}
    ${field('Actual date', 'adate', S.d.today, 'date')}
    ${field('Vehicle number', 'vehicle', '')}
    ${field('Transporter', 'transporter', '')}
    ${field('Invoice number', 'invoice', '')}
    ${field('E-way bill', 'eway', '')}
    ${field('LR / docket', 'lr', '')}
    ${field('QC reference', 'qc_ref', '')}
    <label class="field wide"><span>Remarks</span><textarea name="remarks"></textarea></label>
  </div>`;
  modal({
    title: 'Dispatch entry',
    sub: 'Record one vehicle / batch. Quantity counts against the order balance.',
    body,
    submit: 'Save dispatch',
    wide: true,
    async onSubmit(data) {
      if (!data.order_id) throw new Error('Pick an order');
      if (!data.qty || Number(data.qty) <= 0) throw new Error('Quantity must be greater than zero');
      const res = await apiWithDelta('/api/dispatches', 'POST', data);
      apply(res);
      closeModal();
      render();
      toast('Dispatch saved', 'ok');
    },
  });
}

function roleChoices(current) {
  // Owner is a role you can hand out - a plant has three or four people who own
  // the business, and locking the dropdown to one of them made the second owner
  // impossible to create. What keeps it safe is not hiding it: every grant of
  // Owner (or Admin) asks the person doing it for their own password, and the
  // server refuses to demote the last active one.
  const list = ['owner', 'admin', 'manager', 'editor', 'viewer'];
  if (current === 'owner') list.unshift('owner');
  for (const r of S.d.meta.customRoles || []) if (r !== 'owner' && !list.includes(r)) list.push(r);
  // An account that is already the owner does not put Owner back on the menu for
  // everybody else - that is the whole point of leaving it out above.
  for (const u of S.d.users || []) if (u.role && u.role !== 'owner' && !list.includes(u.role)) list.push(u.role);
  if (current && !list.includes(current)) list.push(current);
  return list;
}

function deptChoices(current) {
  // The eight, in the plant's order, plus any department actually in use and the
  // one this account already has (even if it is an old spelling). Admin and
  // Super Admin are authorities, never a department, so they are never offered.
  const list = (S.d.meta.depts || []).map((d) => foldDeptUi(d))
    .filter((d) => !/^(super[\s_-]*admin|admin)$/i.test(d))
    .filter((d, i, all) => all.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i);
  const mine = foldDeptUi(current);
  if (mine && !/^(super[\s_-]*admin|admin)$/i.test(mine)
    && !list.some((d) => d.toLowerCase() === mine.toLowerCase())) list.push(mine);
  return list;
}

/**
 * Every department a person works in, primary first.
 *
 * `dept` is the primary - the one the profile card shows - and `depts` is the
 * whole list. A person on two floors is one account, not two: the store keeper
 * who also runs dispatch shows up for both jobs.
 */
function deptListOf(o) {
  const out = [];
  // Read what is stored, all of it. An old account may still carry a department
  // called "Admin" from before roles did that job, and blanking it would make
  // the card claim the person has no department at all. What is *offered* and
  // what is *saved* is a different question - see deptChoices/deptsFromForm,
  // where the two authorities are refused.
  const push = (v) => {
    const d = foldDeptUi(v);
    if (!d) return;
    if (!out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
  };
  push(o && o.dept);
  const raw = o && o.depts;
  if (Array.isArray(raw)) raw.forEach(push);
  else if (typeof raw === 'string' && raw.trim()) {
    const t = raw.trim();
    let parsed = null;
    if (t.startsWith('[')) { try { parsed = JSON.parse(t); } catch { parsed = null; } }
    if (Array.isArray(parsed)) parsed.forEach(push);
    else t.split(',').forEach(push);
  }
  return out;
}

/** The text a card shows for a department list: primary first, then the rest. */
function deptLineOf(o, sep = ' · ') {
  return deptListOf(o).join(sep);
}

/**
 * A person's departments the way a card should read them.
 *
 * "Production · Dispatch" on a card reads like one long job title, and on a
 * screen that is already grouped by department it is a second answer to a
 * question the page has answered. So: the department they are filed under in
 * plain words, every extra floor as a small chip beside it - "Production
 * [Dispatch]". `only` is for a screen that is already standing inside one
 * department: there, the card says that floor and nothing else.
 */
/**
 * Write a grant into the screen before the network hears about it.
 *
 * Access control is a screen of clicks, and a click that waits for a round trip
 * reads as a click that did nothing - which is exactly how a department got
 * added twice. The local settings and the account's own department list are
 * updated at once, the card is redrawn, and the save follows; if it fails the
 * caller puts the screen back and says why.
 */
function accessGrantLocal(sub, dept, keys) {
  const s0 = (S.d.settings = S.d.settings || {});
  const grants = { ...(s0.accessGrants || {}) };
  const mine = { ...(grants[sub] || {}) };
  mine[dept] = Array.isArray(keys) ? keys.slice() : [];
  grants[sub] = mine;
  s0.accessGrants = grants;
  // A granted floor is a floor they work, which is what assignment, the hand-over
  // alerts and the team list read - the server writes the same list in the same
  // save, so the screen and the account cannot disagree.
  S.d.users = (S.d.users || []).map((u) => {
    if (String(u.sub) !== String(sub)) return u;
    const list = deptListOf(u);
    if (list.some((d) => foldDeptUi(d).toLowerCase() === foldDeptUi(dept).toLowerCase())) return u;
    return { ...u, depts: JSON.stringify([...list, dept]) };
  });
  return grants;
}

/** The same, the other way: the grant and the department both leave at once. */
function accessGrantOffLocal(sub, dept) {
  const s0 = (S.d.settings = S.d.settings || {});
  const grants = { ...(s0.accessGrants || {}) };
  const mine = { ...(grants[sub] || {}) };
  for (const key of Object.keys(mine)) {
    if (foldDeptUi(key).toLowerCase() === foldDeptUi(dept).toLowerCase()) delete mine[key];
  }
  if (Object.keys(mine).length) grants[sub] = mine;
  else delete grants[sub];
  s0.accessGrants = grants;
  S.d.users = (S.d.users || []).map((u) => (String(u.sub) === String(sub)
    ? { ...u, depts: JSON.stringify(deptListOf(u).filter((d) => foldDeptUi(d).toLowerCase() !== foldDeptUi(dept).toLowerCase())) }
    : u));
  return grants;
}

/** People who exist but have never been told: one mail each, and none twice. */
function welcomeOwed() {
  return (S.d.users || []).filter((u) => u.welcome_pending && u.email && u.active);
}

/** The people whose welcome was put off with "Send it later". */
function welcomeHeldSet() {
  const held = ((S.d.settings || {}).notify || {}).welcomeHold;
  return new Set(Array.isArray(held) ? held.map(String) : []);
}

/** Departments somebody has been given besides their own (see Access control). */
function grantDeptsOf(o) {
  const own = foldDeptUi(o && o.dept).toLowerCase();
  return deptListOf(o).filter((d) => foldDeptUi(d).toLowerCase() !== own);
}

function deptTagsOf(o, only = null) {
  if (only) return esc(only);
  const list = deptListOf(o);
  if (!list.length) return '';
  return `<span class="dept-tags"><span class="dept-main">${esc(list[0])}</span>`
    + list.slice(1).map((d) => `<span class="dept-chip">${esc(d)}</span>`).join('') + '</span>';
}

/**
 * The departments a person's own card shows.
 *
 * Everything they work, unless Access control was used to name the few that
 * belong on the card - a Management person who covers four floors reads better
 * as "Management" with the two they are actually known for beside it.
 */
function profileDeptsOf(o) {
  const list = deptListOf(o);
  if (!list.length) return [];
  const ask = ((S.d.settings || {}).profileDepts || {})[o && o.sub];
  if (!Array.isArray(ask) || !ask.length) return list;
  const keep = list.filter((d) => ask.some((x) => foldDeptUi(x).toLowerCase() === foldDeptUi(d).toLowerCase()));
  return keep.length ? keep : list;
}

/** The same markup as deptTagsOf, for the few the card shows. */
function profileDeptTagsOf(o) {
  const list = profileDeptsOf(o);
  if (!list.length) return '';
  return `<span class="dept-tags"><span class="dept-main">${esc(list[0])}</span>`
    + list.slice(1).map((d) => `<span class="dept-chip">${esc(d)}</span>`).join('') + '</span>';
}

/** Parse what the picker put in the form, keeping the order it was picked in. */
function deptsFromForm(data) {
  let list = [];
  try {
    const parsed = JSON.parse(String((data && data.depts) || '[]'));
    if (Array.isArray(parsed)) list = parsed;
  } catch { list = []; }
  const out = [];
  for (const v of list) {
    const d = foldDeptUi(String(v || '').trim());
    if (!d) continue;
    if (/^(super[\s_-]*admin|admin)$/i.test(d)) continue;
    if (!out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
  }
  if (!out.length && data && data.dept) {
    const one = foldDeptUi(String(data.dept).trim());
    if (one) out.push(one);
  }
  return out;
}

/**
 * Pick the departments a person covers.
 *
 * A dropdown of chips rather than a multi-select box: the order is the point -
 * the first pick is the primary, the one on the card - and a native multiple
 * select hides the order behind a scroll. Chips can be removed one at a time,
 * every pick is visible, and a department typed by hand (Planning, Fabrication)
 * behaves exactly like one of the eight.
 */
/**
 * The department field: one department, and only one.
 *
 * A person sits in one department - that is what the team list, the hand-over
 * alerts and the assignment rules are about. A second department is not a second
 * home, it is work somebody has been handed, so it is given in Access control,
 * on that person, one floor at a time. The field says so rather than offering a
 * list the rest of the app would have to guess about.
 */
function deptPickerHtml(list, opts = {}) {
  const first = Array.isArray(list) ? (list[0] || '') : (list || '');
  const value = foldDeptUi(first) || '';
  const choices = deptChoices();
  const known = choices.some((d) => d.toLowerCase() === value.toLowerCase());
  const custom = value && !known ? value : '';
  const hint = opts.hint || 'Where this person sits. Another department they look after is given to them in Access control, on their name.';
  return `<label class="field wide dept-single" data-dept-single data-value="${esc(value)}">
    <span>Department</span>
    <select name="dept" data-dept-pick aria-label="Department">
      <option value="">- none -</option>
      ${choices.map((d) => `<option value="${esc(d)}"${d.toLowerCase() === value.toLowerCase() ? ' selected' : ''}>${esc(d)}</option>`).join('')}
      <option value="__custom__"${custom ? ' selected' : ''}>+ Custom department...</option>
    </select>
    <input class="role-input" data-dept-custom maxlength="40" autocomplete="off"
      placeholder="Department name" value="${esc(custom)}"${custom ? '' : ' hidden'} />
    <input type="hidden" name="depts" value="${esc(JSON.stringify(value ? [value] : []))}" />
    <small class="sub-line" data-dept-hint data-default="${esc(hint)}">${esc(hint)}</small>
  </label>`;
}

/**
 * Keep the hidden list in step with the field, so every save path reads one
 * shape: one department, or none.
 */
function wireDeptPickers(root = document) {
  $$('[data-dept-single]', root).forEach((box) => {
    if (box.dataset.wired === '1') return;
    box.dataset.wired = '1';
    const sel = box.querySelector('[data-dept-pick]');
    const custom = box.querySelector('[data-dept-custom]');
    const hint = box.querySelector('[data-dept-hint]');
    const hidden = box.querySelector('input[name="depts"]');
    const paint = () => {
      const typed = String((custom && custom.value) || '').trim();
      const picked = String((sel && sel.value) || '');
      const folded = foldDeptUi(picked === '__custom__' ? typed : picked) || '';
      // Admin and Super Admin are authorities, never a place: typed in, they are
      // refused here, and the Worker refuses them again on the way in.
      const role = /^(super[\s_-]*admin|admin)$/i.test(folded);
      const value = role ? '' : folded;
      if (custom) custom.hidden = picked !== '__custom__';
      if (hidden) hidden.value = JSON.stringify(value ? [value] : []);
      box.dataset.value = value;
      if (hint) {
        hint.textContent = role
          ? 'Admin and Super Admin are roles, not departments - pick another one.'
          : (hint.dataset.default || '');
        hint.classList.toggle('is-bad', role);
      }
    };
    if (sel) sel.addEventListener('change', paint);
    if (custom) custom.addEventListener('input', paint);
    paint();
  });
}

function addUserModal() {
  const body = `<div class="form-grid">
    ${field('Full name', 'name', '')}
    ${field('Email *', 'email', '', 'email', 'required')}
    ${field('Mobile', 'phone', '', 'tel', 'autocomplete="tel"')}
    <label class="field"><span>Role</span>
      <select name="role" data-pick="role">
        ${roleChoices().map((r) => `<option value="${esc(r)}"${r === 'viewer' ? ' selected' : ''}>${esc(roleOptionLabel(r))}</option>`).join('')}
        <option value="__custom__">+ Custom role…</option>
      </select>
    </label>
    <label class="field" data-custom-for="role" hidden><span>Custom role title</span>
      <input name="role_custom" autocomplete="off" placeholder="e.g. Store Keeper" />
    </label>
    <div class="field wide"><span>Departments</span></div>
    ${deptPickerHtml([])}
    <p class="sub-line wide" style="margin:0">An <strong>Owner</strong> or an <strong>Admin</strong> can open every part of the workspace. For anybody else, what they may do is ticked by hand in <strong>Access control</strong>, under Settings &rarr; People. Creating an Admin or an Owner asks for <strong>your own password</strong>.</p>
    <label class="field wide"><span>Password</span>
      <input name="password" value="User@123" autocomplete="new-password" spellcheck="false"
             data-auto-pw-input placeholder="Amit@123" />
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Starts as the office rule - <b>first name, capital letter, @123</b>: <b>Amit@123</b> for Amit Pawar, <b>Ktm@123</b> for ktm.
    It follows the name as you type, and you can type your own instead (8 characters or more). What is here is set on the account and printed in the welcome mail, so the person can sign in with it straight away.</p>`;

  modal({
    title: 'Add user',
    sub: 'Only an admin can create accounts.',
    body,
    submit: 'Create account',
    wide: true,
    async onSubmit(data) {
      if (!data.email) throw new Error('An email address is required');
      const role = data.role === '__custom__' ? String(data.role_custom || '').trim() : data.role;
      const depts = deptsFromForm(data);
      const dept = depts[0] || '';
      if (!role) throw new Error('Type a role name');
      // An account created with the keys in its hand is the same promotion as one
      // moved into them later, and the server asks the actor for their password
      // either way.
      const grantsKeys = role === 'admin' || role === 'owner';
      let confirmPw = null;
      if (grantsKeys) {
        const asked = await askPromotionPassword(role === 'owner' ? 'the Owner' : 'an Admin');
        if (asked.cancelled) return;
        confirmPw = asked.confirm;
      }
      // The field starts on the office rule, and the rule is the server's job:
      // it derives the same word and sets it as the welcome goes. So the rule's
      // own word is not sent - a short first name makes a short password ("Jo@123"),
      // and a *typed* password has to be eight characters. Sending the rule's word
      // back would have the API check it as if somebody had invented it and refuse
      // a name it would otherwise accept. Only a password somebody typed travels.
      const { password: shownPw, ...rest } = data;
      const rule = standardPassword(data.name, data.email);
      const typedPw = String(shownPw || '').trim();
      const chosenPw = typedPw && typedPw !== rule ? typedPw : '';
      if (chosenPw && chosenPw.length < 8) throw new Error('A password needs at least 8 characters');
      const res = await apiWithDelta('/api/users', 'POST', {
        ...rest, role, dept, depts,
        ...(chosenPw ? { password: chosenPw } : {}),
        ...(confirmPw ? { confirm: confirmPw } : {}),
      });
      const held = res.held === true;
      patchUserLocal(res.user);
      apply(res);
      closeModal();
      render();
      // Two short lines beat one long sentence inside a card: who, and what
      // happened to their mail.
      toast(`${res.user?.name || data.email} \u00b7 ${roleLabel(role)}`
        + (res.held ? ' - welcome mail held, send it from Users' : ''), 'ok',
        res.held ? 'Added, mail held' : 'User added');
    },
  });
}

/**
 * The departments behind one row of Users & roles.
 *
 * Same picker as Add user, so a person's list is edited the same way it is
 * created: order is the point (first = primary), any name can be typed, and
 * Admin/Super Admin are not offered at all.
 */
function userDeptsModal(sub, name) {
  const u = (S.d.users || []).find((x) => String(x.sub) === String(sub)) || { sub, name };
  const list = deptListOf(u);
  const extra = grantDeptsOf(u);
  const body = `<div class="form-grid">
    ${deptPickerHtml(list, { hint: 'Where this person sits. Changing it moves them, and their access follows the new department.' })}
  </div>
  ${extra.length ? `<p class="sub-line" style="margin-top:10px">Also given to them in <b>Access control</b>: ${extra.map((d) => `<span class="dept-chip">${esc(d)}</span>`).join(' ')} - those are handed back there, not here.</p>` : ''}`;
  modal({
    title: 'Department',
    sub: name || u.name || u.email || 'This person',
    body,
    submit: 'Save department',
    wide: true,
    async onSubmit(data) {
      const depts = deptsFromForm(data);
      const primary = depts[0] || null;
      // The departments this person was given stay: this field is their place,
      // not their whole list.
      const all = primary ? [primary, ...grantDeptsOf(u).filter((d) => d.toLowerCase() !== primary.toLowerCase())] : grantDeptsOf(u);
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH',
        { dept: primary, depts: all });
      patchUserLocal(res.user);
      apply(res);
      closeModal();
      render();
      toast(primary ? `Department: ${primary}` : 'Department cleared', 'ok');
    },
  });
}

function customRoleModal(sub, name, current) {
  const presetNames = ['admin', 'manager', 'editor', 'viewer', 'owner'];
  const seed = current && !presetNames.includes(current.toLowerCase()) ? current : '';
  const body = `<div class="form-grid">
    <label class="field wide"><span>Role name *</span>
      <input name="role" value="${esc(seed)}" list="roleIdeas" autocomplete="off" placeholder="e.g. Store Keeper" required />
      <datalist id="roleIdeas">
        <option value="Store Keeper"></option>
        <option value="Dispatch Lead"></option>
        <option value="QC Engineer"></option>
        <option value="Purchase Lead"></option>
        <option value="Project Coordinator"></option>
      </datalist>
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Type any job title - it is saved exactly as written and shown across the app. Access is Editor-level inside the person's department.
    <b>Owner</b> and <b>Admin</b> are real roles: typing one here grants it, and asks for your own password first.</p>`;

  modal({
    title: `Custom role - ${name || 'user'}`,
    sub: 'Free text. Admin and Viewer keep their own rules.',
    body,
    submit: 'Apply role',
    async onSubmit(data) {
      const role = String(data.role || '').trim();
      if (!role) throw new Error('Type a role name');
      // Owner written here is the same promotion the Role list does, so it takes
      // the same password: "That name is reserved" was a dead end, not a rule.
      if (role.toLowerCase() === 'owner') {
        const asked = await askPromotionPassword('the Owner');
        if (asked.cancelled) return;
        const owner = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH',
          { role: 'owner', confirm: asked.confirm });
        apply(owner);
        closeModal();
        render();
        toast(`Role set to ${roleLabel('owner')}`, 'ok');
        return;
      }
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { role });
      apply(res);
      closeModal();
      render();
      toast(`Role set to ${role}`, 'ok');
    },
  });
}

async function addAccessRole(name) {
  const role = String(name || '').trim();
  if (!role) throw new Error('Type a role name');
  if (!/^[A-Za-z][A-Za-z0-9 &/._-]{0,39}$/.test(role)) throw new Error('Use letters, digits, spaces or & / . _ -');
  if (role.toLowerCase() === 'owner') throw new Error('Admin is reserved');
  const access = { ...(S.d.settings.access || {}) };
  if (access[role]) throw new Error(`"${role}" is already in the matrix`);
  access[role] = [];
  const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, access });
  apply(res);
  toast(`Custom role ${role} added - tick its access, then save`, 'ok');
}

function accessRoleModal() {
  const body = `<div class="form-grid">
    <label class="field wide"><span>Role name *</span>
      <input name="role" autocomplete="off" placeholder="e.g. Store Keeper" required />
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Adds a row below Viewer in the matrix. Give it any ticks you want - it then applies to every account with that role.</p>`;
  modal({
    title: 'Add custom role to the matrix',
    sub: 'Type any job title and tick what it may do.',
    body,
    submit: 'Add role',
    async onSubmit(data) {
      await addAccessRole(data.role);
      closeModal();
      render();
    },
  });
}

/* ── floating AI assistant ─────────────────────────────────── */
const AI = { log: [], busy: false, pending: null };

/** Screens the assistant can open without touching the database. */
const AI_NEEDS_CONFIRM = /^(delete_|update_user$|update_order$)/;

const AI_NAV = {
  open: (p) => {
    const id = p.order_id || p.id;
    if (!id) return;
    location.hash = '#/orders';
    setTimeout(() => openDrawer(id), 160);
  },
  goto: (p) => {
    const page = String(p.page || 'dashboard').toLowerCase().replace(/^#?\/?/, '');
    location.hash = '#/' + (page || 'dashboard');
  },
};

function renderAi() {
  const log = $('#aiLog');
  if (!log) return;
  const me = (S.d && S.d.me) || {};
  if (!AI.log.length) {
    const person = String(me.name || me.email || 'there').trim();
    AI.log.push({
      role: 'assistant',
      content: `Hi ${person} - I'm the ARS software assistant. Ask me about an order, a delay, an approval, anyone's workload, who did what today, or anything about solar and structures. To get something done ("open this order", "mark design done", "give the design to Rushikesh"), just say it and I'll do it.`,
    });
  }
  const off = !(S.d && S.d.meta && S.d.meta.aiConfigured);
  log.innerHTML = (off
    ? '<div class="ai-note">The assistant key is not set on the Worker yet. Everything else in the software works; add OPENAI_API_KEY to switch this on.</div>'
    : '')     + AI.log.map((m) => `<div class="ai-msg ${m.role}${m.error ? ' err' : ''}">${esc(m.content).replace(/\n/g, '<br>')}</div>`).join('')
    + (AI.pending ? `<div class="ai-ask">
        <b>${esc(AI.pending.desc || AI.pending.act)}</b>
        <div class="ai-ask-btns">
          <button type="button" class="btn primary small" data-act="ai-confirm">Yes, do it</button>
          <button type="button" class="btn ghost small" data-act="ai-cancel">Cancel</button>
        </div>
      </div>` : '')
    + (AI.busy ? '<div class="ai-msg assistant typing">Working…</div>' : '');
  log.scrollTop = log.scrollHeight;
}

/** Run one step the model asked for, and say what happened. */
async function aiRunStep(step) {
  AI.busy = true;
  renderAi();
  try {
    const res = await api('/api/ai/act', 'POST', step, { timeout: 60000 });
    apply(res);
    render();
    AI.log.push({ role: 'assistant', content: `✅ ${step.desc || step.act}${res && res.id ? ' · ' + res.id : ''}` });
  } catch (e) {
    AI.log.push({ role: 'assistant', content: '❌ ' + (e.message || 'That did not work'), error: true });
  } finally {
    AI.busy = false;
    renderAi();
  }
}

/**
 * Do what was asked, in order.
 *
 * Navigation happens in the browser; anything that deletes asks once, because a
 * chat line is easy to mistype and an order is not easy to get back. Everything
 * else runs straight away - an assistant that asks "shall I?" for every step is
 * a slower form, not an agent.
 */
async function aiRunActions(list) {
  for (const step of list) {
    if (!step || !step.act) continue;
    const nav = AI_NAV[step.act];
    if (nav) {
      nav(step.params || {});
      AI.log.push({ role: 'assistant', content: '✅ ' + (step.desc || step.act) });
      renderAi();
      continue;
    }
    // A delete cannot be undone, and an update can overwrite a field somebody
    // spent time typing. Those ask once; creating and opening do not.
    if (AI_NEEDS_CONFIRM.test(step.act)) {
      AI.pending = step;
      renderAi();
      return;
    }
    await aiRunStep(step);
  }
  renderAi();
}

async function sendAi(text) {
  const msg = String(text || '').trim();
  if (!msg || AI.busy) return;
  AI.log.push({ role: 'user', content: msg });
  AI.busy = true;
  renderAi();
  const input = $('#aiInput');
  if (input) input.value = '';
  let reply = '';
  let action = null;
  try {
    // The Worker caps itself at two short attempts, so the client's deadline only
    // has to be longer than the worst case - not long enough to sit on a spinner
    // for two minutes if the network itself stalls.
    const res = await apiWithDelta('/api/ai/chat', 'POST', { message: msg, history: AI.log.slice(-9, -1) }, { timeout: 45000 });
    reply = String((res && res.reply) || '');
    action = (res && res.action) || null;
  } catch (e) {
    AI.log.push({ role: 'assistant', content: e.message || 'The assistant is unavailable.', error: true });
  } finally {
    AI.busy = false;
  }
  if (!action) {
    if (reply) AI.log.push({ role: 'assistant', content: reply });
    renderAi();
    return;
  }
  const list = action.actions || (action.act ? [action] : []);
  AI.log.push({ role: 'assistant', content: reply || (list[0] && list[0].desc) || 'On it.' });
  renderAi();
  await aiRunActions(list);
}

function wireAi() {
  const form = $('#aiForm');
  if (!form) return;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#aiInput');
    sendAi(input ? input.value : '');
  });
  renderAi();
}

function requestAccessModal() {
  const me = S.d.me;
  const ideas = [...new Set([...FULL_ROLES.filter((r) => r !== 'owner'), 'editor', 'viewer', ...(S.d.meta.customRoles || [])])];
  const body = `<div class="form-grid">
    <label class="field"><span>Role you need</span>
      <select name="role" data-pick="role">
        <option value="">- keep current -</option>
        ${ideas.map((r) => `<option value="${esc(roleLabel(r))}">${esc(roleLabel(r))}</option>`).join('')}
        <option value="__custom__">+ Custom role…</option>
      </select>
    </label>
    <label class="field" data-custom-for="role" hidden><span>Custom role title</span>
      <input name="role_custom" autocomplete="off" placeholder="e.g. Store Keeper" />
    </label>
    <label class="field"><span>Department</span>
      <select name="dept" data-pick="dept">
        <option value="">- keep current -</option>
        ${deptChoices(me.dept).map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
        <option value="__custom__">+ Custom department…</option>
      </select>
    </label>
    <label class="field" data-custom-for="dept" hidden><span>Custom department name</span>
      <input name="dept_custom" autocomplete="off" placeholder="e.g. Fabrication" />
    </label>
    <label class="field wide"><span>What do you need to do?</span>
      <textarea name="note" placeholder="e.g. I mark material receipts for Stores"></textarea>
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Signed in as <strong>${esc(me.name || me.email || '')}</strong> · ${esc(roleLabel(me.role))}${me.dept ? ' · ' + esc(me.dept) : ''}. An Admin or Manager sees this in Notifications and Users &amp; roles; your access changes the moment they approve.</p>`;

  modal({
    title: 'Request access',
    sub: 'Ask for the role or department you are missing.',
    body,
    submit: 'Send request',
    wide: true,
    async onSubmit(data) {
      const role = data.role === '__custom__' ? String(data.role_custom || '').trim() : String(data.role || '').trim();
      const dept = data.dept === '__custom__' ? String(data.dept_custom || '').trim() : String(data.dept || '').trim();
      if (!role && !dept) throw new Error('Pick a role or a department');
      const res = await apiWithDelta('/api/access-requests', 'POST', { role, dept, note: data.note });
      apply(res);
      closeModal();
      render();
      toast('Request sent to the admins', 'ok');
    },
  });
}

function resetPasswordModal(sub, name) {
  const body = `<div class="form-grid">
    ${pwField('Change password', 'password', 'required minlength="8" autocomplete="new-password" autofocus')}
  </div>
  <p class="sub-line" style="margin-top:10px">Type the new password for <strong>${esc(name)}</strong>. Use the eye to read it back before you save, so you can hand over exactly what you typed. Their other devices are signed out, so the change takes effect everywhere.</p>`;
  modal({
    title: `Change password - ${name}`,
    sub: 'Pick a new password, view it with the eye, then save.',
    body,
    submit: 'Save password',
    async onSubmit(data) {
      if (!data.password || data.password.length < 8) throw new Error('Password must be at least 8 characters');
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { password: data.password });
      apply(res);
      closeModal();
      render();
      toast('Password changed - their other devices are signed out', 'ok');
    },
  });
}


function customerModal(existing) {
  const c = existing || {};
  const body = `
    <div class="form-grid">
      ${field('Customer name *', 'name', c.name || '', 'text', 'required maxlength="160"')}
      ${field('Contact person', 'contact', c.contact || '')}
      ${field('Phone', 'phone', c.phone || '', 'tel')}
      ${field('Email', 'email', c.email || '', 'email')}
      ${field('GSTIN', 'gstin', c.gstin || '', 'text', 'maxlength="20"')}
      ${field('City', 'city', c.city || '')}
      ${field('State', 'state', c.state || '')}
      ${field('PIN', 'pincode', c.pincode || '', 'text', 'maxlength="10"')}
    </div>
    <label class="field"><span>Address</span>
      <textarea name="address" rows="2">${esc(c.address || '')}</textarea></label>
    <label class="field"><span>Notes</span>
      <textarea name="notes" rows="2" placeholder="Payment terms, relationship history, anything the team should know">${esc(c.notes || '')}</textarea></label>
    ${existing ? `<label class="inline" style="margin-top:4px">
      <input type="checkbox" name="active" ${c.active ? 'checked' : ''} /> <span class="sub-line" style="margin:0">Active (unticked keeps the record but hides it from new orders)</span>
    </label>` : ''}`;
  modal({
    title: existing ? `Edit ${c.name}` : 'New customer',
    sub: existing ? 'Contact details, billing address and notes.' : 'The master record every order can draw its details from.',
    body,
    submit: existing ? 'Save customer' : 'Add customer',
    async onSubmit(data) {
      // The same refusal as the letterhead: a GSTIN that is not one is caught
      // here, in words, because the server would only blank it.
      const gstApi = String(data.gstin || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      if (gstApi && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstApi)) {
        throw new Error('That GSTIN is not 15 characters in the GST shape (27ABCDE1234F1Z5)');
      }
      data = { ...data, gstin: gstApi };
      const payload = { ...data, active: existing ? (data.active ? 1 : 0) : 1 };
      const res = existing
        ? await apiWithDelta('/api/customers/' + encodeURIComponent(c.id), 'PATCH', payload)
        : await apiWithDelta('/api/customers', 'POST', payload);
      S.customers.rows = res.customers;
      if (res.missing) S.customers.missing = res.missing;
      closeModal();
      render();
      toast(existing ? 'Customer updated' : 'Customer added', 'ok');
    },
  });
}

function tagModal(orderId) {
  const o = S.d.orders.find((x) => x.id === orderId);
  if (!o) return;
  const current = (o.tags || []).join(', ');
  const known = (S.d.tags || []).map((t) => t.tag);
  const body = `
    ${field('Tags (comma separated)', 'tags', current, 'text', 'maxlength="160" placeholder="urgent, rework, hold"')}
    <p class="sub-line">Up to 8 tags, 24 characters each. Tags are filterable and appear on the order row.</p>
    ${known.length ? `<div class="inline" style="margin-top:10px">${known.map((t) => `<button type="button" class="tag" data-tag-pick="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}`;
  modal({
    title: `Tags - ${o.customer || o.id}`,
    sub: 'A fast way to group orders that need the same attention.',
    body,
    submit: 'Save tags',
    async onSubmit(data) {
      const tags = String(data.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(o.id) + '/tags', 'PUT', { tags });
      apply(res);
      closeModal();
      render();
      toast('Tags saved', 'ok');
    },
  });
  $$('[data-tag-pick]', $('#modal')).forEach((b) => {
    b.addEventListener('click', () => {
      const input = $('[name=tags]', $('#modal'));
      const list = input.value.split(',').map((t) => t.trim()).filter(Boolean);
      if (!list.includes(b.dataset.tagPick)) list.push(b.dataset.tagPick);
      input.value = list.join(', ');
    });
  });
}

/* ── any file in, clean rows out ─────────────────────────────────
 * An order book reaches this office as whatever the buyer's machine had: an
 * Excel sheet, a PDF of that sheet somebody printed for a director, a Word
 * table typed by a clerk, a CSV from the ERP, or a sheet forwarded as text.
 * "Save it as CSV first" is asking the customer's staff to do our work, on a
 * phone, at 9pm. So the browser reads the file itself and sends the server only
 * clean rows, in the columns this book already understands.
 *
 * Excel and Word are zip containers with XML inside, so they need a zip reader
 * and a DOM, no library. A PDF that was printed from a sheet has text in it,
 * positioned cell by cell, so it can be put back into rows and columns. A scan
 * or a photograph has no text at all - that needs OCR, which guesses digits and
 * is exactly what an order book cannot afford - so those come back with a plain
 * message and the paste box, never a silent wrong import.
 */

class ImportError extends Error {}

const IMPORT_ACCEPT = '.xlsx,.xlsm,.xls,.csv,.tsv,.txt,.docx,.doc,.pdf';

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/* Bytes out of a DecompressionStream, without fetch or Response: jsdom has
   neither, and the smokes run this file. */
async function pumpStream(stream) {
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function inflateBytes(bytes, format) {
  const ds = new DecompressionStream(format);
  const done = pumpStream(ds.readable);
  const writer = ds.writable.getWriter();
  const fed = (async () => {
    await writer.write(bytes);
    await writer.close();
  })();
  const [, out] = await Promise.all([fed, done]);
  return out;
}

/* Zip entries say "deflate" and mean raw deflate; PDF says "FlateDecode" and
   means zlib. Both arrive here, so try the wrapped one and fall back. */
async function inflateAny(bytes) {
  try {
    return await inflateBytes(bytes, 'deflate');
  } catch {
    return await inflateBytes(bytes, 'deflate-raw');
  }
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/* One char per byte, so a string index is a byte offset. Chunked because
   String.fromCharCode has an argument limit. */
function latin1(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return out;
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return latin1(bytes);
  }
}

async function readZip(bytes) {
  let eocd = -1;
  const floor = Math.max(0, bytes.length - 66000);
  for (let i = bytes.length - 22; i >= floor; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportError('This file is a zip, but not one this reader can open.');
  const count = u16(bytes, eocd + 10);
  let at = u32(bytes, eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, at) !== 0x02014b50) break;
    const method = u16(bytes, at + 10);
    const compSize = u32(bytes, at + 20);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const localAt = u32(bytes, at + 42);
    const name = decodeUtf8(bytes.subarray(at + 46, at + 46 + nameLen));
    entries.set(name, { method, compSize, localAt });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function zipBytes(bytes, zip, name) {
  const entry = zip.get(name);
  if (!entry) return null;
  const nameLen = u16(bytes, entry.localAt + 26);
  const extraLen = u16(bytes, entry.localAt + 28);
  const start = entry.localAt + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateBytes(raw, 'deflate-raw');
  throw new ImportError(`This file uses a compression this reader does not know (method ${entry.method}).`);
}

async function zipText(bytes, zip, name) {
  const raw = await zipBytes(bytes, zip, name);
  return raw ? decodeUtf8(raw) : null;
}

function xmlDoc(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const bad = doc.getElementsByTagName('parsererror');
  if (bad && bad.length) throw new ImportError('This file looks Office-made but its XML is damaged. Open it and save it again.');
  return doc;
}

const tagged = (root, tag) => Array.from(root.getElementsByTagName(tag));

/* ── Excel ───────────────────────────────────────────────────────
 * A workbook is: a list of sheets, a table of shared strings, a table of cell
 * styles (which is the only way to know that 45678 means 2025-01-15), and one
 * XML file per sheet holding cells by reference.
 */

function excelDay(serial) {
  const whole = Math.floor(Number(serial));
  if (!Number.isFinite(whole)) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86400000);
  return d.toISOString().slice(0, 10);
}

function xlsxDateStyles(stylesXml) {
  const dates = new Set(['14', '15', '16', '17', '18', '19', '20', '21', '22', '27', '30', '36', '45', '46', '47', '50', '57']);
  const custom = new Map();
  const dateFormats = new Set();
  if (!stylesXml) return dateFormats;
  const dom = xmlDoc(stylesXml);
  for (const n of tagged(dom, 'numFmt')) {
    custom.set(n.getAttribute('numFmtId'), n.getAttribute('formatCode') || '');
  }
  const looksLikeDate = (id) => {
    if (dates.has(String(id))) return true;
    const code = custom.get(String(id));
    if (!code) return false;
    // Strip quoted text and colour/condition blocks, then look for a day, month
    // or year token. A format with only h/m/s is a time, not a date.
    const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
    return /[ymd]/i.test(bare) && !/^[hms:\s]+$/i.test(bare);
  };
  const xfs = tagged(dom, 'cellXfs')[0];
  if (xfs) {
    tagged(xfs, 'xf').forEach((xf, i) => {
      if (looksLikeDate(xf.getAttribute('numFmtId'))) dateFormats.add(String(i));
    });
  }
  return dateFormats;
}

function columnIndex(ref) {
  const m = /^([A-Z]+)/.exec(String(ref || ''));
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function tidyGrid(grid) {
  const rows = [];
  for (const row of grid) {
    const cells = [];
    let last = -1;
    row.forEach((v, i) => {
      const text = String(v ?? '').replace(/\s+/g, ' ').trim();
      cells[i] = text;
      if (text) last = i;
    });
    const out = [];
    for (let i = 0; i <= last; i++) out.push(cells[i] || '');
    rows.push(out);
  }
  // Drop fully empty rows, and rows that only carry a page number.
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

async function tableFromXlsx(bytes) {
  const zip = await readZip(bytes);
  const workbook = await zipText(bytes, zip, 'xl/workbook.xml');
  if (!workbook) throw new ImportError('This looks like an Excel file, but the workbook part is missing. Save it again as .xlsx.');
  const relsText = (await zipText(bytes, zip, 'xl/_rels/workbook.xml.rels')) || '';
  const targets = new Map();
  for (const rel of tagged(xmlDoc(relsText), 'Relationship')) {
    const id = rel.getAttribute('Id');
    let target = rel.getAttribute('Target') || '';
    if (target.startsWith('/')) target = target.slice(1);
    else target = 'xl/' + target.replace(/^\.\//, '');
    targets.set(id, target);
  }
  const shared = [];
  const sst = await zipText(bytes, zip, 'xl/sharedStrings.xml');
  if (sst) {
    for (const si of tagged(xmlDoc(sst), 'si')) {
      shared.push(tagged(si, 't').map((t) => t.textContent).join(''));
    }
  }
  const dateStyles = xlsxDateStyles(await zipText(bytes, zip, 'xl/styles.xml'));
  const sheets = tagged(xmlDoc(workbook), 'sheet');
  const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  let lastReason = '';
  for (const sheet of sheets) {
    const rid = sheet.getAttribute('r:id') || sheet.getAttributeNS(REL_NS, 'id');
    const path = targets.get(rid);
    if (!path) continue;
    const xml = await zipText(bytes, zip, path);
    if (!xml) continue;
    const dom = xmlDoc(xml);
    const grid = [];
    for (const row of tagged(dom, 'row')) {
      const cells = [];
      for (const c of tagged(row, 'c')) {
        const at = columnIndex(c.getAttribute('r'));
        const kind = c.getAttribute('t') || 'n';
        const value = tagged(c, 'v')[0];
        const inline = tagged(c, 'is')[0];
        let text = '';
        if (kind === 'inlineStr' && inline) text = tagged(inline, 't').map((t) => t.textContent).join('');
        else if (kind === 's' && value) text = shared[Number(value.textContent)] || '';
        else if (kind === 'str' || kind === 'e') text = value ? value.textContent : '';
        else if (kind === 'b' && value) text = value.textContent === '1' ? 'yes' : 'no';
        else if (value) {
          const raw = value.textContent;
          const num = Number(raw);
          if (Number.isFinite(num) && dateStyles.has(String(c.getAttribute('s')))) text = excelDay(num);
          else text = raw;
        }
        cells[at >= 0 ? at : cells.length] = text;
      }
      grid.push(cells);
    }
    const tidy = tidyGrid(grid);
    if (tidy.length >= 2) {
      return { grid: tidy, kind: `Excel sheet${sheet.getAttribute('name') ? ` "${sheet.getAttribute('name')}"` : ''}` };
    }
    lastReason = `Sheet "${sheet.getAttribute('name') || path}" had less than two rows.`;
  }
  throw new ImportError(lastReason || 'No sheet in this workbook had rows to import.');
}

/* ── Word ────────────────────────────────────────────────────────
 * A .docx table is the common shape of a typed order list. If the document has
 * no table, its paragraphs are read as lines and split on tabs, pipes or runs
 * of spaces, which is how a clerk separates columns when there is no table.
 */

function docxCellText(tc) {
  const paras = tagged(tc, 'w:p');
  if (!paras.length) return tagged(tc, 'w:t').map((t) => t.textContent).join('').trim();
  return paras
    .map((p) => {
      let text = '';
      const walk = (node) => {
        for (const kid of Array.from(node.childNodes)) {
          if (kid.nodeType === 3) text += kid.nodeValue;
          else if (kid.nodeName === 'w:t') text += kid.textContent;
          else if (kid.nodeName === 'w:tab') text += ' ';
          else if (kid.nodeName === 'w:br') text += ' ';
          else if (kid.childNodes && kid.childNodes.length && !/^w:(t|tab|br)$/.test(kid.nodeName)) walk(kid);
        }
      };
      walk(p);
      return text.trim();
    })
    .filter(Boolean)
    .join(' ');
}

async function tableFromDocx(bytes) {
  const zip = await readZip(bytes);
  const xml = await zipText(bytes, zip, 'word/document.xml');
  if (!xml) throw new ImportError('This looks like a Word file, but its document part is missing. Save it again as .docx.');
  const dom = xmlDoc(xml);
  let best = [];
  for (const tbl of tagged(dom, 'w:tbl')) {
    const grid = [];
    for (const tr of tagged(tbl, 'w:tr')) {
      const row = [];
      for (const tc of tagged(tr, 'w:tc')) {
        const span = Number((tagged(tc, 'w:gridSpan')[0] || { getAttribute: () => '1' }).getAttribute('w:val') || 1);
        const merged = tagged(tc, 'w:vMerge')[0];
        const text = merged && (merged.getAttribute('w:val') || 'continue') === 'continue' ? '' : docxCellText(tc);
        row.push(text);
        for (let s = 1; s < span; s++) row.push('');
      }
      grid.push(row);
    }
    const tidy = tidyGrid(grid);
    if (tidy.length > best.length) best = tidy;
  }
  if (best.length >= 2 && best.some((r) => r.length >= 2)) {
    return { grid: best, kind: 'Word table' };
  }
  const lines = tagged(dom, 'w:p')
    .map((p) => {
      const text = docxCellText(p);
      return text;
    })
    .filter(Boolean);
  const grid = tidyGrid(lines.map((line) => splitLoose(line)));
  if (grid.length < 2) throw new ImportError('No table and no readable lines found in this Word file.');
  return { grid, kind: 'Word paragraphs' };
}

/* A line of loose text, cut where the author left a gap wide enough to mean a
   new column. */
function splitLoose(line) {
  const text = String(line || '');
  if (text.includes('\t')) return text.split('\t').map((c) => c.trim());
  if (text.includes('|')) return text.split('|').map((c) => c.trim());
  if (/\s{2,}/.test(text)) return text.split(/\s{2,}/).map((c) => c.trim());
  return [text.trim()];
}

/* ── PDF ─────────────────────────────────────────────────────────
 * Reading a PDF is not reading a document, it is replaying a drawing program:
 * "put this string at this spot, in this font". So the work is to keep the spot
 * and throw the drawing away. Runs that share a baseline are a row; runs that
 * share a left edge down the page are a column.
 *
 * Two things need care. Text is stored in the font's own encoding, so a font's
 * ToUnicode map has to be honoured or every letter comes out as a box. And
 * streams are usually compressed, so each one is inflated first.
 */

/* How wide each code is, straight from the font's own /W table.
 *
 * This is the difference between reading and guessing: a PDF that draws letter
 * by letter gives the position of every glyph, and the font says how far the
 * pen should have moved. Where the pen moved further than the glyph is wide,
 * that gap is a space - measured, not inferred from the letters around it.
 */
function pdfWidths(dict) {
  const at = dict.search(/\/W\s*\[/);
  if (at < 0) return null;
  let i = dict.indexOf('[', at) + 1;
  let depth = 1;
  const from = i;
  while (i < dict.length && depth > 0) {
    const c = dict[i];
    if (c === '[') depth++;
    else if (c === ']') depth--;
    i++;
  }
  const body = dict.slice(from, Math.max(from, i - 1));
  const widths = new Map();
  const rest = body.replace(/(\d+)\s*\[([^\]]*)\]/g, (whole, startCode, nums) => {
    const first = Number(startCode);
    nums.trim().split(/\s+/).filter(Boolean).forEach((n, idx) => {
      const value = Number(n);
      if (Number.isFinite(value)) widths.set(first + idx, value);
    });
    return ' ';
  });
  for (const range of rest.matchAll(/(\d+)\s+(\d+)\s+([\d.]+)/g)) {
    const first = Number(range[1]);
    const last = Math.min(Number(range[2]), first + 4096);
    const value = Number(range[3]);
    for (let code = first; code <= last; code++) widths.set(code, value);
  }
  return widths.size ? widths : null;
}

/* Type 3 and other simple fonts keep a plain /Widths array instead, measured in
   glyph space, so the font's own /FontMatrix says how big one glyph unit is. */
function pdfSimpleWidths(dict, objs) {
  const first = /\/FirstChar\s+(\d+)/.exec(dict);
  if (!first) return null;
  let body = '';
  const inline = /\/Widths\s*\[([\s\S]*?)\]/.exec(dict);
  if (inline) body = inline[1];
  else {
    const ref = /\/Widths\s+(\d+)\s+\d+\s+R/.exec(dict);
    const obj = ref && objs.get(Number(ref[1]));
    if (!obj) return null;
    const text = obj.data ? latin1(obj.data) : obj.dict;
    const arr = /\[([\s\S]*?)\]/.exec(text);
    if (!arr) return null;
    body = arr[1];
  }
  const matrix = /\/FontMatrix\s*\[([\s\S]*?)\]/.exec(dict);
  const scale = matrix ? Number(matrix[1].trim().split(/\s+/)[0]) || 0.001 : 0.001;
  const widths = new Map();
  body.trim().split(/\s+/).filter(Boolean).forEach((n, i) => {
    const value = Number(n);
    if (Number.isFinite(value)) widths.set(Number(first[1]) + i, value * scale * 1000);
  });
  return widths.size ? widths : null;
}

function pdfFontMap(dict, objs) {
  const cmap = (() => {
    const ref = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dict);
    const obj = ref && objs.get(Number(ref[1]));
    return obj && obj.data ? parseCMap(latin1(obj.data)) : { map: new Map(), wide: false };
  })();
  const desc = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(dict);
  const inner = desc && objs.get(Number(desc[1])) ? objs.get(Number(desc[1])).dict : dict;
  cmap.widths = pdfWidths(inner) || pdfWidths(dict) || pdfSimpleWidths(dict, objs);
  const dw = /\/DW\s+([\d.]+)/.exec(inner) || /\/DW\s+([\d.]+)/.exec(dict);
  cmap.dw = dw ? Number(dw[1]) : 1000;
  return cmap;
}

/* The advance of one drawn string, in the same units as x and y. */
function pdfAdvance(bytes, font) {
  if (!font || !font.widths) return 0;
  const step = font.wide ? 2 : 1;
  let total = 0;
  for (let i = 0; i + step <= bytes.length; i += step) {
    const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    const width = font.widths.get(code);
    total += width === undefined ? font.dw || 1000 : width;
  }
  return total / 1000;
}

async function pdfObjectStreams(bytes) {
  const text = latin1(bytes);
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const num = Number(m[1]);
    const bodyAt = m.index + m[0].length;
    const end = text.indexOf('endobj', bodyAt);
    const body = text.slice(bodyAt, end < 0 ? text.length : end);
    const sm = /stream\r?\n/.exec(body);
    let dict = body;
    let data = null;
    if (sm) {
      dict = body.slice(0, sm.index);
      const start = bodyAt + sm.index + sm[0].length;
      let stop = text.indexOf('endstream', start);
      if (stop < 0) stop = text.length;
      while (stop > start && (bytes[stop - 1] === 0x0a || bytes[stop - 1] === 0x0d)) stop--;
        data = bytes.subarray(start, stop);
    }
    objs.set(num, { dict, data });
    if (end < 0) break;
    re.lastIndex = end;
  }
  // Inflate the streams that are compressed; the rest already hold plain bytes.
  for (const obj of objs.values()) {
    if (!obj.data) continue;
    if (/\/FlateDecode/.test(obj.dict)) {
      try {
        obj.data = await inflateAny(obj.data);
      } catch {
        obj.data = null;
      }
    }
  }
  // Since PDF 1.5 a writer may pack ordinary objects - page dictionaries among
  // them - inside a stream of its own. A reader that only looks at "N 0 obj"
  // sees a document with no pages at all, so those are unpacked here.
  for (const obj of Array.from(objs.values())) {
    if (!obj.data || !/\/Type\s*\/ObjStm/.test(obj.dict)) continue;
    const count = Number((/\/N\s+(\d+)/.exec(obj.dict) || [])[1] || 0);
    const first = Number((/\/First\s+(\d+)/.exec(obj.dict) || [])[1] || 0);
    if (!count) continue;
    const body = latin1(obj.data);
    const header = body.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < count; i++) {
      const num = header[i * 2];
      const start = header[i * 2 + 1];
      if (!Number.isFinite(num) || !Number.isFinite(start)) continue;
      const next = i + 1 < count ? header[(i + 1) * 2 + 1] : body.length - first;
      objs.set(num, { dict: body.slice(first + start, first + (Number.isFinite(next) ? next : body.length - first)), data: null });
    }
  }
  return { objs, text };
}

function parseCMap(str) {
  const map = new Map();
  let wide = null;
  const space = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(str);
  if (space) {
    const hex = space[1].match(/<([0-9a-fA-F]+)>/);
    if (hex) wide = hex[1].length > 2;
  }
  const hexToText = (h) => {
    const clean = h.length % 4 ? h.padStart(Math.ceil(h.length / 4) * 4, '0') : h;
    let out = '';
    for (let i = 0; i < clean.length; i += 4) out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    return out;
  };
  for (const block of str.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (p[1].length > 2) wide = true;
      map.set(parseInt(p[1], 16), hexToText(p[2]));
    }
  }
  for (const block of str.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([\s\S]*?)\])/g;
    for (const p of block[1].matchAll(re)) {
      if (p[1].length > 2) wide = true;
      const lo = parseInt(p[1], 16);
      const hi = Math.min(parseInt(p[2], 16), lo + 4096);
      if (p[3]) {
        const base = parseInt(p[3], 16);
        for (let code = lo; code <= hi; code++) map.set(code, String.fromCharCode(base + (code - lo)));
      } else {
        const items = (p[4].match(/<([0-9a-fA-F]+)>/g) || []).map((h) => h.slice(1, -1));
        items.forEach((h, i) => map.set(lo + i, hexToText(h)));
      }
    }
  }
  return { map, wide: wide === true };
}

const CP1252 = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

function pdfDecode(bytes, font) {
  // Array.from, not bytes.map: a Uint8Array's map hands back a Uint8Array, and
  // joining one gives numbers instead of letters.
  const latin = (raw) => Array.from(raw, (b) => String.fromCharCode(CP1252[b] || b)).join('');
  if (!font) return latin(bytes);
  if (font.map.size) {
    let out = '';
    const step = font.wide ? 2 : 1;
    for (let i = 0; i < bytes.length; i += step) {
      const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] | 0 : bytes[i];
      const mapped = font.map.get(code);
      out += mapped !== undefined ? mapped : step === 2 ? '' : String.fromCharCode(CP1252[code] || code);
    }
    return out;
  }
  return latin(bytes);
}

function pdfLiteral(str, at) {
  // at points just past the opening bracket
  const bytes = [];
  let i = at;
  while (i < str.length) {
    const c = str[i];
    if (c === '\\') {
      const n = str[i + 1];
      if (n === 'n') { bytes.push(10); i += 2; }
      else if (n === 'r') { bytes.push(13); i += 2; }
      else if (n === 't') { bytes.push(9); i += 2; }
      else if (n === 'b') { bytes.push(8); i += 2; }
      else if (n === 'f') { bytes.push(12); i += 2; }
      else if (n >= '0' && n <= '7') {
        const oct = str.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
        bytes.push(parseInt(oct, 8));
        i += 1 + oct.length;
      } else { bytes.push(n.charCodeAt(0)); i += 2; }
    } else if (c === '(') {
      // nested brackets are legal
      let depth = 1;
      let j = i + 1;
      const inner = [];
      while (j < str.length && depth > 0) {
        if (str[j] === '\\') { inner.push(str.charCodeAt(j), str.charCodeAt(j + 1)); j += 2; continue; }
        if (str[j] === '(') depth++;
        if (str[j] === ')') { depth--; if (!depth) break; }
        inner.push(str.charCodeAt(j));
        j++;
      }
      bytes.push(...inner);
      i = j + 1;
    } else if (c === ')') {
      return { bytes: Uint8Array.from(bytes), end: i + 1 };
    } else {
      bytes.push(str.charCodeAt(i));
      i++;
    }
  }
  return { bytes: Uint8Array.from(bytes), end: i };
}

function pdfHex(str, at) {
  const close = str.indexOf('>', at);
  const hex = str.slice(at, close < 0 ? str.length : close).replace(/[^0-9a-fA-F]/g, '');
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { bytes, end: close < 0 ? str.length : close + 1 };
}

function pdfPageFonts(dict, objs) {
  const fonts = new Map();
  let res = dict;
  const resRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(dict);
  if (resRef) {
    const obj = objs.get(Number(resRef[1]));
    if (obj) res = obj.dict;
  }
  const fontDict = /\/Font\s*<<([\s\S]*?)>>/.exec(res) || /\/Font\s+(\d+)\s+\d+\s+R/.exec(res);
  let body = '';
  if (fontDict && fontDict[1] !== undefined) body = fontDict[1];
  else if (fontDict) {
    const obj = objs.get(Number(fontDict[1]));
    if (obj) body = obj.dict;
  }
  // PDF names may hold almost anything but a delimiter, and generators do use
  // them: "C2_0" is a font name, and an underscore left out of this class meant
  // a whole document was read with no font at all, so its text came out shifted.
  for (const m of body.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const fontObj = objs.get(Number(m[2]));
    if (!fontObj) continue;
    fonts.set(m[1], pdfFontMap(fontObj.dict, objs));
  }
  return fonts;
}

/* A content stream is a small stack language, so it is read as one: tokens in,
   operands on a stack, and the operators that move the pen are the only ones
   that matter here. */
function pdfTokens(str) {
  const out = [];
  let i = 0;
  while (i < str.length) {
    const c = str[i];
    if (c === '%') {
      const nl = str.indexOf('\n', i);
      i = nl < 0 ? str.length : nl + 1;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(') {
      const got = pdfLiteral(str, i + 1);
      out.push({ t: 'str', bytes: got.bytes });
      i = got.end;
      continue;
    }
    if (c === '<' && str[i + 1] === '<') {
      out.push({ t: 'op', v: '<<' });
      i += 2;
      continue;
    }
    if (c === '<') {
      const got = pdfHex(str, i + 1);
      out.push({ t: 'str', bytes: got.bytes });
      i = got.end;
      continue;
    }
    if (c === '>' && str[i + 1] === '>') {
      out.push({ t: 'op', v: '>>' });
      i += 2;
      continue;
    }
    if (c === '[' || c === ']') {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '/') {
      const m = /^\/([^\s/<>[\]()%{}]*)/.exec(str.slice(i, i + 200));
      out.push({ t: 'name', v: m ? m[1] : '' });
      i += m ? m[0].length : 1;
      continue;
    }
    if (/[-+.\d]/.test(c)) {
      const m = /^[-+]?\d*\.?\d*/.exec(str.slice(i, i + 40));
      if (m && /[\d.]/.test(m[0]) && m[0] !== '.' && m[0] !== '-' && m[0] !== '+') {
        out.push({ t: 'num', v: Number(m[0]) });
        i += m[0].length;
        continue;
      }
    }
    const m = /^[A-Za-z'"*]+/.exec(str.slice(i, i + 40));
    if (m) {
      out.push({ t: 'op', v: m[0] });
      i += m[0].length;
      continue;
    }
    i++;
  }
  return out;
}

/* A page holds no text itself: it names one stream, or an array of them, that
   hold the drawing commands. */
function pdfPageStreams(page, objs) {
  const found = [];
  const one = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(page.dict);
  const many = /\/Contents\s*\[([^\]]*)\]/.exec(page.dict);
  if (one) found.push(Number(one[1]));
  if (many) for (const m of many[1].matchAll(/(\d+)\s+\d+\s+R/g)) found.push(Number(m[1]));
  const streams = [];
  for (const num of found) {
    const obj = objs.get(num);
    if (obj && obj.data) streams.push(obj.data);
  }
  return streams;
}

/* A text position in the space the page is actually drawn in: the text matrix
   point put through the page's transform, with the font size scaled the same
   way so the gap thresholds still mean something. */
function pdfSpot(x, y, size, ctm, text, wide) {
  const px = x * ctm[0] + y * ctm[2] + ctm[4];
  const py = x * ctm[1] + y * ctm[3] + ctm[5];
  const sx = Math.hypot(ctm[0], ctm[1]) || 1;
  const sy = Math.hypot(ctm[2], ctm[3]) || 1;
  const scale = Math.min(sx, sy);
  return { x: px, y: py, size: Math.abs(size) * scale, text, adv: wide ? Math.abs(size) * scale * wide : 0 };
}

function pdfRuns(objs) {
  const pages = [];
  for (const obj of objs.values()) {
    if (/\/Type\s*\/Page\b/.test(obj.dict)) pages.push(obj);
  }
  const runs = [];
  for (const page of pages) {
    const fonts = pdfPageFonts(page.dict, objs);
    const streams = pdfPageStreams(page, objs);
    for (const stream of streams) {
    const tokens = pdfTokens(latin1(stream));
    let x = 0;
    let y = 0;
    let size = 12;
    let lead = 0;
    let font = null;
    let stack = [];
    let arr = null;
    // The page's own transform. Many generators draw a page upside down - a
    // flip of "-0.24" in d - so without this every row comes out in reverse
    // order, and the totals of a sheet read before its heading.
    let ctm = [1, 0, 0, 1, 0, 0];
    let saved = [];
    for (const tok of tokens) {
      if (tok.t !== 'op') {
        if (arr) arr.push(tok);
        else stack.push(tok);
        continue;
      }
      const v = tok.v;
      if (v === '[') {
        arr = [];
        continue;
      }
      if (v === ']') {
        stack.push({ t: 'arr', items: arr || [] });
        arr = null;
        continue;
      }
      if (v === '<<' || v === '>>' || v === 'BI' || v === 'ID' || v === 'EI') {
        stack = [];
        continue;
      }
      if (v === 'BT') {
        x = 0;
        y = 0;
        stack = [];
        continue;
      }
      if (v === 'q') {
        saved.push(ctm.slice());
        stack = [];
        continue;
      }
      if (v === 'Q') {
        ctm = saved.pop() || [1, 0, 0, 1, 0, 0];
        stack = [];
        continue;
      }
      if (v === 'cm') {
        const nums = stack.filter((t) => t.t === 'num').slice(-6);
        if (nums.length === 6) {
          const m = nums.map((t) => t.v);
          ctm = [
            ctm[0] * m[0] + ctm[2] * m[1],
            ctm[1] * m[0] + ctm[3] * m[1],
            ctm[0] * m[2] + ctm[2] * m[3],
            ctm[1] * m[2] + ctm[3] * m[3],
            ctm[0] * m[4] + ctm[2] * m[5] + ctm[4],
            ctm[1] * m[4] + ctm[3] * m[5] + ctm[5],
          ];
        }
        stack = [];
        continue;
      }
      if (v === 'Tf') {
        const name = stack[stack.length - 2];
        const sizeTok = stack[stack.length - 1];
        if (name && name.t === 'name') font = fonts.get(name.v) || null;
        if (sizeTok && sizeTok.t === 'num') size = sizeTok.v || size;
        stack = [];
        continue;
      }
      if (v === 'TL') {
        const t = stack[stack.length - 1];
        if (t && t.t === 'num') lead = t.v;
        stack = [];
        continue;
      }
      if (v === 'Td' || v === 'TD') {
        const tx = stack[stack.length - 2];
        const ty = stack[stack.length - 1];
        if (tx && ty && tx.t === 'num' && ty.t === 'num') {
          x += tx.v;
          y += ty.v;
          if (v === 'TD') lead = -ty.v;
        }
        stack = [];
        continue;
      }
      if (v === 'Tm') {
        const nums = stack.filter((t) => t.t === 'num');
        if (nums.length >= 6) {
          x = nums[4].v;
          y = nums[5].v;
        }
        stack = [];
        continue;
      }
      if (v === 'T*') {
        y -= lead || size * 1.2;
        stack = [];
        continue;
      }
      if (v === 'Tj' || v === "'" || v === '"') {
        if (v === "'" || v === '"') y -= lead || size * 1.2;
        const last = stack.filter((t) => t.t === 'str').pop();
        if (last) {
          const raw = pdfDecode(last.bytes, font).replace(/\s+/g, ' ');
          // A space is often its own string, drawn to move the pen on. Dropping
          // it with the trim is what welded "SOLAR SOLUTIONS" into one word.
          if (raw.trim()) runs.push(pdfSpot(x, y, size, ctm, raw.trim() + (/\s$/.test(raw) ? ' ' : ''), pdfAdvance(last.bytes, font)));
          else if (raw) runs.push(pdfSpot(x, y, size, ctm, ' '));
        }
        stack = [];
        continue;
      }
      if (v === 'TJ') {
        const arrTok = stack.filter((t) => t.t === 'arr').pop();
        if (arrTok) {
          let text = '';
          for (const item of arrTok.items) {
            if (item.t === 'str') text += pdfDecode(item.bytes, font);
            else if (item.t === 'num' && item.v < -180) text += ' ';
          }
          if (text.trim()) {
            let advance = 0;
            for (const item of arrTok.items) {
              if (item.t === 'str') advance += pdfAdvance(item.bytes, font);
            }
            runs.push(pdfSpot(x, y, size, ctm, text, advance));
          }
          else if (text) runs.push(pdfSpot(x, y, size, ctm, ' '));
        }
        stack = [];
        continue;
      }
      stack = [];
    }
    }
  }
  // Some generators stamp every glyph twice, a hair apart, which turned "Order"
  // into "OO rrddeer". Exact repeats are dropped; nothing is lost, because the
  // same glyph in the same place is the same glyph.
  const seen = new Set();
  return runs.filter((run) => {
    const key = `${Math.round(run.x * 10)}|${Math.round(run.y * 10)}|${run.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* Runs back into a grid: rows by baseline, columns by the left edge runs line
   up on down the page. This is the part that makes a printed sheet readable
   again instead of one long soup of words. */
function gridFromRuns(runs) {
  if (!runs.length) return [];
  const lines = [];
  for (const run of runs) {
    // Two texts two points apart are two lines, not one. At 0.32 of the font
    // size a line of terms and the line item it sat next to were welded
    // together glyph by glyph, which read as "2 S o Jularris Md ioc tdiou nle".
    const line = lines.find((l) => Math.abs(l.y - run.y) <= Math.max(1, run.size * 0.18));
    if (line) line.runs.push(run);
    else lines.push({ y: run.y, runs: [run] });
  }
  lines.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const line of lines) {
    line.runs.sort((a, b) => a.x - b.x);
    const cells = [];
    const starts = [];
    // A writer that draws each glyph as its own run (very common) gives us the
    // position of every letter, so a word gap can be measured instead of
    // guessed: the median step is the width of a letter, and a space is the one
    // step that is clearly wider. Without this, "Power" arrives as "Pow er"
    // and "Solar" as "Solar" glued to the word before it.
    let letterStep = 0;
    if (line.runs.length > 3 && line.runs.filter((r) => r.text.length <= 2).length > line.runs.length * 0.7) {
      const steps = [];
      for (let i = 1; i < line.runs.length; i++) {
        const step = line.runs[i].x - line.runs[i - 1].x;
        if (step > 0) steps.push(step);
      }
      steps.sort((a, b) => a - b);
      if (steps.length) letterStep = steps[Math.floor(steps.length / 2)];
    }
    let prev = null;
    let spaceAsked = false;
    for (const run of line.runs) {
      if (!run.text.trim()) {
        // A space the writer drew on purpose. It used to be appended and then
        // trimmed straight off again, which is what glued "SOLAR AND" into
        // "SOLARAND" and "SOLAR SOLUTIONS" into "SOLARSOLUTIONS".
        spaceAsked = true;
        continue;
      }
      // How far the pen actually travelled past the last glyph. When the font's
      // own widths are known this is a measurement; it is what tells "Bram" and
      // "hashakti" apart from "Bram hashakti" without a dictionary.
      const measured = prev && prev.adv > 0 ? run.x - (prev.x + prev.adv) : null;
      const rough = prev ? run.x - (prev.x + prev.text.length * prev.size * 0.5) : Infinity;
      // Two texts drawn on top of each other - a generated PDF sometimes stamps
      // one over the other - cannot be read as one word: interleaving their
      // letters gives "TotGalS (TaIfNte: r2 7taBxX)G". They start a new cell
      // instead, so both stay readable.
      const stacked = measured !== null && measured < -1.2;
      // A word further than about one glyph from the last one is a new cell; a
      // word that follows closely is the same cell, wrapped by the exporter.
      if (prev && rough < run.size * 0.9 && !stacked) {
        const step = run.x - prev.x;
        let spaced;
        if (spaceAsked) spaced = true;
        else if (measured !== null) spaced = measured > Math.max(0.5, run.size * 0.11);
        else if (letterStep) spaced = step > letterStep * 1.55;
        else spaced = rough > run.size * 0.14;
        // With no widths to measure by, the letters themselves are the last
        // signal: lower case then upper case is two words however tight the gap.
        if (!spaced && measured === null && /[a-z]$/.test(prev.text) && /^[A-Z]/.test(run.text)) spaced = true;
        const cellText = cells[cells.length - 1];
        cells[cells.length - 1] = spaced || /\s$/.test(prev.text)
          ? `${cellText.trimEnd()} ${run.text}`.trim()
          : `${cellText}${run.text}`;
      } else {
        cells.push(run.text);
        starts.push(Math.round(run.x));
      }
      spaceAsked = false;
      prev = run;
    }
    rows.push({ y: line.y, cells, starts });
  }
  return rows;
}

function pdfGrid(runs) {
  const rows = gridFromRuns(runs);
  if (!rows.length) return [];
  // Column edges: every distinct left edge, clustered so a two-point jitter does
  // not become two columns.
  const edges = [];
  for (const row of rows) {
    for (const x of row.starts) {
      const near = edges.find((e) => Math.abs(e - x) <= 14);
      if (!near) edges.push(x);
    }
  }
  edges.sort((a, b) => a - b);
  const grid = [];
  for (const row of rows) {
    const cells = [];
    // Re-cut the row against the global edges, so a cell that is missing in one
    // row does not shift the row to the left.
    let cursor = 0;
    for (let e = 0; e < edges.length; e++) {
      const from = edges[e];
      const to = e + 1 < edges.length ? edges[e + 1] : Infinity;
      const chunk = [];
      while (cursor < row.starts.length && row.starts[cursor] >= from && row.starts[cursor] < to) {
        chunk.push(row.cells[cursor]);
        cursor++;
      }
      cells.push(chunk.join(' '));
    }
    grid.push(cells);
  }
  return tidyGrid(grid);
}

async function tableFromPdf(bytes) {
  const { objs } = await pdfObjectStreams(bytes);
  const runs = pdfRuns(objs);
  const grid = pdfGrid(runs);
  const letters = grid.join(' ').replace(/\s/g, '').length;
  if (letters < 8) {
    throw new ImportError('This PDF has no text in it, so it is a scan or a photo. Those need OCR, which reads digits wrong. Send the Excel or CSV, or paste the rows.');
  }
  if (grid.length < 2) throw new ImportError('Only one line of text came out of this PDF, so there is no table to read. Send the sheet as Excel or CSV.');
  return { grid, kind: 'PDF' };
}

/* ── text: CSV, TSV, or plain lines ─────────────────────────────── */

function delimiterFor(text) {
  const sample = text.slice(0, 4000);
  const count = (ch) => (sample.match(new RegExp(`\\${ch}`, 'g')) || []).length;
  const tabs = count('\t');
  const commas = count(',');
  const semis = count(';');
  const pipes = count('|');
  if (tabs && tabs >= commas) return '\t';
  if (pipes > commas && pipes > semis) return '|';
  if (semis > commas) return ';';
  return ',';
}

async function tableFromText(bytes) {
  const text = decodeUtf8(bytes).replace(/^\uFEFF/, '');
  const control = (text.match(/[\u0000-\u0008\u000e-\u001f]/g) || []).length;
  if (control > text.length * 0.02) {
    throw new ImportError('This file is not text this reader can read. Send the Excel, PDF or Word file itself.');
  }
  const delim = delimiterFor(text);
  let grid = parseCsv(text, delim);
  if (grid.length < 2) {
    grid = tidyGrid(text.split(/\r?\n/).map((line) => splitLoose(line)));
  }
  if (grid.length < 2) throw new ImportError('Only one line found in this file.');
  const kind = delim === '\t' ? 'tab-separated text' : delim === ';' ? 'semicolon-separated text' : delim === '|' ? 'pipe-separated text' : 'CSV';
  return { grid: tidyGrid(grid), kind };
}

/* One entry point: name and bytes in, a grid of cells out. */
/* A picture has no text in it. Said plainly, because "this file is not text
   this reader can read" is true and useless when the file is a photograph. */
function imageKind(bytes) {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'JPEG photo';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'PNG image';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'GIF image';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bitmap image';
  if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) return 'TIFF scan';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'WebP image';
  const brand = latin1(b.subarray(4, 12));
  if (brand.startsWith('ftyphei') || brand.startsWith('ftypmif') || brand.startsWith('ftypavi')) return 'HEIC photo';
  return '';
}

async function readTable(name, bytes) {
  const ext = (String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const picture = imageKind(bytes);
  if (picture) {
    throw new ImportError(`${picture}: there is no text in a picture to read. That needs OCR, which misreads digits. Send the Excel, PDF or Word file, or paste the rows.`);
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const isPdf = latin1(bytes.subarray(0, 5)) === '%PDF-';
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isPdf) return tableFromPdf(bytes);
  if (isZip) {
    const zip = await readZip(bytes);
    if (zip.has('xl/workbook.xml')) return tableFromXlsx(bytes);
    if (zip.has('word/document.xml')) return tableFromDocx(bytes);
    if (ext === 'xlsx' || ext === 'xlsm') return tableFromXlsx(bytes);
    if (ext === 'docx') return tableFromDocx(bytes);
    throw new ImportError('This zip holds no sheet this reader understands. Send the Excel, PDF or Word file.');
  }
  if (isOle) {
    throw new ImportError(
      ext === 'xls'
        ? 'This is an old .xls workbook. Open it in Excel and Save As .xlsx, then drop it here.'
        : 'This is an old .doc file. Open it in Word and Save As .docx, then drop it here.');
  }
  if (ext === 'pdf') return tableFromPdf(bytes);
  return tableFromText(bytes);
}

/* ── a grid of cells into this book's columns ────────────────────
 * Every format ends up here. The header row is found by looking for the row
 * that names the most columns we know, not by trusting the first row: a printed
 * sheet has a title above the header, and a Word table has a blank line first.
 */

function mapHeaderRow(row, aliases) {
  const cells = row.map((c) => norm(c));
  const idx = {};
  for (const [field, list] of Object.entries(aliases)) {
    let at = cells.findIndex((c) => c && list.includes(c));
    if (at < 0) {
      at = cells.findIndex((c) => c.length >= 4 && list.some((a) => a.length >= 4 && c.includes(a)));
    }
    if (at >= 0) idx[field] = at;
  }
  return idx;
}

function findHeaderRow(grid, aliases, mustHave = 2) {
  let best = { at: -1, idx: {}, score: 0 };
  const upto = Math.min(grid.length, 25);
  for (let i = 0; i < upto; i++) {
    const idx = mapHeaderRow(grid[i], aliases);
    const score = Object.keys(idx).length;
    if (score > best.score) best = { at: i, idx, score };
  }
  if (best.score < mustHave) return { at: -1, idx: {}, score: best.score };
  return best;
}

const looksLikeTotal = (row) => {
  const first = String(row[0] || '').trim().toLowerCase();
  return /^(total|grand total|sum|sub ?total)\b/.test(first);
};

/* A row is a header only if it names a customer and at least one thing about
   the job itself. Somebody's terms and conditions say "Confirmation" and
   "Delivery" too, and matching those turned a page of fine print into six
   phantom orders. */
const headerLooksLikeOrders = (idx) => idx.customer !== undefined
  && (idx.project !== undefined || idx.kwp !== undefined || idx.mt !== undefined);

/** "Yes / Done / Ready / 1" is a ready drawing; anything else is not decided. */
function designReadyValue(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(yes|y|done|ready|available|1|true|haan|ha)$/.test(s)) return 'yes';
  if (/^(no|n|not|pending|tbd|0|false|nahi|nahin)$/.test(s)) return 'no';
  return '';
}

function ordersFromGrid(grid) {
  const found = findHeaderRow(grid, COLUMN_ALIASES, 2);
  if (found.at >= 0 && !headerLooksLikeOrders(found.idx)) {
    return { rows: [], header: { ...found, at: -1 }, grid, reason: 'no-orders' };
  }
  if (found.at < 0) {
    const seen = (grid[0] || []).filter(Boolean).slice(0, 8).join(', ');
    throw new ImportError(
      `Could not find a header row. I need columns like Customer, Project, kWp, MT, PO Date, Due Date. This file's first row says: ${seen || '(nothing)'}.`);
  }
  const idx = found.idx;
  const get = (row, field) => (idx[field] === undefined ? '' : String(row[idx[field]] ?? '').trim());
  const rows = [];
  for (const row of grid.slice(found.at + 1)) {
    if (!row.some((c) => String(c).trim())) continue;
    if (looksLikeTotal(row)) continue;
    const customer = get(row, 'customer');
    if (!customer) continue;
    // Fine print wraps into the first column of a printed page. A customer name
    // is short; a paragraph that happens to start in that column is not one.
    if (customer.length > 70 || /[:;]$/.test(customer)) continue;
    const num = (field) => {
      const raw = get(row, field);
      if (!raw) return null;
      const n = Number(raw.replace(/[^0-9.]/g, ''));
      return Number.isFinite(n) ? n : null;
    };
    const rawStructure = get(row, 'structure_type');
    rows.push({
      customer,
      project: get(row, 'project'),
      structure_type: structureType(rawStructure) || rawStructure,
      kwp: num('kwp'),
      mt: num('mt'),
      po_date: parseDate(get(row, 'po_date')),
      conf_date: parseDate(get(row, 'conf_date')),
      due_date: parseDate(get(row, 'due_date')),
      priority: get(row, 'priority') || 'Medium',
      sales_owner: get(row, 'sales_owner'),
      o_des: num('o_des'),
      o_pro: num('o_pro'),
      o_prd: num('o_prd'),
      remarks: get(row, 'remarks'),
      design_ready: designReadyValue(get(row, 'design_ready')),
      designers: get(row, 'designers'),
    });
  }
  return { rows, header: found, grid };
}

function dispatchesFromGrid(grid) {
  const found = findHeaderRow(grid, DISPATCH_ALIASES, 2);
  if (found.at < 0) {
    const seen = (grid[0] || []).filter(Boolean).slice(0, 8).join(', ');
    throw new ImportError(
      `Could not find a header row. I need columns like Order, Invoice, Qty. This file's first row says: ${seen || '(nothing)'}.`);
  }
  const idx = found.idx;
  const get = (row, field) => (idx[field] === undefined ? '' : String(row[idx[field]] ?? '').trim());
  const rows = [];
  for (const row of grid.slice(found.at + 1)) {
    if (!row.some((c) => String(c).trim())) continue;
    if (looksLikeTotal(row)) continue;
    const orderId = get(row, 'order_id').toUpperCase();
    const qtyRaw = get(row, 'qty');
    if (!orderId && !qtyRaw) continue;
    rows.push({
      order_id: orderId,
      invoice: get(row, 'invoice'),
      qty: qtyRaw ? Number(qtyRaw.replace(/[^0-9.]/g, '')) : null,
      batch: get(row, 'batch'),
      pdate: parseDate(get(row, 'pdate')),
      adate: parseDate(get(row, 'adate')),
      vehicle: get(row, 'vehicle'),
      transporter: get(row, 'transporter'),
      eway: get(row, 'eway'),
      lr: get(row, 'lr'),
      remarks: get(row, 'remarks'),
    });
  }
  return { rows, header: found, grid };
}

/* ── the drop box, the ring, and the preview ─────────────────────
 * Nothing is imported until the person has seen what was read. The ring is the
 * honest part: reading a 30-row PDF of a printed sheet takes a moment, and a
 * button that just sits there looks broken.
 */

function importBoxHtml(id) {
  return `
    <div class="imp-box" id="${id}Box" role="button" tabindex="0" aria-label="Choose a file to import">
      <span class="imp-ico">${icon('upload')}</span>
      <strong>Drop a file here, or click to choose</strong>
      <small>Excel .xlsx, Word .docx, PDF, CSV or plain text - read on your own machine</small>
      <input type="file" id="${id}File" accept="${IMPORT_ACCEPT}" hidden />
    </div>
    <div class="imp-scan" id="${id}Scan" hidden>
      <div class="imp-scan-top">
        <span class="imp-ring" aria-hidden="true"></span>
        <span class="imp-scan-file" id="${id}ScanFile"></span>
      </div>
      <span class="imp-bar"><i id="${id}Bar"></i></span>
      <p class="imp-step" id="${id}Step"></p>
    </div>
    <div class="imp-done" id="${id}Done" hidden></div>`;
}

/* The order import is a three-step dialog: scan, review, done. The dispatch
 * import keeps the simpler box above - its rows have no missing-parameter
 * questions, and two different shapes for one job would be a lie. */
function orderImportBoxHtml(id) {
  return `
    <div class="imp-wizard" id="${id}Wizard">
      <div class="imp-pane imp-pane-scan" id="${id}PaneScan">
        <div class="imp-box imp-upload" id="${id}Box" role="button" tabindex="0" aria-label="Choose a file to import">
          <span class="imp-ico">${icon('upload')}</span>
          <strong>Upload PDF, Excel, or Word file</strong>
          <small>Drag &amp; drop here or click to browse (.pdf, .xlsx, .docx)</small>
          <span class="imp-formats"><i>PDF</i><i>XLSX</i><i>DOCX</i><i>CSV</i></span>
          <input type="file" id="${id}File" accept="${IMPORT_ACCEPT}" hidden />
        </div>
        <div class="imp-scan imp-scan-stage" id="${id}Scan" hidden>
          <div class="imp-dial-wrap">
            <svg class="imp-dial" viewBox="0 0 128 128" role="img" aria-label="Document match">
              <circle class="imp-dial-track" cx="64" cy="64" r="54"></circle>
              <circle class="imp-dial-arc" id="${id}Arc" cx="64" cy="64" r="54"
                stroke-dasharray="339.3" stroke-dashoffset="339.3"></circle>
            </svg>
            <div class="imp-dial-txt"><b id="${id}Pct">0%</b><span>Matched</span></div>
          </div>
          <p class="imp-dial-count" id="${id}Count">Reading the document...</p>
          <div class="imp-scan-top">
            <span class="imp-ring" aria-hidden="true"></span>
            <span class="imp-scan-file" id="${id}ScanFile"></span>
          </div>
          <div class="imp-chips-head" id="${id}ChipsHead" hidden>
            <span>Parameters extracted</span><b id="${id}ChipsLeft"></b>
          </div>
          <div class="imp-chips" id="${id}Chips"></div>
          <span class="imp-bar"><i id="${id}Bar"></i></span>
          <p class="imp-step" id="${id}Step"></p>
        </div>
        <div class="imp-done" id="${id}Done" hidden></div>
      </div>
      <div class="imp-success" id="${id}Success" hidden></div>
    </div>`;
}

function wireImportBox(id, onFile) {
  const box = $('#' + id + 'Box');
  const input = $('#' + id + 'File');
  if (!box || !input) return;
  box.addEventListener('click', () => input.click());
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  for (const ev of ['dragenter', 'dragover']) {
    box.addEventListener(ev, (e) => {
      e.preventDefault();
      box.classList.add('over');
    });
  }
  for (const ev of ['dragleave', 'dragend']) box.addEventListener(ev, () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) onFile(file);
  });
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (file) onFile(file);
  });
  // A file dropped a few pixels outside the dashed box was the browser's, not
  // ours: it navigated away to the PDF and the dialog was gone. Inside the
  // dialog, every drop belongs to the box.
  const panel = box.closest('.modal') || box.closest('#modal');
  if (!panel) return;
  const take = (e) => {
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) onFile(file);
  };
  panel.addEventListener('dragover', (e) => {
    e.preventDefault();
    box.classList.add('over');
  });
  panel.addEventListener('dragleave', () => box.classList.remove('over'));
  panel.addEventListener('drop', (e) => {
    box.classList.remove('over');
    take(e);
  });
}

async function readIntoBox(id, file, build, opts = {}) {
  const box = $('#' + id + 'Box');
  const scan = $('#' + id + 'Scan');
  const ring = scan ? $('.imp-ring', scan) : null;
  const bar = $('#' + id + 'Bar');
  const name = $('#' + id + 'ScanFile');
  const step = $('#' + id + 'Step');
  const done = $('#' + id + 'Done');
  const pct = $('#' + id + 'Pct');
  const arc = $('#' + id + 'Arc');
  const count = $('#' + id + 'Count');
  const chips = $('#' + id + 'Chips');
  const head = $('#' + id + 'ChipsHead');
  const left = $('#' + id + 'ChipsLeft');
  const setDial = (percent) => {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    if (pct) pct.textContent = `${p}%`;
    if (arc) arc.style.strokeDashoffset = String(339.3 - (339.3 * p) / 100);
  };
  if (!step || !done) return null;
  const started = Date.now();
  // The bar is the file being read; the ring is the match. Keeping them apart is
  // what stops the ring from running ahead of the score and dropping back.
  const say = async (text, percent) => {
    step.className = 'imp-step';
    step.textContent = text;
    if (bar) bar.style.width = `${percent}%`;
    await nextFrame();
  };
  box.classList.add('busy');
  if (box.classList.contains('imp-upload')) box.hidden = true;
  if (scan) scan.hidden = false;
  if (ring) ring.hidden = false;
  if (name) name.textContent = file.name;
  if (bar) bar.style.width = '8%';
  if (count) count.textContent = 'Reading the document...';
  if (chips) chips.innerHTML = '';
  if (head) head.hidden = true;
  if (left) left.textContent = '';
  setDial(0);
  done.hidden = true;
  try {
    if (file.size > 25 * 1024 * 1024) throw new ImportError('That file is over 25 MB, which is not a sheet. Send the order sheet itself.');
    await say('Reading the file', 18);
    const bytes = new Uint8Array(await file.arrayBuffer());
    await say('Working out what kind of file this is', 34);
    const parsed = await readTable(file.name, bytes);
    await say('Finding the customer, the dates and the line items', 62);
    const built = build(parsed, file);
    await say('Checking the eleven fields an order needs', 92);
    if (built.match && built.match.checks && chips) {
      // Eleven points, one at a time, each one a field the reader looked for.
      await revealImportChecks(built.match, {
        setDial, chips, head, left, count, step,
      });
    } else if (built.match && count) {
      count.textContent = `${built.match.found} of ${built.match.total} fields found`;
    } else {
      setDial(100);
    }
    // A read that finishes in 30ms looks like nothing happened. Give the panel a
    // moment on screen so the person sees what was read and from where - and no
    // more than that, because the review is what they are waiting for.
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((r) => setTimeout(r, 400 - elapsed));
    if (bar) bar.style.width = '100%';
    done.innerHTML = built.html;
    if (opts.holdScan) {
      // The card does not walk off on its own: the eleven points are the thing
      // worth reading, and a panel that leaves in a second takes them with it.
      // It stays put, with a light Next that counts its own five seconds.
      done.hidden = true;
      if (scan) scan.hidden = false;
      if (step) step.textContent = `All ${built.match ? built.match.total : 11} fields checked`;
    } else {
      done.hidden = false;
      if (scan) scan.hidden = true;
    }
    return built;
  } catch (err) {
    const message = err instanceof ImportError ? err.message : 'That file could not be read. Send it as Excel, PDF, Word or CSV.';
    if (scan) scan.classList.add('bad');
    if (bar) bar.style.width = '100%';
    setDial(100);
    step.className = 'imp-step bad';
    step.innerHTML = `<span class="imp-bad">${esc(message)}</span>`;
    if (!(err instanceof ImportError)) console.warn('import read failed', err);
    return null;
  } finally {
    box.classList.remove('busy');
    if (ring) ring.hidden = true;
  }
}

/* ── what the file did not say, asked instead of guessed ─────────
 * An order confirmation is not an order sheet: it has a buyer block, an OC
 * number, a dispatch date and a line item table, and none of them are columns.
 * Guessing a kWp out of a document that also prints tax amounts is how a wrong
 * order gets into the book. So the reader takes what it is sure of, shows it,
 * and asks for the rest - with Skip allowed for anything the person does not
 * know yet.
 */

/* A PDF that draws every glyph on its own leaves a space after some capitals:
   "B ram hashakti" for "Bramhashakti". The pattern has to be applied until it
   stops changing, because one pass cannot see the second half of a word whose
   letters were each their own run. */
const tidyWords = (text) => {
  let out = String(text || '').replace(/\s+/g, ' ').replace(/([A-Za-z])&/g, '$1 &').trim();
  for (let i = 0; i < 4; i++) {
    const next = out.replace(/([A-Z])\s(?=[a-z])/g, '$1');
    if (next === out) break;
    out = next;
  }
  return out.trim();
};

/* A file name is a hint, not a fact: "AMBIENCE SOLAR SOLUTIONS" is a company
   whose name is written in capitals, so only words with no capital at all are
   tidied. Anything already cased is left exactly as the owner wrote it. */
const titleCase = (text) => tidyWords(text)
  .split(' ')
  .map((w) => (w.length > 2 && w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w))
  .join(' ');

function buyerFromGrid(grid) {
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  for (let r = 0; r < clean.length; r++) {
    const row = clean[r];
    for (let c = 0; c < row.length; c++) {
      const squashed = String(row[c] || '').replace(/\s+/g, '').toLowerCase();
      if (!squashed.includes('buyer') || !squashed.includes('name')) continue;
      const parts = [];
      for (let k = r + 1; k < Math.min(clean.length, r + 9); k++) {
        const cell = String((clean[k] || [])[c] || '').trim();
        if (!cell) continue;
        // The name is one or two short lines. The address starts with a plot
        // number, a survey number with a comma, or simply keeps going; the tax
        // block starts with GSTIN. Any of those ends the name.
        if (/gstin|place of supply|state code|pin ?code|india\s*-\s*\d/i.test(cell)) break;
        if (/^\d/.test(cell)) break;
        if (/\d/.test(cell) && /[,/]/.test(cell)) break;
        if (cell.split(/\s+/).filter(Boolean).length > 6) break;
        parts.push(cell);
        if (parts.join(' ').split(/\s+/).filter(Boolean).length >= 8) break;
      }
      const name = tidyWords(parts.join(' '));
      if (name.length >= 3 && name.length <= 60 && /[a-z]/i.test(name)) return name;
    }
  }
  return '';
}

function suggestOrder(grid, fileName) {
  // Every cell is cleaned of the stray spaces a glyph-by-glyph PDF leaves
  // behind ("B ram hashakti"), so labels can be found by their words.
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  const rowsText = clean.map((row) => row.filter(Boolean).join(' | '));
  const flat = rowsText.join(' \n ');
  const dateIn = (text) => {
    const m = /(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}-\d{2}-\d{2})/.exec(text || '');
    return m ? parseDate(m[1]) : null;
  };
  const after = (label) => {
    const row = rowsText.find((r) => label.test(r));
    return row ? dateIn(row) : null;
  };
  const out = {
    customer: buyerFromGrid(grid),
    project: '',
    structure_type: '',
    kwp: null,
    mt: null,
    po_date: after(/OC\s*Date/i) || after(/\bPO\s*Date\b/i) || after(/Order\s*Date/i),
    // The file prints the date the material goes out under Delivery/Dispatch.
    // That is the confirmation date the plant plans from - not a second date to
    // read, and not the customer's due date.
    conf_date: after(/Delivery\s*\/?\s*Dispatch/i) || after(/Dispatch\s*Date/i) || after(/Delivery\s*Date/i)
      || after(/Confirmation\s*Date/i) || after(/Confirmed\s*(?:on|Date)/i),
    // Customer due date is the office's promise, not the vendor's words: it is
    // never read out of the file and always typed by hand on the review card.
    due_date: null,
    priority: '',
    sales_owner: '',
    o_des: null,
    o_pro: null,
    o_prd: null,
    remarks: '',
    ref: '',
    taxable: null,
    from: [],
  };
  // The vendor's own number: "OC /26-27/231" on the confirmation, sometimes as
  // its own cell under a label. It is taken as printed - one space around the
  // slash tidied up, nothing else - because the office quotes it back to the
  // customer and the plant writes it on the file.
  out.ref = readOcNumber(rowsText);
  const fileDate = (/(\d{4}-\d{2}-\d{2})/.exec(String(fileName || '')) || [])[1];
  if (!out.po_date && fileDate) out.po_date = parseDate(fileDate);
  // The same fields a person would look for on the page, each read only where
  // the document names it. A missing value stays missing and is asked for later.
  // "Solar Modules Mounting Structure" is the long name an OC prints for MMS,
  // so the shared reader reduces it to the value the order book uses.
  out.structure_type = structureType(flat);
  const priorityRow = rowsText.find((r) => /\bpriority\b/i.test(r));
  if (priorityRow) {
    const hit = /\bpriority\b\s*[:\-]?\s*(low|medium|high|urgent|critical)\b/i.exec(priorityRow);
    if (hit) out.priority = titleCase(hit[1].toLowerCase());
  }
  const salesRow = rowsText.find((r) => /sales\s*(?:owner|person|executive|manager|representative|rep)\b/i.test(r));
  if (salesRow) {
    const hit = /sales\s*(?:owner|person|executive|manager|representative|rep)\b\s*[:\-]?\s*([A-Za-z][A-Za-z .'&-]{1,48})/i.exec(salesRow);
    if (hit) out.sales_owner = tidyWords(hit[1].replace(/\s*\|.*$/, '')).slice(0, 60);
  }
  // The money line. An order confirmation prints its taxable amount, and that
  // number is the order's value - the plant should not have to price it again
  // by hand. Read only where the document labels it; a rate per MT is derived
  // once the quantity is known, because that is the unit the order book stores.
  const moneyIn = (text) => {
    const clean = String(text || '').replace(/[^\d.,%\u20b9A-Za-z ]/g, ' ');
    // A figure followed by a percent sign is a rate of tax, not the amount.
    const hit = /(\d[\d,]*(?:\.\d{1,2})?)(?!\s*%)/i.exec(clean);
    const num = hit ? numberFrom(hit[1]) : null;
    return num && num >= 100 ? num : null;
  };
  // The money line, in the shapes an Indian OC actually prints it:
  // "Taxable Amount 5,62,000.00", "Total Taxable Value: 5,62,000", or the label
  // on one line with the figure on the next.
  const label = /(?:taxable|assessable)\s*(?:amount|value)?|total\s*(?:taxable\s*)?(?:amount|value)|invoice\s*value|basic\s*(?:amount|value)/i;
  const moneyRow = rowsText.findIndex((r) => label.test(r));
  if (moneyRow >= 0) {
    const row = String(rowsText[moneyRow] || '');
    const after = row.replace(new RegExp('^.*?' + label.source, 'i'), '');
    const num = moneyIn(after) || moneyIn(row);
    if (num) out.taxable = num;
    else if (rowsText[moneyRow + 1]) {
      const next = moneyIn(rowsText[moneyRow + 1]);
      if (next) out.taxable = next;
    }
  }
  const daysFor = (word) => {
    const row = rowsText.find((r) => new RegExp(`${word}\\s*(?:days?)?`, 'i').test(r));
    if (!row) return null;
    const hit = new RegExp(`${word}\\s*(?:days?)?\\s*[:\\-]?\\s*(\\d{1,3})`, 'i').exec(row);
    if (hit) return Number(hit[1]);
    const any = /(\d{1,3})\s*(?:days?|d)\b/i.exec(row);
    return any ? Number(any[1]) : null;
  };
  out.o_des = daysFor('design');
  out.o_pro = daysFor('procurement');
  out.o_prd = daysFor('production');
  const remarkRow = rowsText.find((r) => /\bremarks?\b|\bnotes?\b/i.test(r));
  if (remarkRow) {
    const hit = /\b(?:remarks?|notes?)\b\s*[:\-]\s*(.{1,160})/i.exec(remarkRow);
    if (hit) out.remarks = tidyWords(hit[1].replace(/\s*\|.*$/, '')).slice(0, 160);
  }
  // Numbers, only where the document itself names the unit.
  const kwp = /(\d+(?:\.\d+)?)\s*k\s*w\s*p/i.exec(flat);
  if (kwp) out.kwp = Number(kwp[1]);
  const mt = /(\d+(?:\.\d+)?)\s*m\s*t\b/i.exec(flat);
  if (mt) out.mt = Number(mt[1]);
  // The first line item is the job in most OCs.
  const headAt = clean.findIndex((row) => row.some((c) => /description/i.test(String(c || ''))));
  if (headAt >= 0) {
    // A line item row is the first row under that header that carries numbers as
    // well as words: quantity, rate, amount. The fine print has words only.
    for (let r = headAt + 1; r < Math.min(clean.length, headAt + 8); r++) {
      const row = clean[r] || [];
      const numeric = row.filter((c) => /^[\d.,%\s]+$/.test(String(c || '')) && String(c || '').trim()).length;
      if (numeric < 2) continue;
      const cell = row
        .slice(1)
        .map((c) => String(c || '').trim())
        .find((c) => c.length > 6 && !/^[\d.,%]+$/.test(c) && /[a-z]/i.test(c));
      if (cell) out.project = cell.slice(0, 90);
      break;
    }
  }
  // A file named after the customer is the commonest hint there is - but only
  // when the document has something order-like in it. A TDS certificate called
  // "TDS_Abhay tiwari" is not an order from Mr Tiwari, and pre-filling a wrong
  // customer is worse than pre-filling nothing.
  // A date the vendor printed is the signal that this file is an order at all.
  // `conf_date` belongs in this list now that the dispatch date lands there and
  // the customer due date is never guessed.
  const documentSignals = Boolean(out.po_date || out.conf_date || out.due_date || out.kwp || out.mt
    || out.project || out.ref || out.taxable);
  let fromName = '';
  if (documentSignals) {
    const base = String(fileName || '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/order\s*confirmation/gi, ' ')
      .replace(/^(tds|invoice|receipt|challan|quotation|quote|grn|payment|statement|report|scan)\b/i, ' ')
      .replace(/\boc\b|\bpo\b/gi, ' ')
      .replace(/[\d_./-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (base.length >= 3 && !/^(orders?|import|sheet|scan|document)$/i.test(base)) fromName = titleCase(base);
  }
  // Two candidates, and the one with real word breaks wins: a buyer block that
  // came out glued together ("AMBIENCESOLARSOLUTIONS") is the PDF's fault, while
  // the same company written across a file name has its spaces intact.
  const spaces = (text) => (String(text).match(/ /g) || []).length;
  if (fromName && (!out.customer || spaces(fromName) > spaces(out.customer))) out.customer = fromName;
  if (out.customer) out.from.push('customer');
  if (out.project) out.from.push('item');
  if (out.structure_type) out.from.push('structure');
  if (out.po_date) out.from.push('OC date');
  if (out.conf_date) out.from.push('confirmation date');
  if (out.due_date) out.from.push('dispatch date');
  if (out.kwp) out.from.push('kWp');
  if (out.mt) out.from.push('MT');
  if (out.priority) out.from.push('priority');
  if (out.sales_owner) out.from.push('sales owner');
  if (out.o_des || out.o_pro || out.o_prd) out.from.push('delivery plan');
  if (out.remarks) out.from.push('remarks');
  if (out.taxable) out.from.push('taxable amount');
  return out;
}

/* The eleven things an order sheet carries, and the names the office uses for
 * them. The template CSV has these columns; a document may have only some, and
 * the ones it has are shown back before anything is saved. */
const IMPORT_PARAMS = [
  { key: 'customer', label: 'Customer', type: 'text', hint: 'The name this order is filed under', ask: ['customer'] },
  { key: 'project', label: 'Project', type: 'text', hint: 'Site or job name', ask: ['project'] },
  { key: 'structure_type', label: 'Structure type', type: 'text', hint: 'MMS, RCC or rooftop', ask: ['structure_type'] },
  { key: 'capacity', label: 'Quantity (MT)', type: 'capacity', ask: ['kwp', 'mt'] },
  { key: 'po_date', label: 'PO date', type: 'date', ask: ['po_date'] },
  { key: 'conf_date', label: 'Confirmation date', type: 'date', ask: ['conf_date'] },
  { key: 'due_date', label: 'Customer due date', type: 'date', hint: 'The date we promised the customer', ask: ['due_date'] },
  { key: 'priority', label: 'Priority', type: 'select', ask: ['priority'], options: ['Low', 'Medium', 'High', 'Urgent'] },
  { key: 'sales_owner', label: 'Sales owner', type: 'text', hint: 'e.g. Suraj Chaudhari', ask: ['sales_owner'] },
  { key: 'plan', label: 'Delivery plan', type: 'plan', ask: ['o_des', 'o_pro', 'o_prd'] },
  { key: 'remarks', label: 'Remarks', type: 'text', hint: 'Anything the team should know', ask: ['remarks'] },
];

const hasValue = (value) => value !== null && value !== undefined && String(value).trim() !== '';

/* Every field an order row carries. Used when a file's guess should fill the
 * gaps in its rows, and when a person's answers fill the gaps before saving. */
const ORDER_FILL_KEYS = ['customer', 'project', 'structure_type', 'kwp', 'mt', 'po_date',
  'conf_date', 'due_date', 'priority', 'sales_owner', 'o_des', 'o_pro', 'o_prd', 'remarks',
  'rate', 'gst', 'taxable', 'ref'];

/* A parameter counts as found when the row holds it. Size is one idea: kWp for a
 * roof, MT for material - a document that gives either has answered it. */
function paramValue(row, param) {
  if (!row) return '';
  if (param.key === 'capacity') {
    // MT is the number the plant plans in, so MT is what answers this - and
    // only MT. A file that gave only kWp still asks, with the kWp already in
    // the box next to it. Before this, a 500 kWp line counted as "size found"
    // and the quantity arrived empty with no way to type it in.
    return hasValue(row.mt) ? `${row.mt} MT` : '';
  }
  if (param.key === 'plan') {
    const parts = [];
    if (hasValue(row.o_des)) parts.push(`Design ${row.o_des}d`);
    if (hasValue(row.o_pro)) parts.push(`Procurement ${row.o_pro}d`);
    if (hasValue(row.o_prd)) parts.push(`Production ${row.o_prd}d`);
    return parts.join(' · ');
  }
  const value = hasValue(row[param.key]) ? String(row[param.key]) : '';
  if (param.type === 'date' && value) return repDate(value);
  return value;
}

/* What the file gave us, out of the eleven. The percentage on the ring and the
 * badge in step two are the same number, so they can never disagree. */
function importScore(rows) {
  const first = rows && rows[0] ? rows[0] : {};
  const found = IMPORT_PARAMS.filter((param) => paramValue(first, param));
  return {
    found,
    missing: IMPORT_PARAMS.filter((param) => !paramValue(first, param)),
    percent: Math.round((found.length / IMPORT_PARAMS.length) * 100),
    total: IMPORT_PARAMS.length,
    // The eleven, in the order the office reads an order. The scan walks this
    // list one at a time, so the ring climbs a point per field instead of
    // landing on the total in one jump.
    checks: IMPORT_PARAMS.map((param) => ({ label: param.label, found: found.includes(param) })),
  };
}

/* One parameter as the scan shows it: a tick on green when the file answered it,
 * an amber mark when it did not. Both stay on the screen - a list of only the
 * wins is a receipt, not a report, and the whole point of the scan is to say
 * what the file did not have before anyone saves it. */
function importChipHtml(label, found) {
  return `<span class="imp-chip ${found ? 'ok' : 'miss'}"><i>${found ? '&#10003;' : '!'}</i>${esc(label)}</span>`;
}

/* The walk itself. Each step is a real field the reader looked for: found fields
 * turn the ring by one eleventh, missing ones are marked and leave it alone, so
 * the figure that ends up on screen is the figure the file earned - it never
 * walks backwards, which is what a reading bar that reached 88% and then fell
 * to 60% used to do.
 *
 * The whole walk is budgeted, not fixed: eleven points get at most 2.6s together,
 * because the review is what the person is waiting for, not the animation. */
const IMPORT_REVEAL_BUDGET_MS = 1200;

async function revealImportChecks(match, ui) {
  const checks = (match && match.checks) || [];
  if (!checks.length) return;
  const total = match.total || checks.length;
  const step = Math.min(140, Math.floor(IMPORT_REVEAL_BUDGET_MS / checks.length));
  let found = 0;
  if (ui.head) ui.head.hidden = false;
  if (ui.chips) ui.chips.innerHTML = '';
  for (const check of checks) {
    if (check.found) found += 1;
    if (ui.chips) ui.chips.insertAdjacentHTML('beforeend', importChipHtml(check.label, check.found));
    if (ui.left) ui.left.textContent = `${found} of ${total}`;
    if (ui.count) ui.count.textContent = `${found} of ${total} fields found`;
    if (ui.step) ui.step.textContent = check.found ? `Found: ${check.label}` : `Not in this file: ${check.label}`;
    if (ui.setDial && found) ui.setDial((found / total) * 100);
    if (step) await new Promise((r) => setTimeout(r, step));
  }
  if (ui.setDial) ui.setDial(match.percent);
}

/* What is genuinely missing from the rows about to be imported. A parameter is
 * asked for only when every row is missing it; one row that has a value is
 * enough to answer it for the batch. */
function askWhich(rows) {
  return IMPORT_PARAMS
    .filter((param) => (param.key === 'capacity'
      ? rows.every((row) => !hasValue(row.mt))
      : rows.every((row) => !paramValue(row, param))))
    .map((param) => param.key);
}

function askInputHtml(key, type, value, hint) {
  const attrs = type === 'number' ? 'step="0.01" min="0" inputmode="decimal"' : '';
  return `<input name="ask_${key}" type="${type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}"
    value="${esc(value)}" ${attrs} placeholder="${hint ? esc(hint) : 'Leave empty to skip'}" />`;
}

/* The block that asks. Every field can be skipped; the note says so, so nobody
 * sits waiting for a value they do not have. */
function askFieldsHtml(suggest, which, mode) {
  const params = IMPORT_PARAMS.filter((param) => which.includes(param.key));
  if (!params.length) return '';
  const rows = params.map((param) => {
    const value = paramValue(suggest, param);
    let body = '';
    if (param.type === 'capacity') {
      body = `<div class="imp-miss-two">
        <label><span>kWp</span>${askInputHtml('kwp', 'number', suggest && suggest.kwp, 'e.g. 500')}</label>
        <label><span>MT</span>${askInputHtml('mt', 'number', suggest && suggest.mt, 'e.g. 12.5')}</label>
      </div>`;
    } else if (param.type === 'plan') {
      // The boxes show what Settings is set to, greyed, so the person can see the
      // days this order will actually run on - and type a number only when this
      // order is different. Before, three empty boxes asked a question the
      // software already knew the answer to.
      const dur = (S.d && S.d.settings && S.d.settings.dur) || {};
      const cap = Number((S.d && S.d.settings && S.d.settings.cap) || 0);
      const mt = Number((suggest && suggest.mt) || 0);
      const autoPro = cap > 0 && mt > 0 ? Math.ceil(mt / cap) : null;
      const planBox = (name, label, value, fallback, hint) => `<label><span>${label}</span>
        <input name="ask_${name}" type="number" step="1" min="0" inputmode="numeric"
          value="${value === null || value === undefined ? '' : esc(value)}"
          placeholder="${fallback === null || fallback === undefined ? esc(hint) : esc(fallback)}" />
        <i class="imp-plan-note">${fallback === null || fallback === undefined ? '' : `set: ${esc(fallback)}d`}</i></label>`;
      body = `<div class="imp-miss-three">
        ${planBox('o_des', 'Design', suggest && suggest.o_des, dur.des, 'auto')}
        ${planBox('o_pro', 'Procurement', suggest && suggest.o_pro, dur.pro, 'auto')}
        ${planBox('o_prd', 'Production', suggest && suggest.o_prd, autoPro, 'auto')}
      </div>`;
    } else if (param.type === 'select') {
      body = `<select name="ask_${param.ask[0]}">
        <option value="">Select priority...</option>
        ${param.options.map((opt) => `<option value="${opt}" ${value === opt ? 'selected' : ''}>${opt}</option>`).join('')}
      </select>`;
    } else if (param.key === 'sales_owner') {
      // The same names the order form offers - Sales first, management after,
      // and still free text for anyone whose account is not on the list yet.
      body = `<input name="ask_sales_owner" type="text" list="impOwnerList" autocomplete="off"
        value="${esc(value)}" placeholder="Start typing a name" />
        <datalist id="impOwnerList">${orderOwnerNames().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
    } else {
      body = askInputHtml(param.ask[0], param.type, value, param.hint);
    }
    return `<div class="imp-miss-row" data-param="${param.key}">
      <div class="imp-miss-head">
        <span>${esc(param.label)}${value ? ' <i class="imp-sug">from the file</i>' : ''}</span>
        <button type="button" class="imp-skip" data-imp-skip>Skip</button>
      </div>
      ${body}
    </div>`;
  }).join('');
  return `<div class="imp-panel warn">
    <p class="imp-panel-cap">${mode === 'manual'
      ? 'Order details - fill or skip'
      : `Missing parameters (${params.length}) - fill or skip`}</p>
    <div class="imp-ask-grid">${rows}</div>
  </div>`;
}

/* Reading one field off the form, as the type the order book stores. */
function readNumber(raw) {
  const num = Number(String(raw || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(num) ? num : null;
}

const IMPORT_NUMBER_KEYS = ['kwp', 'mt', 'o_des', 'o_pro', 'o_prd'];
const IMPORT_DATE_KEYS = ['po_date', 'conf_date', 'due_date'];

function askValues(data, keys) {
  const out = {};
  for (const key of keys) {
    const raw = String(data['ask_' + key] ?? '').trim();
    if (!raw) continue;
    if (IMPORT_NUMBER_KEYS.includes(key)) out[key] = readNumber(raw);
    else if (IMPORT_DATE_KEYS.includes(key)) out[key] = parseDate(raw);
    else out[key] = tidyWords(raw);
  }
  return out;
}

function blankOrder(fill) {
  return {
    customer: fill.customer || '',
    project: fill.project || '',
    structure_type: fill.structure_type || '',
    kwp: fill.kwp === undefined ? null : fill.kwp,
    mt: fill.mt === undefined ? null : fill.mt,
    po_date: fill.po_date || null,
    conf_date: fill.conf_date || null,
    due_date: fill.due_date || null,
    priority: fill.priority || '',
    sales_owner: fill.sales_owner || '',
    o_des: fill.o_des === undefined ? null : fill.o_des,
    o_pro: fill.o_pro === undefined ? null : fill.o_pro,
    o_prd: fill.o_prd === undefined ? null : fill.o_prd,
    remarks: fill.remarks || '',
    // The money the file printed. `rate` is what the order book stores; the
    // taxable amount rides along only long enough to work that rate out.
    rate: fill.rate === undefined ? null : fill.rate,
    gst: fill.gst === undefined ? null : fill.gst,
    taxable: fill.taxable === undefined ? null : fill.taxable,
    // The vendor's OC / PO number, printed on the order confirmation.
    ref: fill.ref || '',
  };
}

/* ── reading an OC the way a person reads it ─────────────────────
 * An order confirmation is prose, not a table: a buyer block, an OC number, a
 * dispatch date, then line items that read "1 Solar Modules Mounting | 730890 |
 * 30.00KW | 6,800.00". The number that matters is the one with a unit stuck to
 * it: KW is capacity, Kg and MT are material. So the document is read for those
 * units, the quantities are added up, and only what is genuinely absent is
 * ever asked for.
 */

const QTY_UNITS = 'kwp|kw|mwp|mt|m ?ton|ton|kg|nos?|no\\.';
const qtyPattern = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${QTY_UNITS})\\b`, 'i');

function numberFrom(text) {
  const clean = String(text || '').replace(/,/g, '');
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

/* Each line item in one pass: quantity, unit, and the words that name it. */
function itemLines(clean) {
  const lines = [];
  for (const row of clean) {
    const joined = row.filter(Boolean).join(' | ');
    if (!joined) continue;
    // A rate of "6,800.00" has no unit, so it cannot be mistaken for a quantity.
    const hit = qtyPattern.exec(joined);
    if (!hit) continue;
    const qty = numberFrom(hit[1]);
    if (qty === null) continue;
    const unit = hit[2].toLowerCase().replace(/[. ]/g, '');
    if (unit.startsWith('no')) continue;             // a count, not a size
    let desc = '';
    for (const cell of row) {
      const text = String(cell || '').trim();
      if (!text) continue;
      if (qtyPattern.test(text)) break;              // the quantity ends the name
      if (text.includes('\u20b9') || !/[A-Za-z]/.test(text)) continue; // money, HSN, tax
      desc = desc ? `${desc} ${text}` : text;
    }
    desc = desc.replace(/^\d+\s*/, '').trim();
    lines.push({ qty, unit, desc: tidyWords(desc).slice(0, 90) });
  }
  return lines;
}

/* The long name an order confirmation prints for a structure, reduced to the
 * short values the order book uses. Anything it does not recognise is left as
 * the person typed it. */
const STRUCTURE_FORMS = [
  [/\b(?:solar\s+)?(?:modules?\s+)?mounting\s+(?:structure|system)\b/i, 'MMS'],
  [/\bsolar\s+(?:modules?\s+)?mounting\b/i, 'MMS'],
  [/\bmodules?\s+mounting\b/i, 'MMS'],
  [/\bMMS\b/i, 'MMS'],
  [/\bRCC\b/i, 'RCC'],
  [/\bground\s*mount(?:ed)?\b/i, 'Ground mount'],
  [/\belevated\b/i, 'Elevated'],
  [/\brooftop\b/i, 'Rooftop'],
  [/\bcarport\b/i, 'Carport'],
  [/\bcanopy\b/i, 'Canopy'],
];

function structureType(text) {
  const hit = STRUCTURE_FORMS.find(([pattern]) => pattern.test(String(text || '')));
  return hit ? hit[1] : '';
}

/* What an OC actually says, with nothing invented: every value either came out
   of the document or is missing on purpose. */
/* The OC / PO number off a page, verbatim.
 *
 * "Order Confirmation | OC /26-27/221 | 2026-11-17" carries the number in the
 * middle cell; a labelled table carries it in the cell after "OC Number". Both
 * are read, and the prefix is kept, because "OC/26-27/221" is what a person
 * says and what the customer's file says.
 */
function readOcNumber(rows) {
  for (const row of rows || []) {
    const cells = String(row || '').split(/[|,;]/).map((c) => c.trim()).filter(Boolean);
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!/\b(OC|PO)\b/i.test(cell)) continue;
      const prefix = /^\s*PO\b/i.test(cell) ? 'PO' : 'OC';
      const rest = cell.replace(/^.*?\b(?:OC|PO)\b\s*(?:Number|No\.?)?\s*[:\-]?\s*/i, '');
      const pick = /\d[\d\/.\- ]{1,}/.test(rest) ? rest : (cells[i + 1] || '');
      const hit = /\d[\d\/.\- ]{1,}/.exec(pick);
      if (!hit) continue;
      const body = hit[0].trim().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
      if (body.replace(/[^\d]/g, '').length < 4) continue;
      return `${prefix}/${body}`.replace(/\/{2,}/g, '/');
    }
  }
  return '';
}

function extractDocumentOrder(grid, fileName) {
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  const guess = suggestOrder(grid, fileName);
  const lines = itemLines(clean);
  let kwp = null;
  let mt = null;
  for (const line of lines) {
    if (/^(kwp|kw|mwp)$/.test(line.unit)) kwp = Math.round(((kwp || 0) + line.qty) * 100) / 100;
    else if (line.unit === 'kg') mt = Math.round(((mt || 0) + line.qty / 1000) * 1000) / 1000;
    else mt = Math.round(((mt || 0) + line.qty) * 1000) / 1000;
  }
  const descriptions = [...new Set(lines.map((l) => l.desc).filter(Boolean))];
  const project = descriptions.length
    ? `${descriptions[0]}${descriptions.length > 1 ? ` (+${descriptions.length - 1} more)` : ''}`
    : guess.project;
  // Value comes from the document: the taxable amount over the quantity is the
  // rate per MT the order book stores, and the drawer multiplies it back out.
  const rate = guess.taxable && mt ? Math.round((Number(guess.taxable) / Number(mt)) * 100) / 100 : null;
  const order = blankOrder({
    customer: guess.customer,
    project,
    structure_type: guess.structure_type,
    kwp: kwp === null ? undefined : kwp,
    mt: mt === null ? undefined : mt,
    po_date: guess.po_date,
    conf_date: guess.conf_date,
    due_date: guess.due_date,
    priority: guess.priority,
    sales_owner: guess.sales_owner,
    o_des: guess.o_des === null ? undefined : guess.o_des,
    o_pro: guess.o_pro === null ? undefined : guess.o_pro,
    o_prd: guess.o_prd === null ? undefined : guess.o_prd,
    ref: guess.ref || '',
    remarks: guess.remarks,
    rate: rate === null ? undefined : rate,
    taxable: guess.taxable,
  });
  const filled = IMPORT_PARAMS.filter((param) => paramValue(order, param)).map((param) => param.key);
  return { order, guess, lines, filled, ref: guess.ref };
}

function detectedListHtml(row) {
  const rows = IMPORT_PARAMS.map((param) => {
    const value = paramValue(row, param);
    if (!value) return '';
    return `<div class="imp-auto-row"><span>${esc(param.label)}:</span><b>${esc(value)}</b></div>`;
  }).filter(Boolean);
  return `<div class="imp-panel ok">
    <p class="imp-panel-cap">Auto-detected from document (${rows.length})</p>
    <div class="imp-auto">${rows.join('')}</div>
  </div>`;
}

function previewHtml({ parsed, rows, mapped, fields, note, problems, detected = false, table = true, chips = true }) {
  const head = fields.map(([key, label]) => {
    const hit = mapped[key] !== undefined && mapped[key] !== null;
    return `<span class="${hit ? 'imp-chip' : 'imp-chip warn'}">${esc(label)}${hit ? '' : ' ?'}</span>`;
  }).join('');
  const show = rows.slice(0, 6);
  const tableHtml = `<div class="imp-scroll"><table class="imp-table">
      <thead><tr>${fields.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${show.map((r) => `<tr>${fields.map(([key]) => `<td>${esc(fmtCell(r[key]))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  // A single order is described by the green panel below it; the count line is
  // for a sheet with many rows, where "how many" is the first thing to know.
  const headHtml = rows.length > 1
    ? `<div class="imp-head">
      <b>${rows.length} orders ready</b>
      <span>${esc(parsed.kind)}${rows.length > show.length ? ` · first ${show.length} shown` : ''}</span>
    </div>`
    : '';
  return `
    ${headHtml}
    ${chips ? `<div class="imp-chips">${head}</div>` : ''}
    ${detected && rows.length === 1 ? detectedListHtml(rows[0]) : rows.length && table ? tableHtml : rows.length ? '' : '<p class="imp-bad">No row had a customer name in it.</p>'}
    ${note ? `<p class="sub-line">${esc(note)}</p>` : ''}
    ${problems && problems.length ? `<p class="imp-bad">${esc(problems.join(' '))}</p>` : ''}`;
}

function fmtCell(v) {
  if (v === null || v === undefined) return '';
  return String(v);
}

function importModal() {
  let ready = null;
  const fields = [
    ['customer', 'Customer'], ['project', 'Project'], ['kwp', 'kWp'], ['mt', 'MT'],
    ['po_date', 'PO date'], ['due_date', 'Due date'],
  ];
  const body = `
    ${orderImportBoxHtml('ordImp')}
    <div class="imp-template" id="ordImpTemplate">
      <span>${icon('file')} Need the exact column format?</span>
      <a class="btn ghost small" href="#" id="tplLink">Download template</a>
    </div>`;

  let importFile = null;

  const archiveImportFile = async (file) => {
    importFile = file;
    // Use raw fetch for FormData; the Worker's /api/import-files expects multipart/form-data.
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch('/api/import-files', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const data = await res.json();
      return { ok: res.ok, ...data, status: res.status };
    } catch (e) {
      // Archive failure is non-fatal; caller can decide.
      return { ok: false, error: e?.message || String(e) };
    }
  };

  modal({
    // The shop's head: a tinted tile, the title, and the one line that says what
    // the dialog will not do - "new orders only" is a promise, so it is spelled.
    headHtml: `<div class="imp-head-row">
      <span class="imp-head-ico">${icon('docUp')}</span>
      <div>
        <h3>Import orders</h3>
        <p class="modal-sub">Adds new orders only - existing ones stay untouched</p>
      </div>
    </div>`,
    closeX: true,
    body,
    submit: 'Import orders',
    submitClass: 'primary',
    wide: true,
    className: 'imp-modal',
    footNote: `${icon('shield')}<span>Your file is encrypted, safe, and private to your team.</span>`,
    async onSubmit(data) {
      // While the scan card is holding, the green button in the footer is that
      // card's Next: it moves the dialog on, it does not import anything.
      if (phase === 'hold') {
        showReview();
        // Enter on a field reaches this path, and the dialog's submit wrapper
        // puts the button's old label back once we return. Undo that.
        setTimeout(() => {
          if (phase === 'ready' && submitBtn) submitBtn.textContent = 'Save & continue';
        }, 0);
        return;
      }
      const text = String(data.csv || '').trim();
      const form = $('#modalForm');
      // Only the rows still on screen count: Skip removes a question, not a value.
      const answers = {};
      for (const input of $$('[name^="ask_"]', form)) {
        const row = input.closest('.imp-miss-row');
        if (row && (row.hidden || row.classList.contains('skipped'))) continue;
        Object.assign(answers, askValues({ [input.name]: input.value }, [input.name.slice(4)]));
      }
      let rows = ready && ready.rows && ready.rows.length ? ready.rows.map((r) => ({ ...r })) : [];
      if (!rows.length && text) {
        try {
          rows = ordersFromGrid(parseCsv(text, delimiterFor(text))).rows.map((r) => ({ ...r }));
        } catch (err) {
          rows = [];
        }
      }
      if (!rows.length) {
        if (!answers.customer) throw new Error('Type the customer name, drop a file with an order table, or paste rows');
        rows = [blankOrder(answers)];
      } else {
        // Whatever the file left empty, the answers fill - once, for every row.
        for (const row of rows) {
          for (const key of ORDER_FILL_KEYS) {
            if (!hasValue(row[key]) && answers[key] !== undefined) row[key] = answers[key];
          }
        }
      }
      // A file that printed the taxable amount but no quantity gets its rate
      // once the MT has been typed on the review card: value over quantity.
      for (const row of rows) {
        if (!hasValue(row.rate) && hasValue(row.taxable) && hasValue(row.mt) && Number(row.mt) > 0) {
          row.rate = Math.round((Number(row.taxable) / Number(row.mt)) * 100) / 100;
        }
      }
      for (const row of rows) if (!hasValue(row.priority)) row.priority = 'Medium';
      const nameless = rows.filter((r) => !String(r.customer || '').trim()).length;
      if (nameless) throw new Error(`${nameless} row(s) have no customer name. Fill the customer field or drop a file that names one.`);
      if (rows.length > 500) throw new Error('Import up to 500 rows at a time');
      const beforeIds = new Set(((S.d && S.d.orders) || []).map((o) => o.id));

      // Upload the import file to Drive in parallel; do not fail the order if it fails.
      let archiveRes = { ok: true };
      if (importFile) {
        archiveRes = await archiveImportFile(importFile);
      }
      const res = await apiWithDelta('/api/import', 'POST', { rows });
      apply(res);
      render();
      const landed = `${res.created} order${res.created === 1 ? '' : 's'} added to the book${res.skipped.length ? `, ${res.skipped.length} skipped` : ''}`;
      toast(landed, res.created ? 'ok' : 'err', res.created ? 'Order imported successfully' : 'Nothing was imported');
      if (!res.created) return;
      const fresh = ((S.d && S.d.orders) || []).filter((o) => !beforeIds.has(o.id));
      showImportSuccess(rows, fresh, res);

      // The copy on Drive is a bonus, so it is only worth a note when it failed.
      if (!archiveRes.ok) {
        toast(`The file could not be copied to Drive: ${(archiveRes && archiveRes.message) || 'unknown'}`, 'warn', 'Copy not saved');
      }
    },
  });

  const form = $('#modalForm');
  const actions = $('.form-actions', form);
  const submitBtn = actions ? actions.querySelector('button[type="submit"]') : null;
  const template = $('#ordImpTemplate');
  const recognised = $('#ordImpRecognised');
  const box = $('#ordImpBox');
  const scan = $('#ordImpScan');
  const done = $('#ordImpDone');
  const success = $('#ordImpSuccess');
  const pane = $('#ordImpPaneScan');
  const pct = $('#ordImpPct');
  const arc = $('#ordImpArc');
  const count = $('#ordImpCount');
  const chips = $('#ordImpChips');
  let reupload = null;

  const setDial = (percent) => {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    if (pct) pct.textContent = `${p}%`;
    if (arc) arc.style.strokeDashoffset = String(339.3 - (339.3 * p) / 100);
  };

  const resetToScan = () => {
    ready = null;
    clearNext();
    importFile = null; // clear stored file
    if (box) box.hidden = false;
    if (scan) {
      scan.hidden = true;
      scan.classList.remove('bad');
    }
    if (done) {
      done.hidden = true;
      done.innerHTML = '';
    }
    if (success) {
      success.hidden = true;
      success.innerHTML = '';
    }
    if (pane) pane.hidden = false;
    if (template) template.hidden = false;
    if (recognised) recognised.hidden = false;
    if (actions) actions.hidden = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Import orders';
    }
    if (reupload) reupload.hidden = true;
    scanNote('ready');
    if (count) count.textContent = 'Reading the document...';
    if (chips) chips.innerHTML = '';
    const chipsHead = $('#ordImpChipsHead');
    if (chipsHead) chipsHead.hidden = true;
    const stepLine = $('#ordImpStep');
    if (stepLine) stepLine.textContent = '';
    setDial(0);
  };

  const wireSkip = () => {
    if (!done) return;
    done.addEventListener('click', (e) => {
      const skip = e.target.closest('[data-imp-skip]');
      if (skip) {
        const row = skip.closest('.imp-miss-row');
        if (row) {
          row.hidden = true;
          row.classList.add('skipped');
          skip.setAttribute('aria-pressed', 'true');
          updateSkipAll();
        }
        return;
      }
      const all = e.target.closest('[data-imp-skipall]');
      if (all) {
        const rows = [...done.querySelectorAll('.imp-miss-row')];
        const anyShown = rows.some((row) => !row.hidden);
        rows.forEach((row) => {
          row.hidden = anyShown;
          row.classList.toggle('skipped', anyShown);
        });
        all.textContent = anyShown ? 'Fill missing again' : 'Skip all missing';
      }
    });
  };

  const updateSkipAll = () => {
    const all = done && done.querySelector('[data-imp-skipall]');
    if (!all) return;
    const rows = [...done.querySelectorAll('.imp-miss-row')];
    if (!rows.length) {
      all.hidden = true;
      return;
    }
    all.hidden = false;
    const anyShown = rows.some((row) => !row.hidden);
    all.textContent = anyShown ? 'Skip all missing' : 'Fill missing again';
  };

  wireSkip();
  if (done) done.addEventListener('input', updateSkipAll);

  let nextTimer = null;
  // idle -> scanning -> hold (the scan card is showing, the footer says Next)
  // -> ready (the review is up and the footer saves).
  let phase = 'idle';

  const clearNext = () => {
    if (nextTimer) clearInterval(nextTimer);
    nextTimer = null;
  };
  const countBadge = () => (submitBtn ? submitBtn.querySelector('.imp-btn-count') : null);

  /* Three states, and the footer button never lies about which one it is in. */
  const scanNote = (state) => {
    const sub = $('.modal-sub', form);
    if (sub) {
      sub.textContent = state === 'ready'
        ? 'Adds new orders only - existing ones stay untouched'
        : 'Analyzing file for required parameters';
    }
    phase = state;
    if (!submitBtn) return;
    submitBtn.disabled = state === 'scanning';
    submitBtn.classList.remove('accept');
    if (state === 'scanning') {
      submitBtn.innerHTML = '<span class="imp-ring imp-btnRing" aria-hidden="true"></span>Scanning document...';
    } else if (state !== 'hold') {
      // 'hold' is painted by armNext, which owns the count on the button.
      submitBtn.textContent = 'Import orders';
    }
  };

  const showReview = () => {
    // A dialog closed while the countdown ran must not keep a timer alive.
    if (!ready || !done || !done.isConnected) { clearNext(); return; }
    clearNext();
    if (done && ready.html) done.innerHTML = ready.html;
    if (done) done.hidden = false;
    if (scan) scan.hidden = true;
    scanNote('ready');
    if (submitBtn) submitBtn.textContent = 'Save & continue';
    if (reupload) reupload.hidden = false;
    updateSkipAll();
  };

  /* The walk costs about a second and a half, so the person can move on at once.
   * If they would rather read the eleven points, the button takes them to the
   * review by itself after five seconds - the seconds sit on the button. */
  const armNext = (seconds = 5) => {
    if (!submitBtn) return;
    phase = 'hold';
    let left = seconds;
    submitBtn.disabled = false;
    submitBtn.classList.add('accept');
    submitBtn.innerHTML = `Next <i class="imp-btn-count" aria-hidden="true">${left}s</i>`;
    if (nextTimer) clearInterval(nextTimer);
    nextTimer = setInterval(() => {
      left -= 1;
      const badge = countBadge();
      if (badge) badge.textContent = left > 0 ? `${left}s` : 'now';
      if (left <= 0) showReview();
    }, 1000);
  };

  // The footer's Next is a submit button, so its click is taken here, before the
  // form posts anything. The form's own handler would put this button's old
  // label back after we had moved the dialog on.
  if (submitBtn) {
    submitBtn.addEventListener('click', (ev) => {
      if (phase !== 'hold') return;
      ev.preventDefault();
      showReview();
    }, true);
  }

  wireImportBox('ordImp', async (file) => {
    importFile = file; // store for archiving on submit
    resetToScan();
    scanNote('scanning');
    if (template) template.hidden = true;
    if (recognised) recognised.hidden = true;
    const built = await readIntoBox('ordImp', file, (parsed) => {
      const guess = suggestOrder(parsed.grid, file.name);
      let rows = [];
      let header = { idx: {}, score: 0 };
      let reason = '';
      try {
        const got = ordersFromGrid(parsed.grid);
        rows = got.rows;
        header = got.header;
        if (!rows.length && got.reason === 'no-orders') {
          reason = 'the rows do not line up as an order table';
        }
      } catch {
        reason = 'no order table in it';
      }

      if (!rows.length) {
        // An order confirmation, an invoice, a letter: not a table, but it does
        // say what the order is. So it is read as a document - buyer, dates, and
        // the quantities that carry a unit - and only the gaps are asked about.
        const doc = extractDocumentOrder(parsed.grid, file.name);
        if (doc.filled.includes('customer') || doc.filled.length >= 3) {
          const unitName = (unit) => (/^(kwp|kw|mwp)$/.test(unit) ? 'kWp' : 'MT');
          const lines = doc.lines.length
            ? `${doc.lines.length} line item${doc.lines.length === 1 ? '' : 's'}: ${doc.lines.map((l) => `${l.qty} ${unitName(l.unit)}`).join(', ')}`
            : '';
          const score = importScore([doc.order]);
          const asks = askWhich([doc.order]);
          const rawFilled = ['customer', 'project', 'structure_type', 'kwp', 'mt', 'po_date',
            'conf_date', 'due_date', 'priority', 'sales_owner', 'o_des', 'o_pro', 'o_prd', 'remarks']
            .filter((key) => hasValue(doc.order[key]));
          return {
            rows: [doc.order],
            document: true,
            match: {
              percent: score.percent,
              found: score.found.length,
              total: score.total,
              checks: score.checks,
            },
            html: reviewHeadHtml(score, asks.length) + askFieldsHtml(doc.guess, asks, 'table') + previewHtml({
              parsed,
              rows: [doc.order],
              mapped: Object.fromEntries(rawFilled.map((key) => [key, true])),
              fields,
              detected: true,
              table: false,
              chips: false,
              note: [
                `From ${file.name}`,
                lines,
                doc.ref ? `OC ${doc.ref}` : '',
                doc.order.taxable ? `Taxable ${inr(doc.order.taxable)}` : '',
                doc.order.rate ? `Rate ${inr(doc.order.rate)} / MT` : '',
              ].filter(Boolean).join(' · '),
              problems: [],
            }),
          };
        }
        // Nothing at all came out of it: ask for the lot, with Skip allowed.
        const allAsks = askWhich([{}]);
        return {
          rows: [],
          manual: true,
          match: { percent: 0, found: 0, total: IMPORT_PARAMS.length, checks: importScore([]).checks },
          html: reviewHeadHtml(importScore([]), allAsks.length) +
            `${guess.ref ? `<div class="imp-head"><b>${esc(parsed.kind)}</b><span>${esc(guess.ref)}</span></div>` : ''}
            <p class="sub-line">${esc(parsed.kind)}</p>
            ${askFieldsHtml(guess, allAsks, 'manual')}`,
        };
      }

      const problems = [];
      if (header.score < 4) problems.push(`Only ${header.score} of the usual columns were named. Check the preview before importing.`);
      if (rows.length > 500) problems.push(`${rows.length} rows found; only 500 can be imported at a time.`);
      // What the whole file suggested - a structure named in the project, a date
      // in the filename - fills only the cells that are empty. Then the score
      // and the questions describe the rows that will actually be saved.
      for (const row of rows) {
        for (const key of ORDER_FILL_KEYS) {
          if (!hasValue(row[key]) && hasValue(guess[key])) row[key] = guess[key];
        }
      }
      const missing = askWhich(rows);
      const score = importScore(rows);
      return {
        rows,
        match: {
          percent: score.percent,
          found: score.found.length,
          total: score.total,
          checks: score.checks,
        },
        html: reviewHeadHtml(score, missing.length) + askFieldsHtml(guess, missing, 'table') + previewHtml({
          parsed,
          rows,
          mapped: header.idx,
          fields,
          detected: rows.length === 1,
          table: rows.length > 1,
          chips: false,
          note: `From ${file.name}`,
          problems,
        }),
      };
    }, { holdScan: true });
    if (built) {
      ready = built;
      if (actions && !reupload) {
        reupload = document.createElement('button');
        reupload.type = 'button';
        reupload.id = 'impReupload';
        reupload.className = 'btn ghost small imp-reupload';
        reupload.innerHTML = '&#8592; Re-upload file';
        reupload.addEventListener('click', resetToScan);
        actions.insertBefore(reupload, actions.firstChild);
      }
      // The scan card holds the screen. Next, or five seconds, takes it to the
      // review - whichever the person gets to first.
      scanNote('hold');
      armNext(5);
      return;
    }
    scanNote('ready');
  });

  function showImportSuccess(rows, fresh, res) {
    if (!success || !pane || !actions) return;
    const first = fresh[0] || rows[0] || {};
    const created = res.created || rows.length;
    const id = first.id || '';
    const capacity = hasValue(first.kwp) ? `${first.kwp} kWp` : hasValue(first.mt) ? `${first.mt} MT` : '';
    const fact = (label, value) => (hasValue(value)
      ? `<div class="imp-success-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');
    pane.hidden = true;
    actions.hidden = true;
    success.hidden = false;
    const more = created > 1 ? ` and ${created - 1} more order${created - 1 === 1 ? '' : 's'}` : '';
    success.innerHTML = `
      <div class="imp-success-in">
        <div class="imp-success-hero">
          <span class="imp-success-ico">${icon('check')}</span>
          <div>
            <h3>Order${created > 1 ? 's' : ''} imported successfully</h3>
            <p>${esc(first.customer || 'The order')}${capacity ? ` - ${esc(capacity)}` : ''}${more} ${created > 1 ? 'are' : 'is'} now in the order book.</p>
            ${id ? `<span class="imp-order-chip">${esc(id)}</span>` : ''}
          </div>
        </div>
        <div class="imp-success-card">
          ${fact('Customer', first.customer)}
          ${fact('Project', first.project)}
          ${fact('Capacity', capacity)}
          ${first.ref ? fact('OC number', first.ref) : ''}
          ${first.rate && first.mt ? fact('Value', inr(Math.round(Number(first.rate) * Number(first.mt)))) : ''}
          ${fact('Order ID', id)}
          ${fact('Date', first.po_date ? repDate(first.po_date) : '')}
        </div>
        <div class="imp-success-actions">
          <button type="button" class="btn ghost" data-imp-another>Import another order</button>
          ${id ? `<button type="button" class="btn primary" data-imp-view="${esc(id)}">View order ${icon('arrowRight')}</button>` : ''}
        </div>
      </div>`;
    success.querySelector('[data-imp-another]')?.addEventListener('click', resetToScan);
    success.querySelector('[data-imp-view]')?.addEventListener('click', (e) => {
      const orderId = e.currentTarget.getAttribute('data-imp-view');
      closeModal();
      openDrawer(orderId);
    });
  }

  const tpl = $('#tplLink');
  if (tpl) {
    tpl.addEventListener('click', (e) => {
      e.preventDefault();
      downloadCsv('ars-order-import-template.csv',
        'Customer,Project,Structure Type,kWp,MT,PO Date,Confirmation Date,Due Date,Priority,Sales Owner,Design days,Procurement days,Production days,Remarks\n' +
        'Example Solar Pvt Ltd,Rooftop 500kWp,MMS,500,12.5,2026-11-01,2026-11-05,2026-12-10,High,A. Sharma,,,,\n');
    });
  }
}

/* The badge above step two. The ring said the same number a moment ago; keeping
 * one function for both means they cannot drift apart. */
function reviewHeadHtml(score, missingCount) {
  // The strip at the top of the review: a dot, the score, the count, and the one
  // action that clears every question at once.
  return `<div class="imp-review-head">
    <span class="imp-review-dot" aria-hidden="true"></span>
    <b>${score.percent}% Extracted</b>
    <span class="imp-review-sub">- ${score.found.length} of ${score.total} fields found</span>
    ${missingCount ? '<button type="button" class="imp-skipall" data-imp-skipall>Skip all missing</button>' : ''}
  </div>`;
}

/* CSV parsing (also accepts Excel's "Save as CSV")
   Handles quoted fields, DD-MM-YYYY / DD/MM/YYYY and blank cells. */
function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delimiter) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* A real calendar day as YYYY-MM-DD, or null. An import with "2026-13-45" in
   the date column used to send it straight to the server; a bad date in one row
   then broke every screen. Validation belongs here as well as on the server. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function realDay(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1)) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = m === 2 && leap ? 29 : MONTH_DAYS[m - 1];
  if (d > max) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return realDay(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return realDay(y, m[2], m[1]);
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

const COLUMN_ALIASES = {
  customer: ['customer', 'customername', 'client', 'clientname', 'party'],
  project: ['project', 'projectname', 'site', 'sitename'],
  structure_type: ['structuretype', 'structure'],
  kwp: ['kwp', 'capacity', 'capacitykwp'],
  mt: ['mt', 'materialmt', 'qty', 'quantity', 'tonnage'],
  po_date: ['podate', 'po', 'purchaseorderdate'],
  conf_date: ['confirmationdate', 'confdate', 'confirmed', 'erpconfirmationdate', 'confirmation'],
  due_date: ['duedate', 'deliverydate', 'requireddate', 'delivery'],
  priority: ['priority'],
  sales_owner: ['salesowner', 'sales', 'owner', 'salesperson'],
  o_des: ['designdays', 'designdaysoverride', 'designoverride'],
  o_pro: ['procurementdays', 'procurementdaysoverride', 'procurementoverride', 'prodays'],
  o_prd: ['productiondays', 'productiondaysoverride', 'productionoverride'],
  remarks: ['remarks', 'notes', 'comment', 'comments'],
  ref: ['oc', 'ocno', 'ocnumber', 'pono', 'ponumber', 'orderno', 'ordernumber', 'vendorno', 'reference'],
  // The two questions the intake form asks, for the sheets that carry them.
  design_ready: ['designready', 'designreadymade', 'drawingready', 'designavailable', 'drawingdone'],
  designers: ['designer', 'designers', 'designername', 'designernames', 'designbyname'],
};

function parseOrderCsv(text) {
  return ordersFromGrid(parseCsv(text, delimiterFor(text))).rows;
}

/**
 * A dispatch row from the transporter's sheet.
 *
 * The office already keeps this file - an invoice per lorry, with the order it
 * belongs to. The aliases are the words that actually appear in those sheets,
 * not the names our columns happen to have.
 */
const DISPATCH_ALIASES = {
  order_id: ['orderid', 'order', 'orderno', 'ordernumber', 'orderref', 'sono', 'jobno'],
  invoice: ['invoice', 'invoiceno', 'invoicenumber', 'inv', 'billno', 'taxinvoice'],
  qty: ['qty', 'mt', 'quantity', 'weight', 'qtymt', 'tonnes', 'tons'],
  batch: ['batch', 'batchno', 'lot', 'lotno', 'bundle'],
  pdate: ['pdate', 'planned', 'planneddate', 'plandate', 'dispatchdate', 'loadingdate'],
  adate: ['adate', 'actual', 'actualdate', 'deliverydate', 'deliveredon', 'ddate'],
  vehicle: ['vehicle', 'vehicleno', 'vehiclenumber', 'truck', 'lorry', 'truckno'],
  transporter: ['transporter', 'transport', 'carrier', 'transportername', 'fleet'],
  eway: ['eway', 'ewaybill', 'ewb', 'ewaybillno', 'ewaybillnumber'],
  lr: ['lr', 'lrno', 'lrn', 'lorryreceipt', 'consignment'],
  remarks: ['remarks', 'remark', 'notes', 'note'],
};

function parseDispatchCsv(text) {
  return dispatchesFromGrid(parseCsv(text, delimiterFor(text))).rows;
}

/**
 * Import invoices into the dispatch log.
 *
 * The rows that could not be saved are shown, one per line, with the reason -
 * "Order X is not in the order book" is the difference between a rejection and
 * a mystery. Nothing is guessed and nothing is overwritten.
 */
function dispatchImportModal() {
  let ready = null;
  const fields = [
    ['order_id', 'Order'], ['invoice', 'Invoice'], ['qty', 'Qty'], ['vehicle', 'Vehicle'], ['pdate', 'Planned'],
  ];
  const body = `
    ${importBoxHtml('dspImp')}
    <details class="imp-more">
      <summary>Paste rows instead</summary>
      <label class="field"><span>Paste rows (first line = headers)</span>
        <textarea name="csv" style="min-height:140px" class="mono"
          placeholder="Order,Invoice,Qty,Batch,Planned Date,Actual Date,Vehicle,Transporter,E-way,LR"></textarea>
      </label>
    </details>
    <div class="inline" style="margin-top:10px">
      <a class="btn ghost small" href="#" id="dspTpl">Download column template</a>
    </div>
    <p class="sub-line" style="margin-top:8px">
      Needs an order id and a quantity; the invoice, dates, lorry and paperwork are optional and can be filled in later.
      Recognised columns: Order, Invoice, Qty / MT, Batch, Planned Date, Actual Date, Vehicle, Transporter, E-way, LR, Remarks.
      Rows are added to the log - nothing already recorded is changed.
    </p>`;

  modal({
    title: 'Import dispatches',
    sub: 'One row per lorry or invoice. New entries only.',
    body,
    submit: 'Import',
    wide: true,
    async onSubmit(data) {
      const text = String(data.csv || '').trim();
      let rows = ready && ready.rows;
      if ((!rows || !rows.length) && text) rows = dispatchesFromGrid(parseCsv(text, delimiterFor(text))).rows;
      if (!rows || !rows.length) throw new Error('Drop a file or paste rows first');
      if (rows.length > 500) throw new Error('Import up to 500 rows at a time');
      const res = await apiWithDelta('/api/dispatches/import', 'POST', { rows });
      apply(res);
      closeModal();
      render();
      const problems = res.problems || [];
      if (res.created) {
        toast(`${res.created} dispatch${res.created === 1 ? '' : 'es'} imported${problems.length ? ` · ${problems.length} row(s) need a look` : ''}`,
          problems.length ? 'warn' : 'ok');
      } else {
        toast(problems.length ? `${problems.length} row(s) could not be imported` : 'Nothing to import', 'err');
      }
      if (problems.length) {
        // The reasons are the useful part; say them once, on screen, rather
        // than in a console nobody opens.
        modal({
          title: 'Rows that need a look',
          sub: `${problems.length} of ${rows.length} rows were not imported. The rest are in the log.`,
          body: `<div class="dsp-problems">${problems.slice(0, 60).map((p) => `
            <div class="dsp-problem"><span class="mono">row ${esc(p.row)}</span>
              <b>${esc(p.text)}</b><span>${esc(p.reason)}</span></div>`).join('')}</div>`,
          submit: 'Close',
          onSubmit() { closeModal(); },
        });
      }
    },
  });

  wireImportBox('dspImp', async (file) => {
    ready = null;
    const built = await readIntoBox('dspImp', file, (parsed) => {
      const { rows, header } = dispatchesFromGrid(parsed.grid);
      const problems = [];
      if (header.score < 3) problems.push(`Only ${header.score} of the usual columns were named. Check the preview before importing.`);
      if (rows.length > 500) problems.push(`${rows.length} rows found; only 500 can be imported at a time.`);
      return {
        rows,
        html: previewHtml({
          parsed,
          rows,
          mapped: header.idx,
          fields,
          note: `Read from ${file.name}. Nothing is saved until you press Import.`,
          problems,
        }),
      };
    });
    if (built && built.rows && built.rows.length) ready = built;
  });

  const tpl = $('#dspTpl');
  if (tpl) {
    tpl.addEventListener('click', (e) => {
      e.preventDefault();
      downloadCsv('ars-dispatch-import-template.csv',
        'Order,Invoice,Qty,Batch,Planned Date,Actual Date,Vehicle,Transporter,E-way,LR,Remarks\n' +
        'ARS-2627-001,INV-1001,4.2,B-1,2026-11-25,2026-11-26,MH12AB1234,VRL,331122104488,LR-9,\n');
    });
  }
}

/* ── reports ──────────────────────────────────────────────────
 * A report is a document, not a screen.
 *
 * Everything above this line answers a question by drawing a dashboard. The
 * thing that leaves the building - to a customer, a transporter, the CA - is
 * paper: one heading, one table, one total, the logo in the corner. So a report
 * is built here from the snapshot the app already holds, laid out as an A4
 * sheet, and the browser turns it into a PDF (or a printer does the work).
 *
 * Three rules keep the five documents from drifting apart:
 *   · every document has the same head (logo, title, document number, the four
 *     facts that say what it is) and the same foot;
 *   · every table is the same table - a repeated header, right-aligned numbers,
 *     and a total row that is always the last row;
 *   · nothing is fetched. The numbers on the paper are the numbers on the
 *     screen at the moment it is opened, which is what makes it instant and,
 *     more importantly, true when it is printed.
 */

const REPORTS = {
  full: {
    title: 'The Whole Book',
    sub: 'Every register in one file - orders, lorries, invoices and inspections, each on its own page',
    code: 'FULL',
    icon: 'box',
  },
  orders: {
    title: 'Order register',
    sub: 'Every order with its stage, due date and progress',
    code: 'ORD',
    icon: 'box',
  },
  dispatch: {
    title: 'Dispatch register',
    sub: 'Every lorry load with its vehicle and its paperwork',
    code: 'DSP',
    icon: 'truck',
  },
  invoices: {
    title: 'Invoice register',
    sub: 'Invoice numbers against orders, quantities and e-way bills',
    code: 'INV',
    icon: 'file',
  },
  qc: {
    title: 'Inspection register',
    sub: 'What was checked, by whom, and what was found',
    code: 'QC',
    icon: 'check',
  },
};

const REP_LONG_MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/** 2026-11-28 → "28 November 2026". A date on paper is written out in full. */
function repDate(v) {
  const p = String(v || '').slice(0, 10).split('-');
  if (p.length !== 3 || !p[0]) return '-';
  const day = +p[2];
  const mon = REP_LONG_MON[+p[1] - 1];
  if (!day || !mon) return '-';
  return `${day} ${mon} ${p[0]}`;
}

/** The minute the paper was made - two copies printed an hour apart differ. */
function repStamp() {
  const d = new Date();
  const hh = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh < 12 ? 'am' : 'pm';
  return `${repDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)}, ${String(hh % 12 || 12)}:${mm} ${ampm}`;
}

function repDocNo(code) {
  return `ARS/RPT/${code}/${(S.d && S.d.today) || '-'}`;
}

/** A verdict as a word, coloured - never colour alone, so it survives a fax. */
function repTag(word, tone) {
  return `<span class="rep-tag ${tone || ''}">${esc(word)}</span>`;
}

function repStatus(o) {
  if (o.status === 'cancelled') return repTag('Cancelled', 'grey');
  if (o.status === 'closed' || (o.live && o.live.rag === 'CLOSED')) return repTag('Closed', 'grey');
  if (o.live && o.live.rag === 'RED') return repTag('Late', 'red');
  if (o.live && o.live.rag === 'AMBER') return repTag('At risk', 'amber');
  return repTag('On track', 'green');
}

/* One table. Cells arrive already escaped (they carry a <small> or a tag), so
 * the builder does not escape them again - that would print the markup. */
function repTable(cols, rows, foot, empty) {
  const head = `<thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead>`;
  const body = rows.length
    ? rows.map((r) => `<tr>${r.map((cell, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${cell === '' || cell === null || cell === undefined ? '-' : cell}</td>`).join('')}</tr>`).join('')
    : `<tr><td class="rep-none" colspan="${cols.length}">${esc(empty || 'Nothing recorded yet.')}</td></tr>`;
  const tft = foot
    ? `<tfoot><tr>${foot.map((cell, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${cell}</td>`).join('')}</tr></tfoot>`
    : '';
  return `<table class="rep-table">
    <colgroup>${cols.map((c) => `<col style="width:${c.w}%">`).join('')}</colgroup>
    ${head}<tbody>${body}</tbody>${tft}
  </table>`;
}

/**
 * Each section is a page of its own on the printed copy, and - in a document
 * made of several - carries its number, because a reader who is told "see
 * section 3" should be able to find it. A single-register report has one
 * section and no number: numbering a thing that has one part is decoration.
 */
function repSec(title, note, body, no) {
  return `<section class="rep-sec">
    <div class="rep-sec-head">
      <h2>${no ? `<span class="rep-sec-no">${esc(no)}</span> ` : ''}${esc(title)}</h2>
      ${note ? `<span>${esc(note)}</span>` : ''}
    </div>
    ${body}
  </section>`;
}

/**
 * The cover of a document with more than one part.
 *
 * A full report is a pack, not a screen: what it covers, what is in it, and the
 * four numbers that decide whether anybody reads further. The contents list is
 * the section numbers themselves, so the two cannot drift apart.
 */
function repCover(meta, toc, figures) {
  const firm = repFirm();
  return `<section class="rep-cover">
    <div class="rep-cover-top">
      <img class="rep-logo" src="/ars-logo-full.png" alt="ARS Solartech - All Renewable Solutions" />
      <span class="rep-cover-tag">Confidential · for internal circulation</span>
    </div>
    <h1>${esc(meta.title)}</h1>
    <p class="rep-cover-sub">${esc(meta.sub)}</p>
    ${figures.length ? `<div class="rep-cover-band">${figures.map(([v, k, note]) =>
      `<div><b>${v}</b><span>${esc(k)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`).join('')}</div>` : ''}
    <div class="rep-cover-toc">
      <h2>Contents</h2>
      <ol>${toc.map(([no, title, note]) => `<li>
        <span class="toc-no">${esc(no)}</span>
        <span class="toc-name">${esc(title)}</span>
        <span class="toc-note">${esc(note || '')}</span>
      </li>`).join('')}</ol>
    </div>
    <div class="rep-cover-foot">
      <div><span>As on</span> <b>${esc(repDate(S.d && S.d.today))}</b></div>
      <div><span>Document</span> <b>${esc(meta.docNo)}</b></div>
      <div><span>Issued by</span> <b>${esc(firm.name)}${firm.lines.length ? `, ${esc(firm.lines.slice(0, 2).join(', '))}` : ''}</b></div>
      <div><span>Generated</span> <b>by ARS · ${esc(repStamp())}</b></div>
    </div>
  </section>`;
}

/* ── the sections ────────────────────────────────────────── */

function repOrderList() {
  return (S.d.orders || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

function repDispatchList() {
  // Newest first: a lorry register is read from the top.
  return (S.d.dispatches || []).slice().sort((a, b) => {
    const x = String(a.adate || a.pdate || '');
    const y = String(b.adate || b.pdate || '');
    if (x !== y) return y.localeCompare(x);
    return String(a.id).localeCompare(String(b.id));
  });
}

function repSummarySec(no) {
  const orders = repOrderList();
  const disp = S.d.dispatches || [];
  const mt = orders.reduce((s, o) => s + (Number(o.mt) || 0), 0);
  const kwp = orders.reduce((s, o) => s + (Number(o.kwp) || 0), 0);
  const sent = disp.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const late = orders.filter((o) => o.live && o.live.rag === 'RED').length;
  const invoices = disp.filter((d) => d.invoice).length;
  const inspected = orders.filter((o) => o.qc && o.qc.n).length;
  const failed = orders.reduce((s, o) => s + ((o.qc && o.qc.fails) || 0), 0);

  const stat = (k, v, note) => `<div class="rep-stat"><b>${v}</b><span>${esc(k)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
  // Value only appears when somebody has priced something: a row of ₹0.00 on a
  // book that has never carried money would be a figure, and a false one.
  const priced = orders.filter((o) => orderRate(o) !== null);
  const bookedValue = priced.reduce((s, o) => s + (orderValue(o).basic || 0), 0);
  const invoicedValue = disp.reduce((s, d) => {
    const o = orders.find((x) => x.id === d.order_id);
    const v = invoiceOf(d, o);
    return s + (v.basic || 0);
  }, 0);
  const stats = `<div class="rep-stats">
    ${stat('orders', String(orders.length), `${orders.filter((o) => o.status === 'open').length} open · ${late} late`)}
    ${stat('MT booked', n1(mt), 'across the book')}
    ${stat('MT dispatched', n1(sent), `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`)}
    ${stat('kWp', n1(kwp), 'total capacity')}
    ${stat('invoices', String(invoices), 'issued')}
    ${stat('inspected', `${inspected}/${orders.length}`, failed ? `${failed} failed line${failed === 1 ? '' : 's'}` : 'no failures')}
    ${priced.length ? stat('booked value', inr(bookedValue), `${priced.length} of ${orders.length} orders priced`) : ''}
    ${priced.length ? stat('invoiced value', inr(invoicedValue), 'despatched against those rates') : ''}
  </div>`;

  // Per customer: what was ordered, what has left. The one table a manager
  // reads first, because it says who is waiting.
  const byCust = new Map();
  for (const o of orders) {
    const k = o.customer || '-';
    const r = byCust.get(k) || { orders: 0, mt: 0, sent: 0, late: 0 };
    r.orders += 1;
    r.mt += Number(o.mt) || 0;
    if (o.live && o.live.rag === 'RED') r.late += 1;
    byCust.set(k, r);
  }
  for (const d of disp) {
    const o = orders.find((x) => x.id === d.order_id);
    const r = byCust.get((o && o.customer) || '-');
    if (r) r.sent += Number(d.qty) || 0;
  }
  const custRows = [...byCust.entries()]
    .sort((a, b) => b[1].mt - a[1].mt)
    .map(([name, r]) => [
      `<b>${esc(name)}</b>`,
      String(r.orders),
      n1(r.mt),
      n1(r.sent),
      n1(Math.max(0, r.mt - r.sent)),
      r.late ? repTag(`${r.late} late`, 'red') : repTag('none', 'green'),
    ]);
  const custTable = repTable(
    [{ h: 'Customer', w: 38 }, { h: 'Orders', w: 11, num: true }, { h: 'MT booked', w: 14, num: true },
      { h: 'MT sent', w: 13, num: true }, { h: 'Balance', w: 13, num: true }, { h: 'Late', w: 11 }],
    custRows,
    ['<b>Total</b>', String(orders.length), n1(mt), n1(sent), n1(Math.max(0, mt - sent)), ''],
    'No customers on the book yet.',
  );

  return repSec('Summary', 'the book at a glance',
    `${stats}
     <h3 class="rep-sub">By customer</h3>
     ${custTable}`, no);
}

function repOrdersSec(no) {
  const rows = repOrderList();
  const cols = [
    { h: 'Order', w: 12 },
    { h: 'Customer / project', w: 27 },
    { h: 'MT', w: 7, num: true },
    { h: 'kWp', w: 8, num: true },
    { h: 'Due', w: 11 },
    { h: 'With whom', w: 15 },
    { h: 'Progress', w: 8, num: true },
    { h: 'Status', w: 12 },
  ];
  const body = rows.map((o) => [
    `<b class="mono">${esc(o.id)}</b>`,
    `<b>${esc(o.customer || '-')}</b>${o.project ? `<small>${esc(o.project)}</small>` : ''}`,
    n1(o.mt),
    o.kwp ? n1(o.kwp) : '-',
    esc(fmt(o.due_date)),
    esc((o.live && o.live.stage) || '-'),
    `${Math.round(Number((o.live && o.live.progress) || 0))}%`,
    repStatus(o),
  ]);
  const mt = rows.reduce((s, o) => s + (Number(o.mt) || 0), 0);
  const kwp = rows.reduce((s, o) => s + (Number(o.kwp) || 0), 0);
  const open = rows.filter((o) => o.status === 'open').length;
  const late = rows.filter((o) => o.live && o.live.rag === 'RED').length;
  const foot = [
    `<b>${rows.length} order${rows.length === 1 ? '' : 's'}</b>`,
    `${open} open · ${late} late`, n1(mt), n1(kwp), '', '', '', '',
  ];
  return repSec('Order book', `${rows.length} order${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`,
    repTable(cols, body, foot, 'No orders on the book yet.'), no);
}

function repDispatchSec(no) {
  const rows = repDispatchList();
  const byOrder = new Map((S.d.orders || []).map((o) => [o.id, o]));
  const cols = [
    { h: 'Lorry', w: 11 },
    { h: 'Order / customer', w: 24 },
    { h: 'Qty', w: 7, num: true },
    { h: 'Dispatched', w: 12 },
    { h: 'Vehicle / transporter', w: 22 },
    { h: 'Papers', w: 24 },
  ];
  const body = rows.map((d) => {
    const o = byOrder.get(d.order_id);
    const papers = [
      d.invoice ? `Inv ${esc(d.invoice)}` : '',
      d.eway ? `E-way ${esc(d.eway)}` : '',
      d.lr ? `LR ${esc(d.lr)}` : '',
    ].filter(Boolean).join(' · ');
    return [
      `<b class="mono">${esc(d.batch || d.id)}</b>`,
      `<b class="mono">${esc(d.order_id)}</b><small>${esc((o && o.customer) || '')}</small>`,
      n1(d.qty),
      d.adate
        ? esc(fmt(d.adate))
        : `${repTag('pending', 'amber')}${d.pdate ? `<small>planned ${esc(fmt(d.pdate))}</small>` : ''}`,
      `${esc(d.vehicle || '-')}${d.transporter ? `<small>${esc(d.transporter)}</small>` : ''}`,
      papers || '<span class="rep-none-cell">no papers yet</span>',
    ];
  });
  const mt = rows.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const foot = [`<b>${rows.length} load${rows.length === 1 ? '' : 's'}</b>`, '', n1(mt), '', '', ''];
  return repSec('Dispatch register', `${rows.length} lorry load${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`,
    repTable(cols, body, foot, 'Nothing has been dispatched yet.'), no);
}

function repInvoicesSec(no) {
  const rows = repDispatchList().filter((d) => d.invoice);
  const byOrder = new Map((S.d.orders || []).map((o) => [o.id, o]));
  const cols = [
    { h: 'Invoice', w: 18 },
    { h: 'Order / customer', w: 24 },
    { h: 'Qty', w: 7, num: true },
    { h: 'Dispatched', w: 11 },
    { h: 'Taxable', w: 13, num: true },
    { h: 'GST', w: 11, num: true },
    { h: 'Total', w: 16, num: true },
  ];
  const body = rows.map((d) => {
    const o = byOrder.get(d.order_id);
    const v = invoiceOf(d, o);
    return [
      `<b class="mono">${esc(d.invoice)}</b>`,
      `<b class="mono">${esc(d.order_id)}</b><small>${esc((o && o.customer) || '')}</small>`,
      n1(d.qty),
      esc(fmt(d.adate || d.pdate)),
      v.basic === null ? repTag('not priced', 'grey') : inr(v.basic),
      v.tax === null ? '-' : inr(v.tax),
      v.total === null ? '-' : inr(v.total),
    ];
  });
  const mt = rows.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const priced = rows.map((d) => invoiceOf(d, byOrder.get(d.order_id))).filter((v) => v.basic !== null);
  const basic = priced.reduce((s, v) => s + v.basic, 0);
  const tax = priced.reduce((s, v) => s + (v.tax || 0), 0);
  const total = priced.reduce((s, v) => s + (v.total || 0), 0);
  const unpriced = rows.length - priced.length;
  const foot = [
    `<b>${rows.length} invoice${rows.length === 1 ? '' : 's'}</b>`, '', n1(mt), '',
    priced.length ? inr(basic) : '-',
    priced.length ? inr(tax) : '-',
    priced.length ? inr(total) : '-',
  ];
  const note = `${rows.length} invoice${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`
    + (unpriced ? ` · ${unpriced} load${unpriced === 1 ? '' : 's'} on an unpriced order` : '');
  return repSec('Invoice register', note,
    repTable(cols, body, foot, 'No invoice numbers recorded on any dispatch yet.'), no);
}

function repQcSec(no) {
  const rows = (S.d.orders || []).filter((o) => o.qc && o.qc.n)
    .sort((a, b) => String(b.qc.at || '').localeCompare(String(a.qc.at || '')));
  const cols = [
    { h: 'Order', w: 13 },
    { h: 'Customer', w: 26 },
    { h: 'Checked', w: 10, num: true },
    { h: 'Failed', w: 9, num: true },
    { h: 'Verdict', w: 18 },
    { h: 'By', w: 14 },
    { h: 'On', w: 10 },
  ];
  const body = rows.map((o) => [
    `<b class="mono">${esc(o.id)}</b>`,
    esc(o.customer || '-'),
    String(o.qc.n),
    String(o.qc.fails || 0),
    o.qc.fails ? repTag(`${o.qc.fails} failed`, 'red') : repTag('cleared', 'green'),
    esc(o.qc.by || '-'),
    esc(fmt(o.qc.at)),
  ]);
  const checked = rows.reduce((s, o) => s + (Number(o.qc.n) || 0), 0);
  const failed = rows.reduce((s, o) => s + (Number(o.qc.fails) || 0), 0);
  const foot = [`<b>${rows.length} sheet${rows.length === 1 ? '' : 's'}</b>`, '', String(checked), String(failed),
    failed ? `${rows.filter((o) => o.qc.fails).length} order(s) held` : 'all clear', '', ''];
  return repSec('Inspection register', `${rows.length} inspection sheet${rows.length === 1 ? '' : 's'}`,
    repTable(cols, body, foot, 'No inspection sheet has been filled in yet.'), no);
}

/* ── the sheet ───────────────────────────────────────────── */

/**
 * The firm, as it is printed.
 *
 * Name, address, GSTIN and contact come from Settings → Documents - the same
 * block a tax invoice uses, so a register and an invoice cannot disagree about
 * who issued them. Blank fields simply do not appear; nothing is invented.
 */
function repFirm() {
  const c = (S.d.settings && S.d.settings.company) || {};
  const lines = [];
  if (c.address) lines.push(String(c.address).split('\n').filter(Boolean).join(', '));
  const place = [c.city, c.state, c.pincode].filter(Boolean).join(' · ');
  if (place) lines.push(place);
  const ids = [c.gstin ? `GSTIN ${c.gstin}` : '', [c.phone, c.email].filter(Boolean).join(' · ')]
    .filter(Boolean).join('  ·  ');
  if (ids) lines.push(ids);
  return { name: c.name || 'ARS Solartech', lines };
}

/** The label/value strip under the masthead: what this sheet is, in four facts. */
function repMetaStrip(items) {
  return `<div class="rep-meta">${items
    .map(([k, v]) => `<span><i>${esc(k)}</i> <b>${v}</b></span>`)
    .join('')}</div>`;
}

/**
 * The masthead.
 *
 * The lockup already carries the firm's name and the line under it, so the
 * block beside it holds only what a logo cannot say: where the firm is, its
 * GSTIN, and how to reach it. `plain` drops that block on documents that print
 * both parties in full a few lines lower (an invoice), so the address is not
 * stated twice on one page.
 */
function repHead(meta, stampNo, plain) {
  const firm = repFirm();
  return `<header class="rep-head">
    <div class="rep-brand">
      <img class="rep-logo" src="/ars-logo-full.png" alt="ARS Solartech - All Renewable Solutions" />
      ${plain || !firm.lines.length ? '' : `<div class="rep-firm">${firm.lines
        .map((l) => `<span>${esc(l)}</span>`).join('')}</div>`}
    </div>
    <div class="rep-title">
      <h1>${esc(meta.title)}</h1>
      <p>${esc(meta.sub)}</p>
      <span class="rep-no">${esc(stampNo || repDocNo(meta.code))}</span>
    </div>
  </header>
  ${repMetaStrip(meta.meta || [
    ['As on', esc(repDate(S.d && S.d.today))],
    ['Document', esc(stampNo || repDocNo(meta.code))],
  ])}`;
}

/**
 * The foot.
 *
 * "Prepared by <person>" was wrong for a register: the sheet is produced by the
 * system from the register, not typed by whoever happened to press Print, and a
 * name there reads as an author who may not have seen it. So the foot names the
 * system, the minute, and the document number - the three facts an auditor
 * actually uses. Who changed what lives in the audit log, not on the paper.
 */
function repFoot(meta) {
  const firm = repFirm();
  return `<footer class="rep-foot">
    <span>${esc(firm.name)} · All Renewable Solutions</span>
    <span class="rep-foot-doc">${esc(meta.docNo || repDocNo(meta.code))}</span>
    <span>Generated by ARS · ${esc(repStamp())}</span>
  </footer>`;
}

function repFrame(meta, sections, tail, opts = {}) {
  return `<div class="rep${opts.editing ? ' editing' : ''}">
    <div class="rep-bar no-print">
      <a class="rep-back" href="${esc((opts.back && opts.back.href) || '#/reports')}"
        title="${esc((opts.back && opts.back.title) || 'Every report in one place')}">
        ${icon('chevron')}<span>${esc((opts.back && opts.back.label) || 'Back')}</span>
      </a>
      <div class="rep-bar-mid">${opts.mid || ''}</div>
      <span class="rep-bar-actions">
        <span class="hint" data-doc-typing hidden></span>
        ${opts.bar || ''}
        ${opts.pdfHref
          ? `<a class="btn primary small" href="${esc(opts.pdfHref)}" download
               title="A4 · the same file the customer is mailed">${icon('download')}<span>Download PDF</span></a>`
          : opts.pdf
          ? `<button class="btn primary small" data-act="doc-download" data-kind="${esc(opts.pdf.kind)}" data-id="${esc(opts.pdf.id)}"
               title="A4 · the same file the customer is mailed, edits and all">${icon('download')}<span>Download PDF</span></button>`
          : `<button class="btn primary small" data-act="report-print"
               title="Choose “Save as PDF” in the print dialog to keep a copy">${icon('download')}<span>Download PDF</span></button>`}
      </span>
    </div>
    ${opts.sent || ''}
    <div class="rep-sheet">
      ${opts.cover || repHead(meta, meta.docNo, meta.plain)}
      ${sections.join('')}
      ${tail || ''}
      ${repFoot(meta)}
    </div>
    ${opts.side || ''}
  </div>`;
}

/**
 * One customer's statement of account.
 *
 * The rows and the four figures come from the server, built by the same function
 * that paints the PDF: a statement is the one sheet where a rupee of drift
 * between what the screen says and what the customer was mailed gets argued
 * about on the phone, so there is one model and two ways of drawing it.
 */
function loadStatement(id) {
  if (S.statement && S.statement.id === id && (S.statement.loading || S.statement.data || S.statement.error)) return;
  S.statement = { id, loading: true, data: null, error: '' };
  api('/api/statement/' + encodeURIComponent(id))
    .then((res) => {
      if (!S.statement || S.statement.id !== id) return;
      S.statement = { id, loading: false, data: res.statement || null, error: '' };
      render();
    })
    .catch((e) => {
      if (!S.statement || S.statement.id !== id) return;
      S.statement = { id, loading: false, data: null, error: e.message || 'Could not be built' };
      render();
    });
}

function viewStatement(id) {
  const C = S.customers || {};
  if (!C.rows && !C.loading) loadCustomers();
  loadStatement(id);

  const st = S.statement && S.statement.id === id ? S.statement : { loading: true };
  const data = st.data;
  const customer = (C.rows || []).find((c) => c.id === id);

  const picker = (C.rows || []).length > 1
    ? `<label class="rep-switch no-print"><span>Customer</span>
        <select data-statement-customer aria-label="Open another customer's statement">
          ${(C.rows || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))
            .map((c) => `<option value="${esc(c.id)}" ${c.id === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select></label>`
    : '';

  const canPriced = cap('order') || cap('send');
  const meta = {
    title: 'Statement of account',
    sub: (data && data.buyer && data.buyer.name) || (customer && customer.name) || 'Customer',
    code: 'STM',
    docNo: (data && data.docNo) || 'STMT',
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Customer', esc((data && data.buyer && data.buyer.name) || (customer && customer.name) || '-')],
      ['GSTIN', esc((data && data.buyer && data.buyer.gstin) || (customer && customer.gstin) || '-')],
      ['Orders', String((data && data.summary && data.summary[0] && data.summary[0][1]) || '-').split('·')[0].trim()],
    ],
  };

  let body;
  if (st.error) {
    body = `<section class="rep-sec">
      <div class="empty" style="padding:30px 4px">${esc(st.error)}
        <div style="margin-top:12px"><a class="btn ghost small" href="#/customers">Back to customers</a></div>
      </div></section>`;
  } else if (!data) {
    body = `<section class="rep-sec"><div class="empty" style="padding:30px 4px">Building the statement…</div></section>`;
  } else {
    const rows = data.rows || [];
    const total = (k) => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
    body = `<section class="rep-sec">
      <div class="rep-sec-head"><h2><span class="rep-sec-no">1</span>Invoices</h2>
        <span>${rows.length} document${rows.length === 1 ? '' : 's'}</span></div>
      <div class="rep-sum">${(data.summary || []).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      <table class="rep-table">
        <thead><tr><th>Invoice</th><th>Date</th><th>Order</th><th class="num">Qty (MT)</th>
          <th class="num">Rate</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr>
            <td><b>${esc(r.no)}</b>${r.project ? `<small>${esc(r.project)}</small>` : ''}</td>
            <td>${esc(r.date)}</td>
            <td class="mono">${esc(r.order)}</td>
            <td class="num">${n1(r.qty)}</td>
            <td class="num">${r.rate === null ? 'not priced' : esc(inr(r.rate))}</td>
            <td class="num">${esc(inr(r.basic))}</td>
            <td class="num">${r.total === null ? '-' : esc(inr(r.tax))}</td>
            <td class="num"><b>${esc(inr(r.total))}</b></td>
          </tr>`).join('')
          : `<tr><td colspan="8" class="empty">No invoice has been raised against this customer yet.</td></tr>`}
        </tbody>
        ${rows.length ? `<tfoot><tr><td colspan="3"><b>Total invoiced</b></td>
          <td class="num"><b>${n1(total('qty'))}</b></td>
          <td></td><td class="num"><b>${esc(inr(total('basic')))}</b></td>
          <td class="num"><b>${esc(inr(total('tax')))}</b></td>
          <td class="num"><b>${esc(inr(total('total')))}</b></td></tr></tfoot>` : ''}
      </table>
      <p class="rep-note">${esc(data.note || '')}</p>
    </section>`;
  }

  return repFrame(meta, [body], '', {
    back: { href: '#/customers', label: 'Customers', title: 'Back to the customer master' },
    mid: picker,
    pdfHref: canPriced ? `/api/statement/${encodeURIComponent(id)}/pdf?download=1` : '',
  });
}

/* Lines to sign. An order file that leaves the building is a record of an
 * agreement, so it has somewhere for the names to go - written by hand, which is
 * what a signature is for. The issuer line says who the paper is from; the
 * person who printed it is not the point. */
function repSign(labels) {
  const [a, b, c] = labels || ['For ARS Solartech', 'Checked by', 'Customer acknowledgement'];
  const line = (label) => `<div><span>${esc(label)}</span><b>\u00a0</b></div>`;
  return `<div class="rep-sign">${line(a)}${line(b)}${line(c)}</div>`;
}

/** The order's own file: everything about one order on one sheet. */
/**
 * Section 05 - the shop floor check - and the certificate that is only that
 * section. One body, two documents: the sheet that carries it as part of the
 * order, and the inspection certificate the QC desk hands over on its own.
 */
function repInspectionBody(o, pairFn) {
  const q = o.qc;
  const pair = pairFn || ((k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`);
  if (!q || !q.n) {
    return `<p class="rep-note">No inspection sheet has been filled in for this order yet. Lines checked,
      failures and the verdict are entered on the order, and this certificate is drawn from them.</p>`;
  }
  const verdict = q.fails ? repTag(`${q.fails} failed`, 'red') : repTag('cleared', 'green');
  // The counts are the register's. Who checked it, and what they wrote about it,
  // are words on the certificate - the two lines the pencil may type on here.
  const remark = q.remark || (Array.isArray(q.failed) && q.failed.length
    ? `Failed: ${q.failed.join(', ')}` : 'Nothing failed.');
  return `<div class="rep-grid three">
      ${pair('Lines checked', String(q.n))}
      ${pair('Failed', String(q.fails || 0))}
      ${pair('Verdict', verdict)}
      ${pair('Checked by', esc(q.by || '-'), 'qc.checkedBy')}
      ${pair('On', esc(fmt(q.at)))}
      ${pair('Stage signed off', (o.a && o.a.qc) ? esc(fmt(o.a.qc)) : 'not signed off')}
    </div>
    <p class="rep-remarks"><b>Remarks</b> ${docVal('qc.remark', esc(remark))}</p>`;
}

function repInspectionSec(o) {
  return repSec('Inspection', 'the shop floor check before loading', repInspectionBody(o));
}

/** The inspection certificate on its own: the same section, and nothing else. */
function viewReportQc(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) return '';
  const meta = {
    title: `Inspection certificate ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'QC',
    docNo: `ARS/QC/${o.id}`,
    bar: '',
    meta: [['As on', esc(repDate(S.d && S.d.today))], ['Order', esc(o.id)]],
  };
  return repFrame(meta, [repInspectionSec(o)], repSign(['Inspected by', 'Checked by', 'Approved by']), {});
}

/**
 * The customer's copy: what was ordered, what is coming, and what was checked.
 *
 * It is a different document from the internal file, not the same one with a
 * different heading. The internal file is how the office runs the job - every
 * stage against its plan, who holds it, what slipped, the office's own remarks
 * and the inspection's findings. None of that is a customer's business. What is:
 * the order as agreed, at what rate, what has been delivered and what is left,
 * and whether the load was checked before it left.
 */
function viewReportCustomer(id, opts = {}) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) return '';
  const disp = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const val = orderValue(o);
  const sent = disp.reduce((sum, d) => sum + (Number(d.qty) || 0), 0);
  const meta = {
    title: `Order confirmation ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'CNF',
    docNo: `ARS/CNF/${o.id}`,
    bar: opts.bar || '',
    meta: [['As on', esc(repDate(S.d && S.d.today))], ['Order', esc(o.id)]],
  };
  // The words on this copy are the same words as on the office's: a project
  // name corrected here is corrected on both, because it is one order. The
  // figures are not - quantity and value are worked out from the rate.
  const pair = (k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`;
  const ordered = `<div class="rep-grid">
      ${pair('Project', esc(o.project || '-'), 'order.project')}
      ${pair('Structure', esc(o.structure_type || '-'), 'order.structure')}
      ${pair('Capacity', o.kwp ? `${n1(o.kwp)} kWp` : '-', 'order.capacity')}
      ${pair('Quantity', docNum('mt', `${n1(o.mt)} MT`))}
      ${pair('Rate', val.rate === null ? 'not recorded' : `${inr(val.rate)} / MT`)}
      ${pair('Order value', val.basic === null ? '-' : inr(val.basic))}
      ${pair('PO date', esc(fmt(o.po_date)), 'order.poDate')}
      ${pair('Delivery by', esc(fmt(o.due_date)), 'order.dueDate')}
      ${pair('Our reference', esc(o.id), 'refs.ourRef')}
    </div>`;
  const rows = disp.map((d) => [
    `<b class="mono">${esc(d.batch || d.id)}</b>`,
    n1(d.qty),
    d.adate ? esc(fmt(d.adate)) : `planned ${esc(fmt(d.pdate))}`,
    esc(d.vehicle || '-'),
    [d.invoice ? `Invoice ${esc(d.invoice)}` : 'Challan', d.eway ? `E-way ${esc(d.eway)}` : '']
      .filter(Boolean).join(' · '),
  ]);
  const deliveries = disp.length
    ? repTable(
      [{ h: 'Delivery', w: 18 }, { h: 'Qty (MT)', w: 14, num: true }, { h: 'Date', w: 22 },
        { h: 'Vehicle', w: 20 }, { h: 'Papers', w: 26 }],
      rows,
      [`<b>${disp.length} load${disp.length === 1 ? '' : 's'}</b>`, n1(sent), '',
        '', `${n1(Math.max(0, (Number(o.mt) || 0) - sent))} MT to come`],
      'Nothing has been dispatched yet.',
    )
    : `<p class="rep-note">Nothing has been dispatched yet. The first load will be listed here, with its
        vehicle and its papers.</p>`;
  const q = o.qc;
  const quality = q && q.n
    ? `<div class="rep-grid three">
        ${pair('Lines inspected', String(q.n))}
        ${pair('Result', q.fails ? repTag(`${q.fails} put right`, 'amber') : repTag('all cleared', 'green'))}
        ${pair('Inspected on', esc(fmt(q.at)))}
      </div>`
    : `<p class="rep-note">The inspection happens before the first load leaves. Its result is added to this
        page when it is done.</p>`;
  const terms = String((S.d.settings && S.d.settings.company && S.d.settings.company.terms) || '').trim();
  const termsSec = [repSec('Terms', 'as agreed with the order',
    `<p class="rep-terms">${docVal('terms', terms ? esc(terms).replace(/\n/g, '<br />') : 'No terms recorded for this workspace yet - press Edit and write them.')}</p>`)];
  return repFrame(meta, [
    repSec('What was ordered', 'the order as agreed', ordered),
    repSec('Deliveries', 'what has gone, and what is still to come', deliveries),
    repSec('Quality', 'checked before the load leaves', quality),
    ...termsSec,
  ], repSign(['For ARS Solartech', 'Received by the customer']), opts);
}

/**
 * The customer's confirmation on its own page - what its row's Print opens, and
 * the only way to print this document rather than the office file behind it.
 */
function viewReportCustomerPage(id) {
  loadDocs();
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  return viewReportCustomer(o.id, {
    bar: docBar('customer', o.id),
    sent: docSentLine('customer', o.id),
    editing: docEditing('customer', o.id),
    pdf: { kind: 'customer', id: o.id },
    back: { href: `#/report/order/${encodeURIComponent(o.id)}`, label: 'Back to the order' },
    mid: `<span class="rep-bar-note">Customer order report ${esc(o.id)} - no stages, no office remarks</span>`,
  });
}

function viewReportOrder(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  loadDocs();
  const editing = docEditing('order', o.id);
  const meta = {
    title: `Order ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'ORD',
    docNo: `ARS/ORD/${o.id}`,
    bar: docBar('order', o.id),
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Order', esc(o.id)],
    ],
  };
  // `key` names the line for the pencil. A line with no key is a figure the
  // register owns - quantity, money - and typing over it on paper would only
  // put the sheet out of step with the book it came from.
  const pair = (k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`;
  const particulars = `<div class="rep-grid">
    ${pair('Customer', esc(o.customer || '-'), 'buyer.name')}
    ${pair('Project', esc(o.project || '-'), 'order.project')}
    ${pair('Structure', esc(o.structure_type || '-'), 'order.structure')}
    ${pair('Capacity', o.kwp ? `${n1(o.kwp)} kWp` : '-', 'order.capacity')}
    ${pair('Quantity', `${n1(o.mt)} MT`)}
    ${pair('Priority', esc(o.priority || '-'), 'order.priority')}
    ${pair('PO date', esc(fmt(o.po_date)), 'order.poDate')}
    ${pair('Confirmed', esc(fmt(o.conf_date)), 'order.confDate')}
    ${pair('Due date', esc(fmt(o.due_date)), 'order.dueDate')}
    ${pair('Sales owner', esc(o.sales_owner || '-'), 'order.salesOwner')}
    ${pair('Stage now', esc((o.live && o.live.stage) || '-'))}
    ${pair('Status', repStatus(o), 'order.status')}
  </div>
  ${o.remarks ? `<p class="rep-remarks"><b>Remarks</b> ${docVal('notes', esc(o.remarks))}</p>` : ''}`;

  const stages = (S.d.meta.stages || []).filter((m, i, a) => a.findIndex((x) => x.key === m.key) === i);
  const stageRows = stages.map((m) => {
    const planned = m.key === 'sal' ? o.conf_date : o.live && o.live.plan ? o.live.plan[m.key] : null;
    const actual = (o.a && o.a[m.key]) || null;
    const slip = planned && actual ? daysBetween(planned, actual) : null;
    return [
      esc(m.label || m.key),
      esc(m.dept || '-'),
      esc(fmt(planned)),
      actual ? esc(fmt(actual)) : repTag('pending', 'grey'),
      slip === null ? '-' : slip > 0 ? repTag(`${slip}d late`, 'red') : slip < 0 ? `${Math.abs(slip)}d early` : 'on time',
    ];
  });
  const stageTable = repTable(
    [{ h: 'Stage', w: 30 }, { h: 'Department', w: 18 }, { h: 'Planned', w: 17 },
      { h: 'Actual', w: 17 }, { h: 'Against plan', w: 18 }],
    stageRows, null, 'No stages configured.');

  const mine = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const dispRows = mine.map((d) => [
    `<b class="mono">${esc(d.batch || d.id)}</b>`,
    n1(d.qty),
    esc(fmt(d.pdate)),
    d.adate ? esc(fmt(d.adate)) : repTag('pending', 'amber'),
    esc(d.vehicle || '-'),
    esc(d.transporter || '-'),
    [d.invoice ? `Inv ${esc(d.invoice)}` : '', d.eway ? `E-way ${esc(d.eway)}` : '', d.lr ? `LR ${esc(d.lr)}` : '']
      .filter(Boolean).join(' · ') || '-',
  ]);
  const sent = mine.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const dispTable = repTable(
    [{ h: 'Batch', w: 12 }, { h: 'Qty', w: 8, num: true }, { h: 'Planned', w: 12 }, { h: 'Actual', w: 12 },
      { h: 'Vehicle', w: 16 }, { h: 'Transporter', w: 16 }, { h: 'Papers', w: 24 }],
    dispRows,
    [`<b>${mine.length} load${mine.length === 1 ? '' : 's'}</b>`, n1(sent), '', '', '', '', `${n1(Math.max(0, (Number(o.mt) || 0) - sent))} MT to go`],
    'Nothing dispatched on this order yet.');

  const qcBody = repInspectionBody(o, pair);

  const val = orderValue(o);
  const valueBody = val.rate === null
    ? `<div class="rep-grid">
        ${pair('Rate', docNum('rate', 'not recorded'))}
        ${pair('Quantity', docNum('mt', `${n1(val.mt)} MT`))}
        ${pair('Order value', 'no value until the rate is entered')}
      </div>
      <p class="rep-note">This order has no rate recorded, so it has no value and no lorry on it can be
        invoiced. Press Edit and type the rate here - it is written to the order, and every document that
        mentions money reads it from there.</p>`
    : `<div class="rep-grid">
        ${pair('Rate', docNum('rate', `${inr(val.rate)} / MT`))}
        ${pair('Quantity', docNum('mt', `${n1(val.mt)} MT`))}
        ${pair('Order value', inr(val.basic))}
        ${pair('GST', docNum('gst', val.gst === null ? 'not recorded' : `${val.gst}%`))}
        ${pair('GST amount', val.tax === null ? '-' : inr(val.tax))}
        ${pair('Order total', inr(val.total))}
        ${pair('Invoiced on lorries', inr(val.sentValue))}
        ${pair('Balance to invoice', inr(val.balance))}
      </div>
      <p class="rep-note">${n1(val.sent)} MT of ${n1(val.mt)} MT has left. Each lorry's invoice is its quantity
        against this rate, so the figures move together when the order is re-priced.</p>`;

  const sections = [
    repSec('Particulars', `${n1(o.mt)} MT · ${o.kwp ? n1(o.kwp) + ' kWp' : 'capacity not recorded'}`, particulars),
    repSec('Value', val.rate === null ? 'not priced' : `${inr(val.rate)} per MT`, valueBody),
    repSec('Production stages', 'planned against actual', stageTable),
    repSec('Dispatches', `${mine.length} load${mine.length === 1 ? '' : 's'} · ${n1(sent)} MT sent`, dispTable),
    repInspectionSec(o),
  ];
  return repFrame(meta, sections, repSign(), {
    bar: meta.bar,
    mid: repOrderSwitch(o.id),
    back: {
      href: `#/report/order/${encodeURIComponent(o.id)}`,
      label: 'Documents',
      title: 'Everything that can be taken out of this order',
    },
    sent: docSentLine('order', o.id),
    editing,
    pdf: { kind: 'order', id: o.id },
  });
}

const REP_SECTIONS = [
  ['01', 'Summary', 'the book at a glance'],
  ['02', 'Order book', 'every order, and who holds it'],
  ['03', 'Dispatch register', 'every lorry load'],
  ['04', 'Invoice register', 'numbers, taxable value and tax'],
  ['05', 'Inspection register', 'what was checked, and what failed'],
];

function repSingleHtml(kind) {
  const meta = REPORTS[kind];
  if (!meta) return viewReports();
  const orders = S.d.orders || [];
  const disp = S.d.dispatches || [];
  const docNo = repDocNo(meta.code);

  if (kind === 'full') {
    const mt = orders.reduce((s, o) => s + (Number(o.mt) || 0), 0);
    const sent = disp.reduce((s, d) => s + (Number(d.qty) || 0), 0);
    const late = orders.filter((o) => o.live && o.live.rag === 'RED').length;
    const invoices = disp.filter((d) => d.invoice).length;
    const figures = [
      [String(orders.length), 'orders on the book', `${orders.filter((o) => o.status === 'open').length} open · ${late} late`],
      [n1(mt), 'MT booked', 'across every order'],
      [n1(sent), 'MT despatched', `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`],
      [String(invoices), 'invoices raised', 'with a number on them'],
    ];
    // A slim running line at the top of every section page: on a six-page pack
    // the reader who drops it on the floor should still know whose it is and
    // which document it belongs to.
    const run = `<div class="rep-run"><span>${esc(repFirm().name)}</span><span>${esc(docNo)}</span></div>`;
    const secs = [
      repSummarySec('01'), repOrdersSec('02'), repDispatchSec('03'), repInvoicesSec('04'), repQcSec('05'),
    ].map((html) => html.replace('<section class="rep-sec">', `<section class="rep-sec">${run}`));
    return repFrame({ ...meta, docNo }, secs,
      repSign(['For ARS Solartech', 'Checked by', 'Approved by']),
      { cover: repCover({ ...meta, docNo }, REP_SECTIONS, figures) });
  }

  const single = kind === 'orders' ? repOrdersSec()
    : kind === 'dispatch' ? repDispatchSec()
      : kind === 'invoices' ? repInvoicesSec()
        : repQcSec();
  const count = kind === 'orders'
    ? `${orders.length} order${orders.length === 1 ? '' : 's'}`
    : kind === 'dispatch'
      ? `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`
      : kind === 'invoices'
        ? `${disp.filter((d) => d.invoice).length} invoice${disp.filter((d) => d.invoice).length === 1 ? '' : 's'}`
        : `${orders.filter((o) => o.qc && o.qc.n).length} inspection sheet${orders.filter((o) => o.qc && o.qc.n).length === 1 ? '' : 's'}`;
  return repFrame({
    ...meta,
    docNo,
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Records', esc(count)],
    ],
  }, [single]);
}

/**
 * The projects on the reports page, filtered by what is typed.
 *
 * A register answers "what is on the book"; this answers the other question, the
 * one that sends somebody hunting through Orders: "give me that one project's
 * file". Every order is a project for a customer, so the row shows both, and
 * what it opens is the same sheet the drawer's Report button prints.
 *
 * The list is capped at 24 rows on screen so a hundred-and-fifty-order workspace
 * does not turn the hub into a scroll; the full report and the registers are
 * still every row, and the box narrows the list in place.
 */
/**
 * The four things that happen to every order, as one line of dots.
 *
 * A stage name alone ("Material procurement") says where the order is but not
 * how far it has come; four checkpoints say both, and they are read off the
 * dates that are already on the order rather than stored a second time.
 */
// [what the eye reads, the key the dates are stored under, what it is waiting
// for when it has not happened yet]
const REP_STEPS = [
  ['Booked', 'sal', 'booking'],
  ['Production', 'pro', 'production'],
  ['QC', 'qc', 'QC'],
  ['Dispatched', 'dsp', 'dispatch'],
];

function repStepDone(o, key) {
  const a = o.a || {};
  const hasLorry = (S.d.dispatches || []).some((d) => d.order_id === o.id && d.adate);
  if (key === 'sal') return !!(o.conf_date || a.sal);
  if (key === 'pro') return !!(a.pf || a.ps);
  if (key === 'qc') return !!(a.qc || (o.qc && o.qc.n));
  if (key === 'dsp') return !!(a.dsp || hasLorry);
  return false;
}

/** The line of dots, with the checkpoint the order is standing on marked. */
function repSteps(o, wide) {
  const done = REP_STEPS.map(([, k]) => repStepDone(o, k));
  const at = done.indexOf(false);
  return `<span class="rr-steps${wide ? ' wide' : ''}">${REP_STEPS.map(([label], i) => {
    const cls = done[i] ? ' done' : i === at ? ' here' : '';
    return `<i class="rr-step${cls}"><s></s><em>${label}</em></i>`;
  }).join('')}</span>`;
}

/** Where the order stands, in the colour the dashboard already uses for it. */
function repStageTone(o) {
  const rag = (o.live && o.live.rag) || '';
  return rag === 'RED' || rag === 'LATE' ? 'red' : rag === 'AMBER' ? 'amber' : 'green';
}

/**
 * Every order, as a row you open.
 *
 * The row carries what somebody scanning the book needs before they click: who
 * it is for, what it is, how far it has got, and what state it is in. The small
 * buttons on the right are the three documents that are asked for most - print,
 * PDF, invoice - so the common errand is one click, not three.
 */
function repPickRows() {
  const q = String(S.repPick || '').trim().toLowerCase();
  const status = String(S.repStatus || '').trim();
  const all = (S.d.orders || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!all.length) {
    return `<p class="sub-line" style="margin:0;padding:4px 2px">No orders yet - raise one from
      <a href="#/orders">Orders</a> and its file appears here.</p>`;
  }
  const byStatus = status
    ? all.filter((o) => String((o.live && o.live.stage) || 'not started') === status)
    : all;
  const hit = !q ? byStatus : byStatus.filter((o) => [o.id, o.ref, o.customer, o.project, o.structure_type, o.sales_owner]
    .some((v) => String(v || '').toLowerCase().includes(q)));
  if (!hit.length) {
    const why = status ? ` in “${esc(status)}”` : '';
    return `<p class="sub-line" style="margin:0;padding:4px 2px">Nothing matches${why}${q ? ` “${esc(S.repPick)}”` : ''}.</p>`;
  }
  return hit.map((o) => {
    const inv = (S.d.dispatches || []).filter((d) => d.order_id === o.id && d.invoice)
      .sort((a, b) => String(a.adate || '').localeCompare(String(b.adate || '')))[0];
    return `<div class="rep-row" data-act="rep-open" data-id="${esc(o.id)}" role="button" tabindex="0">
      <span class="rr-id">${esc(o.id)}</span>
      <span class="rr-main">
        <b>${esc(o.customer || '-')}</b>
        <small>${esc(o.project || 'order file')} · ${n1(o.mt)} MT</small>
      </span>
      ${repSteps(o)}
      <span class="rr-status ${repStageTone(o)}">${esc((o.live && o.live.stage) || 'not started')}</span>
      <span class="rr-due">${esc(fmt(o.due_date))}</span>
      <span class="rr-acts">
        <button type="button" class="icon-btn" data-act="rep-sheet" data-id="${esc(o.id)}"
          title="The A4 sheet - print it or save it as PDF" aria-label="Print the A4 sheet">${icon('file')}</button>
        <button type="button" class="icon-btn" data-act="rep-pdf" data-id="${esc(o.id)}"
          title="Download the PDF" aria-label="Download the PDF">${icon('download')}</button>
        ${inv ? `<button type="button" class="icon-btn" data-act="rep-invoice" data-id="${esc(inv.id)}"
          title="Invoice ${esc(inv.invoice)}" aria-label="Open the invoice">${icon('paperclip')}</button>` : ''}
      </span>
      <span class="rep-go" aria-hidden="true">${icon('chevron')}</span>
    </div>`;
  }).join('');
}

/** One element out of a page, for the preview pane: no second drawing. */
function repHtmlOf(html, sel) {
  const host = document.createElement('div');
  host.innerHTML = html;
  const el = host.querySelector(sel);
  return el ? el.outerHTML : '';
}

/**
 * Is this document finished enough to be downloaded?
 *
 * A document is made of facts - a lorry that has left, an invoice number, an
 * inspection that was filled in - and until those exist the sheet is a draft.
 * The draft can still be previewed (that is how you see what is missing), but
 * the Download is only offered when the document is real, and says in two words
 * what it is waiting for when it is not.
 */
function repDocState(o, doc, lorry) {
  const ready = { ready: true, note: 'Ready for download' };
  if (doc === 'history') return { ready: false, note: 'A log, not paper' };
  if (doc === 'invoice') {
    if (!lorry) return { ready: false, note: 'No lorry yet' };
    return lorry.invoice ? ready : { ready: false, note: 'Invoice number pending' };
  }
  if (doc === 'lorry') {
    if (!lorry) return { ready: false, note: 'No lorry yet' };
    return lorry.adate ? ready : { ready: false, note: 'Not dispatched yet' };
  }
  if (doc === 'qc') {
    return o.qc && o.qc.n ? ready : { ready: false, note: 'Inspection pending' };
  }
  // The sheet is the whole order, so it is complete when the order is: every
  // checkpoint walked. Before that it prints as a draft, and the first thing
  // still missing names itself.
  const waiting = REP_STEPS.find(([, key]) => !repStepDone(o, key));
  return waiting ? { ready: false, note: `Waiting for ${waiting[2]}` } : ready;
}

/** The order's own sheet, small, for the preview beside the list. */
function repSheetPreview(id) {
  return repHtmlOf(viewReportOrder(id), '.rep-sheet');
}

/**
 * One order: what can be taken out of it on the left, the chosen document on
 * the right.
 *
 * The sheet answers "show me the order". This page answers the question before
 * it - which document do you want? - and choosing one draws it in the pane
 * beside, so the choice is made looking at what you get. Nothing downloads
 * until the Download in the pane's own bar is pressed: the list chooses, the
 * pane acts. The pencil on that bar edits whatever is drawn - the order, or the
 * invoice of one lorry - and saves it to the document itself.
 */
function viewReportOrderDocs(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  const disp = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const priced = cap('order') || cap('send');
  const sent = disp.reduce((sum, d) => sum + (Number(d.qty) || 0), 0);
  const last = disp[disp.length - 1] || null;
  const qc = o.qc || null;
  // Three states, three words: nothing checked yet, checked and clean, checked
  // with something found. "QC Pending" over a sheet full of failures would be a
  // lie the office would have to correct by opening the order.
  const qcBadge = qc && qc.n ? (qc.fails ? 'QC Findings' : 'QC Ready') : 'QC Pending';

  // The pencil is not hidden behind the sending power: the document is the
  // office's own paper, and a refusal (if the server has one) is reported when
  // Save is pressed rather than by making the button disappear.
  const canEdit = cap('order') || cap('send') || cap('qc');
  const lorries = disp.length === 1 ? '1 Lorry' : `${disp.length} Lorry`;

  // Which document is on the right. Every row opens something - a report that
  // cannot be drawn yet shows the blank it would be drawn from, and the way to
  // fill that in - because a row that navigates away is a row that lied about
  // being a report.
  const sel = S.repDoc && typeof S.repDoc === 'object' ? S.repDoc : { doc: 'full', lorry: '' };
  const DOCS = ['full', 'pdf', 'invoice', 'lorry', 'qc', 'history'];
  const doc = DOCS.includes(sel.doc) ? sel.doc : 'full';
  const lorry = disp.find((d) => d.id === sel.lorry) || last;

  // Which document the pane is actually drawing: the customer's confirmation is
  // its own paper, so its pencil, its Save and its Share are its own too.
  const drawnKind = doc === 'pdf' ? 'customer' : doc === 'invoice' && lorry ? 'invoice' : 'order';
  const drawnId = doc === 'invoice' && lorry ? lorry.id : o.id;
  const editing = docEditing(drawnKind, drawnId);
  const editKind = doc === 'invoice' && lorry ? 'invoice' : 'order';
  const editId = doc === 'invoice' && lorry ? lorry.id : o.id;

  /**
   * One row per document, in the order an office asks for them. A row chooses;
   * nothing on this list downloads or navigates.
   */
  const act = (opt) => {
    const attrs = `type="button" ${opt.act || ''}`;
    return `<button class="rep-act${opt.on ? ' on' : ''}${opt.ready ? ' ready' : ' wait'}" ${attrs}
      ${opt.title ? `title="${esc(opt.title)}"` : ''} ${opt.on ? 'aria-current="true"' : ''}>
      <span class="ra-ico">${icon(opt.icon)}</span>
      <span class="ra-main">
        <b>${esc(opt.head)}<span class="ra-badge">${esc(opt.badge)}</span></b>
        <small>${esc(opt.sub)}</small>
      </span>
      <span class="ra-go">
        <span class="ra-go-line">${esc(opt.go)}${icon('chevron')}</span>
        ${opt.ready
        ? `<span class="ra-ready">${icon('check')}Ready for download</span>`
        : opt.note ? `<span class="ra-wait">${esc(opt.note)}</span>` : ''}
      </span>
    </button>`;
  };

  const pick = (kind, lorryId) => `data-act="rep-pick-doc" data-doc="${kind}" data-lorry="${esc(lorryId || '')}"`;
  const pickTitle = 'Opens it here - nothing downloads and nothing navigates until you ask it to';

  const fullState = repDocState(o, 'full');
  const pdfState = repDocState(o, 'pdf');
  const invState = repDocState(o, 'invoice', lorry);
  const lorryState = repDocState(o, 'lorry', lorry);
  const qcState = repDocState(o, 'qc');
  const historyState = { ready: false, note: 'A log, not paper' };

  // The lorry chips only matter when there is more than one load: each invoice
  // is about one lorry, so each one is picked by its number.
  const lorryChips = disp.length > 1 ? `<div class="ra-chips">
      ${disp.map((d) => `<button type="button" class="rep-chip${doc === 'invoice' && lorry && d.id === lorry.id ? ' on' : ''}"
        ${pick('invoice', d.id)} title="Draw the invoice for load ${esc(d.batch || d.id)}">
        ${esc(d.invoice || d.batch || 'challan')}</button>`).join('')}
    </div>` : '';

  // What the pane shows for a document that has nothing to be drawn from yet:
  // the reason, and the one place that would give it something.
  const blank = (head, why, goLabel, goAct) => `<div class="prev-blank">
      <span class="prev-blank-ico">${icon('file')}</span>
      <b>${esc(head)}</b>
      <p>${esc(why)}</p>
      <button type="button" class="btn ghost small" ${goAct}>${esc(goLabel)}${icon('chevron')}</button>
    </div>`;

  const openOrder = `data-act="open-order" data-id="${esc(o.id)}"`;

  // The paper trail: what has actually left this order, from the one record of
  // sends the app already keeps.
  const trail = () => {
    const rows = [];
    const add = (kind, key, what) => {
      const hit = docs().sends[`${docStore(kind)}:${key}`];
      if (hit) rows.push({ what, hit });
    };
    add('order', o.id, 'Order sheet');
    disp.forEach((d) => add('invoice', d.id, d.invoice ? `Invoice ${d.invoice}` : `Challan ${d.batch || d.id}`));
    rows.sort((a, b) => String(b.hit.sent_at).localeCompare(String(a.hit.sent_at)));
    return `<div class="prev-trail">
      ${rows.length ? rows.map(({ what, hit }) => `<div class="prev-trail-row">
          <span class="dot ${hit.channel === 'whatsapp' ? 'amber' : 'green'}"></span>
          <span><b>${esc(what)}</b> - ${esc(hit.channel === 'whatsapp' ? 'handed to WhatsApp' : 'mailed')} ${esc(stampShort(hit.sent_at))}${hit.to_addr ? ` to ${esc(hit.to_addr)}` : ''}</span>
        </div>`).join('') : `<p class="prev-trail-none">Nothing has been sent from this order yet. Every change made to it is on the audit trail.</p>`}
      <button type="button" class="btn ghost small" data-act="rep-history" data-id="${esc(o.id)}">
        ${icon('clock')}<span>Go to the full audit trail</span>${icon('chevron')}</button>
    </div>`;
  };

  const body = doc === 'history' ? trail()
    : doc === 'invoice' && !lorry
      ? blank('No invoice yet', 'An invoice is drawn from one lorry load. Add a dispatch and the invoice for that lorry appears here.',
        'Go to the order to add one', openOrder)
      : doc === 'lorry' && !lorry
        ? blank('No lorry note yet', 'The note is made when a lorry is loaded: vehicle, batch, weight and the signatures on the gate.',
          'Go to the order to add a dispatch', openOrder)
        : doc === 'invoice'
          ? repHtmlOf(viewReportInvoice(lorry.id), '.rep-sheet')
          : doc === 'lorry'
            ? repHtmlOf(viewKit(o.id, lorry.id), '.kit-sheet')
            : doc === 'qc'
              ? repHtmlOf(viewReportQc(o.id), '.rep-sheet')
              : doc === 'pdf'
                ? repHtmlOf(viewReportCustomer(o.id), '.rep-sheet')
                : repSheetPreview(o.id);

  const title = doc === 'invoice'
    ? (lorry ? (lorry.invoice ? `Tax invoice ${lorry.invoice}` : `Challan - load ${lorry.batch || lorry.id}`) : 'Tax invoice')
    : doc === 'lorry' ? (lorry ? `Lorry note - load ${lorry.batch || lorry.id}` : 'Lorry note')
      : doc === 'qc' ? 'Quality inspection certificate'
        : doc === 'pdf' ? `Customer order report ${o.id}`
          : doc === 'history' ? 'Paper trail' : `Internal order dossier ${o.id}`;
  // Which paper this is, in one word, beside the title: the two reports used to
  // look identical, and the only way to tell them apart was a name in a list.
  const KIND = {
    full: ['Internal', 'grey'], pdf: ['For the customer', 'green'], invoice: ['Tax document', 'amber'],
    lorry: ['For the driver', 'blue'], qc: ['Quality', 'amber'], history: ['Internal log', 'grey'],
  };
  const kind = KIND[doc] || KIND.full;
  const eyebrow = doc === 'qc' ? 'Section 05 of the sheet' : doc === 'history' ? 'Paper trail and history'
    : doc === 'pdf' ? 'What the customer is given' : doc === 'full' ? 'The office copy' : 'Live A4 preview';
  const state = doc === 'history' ? { ready: false, note: 'A log, not paper' } : repDocState(o, doc, lorry);

  // Where the missing information is entered, at the end of the preview where
  // the eye already is when it asks "so what do I do now?".
  const goTo = (() => {
    if (doc === 'history') {
      return `<button type="button" class="prev-go-link" data-act="rep-history" data-id="${esc(o.id)}">
        Go to the full audit trail${icon('chevron')}</button>`;
    }
    if (doc === 'invoice' && lorry) {
      return lorry.invoice
        ? `<a class="prev-go-link" href="#/report/invoice/${encodeURIComponent(lorry.id)}">Go to the invoice page${icon('chevron')}</a>`
        : `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to enter the invoice number${icon('chevron')}</button>`;
    }
    if ((doc === 'invoice' || doc === 'lorry') && !lorry) {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to add a dispatch${icon('chevron')}</button>`;
    }
    if (doc === 'lorry') {
      return lorry.adate
        ? `<a class="prev-go-link" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}">Go to the lorry note${icon('chevron')}</a>`
        : `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - this load has not left yet${icon('chevron')}</button>`;
    }
    if (doc === 'qc') {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to fill in the inspection${icon('chevron')}</button>`;
    }
    if (doc === 'pdf') {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - the delivery schedule and the rate come from it${icon('chevron')}</button>`;
    }
    return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - stages, remarks and dispatches${icon('chevron')}</button>`;
  })();

  const footNote = doc === 'qc'
    ? 'The inspection is section 05 of the order sheet - it is filled in on the order itself.'
    : doc === 'lorry'
      ? 'The lorry note the driver carries - the same paper that goes in the cab.'
      : doc === 'pdf'
        ? 'Only what the customer needs: no stages, no departments, no office remarks. Download writes this file.'
        : doc === 'history'
          ? 'What has actually left this order, and when.'
          : 'The whole sheet, end to end - the paper itself is A4. Press Edit, then click any line and write.';

  // The pane's own bar: download, edit, save - about the document drawn.
  const dlAttr = state.ready ? '' : 'disabled aria-disabled="true"';
  const dlTitle = state.ready
    ? 'Download this document as a PDF'
    : `Draft only - ${state.note.toLowerCase()}. Preview it, but there is nothing final to download yet.`;
  const dl = doc === 'history' ? ''
    : doc === 'invoice' && lorry
      ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-doc-pdf" data-kind="invoice" data-id="${esc(lorry.id)}"
           title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
      : doc === 'lorry' && lorry
        ? `<a class="btn primary small" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}"
             title="Open the lorry note to print it">${icon('file')}<span>Open to print</span></a>`
        : doc === 'pdf'
          ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-doc-pdf" data-kind="customer" data-id="${esc(o.id)}"
               title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
          : (doc === 'full' || doc === 'qc') && priced
            ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-pdf" data-id="${esc(o.id)}"
                 title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
          : '';

  const printBtn = doc === 'history' ? ''
    : doc === 'invoice' && lorry
      ? `<a class="btn ghost small" href="#/report/invoice/${encodeURIComponent(lorry.id)}"
           title="Open the invoice on its own page">${icon('file')}<span>Print</span></a>`
      : doc === 'lorry' && lorry
        ? `<a class="btn ghost small" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}"
             title="Open the lorry note on its own page">${icon('file')}<span>Print</span></a>`
        : doc === 'pdf'
          ? `<a class="btn ghost small" href="#/report/customer/${encodeURIComponent(o.id)}"
               title="Open the customer's confirmation on its own page - print or save from there">${icon('file')}<span>Print</span></a>`
          : (doc === 'full' || doc === 'qc')
            ? `<a class="btn ghost small" href="#/report/order/${encodeURIComponent(o.id)}/sheet"
                 title="Open the sheet on its own page - print or save from there">${icon('file')}<span>Print</span></a>`
            : '';

  // Edit and Save are always on the bar, in one place, beside Download: the
  // pencil was hidden behind a power nobody could see, which is the same as not
  // having it.
  // A blank page and a log have nothing to edit: the pencil would open a
  // different document's fields while the pane says there is no document.
  // The inspection certificate can be typed on only when there is an inspection
  // to write about; a pencil over an empty page would be a button that lies.
  const qcTypable = !!(o.qc && o.qc.n);
  const editTarget = doc === 'full' || doc === 'pdf' || (doc === 'qc' && qcTypable) || (doc === 'invoice' && !!lorry);
  const editBtns = canEdit && editTarget
    ? editing
      ? `<button type="button" class="btn primary small" data-act="doc-edit-save"
            title="Keep this edit on the document itself">${icon('check')}<span>Save</span></button>
         <button type="button" class="btn ghost small" data-act="doc-edit-cancel"
            title="Leave it as it was">${icon('chevron')}<span>Cancel</span></button>`
      : `<button type="button" class="btn ghost small" data-act="doc-edit"
            title="Edit any line on this document">${icon('pencil')}<span>Edit</span></button>`
    : '';

  return `<div class="rep-docs-page">
    <div class="rep-docs-top no-print">
      <a class="rep-back" href="#/reports" title="Every report in one place">
        ${icon('chevron')}<span>Back to Reports</span></a>
      <span class="rep-docs-hint no-print">${icon('file')}
        One report, one A4 sheet - each section starts on its own page</span>
    </div>

    <div class="rep-split">
      <div class="card tight rep-order-pane">
        <div class="ro-head">
          ${repOrderSwitch(o.id)}
          <span class="rr-status ${repStageTone(o)}">${esc((o.live && o.live.stage) || 'not started')}</span>
        </div>
        <p class="ro-meta">${n1(o.mt)} MT booked · due ${esc(fmt(o.due_date))}${sent ? ` · ${n1(sent)} MT gone` : ''}</p>
        ${repSteps(o, true)}

        <p class="rep-eyebrow">Select document to generate</p>
        <div class="rep-acts">
          ${act({
    on: doc === 'full', icon: 'file', head: 'Internal Order Dossier', badge: 'Office copy',
    sub: 'Everything about the job: particulars, value, every stage against its plan, the lorries and the inspection.',
    go: doc === 'full' ? 'Active Preview' : 'Preview', act: pick('full'), title: pickTitle,
    ready: fullState.ready, note: fullState.note,
  })}
          ${act({
    on: doc === 'pdf', icon: 'users', head: 'Customer Order Report', badge: 'For the customer',
    sub: 'The confirmation the customer is given: what was ordered and at what rate, the deliveries, the quality check and the terms. No internal stages, no office remarks.',
    go: doc === 'pdf' ? 'Active Preview' : 'Preview', act: pick('pdf'), title: pickTitle,
    ready: pdfState.ready, note: pdfState.note,
  })}
          ${act({
    on: doc === 'invoice', icon: 'file', head: 'Tax Invoice', badge: 'Billing',
    sub: lorry
      ? `GST tax invoice for one lorry load, worked out from the rate on the order.${lorry.invoice ? '' : ' This load has no number yet, so it prints as a challan.'}`
      : 'An invoice is drawn from one lorry load - it opens blank until a lorry goes out.',
    go: doc === 'invoice' ? 'Active Preview' : 'Preview', act: pick('invoice', lorry ? lorry.id : ''), title: pickTitle,
    ready: invState.ready, note: invState.note,
  })}
          ${act({
    on: doc === 'lorry', icon: 'truck', head: 'Dispatch & Lorry Note', badge: lorry ? lorries : '0 Lorry',
    sub: 'Delivery challan, vehicle number slip and gate pass for the driver.',
    go: doc === 'lorry' ? 'Active Preview' : 'Preview', act: pick('lorry', lorry ? lorry.id : ''), title: pickTitle,
    ready: lorryState.ready, note: lorryState.note,
  })}
          ${lorryChips}
          ${act({
    on: doc === 'qc', icon: 'check', head: 'Quality Inspection Certificate', badge: qcBadge,
    sub: qc && qc.n
      ? `${qc.n} lines checked${qc.fails ? `, ${qc.fails} failed` : ', nothing failed'} - drawn with the sheet.`
      : 'Pre-dispatch quality check report and dimensions - filled in on the order.',
    go: doc === 'qc' ? 'Active Preview' : 'Preview', act: pick('qc'), title: pickTitle,
    ready: qcState.ready, note: qcState.note,
  })}
          ${act({
    on: doc === 'history', icon: 'clock', head: 'Paper Trail and History', badge: 'Internal log',
    sub: 'Timestamped log of every stage move and every document sent - the office record, not the customer one.',
    go: doc === 'history' ? 'Active Preview' : 'Preview', act: pick('history'), title: pickTitle,
    ready: historyState.ready, note: historyState.note,
  })}
        </div>
      </div>

      <div class="card tight rep-prev-pane">
        <div class="prev-head">
          <div>
            <p class="h-eyebrow">${esc(eyebrow)}</p>
            <div class="prev-title">
              <h3>${esc(title)}</h3>
              <span class="prev-kind ${kind[1]}">${esc(kind[0])}</span>
            </div>
            ${doc === 'history' ? ''
      : state.ready
        ? `<span class="prev-state ok">${icon('check')}Ready for download</span>`
        : `<span class="prev-state wait">${esc(state.note)}</span>`}
          </div>
          <div class="prev-acts">
            ${dl}
            ${editBtns}
            ${printBtn}
            ${cap('send') && editTarget
      ? `<button type="button" class="btn ghost small" data-act="doc-send"
              title="Mail this document to somebody">${icon('send')}<span>Share</span></button>` : ''}
          </div>
        </div>
        ${editing ? `<p class="prev-edit-hint no-print">${icon('pencil')}
          <span>Click any line on the sheet and write over it - then Save, on the bar.</span></p>` : ''}
        <div class="prev-body${doc === 'lorry' ? ' kit' : ''}${editing ? ' editing' : ''}" id="repPreview">${body}</div>
        <p class="prev-foot">${esc(footNote)}</p>
        ${goTo}
      </div>
    </div>
  </div>`;
}

/**
 * The sheet's own project switcher: the bar of an order report can change which
 * order it is showing without going back to the list first.
 */
function repOrderSwitch(currentId) {
  const orders = (S.d.orders || []).slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (orders.length < 2) return '';
  return `<label class="rep-switch no-print"><span>Project</span>
    <select data-report-order aria-label="Open another project's report">
      ${orders.map((o) => `<option value="${esc(o.id)}" ${o.id === currentId ? 'selected' : ''}>${esc(o.id)} - ${esc(o.customer || 'customer')}${o.project ? ' · ' + esc(o.project) : ''}</option>`).join('')}
    </select></label>`;
}

/** The reports page: what can be printed, and what is on each one. */
function viewReports() {
  // Warm the document cache from here: the hub is one click away from every
  // sheet, so by the time one opens its pencil marks and its last send are
  // already in hand and the paper never repaints after it is drawn.
  loadDocs();
  const orders = S.d.orders || [];
  const disp = S.d.dispatches || [];
  const invoices = disp.filter((d) => d.invoice).length;
  const sheets = orders.filter((o) => o.qc && o.qc.n).length;
  const live = orders.filter((o) => o.status !== 'closed').length;
  const livePct = orders.length ? Math.round((live / orders.length) * 100) : 0;
  const unbilled = disp.filter((d) => !d.invoice).length;
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

  // "1 lorry loads" is the kind of thing that makes a page feel machine-written,
  // so every count on the page is said in words.
  const count = {
    full: many(orders.length, 'order', 'orders'),
    orders: `${orders.length} on the book`,
    dispatch: many(disp.length, 'load', 'loads'),
    invoices: `${invoices} numbered`,
    qc: `${sheets} filled in`,
  };

  const sentLeave = (rows) => rows.filter((d) => d.adate).length;
  const kpi = (opt) => `<div class="rep-kpi${opt.lead ? ' lead' : ''}">
    <div class="rk-top"><span class="rk-k">${esc(opt.label)}</span><span class="rk-ico">${icon(opt.icon)}</span></div>
    <b class="rk-n">${esc(String(opt.value))}</b>
    <div class="rk-foot">${opt.foot || ''}</div>
  </div>`;

  const pill = (text, tone) => `<span class="rk-pill ${tone}">${esc(text)}</span>`;

  // The five cards the page opens on: what is on the book, and the one document
  // that leaves the building for the customer.
  const cards = `<div class="rep-kpis">
    ${kpi({
    label: 'Orders on the book', icon: 'box', value: orders.length,
    foot: `${pill(live ? `${live} active` : 'none active', live ? 'green' : 'grey')}
      <span class="rk-bar" title="${livePct}% of the book is still moving"><i style="width:${livePct}%"></i></span>`,
  })}
    ${kpi({
    label: 'Lorry loads', icon: 'truck', value: disp.length,
    foot: pill(disp.length ? `${many(sentLeave(disp), 'load', 'loads')} gone` : 'No dispatches', disp.length ? 'blue' : 'grey'),
  })}
    ${kpi({
    label: 'Invoices raised', icon: 'file', value: invoices,
    foot: pill(invoices ? (unbilled ? `${unbilled} pending billing` : 'All numbered') : 'Pending billing',
      unbilled ? 'amber' : invoices ? 'green' : 'grey'),
  })}
    ${kpi({
    label: 'Inspection filled', icon: 'check', value: sheets,
    foot: `${pill(sheets ? (orders.some((o) => o.qc && o.qc.n && o.qc.fails) ? 'Findings' : 'Verified') : 'None yet',
    sheets ? (orders.some((o) => o.qc && o.qc.n && o.qc.fails) ? 'amber' : 'green') : 'grey')}
      ${sheets ? `<span class="rk-check">${icon('check')}</span>` : ''}`,
  })}
    ${kpi({
    label: 'Customer report', icon: 'users', value: 'Client Summary', lead: true,
    foot: `<a class="rk-link" href="#/report/full">Export Ledger ${icon('chevron')}</a>`,
  })}
  </div>`;

  /**
   * A register, as a card: what it is, what it holds, how much of it there is.
   * The five used to be five thin rows, which read as a menu; a card says what
   * you get before you click it.
   */
  const doc = (kind) => {
    const meta = REPORTS[kind];
    return `<a class="rep-doc" href="#/report/${kind}">
      <span class="rep-doc-ico">${icon(meta.icon)}</span>
      <span class="rep-doc-main">
        <b>${esc(meta.title)}</b>
        <span>${esc(meta.sub)}</span>
      </span>
      <span class="rep-doc-count">${esc(count[kind])}</span>
      <span class="rep-go" aria-hidden="true">${icon('chevron')}</span>
    </a>`;
  };

  const tab = S.repTab === 'book' ? 'book' : 'orders';
  const stages = [...new Set(orders.map((o) => String((o.live && o.live.stage) || 'not started')))].sort();

  return `<div class="rep-hub">
    ${cards}

    <div class="card tight rep-main">
      <div class="rep-toolbar no-print">
        <div class="set-tabs" role="tablist" aria-label="Reports">
          <button type="button" role="tab" class="set-tab${tab === 'orders' ? ' on' : ''}"
            aria-selected="${tab === 'orders'}" data-act="rep-tab" data-tab="orders">
            ${icon('box')}<span>All orders</span><span class="rep-tab-n">${orders.length}</span></button>
          <button type="button" role="tab" class="set-tab${tab === 'book' ? ' on' : ''}"
            aria-selected="${tab === 'book'}" data-act="rep-tab" data-tab="book">
            ${icon('grid')}<span>Whole book</span></button>
        </div>
        ${tab === 'orders' ? `<div class="rep-tools">
          <select class="rep-status" data-rep-status aria-label="Filter orders by what stage they are at">
            <option value="">All statuses</option>
            ${stages.map((st) => `<option value="${esc(st)}" ${st === S.repStatus ? 'selected' : ''}>${esc(st)}</option>`).join('')}
          </select>
          <label class="search-wrap rep-search">
            ${icon('search')}
            <input class="search" data-rep-search value="${esc(S.repPick || '')}" autocomplete="off"
              placeholder="Search order ID, customer, or project" aria-label="Find an order" />
          </label>
        </div>` : ''}
      </div>

      ${tab === 'orders' ? `
        <div class="rep-list-head">
          <div>
            <b>Recent orders</b>
            <p class="sub-line">Click any order to open its live A4 preview, invoice, lorry note and QC sheet.</p>
          </div>
          <a class="btn ghost small" href="#/report/dispatch"
            title="Every lorry load, with its vehicle, invoice and e-way bill">${icon('box')}<span>Quick Dispatch Pack</span></a>
        </div>
        <div class="rep-pick-list" id="repPickList">${repPickRows()}</div>`
    : `<div class="rep-list-head">
          <div>
            <b>The whole book</b>
            <p class="sub-line">Every register, everything on it - not a page of it.</p>
          </div>
        </div>
        <div class="rep-docs">${doc('full')}${doc('orders')}${doc('dispatch')}${doc('invoices')}${doc('qc')}</div>`}

      <p class="rep-hint-line">Every sheet carries the ARS lockup, a document number and the
        minute it was made, so two copies can be told apart.</p>
    </div>
  </div>`;
}

function viewReport() {
  const r = S.report || {};
  if (r.kind === 'order') {
    return r.part === 'sheet' ? viewReportOrder(r.id) : viewReportOrderDocs(r.id);
  }
  // An invoice is a document about one lorry load, not a register.
  if (r.kind === 'invoice') return viewReportInvoice(r.id);
  // The customer's own document has its own address, so a printed copy is the
  // customer's copy and a bookmark reopens it.
  if (r.kind === 'customer' && r.id) return viewReportCustomerPage(r.id);
  return repSingleHtml(r.kind || 'full');
}

/* ── money ────────────────────────────────────────────────────
 * One price, on the order, and everything else derived from it.
 *
 * The temptation with money is to store totals - an invoice value here, an
 * order value there - and then to spend the rest of the product's life finding
 * the places where two of them disagree. So nothing is stored but ₹/MT and the
 * GST percent on the order; a lorry's invoice is its quantity against that
 * rate, worked out when the sheet is drawn. Change the rate and every document
 * changes with it, together.
 */

function round2(n) {
  const x = Number(n);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
}

/** ₹ with the grouping an Indian invoice uses: ₹12,34,567.00 */
function inr(v) {
  // Absent is a dash, not a zero: "not priced" and "₹0.00" are different
  // claims, and only one of them belongs on paper.
  if (v === null || v === undefined || v === '') return '-';
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  const parts = Math.abs(n).toFixed(2).split('.');
  const digits = parts[0];
  const head = digits.length > 3 ? digits.slice(0, -3) : '';
  const tail = digits.slice(-3);
  const grouped = head ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail : tail;
  return `${n < 0 ? '-' : ''}₹${grouped}.${parts[1]}`;
}

/** ₹12,34,567 → "Twelve lakh thirty-four thousand five hundred sixty-seven" */
const MONEY_ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const MONEY_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function words999(n) {
  const out = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) out.push(`${MONEY_ONES[h]} hundred`);
  if (rest) {
    if (rest < 20) out.push(MONEY_ONES[rest]);
    else out.push(MONEY_TENS[Math.floor(rest / 10)] + (rest % 10 ? '-' + MONEY_ONES[rest % 10] : ''));
  }
  return out.join(' ');
}

/** The amount in words, the way a tax invoice carries it. */
function amountInWords(v) {
  const n = Math.round(Math.abs(Number(v) || 0) * 100);
  const rupees = Math.floor(n / 100);
  const paise = n % 100;
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  const bits = [];
  if (crore) bits.push(`${words999(crore)} crore`);
  if (lakh) bits.push(`${words999(lakh)} lakh`);
  if (thousand) bits.push(`${words999(thousand)} thousand`);
  if (rest) bits.push(words999(rest));
  const main = bits.length ? bits.join(' ') : 'zero';
  // One rupee, two rupees; one paisa, fifty paise. Small thing, but an invoice
  // that says "one rupees" is an invoice somebody else typed.
  const tail = paise ? ` and ${words999(paise)} ${paise === 1 ? 'paisa' : 'paise'}` : '';
  // A line on a document, not a sentence: it begins with a capital and ends in
  // "only", the way an Indian invoice has always read it.
  const text = `${main} ${rupees === 1 ? 'rupee' : 'rupees'}${tail} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The order's own price, or null when nobody has priced it yet. */
function orderRate(o) {
  const r = o ? Number(o.rate) : NaN;
  return Number.isFinite(r) && r > 0 ? r : null;
}
function orderGst(o) {
  const g = o && o.gst !== null && o.gst !== undefined && o.gst !== '' ? Number(o.gst) : NaN;
  return Number.isFinite(g) && g >= 0 ? g : null;
}

/**
 * What one lorry is worth.
 *
 * `basic` is quantity × rate, `tax` is that against the order's GST percent,
 * and `total` is what the customer owes for this load. Anything unpriced comes
 * back null rather than zero: a document must be able to say "not priced",
 * which a number cannot.
 */
function invoiceOf(d, o) {
  const qty = Number(d && d.qty) || 0;
  const rate = orderRate(o);
  const gst = orderGst(o);
  const basic = rate === null ? null : round2(qty * rate);
  const tax = basic === null || gst === null ? null : round2((basic * gst) / 100);
  const total = basic === null ? null : round2(basic + (tax || 0));
  return { qty, rate, gst, basic, tax, total };
}

/** An order's whole value, and how much of it has been invoiced. */
function orderValue(o) {
  const rate = orderRate(o);
  const gst = orderGst(o);
  const mt = Number(o && o.mt) || 0;
  const basic = rate === null ? null : round2(mt * rate);
  const tax = basic === null || gst === null ? null : round2((basic * gst) / 100);
  const sent = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const sentValue = rate === null ? null : round2(sent * rate);
  return {
    rate, gst, mt, basic, tax,
    total: basic === null ? null : round2(basic + (tax || 0)),
    sent, sentValue,
    balance: basic === null ? null : round2(basic - sentValue),
  };
}

/** A state name, folded, for comparing two of them. */
function foldState(v) {
  return String(v || '').toLowerCase().replace(/[^a-z]/g, '');
}

/** The buyer's master record, when the customer list is already in hand. */
function customerOf(o) {
  const rows = (S.customers && S.customers.rows) || [];
  const name = String((o && o.customer) || '').trim().toLowerCase();
  if (!name) return null;
  return rows.find((c) => String(c.name || '').trim().toLowerCase() === name) || null;
}

/**
 * Where the GST splits.
 *
 * Two states known and different: one IGST line. The same state: CGST and SGST
 * halves. A state missing on either side: no split is claimed at all - a single
 * GST line is honest, inventing a place of supply is not.
 */
function gstSplit(o) {
  const firm = (S.d.settings && S.d.settings.company) || {};
  const cust = customerOf(o);
  const a = foldState(firm.state);
  const b = foldState(cust && cust.state);
  if (!a || !b) return { kind: 'single', why: !a ? 'the firm state is not set' : 'the customer state is not set' };
  return a === b ? { kind: 'intra' } : { kind: 'inter' };
}

/* ── the invoice / challan for one lorry ───────────────────────
 * A lorry leaves with two possible papers.
 *
 * If the order carries a rate, the load has a value and the paper is an
 * invoice: quantity × rate, GST split by place of supply, the total in words.
 * If the order has not been priced, the same load still needs paper to travel
 * with, and the honest name for that is a delivery challan - quantities and
 * transport details, no money columns at all. It never prints ₹0.00 for an
 * amount nobody has agreed to.
 */

function invLine(label, value) {
  return `<div class="inv-line"><span>${esc(label)}</span><b>${value}</b></div>`;
}

function invAddress(name, lines) {
  const filled = lines.filter(Boolean).map((l) => `<span>${esc(l)}</span>`).join('');
  return `<div class="inv-box">
    <h3>${esc(name)}</h3>
    ${filled || '<span class="rep-none-cell">address not recorded</span>'}
  </div>`;
}

function viewReportInvoice(id) {
  const d = (S.d.dispatches || []).find((x) => x.id === id);
  if (!d) {
    return `<div class="empty" style="padding:60px 12px">
      That dispatch is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  const o = (S.d.orders || []).find((x) => x.id === d.order_id) || null;
  const firm = (S.d.settings && S.d.settings.company) || {};
  const inv = invoiceOf(d, o);
  const priced = inv.basic !== null;
  const kind = priced ? 'invoice' : 'challan';

  // The buyer's address and GSTIN live in the customer master, which is not in
  // the snapshot. One small request, cached for the session; a viewer without
  // the order power simply gets the name and no split, which is still true.
  if (S.customers.rows === null && !S.customers.loading && cap('order')) loadCustomers();
  loadDocs();
  const master = customerOf(o);
  const loading = S.customers.rows === null && S.customers.loading;

  const split = priced ? gstSplit(o) : { kind: 'single' };
  // An invoice is raised when the goods go. A priced load still on the floor is
  // a proforma - calling it a tax invoice before the lorry moves would be a
  // claim about a supply that has not happened.
  const title = !priced ? 'Delivery challan'
    : !d.adate ? 'Proforma invoice'
      : firm.gstin ? 'Tax invoice' : 'Invoice';
  const docNo = d.invoice ? String(d.invoice) : `ARS/DC/${d.order_id}${d.batch ? '/' + d.batch : ''}`;
  const editing = docEditing(kind, d.id);
  const meta = {
    title,
    sub: priced
      ? `${d.batch ? 'Batch ' + d.batch + ' · ' : ''}${n1(d.qty)} MT against order ${d.order_id}`
      : `${d.batch ? 'Batch ' + d.batch + ' · ' : ''}${n1(d.qty)} MT against order ${d.order_id} - goods move, no value is invoiced`,
    code: 'INV',
    docNo,
    plain: true,
    bar: docBar(kind, d.id),
    meta: [
      ['Date', esc(repDate(d.adate || d.pdate))],
      ['Order', esc(d.order_id)],
      ['Raised by', 'ARS'],
    ],
  };

  /* Every printed line is resolved once: an edit for this sheet, else what the
     register and the customer master say. Blank edits simply fall through. */
  const name = docField(kind, d.id, 'buyer.name', (o && o.customer) || 'Customer');
  const addrEdit = docField(kind, d.id, 'buyer.address', '');
  const gstin = docField(kind, d.id, 'buyer.gstin', (master && master.gstin) || '');
  const contact = docField(kind, d.id, 'buyer.phone', '') || docField(kind, d.id, 'buyer.email', '')
    || (master ? [master.phone, master.email].filter(Boolean).join(' · ') : '');
  const masterAddr = master
    ? [master.address ? String(master.address).replace(/\n/g, ', ') : '',
      [master.city, master.state, master.pincode].filter(Boolean).join(' · ')].filter(Boolean).join('\n')
    : '';
  const addrText = addrEdit || masterAddr;

  const buyerBox = `<div class="inv-box">
    <h3>${docVal('buyer.name', esc(name))}</h3>
    ${loading && !addrText ? '<span class="rep-none-cell">loading the customer master…</span>'
      : docBlock('buyer.address', addrText ? esc(addrText) : '<span class="rep-none-cell">address not recorded</span>')}
    <span>${docVal('buyer.gstin', gstin ? `GSTIN ${esc(gstin)}` : '<span class="rep-none-cell">GSTIN not recorded</span>')}</span>
    ${contact ? `<span>${docVal('buyer.phone', esc(contact))}</span>` : ''}
  </div>`;

  const firmLines = [
    firm.address ? firm.address.split('\n').join(', ') : '',
    [firm.city, firm.state, firm.pincode].filter(Boolean).join(' · '),
    firm.gstin ? `GSTIN ${firm.gstin}` : 'GSTIN not recorded',
    [firm.phone, firm.email].filter(Boolean).join(' · '),
  ];
  const parties = `<div class="inv-parties">
    ${invAddress(firm.name || 'ARS Solartech', firmLines)}
    ${buyerBox}
  </div>`;

  const description = docField(kind, d.id, 'item.description',
    `Solar mounting structure${o && o.structure_type ? ' - ' + o.structure_type : ''}`);
  const hsn = docField(kind, d.id, 'item.hsn', '');
  const unit = docField(kind, d.id, 'item.unit', 'MT');
  const item = `<table class="rep-table inv-items">
    <colgroup>${priced
      ? '<col style="width:46%"><col style="width:10%"><col style="width:12%"><col style="width:16%"><col style="width:16%">'
      : '<col style="width:52%"><col style="width:12%"><col style="width:18%"><col style="width:18%">'}</colgroup>
    <thead><tr><th>Description</th><th>HSN / SAC</th><th class="num">Qty (${esc(unit)})</th>${priced ? '<th class="num">Rate</th><th class="num">Taxable value</th>' : '<th class="num">Dispatched</th>'}<th class="num">${priced ? 'GST' : 'Vehicle'}</th></tr></thead>
    <tbody><tr>
      <td>${docVal('item.description', `<b>${esc(description)}</b>`)}
        <small>${o && o.project ? esc(o.project) + ' · ' : ''}Order ${esc(d.order_id)}${d.batch ? ' · batch ' + esc(d.batch) : ''}</small></td>
      <td>${docVal('item.hsn', hsn ? esc(hsn) : '<span class="rep-none-cell">-</span>')}</td>
      <td class="num">${docNum('qty', n1(d.qty))}</td>
      ${priced ? `<td class="num">${docNum('rate', inr(inv.rate))}</td>
        <td class="num">${inr(inv.basic)}</td>
        <td class="num">${docNum('gst', inv.gst === null ? 'not set' : inv.gst + '%')}</td>` : `<td class="num">${esc(fmt(d.adate || d.pdate))}</td>
        <td class="num">${docVal('transport.vehicle', esc(docField(kind, d.id, 'transport.vehicle', d.vehicle || '-')))}</td>`}
    </tr></tbody>
  </table>`;

  const taxRows = priced ? (() => {
    const rows = [`<div class="inv-line"><span>Taxable value</span><b>${inr(inv.basic)}</b></div>`];
    if (inv.tax === null) {
      rows.push(`<div class="inv-line muted"><span>GST</span><b>percent not recorded on this order</b></div>`);
    } else if (split.kind === 'intra') {
      const half = round2(inv.tax / 2);
      const other = round2(inv.tax - half);
      rows.push(`<div class="inv-line"><span>CGST @ ${round2(inv.gst / 2)}%</span><b>${inr(half)}</b></div>`);
      rows.push(`<div class="inv-line"><span>SGST @ ${round2(inv.gst - round2(inv.gst / 2))}%</span><b>${inr(other)}</b></div>`);
    } else if (split.kind === 'inter') {
      rows.push(`<div class="inv-line"><span>IGST @ ${inv.gst}%</span><b>${inr(inv.tax)}</b></div>`);
    } else {
      rows.push(`<div class="inv-line"><span>GST @ ${inv.gst}%</span><b>${inr(inv.tax)}</b></div>`);
      rows.push(`<div class="inv-note">Place of supply not recorded - ${esc(split.why)}, so the tax is shown as one line rather than split into CGST and SGST.</div>`);
    }
    return rows.join('');
  })() : '';

  const totals = priced ? `<div class="inv-totals">
    <div class="inv-totals-rows">${taxRows}
      <div class="inv-line total"><span>Invoice total</span><b>${inr(inv.total)}</b></div>
    </div>
    <p class="inv-words"><i>Amount in words</i> <b>${esc(amountInWords(inv.total))}</b></p>
  </div>` : `<p class="inv-note loud">This order has no rate recorded, so this load has no invoice value.
    Add the rate on order ${esc(d.order_id)} to raise an invoice against it - until then this sheet travels as a delivery challan.</p>`;

  const refLine = (label, key, value) => `<div class="inv-line">
    <span>${esc(label)}</span><b>${docVal(key, value)}</b></div>`;
  const refs = `<div class="inv-refs">
    ${invLine('Order', esc(d.order_id))}
    ${invLine('Batch / lot', esc(d.batch || '-'))}
    ${invLine('Dispatched', esc(d.adate ? fmt(d.adate) : 'not yet - planned ' + fmt(d.pdate)))}
    ${refLine('Vehicle', 'transport.vehicle', esc(docField(kind, d.id, 'transport.vehicle', d.vehicle || '-')))}
    ${refLine('Transporter', 'transport.transporter', esc(docField(kind, d.id, 'transport.transporter', d.transporter || '-')))}
    ${refLine('LR / docket', 'transport.lr', esc(docField(kind, d.id, 'transport.lr', d.lr || '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${refLine('E-way bill', 'transport.eway', esc(docField(kind, d.id, 'transport.eway', d.eway || '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${refLine('Our reference', 'refs.ourRef', esc(docField(kind, d.id, 'refs.ourRef', d.id)))}
    ${refLine("Buyer's order", 'refs.buyerOrder', esc(docField(kind, d.id, 'refs.buyerOrder', '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${invLine('Invoice number', d.invoice ? esc(d.invoice) : '<span class="rep-none-cell">not recorded</span>')}
  </div>`;

  // Bank and terms: this sheet's own lines, else the office's standing ones.
  const bank = (() => {
    const edited = {
      name: docField(kind, d.id, 'bank.name', ''), account: docField(kind, d.id, 'bank.account', ''),
      ifsc: docField(kind, d.id, 'bank.ifsc', ''), branch: docField(kind, d.id, 'bank.branch', ''),
      upi: docField(kind, d.id, 'bank.upi', ''),
    };
    const standing = firm.bank || {};
    const pick = (k) => edited[k] || standing[k] || '';
    const rows = [['Bank', 'bank.name'], ['Account', 'bank.account'], ['IFSC', 'bank.ifsc'], ['Branch', 'bank.branch'], ['UPI', 'bank.upi']]
      .map(([label, key]) => [label, key, pick(key.split('.')[1])])
      .filter(([, , v]) => v);
    if (!rows.length) return '';
    return `<div class="inv-block">
      <h4>Bank details</h4>
      ${rows.map(([label, key, v]) => `<div class="inv-line"><span>${esc(label)}</span><b>${docVal(key, esc(v))}</b></div>`).join('')}
    </div>`;
  })();
  const termsText = docField(kind, d.id, 'terms', String(firm.terms || ''));
  const declaration = docField(kind, d.id, 'declaration', String(firm.declaration || ''));
  const notes = docField(kind, d.id, 'notes', '');
  const signatory = docField(kind, d.id, 'signatory', 'Authorised signatory');

  const footBlocks = `<div class="inv-foot-blocks">
    ${bank}
    ${termsText ? `<div class="inv-block"><h4>Terms &amp; conditions</h4>
      <p class="inv-terms doc-val" data-doc-val="terms">${esc(termsText).replace(/\n/g, '<br />')}</p></div>` : ''}
    ${declaration ? `<div class="inv-block wide"><h4>Declaration</h4>
      <p class="inv-terms doc-val" data-doc-val="declaration">${esc(declaration).replace(/\n/g, '<br />')}</p></div>` : ''}
    ${notes ? `<div class="inv-block wide"><h4>Notes</h4>
      <p class="inv-terms doc-val" data-doc-val="notes">${esc(notes).replace(/\n/g, '<br />')}</p></div>` : ''}
  </div>`;

  const signed = `<div class="inv-sign">
    <div class="rep-sign-box"><span>For ${esc(firm.name || 'ARS Solartech')}</span><b>${docVal('signatory', esc(signatory))}</b></div>
    <div class="rep-sign-box"><span>Received by</span><b>Buyer / transporter</b></div>
  </div>`;

  return repFrame(meta, [parties + item + totals + refs + footBlocks + signed], '',
    {
      bar: meta.bar,
      sent: docSentLine(kind, d.id),
      editing,
      pdf: { kind, id: d.id },
    });
}

/* ── documents: the pencil and the envelope ───────────────────
 * Two things happen to a sheet after it is drawn, and both are about the same
 * question: is what the customer receives the thing this office stands behind?
 *
 * **The pencil.** Every line that is the document's own - the buyer block as it
 * prints here, the item description, the transport references, the bank and
 * terms - can be typed over, and the change belongs to that one sheet. A number
 * is different: quantity is the lorry's, rate and GST are the order's, so
 * changing one changes the register too and the panel says so before it happens.
 * A document with no edits prints exactly what the register says.
 *
 * **The envelope.** The PDF is built by the Worker, from the same facts, and
 * mailed with a covering note and a link that needs no login. WhatsApp opens the
 * person's own app rather than pretending to send: what is recorded is the
 * hand-off, which is what actually happened.
 *
 * The edits and the last send are read once for the whole session (one small
 * request) so opening a document never waits for a round trip, and every save
 * updates the local copy from the response - no refetch, no flicker.
 */

/* Which store a URL kind reads from: a challan and an invoice are one sheet. */
// A challan and an invoice are one sheet; the customer's confirmation and the
// order file are one order. The store follows the job, not the paper.
function docStore(kind) { return kind === 'invoice' || kind === 'challan' ? 'invoice' : 'order'; }

function docs() {
  if (!S.docs) S.docs = { edits: {}, sends: {}, loaded: false, loading: false };
  return S.docs;
}

/** One read for the session. Called when a report screen first draws. */
function loadDocs(force) {
  const c = docs();
  if (c.loading || (c.loaded && !force)) return;
  c.loading = true;
  api('/api/docs/sends').then((res) => {
    c.edits = {};
    for (const row of res.edits || []) c.edits[`${row.kind}:${row.id}`] = row;
    c.sends = res.sends || {};
    c.loaded = true;
    c.loading = false;
    if (S.view === 'report') render();
  }).catch(() => { c.loading = false; });
}

function docFieldsOf(kind, id) {
  const row = docs().edits[`${docStore(kind)}:${id}`];
  return (row && row.fields) || {};
}

function docField(kind, id, key, fallback) {
  const v = docFieldsOf(kind, id)[key];
  return v === undefined || v === null || v === '' ? fallback : v;
}

function docLastSend(kind, id) {
  return docs().sends[`${docStore(kind)}:${id}`] || null;
}

function docEditing(kind, id) {
  return !!(S.docEdit && S.docEdit.kind === kind && S.docEdit.id === id);
}

/* ── writing on the paper itself ──────────────────────────────
 * The pencil used to open a drawer beside the sheet: two copies of one
 * document, one of them a form, and what you edited was the copy. This does the
 * obvious thing instead. Press Edit, the sheet becomes a page you can type on,
 * click the word you want and write over it, press Save. There is no second
 * copy, because the element that is on the screen is the field.
 */

/** Every line on the sheet the pencil may write on, in document order. */
function docMarks() {
  return $$('#view [data-doc-val]');
}

/** What those lines say right now - the text an edit starts from. */
function docInlineSnapshot() {
  const out = {};
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val');
    if (key) out[key] = el.textContent;
  }
  return out;
}

/** The figures on the sheet: a number typed here writes to the register. */
function docNumMarks() {
  return $$('#view [data-doc-num-mark]');
}

/** The first number in a line of paper: "₹12,000.00 / MT" is 12000. */
function numFromText(text) {
  // Commas are grouped thousands ("13,250", "1,25,000"), not separators to
  // stop at - "13,250" typed on the paper must save as 13250, not 13.
  const m = String(text == null ? '' : text).replace(/,/g, '').replace(/[^0-9.\-]/g, ' ').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** The figures that changed, keyed the way the register stores them. */
function docNumCollect() {
  const before = (S.docBase && S.docBase.nums) || {};
  const out = {};
  for (const el of docNumMarks()) {
    const key = el.getAttribute('data-doc-num-mark') || '';
    if (!key) continue;
    const now = numFromText(el.textContent);
    if (now === null) continue;
    if (before[key] !== undefined && Math.abs(Number(before[key]) - now) < 1e-9) continue;
    out[key] = now;
  }
  return out;
}

/** A repaint in the middle of a sentence must not throw the sentence away. */
function docInlineRestore(snap) {
  if (!snap) return;
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val');
    if (!key || snap[key] === undefined) continue;
    if (el.getAttribute('contenteditable') !== 'true') continue;
    if (el.textContent !== snap[key]) el.textContent = snap[key];
  }
}

/**
 * The pencil's state, on the sheet: lines already saved read as the edit, and
 * while the pencil is on every line is open for typing.
 */
function paintDocMarks() {
  const marks = docMarks();
  const nums = docNumMarks();
  if (!marks.length && !nums.length) return;
  const doc = currentDoc();
  if (!doc) return;
  const on = docEditing(doc.kind, doc.id);
  const fields = docFieldsOf(doc.kind, doc.id);
  for (const el of marks) {
    const key = el.getAttribute('data-doc-val') || '';
    const saved = key && Object.prototype.hasOwnProperty.call(fields, key)
      ? String(fields[key] == null ? '' : fields[key]) : '';
    el.classList.toggle('doc-live', on);
    // A line with an edit on it reads as the edit, pencil or no pencil: the
    // sheet in front of you is the sheet that was signed off.
    if (saved) el.textContent = saved;
    if (!on) {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      continue;
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
  }
  // The figures: quantity, rate, GST. Typing over one of these writes to the
  // register the figure really lives in, so the paper and the book cannot part.
  // A figure the account has no power over stays printed: the pencil must not
  // offer an edit the server would refuse.
  const powerOf = (key) => (key === 'qty' ? 'disp' : 'order');
  for (const el of nums) {
    const key = el.getAttribute('data-doc-num-mark') || '';
    const may = !!(S.d && S.d.capabilities && S.d.capabilities[powerOf(key)]);
    el.classList.toggle('doc-live', on && may);
    if (!on || !may) {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      el.setAttribute('title', may
        ? 'A figure from the register - press Edit to change it'
        : 'A figure from the register - changing it needs the power that owns it');
      continue;
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('title', 'Change the figure - it writes to the register');
  }
}

/**
 * The lines that actually changed. Only those go to the server, so every line
 * nobody touched keeps following the register - re-price an order and its sheet
 * still moves with it.
 */
function docInlineCollect() {
  const before = (S.docBase && S.docBase.texts) || {};
  const out = {};
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val') || '';
    if (!key) continue;
    const now = String(el.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const was = before[key] === undefined ? null : String(before[key]).replace(/\s+/g, ' ').trim();
    if (was !== null && was === now) continue;
    out[key] = now;
  }
  return out;
}

/** The document the URL is pointing at, if it is one that can be edited or sent. */
function currentDoc() {
  const r = S.report;
  if (!r) return null;
  // On an order's page the pane decides what is being edited: an invoice drawn
  // in it is that invoice, not the order behind it.
  if (r.kind === 'order' && S.repDoc && S.repDoc.doc === 'invoice' && S.repDoc.lorry) {
    return { kind: 'invoice', id: S.repDoc.lorry };
  }
  // The customer's confirmation is drawn from the same order but is its own
  // paper: what is mailed from that row is the confirmation, not the file.
  if (r.kind === 'order' && S.repDoc && S.repDoc.doc === 'pdf' && r.id) {
    return { kind: 'customer', id: r.id };
  }
  if (r.kind === 'order' && r.id) return { kind: 'order', id: r.id };
  if (r.kind === 'customer' && r.id) return { kind: 'customer', id: r.id };
  if ((r.kind === 'invoice' || r.kind === 'challan') && r.id) return { kind: r.kind, id: r.id };
  return null;
}

/** A line the pencil may reach. Always wrapped, so the sheet is the same DOM in
 *  both modes and entering edit mode does not rebuild it (which would jump). */
function docVal(key, html) {
  return `<span class="doc-val" data-doc-val="${esc(key)}">${html}</span>`;
}

/** A block (an address, a terms paragraph) rather than a fragment of a line. */
function docBlock(key, html) {
  return `<div class="doc-val doc-block" data-doc-val="${esc(key)}">${html}</div>`;
}

/** A figure whose real home is the register; the pencil there says where. */
function docNum(key, html) {
  return `<span class="doc-val doc-num" data-doc-num-mark="${esc(key)}">${html}</span>`;
}

function stampShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${repDate(iso)} ${hh}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Whether this document has been sent, and to whom - one line, above the sheet. */
function docSentLine(kind, id) {
  const s = docLastSend(kind, id);
  if (!s) {
    return `<div class="rep-sent no-print"><span class="dot grey"></span>
      <span>Not sent yet.</span>
      ${cap('send') ? '<span class="hint">Send mails the PDF with a link the customer can open.</span>' : ''}</div>`;
  }
  const how = s.channel === 'whatsapp' ? 'Handed to WhatsApp' : 'Mailed';
  return `<div class="rep-sent no-print"><span class="dot green"></span>
    <span><b>${esc(how)}</b> ${esc(stampShort(s.sent_at))}${s.to_addr ? ` · ${esc(s.to_addr)}` : ''}</span>
    <span class="hint">${s.channel === 'whatsapp' ? 'the message opened in the sender’s own WhatsApp' : 'with the PDF attached and a link in the body'}</span></div>`;
}

/**
 * "Ravi is typing…", and "Ravi is also editing this", in one line of the bar.
 *
 * A hint that arrives while somebody is typing must not redraw the sheet: the
 * caret would move and the word would be lost. So there is one element for it,
 * written in place - and only when its text actually changes.
 */
function updateDocHint() {
  const host = document.querySelector('#view [data-doc-typing]');
  if (!host) return;
  const doc = S.docEdit || currentDoc();
  const key = doc && doc.kind && doc.id ? `${docStore(doc.kind)}:${doc.id}` : '';
  const raw = doc && doc.kind && doc.id ? `${doc.kind}:${doc.id}` : '';
  let text = '';
  if (key && LIVE.typing && LIVE.typing.doc && (LIVE.typing.doc === raw || LIVE.typing.doc === key)) {
    text = `${LIVE.typing.name || 'Someone'} is typing…`;
  } else if (doc && doc.kind && doc.id && docEditing(doc.kind, doc.id)) {
    const others = docAlsoEditing(doc.kind, doc.id);
    if (others.length) {
      const names = others.map((p) => p.name || 'Someone').join(', ');
      text = `${names} ${others.length > 1 ? 'are' : 'is'} also editing this - save before they do`;
    }
  }
  if (host.textContent === text) return;
  host.textContent = text;
  host.hidden = !text;
}

/** Kept for the call sites that used it: the hint is the only thing that moves. */
function repaintDocBar() {
  updateDocHint();
}

/** The buttons a document carries, when this account may send. */
function docBar(kind, id) {
  // With the pencil on, the bar is Save and Cancel: the sheet is the editor now,
  // so it is also the only place the edit can be kept or dropped.
  if (docEditing(kind, id)) {
    return `<button class="btn primary small" data-act="doc-edit-save"
        title="Keep this edit on the document itself">${icon('check')}<span>Save</span></button>
      <button class="btn ghost small" data-act="doc-edit-cancel"
        title="Leave it as it was">${icon('chevron')}<span>Cancel</span></button>`;
  }
  // Editing the office's own paper is not the same permission as mailing it out.
  const can = cap('order') || cap('send') || cap('qc');
  return `${can ? `<button class="btn ghost small" data-act="doc-edit">${icon('pencil')}<span>Edit</span></button>` : ''}
    ${cap('send') ? `<button class="btn ghost small" data-act="doc-send">${icon('send')}<span>Send</span></button>` : ''}`;
}

/** Keep the sheet in step while somebody types: the same text, no re-render. */
/** Save the server's PDF - the one the customer is mailed, edits included. */
function openDocFile(kind, id) {
  const a = document.createElement('a');
  a.href = `/api/docs/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/pdf?download=1`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** "Asia/Kolkata" → "IST", "UTC" → "UTC". A label that lies about the zone is
 * worse than no label: the cron reads the zone, not the label. */
function tzShort(tz) {
  const zone = String(tz || 'Asia/Kolkata');
  if (/kolkata|calcutta/i.test(zone)) return 'IST';
  if (/^UTC$/i.test(zone)) return 'UTC';
  const city = zone.split('/').pop() || zone;
  return city.replace(/_/g, ' ');
}

function docPreview(key, value) {
  $$('[data-doc-val]').forEach((el) => {
    if (el.dataset.docVal !== key) return;
    el.textContent = value || '';
    el.classList.toggle('doc-val-empty', !value);
  });
}

/**
 * Who this document goes to, and what can go with it.
 *
 * A customer's own details are the default, because the sheet was drawn for
 * them; everything is editable, because the accounts person on the phone knows
 * the right address and this screen does not.
 */
function docRecipients(kind, id) {
  const d = kind === 'order' ? null : (S.d.dispatches || []).find((x) => x.id === id);
  const o = kind === 'order'
    ? (S.d.orders || []).find((x) => x.id === id)
    : (S.d.orders || []).find((x) => x.id === (d && d.order_id));
  const master = customerOf(o);
  const email = docField(kind, id, 'buyer.email', (master && master.email) || '');
  const phone = docField(kind, id, 'buyer.phone', (master && master.phone) || '');
  return { order: o, dispatch: d, name: (master && master.name) || (o && o.customer) || '', email, phone };
}

/** Every sheet an order owns: its lorries' papers, and its own file. */
function docChoicesForOrder(orderId) {
  const out = [];
  for (const d of (S.d.dispatches || []).filter((x) => x.order_id === orderId)) {
    const o = (S.d.orders || []).find((x) => x.id === orderId);
    const priced = !!o && orderRate(o) !== null;
    out.push({
      kind: priced ? 'invoice' : 'challan',
      id: d.id,
      label: `${priced ? 'Invoice' : 'Challan'} ${d.invoice || d.id} · ${n1(d.qty)} MT${d.vehicle ? ` · ${d.vehicle}` : ''}`,
    });
  }
  out.push({ kind: 'order', id: orderId, label: `Order file ${orderId}` });
  return out;
}

function docSendModal(kind, id) {
  const who = docRecipients(kind, id);
  const orderId = kind === 'order' ? id : (who.dispatch && who.dispatch.order_id) || '';
  const order = (S.d.orders || []).find((x) => x.id === orderId);
  const priced = !!order && orderRate(order) !== null;
  const first = (S.d.dispatches || []).find((x) => x.id === id);
  const docNo = kind === 'order' ? `ARS/ORD/${orderId}`
    : (first && first.invoice ? String(first.invoice) : `ARS/DC/${orderId}${first && first.batch ? '/' + first.batch : ''}`);
  const docLabel = kind === 'order' ? `the order file ${docNo}`
    : `${priced ? 'invoice' : 'delivery challan'} ${docNo}`;
  const choices = docChoicesForOrder(orderId);
  const money = first && priced ? invoiceOf(first, order) : null;
  const defaultMsg = priced && money && money.total !== null
    ? `Please find ${docLabel} attached - ${n1(first.qty)} MT against order ${orderId}, ${inr(money.total)} including GST. The payment terms are on the sheet; write to us if anything needs correcting.`
    : `Please find ${docLabel} attached, against order ${orderId}. The lorry papers travel with the load.`;

  const body = `<div class="doc-send">
    <label class="field"><span>What to send</span>
      <select name="what">
        <option value="self">This document</option>
        <option value="order">Everything on order ${esc(orderId)} (${choices.length} sheets)</option>
        <option value="custom">Choose documents…</option>
      </select></label>
    <div class="doc-custom" hidden>
      ${choices.map((c, i) => `<label class="doc-pick"><input type="checkbox" name="pick" value="${esc(c.kind)}:${esc(c.id)}" ${i === 0 ? 'checked' : ''} />
        <span>${esc(c.label)}</span></label>`).join('')}
    </div>
    <div class="doc-channel" role="radiogroup" aria-label="How to send">
      <button type="button" class="doc-chan on" data-chan="email">${icon('send')}<span>Email</span></button>
      <button type="button" class="doc-chan" data-chan="whatsapp">${icon('phone')}<span>WhatsApp</span></button>
    </div>
    <label class="field doc-to-mail"><span>To</span>
      <input name="to" type="email" value="${esc(who.email)}" placeholder="accounts@customer.co.in" /></label>
    <label class="field doc-to-wa" hidden><span>WhatsApp number</span>
      <input name="phone" value="${esc(who.phone)}" placeholder="98220 11223" /></label>
    <label class="field"><span>Message</span>
      <textarea name="message" rows="4">${esc(defaultMsg)}</textarea></label>
    <p class="hint doc-send-note">The PDF is generated from this document as it stands, edited lines included, and a
      link in the body opens it without a login. Sending is recorded against the ${esc(kind === 'order' ? 'order file' : 'invoice')}.</p>
    <div class="doc-send-actions">
      <button type="button" class="btn ghost small" data-act="doc-link-copy">${icon('link')}<span>Copy link only</span></button>
      <span class="hint" data-doc-send-status></span>
    </div>
  </div>`;

  modal({
    title: 'Send this document',
    sub: who.name ? `${who.name}${who.email ? ` · ${who.email}` : ''}` : 'Pick who receives it',
    body,
    submit: 'Send',
    wide: true,
    closeX: true,
    async onSubmit(data) {
      const status = $('[data-doc-send-status]');
      const channel = S.docChannel === 'whatsapp' ? 'whatsapp' : 'email';
      let list = [{ kind, id }];
      const what = String(data.what || 'self');
      if (what === 'order') list = choices.map((c) => ({ kind: c.kind, id: c.id }));
      if (what === 'custom') {
        list = $$('[name="pick"]:checked').map((el) => {
          const [k, i] = String(el.value).split(':');
          return { kind: k, id: i };
        });
      }
      if (!list.length) throw new Error('Pick at least one document');
      if (status) status.textContent = 'Sending…';
      const res = await apiWithDelta(`/api/docs/${kind}/${id}/send`, 'POST', {
        channel,
        to: channel === 'email' ? data.to : '',
        phone: channel === 'whatsapp' ? data.phone : '',
        message: data.message,
        docs: list,
      });
      apply(res);
      loadDocs(true);
      if (S.docSendsLocal) S.docSendsLocal = null;
      closeModal();
      if (channel === 'whatsapp' && res.waUrl) {
        window.open(res.waUrl, '_blank', 'noopener');
        toast('WhatsApp opened with the message and link - press send there', 'ok');
      } else {
        toast(`Sent to ${res.to}${list.length > 1 ? ` · ${list.length} sheets` : ''}`, 'ok');
      }
      render();
    },
  });

  // Two pieces of wiring that exist only inside this dialog: the channel switch
  // (which swaps the address field) and the document picker.
  const host = $('#modal');
  const chanBtns = $$('[data-chan]', host);
  chanBtns.forEach((b) => b.addEventListener('click', () => {
    S.docChannel = b.dataset.chan;
    chanBtns.forEach((x) => x.classList.toggle('on', x === b));
    const mail = $('.doc-to-mail', host);
    const wa = $('.doc-to-wa', host);
    if (mail) mail.hidden = S.docChannel !== 'email';
    if (wa) wa.hidden = S.docChannel !== 'whatsapp';
  }));
  const what = $('[name="what"]', host);
  const custom = $('.doc-custom', host);
  if (what && custom) {
    what.addEventListener('change', () => {
      custom.hidden = what.value !== 'custom';
    });
  }
}

/** Copy, with a fallback for browsers that refuse the modern API outside a secure context. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// While somebody types in the drawer, the sheet follows on the same keystroke.
// One delegated listener, so re-rendering the drawer never stacks handlers.
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el && el.dataset && el.dataset.docField) docPreview(el.dataset.docField, el.value);
});

/* ── CSV export ────────────────────────────────────────────── */
function downloadCsv(name, text) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportOrders() {
  const head = ['Order', 'Customer', 'Project', 'Structure', 'kWp', 'MT', 'PO date', 'Confirmed', 'Due date',
    'Stage', 'Department', 'Head', 'Forecast dispatch', 'Planned dispatch', 'Buffer days', 'Status',
    'Progress %', 'Dispatched MT', 'Balance MT', 'Priority', 'Sales owner', 'Remarks'];
  const lines = [head.map(csvCell).join(',')];
  for (const o of S.d.orders) {
    lines.push([
      o.id, o.ref, o.customer, o.project, o.structure_type, o.kwp, o.mt, o.po_date, o.conf_date, o.due_date,
      o.live.stage, o.live.dept, o.live.head, o.live.forecastDispatch, o.live.plannedDispatch,
      o.live.bufferDays, o.live.rag, o.live.progress, o.live.dispatchedMt, o.live.balanceMt,
      o.priority, o.sales_owner, o.remarks,
    ].map(csvCell).join(','));
  }
  downloadCsv(`ARS-orders-${S.d.today}.csv`, lines.join('\n'));
}

function exportDispatches() {
  const rows = S.d.dispatches;
  const byOrder = new Map(S.d.orders.map((o) => [o.id, o]));
  const head = ['Dispatch', 'Order', 'Customer', 'Batch', 'MT', 'Planned', 'Actual', 'Vehicle', 'Transporter', 'Invoice', 'E-way', 'LR', 'QC ref', 'Remarks'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const o = byOrder.get(r.order_id);
    lines.push([r.id, r.order_id, o ? o.customer : '', r.batch, r.qty, r.pdate, r.adate, r.vehicle,
      r.transporter, r.invoice, r.eway, r.lr, r.qc_ref, r.remarks].map(csvCell).join(','));
  }
  downloadCsv(`ARS-dispatch-${S.d.today}.csv`, lines.join('\n'));
}

/* ══════════════════════════════════════════════════════════════
   actions
   ══════════════════════════════════════════════════════════════ */
const ACTIONS = {
  // The bell is the only thing these four move, so the bell is the only thing
  // they repaint. They used to follow the delta with a full `/api/bootstrap` -
  // every order, every dispatch, every setting - to change one boolean on one
  // alert. On a workspace with a year of orders that is the difference between
  // a click and a wait, and it was fetching rows nobody was looking at.
  'alerts-read-all': async () => {
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).map((a) => ({ ...a, read_at: a.read_at || S.d.today }));
      S.d.unreadAlerts = 0;
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/read', 'POST', {});
      preview.commit();
      apply(res); renderNotifs();
      toast('Notifications marked read', 'ok');
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alerts-clear': async () => {
    if (!confirm('Clear every alert you have already read? Unread ones stay.')) return;
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).filter((a) => !a.read_at);
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/clear', 'POST', { all: false });
      preview.commit();
      apply(res); renderNotifs();
      toast(res.removed ? `${res.removed} alert(s) cleared` : 'Nothing read to clear', 'ok');
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alert-read': async (el) => {
    const id = el.dataset.id;
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).map((a) => (String(a.id) === String(id) ? { ...a, read_at: a.read_at || S.d.today } : a));
      S.d.unreadAlerts = Math.max(0, Number(S.d.unreadAlerts || 1) - 1);
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/read', 'POST', { alertId: id });
      preview.commit();
      apply(res); renderNotifs();
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alert-dismiss': async (el) => {
    const id = el.dataset.id;
    const preview = optimistic(() => {
      const left = (S.d.alerts || []).filter((a) => String(a.id) !== String(id));
      S.d.alerts = left;
      S.d.unreadAlerts = left.filter((a) => !a.read_at).length;
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/' + encodeURIComponent(id), 'DELETE');
      preview.commit();
      apply(res); renderNotifs();
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'del-file': (el) => {
    // A × next to a drawing is too small a click for "this is gone". The row
    // leaves the CRM only after the person proves it is them - and the archived
    // copy stays in Drive either way, so a mistake here is recoverable.
    const id = el.dataset.id;
    const order = el.dataset.order;
    const att = (S.files.rows || []).find((f) => f.id === id) || {};
    const keeps = att.storage === 'gdrive';
    modal({
      title: 'Remove this file from the order',
      sub: keeps
        ? 'The file stays in the Drive archive - only the ARS entry is removed. Enter your login password.'
        : 'This removes the ARS entry. Enter your login password to confirm.',
      submit: 'Remove file',
      body: `<label class="field"><span>Your password</span>
        <input type="password" name="password" autocomplete="current-password" required />
        <small class="sub-line">${keeps ? 'The archived copy is never deleted - it is the record of what was received. Enter your login password to remove the ARS entry.' : 'Enter your login password. Only the person who uploaded it, or an admin, can remove it.'}</small>
      </label>`,
      onSubmit: async (data) => {
        const was = (S.files.rows || []).slice();
        paintFiles(order, was.filter((f) => String(f.id) !== String(id)));
        closeModal();
        try {
          const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(id), 'DELETE', { password: data.password });
          S.files.orderId = order;
          S.files.rows = res.attachments || [];
          const host = document.querySelector(`[data-files="${order}"]`);
          if (host) host.innerHTML = attachmentsHtml(order);
          apply(res.snapshot);
          toast(keeps ? 'Removed from the order - the file is still in the archive' : 'File removed', 'ok');
        } catch (e) {
          paintFiles(order, was);
          toast(e.message, 'err');
        }
      },
    });
  },
  'file-ok': async (el) => {
    const order = el.dataset.order;
    el.disabled = true;
    // The card says "verified" on the click; the answer replaces the list with
    // the server's own rows a moment later.
    const was = (S.files.rows || []).slice();
    paintFiles(order, was.map((f) => (String(f.id) === String(el.dataset.id) ? { ...f, review_status: 'approved' } : f)));
    try {
      const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(el.dataset.id) + '/review', 'POST', { verdict: 'approved' });
      paintFiles(order, res.attachments || []);
      apply(res.snapshot);
      // Verifying a drawing also finishes Drawing approval, so say so: a stage
      // that ticks itself silently is a stage nobody trusts.
      toast(res.stage === 'apr'
        ? 'Verified - drawing approval marked done, the order moves on'
        : 'Verified - the team can use this file', 'ok', 'Verified');
    } catch (e) {
      paintFiles(order, was);
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'file-no': (el) => {
    const order = el.dataset.order;
    const id = el.dataset.id;
    modal({
      title: 'Send this file back',
      sub: 'Say what is wrong, so the uploader knows what to send instead.',
      submit: 'Send back',
      body: `<label class="field"><span>Reason</span>
        <input name="note" maxlength="120" placeholder="Wrong drawing / old revision / cut-off page 2…" required />
      </label>`,
      onSubmit: async (data) => {
        const was = (S.files.rows || []).slice();
        paintFiles(order, was.map((f) => (String(f.id) === String(id)
          ? { ...f, review_status: 'rejected', review_note: data.note } : f)));
        closeModal();
        try {
          const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(id) + '/review', 'POST', {
            verdict: 'rejected',
            note: data.note,
          });
          paintFiles(order, res.attachments || []);
          apply(res.snapshot);
          toast('Sent back - it stays on the order with the reason', 'warn', 'Sent back');
        } catch (e) {
          paintFiles(order, was);
          toast(e.message, 'err');
        }
      },
    });
  },
  'palette-open': () => paletteOpen(),
  'palette-close': () => paletteClose(),
  'print': () => window.print(),
  // A report is already laid out for paper; "download" is the browser's own
  // print-to-PDF, which keeps the logo and the type exactly as drawn.
  'report-print': () => window.print(),
  // The two halves of the reports page. Changing tab keeps the picked order, so
  // coming back to the list does not lose what you were looking at.
  'rep-tab': (el) => {
    const tab = el.dataset.tab === 'book' ? 'book' : 'orders';
    if (tab === S.repTab) return;
    S.repTab = tab;
    render();
  },
  // A row is a door, not a tick: it opens that order's documents, where the
  // choice of what to produce actually lives.
  'rep-open': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/order/' + encodeURIComponent(id);
  },
  // The three errands on a row: the sheet, the PDF, the invoice. They are their
  // own buttons because most people arrive knowing which one they want.
  'rep-sheet': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/order/' + encodeURIComponent(id) + '/sheet';
  },
  'rep-pdf': (el) => {
    const id = el.dataset.id || '';
    if (id) openDocFile('order', id);
  },
  'rep-invoice': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/invoice/' + encodeURIComponent(id);
  },
  // A document row chooses what the pane shows. It never downloads: the list is
  // for looking, the Download on the pane is for taking.
  'rep-pick-doc': (el) => {
    const doc = el.dataset.doc || 'full';
    S.repDoc = { doc, lorry: el.dataset.lorry || '' };
    // Nothing scrolls and nothing else moves: choosing a document changes the
    // paper beside the list, and the pane marks the change with a half-second
    // of light so the eye finds it without the page jumping under the pointer.
    S.docEdit = null;
    S.docBase = null;
    render();
    const pane = $('#repPreview');
    if (pane) {
      pane.classList.remove('swap');
      void pane.offsetWidth;
      pane.classList.add('swap');
    }
  },
  // The pane's Download, for a document that is not the order's own sheet.
  'rep-doc-pdf': (el) => {
    const kind = el.dataset.kind || 'order';
    const id = el.dataset.id || '';
    if (id) openDocFile(kind, id);
  },
  // History is the audit trail, narrowed to this order's own number: every stage
  // move, every note, every document sent, in one list.
  'rep-history': (el) => {
    const id = el.dataset.id || '';
    S.activity.entity = 'all';
    S.activity.actor = '';
    S.activity.from = '';
    S.activity.to = '';
    S.activity.q = id;
    S.activity.rows = null;
    location.hash = '#/activity';
    render();
  },

  'save-routes': async (el) => {
    const routes = routesFromDom();
    const before = (S.d.settings.notify.routes || {});
    // A typo in a sender is an address that never leaves; say so before saving
    // rather than learning it from a bounce.
    const bad = Object.entries(routes).filter(([, r]) => r.from && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.from));
    if (bad.length) { toast(`"${bad[0][1].from}" is not an address`, 'err'); return; }
    if (JSON.stringify(before) === JSON.stringify({ ...before, ...routes })) { toast('Nothing changed', 'ok'); return; }
    await saveNotifyExtra({ routes: { ...before, ...routes } }, 'Sending addresses saved');
  },

  /**
   * Ask the assistant for a few lines to choose from.
   *
   * Deliberately two dialogs and never one click: the model proposes, the person
   * picks, and only the picked line is saved. Nothing the assistant writes can
   * reach the team's inbox without somebody reading it first.
   */
  /**
   * The admin writing to the team.
   *
   * A confirmation step, because this is the one control on the card that puts a
   * mail in every inbox at once: the dialog names the audience and the number of
   * people before anything is sent.
   */
  'broadcast-all': async () => {
    const subjectEl = $('[data-bc2-subject]');
    const msgEl = $('[data-bc2-message]');
    const subject = String((subjectEl && subjectEl.value) || '').trim();
    const message = String((msgEl && msgEl.value) || '').trim();
    if (message.length < 5) { if (msgEl) msgEl.focus(); toast('Write the message first', 'warn'); return; }
    const people = (S.d.users || []).filter((u) => u.active && u.email).length;
    modal({
      title: 'Mail everyone?',
      sub: `${people} ${people === 1 ? 'person' : 'people'} will get this from the office address. It cannot be unsent.`,
      body: `<div class="bc-preview">
        <b>${esc(subject || 'A message from the office')}</b>
        <p>${esc(message)}</p>
      </div>`,
      submit: 'Send it',
      submitClass: 'primary',
      centerTitle: false,
      onSubmit() {
        // Working at once: one press, one run of the mailer, and the dialog has
        // no business staying on screen while it walks the department.
        closeModal();
        if (subjectEl) subjectEl.value = '';
        if (msgEl) msgEl.value = '';
        return api('/api/mail/broadcast', 'POST', { dept: '', subject, message })
          .then((res) => toast(`${res.sent} sent${res.skipped ? ` · ${res.skipped} already had it` : ''}${res.failed ? ` · ${res.failed} failed` : ''}`, res.failed ? 'warn' : 'ok', 'Message'))
          .catch((e) => toast(e.message, 'err'));
      },
    });
  },

  'mail-broadcast': async () => {
    const deptEl = $('[data-bc-dept]');
    const subjectEl = $('[data-bc-subject]');
    const msgEl = $('[data-bc-message]');
    const dept = String((deptEl && deptEl.value) || '').trim();
    const subject = String((subjectEl && subjectEl.value) || '').trim();
    const message = String((msgEl && msgEl.value) || '').trim();
    if (message.length < 5) { if (msgEl) msgEl.focus(); toast('Write the message first', 'warn'); return; }
    const people = (S.d.users || []).filter((u) => u.active && u.email &&
      (!dept || foldDeptUi(u.dept) === foldDeptUi(dept))).length;
    modal({
      title: dept ? `Send to ${dept}?` : 'Send to everyone?',
      sub: `${people} ${people === 1 ? 'person' : 'people'} will get this from the admin address. It cannot be unsent.`,
      body: `<div class="bc-preview">
        <b>${esc(subject || 'A message from the office')}</b>
        <p>${esc(message)}</p>
      </div>`,
      submit: 'Send it',
      submitClass: 'primary',
      centerTitle: false,
      onSubmit() {
        // Working at once, same as the whole-office message above.
        closeModal();
        if (subjectEl) subjectEl.value = '';
        if (msgEl) msgEl.value = '';
        return api('/api/mail/broadcast', 'POST', { dept, subject, message })
          .then((res) => toast(`${res.sent} sent${res.skipped ? ` · ${res.skipped} already had it` : ''}${res.failed ? ` · ${res.failed} failed` : ''}`, res.failed ? 'warn' : 'ok', 'Message'))
          .catch((e) => toast(e.message, 'err'));
      },
    });
  },

  'notice-suggest': async () => {
    modal({
      title: 'Suggest a line',
      sub: 'Give a theme. The assistant writes a few options; you pick one. Nothing is saved until you do.',
      body: field('Theme', 'theme', '', 'text', 'required maxlength="60" placeholder="lunch, Diwali, safety, Friday"'),
      submit: 'Suggest lines',
      async onSubmit(data) {
        const theme = String(data.theme || '').trim();
        if (!theme) throw new Error('Give a theme first');
        // Working at once: the assistant takes as long as it takes, so the press
        // is answered first and the ideas open over the same dialog when they
        // arrive.
        toast('Asking the assistant…', 'ok');
        const res = await api('/api/ai/notices', 'POST', { theme });
        if (!res.configured) throw new Error('The assistant is not switched on - add OPENAI_API_KEY to the Worker secrets.');
        const ideas = res.ideas || [];
        if (!ideas.length) throw new Error('Nothing usable came back. Try a different theme.');
        openNoticeIdeas(ideas);
      },
    });
  },

  'notice-idea': async (el) => {
    const text = String(el.dataset.text || '').trim();
    if (!text) return;
    const list = (S.d.settings.notify.notices || []).slice();
    if (list.length >= 12) { toast('Twelve lines is the limit - delete one first', 'warn'); return; }
    const days = [...new Set(S.noticeDays || [])].sort((a, b) => a - b);
    list.push({ id: 'n' + Math.random().toString(36).slice(2, 10), text: text.slice(0, 240),
      days: days.length ? days : [1, 2, 3, 4, 5, 6], on: true });
    closeModal();
    await saveNotifyExtra({ notices: list }, 'Line added to the briefing');
  },

  /**
   * The manual run. Reports what it decided rather than what it sent, so a first
   * run reads "started from now" instead of a silent zero.
   */
  'mail-events-run': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Running the mail rules…', 'ok');
    const res = await api('/api/mail/events/run', 'POST', {});
    const bits = [];
    if (res.security) bits.push(`${res.security} security`);
    if (res.sales) bits.push(`${res.sales} new order`);
    if (res.turn) bits.push(`${res.turn} hand-off`);
    let msg = bits.length ? `Sent ${bits.join(' · ')}` : 'Nothing new to send';
    if (res.seeded && res.seeded.length) msg = 'Started from now - nothing historical is mailed';
    if (res.capped) msg += ` · ${res.capped} held back by the limit`;
    toast(msg, bits.length ? 'ok' : '', 'Event mail');
  },

  /**
   * The days a line will ride on, picked before it is saved.
   *
   * The pills used to exist only on a saved row, so the first thing anybody did
   * with a new line - choosing its days - had no control at all, and the line
   * arrived on Mon-Sat whatever the person wanted. Picking a day costs no
   * request: it is the shape of what you are about to write.
   */
  'notice-day-pick': (el) => {
    const day = Number(el.dataset.day);
    if (!Number.isInteger(day)) return;
    const set = new Set(S.noticeDays || []);
    if (set.has(day)) set.delete(day); else set.add(day);
    S.noticeDays = [...set].sort((a, b) => a - b);
    render();
  },

  'notice-add': async (el) => {
    const input = $('[data-notice-new]');
    const text = String((input && input.value) || '').replace(/\s+/g, ' ').trim();
    if (!text) { if (input) input.focus(); return; }
    S.noticeDraft = '';
    const days = [...new Set(S.noticeDays || [])].sort((a, b) => a - b);
    if (!days.length) { toast('Pick at least one day for the line', 'warn'); return; }
    const list = (S.d.settings.notify.notices || []).slice();
    if (list.length >= 12) { toast('Twelve lines is the limit - delete one first', 'warn'); return; }
    list.push({ id: 'n' + Math.random().toString(36).slice(2, 10), text: text.slice(0, 240), days, on: true });
    await saveNotifyExtra({ notices: list }, `Line added - ${noticeDaySummary(days)}`);
  },

  'notice-del': async (el) => {
    const id = el.dataset.notice;
    const list = (S.d.settings.notify.notices || []).filter((n) => n.id !== id);
    await saveNotifyExtra({ notices: list }, 'Line removed');
  },

  'notice-day': async (el) => {
    const id = el.dataset.notice;
    const day = Number(el.dataset.day);
    const list = (S.d.settings.notify.notices || []).map((n) => {
      if (n.id !== id) return n;
      const days = new Set(n.days || []);
      if (days.has(day)) days.delete(day); else days.add(day);
      return { ...n, days: [...days].sort((a, b) => a - b) };
    });
    const target = list.find((n) => n.id === id);
    if (target && !target.days.length) { toast('Pick at least one day, or switch the line off', 'warn'); return; }
    await saveNotifyExtra({ notices: list }, 'Days updated');
  },
  // The sheet on screen and the file the customer opens are drawn by two
  // renderers, so the download on a document is the server's own PDF rather than
  // the browser's print of the screen: one artefact, the one that was mailed.
  // A backup is only worth the day it can be trusted: the zip carries a manifest
  // of row counts, and this holds the workspace against it.
  // A WhatsApp message that never arrived can be mailed by hand, once. It is
  // never done for you: a copy of every message in the inbox is not a feature.
  'resend-email': (el) => {
    const id = el.dataset.id;
    if (!id) return;
    // Painted first: the row moves to email on the press, and the request only
    // makes it true. A refusal puts the row back and says why.
    const list = S.d && Array.isArray(S.d.notifications) ? S.d.notifications : [];
    const row = list.find((n) => n.id === id);
    const was = row ? { channel: row.channel, status: row.status } : null;
    const preview = optimistic(() => {
      if (row) { row.channel = 'email'; row.status = 'queued'; }
    });
    toast('Sending by email…', 'ok');
    return api(`/api/notifications/${encodeURIComponent(id)}/resend`, 'POST', { channel: 'email' })
      .then((res) => {
        preview.commit();
        if (row) row.status = 'sent';
        render();
        toast(`Sent by email${res.to ? ' to ' + res.to : ''}`, 'ok');
      })
      .catch((e) => {
        preview.rollback();
        if (was && row) { row.channel = was.channel; row.status = was.status; }
        render();
        toast(e.message, 'err');
      });
  },
  /* ── two-step sign-in ─────────────────────────────────────── */
  '2fa-start': async (el) => {
    // The key is the server's to invent, so the press is answered with a line
    // while it is made - a button that sits there looks broken.
    el.disabled = true;
    toast('Making a key for the app…', 'ok');
    try {
      const res = await api('/api/account/2fa/start', 'POST', {});
      S.twoStep = { on: false, recovery_left: 0, has_secret: true, secret: res.secret, otpauth: res.otpauth, account: res.account };
      render();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      el.disabled = false;
    }
  },
  '2fa-cancel': () => {
    // The secret is left in the database switched off; starting again replaces it.
    S.twoStep = null;
    loadTwoStep(true);
    render();
  },
  '2fa-confirm': (el) => {
    const field = $('[data-2fa-code]');
    const code = String((field && field.value) || '').trim();
    if (!/^\d{6}$/.test(code)) { toast('Six digits, from the app', 'warn'); if (field) field.focus(); return; }
    el.disabled = true;
    return api('/api/account/2fa/confirm', 'POST', { code })
      .then((res) => {
        S.twoStepRecovery = res.recovery || [];
        S.twoStep = { on: true, recovery_left: (res.recovery || []).length, has_secret: true };
        S.twoStepRecoveryShown = true;
        render();
        toast('Two-step sign-in is on - save the recovery codes', 'ok');
      })
      .catch((e) => { toast(e.message, 'err'); })
      .finally(() => { el.disabled = false; });
  },
  '2fa-off': () => {
    // A code, not a browser prompt: the same rule as everywhere else - the
    // screen that decides it is the screen that draws it.
    S.twoStepOff = true;
    render();
  },
  '2fa-off-cancel': () => { S.twoStepOff = false; render(); },
  '2fa-off-confirm': (el) => {
    const field = $('[data-2fa-off-code]');
    const code = String((field && field.value) || '').trim();
    if (!code) { toast('Enter the code, or a recovery code', 'warn'); return; }
    el.disabled = true;
    return api('/api/account/2fa/off', 'POST', { code })
      .then(() => {
        S.twoStep = { on: false, recovery_left: 0, has_secret: false };
        S.twoStepRecovery = [];
        S.twoStepOff = false;
        render();
        toast('Two-step sign-in is off', 'ok');
      })
      .catch((e) => { toast(e.message, 'err'); })
      .finally(() => { el.disabled = false; });
  },
  'backup-verify': () => {
    const input = $('[data-backup-manifest]');
    if (input) input.click();
  },
  'doc-download': (el) => {
    const kind = el.dataset.kind;
    const id = el.dataset.id;
    if (!kind || !id) return;
    openDocFile(kind, id);
  },

  /* ── documents: the pencil and the envelope ───────────────── */
  'doc-edit': () => {
    const doc = currentDoc();
    if (!doc) return;
    // The sheet as it stands, before a word of it changes: an edit is a
    // difference from this, so the lines nobody touches stay the register's.
    const nums = {};
    for (const el of docNumMarks()) {
      const key = el.getAttribute('data-doc-num-mark') || '';
      const n = numFromText(el.textContent);
      if (key && n !== null) nums[key] = n;
    }
    S.docBase = { kind: doc.kind, id: doc.id, texts: docInlineSnapshot(), nums };
    S.docEdit = doc;
    render();
  },
  'doc-edit-cancel': () => {
    S.docEdit = null;
    S.docBase = null;
    render();
  },
  'doc-edit-save': async (el) => {
    const doc = S.docEdit || currentDoc();
    if (!doc) return;
    // What was typed, laid over what was already saved: a line nobody touched
    // is not sent, and a line nobody ever saved keeps printing the register.
    const fields = { ...docFieldsOf(doc.kind, doc.id), ...docInlineCollect() };
    const numbers = docNumCollect();
    el.disabled = true;
    // The edit is on the document on the click, and the document prints it from
    // that moment; the request only makes it the saved version.
    const key = `${docStore(doc.kind)}:${doc.id}`;
    const was = docs().edits[key];
    const preview = optimistic(() => {
      docs().edits[key] = {
        kind: docStore(doc.kind), id: doc.id, fields,
        updated_at: was ? was.updated_at : null, updated_by_name: (S.d.me && (S.d.me.name || S.d.me.email)) || null,
      };
    });
    try {
      // The version this screen was drawn from. The server compares it with the
      // saved one, so a second person's save cannot be silently typed over.
      const baseAt = (was && was.updated_at) || null;
      const res = await apiWithDelta(`/api/docs/${doc.kind}/${doc.id}/edits`, 'PUT', { fields, numbers, baseAt });
      preview.commit();
      apply(res);
      docs().edits[`${docStore(doc.kind)}:${doc.id}`] = {
        kind: docStore(doc.kind), id: doc.id, fields: res.fields || {},
        updated_at: res.updated_at || null, updated_by_name: res.updated_by_name || null,
      };
      S.docEdit = null;
      S.docBase = null;
      render();
      // A figure is the one edit that changes the register as well, and the
      // person who typed it should be told which of the two just moved.
      toast(Object.keys(numbers).length ? 'Saved - the register moved with this document' : 'Saved on this document', 'ok');
    } catch (e) {
      preview.rollback();
      if (was) docs().edits[key] = was; else delete docs().edits[key];
      render();
      toast(e.message, 'err');
      // A stale copy is not a failed save: somebody else's version is the one on
      // the paper, so the screen fetches it instead of leaving the typist with a
      // sheet that no longer matches the file.
      if (e && (e.code === 'stale_doc' || e.status === 409)) loadDocs(true);
    } finally {
      el.disabled = false;
    }
  },
  'doc-send': () => {
    const doc = currentDoc();
    if (doc) docSendModal(doc.kind, doc.id);
  },
  'doc-link-copy': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const doc = currentDoc();
    if (!doc) return;
    const status = $('[data-doc-send-status]');
    if (status) status.textContent = 'Making a link…';
    try {
      const res = await api(`/api/docs/${doc.kind}/${doc.id}/link`, 'POST', {});
      const copied = await copyToClipboard(res.url);
      if (status) status.textContent = copied ? `Link copied · expires ${repDate(res.expiresAt)}` : res.url;
      else toast(copied ? 'Link copied' : res.url, 'ok');
    } catch (e) {
      if (status) status.textContent = e.message;
      else toast(e.message, 'err');
    }
  },
  'save-view': () => saveViewModal(),
  'apply-view': (el) => applyView(el.dataset.view),
  'del-view': (el) => deleteView(el.dataset.view),
  'new-customer': () => customerModal(null),
  'edit-customer': (el) => {
    const c = (S.customers.rows || []).find((x) => x.id === el.dataset.id);
    if (c) customerModal(c);
  },
  'del-customer': async (el) => {
    if (!confirm(`Delete ${el.dataset.name} from the customer master? Orders stay as they are.`)) return;
    const gone = el.dataset.id;
    const was = { rows: S.customers.rows, missing: S.customers.missing };
    // The row leaves the customer master on the click.
    const preview = optimistic(() => {
      S.customers = { ...S.customers, rows: (was.rows || []).filter((c) => String(c.id) !== String(gone)) };
    });
    try {
      const res = await apiWithDelta('/api/customers/' + encodeURIComponent(gone), 'DELETE');
      preview.commit();
      S.customers.rows = res.customers;
      S.customers.missing = res.missing;
      render();
      toast('Customer deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'customers-backfill': async (el) => {
    // Working at once: this reads the whole order book, so it is a job.
    if (el) el.disabled = true;
    toast('Reading the order book…', 'ok');
    try {
      const res = await apiWithDelta('/api/customers/backfill', 'POST', {});
      S.customers.rows = res.customers;
      S.customers.missing = res.missing;
      render();
      toast(`${res.added} customer(s) added from the order book`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },
  'note-at': (el) => {
    const id = el.dataset.id;
    const box = document.querySelector(`[data-note-input="${id}"]`);
    if (!box) return;
    box.focus();
    const pos = box.selectionStart ?? box.value.length;
    box.value = box.value.slice(0, pos) + '@' + box.value.slice(pos);
    box.setSelectionRange(pos + 1, pos + 1);
    paintNoteMentions(box);
  },
  'note-attach': (el) => {
    const input = document.querySelector(`[data-file-input="${el.dataset.id}"]`);
    if (input) input.click();
  },
  'note-mention': (el) => insertNoteMention(el),
  'add-note': async (el) => {
    const id = el.dataset.id;
    const box = document.querySelector(`[data-note-input="${id}"]`);
    const body = box ? box.value.trim() : '';
    if (!body) { if (box) box.focus(); return; }
    const verdict = S.notes.verdict || null;
    // The entry is on the order in this frame. The server owns the id, so the
    // first version is a stand-in with the same shape; the answer replaces it
    // milliseconds later, and a refusal puts the box back with what was typed
    // still in it - being fast costs nothing.
    const before = S.notes;
    const temp = {
      id: `tmp-${Date.now()}`, body, verdict,
      author_sub: S.d.me.sub, author_name: S.d.me.name || S.d.me.email || '',
      created_at: new Date().toISOString(),
    };
    const preview = optimistic(() => {
      S.notes = { ...before, orderId: id, rows: [temp, ...(before.rows || [])], verdict: null };
    }, { quiet: true });
    if (box) box.value = '';
    paintNoteChalk(id, null);
    const repaint = () => {
      const host = document.querySelector(`[data-notes="${id}"]`);
      if (host) host.innerHTML = notesHtml(id);
      paintNoteCount(id);
    };
    repaint();
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(id) + '/notes', 'POST', { body, verdict });
      preview.commit();
      S.notes = { orderId: id, rows: res.notes || [], verdict: null };
      repaint();
      toast(verdict ? `Entry added - ${VERDICT_LABEL[verdict]}` : 'Entry added', verdict === 'fail' ? 'warn' : 'ok');
    } catch (e) {
      preview.rollback();
      S.notes = before;
      if (box) box.value = body;
      repaint();
      toast(e.message, 'err');
    }
    el.disabled = false;
  },
  'note-verdict-menu': (el) => {
    // The three verdicts stay out of the way until somebody asks for one: a
    // composer with four controls in it reads as a form, and a note is a line.
    const tools = el.closest('.note-tools');
    if (!tools) return;
    const open = !tools.classList.contains('chips-open');
    tools.classList.toggle('chips-open', open);
    el.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) tools.querySelector('.v-chip')?.focus();
  },
  'note-verdict': (el) => {
    // The chip is a toggle: the same one again means "no verdict, just a note".
    const v = el.dataset.v;
    S.notes.verdict = S.notes.verdict === v ? null : v;
    paintNoteChalk(el.dataset.id, S.notes.verdict);
  },
  'del-note': async (el) => {
    if (!confirm('Delete this note?')) return;
    const id = el.dataset.id;
    const noteId = el.dataset.note;
    const before = S.notes;
    const repaint = () => {
      const host = document.querySelector(`[data-notes="${id}"]`);
      if (host) host.innerHTML = notesHtml(id);
      paintNoteCount(id);
    };
    // The entry leaves the thread on the click; the delete follows it.
    const preview = optimistic(() => {
      S.notes = { ...before, orderId: id, rows: (before.rows || []).filter((n) => String(n.id) !== String(noteId)) };
    }, { quiet: true });
    repaint();
    try {
      const res = await api(`/api/orders/${encodeURIComponent(id)}/notes/${encodeURIComponent(noteId)}`, 'DELETE');
      preview.commit();
      S.notes = { ...S.notes, orderId: id, rows: res.notes || [] };
      repaint();
    } catch (e) {
      preview.rollback();
      S.notes = before;
      repaint();
      toast(e.message, 'err');
    }
  },
  'import-dispatches': () => dispatchImportModal(),
  'tag-order': (el) => tagModal(el.dataset.id),
  'untag-order': (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (!o) return;
    const tags = (o.tags || []).filter((t) => t !== el.dataset.tag);
    // The chip is off the row before the request leaves.
    return paintThen(() => {
      const copy = S.d.orders.slice();
      const at = copy.findIndex((x) => x.id === o.id);
      copy[at] = { ...o, tags };
      S.d.orders = copy;
    }, () => apiWithDelta('/api/orders/' + encodeURIComponent(o.id) + '/tags', 'PUT', { tags }));
  },
  'bulk-clear': () => { S.picked.clear(); render(); },
  'audit-clear': () => {
    Object.assign(S.activity, { q: '', entity: 'all', actor: '', from: '', to: '' });
    loadActivity();
  },
  'audit-more': () => loadActivity(true),
  // The page re-reads itself on every visit and whenever a delta says something
  // moved; this is for the person who does not want to take that on trust.
  'audit-refresh': () => { S.activity.dirty = true; render(); },
  'sessions-refresh': () => loadSessions(),
  'analytics-retry': () => { S.analytics.failedAt = 0; loadAnalytics(true); },
  // A row in the live panel: who opened what, on which device, and what they
  // changed last.
  'live-person': (el) => { livePersonModal(el.dataset.sub); },
  'revoke-session': async (el) => {
    const id = el.dataset.id;
    if (!confirm('Sign that device out? It will have to sign in again.')) return;
    el.disabled = true;
    // The device leaves the list on the click; the list is reloaded from the
    // server's own answer a moment later.
    const was = (S.sessions && S.sessions.rows) || [];
    S.sessions = { ...(S.sessions || {}), rows: was.filter((r) => String(r.id) !== String(id)) };
    render();
    try {
      const res = await apiWithDelta('/api/sessions/revoke', 'POST', { id });
      await loadSessions();
      render();
      toast(res.revoked ? 'Device signed out' : 'That device was already gone', 'ok');
    } catch (e) {
      S.sessions = { ...(S.sessions || {}), rows: was };
      render();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'revoke-others': async (el) => {
    if (!confirm('Sign out every other device? You stay signed in here.')) return;
    // Working at once: the press is acknowledged before the Worker answers.
    if (el) el.disabled = true;
    toast('Signing the other devices out…', 'ok');
    try {
      const res = await apiWithDelta('/api/sessions/revoke-others', 'POST');
      await loadSessions();
      toast(res.revoked ? `${res.revoked} device(s) signed out` : 'No other devices to sign out', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },
  'open-order': (el) => openDrawer(el.dataset.id),
  'close-drawer': () => closeDrawer(),
  'new-order': () => orderModal(null),
  'edit-order': (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (o) orderModal(o);
  },
  // Every filter off, in one press: the count in the header and the dashboard
  // tile should point at the same list.
  'orders-clear': () => {
    S.q = '';
    S.status = 'all';
    S.rag = 'all';
    S.stage = 'all';
    render();
  },
  'delete-order': async (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (!o) return;
    if (!confirm(`Delete order ${o.id} for ${o.customer || 'customer'}? Its stages and dispatches are removed too.`)) return;
    // The order leaves the book and the drawer closes on the click: a deleted
    // order that stays on screen is a second in which somebody edits it.
    const preview = optimistic(() => { S.d.orders = S.d.orders.filter((x) => x.id !== o.id); });
    closeDrawer();
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(o.id), 'DELETE');
      preview.commit();
      apply(res); render(); toast('Order deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'stage-focus': (el) => {
    S.openStage = el.dataset.stage || null;
  },
  'stage-set': async (el) => {
    const id = el.dataset.id;
    const stage = el.dataset.stage;
    // The planned date is read-only and there is no second date box: the day a
    // step is signed off is the day the button is pressed.
    const date = S.d.today;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { actual: date }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${stage}`, 'POST', { date });
      preview.commit();
      apply(res); render();
      toast(`Stage marked done on ${fmt(date)}`, 'ok');
    } catch (e) { preview.rollback(); toast(e.message, 'err'); el.disabled = false; }
  },
  // Reopening a finished step is an admin act, and it is written down: the
  // reason goes into the Activity log beside the date that came off.
  'stage-reopen': (el) => {
    const { id, stage, name } = el.dataset;
    modal({
      title: `Reopen ${name || 'this step'}?`,
      sub: 'The done date comes off and the step goes back to whoever is on it. The reason stays in Activity.',
      submit: 'Reopen it',
      body: `<label class="field"><span>Why is it being reopened?</span>
        <textarea name="reason" rows="3" maxlength="400" required autofocus
          placeholder="e.g. wrong drawing uploaded - the customer changed the panel layout"></textarea></label>`,
      onSubmit: async (data) => {
        const reason = String(data.reason || '').trim();
        if (reason.length < 3) { toast('Write why - it goes in the log', 'err'); return; }
        // The done date comes off the row on the press, and the dialog closes
        // with it. A refusal puts the date back and says why.
        const preview = optimistic(() => { previewStage(id, stage, { actual: null }); });
        closeModal();
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}`, 'POST', { date: null, reason });
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast('Reopened - the reason is in Activity', 'ok');
        } catch (e) {
          preview.rollback();
          render();
          toast(e.message, 'err');
        }
      },
    });
  },
  // The step cannot be signed off while the work in front of it is still open.
  // The button says which step it is waiting for instead of letting the click do
  // nothing, and the server refuses the same thing from an old tab.
  // A tab on the Design desk. It lives in the state, not in the DOM, so the
  // poll that repaints every twenty seconds cannot throw the person back to
  // the first tab while they are reading the third.
  'dsg-tab': (el) => {
    S.designTab = el.dataset.tab || 'pool';
    render();
  },
  // One handler for every floor's desk, so choosing a list behaves the same
  // whichever department is looking. The choice is remembered per page.
  'desk-tab': (el) => {
    const view = S.view;
    if (!S.deskTab) S.deskTab = {};
    S.deskTab[view] = el.dataset.tab || 'pool';
    render();
  },
  // The drawing, on screen, with the decision under it.
  'look': (el) => {
    lookOpen(el.dataset.id, el.dataset.file || '');
  },
  'look-step': (el) => {
    lookStep(Number(el.dataset.to) || 1);
  },
  // Approving from the viewer is the same act as approving from the row - the
  // same endpoint, the same date - so nothing about the queue changes except
  // that the person has actually seen what he is signing.
  'look-approve': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, 'apr', { actual: S.d.today }); });
    closeModal();
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/apr`, 'POST', { date: S.d.today });
      preview.commit();
      apply(res);
      render();
      toast('Drawing approved', 'ok', 'Approved');
    } catch (e) {
      preview.rollback();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  // The switch above the list. It narrows what is in front of you - the pool,
  // your own desk, the TL's queue - rather than adding a fifth tab for a
  // question that applies to all of them.
  'dsg-late': () => {
    S.designLate = !S.designLate;
    render();
  },
  'dsg-clear': () => {
    S.dsgPicked = new Set();
    render();
  },
  // Several drawings, one name. One request and one bell: it is one decision,
  // and ten POSTs would have been ten mails to the same person.
  'dsg-bulk': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const sel = document.querySelector('[data-dsg-bulk]');
    const sub = sel ? String(sel.value || '') : '';
    const ids = [...(S.dsgPicked || new Set())];
    if (!ids.length) return;
    if (!sub) {
      toast('Pick who should get them first', 'warn', 'Assign');
      if (sel) sel.focus();
      return;
    }
    const who = (stageTeam(designStage()).find((p) => p.sub === sub) || {}).name || 'the designer';
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/orders/bulk', 'POST', { ids, action: 'assign', stage: 'des', sub });
      S.dsgPicked = new Set();
      apply(res);
      render();
      const n = Number(res.changed) || ids.length;
      toast(`${n} drawing${n === 1 ? '' : 's'} given to ${who}`, 'ok', 'Assigned');
    } catch (e) {
      el.disabled = false;
      toast(e.message, 'err');
    }
  },

  /* ── the bill of material ─────────────────────────────────── */
  // Choosing a configuration: the sheet is copied onto the order, so what the
  // order was built from cannot change under it later.
  'bom-pick': (el) => bomPickModal(el.dataset.id),
  'bom-paste': (el) => bomPasteModal(el.dataset.id),
  'bom-apply': (el) => {
    const { id, cfg } = el.dataset;
    // The sheet is the shop's own product list, already in the snapshot, so the
    // rows can go on the order before the Worker has agreed to them.
    const sheet = ((S.d.bom && S.d.bom.configs) || []).find((c) => String(c.id) === String(cfg));
    closeModal();
    return paintThen(
      () => {
        if (!sheet) return;
        S.bom = { orderId: id, lines: (sheet.lines || []).map((l) => ({ ...l })), totals: null, loading: false, error: '' };
        S.d.bom = S.d.bom || {};
        S.d.bom.orders = { ...(S.d.bom.orders || {}), [id]: S.bom.lines };
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/bom`, 'POST', { config_id: cfg }),
      () => { loadBom(id, true); toast('Sheet put on the order', 'ok', 'Bill of material'); },
    );
  },
  'bom-clear': (el) => {
    const id = el.dataset.id;
    return paintThen(
      () => {
        S.bom = { orderId: id, lines: [], totals: null, loading: false, error: '' };
        if (S.d.bom && S.d.bom.orders) S.d.bom.orders = { ...S.d.bom.orders, [id]: [] };
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/bom`, 'DELETE'),
      () => toast('Sheet cleared - the order still works without one', 'ok', 'Bill of material'),
    );
  },
  /* ── the packing list, and the signature ──────────────────── */
  /* ── when the money comes in ──────────────────────────────── */
  'pay-terms': (el) => payTermsModal(el.dataset.id),
  'pay-preset': (el) => {
    const [a, b, c] = String(el.dataset.v || '').split(',').map((n) => Number(n) || 0);
    const set = (k, v) => {
      const box = document.querySelector(`[data-terms="${k}"]`);
      if (box) box.value = v;
    };
    set('advance', a); set('before_dispatch', b); set('after_delivery', c);
    // The sum sits below the three boxes and has to follow a preset like it
    // follows typing.
    const host = document.querySelector('[data-terms-sum]');
    if (host) {
      const total = Math.round((a + b + c) * 100) / 100;
      const whole = Math.abs(total - 100) < 0.005;
      host.className = 'terms-sum' + (whole ? ' ok' : ' off');
      host.innerHTML = whole
        ? `${icon('check')} Adds to <b>100%</b> - a whole contract.`
        : `${icon('warn')} Adds to <b>${pctLabel(total)}%</b>${total > 100 ? ' - more than the contract' : ` - ${pctLabel(100 - total)}% short of it`}.`;
    }
  },
  'pay-add': (el) => payAddModal(el.dataset.id, el.dataset.kind),
  'pay-del': (el) => {
    const { id, pay } = el.dataset;
    return paintThen(
      () => {
        const map = { ...(S.d.payments || {}) };
        map[id] = (map[id] || []).filter((r) => String(r.id) !== String(pay));
        S.d.payments = map;
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/payments/${encodeURIComponent(pay)}`, 'DELETE'),
      () => toast('Payment removed', 'warn', 'Money'),
    );
  },
  'ship-edit': (el) => shipEditModal(el.dataset.id),
  'pod-open': (el) => podModal(el.dataset.id),
  'ship-add': () => {
    shipRows.push({ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' });
    const host = document.querySelector('[data-ship-edit]');
    if (host) host.innerHTML = shipEditRowsHtml();
    const total = document.querySelector('[data-ship-total]');
    if (total) total.textContent = shipEditTotal();
  },
  'ship-del': (el) => {
    const at = Number(el.dataset.row);
    shipRows.splice(at, 1);
    if (!shipRows.length) shipRows.push({ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' });
    const host = document.querySelector('[data-ship-edit]');
    if (host) host.innerHTML = shipEditRowsHtml();
    const total = document.querySelector('[data-ship-total]');
    if (total) total.textContent = shipEditTotal();
  },
  // The order's sheet, minus what has already gone: the packing list for the
  // next lorry is the balance, and filling it by hand is how a row gets missed.
  'ship-from-bom': async (el) => {
    const orderId = (S.d.dispatches || []).find((x) => x.id === el.dataset.id)?.order_id;
    if (!orderId) return;
    el.disabled = true;
    // Working at once: the rows cannot be known before the balance is read, so
    // the press is answered here - the footer says it is fetching - and the job
    // then reports how much of the order is still to go.
    const tell = document.querySelector('[data-ship-total]');
    if (tell) tell.textContent = 'Reading the balance\u2026';
    try {
      const res = await api(`/api/orders/${encodeURIComponent(orderId)}/ship`);
      const left = (res.balance || []).filter((r) => r.balance > 0);
      if (!left.length) {
        if (tell) tell.textContent = shipEditTotal();
        toast('Nothing is left to send on this order', 'warn');
        el.disabled = false;
        return;
      }
      shipRows = left.map((r) => ({
        component: r.component, section: r.section || '', length_m: r.length_m, qty: r.balance, unit: r.unit || 'Nos',
      }));
      const host = document.querySelector('[data-ship-edit]');
      if (host) host.innerHTML = shipEditRowsHtml();
      const total = document.querySelector('[data-ship-total]');
      if (total) total.textContent = shipEditTotal();
      toast(`${left.length} part${left.length === 1 ? '' : 's'} still to go`, 'ok', 'From the balance');
    } catch (e) {
      if (tell) tell.textContent = shipEditTotal();
      toast(e.message, 'err');
    }
    el.disabled = false;
  },
  'pod-clear': (el) => {
    const id = el.dataset.id;
    closeModal();
    return paintThen(
      () => {
        S.d.dispatches = (S.d.dispatches || []).map((d) => (String(d.id) === String(id)
          ? { ...d, pod_by: '', pod_date: '', pod_no: '' } : d));
      },
      () => apiWithDelta(`/api/dispatches/${encodeURIComponent(id)}/pod`, 'POST', { clear: true }),
      () => toast('Signature removed', 'warn', 'Proof of delivery'),
    );
  },
  'stage-blocked': (el) => {
    const wait = el.dataset.wait || 'the step above';
    toast(`${wait} is still open - finish that first`, 'err');
  },
  // "Need changes" is a note, not a tick: the people on the step only have what
  // is written here. On the approval it sends the drawing back to its designer;
  // on any other step it says the work has to be redone, and the step wears
  // Changes Needed until it is marked again.
  'stage-changes': (el) => {
    const { id, stage, name } = el.dataset;
    const onApr = !stage || stage === 'apr';
    modal({
      title: onApr ? 'What needs to change?' : `What needs to change in ${name || 'this step'}?`,
      sub: onApr
        ? 'The designer sees this note on the Design & BOM row, and the order goes back to them.'
        : 'The note goes to whoever is on this step, and the step says Changes Needed until it is redone.',
      submit: 'Send it back',
      submitClass: 'primary',
      body: `<label class="field"><span>Points to fix</span>
        <textarea name="note" rows="4" maxlength="1200" required autofocus
          placeholder="e.g. BOM row 3 - MS angle 50x50 is missing; drawing shows 6 purlins, quote says 7"></textarea>
        <small class="sub-line">At least a few words - an empty "need changes" leaves them guessing.</small></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write what needs to change', 'err'); return; }
        const url = onApr
          ? `/api/orders/${encodeURIComponent(id)}/stages/apr/changes`
          : `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/rework`;
        // The note and the red chip land on the row before the request leaves.
        // The person who wrote it is the last one who should sit waiting for it.
        const preview = optimistic(() => { previewStage(id, stage || 'apr', { note }); });
        closeModal();
        try {
          const res = await apiWithDelta(url, 'POST', { note });
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast(onApr ? 'Sent back to Design with your note' : 'Sent back with your note', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  // "On hold" is a sentence, not a switch: the reason is the whole value of it.
  // The step keeps its place and its date; what stops is the clock.
  // The whole order: a dialog that asks why, because the reason is the answer
  // the floor gets when it asks why nothing on this order is moving.
  'order-hold': (el) => {
    const id = el.dataset.id;
    modal({
      title: `Put order ${id} on hold?`,
      sub: 'Every step on it stops counting: no days left, no overdue, no reminders. The plan moves on by the working days it spends stopped.',
      submit: 'Hold the order',
      body: `<label class="field"><span>Why is the whole order on hold?</span>
        <textarea name="note" rows="3" maxlength="400" required autofocus
          placeholder="e.g. customer site not ready; advance payment not received"></textarea></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write why the order is on hold', 'err'); return; }
        const preview = optimistic(() => { previewOrderHold(id, true, note); });
        closeModal();
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/hold`, 'POST', { hold: true, note });
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast('Order on hold - nothing on it is counting', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
          render();
        }
      },
    });
  },
  'order-hold-release': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewOrderHold(id, false); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/hold`, 'POST', { hold: false });
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('Order released - the plan has moved on by the days it lost', 'ok');
    } catch (e) {
      preview.rollback();
      el.disabled = false;
      toast(e.message, 'err');
      render();
    }
  },
  'stage-hold': (el) => {
    const { id, stage, name } = el.dataset;
    modal({
      title: `Put ${name || 'this step'} on hold?`,
      sub: 'The step keeps its place and its planned date. Reminder mails for it stop until it is resumed.',
      submit: 'Put it on hold',
      body: `<label class="field"><span>Why is it on hold?</span>
        <textarea name="note" rows="3" maxlength="200" required autofocus
          placeholder="e.g. customer has not released the advance; the panel layout is with their consultant"></textarea></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write why it is on hold', 'err'); return; }
        // The row wears the hold the moment the reason is written, not when the
        // request comes back.
        const preview = optimistic(() => { previewStage(id, stage, { hold: true, note }); });
        closeModal();
        try {
          const res = await apiWithDelta(
            `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/hold`, 'POST', { hold: true, note },
          );
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast('On hold - the reason is on the row', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  'stage-resume': async (el) => {
    const { id, stage } = el.dataset;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { hold: false }); });
    try {
      const res = await apiWithDelta(
        `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/hold`, 'POST', { hold: false },
      );
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('Off hold - the clock is running again', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // Taking a step that nobody has picked up. Two designers may share it: this
  // adds your name instead of replacing whoever is already on it.
  'stage-claim': async (el) => {
    const { id, stage } = el.dataset;
    el.disabled = true;
    // My name goes on the step now; accepting twice adds nothing, so the
    // preview only ever adds me to whoever is already there.
    const preview = optimistic(() => {
      const o = (S.d.orders || []).find((x) => x.id === id);
      const on = ((o && o.asg && o.asg[stage] && o.asg[stage].all) || []).map((p) => p.sub);
      previewStage(id, stage, { subs: [...new Set([...on, S.d.me.sub])] });
    });
    try {
      const res = await apiWithDelta(
        `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/claim`, 'POST', {},
      );
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('It is on you now', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // The picker is drawn by us, so opening and closing it is ours to handle too.
  'act-menu-open': (el) => {
    const wrap = el.closest('.act-menu');
    if (!wrap) return;
    const wasOpen = wrap.classList.contains('open');
    closeActMenus();
    closePicks();
    if (wasOpen) return;
    wrap.classList.add('open');
    const list = wrap.querySelector('.act-list');
    if (list) list.hidden = false;
    el.setAttribute('aria-expanded', 'true');
  },
  // Production completion cannot be ticked before the shop has started, so the
  // row offers the start itself instead of a refusal later.
  'stage-start-first': async (el) => {
    el.disabled = true;
    closeActMenus();
    const preview = optimistic(() => { previewStage(el.dataset.ps, 'ps', { actual: S.d.today }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(el.dataset.ps)}/stages/ps`, 'POST', { date: S.d.today });
      preview.commit();
      apply(res); render();
      if (S.open) openDrawer(S.open, true);
      toast('Production started', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'pick-open': (el) => {
    const wrap = el.closest('.pick');
    if (!wrap) return;
    const wasOpen = wrap.classList.contains('open');
    closePicks();
    if (wasOpen) return;
    wrap.classList.add('open');
    const menu = wrap.querySelector('.pick-menu');
    if (menu) { menu.hidden = false; fitPickMenu(menu, wrap); }
    el.setAttribute('aria-expanded', 'true');
  },
  // Ticking a name adds them to the step, ticking them again takes them off.
  // Two or three people on one stage is the normal case, so this is a list and
  // not a choice.
  // Ticking a name is a multi-select: the menu stays open, the tick lands at
  // once, and the whole team is saved together. Closing the picker after every
  // name made a shared step look like it could only hold one person - the second
  // click landed on the name that was already ticked and took it off again.
  'assign-toggle': (el) => {
    const pick = el.closest('.pick');
    if (!pick) return;
    const on = el.getAttribute('aria-selected') === 'true';
    const clear = !!el.dataset.clear;
    const target = el.dataset.sub || '';
    pick.querySelectorAll('.pick-opt[data-sub]').forEach((o) => {
      const tick = clear
        ? o.dataset.sub === ''
        : o.dataset.sub === target
          ? !on
          : o.getAttribute('aria-selected') === 'true';
      o.setAttribute('aria-selected', tick ? 'true' : 'false');
      o.classList.toggle('on', tick);
    });
    paintPick(pick);
    queueAssignSave(pick);
  },
  // Nobody is put on a step by somebody else's click: the request waits for them.
  'stage-request': async (el) => {
    const { order, stage, sub } = el.dataset;
    closePicks();
    // The ask is in the record on the click, so the row says somebody has been
    // asked before the mail leaves.
    const preview = optimistic(() => {
      S.d.stageRequests = [
        ...(S.d.stageRequests || []).filter((r) => !(r.order_id === order && r.stage === stage && r.to_sub === sub)),
        {
          id: `tmp-${Date.now()}`, order_id: order, stage, to_sub: sub || null,
          from_sub: S.d.me.sub, from_name: S.d.me.name || '', status: 'pending',
          created_at: new Date().toISOString(),
        },
      ];
    });
    try {
      const res = await api(
        `/api/orders/${encodeURIComponent(order)}/stages/${encodeURIComponent(stage)}/request`,
        'POST',
        { subs: sub ? [sub] : [] },
      );
      preview.commit();
      apply(res); render(); if (S.open === order) openDrawer(order, true);
      toast('Request sent - the step moves when they accept', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'req-accept': (el) => answerWork(el, true),
  'req-decline': (el) => answerWork(el, false),
  // The designer chips on the order form, kept in the hidden field the form sends.
  'designer-toggle': (el) => {
    const box = el.closest('.field') && el.closest('.field').querySelector('[name="designers_pick"]');
    if (!box) return;
    let cur = [];
    try { cur = JSON.parse(box.value || '[]') || []; } catch { cur = []; }
    const sub = el.dataset.sub || '';
    if (!sub) return;
    const next = cur.includes(sub) ? cur.filter((s) => s !== sub) : [...cur, sub];
    box.value = JSON.stringify(next);
    const on = next.includes(sub);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  },
  'stage-clear': async (el) => {
    const id = el.dataset.id;
    const stage = el.dataset.stage;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { actual: null }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${stage}`, 'POST', { date: null });
      preview.commit();
      apply(res); render(); toast('Withdrawn - the drawing is back with you', 'ok');
    } catch (e) { preview.rollback(); toast(e.message, 'err'); el.disabled = false; }
  },
  'new-dispatch': (el) => dispatchModal(el.dataset.order || ''),
  'del-dispatch': async (el) => {
    if (!confirm('Delete this dispatch entry?')) return;
    const id = el.dataset.id;
    const preview = optimistic(() => {
      S.d.dispatches = (S.d.dispatches || []).filter((d) => String(d.id) !== String(id));
    });
    try {
      const res = await apiWithDelta('/api/dispatches/' + encodeURIComponent(id), 'DELETE');
      preview.commit();
      apply(res); render(); toast('Dispatch deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'toggle-user': async (el) => {
    const active = el.dataset.active === '1';
    const sub = el.dataset.id;
    const before = (S.d.users || []).find((u) => u.sub === sub);
    // The switch moves on the click, and the row says so; a refusal puts it back.
    const preview = optimistic(() => {
      patchUserLocal({ ...(before || { sub }), active: active ? 0 : 1 });
    });
    try {
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { active: active ? 0 : 1 });
      preview.commit();
      patchUserLocal(res.user); apply(res); render();
      toast(active ? 'Account disabled' : 'Account enabled', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'add-access-role': () => accessRoleModal(),
  'add-access-role-inline': async () => {
    const input = $('#newAccessRole');
    try { await addAccessRole(input ? input.value : ''); render(); }
    catch (e) { toast(e.message, 'err'); }
  },
  'del-access-role': async (el) => {
    const role = el.dataset.role;
    if (!confirm(`Remove the custom role "${role}" from the access matrix?`)) return;
    const access = { ...(S.d.settings.access || {}) };
    delete access[role];
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, access }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, access });
      preview.commit();
      apply(res); render(); toast('Custom role removed', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  /* ── Email & AI Dispatch ─────────────────────────────────────────── */

  // Save reads the card's own controls, not the whole notify object, so the
  // legacy Alerts card below cannot overwrite a value this one just wrote.
  // Department-wide bulk: the reason to have a list at all is that clicking
  // twelve switches is not something anyone does twice.
  'mail-dept-all': (el) => toggleDept(el.getAttribute('data-dept'), true),
  'mail-dept-none': (el) => toggleDept(el.getAttribute('data-dept'), false),

  // The day pills and the limit dropdown are pure UI state until
  // Save - nothing is written to the server by clicking them. That is
  // deliberate: half-applied mail settings are worse than an unsaved form.
  'mail-day': (el) => {
    if (el.disabled) return;
    el.classList.toggle('on');
    el.classList.toggle('off', !el.classList.contains('on'));
  },

  'mail-save': async () => {
    // The panel's own Save is the wide door: it takes the switches, the
    // schedule and anything typed in the address table that has not been saved
    // by its own button yet, in one write.
    const typedRoutes = $$('[data-route]').length ? routesFromDom() : null;
    const notify = typedRoutes
      ? { ...mailNotifyFromDom(), routes: { ...(S.d.settings.notify.routes || {}), ...typedRoutes } }
      : mailNotifyFromDom();
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, notify }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, notify });
      preview.commit();
      apply(res); render();
      const warn = (res && res.warnings) || [];
      toast(warn.length ? warn[0] : 'Dispatch settings saved', warn.length ? 'err' : 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message || 'Could not save', 'err');
    }
  },

  // One mail, to the person who clicked. The server decides the recipient from
  // the session, so this cannot be pointed at somebody else by editing the page.
  'mail-test': async () => {
    toast('Sending a test to your own address…', 'ok');
    try {
      const r = await api('/api/mail/test', 'POST', {});
      if (r.ok) toast(`Test sent to ${r.to}`, 'ok');
      else toast(`Not sent: ${r.error || r.message || 'unknown'}`, 'err');
    } catch (e) {
      toast(e.message || 'Test failed', 'err');
    }
  },

  'mail-preview': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Preparing the briefing preview…', 'ok');
    try {
      const r = await api('/api/digest/preview');
      if (!r || !r.html) { toast('Nothing to preview today', 'err'); return; }
      modal({
        title: 'Briefing preview',
        body: `<p class="sub-line" style="margin-bottom:10px">This is exactly what a briefing looks like. Subject: <b>${esc(r.subject || '')}</b></p>
               <iframe title="Briefing preview" style="width:100%;height:60vh;border:1px solid var(--line-2);border-radius:10px;background:#fff" sandbox srcdoc="${esc(r.html)}"></iframe>`,
        actions: [{ label: 'Close', act: 'modal-close' }],
      });
    } catch (e) {
      toast(e.message || 'Preview failed', 'err');
    }
  },

  // A welcome for the whole team, one mail each, in order.
  'welcome-all': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const people = (S.d.users || []).filter((u) => u.email && u.active);
    if (!people.length) { toast('Nobody has an email address yet', 'warn'); return; }
    if (!confirm(`Send a welcome mail to ${people.length} ${people.length === 1 ? 'person' : 'people'}?\n\nEach one gets their own login and their own way in - the office password (first name, capital letter, @123), or a set-password code for an Owner's own login, which keeps the password it has. Nobody receives anyone else's mail.`)) return;
    const btn = document.querySelector('[data-act="welcome-all"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    try {
      const r = await api('/api/mail/welcome', 'POST', {});
      const tail = r.failed ? ` · ${r.failed} failed` : '';
      toast(`Welcome sent: ${r.sent} of ${r.total}${tail}${r.skipped ? ` · ${r.skipped} skipped` : ''}`,
        r.failed ? 'warn' : 'ok', r.failed ? 'Some inboxes did not get it' : 'Check the Dispatch logs');
    } catch (e) {
      toast(e.message || 'Could not send the welcome mails', 'err');
    } finally {
      const again = document.querySelector('[data-act="welcome-all"]');
      if (again) { again.disabled = false; again.textContent = 'Send a welcome to everyone'; }
    }
  },

  // "Send it later": nothing is mailed, and nothing is forgotten either. The
  // people stop being chased on the Team card and wait in Settings - Mail, where
  // the welcome card lists them with a Send button each.
  'welcome-later': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const s0 = S.d.settings || {};
    const held = welcomeHeldSet();
    const owed = welcomeOwed().filter((u) => !held.has(String(u.sub)));
    if (!owed.length) { render(); return; }
    el.disabled = true;
    try {
      const next = [...held, ...owed.map((u) => String(u.sub))];
      const res = await apiWithDelta('/api/settings', 'PUT',
        { ...s0, notify: { ...(s0.notify || {}), welcomeHold: next } });
      apply(res);
      render();
      toast(`Kept for later - send ${owed.length === 1 ? 'it' : 'them'} from Settings, Mail`,
        'ok', 'Waiting in Welcome mail');
    } catch (e) {
      toast(e.message || 'Could not put the welcome off', 'err');
    } finally {
      el.disabled = false;
    }
  },

  // The batch: only the people who are still waiting. Pressing it again after
  // everybody has been told sends nothing, which is the point.
  'welcome-pending': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const owed = (S.d.users || []).filter((u) => u.welcome_pending && u.email && u.active);
    if (!owed.length) { toast('Everybody has already been told', 'ok'); return; }
    if (!confirm(`Send the welcome to ${owed.length} ${owed.length === 1 ? 'person' : 'people'}?\n\nEach one gets their own login and their own way in - the office password (first name, capital letter, @123), or a set-password code for an Owner's own login, which keeps the password it has. Nobody who has already been welcomed is mailed again.`)) return;
    el.disabled = true;
    const label = el.textContent;
    el.textContent = 'Sending…';
    try {
      const r = await api('/api/mail/welcome', 'POST', { pending: true });
      const tail = r.failed ? ` · ${r.failed} failed` : '';
      toast(`Welcome sent: ${r.sent} of ${r.total}${tail}`, r.failed ? 'warn' : 'ok',
        r.pending ? `${r.pending} still waiting` : 'Nobody is left waiting');
      // Only the people the server says it actually sent to stop waiting.
      const told = new Set((r.people || []).filter((p) => p.status === 'sent')
        .map((p) => String(p.to || '').toLowerCase()));
      S.d.users = (S.d.users || []).map((u) => (told.has(String(u.email || '').toLowerCase())
        ? { ...u, welcome_pending: 0 } : u));
      render();
    } catch (e) {
      toast(e.message || 'Could not send the welcome mails', 'err');
    } finally {
      el.disabled = false;
      el.textContent = label;
    }
  },

  // One person, one mail. Nobody types a password: the mail carries the office
  // rule (`Amit@123`), the Worker sets the account to the same word as it sends,
  // and the button only has to say which person it is for. The one exception is
  // the owner's own login, which keeps its password - that mail carries a
  // set-password code instead, so the account never depends on a mailbox.
  'welcome-person': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const id = el.getAttribute('data-id');
    const name = el.getAttribute('data-name') || 'this person';
    if (!id) return;
    const user = (S.d.users || []).find((u) => u.sub === id) || {};
    const pw = standardPassword(user.name || name, user.email);
    if (!confirm(`Send ${name} a welcome mail?\n\nTheir login: ${user.email || ''}\nPassword: ${pw}\n\nThe password is set on the account as this mail goes, so what they read works. It is the same rule for everybody - first name, capital letter, @123. An Owner's own login is the one exception: it keeps the password it has, and the mail carries a set-password code instead.`)) return;
    el.disabled = true;
    const label = el.textContent;
    el.textContent = 'Sending…';
    try {
      const r = await api(`/api/users/${encodeURIComponent(id)}/welcome`, 'POST', {});
      toast(r.status === 'sent'
        ? `Welcome sent to ${r.to}${r.mode === 'code' ? ' \u00b7 with a set-password code' : ''}`
        : `Not sent: ${r.error || r.status}`,
        r.status === 'sent' ? 'ok' : 'err');
    } catch (e) {
      toast(e.message || 'Could not send the welcome', 'err');
    } finally {
      el.disabled = false;
      el.textContent = label;
    }
  },

  'mail-logs': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Reading the mail log…', 'ok');
    try {
      const r = await api('/api/mail/logs?limit=80');
      const rows = r.logs || [];
      const body = rows.length
        ? `<div class="table-wrap"><table>
             <thead><tr><th>When</th><th>Kind</th><th>To</th><th>From</th><th>Status</th></tr></thead>
             <tbody>${rows.map((l) => `<tr>
               <td class="mono">${esc(String(l.at || '').slice(0, 16))}</td>
               <td>${esc(l.kind || '')}</td>
               <td>${esc(l.to_addr || '')}<small class="sub-line">${esc(l.subject || '')}</small></td>
               <td>${esc(l.from_addr || '')}</td>
               <td><span class="badge ${l.status === 'sent' ? 'green' : 'red'}">${esc(l.status || '')}</span>
                 ${l.error ? `<small class="sub-line">${esc(l.error)}</small>` : ''}</td>
             </tr>`).join('')}</tbody></table></div>`
        : '<p class="sub-line">Nothing has been sent yet. A row appears here for every attempt, including failures.</p>';
      modal({
        title: 'Dispatch logs',
        body: `<p class="sub-line" style="margin-bottom:10px">${r.summary && r.summary.sent ? `Sent: ${r.summary.sent}` : ''}${r.summary && r.summary.failed ? ` · Failed: ${r.summary.failed}` : ''}</p>${body}`,
        actions: [{ label: 'Close', act: 'modal-close' }],
      });
    } catch (e) {
      toast(e.message || 'Could not read the log', 'err');
    }
  },

  'save-alerts': async () => {
    // This button saves the *delivery channel* card. The email identity, the
    // briefing time, the limits and the senders belong to the dispatch card and
    // are saved by its own button. Reading them here read fields that are no
    // longer on this card - which parsed as empty and silently wiped the
    // timezone, the From name, the From address and the test recipient every
    // time somebody pressed Save on this card. Start from the saved settings
    // and overwrite only what this card actually owns.
    const base = S.d.settings.notify || {};
    const val = (k) => (($(`[data-notify="${k}"]`) || {}).value || '').trim();
    const notify = {
      ...base,
      whatsapp: !!($('[data-notify="whatsapp"]') || {}).checked,
      webhook: val('webhook'),
      escalate: Number(val('escalate')) || 2,
      leadership: Array.from(document.querySelectorAll('[data-lead]'))
        .filter((el) => el.checked).map((el) => el.getAttribute('data-lead')),
    };
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, notify }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, notify });
      preview.commit();
      apply(res); render();
      const warn = (res && res.warnings) || [];
      if (warn.length) toast(`Saved, with a change: ${warn[0]}`, 'err');
      else toast('Alert settings saved', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'preview-digest': async () => {
    window.open('/api/digest/preview', '_blank', 'noopener');
  },
  'run-digest': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/digest/run', 'POST', {});
      const skipped = res.quiet ? ` · ${res.quiet} skipped (nothing to read)` : '';
      const firsts = res.firsts ? ` · ${res.firsts} first-ever${res.firsts === 1 ? '' : 's'} sent anyway` : '';
      toast(res.failed
        ? `Sent ${res.sent}, failed ${res.failed} - check the outbox`
        : `Briefing sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}${skipped}${firsts}`,
      res.failed ? 'err' : 'ok');
      render();
    } catch (e) { toast(e.message, 'err'); } finally { el.disabled = false; }
  },
  'run-sweep': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/alerts/run', 'POST', {});
      renderNotifs();
      toast(`${res.raised} alert(s) raised · ${res.delivered} message(s) sent`, res.raised ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
    el.disabled = false;
  },
  'retry-alerts': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/notifications/retry', 'POST', {});
      renderNotifs();
      toast(res.sent ? `${res.sent} message(s) re-sent` : `Still failing (${res.still}) - check the channel keys`, res.sent ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
    el.disabled = false;
  },
  'test-alert': async (el) => {
    // Working at once: a test message is a round trip through somebody else's
    // mail server, so the press is answered immediately.
    if (el) el.disabled = true;
    toast('Queuing a test alert to you…', 'ok');
    try {
      const res = await apiWithDelta('/api/notifications/test', 'POST');
      apply(res); render();
      toast(res.channels ? `${res.channels} alert(s) queued to you` : 'No channel is enabled yet - turn one on and save first', res.channels ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
  },
  'run-escalations': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/escalations/run', 'POST');
      apply(res); render();
      toast(`${res.orders} overdue order(s) · ${res.alerts} alert(s) queued`, res.alerts ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); el.disabled = false; }
  },
  'save-company': async (el) => {
    const panel = document.querySelector('.set-panel[data-set-panel="documents"]');
    if (!panel) return;
    const val = (n) => {
      const f = panel.querySelector(`[name="${n}"]`);
      return f ? String(f.value || '').trim() : '';
    };
    const company = {
      name: val('co_name'),
      gstin: val('co_gstin').toUpperCase(),
      address: val('co_address'),
      city: val('co_city'),
      state: val('co_state'),
      pincode: val('co_pincode'),
      phone: val('co_phone'),
      email: val('co_email'),
      bank: {
        name: val('co_bank_name'),
        account: val('co_bank_account'),
        ifsc: val('co_bank_ifsc').toUpperCase(),
        branch: val('co_bank_branch'),
        upi: val('co_bank_upi'),
      },
      terms: val('co_terms'),
      declaration: val('co_declaration'),
      sendFromName: val('co_from_name'),
      sendFromEmail: val('co_from_email'),
      sendReplyTo: val('co_reply_to'),
    };
    if (!company.name) return toast('The firm needs a name - it is printed at the top of every sheet', 'err');
    // Refused here, in words, before it can reach a document: the server would
    // only blank it, and a field that quietly empties itself is worse than one
    // that says what it wants.
    if (company.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(company.gstin)) {
      return toast('That GSTIN is not 15 characters in the GST shape (27ABCDE1234F1Z5) - nothing was saved', 'err');
    }
    el.disabled = true;
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, company }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, company });
      preview.commit();
      apply(res);
      render();
      const first = (res.warnings || [])[0];
      toast(first || 'Letterhead saved - every document prints it from now on', first ? 'warn' : 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'set-tab': (el) => {
    const tab = el.dataset.tab;
    if (!tab || tab === S.settingsTab) return;
    S.settingsTab = tab;
    render();
    // The bar stays where it was instead of jumping under the pointer.
    const again = document.querySelector(`.set-tab[data-tab="${tab}"]`);
    if (again) again.focus({ preventScroll: true });
  },
  'reset-planning': () => {
    // The form, not the server: nothing changes until Save planning settings is
    // pressed, so a mis-click costs a look at the SOP and nothing else.
    const DEFAULTS = { dur_des: 5, dur_apr: 2, dur_pro: 7, dur_qc: 1, dur_dsp: 1, cap: 8, tight: 3 };
    for (const [name, value] of Object.entries(DEFAULTS)) {
      const input = document.querySelector(`[data-set="${name}"]`);
      if (input) input.value = String(value);
    }
    for (const box of document.querySelectorAll('[data-off]')) {
      const off = Number(box.dataset.off) === 0;
      box.checked = off;
      const chip = box.closest('.set-day');
      if (chip) chip.classList.toggle('on', !off);
    }
    paintWorkweek();
    const dur = {};
    for (const i of document.querySelectorAll('[data-set^="dur_"]')) dur[i.dataset.set.slice(4)] = Number(i.value);
    const capEl = document.querySelector('[data-set="cap"]');
    const cap = capEl ? Number(capEl.value) : undefined;
    document.querySelectorAll('[data-sop-ref]').forEach((el) => { el.innerHTML = sopCard({ dur, cap }); });
    toast('Defaults are back in the form - save to keep them', 'ok');
  },
  'save-settings': async () => {
    const dur = {};
    $$('[data-set^="dur_"]').forEach((i) => { dur[i.dataset.set.slice(4)] = Number(i.value); });
    const capVal = $('[data-set="cap"]');
    const tight = $('[data-set="tight"]');
    const off = $$('[data-off]').filter((i) => i.checked).map((i) => Number(i.dataset.off));
    // Per-stage chase: the two numbers beside each stage, read off the form so a
    // typo is refused before it reaches the cron.
    const stageSla = { ...(S.d.settings.stageSla || {}) };
    $$('[data-sla]').forEach((input) => {
      const [key, which] = String(input.dataset.sla || '').split(':');
      if (!key || !which) return;
      const row = { ...(stageSla[key] || { days: 1, mailEvery: 4 }) };
      row[which === 'days' ? 'days' : 'mailEvery'] = Number(input.value);
      stageSla[key] = row;
    });
    // Who gets the work, read off the same card. A named rule with no person is
    // saved as least busy: a rule that assigns to nobody is not a rule.
    const assign = { ...(S.d.settings.assign || {}) };
    $$('[data-assign]').forEach((sel) => {
      const key = sel.dataset.assign;
      const row = sel.closest('.asg-row');
      const who = row && row.querySelector('[data-assign-sub]');
      const asked = ['off', 'pool', 'busy', 'named'].includes(sel.value) ? sel.value : 'off';
      const sub = who ? who.value : '';
      const mode = asked === 'named' && !sub ? 'busy' : asked;
      assign[key] = { mode, sub: mode === 'named' ? sub : null };
    });
    const body = {
      dur,
      cap: capVal ? Number(capVal.value) : S.d.settings.cap,
      tight: tight ? Number(tight.value) : S.d.settings.tight,
      off,
      holidays: S.d.settings.holidays,
      access: S.d.settings.access,
      notify: S.d.settings.notify,
      stageSla,
      assign,
    };
    // The panel is saved on the click: every number on it is in the record
    // before the request leaves, and the request is what makes it true.
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, ...body }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', body);
      preview.commit();
      apply(res); render(); toast('Planning settings saved', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  // Save is about the one selection on screen: the role's defaults, or this
  // person's own list. Nothing else is touched - a role you did not open keeps
  // exactly the ticks it already had.
  'save-access': async () => {
    const s0 = S.d.settings || {};
    const ui = accessUi();
    const sel = accessSelKey(ui);
    const draft = S.accessUI && S.accessUI.draft && S.accessUI.draft.sel === sel ? S.accessUI.draft.keys : null;
    const cat = accessKeys();
    const fromDom = Array.from(document.querySelectorAll('[data-access-tick]'))
      .filter((b) => b.checked).map((b) => b.dataset.accessTick);
    const keys = (draft || fromDom).filter((k) => cat.includes(k));
    const accessDept = { ...(s0.accessDept || {}) };
    const accessPeople = { ...(s0.accessPeople || {}) };
    // A department this person was given: the ticks are written for them and that
    // floor, and the save also puts the department on their account - the list
    // assignment and alerts read - so the two can never disagree.
    if (ui.sub && ui.scope) {
      const sub = ui.sub;
      const scope = ui.scope;
      const person = (S.d.users || []).find((p) => p.sub === sub) || {};
      const had = JSON.parse(JSON.stringify((s0.accessGrants || {})[sub] || {}));
      // The ticks are on the screen the moment Save is pressed, and the request
      // goes out behind them: a save that waits for a round trip feels like it
      // did not happen, and gets pressed twice.
      const grants = accessGrantLocal(sub, scope, keys);
      if (S.accessUI) S.accessUI.draft = null;
      refreshAccessCard();
      toast(`Access saved for ${person.name || 'this person'} in ${scope}`, 'ok');
      apiWithDelta('/api/settings', 'PUT', { ...s0, accessGrants: grants })
        .then((res) => apply(res))
        .catch((e) => {
          S.d.settings.accessGrants = { ...(S.d.settings.accessGrants || {}), [sub]: had };
          refreshAccessCard();
          toast(e.message || 'That save did not go through', 'err');
        });
      return;
    }
    const beforePeople = JSON.parse(JSON.stringify(s0.accessPeople || {}));
    const beforeDept = JSON.parse(JSON.stringify(s0.accessDept || {}));
    if (!ui.sub) {
      // "All": the department's own rule, which every account in it follows.
      // Old spellings of the same department are dropped as they are replaced,
      // so a rule cannot exist twice under two names.
      for (const name of Object.keys(accessDept)) {
        if (foldDeptUi(name).toLowerCase() === String(ui.dept).toLowerCase()) delete accessDept[name];
      }
      accessDept[ui.dept] = keys;
    } else {
      const person = (S.d.users || []).find((p) => p.sub === ui.sub) || {};
      const ownRole = person.role || 'editor';
      // What they would have without a list of their own: the department's rule
      // when there is one, their role when there is not. Comparing against the
      // role alone would have written a frozen copy of the department's rule the
      // moment someone pressed Save without changing anything.
      const personDept = foldDeptUi(person.dept) || ui.dept;
      const ruleKey = Object.keys(s0.accessDept || {})
        .find((k) => foldDeptUi(k).toLowerCase() === String(personDept).toLowerCase());
      // What they would have without a list of their own, for anybody - the owner
      // included, because its screens are ticks like everybody else's now.
      const roleKeys = ruleKey && Array.isArray(s0.accessDept[ruleKey])
        ? s0.accessDept[ruleKey] : ((s0.access || {})[ownRole] || []);
      const same = keys.length === roleKeys.length && keys.every((k) => roleKeys.includes(k));
      // Matching their role means "no list of my own", so a person needs no setup
      // at all and an account can never be stranded on an old list.
      if (same) delete accessPeople[ui.sub];
      else accessPeople[ui.sub] = keys;
    }
    // The ticks are the save: the card and the menus move now, and the request
    // follows. A rule that waited for its own round trip looked unsaved, so it
    // was saved again - and again.
    S.d.settings.accessPeople = accessPeople;
    S.d.settings.accessDept = accessDept;
    if (S.accessUI) S.accessUI.draft = null;
    refreshAccessCard();
    render();
    toast(ui.sub
      ? 'Access saved for this person'
      : `Access saved for everyone in ${ui.dept}`, 'ok');
    apiWithDelta('/api/settings', 'PUT', {
      ...s0, accessPeople, accessDept, accessCustom: s0.accessCustom || [],
    })
      .then((res) => apply(res))
      .catch((e) => {
        S.d.settings.accessPeople = beforePeople;
        S.d.settings.accessDept = beforeDept;
        refreshAccessCard();
        render();
        toast(e.message || 'That save did not go through', 'err');
      });
  },

  // Undo a department rule: everyone in it goes back to following their role,
  // which is the state every workspace was in before this screen existed.
  'reset-dept-access': (el) => {
    const dept = el.dataset.dept;
    const s0 = S.d.settings || {};
    const before = JSON.parse(JSON.stringify(s0.accessDept || {}));
    const accessDept = { ...(s0.accessDept || {}) };
    for (const name of Object.keys(accessDept)) {
      if (foldDeptUi(name).toLowerCase() === String(dept).toLowerCase()) delete accessDept[name];
    }
    s0.accessDept = accessDept;
    refreshAccessCard();
    apiWithDelta('/api/settings', 'PUT', { ...s0, accessDept })
      .then((res) => apply(res))
      .catch((e) => {
        S.d.settings.accessDept = before;
        refreshAccessCard();
        toast(e.message || 'That did not save', 'err');
      });
    toast(`${dept} follows its roles again`, 'ok');
  },

  // The department picker: switching department drops the person selection,
  // because a person belongs to exactly one of places.
  'access-dept-set': (el) => {
    const ui = accessUi();
    const value = el.dataset.value || '';
    closePicks();
    if (value === '__custom__') { ACTIONS['add-access-dept'](); return; }
    ui.dept = value;
    ui.sub = '';
    S.accessUI.draft = null;
    refreshAccessCard();
  },
  // The members picker: "" is All of them, anything else is one account.
  'access-person-set': (el) => {
    const ui = accessUi();
    closePicks();
    ui.sub = el.dataset.value || '';
    // A person opens on their own department, never on a floor the last person
    // was being given.
    ui.scope = '';
    S.accessUI.draft = null;
    refreshAccessCard();
  },

  // Which floor of this person the ticks below belong to: their own, or one they
  // have been given.
  'access-scope': (el) => {
    const ui = accessUi();
    if (!ui.sub) return;
    const dept = foldDeptUi(el.dataset.dept || '');
    S.accessUI.draft = null;
    ui.scope = dept;
    accessUi();
    refreshAccessCard();
  },

  // Which of their departments the person's own card shows. A display choice, so
  // it saves the moment it is clicked rather than waiting for Save access - and
  // the card cannot be left with nothing on it.
  'access-card-dept': (el) => {
    const ui = accessUi();
    if (!ui.sub) return;
    const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    if (!person) return;
    const dept = foldDeptUi(el.dataset.dept || '');
    const all = deptListOf(person);
    if (!dept || !all.length) return;
    const cur = profileDeptsOf(person);
    const on = cur.some((d) => d.toLowerCase() === dept.toLowerCase());
    if (on && cur.length === 1) {
      toast('The card shows at least one department', 'err');
      return;
    }
    const want = on ? cur.filter((d) => d.toLowerCase() !== dept.toLowerCase()) : [dept, ...cur];
    // The person's own order, so the primary stays first on the card.
    const ordered = all.filter((d) => want.some((x) => x.toLowerCase() === d.toLowerCase()));
    const s0 = S.d.settings || {};
    const before = JSON.parse(JSON.stringify(s0.profileDepts || {}));
    const map = { ...(s0.profileDepts || {}) };
    if (ordered.length === all.length) delete map[ui.sub];
    else map[ui.sub] = ordered;
    // The circle fills now; the save follows it.
    S.d.settings.profileDepts = map;
    refreshAccessCard();
    apiWithDelta('/api/settings', 'PUT', { ...s0, profileDepts: map })
      .then((res) => apply(res))
      .catch((e) => {
        S.d.settings.profileDepts = before;
        refreshAccessCard();
        toast(e.message || 'The card list did not save', 'err');
      });
  },

  // Give this person another department. It is written straight away - the pill
  // appears in the row and the department goes onto the account, which is what
  // assignment and the hand-over alerts read - and the ticks for that floor open
  // underneath, starting from the floor's own rule, ready to be cut down.
  'access-grant-add': (el) => {
    const value = String(el.dataset.value || '').trim();
    closePicks();
    if (!value) return;
    const ui = accessUi();
    if (!ui.sub) return;
    const dept = foldDeptUi(value);
    const sub = ui.sub;
    const person = (S.d.users || []).find((p) => String(p.sub) === String(sub)) || {};
    const name = person.name || 'this person';
    const s0 = S.d.settings || {};
    // Already theirs: just open it, so a click is never a no-op.
    if (Object.keys((s0.accessGrants || {})[sub] || {}).some((k) => foldDeptUi(k).toLowerCase() === dept.toLowerCase())) {
      S.accessUI.draft = null;
      ui.scope = dept;
      refreshAccessCard();
      return;
    }
    // On screen first - the pill, the department on the account, its ticks open -
    // then the save. Nothing is ticked for them until somebody ticks it.
    accessGrantLocal(sub, dept, []);
    S.accessUI.draft = null;
    S.accessUI.scope = dept;
    refreshAccessCard();
    toast(`${dept} added to ${name} - tick what they need, then Save access`, 'ok');
    const grants = { ...(S.d.settings.accessGrants || {}) };
    apiWithDelta('/api/settings', 'PUT', { ...s0, accessGrants: grants })
      .then((res) => apply(res))
      .catch((e) => {
        accessGrantOffLocal(sub, dept);
        if (S.accessUI && String(S.accessUI.scope) === dept) S.accessUI.scope = '';
        refreshAccessCard();
        toast(e.message || `Could not add ${dept}`, 'err');
      });
  },

  // Take a department away from this person: the grant and the department both
  // go, so they stop being counted on that floor for assignment and alerts too.
  'access-grant-off': (el) => {
    const ui = accessUi();
    const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    const dept = foldDeptUi(String(el.dataset.dept || ''));
    if (!person || !dept) return;
    const name = person.name || person.email || 'this person';
    if (!confirm(`Take ${dept} away from ${name}? Their ticks for that department are removed with it.`)) return;
    const sub = person.sub;
    const s0 = S.d.settings || {};
    const before = { grants: JSON.parse(JSON.stringify(s0.accessGrants || {})), depts: deptListOf(person) };
    // The pill, the ticks and the department leave together, in one frame.
    const grants = accessGrantOffLocal(sub, dept);
    S.accessUI.scope = '';
    S.accessUI.draft = null;
    refreshAccessCard();
    toast(`${dept} taken away from ${name}`, 'ok');
    const list = before.depts.filter((d) => foldDeptUi(d).toLowerCase() !== dept.toLowerCase());
    const undo = () => {
      S.d.settings.accessGrants = before.grants;
      S.d.users = (S.d.users || []).map((u) => (String(u.sub) === String(sub) ? { ...u, depts: JSON.stringify(before.depts) } : u));
      refreshAccessCard();
    };
    api(`/api/users/${encodeURIComponent(sub)}`, 'PATCH',
      { dept: list[0] || person.dept || null, depts: list })
      .then((userRes) => patchUserLocal(userRes.user))
      .then(() => apiWithDelta('/api/settings', 'PUT', { ...s0, accessGrants: grants }))
      .then((res) => apply(res))
      .catch((e) => { undo(); toast(e.message || `Could not take ${dept} away`, 'err'); });
  },

  // A department that has no account yet - the rule can exist before the people
  // do, which is how a new team is set up on purpose rather than by accident.
  'add-access-dept': () => {
    const body = `<div class="form-grid">
      <label class="field wide"><span>Department name *</span>
        <input name="dept" autocomplete="off" placeholder="e.g. Fabrication" required maxlength="40" />
      </label>
    </div>
    <p class="sub-line" style="margin-top:10px">The name is saved on the first person you put in it. Picking it here lets you set its access first.</p>`;
    modal({
      title: 'Custom department',
      sub: 'Any name the plant actually uses.',
      body,
      submit: 'Use this department',
      onSubmit(data) {
        const name = String(data.dept || '').trim().replace(/\s+/g, ' ');
        if (!name) throw new Error('Type a department name');
        if (!/^[A-Za-z0-9][A-Za-z0-9 &/._()+-]{0,39}$/.test(name)) throw new Error('Use letters, digits and spaces');
        accessUi();
        S.accessUI.dept = foldDeptUi(name);
        S.accessUI.sub = '';
        S.accessUI.draft = null;
        closeModal();
        refreshAccessCard();
        toast(`${name} selected - tick what it may do, then Save`, 'ok');
      },
    });
  },
  // A new access control, added under the last one - "Login" is the example the
  // operator gave. The slug is derived from what they type, so the tick the
  // server checks and the tick on screen can never drift apart.
  'add-access-key': async () => {
    const input = document.querySelector('[data-access-new]');
    const label = String((input && input.value) || '').trim();
    if (!label) return toast('Type what the access is for, e.g. Login', 'err');
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
    if (!/^[a-z][a-z0-9_]{1,23}$/.test(key)) return toast('Use letters and digits, e.g. Login or Store entry', 'err');
    const s0 = S.d.settings || {};
    const custom = Array.isArray(s0.accessCustom) ? s0.accessCustom : [];
    if (ACCESS_BASE.some(([k]) => k === key) || custom.some((d) => d.key === key)) {
      return toast(`"${label}" is already in the list`, 'err');
    }
    if (custom.length >= 12) return toast('Twelve custom access controls are enough', 'err');
    const accessCustom = [...custom, { key, label }];
    const preview = optimistic(() => { S.d.settings = { ...s0, accessCustom }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...s0, accessCustom });
      // Keep the screen honest even if the reply is a delta: the new control is
      // in the list from this moment, so the tick appears under Delete.
      S.d.settings = { ...s0, accessCustom };
      apply(res);
      // Show it ticked for whoever is on screen: adding a control and then having
      // to hunt for it is how a permission gets half-applied.
      const ui = accessUi();
      const keys = accessTicked(ui).concat([key]);
      S.accessUI.draft = { sel: accessSelKey(ui), keys };
      refreshAccessCard();
      toast(`"${label}" added - tick who may use it, then Save`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },
  'del-access-key': async (el) => {
    const key = el.dataset.key;
    const s0 = S.d.settings || {};
    const custom = Array.isArray(s0.accessCustom) ? s0.accessCustom : [];
    const def = custom.find((d) => d.key === key);
    if (!def) return;
    if (!confirm(`Remove the access control "${def.label}"? It disappears from every role and every person.`)) return;
    const access = {};
    for (const [role, list] of Object.entries(s0.access || {})) access[role] = (list || []).filter((k) => k !== key);
    const accessPeople = {};
    for (const [sub, list] of Object.entries(s0.accessPeople || {})) accessPeople[sub] = (list || []).filter((k) => k !== key);
    const accessCustom = custom.filter((d) => d.key !== key);
    const preview = optimistic(() => { S.d.settings = { ...s0, access, accessPeople, accessCustom }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', {
        ...s0, access, accessPeople, accessCustom,
      });
      preview.commit();
      S.d.settings = { ...s0, access, accessPeople, accessCustom };
      if (S.accessUI) S.accessUI.draft = null;
      apply(res); render(); toast(`"${def.label}" removed`, 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  // Back to the role: drop this person's own list, so the role decides again.
  'reset-person-access': (el) => {
    const sub = el.dataset.sub;
    const s0 = S.d.settings || {};
    const before = JSON.parse(JSON.stringify(s0.accessPeople || {}));
    const accessPeople = { ...(s0.accessPeople || {}) };
    if (!(sub in accessPeople)) return;
    delete accessPeople[sub];
    // One click, one visible answer: the screen shows the role default at once.
    s0.accessPeople = accessPeople;
    if (S.accessUI) S.accessUI.draft = null;
    refreshAccessCard();
    toast(`Back to ${el.dataset.role || 'role'} default`, 'ok');
    apiWithDelta('/api/settings', 'PUT', { ...s0, accessPeople })
      .then((res) => apply(res))
      .catch((e) => {
        S.d.settings.accessPeople = before;
        refreshAccessCard();
        toast(e.message || 'That did not save', 'err');
      });
  },
  'save-stakeholders': async () => {
    const map = new Map();
    $$('[data-stake]').forEach((i) => {
      const dept = i.dataset.dept;
      if (!map.has(dept)) map.set(dept, { dept });
      map.get(dept)[i.dataset.stake] = i.value;
    });
    const rows = Array.from(map.values());
    // The heads are in the record on the click: the drawer's "head" line and the
    // mail routing both read them, and neither should wait for a round trip.
    const preview = optimistic(() => { S.d.stakeholders = rows; });
    try {
      const res = await apiWithDelta('/api/stakeholders', 'PUT', { rows });
      preview.commit();
      apply(res); render(); toast('Department heads saved', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'add-holiday': async () => {
    const input = $('#holidayDate');
    if (!input || !input.value) return toast('Pick a date first', 'err');
    const holidays = [...new Set([...S.d.settings.holidays, input.value])].sort();
    // The holiday is in the calendar on the click, before the save.
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); toast('Holiday added', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'del-holiday': async (el) => {
    const holidays = S.d.settings.holidays.filter((h) => h !== el.dataset.date);
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); toast('Holiday removed', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'today-scope': (el) => {
    const scope = el.dataset.scope === 'mine' ? 'mine' : 'all';
    if (scope === S.todayScope) return;
    S.todayScope = scope;
    render();
  },
  'open-stage': (el) => {
    S.stage = el.dataset.stage;
    S.status = 'open';
    location.hash = '#/orders';
    render();
  },
  // The card's own switch, on the page it opened: the dashboard says "Delayed 6",
  // and the figure is still there to be undone in one click.
  'ord-late-step': () => {
    S.lateStep = !S.lateStep;
    render();
  },
  // Any card that names a list: set the filters, then go there.
  'kpi-go': (el) => {
    let go = {};
    try { go = JSON.parse(el.dataset.go || '{}'); } catch { go = {}; }
    goWhere(go);
  },
  'custom-role': (el) => customRoleModal(el.dataset.id, el.dataset.name || '', el.dataset.current || ''),
  'approve-order': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    // The stamp is on the order at once: "approved" is one word on one row.
    const preview = optimistic(() => {
      const copy = S.d.orders.slice();
      const at = copy.findIndex((o) => o.id === id);
      if (at >= 0) copy[at] = { ...copy[at], approval: 'approved', approved_at: S.d.today };
      S.d.orders = copy;
    });
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(id) + '/approval', 'POST', { decision: 'approve' });
      preview.commit();
      apply(res); render(); if (S.open === id) openDrawer(id, true);
      toast('Final approval given', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'request-access': () => requestAccessModal(),
  'req-approve': async (el) => {
    el.disabled = true;
    const preview = decideRequestLocally(el.dataset.id, 'approved');
    try {
      const res = await apiWithDelta('/api/access-requests/' + encodeURIComponent(el.dataset.id) + '/decision', 'POST', { decision: 'approve' });
      preview.commit();
      apply(res); render();
      toast(el.dataset.kind === 'mail' ? 'Their work email stays off'
        : el.dataset.kind === 'mail-on' ? 'Their work email is back on'
          : 'Access granted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'req-deny': async (el) => {
    const kind = el.dataset.kind;
    const ask = kind === 'mail'
      ? 'Switch their work email back on?'
      : kind === 'mail-on'
        ? 'Keep their work email off?'
        : 'Deny this access request?';
    if (!confirm(ask)) return;
    el.disabled = true;
    const preview = decideRequestLocally(el.dataset.id, 'denied');
    try {
      const res = await apiWithDelta('/api/access-requests/' + encodeURIComponent(el.dataset.id) + '/decision', 'POST', { decision: 'deny' });
      apply(res); render();
      toast(kind === 'mail' ? 'Their work email is back on'
        : kind === 'mail-on' ? 'Their work email stays off'
          : 'Request denied', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  notif: () => togglePanel('#notifPanel'),
  // The menu is also the only place the like count is read, so it is read when
  // the menu opens and not on a poll: a heart count is not worth a query a
  // minute for a panel nobody has open.
  account: () => {
    const wasClosed = !!($('#accountMenu') || {}).hidden;
    togglePanel('#accountMenu');
    if (wasClosed) refreshMyLikes();
  },
  'my-profile': () => {
    closePanels();
    const me = S.d.me || {};
    personCardModal((S.d.users || []).find((u) => String(u.sub) === String(me.sub)) || me);
  },
  // A password is changed through a mailed code, the same door "Forgot your
  // password?" opens - one path to a new password, wherever you start from.
  'change-password': () => {
    closePanels();
    forgotPasswordFlow((S.d.me && S.d.me.email) || '');
  },
  theme: () => toggleTheme(),
  'close-panels': () => closePanels(),
  'add-user': () => addUserModal(),
  'reset-password': (el) => resetPasswordModal(el.dataset.id, el.dataset.name || 'user'),
  // A person tile on the team card, or the eye in the directory: same card.
  'view-person': (el) => {
    const u = (S.d.users || []).find((x) => String(x.sub) === String(el.dataset.sub));
    if (u) personCardModal(u);
  },
  'view-contact': (el) => {
    const p = (S.d.deptPeople || []).find((x) => String(x.id || '') === String(el.dataset.id || ''));
    if (p) departmentContactModal(p);
  },
  'edit-person': (el) => {
    const u = (S.d.users || []).find((x) => String(x.sub) === String(el.dataset.sub));
    if (u) editPersonModal(u);
  },
  // Ticking a QC line. The verdict lands on the screen first - an inspector with
  // a part in one hand should never watch a spinner after tapping Pass - and the
  // whole sheet is written behind it, because the sheet is the document and a
  // line that saves on its own is a line somebody can lose.
  'qc-set': (el) => {
    const orderId = el.dataset.id;
    const item = el.dataset.item;
    const result = el.dataset.result;
    if (!orderId || !item || S.qc.orderId !== orderId) return;
    const row = (S.qc.items || []).find((r) => r.item === item);
    const same = row && row.result === result;
    // Pressing the verdict that is already on is how a line is taken back: the
    // fix was made, the line starts again. A custom line goes back to waiting
    // rather than off the sheet - the check is still this lot's.
    if (same && row && row.label) {
      S.qc.items = S.qc.items.map((r) => (r.item === item ? { ...r, result: 'pending' } : r));
    } else if (same) {
      S.qc.items = S.qc.items.filter((r) => r.item !== item);
    } else {
      S.qc.items = [
        ...S.qc.items.filter((r) => r.item !== item),
        { item, result, note: row ? row.note : '', label: row ? row.label : null },
      ];
    }
    // The row is painted in place, not the whole sheet: replacing twelve rows
    // on every click is what made the buttons feel like they jumped, and it
    // took the focus with it.
    qcPaintRow(item);
    qcPaintSummary(orderId);
    qcWrite(orderId);
  },
  'qc-all': (el) => {
    const orderId = el.dataset.id;
    const result = el.dataset.result;
    if (!orderId || !QC_RESULTS_UI.includes(result) || S.qc.orderId !== orderId) return;
    const byItem = new Map((S.qc.items || []).map((r) => [r.item, r]));
    // Every line, in one click - the twelve fixed ones and any the shop added.
    S.qc.items = qcLines(orderId).map(([item]) => {
      const row = byItem.get(item);
      return { item, result, note: row ? row.note : '', label: row ? row.label : null };
    });
    qcPaintRows(orderId);
    qcPaintSummary(orderId);
    qcWrite(orderId);
    toast(`Every line set to ${result === 'review' ? 'under review' : result}`, result === 'fail' ? 'warn' : 'ok');
  },
  'qc-add-line': (el) => {
    const orderId = el.dataset.id;
    if (!orderId || S.qc.orderId !== orderId) return;
    const box = document.querySelector(`[data-qc-new-label="${orderId}"]`);
    const label = (box ? box.value : '').trim();
    if (!label) { if (box) box.focus(); return; }
    // The key is generated here, never typed: it has to be stable across
    // reloads and short enough to print, and a sentence cannot be either.
    const key = 'x_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    S.qc.items = [...(S.qc.items || []), { item: key, result: 'pending', note: null, label }];
    paintQc(orderId);
    qcWrite(orderId);
  },
  'qc-remove-line': (el) => {
    const orderId = el.dataset.id;
    const item = el.dataset.item;
    if (!orderId || !item || S.qc.orderId !== orderId) return;
    S.qc.items = (S.qc.items || []).filter((r) => r.item !== item);
    paintQc(orderId);
    qcWrite(orderId);
  },
  'kit-print': () => window.print(),
  // Back to the record, not to the top of the orders list: the person came from
  // one order's drawer and that is where they were working.
  'kit-back': (el) => {
    S.open = el.dataset.id || null;
    location.hash = '#/orders';
    if (S.open) setTimeout(() => { try { openDrawer(S.open); } catch { /* the drawer can wait for a click */ } }, 0);
  },
  'like-person': (el) => {
    // Instant, then honest. The heart fills and the count moves on the click -
    // waiting for a round trip before showing anything is what made a like feel
    // like a form submission. The request goes out right behind it; the answer
    // is the number of record, and a failure puts the heart back.
    const sub = el.dataset.id;
    el.dataset.dirty = '1';            // this card's number is the click's now
    const count = el.querySelector('[data-like-count]');
    const wasOn = el.classList.contains('on');
    const before = Number(el.dataset.likes) || 0;
    const nowOn = !wasOn;
    const after = Math.max(0, before + (nowOn ? 1 : -1));

    el.classList.toggle('on', nowOn);
    el.setAttribute('aria-pressed', nowOn ? 'true' : 'false');
    el.dataset.likes = String(after);
    if (count) setLikeCount(count, after);
    popHeart(el);
    // Only when turning it on. Hearts for un-liking would be a celebration of
    // taking something back.
    if (nowOn && !wasOn) burstHearts(el);

    // One request per person at a time, in order: a fast double click must not
    // race two toggles and land on whichever the server answers last.
    const run = (LIKE_QUEUE.get(sub) || Promise.resolve()).then(async () => {
      try {
        const r = await api('/api/users/' + encodeURIComponent(sub) + '/likes', 'POST', {});
        if (!el.isConnected) return;
        const truth = Number(r.likes) || 0;
        el.dataset.likes = String(truth);
        if (count) setLikeCount(count, truth);
        el.classList.toggle('on', !!r.liked);
        el.setAttribute('aria-pressed', r.liked ? 'true' : 'false');
      } catch (e) {
        if (!el.isConnected) return;
        el.dataset.likes = String(before);
        el.classList.toggle('on', wasOn);
        el.setAttribute('aria-pressed', wasOn ? 'true' : 'false');
        if (count) setLikeCount(count, before);
        toast(e.message || 'That like did not save', 'err');
      }
    });
    LIKE_QUEUE.set(sub, run.catch(() => {}));
  },
  'delete-person': (el) => {
    const sub = el.dataset.id;
    const name = el.dataset.name || 'this person';
    modal({
      title: 'Delete this User?',
      icon: '<span class="warn-ico red">⚠</span>',
      sub: `${name} will be removed from the workspace.`,
      submit: 'Delete this User',
      submitClass: 'delete',
      body: `<p class="sub-line" style="margin:0">This cannot be undone. Their sessions, likes and personal alerts are removed with the account. Work they finished stays in the audit trail.</p>`,
      async onSubmit() {
        const preview = optimistic(() => {
          S.d.users = (S.d.users || []).filter((u) => String(u.sub) !== String(sub));
          S.d.deptPeople = (S.d.deptPeople || []).map((p) =>
            String(p.sub || '') === String(sub) ? { ...p, sub: null } : p);
        });
        closeModal();
        try {
          await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'DELETE');
          preview.commit();
          render();
          toast('User deleted', 'ok', 'Removed');
        } catch (e) {
          preview.rollback();
          render();
          toast(e.message, 'err');
        }
      },
    });
  },
  // Your own account: the two things the app never let a person do.
  'edit-profile': () => profileModal(),
  // Photo picking inside the profile dialog. The file input is hidden and the
  // button presses it, because a naked file input is the ugliest control on the
  // web; the actual upload happens on Save, like every other field.
  'pick-photo': () => {
    const input = document.getElementById('photoInput');
    if (input) input.click();
  },
  'clear-photo': () => {
    S.photoDraft = null;
    const prev = document.getElementById('photoPreview');
    if (prev) prev.innerHTML = avatarFor({ ...(S.d.me || {}), photo_at: null }, 'avatar lg');
    const rm = document.querySelector('[data-act="clear-photo"]');
    if (rm) {
      rm.hidden = true;
    }
    const pick = document.querySelector('[data-act="pick-photo"]');
    if (pick) pick.textContent = 'Add a photo';
  },
  'change-my-password': () => myPasswordModal(),
  // The eye next to a password field. One button, two states: type what you
  // meant to type, and put it back before someone walking past reads it.
  // "Didn't receive code? Resend" - a second code for the same address. The
  // server already refuses to send more than five an hour and answers the same
  // way either way, so this button cannot be used to find out who has an account.
  'pw-resend': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const form = $('#modalForm');
    const email = form && form.dataset.email;
    if (!email) return;
    el.disabled = true;
    try {
      const res = await api('/api/auth/forgot', 'POST', { email });
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask an admin to reset your password', 'warn', 'No mail');
        return;
      }
      toast(`A new code is on its way to ${email}`, 'ok', 'Check your inbox');
      const boxes = $$('[data-otp] input', form);
      boxes.forEach((b) => { b.value = ''; b.classList.remove('on'); });
      const hidden = form.querySelector('input[name="code"]');
      if (hidden) hidden.value = '';
      if (boxes[0]) boxes[0].focus();
    } catch (e) {
      toast(e.message || 'Could not resend the code', 'err');
    } finally {
      el.disabled = false;
    }
  },

  // "Forgot password? Reset via email" - on the card, where the person who has
  // forgotten it is standing. The code goes to their own address, and the six
  // boxes that take it are the same card the sign-in screen opens.
  'reset-via-email': async () => {
    const email = String((S.d.me && S.d.me.email) || '').trim();
    closeModal();
    if (!email) {
      toast('This account has no email on it - ask an admin to reset your password', 'warn', 'No address');
      forgotPasswordFlow('');
      return;
    }
    try {
      const res = await api('/api/auth/forgot', 'POST', { email });
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask an admin to reset your password', 'warn', 'No mail');
        return;
      }
      toast(`A 6-digit code is on its way to ${email}`, 'ok', 'Check your inbox');
      resetPasswordFlow(email);
    } catch (e) {
      toast(e.message || 'Could not send the code', 'err');
    }
  },

  'pw-eye': (el) => {
    const input = el.parentElement && el.parentElement.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.innerHTML = icon(show ? 'eyeOff' : 'eye');
    el.title = show ? 'Hide password' : 'View password';
    el.setAttribute('aria-label', el.title);
    el.classList.toggle('on', show);
    try { input.focus({ preventScroll: true }); } catch { input.focus(); }
  },
  signout: async () => {
    stopSync();
    try { await api('/api/auth/logout', 'POST'); } catch { /* ignore */ }
    clearCache();
    S.d = null;
    location.reload();
  },
  import: () => importModal(),
  export: () => { exportOrders(); exportDispatches(); },
  'ai-toggle': () => {
    const panel = $('#aiPanel');
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      renderAi();
      const input = $('#aiInput');
      if (input) input.focus();
    }
  },
  'ai-confirm': async () => {
    if (!AI.pending) return;
    const step = AI.pending;
    AI.pending = null;
    renderAi();
    await aiRunStep(step);
  },
  'ai-cancel': () => {
    AI.log.push({ role: 'assistant', content: 'Action cancelled.' });
    AI.pending = null;
    renderAi();
  },
};

/* ── event wiring ──────────────────────────────────────────── */
/* Rows are divs (a button cannot hold the buttons beside it), so give them the
 * one thing a button gives for free: Enter and Space. */
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const el = ev.target && ev.target.closest ? ev.target.closest('[role="button"][data-act]') : null;
  if (!el) return;
  ev.preventDefault();
  el.click();
});

document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!['notif', 'account', 'theme'].includes(el.dataset.act)) closePanels();
  await fn(el);
});

/* Focusing a stage date field is the signal that somebody is working on it. */
document.addEventListener('focusin', (ev) => {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-act="stage-focus"]') : null;
  if (el) S.openStage = el.dataset.stage || null;
});

document.addEventListener('click', (ev) => {
  if (!ev.target.closest('.pick')) closePicks();
  if (!ev.target.closest('.act-menu')) closeActMenus();
  if (ev.target.closest('.popover') || ev.target.closest('[data-act="notif"]') || ev.target.closest('[data-act="account"]')) return;
  closePanels();
});

document.addEventListener('change', async (ev) => {
  // The inspection's one note is written when the field is left, like any other
  // text on this screen: one save per note, and only when the words are done.
  const sheetNote = ev.target.closest && ev.target.closest('[data-qc-sheet-note]');
  if (sheetNote) {
    const card = sheetNote.closest('[data-qc-body]');
    const orderId = card && card.dataset.qcBody;
    if (!orderId || S.qc.orderId !== orderId) return;
    const text = String(sheetNote.value || '').trim().slice(0, 500);
    if (String(S.qc.note || '') === text) return;
    const before = S.qc.note || '';
    S.qc.note = text;
    try {
      const res = await api('/api/orders/' + encodeURIComponent(orderId) + '/qc', 'PUT', {
        items: (S.qc.items || []).map((r) => ({ item: r.item, result: r.result, note: r.note || '' })),
        note: text,
      });
      if (S.qc.orderId === orderId) {
        S.qc.items = res.items || S.qc.items;
        if (typeof res.note === 'string') S.qc.note = res.note;
      }
    } catch (e) {
      S.qc.note = before;
      toast(e.message || 'That note did not save', 'err');
    }
    return;
  }

  // A photo taken for the inspection. It uploads through the same pipeline as
  // every other file - archive first, D1 as the stop-gap - and only then shows
  // up in the card, so a tick beside it always means a file that exists.
  const shot = ev.target.closest && ev.target.closest('[data-qc-photo]');
  if (shot) {
    const orderId = shot.dataset.qcPhoto;
    const file = shot.files && shot.files[0];
    if (!file) return;
    shot.value = '';
    // The same one-pass scan as any other file: a photo for the inspection is
    // still a file going into the archive, and the person attaching it should
    // see the same lines turn.
    const res = await attachFile(orderId, file, 'qc');
    if (res.ok) {
      S.qc.orderId = null;
      await loadQc(orderId);
      S.files.orderId = null;
      loadAttachments(orderId);
    }
    return;
  }

  const input = ev.target.closest && ev.target.closest('[data-photo-input]');
  if (!input) return;
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const url = await shrinkPhoto(file);
    S.photoDraft = url;
    const prev = document.getElementById('photoPreview');
    if (prev) prev.innerHTML = `<img class="avatar lg ava-img" src="${esc(url)}" alt="" />`;
    const rm = document.querySelector('[data-act="clear-photo"]');
    if (rm) rm.hidden = false;
    const pick = document.querySelector('[data-act="pick-photo"]');
    if (pick) pick.textContent = 'Change photo';
  } catch (e) {
    toast(e.message || 'That picture could not be read', 'err');
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closePicks();
});

document.addEventListener('change', async (ev) => {
  // Access control: the two dropdowns decide whose ticks are on screen, and a
  // tick is remembered as a draft so the next repaint cannot lose it.
  // The access pickers are buttons we draw ourselves, so they act on click
  // (access-dept-set / access-person-set) rather than on a change event.
  const accessTick = ev.target.closest('[data-access-tick]');
  if (accessTick) {
    rememberAccessTicks();
    const chip = accessTick.closest('.access-tick');
    if (chip) chip.classList.toggle('on', accessTick.checked);
    return;
  }
  // Your own mail switch. Off is the direction with consequences, so it asks
  // first and the box snaps back until the dialog agrees.
  const mailSelf = ev.target.closest('[data-mail-self]');
  if (mailSelf) {
    if (!mailSelf.checked) {
      mailSelf.checked = true;
      mailOffModal();
      return;
    }
    mailSelf.checked = false;
    try { await saveMyMail(true); } catch (e) { toast(e.message, 'err'); }
    return;
  }
  // How often mail arrives. Two real answers, saved on the person's own row:
  // 'All mails' is everything as it happens plus the briefing, 'Daily morning
  // mail' is the briefing and the slip alerts only.
  const modeSel = ev.target.closest('[data-mail-mode]');
  if (modeSel) {
    const want = String(modeSel.value) === 'digest' ? 'digest' : 'all';
    try {
      await apiWithDelta('/api/me', 'PATCH', { mailMode: want });
      if (S.d.me) S.d.me.mail_mode = want;
      toast(want === 'digest' ? 'One mail each morning.' : 'Every mail as it happens.', 'ok', 'Mail');
      render();
    } catch (e) {
      toast(e.message || 'Could not save that', 'err');
    }
    return;
  }

  const asgSel = ev.target.closest('[data-assign-stage]');
  if (asgSel) {
    try {
      const res = await api(
        `/api/orders/${encodeURIComponent(asgSel.dataset.order)}/stages/${encodeURIComponent(asgSel.dataset.assignStage)}/assign`,
        'POST',
        { sub: asgSel.value || null },
      );
      apply(res); render(); if (S.open === asgSel.dataset.order) openDrawer(asgSel.dataset.order, true);
      toast(asgSel.value ? 'Stage assigned' : 'Assignment cleared', 'ok');
    } catch (e) {
      toast(e.message, 'err');
      if (S.open) openDrawer(S.open, true);
    }
    return;
  }
  // The assignment rule on Settings -> Planning. Changing it only shows or hides
  // the person picker; the rule is saved with the rest of the card.
  const asgRule = ev.target.closest('[data-assign]');
  if (asgRule) {
    const row = asgRule.closest('.asg-row');
    const who = row && row.querySelector('.asg-who');
    if (who) who.hidden = asgRule.value !== 'named';
    return;
  }
  const pick = ev.target.closest('[data-pick]');
  if (!pick) return;
  const form = pick.closest('form');
  const box = form && form.querySelector(`[data-custom-for="${pick.dataset.pick}"]`);
  if (box) box.hidden = pick.value !== '__custom__';
  // "Already done?" decides whether the designer names are asked for at all.
  if (pick.dataset.pick === 'design_ready') syncDesignersField(form);
});

document.addEventListener('change', async (ev) => {
  const roleSel = ev.target.closest('[data-user-role]');
  if (roleSel) {
    if (roleSel.value === '__custom__') {
      const current = roleSel.dataset.current || 'viewer';
      roleSel.value = current;
      const u = (S.d.users || []).find((x) => x.sub === roleSel.dataset.userRole) || {};
      customRoleModal(roleSel.dataset.userRole, u.name || u.email || '', current);
      return;
    }
    const newRole = roleSel.value;
    const current = roleSel.dataset.current || 'viewer';
    // Only a grant asks. A demotion lowers what somebody can do, and asking a
    // password for it would teach people to type one without reading.
    let confirmPw = null;
    if ((newRole === 'owner' || newRole === 'admin') && newRole !== current) {
      const asked = await askPromotionPassword(newRole === 'owner' ? 'the Owner' : 'an Admin');
      if (asked.cancelled) { roleSel.value = current; return; }
      confirmPw = asked.confirm;
    }
    try {
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(roleSel.dataset.userRole), 'PATCH',
        { role: newRole, ...(confirmPw ? { confirm: confirmPw } : {}) });
      patchUserLocal(res.user); apply(res); render(); toast('Role updated', 'ok');
    } catch (e) {
      toast(e.message, 'err'); apply(await api('/api/bootstrap')); render(); roleSel.value = current;
    }
    return;
  }
  const deptSel = ev.target.closest('[data-user-dept]');
  if (deptSel) {
    const u = (S.d.users || []).find((x) => x.sub === deptSel.dataset.userDept) || {};
    if (deptSel.value === '__custom__') {
      deptSel.value = deptSel.dataset.current || '';
      // "+ Custom department..." opens the department dialog, so a department
      // typed by hand and one picked from the list are one path, not two.
      userDeptsModal(deptSel.dataset.userDept, u.name || u.email || '');
      return;
    }
    // A department is a place in the plant, not a set of keys: moving somebody
    // between departments is an ordinary edit now.
    const chosen = deptSel.value || '';
    // Picking a new primary re-orders the list; it must not delete the other
    // floors the person works, which is what sending `dept` alone would do.
    const primary = chosen ? foldDeptUi(chosen) : '';
    const rest = deptListOf(u).filter((d) => d.toLowerCase() !== String(primary).toLowerCase());
    const list = primary ? [primary, ...rest] : [];
    const deptPw = null;
    try {
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(deptSel.dataset.userDept), 'PATCH',
        { dept: chosen || null, depts: list, ...(deptPw ? { confirm: deptPw } : {}) });
      patchUserLocal(res.user); apply(res); render(); toast('Department updated', 'ok');
    } catch (e) { toast(e.message, 'err'); apply(await api('/api/bootstrap')); render(); }
  }
});

/** A manifest picked from a backup zip, checked against this workspace. */
async function checkBackupFile(file) {
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) { toast('That file is too big to be a manifest - pick manifest.json', 'warn'); return; }
  let manifest;
  try { manifest = JSON.parse(await file.text()); } catch { toast('That file is not the manifest - open the zip and pick manifest.json', 'err'); return; }
  toast('Checking the backup…', 'ok');
  try {
    const res = await api('/api/backup/verify', 'POST', { manifest });
    if (res.ok) {
      toast(`Backup matches - every table has the same number of rows (${res.tables.length} tables)`, 'ok');
    } else {
      const first = (res.differ || []).slice(0, 3).map((t) => {
        const row = (res.tables || []).find((r) => r.table === t) || {};
        return `${t} ${row.backup} → ${row.live}`;
      }).join(', ');
      toast(`Backup differs in ${res.differ.length} table(s): ${first}`, 'warn');
    }
  } catch (e) {
    toast(e.message, 'err');
  }
}

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t && t.getAttribute && t.getAttribute('data-backup-manifest') !== null) {
    const file = t.files && t.files[0];
    t.value = '';
    await checkBackupFile(file);
  }
});

/* The dispatch card keeps its own preview in step with its own controls. None
 * of this saves anything; it exists so the operator sees what they are about to
 * save instead of a stale label that only catches up after a reload. */
document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.getAttribute && t.getAttribute('data-mail-person')) {
    refreshMailPeopleCount();
  }
  if (t.getAttribute && t.getAttribute('data-notify') === 'digestAt') {
    const pill = document.querySelector('[data-digest-time]');
    if (pill) pill.textContent = t.value || '09:00';
  }
  if (t.getAttribute && t.getAttribute('data-notify') === 'mailLimit') {
    const custom = document.querySelector('[data-notify="mailLimitCustom"]');
    if (custom) custom.style.display = t.value === 'custom' ? '' : 'none';
  }
  if (t.getAttribute && t.getAttribute('data-mail-person') && !t.disabled) {
    saveMailPerson(t.getAttribute('data-mail-person'), !!t.checked);
    return;
  }
  const notifyKey = t.getAttribute && t.getAttribute('data-notify');
  if (notifyKey && MAIL_TOGGLES.includes(notifyKey) && t.type === 'checkbox' && !t.disabled) {
    saveMailToggle(notifyKey, !!t.checked);
  }
  if (t.getAttribute && t.getAttribute('data-notice-on')) {
    const id = t.getAttribute('data-notice-on');
    const list = ((S.d.settings.notify.notices) || []).map((n) => (n.id === id ? { ...n, on: !!t.checked } : n));
    saveNotifyExtra({ notices: list }, t.checked ? 'Line is back in the briefing' : 'Line saved but not sent');
    return;
  }
  if (t.getAttribute && t.getAttribute('data-notify') === 'email') {
    paintMailStatus(t.checked);
  }
  if (t.getAttribute && t.getAttribute('data-notify') === 'urgent') {
    const pill = document.querySelector('.pill-ai');
    if (pill) pill.textContent = t.checked ? 'AI Enabled' : 'Off';
  }
});

/* The week pill counts the boxes that are ticked as working days. Ticked means
 * "weekly off" in the saved settings, so the count is the boxes left unticked -
 * the same reading the server uses when it plans a date. */
function paintWorkweek() {
  const pill = document.querySelector('[data-workweek]');
  if (!pill) return;
  const boxes = [...document.querySelectorAll('[data-off]')];
  if (!boxes.length) return;
  const working = boxes.filter((b) => !b.checked).length;
  pill.textContent = `${working} working day${working === 1 ? '' : 's'} / week`;
}

document.addEventListener('change', (ev) => {
  const box = ev.target;
  if (!box || !box.getAttribute || box.getAttribute('data-off') === null) return;
  const chip = box.closest('.set-day');
  if (chip) chip.classList.toggle('on', !box.checked);
  paintWorkweek();
});

/**
 * Settings → the SOP column reads the numbers as they are typed.
 *
 * It used to read the saved settings, so the reference sat one Save behind the
 * form: type 4 into Material procurement and the column beside it still said 7.
 * A reference that lags the input is worse than no reference - people stop
 * trusting it and go back to the spreadsheet.
 */
document.addEventListener('input', (ev) => {
  const field = ev.target.closest('[data-set]');
  const host = document.querySelector('[data-sop-ref]');
  if (field && host) {
    const dur = {};
    for (const i of document.querySelectorAll('[data-set^="dur_"]')) {
      const n = Number(i.value);
      if (Number.isFinite(n)) dur[i.dataset.set.slice(4)] = n;
    }
    const capEl = document.querySelector('[data-set="cap"]');
    const cap = capEl && Number.isFinite(Number(capEl.value)) ? Number(capEl.value) : undefined;
    host.innerHTML = sopCard({ dur, cap });
  }
});

document.addEventListener('input', (ev) => {
  if (ev.target.id === 'q') {
    // The box itself survives render() now, so the caret, the selection and the
    // scroll position are never touched - this used to rebuild the input and put
    // focus back, which scrolled the page under the person as they typed.
    S.q = ev.target.value;
    render();
    return;
  }
  if (ev.target.id === 'fStatus') { S.status = ev.target.value; render(); }
  if (ev.target.id === 'fRag') { S.rag = ev.target.value; render(); }
  if (ev.target.id === 'fStage') { S.stage = ev.target.value; render(); }
});

// Audit search is debounced: it hits the server, so typing must not fire a
// request per keystroke.
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'custQ') {
    // Same as the order search: the box survives render(), so nothing has to be
    // refocused and the caret is never moved.
    S.customers.q = ev.target.value;
    render();
  }
});

// Arrow keys and Enter work inside a picker's own search: the first name that
// survives the filter is one key away, not a mouse trip.
document.addEventListener('keydown', (ev) => {
  const box = ev.target && ev.target.closest ? ev.target.closest('[data-pick-find]') : null;
  if (!box) return;
  const menu = box.closest('.pick-menu');
  if (!menu) return;
  const options = [...menu.querySelectorAll('.pick-opt')].filter((o) => !o.hidden);
  if (ev.key === 'Enter' && options[0]) { ev.preventDefault(); options[0].click(); return; }
  if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && options[0]) { ev.preventDefault(); options[0].focus(); return; }
  if (ev.key === 'Escape') {
    ev.preventDefault();
    box.value = '';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    menu.hidden = true;
  }
});

// A picker's own search: only the options are hidden, so the menu stays open and
// the caret stays in the box while the names narrow.
document.addEventListener('input', (ev) => {
  const box = ev.target && ev.target.closest ? ev.target.closest('[data-pick-find]') : null;
  if (!box) return;
  const menu = box.closest('.pick-menu');
  if (!menu) return;
  const q = box.value.trim();
  let any = false;
  for (const opt of menu.querySelectorAll('.pick-opt')) {
    const hit = !q || matchScore(opt.textContent, q) > 0;
    opt.hidden = !hit;
    if (hit) any = true;
  }
  const none = menu.querySelector('.pick-none');
  if (!any && !none) {
    const empty = document.createElement('span');
    empty.className = 'pick-empty pick-none';
    empty.textContent = 'Nothing matches.';
    menu.appendChild(empty);
  } else if (any && none) none.remove();
});

// A search box above a list of people filters on the keystroke. No re-render:
// the box keeps focus and the caret stays where it was typed.
document.addEventListener('input', (ev) => {
  const box = ev.target.closest && ev.target.closest('[data-search-input]');
  if (box) applySearch(box);
});

let auditTimer = 0;
document.addEventListener('input', (ev) => {
  if (ev.target.id !== 'auditQ') return;
  S.activity.q = ev.target.value;
  clearTimeout(auditTimer);
  auditTimer = setTimeout(() => { loadActivity(); }, 280);
});

// "@" in a note opens the team list. It follows the caret, so deleting the
// name closes it and a new @ elsewhere opens it again.
document.addEventListener('input', (ev) => {
  const box = ev.target.closest && ev.target.closest('[data-note-input]');
  if (box) paintNoteMentions(box);
});
document.addEventListener('keydown', (ev) => {
  const box = ev.target.closest && ev.target.closest('[data-note-input]');
  if (!box) return;
  const menu = box.closest('.note-compose')?.querySelector('.note-mentions');
  if (!menu) return;
  const items = [...menu.querySelectorAll('[data-act="note-mention"]')];
  if (!items.length) return;
  let i = items.findIndex((b) => b.classList.contains('is-on'));
  if (i < 0) i = 0;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    i = (i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((b, j) => b.classList.toggle('is-on', j === i));
  } else if (ev.key === 'Enter' || ev.key === 'Tab') {
    ev.preventDefault();
    insertNoteMention(items[i]);
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    ev.stopPropagation();
    menu.remove();
  }
}, true);
document.addEventListener('change', async (ev) => {
  if (ev.target.dataset && ev.target.dataset.fileInput) {
    const input = ev.target;
    const orderId = input.dataset.fileInput;
    const file = input.files && input.files[0];
    if (!file) return;
    input.value = '';
    const limit = S.files.maxBytes || 1048576;
    if (file.size > limit) {
      toast(`That file is ${fmtBytes(file.size)} - the limit is ${fmtBytes(limit)}`, 'err');
      return;
    }
    // One pass over the file, in a panel the person can watch, and then it is
    // on the order - nothing to fill in afterwards.
    await attachFile(orderId, file);
    return;
  }
  if (ev.target.id === 'auditEntity') {
    S.activity.entity = ev.target.value;
    loadActivity();
    return;
  }
  if (ev.target.id === 'auditActor') {
    S.activity.actor = ev.target.value;
    loadActivity();
    return;
  }
  if (ev.target.id === 'auditFrom' || ev.target.id === 'auditTo') {
    // Two boxes, one range: picking only "to" would otherwise mean "before that
    // day", which is not what a person means when they fill one of them.
    S.activity.from = document.getElementById('auditFrom')?.value || '';
    S.activity.to = document.getElementById('auditTo')?.value || '';
    loadActivity();
    return;
  }
  if (ev.target.id === 'pickAll') {
    const rows = filteredOrders();
    if (ev.target.checked) rows.forEach((o) => S.picked.add(o.id));
    else S.picked.clear();
    render();
    return;
  }
  if (ev.target.dataset && ev.target.dataset.pick) {
    const id = ev.target.dataset.pick;
    if (ev.target.checked) S.picked.add(id);
    else S.picked.delete(id);
    render();
    return;
  }
  // A box on the Design desk. The set is replaced rather than mutated so the
  // session copy never shares an object with a repaint that is halfway done.
  if (ev.target.dataset && ev.target.dataset.dsgPick) {
    const id = ev.target.dataset.dsgPick;
    const set = new Set(S.dsgPicked || []);
    if (ev.target.checked) set.add(id);
    else set.delete(id);
    S.dsgPicked = set;
    render();
    return;
  }
  if (ev.target.id === 'bulkAction' && ev.target.value) {
    const [action, ...rest] = ev.target.value.split(':');
    const value = rest.join(':');
    const ids = [...S.picked];
    if (!ids.length) return;
    const label = action === 'delete'
      ? `Delete ${ids.length} order(s) and everything on them?`
      : `Apply "${action}${value ? ' → ' + value : ''}" to ${ids.length} order(s)?`;
    if (!confirm(label)) { ev.target.value = ''; return; }
    ev.target.disabled = true;
    try {
      const res = await apiWithDelta('/api/orders/bulk', 'POST', { ids, action, value });
      S.picked.clear();
      apply(res);
      render();
      toast(`${res.changed} order(s) updated`, 'ok');
    } catch (e) {
      toast(e.message, 'err');
      ev.target.disabled = false;
    }
  }
});

// The status chip is not a reload button - but tapping it forces a sync, which
// is what anyone instinctively tries. The chip is a readout and has no click of
// its own; these two events are the real cure for every case a person used to
// press it for.
/**
 * The screen may have missed frames while the tab was asleep or the network was
 * gone. Reconnect the socket, drop any request that was left hanging by the
 * outage, and pull a fresh delta - in that order, so the pull is not answered
 * over a connection that no longer exists.
 */
function syncRecover(why) {
  if (!S.d) return;                       // signed out, or never loaded
  // A delta that arrived while the tab was hidden/busy is already fetched and
  // already paid for: apply it before asking the server for another one.
  if (S.d.__pending) {
    const held = S.d.__pending;
    delete S.d.__pending;
    try {
      applyDelta(held);
      SYNC.applySeq = (SYNC.applySeq || 0) + 1;
      saveCache();
    } catch { /* a bad held payload must not stop the recovery */ }
  }
  syncAbandon();                          // a pre-outage request is not evidence
  SYNC.failures = 0;                      // backoff resets: the outage is over
  SYNC.lastError = null;
  stopSync();                             // clears the timer and the socket
  startSync();                            // fresh socket, fresh tick
  syncPull();
  syncPaint();
}

// Back online: everything in flight died with the connection, so start over.
window.addEventListener('online', () => { syncRecover('online'); });

// Back offline: say so at once instead of showing a timestamp that can no
// longer advance. Nothing is lost - the next online event repaints from truth.
window.addEventListener('offline', () => { syncPaint(); });

// Tab woken up. A browser freezes timers in a hidden tab, so the socket is
// often dead on return even though the page looks alive.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.d) syncRecover('visible');
});

function routeFromHash() {
  const segs = (location.hash || '').replace(/^#\/?/, '').split('/');
  const h = segs[0];
  // A bookmark with a stray % in it made decodeURIComponent throw, and because
  // this runs before the gate or the shell is revealed, every reload of that
  // address was a white page. A malformed segment reads as empty instead.
  const dec = (v) => {
    try { return decodeURIComponent(v || ''); } catch { return String(v || ''); }
  };
  // The kit is a document, not a page: it carries which order and which lorry
  // load it is for, and it is reachable only by opening it from a dispatch.
  S.kit = h === 'kit'
    ? { orderId: dec(segs[1] || ''), dispatchId: dec(segs[2] || '') }
    : null;
  // #/report/<kind>, and #/report/order/<id> for one order's own file.
  // #/report/order/<id> is the list of documents for one order, and
  // #/report/order/<id>/sheet is the A4 sheet itself. The page and the paper are
  // two addresses because they answer two questions.
  S.report = h === 'report'
    ? {
      kind: decodeURIComponent(segs[1] || 'full'),
      id: dec(segs[2] || ''),
      part: dec(segs[3] || ''),
    }
    : null;
  // #/statement/<customerId> - one customer's statement of account.
  S.statement = h === 'statement' ? { id: dec(segs[1] || '') } : null;
  // #/orders/<id> - the orders screen with one order open. This is what every
  // link in a mail points at, so it has to work from a cold page: the hash is
  // read before the snapshot arrives, and the drawer opens when it does.
  if (h === 'orders' && segs[1]) S.openIntent = decodeURIComponent(segs[1]);
  const want = VIEWS[h] ? h : 'dashboard';
  // Any screen this account was not given is turned away here, before its view
  // is even asked for. `render` checks again, because a tick can be taken away
  // while a tab is open.
  if (S.d && !canPage(want)) {
    const fallback = ['dashboard', 'orders', 'design', 'purchase', 'production', 'qc', 'dispatchdesk', 'dispatch', 'reports', 'customers',
      'capacity', 'analytics', 'users', 'settings', 'activity', 'sessions']
      .find((v) => canPage(v)) || 'dashboard';
    S.view = fallback;
    if (location.hash && location.hash !== `#/${fallback}`) {
      history.replaceState(null, '', `#/${fallback}`);
      toast(`${VIEWS[want] ? VIEWS[want].title : 'That screen'} is not one of your pages`, 'warn', 'Not for you');
    }
    return;
  }
  S.view = want;
  // Every visit to the log is a fresh question. Cached for a whole session, the
  // page answered last week's.
  if (S.view === 'activity') S.activity.dirty = true;
}

window.addEventListener('hashchange', () => {
  closePanels();
  routeFromHash();
  if (S.view !== 'orders') { S.open = null; closeDrawer(); }
  render();
});

document.addEventListener('keydown', (ev) => {
  // ⌘K / Ctrl+K - the shortcut people already have in their fingers.
  if ((ev.metaKey || ev.ctrlKey) && String(ev.key).toLowerCase() === 'k') {
    ev.preventDefault();
    if (PALETTE.open) paletteClose(); else paletteOpen();
    return;
  }
  if (PALETTE.open) {
    if (ev.key === 'Escape') { ev.preventDefault(); paletteClose(); return; }
    if (ev.key === 'ArrowDown') { ev.preventDefault(); paletteMove(1); return; }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); paletteMove(-1); return; }
    if (ev.key === 'Enter') {
      // if focus is in the search box, Enter runs the highlighted row
      ev.preventDefault();
      paletteRun(PALETTE.index);
      return;
    }
  }
  // Left and right step through the files of the drawing on screen. Only while
  // the viewer is the panel that is open, and never inside a field.
  if (document.querySelector('.modal.look') && !PLAINTEXT.includes(document.activeElement && document.activeElement.tagName)) {
    if (ev.key === 'ArrowRight') { ev.preventDefault(); lookStep(1); return; }
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); lookStep(-1); return; }
  }
  if (ev.key === 'Escape') { closeModal(); closeDrawer(); }
  // A single "/" focuses the search box on the screen you are on.
  if (ev.key === '/' && !PLAINTEXT.includes(document.activeElement && document.activeElement.tagName)) {
    const box = $('#q') || $('#custQ');
    if (box) { ev.preventDefault(); box.focus(); }
  }
});

const PLAINTEXT = ['INPUT', 'TEXTAREA', 'SELECT'];

document.addEventListener('input', (ev) => {
  if (ev.target.id !== 'paletteQ') return;
  PALETTE.q = ev.target.value;
  PALETTE.index = 0;
  PALETTE.items = paletteItems(PALETTE.q);
  paletteRender();
});

document.addEventListener('click', (ev) => {
  const item = ev.target.closest && ev.target.closest('[data-palette-i]');
  if (item) { paletteRun(Number(item.dataset.paletteI)); }
});

/* ── boot ──────────────────────────────────────────────────── */
/**
 * The app boots itself in a browser. In a headless test there is no window to
 * show it in, so it can be mounted by hand: pass a snapshot to renderBoot().
 */
window.renderBoot = function renderBoot(dom, snapshot) {
  if (dom) {
    S.d = snapshot;
    SYNC.token = snapshot.revision ? String(snapshot.revision) : null;
    render();
  }
  return {
    notifs: renderNotifs,
    // opens the real drawer and hands back its rendered markup
    drawer(id) { openDrawer(id); return document.getElementById('drawer').innerHTML; },
    orderRow,
    stageRowHtml,
  };
};

async function boot() {
  paintTheme();
  paintBuild();
  routeFromHash();
  wireAuthForms();
  wireAi();
  const cached = readCache();
  if (cached && Date.now() - cached.at < CACHE_MAX_AGE) {
    // Paint the last snapshot instantly - that is what keeps a reload looking
    // immediate - and then ask the server anyway.
    //
    // It used to stop here while the snapshot was under five minutes old, so a
    // reload showed what the screen already knew and nothing else: an access
    // change made a minute ago was still unticked, a permission that had been
    // taken away still worked. Pressing reload is a request for the truth, and a
    // delta is the cheap way to answer it.
    S.d = cached.snap;
    // Painted from cache, so nothing here may be trusted about permissions or
    // enrollment: `S.fresh` stays false until a server answer replaces it.
    S.fresh = false;
    SYNC.token = cached.rev ? String(cached.rev) : null;
    SYNC.seq = cached.seq;
    render();
    startSync();
    // An admin account that the cached snapshot says still owes a second step is
    // the one case where the cache is not allowed to be the answer: 2FA might
    // have been switched on a minute ago in another tab, and a delta cannot tell
    // us. One full snapshot settles it, and then the gate either shows or does
    // not.
    if (S.d && S.d.security && S.d.security.needs_two_step) {
      await loadApp();
      if (!syncBusy()) syncPull();
      return;
    }
    // Catch up in the background, whatever the age of the cache: the delta is
    // the cheap way to answer "is this still true?", and when it cannot be
    // answered that way the server sends the whole snapshot and this tab paints
    // it. The old five-minute rule meant a reload an hour later paid for ~380 KB
    // of JSON to learn that two rows had moved.
    if (!syncBusy()) syncPull();
    return;
  }
  await loadApp();
  startSync();
}

if (typeof window !== 'undefined' && document.getElementById('shell')) {
  try {
    boot().catch((e) => {
      if (typeof window.__arsBootFail === 'function') window.__arsBootFail((e && e.message) || 'The app stopped while starting.');
    });
  } catch (e) {
    if (typeof window.__arsBootFail === 'function') window.__arsBootFail((e && e.message) || 'The app stopped while starting.');
  }
}
