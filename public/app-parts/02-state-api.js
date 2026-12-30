/* ── state ─────────────────────────────────────────────────── */
// One in-flight like per profile, in the order they were clicked.
const LIKE_QUEUE = new Map();

const S = {
  d: null, view: 'dashboard', q: '', status: 'all', rag: 'all', stage: 'all', lateStep: false, orderListSort: 'newest', orderDept: '', open: null,
  // Short-lived visual confirmation for action chooser decisions, keyed to the
  // order and workflow stage so one row cannot color another row's control.
  actionFeedback: {},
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
  // The second level inside All is independent of the main desk tab, so a poll
  // or a trip to My work does not reset the Open / Completed choice.
  designAllTab: 'open',
  deskAllTab: {},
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
  qcDeskOrderId: null,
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
  /**
   * Quotations.
   *
   * Deliberately not in the snapshot: quoting history grows without bound where
   * the order book does not, and a quote is one sheet a person opens. Fetched on
   * open, like Activity, and cached in `fresh` so a repaint does not re-ask.
   */
  quotes: { rows: [], fresh: false, loading: false, failed: false, error: '' },
  /**
   * The sales desk.
   *
   * Same shape as quotes and for the same reason: a lead board is a list a
   * person opens, not data every screen draws from, and the history behind one
   * lead grows without bound. `filter` is the only thing kept locally - which
   * tab of the board is showing - so a repaint does not throw somebody back to
   * the first tab while they are reading.
   */
  sales: {
    rows: [], fresh: false, loading: false, failed: false, error: '',
    stages: [], sources: [], lostReasons: [], funnel: null, lost: null,
    reps: [], targets: null, rate: 0, today: '',
    // Empty means "nobody has chosen yet": the desk opens on the first tab that
    // has something in it. A brand-new enquiry has no follow-up date, so it lands
    // under No date - opening on Today showed an empty table to somebody whose
    // enquiries were all there, which reads as a CRM with nothing in it.
    filter: '', owner: '', q: '', stage: '',
  },
  /**
   * The dashboard above the desk, and the team beside it.
   *
   * One page with three tabs rather than three pages, because the three
   * questions are the same question asked at different distances - what did we
   * sell, who sold it, and what is still a promise. `tab` is where the person is;
   * `period` and `measure` are what the charts are showing. All three survive a
   * repaint, so a live update never throws somebody out of the view they chose.
   */
  dash: {
    tab: 'board', period: 'all', measure: 'value', from: '', to: '', customPending: false,
    data: null, loading: false, error: '', day: '', month: '', member: '', chartBar: '', calMonth: '',
  },
  /** One lead open, with its history and whatever is half-typed into it. */
  lead: { id: null, row: null, touches: [], loading: false, error: '', form: null },
  /** One quote open in the editor, and its unsaved rows. */
  qedit: { id: null, quote: null, lines: [], totals: null, today: '', po: null, state: 'draft', next: null },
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
  // One desk per department, drawn by one function: the same three questions a
  // department asks every morning, answered where that department works.
  purchase: { title: 'Purchase desk', sub: 'Material to raise, material on its way, and material that is overdue', icon: 'box' },
  production: { title: 'Production desk', sub: 'Batches to start, batches running, and what is overdue', icon: 'gear' },
  qc: { title: 'QC desk', sub: 'Inspection coming in, inspection on the sheet, and what failed', icon: 'shield' },
  dispatchdesk: { title: 'Dispatch desk', sub: 'Ready to load, partly gone, and what is still standing in the yard', icon: 'truck' },
  reports: { title: 'Reports', sub: 'The documents that leave the building - print, or save as PDF', icon: 'file' },
  // The report itself is a document rather than a page: it carries which one,
  // and for an order file which order. Like the kit it is not in the nav.
  report: { title: 'Report', sub: 'An A4 document', icon: 'file' },
  // The paper before the order. Quoting history grows without bound, which is
  // why this screen fetches its own list instead of riding in the snapshot.
  quotes: { title: 'Quotations', sub: 'What was offered, at what rate, and until when', icon: 'rupee' },
  // The enquiry, before there is a customer - and the only screen in the app
  // whose whole subject is a conversation that may never become work.
  sales: { title: 'Sales & CRM', sub: 'Every enquiry, what it is worth, and who to ring today', icon: 'rupee' },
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
      keepalive: !!opts.keepalive,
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
    // An expired or revoked session must not leave an old workspace on screen,
    // even if this request was a button press rather than a background poll.
    if (res.status === 401 && S.d && !String(path).startsWith('/api/auth/')) endSession(false);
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
  const hosts = document.querySelectorAll('[data-build-stamp]');
  if (!hosts.length) return;
  const b = buildInfo();
  const v = b.sha || b.app;
  for (const host of hosts) host.textContent = v ? `build ${v}` : '';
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
  if (S.accessRevoked) return;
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
 * Move the sync cursor to the server position carried by a payload.
 *
 * Every applied answer - a delta, a full snapshot, or the empty poll - has to
 * advance the cursor. Without this the next poll asked for the same change
 * again, applied it again, and (for an order change) pulled a full bootstrap
 * each time: a refresh loop that read the whole workspace and the audit log
 * every few seconds from one open tab.
 */
function markDeltaSynced(payload) {
  if (!payload) return;
  if (payload.revision !== undefined && payload.revision !== null && payload.revision !== '') {
    SYNC.token = String(payload.revision);
  }
  if (payload.seq !== undefined && payload.seq !== null && Number.isFinite(Number(payload.seq))) {
    SYNC.seq = Number(payload.seq);
  }
  SYNC.lastSync = Date.now();
  SYNC.lastError = null;
  SYNC.failures = 0;
}

/**
 * Applies a delta payload to the workspace in place.
 *
 * Every key is optional: a missing key means "unchanged", which is what keeps
 * the payload small. Deletions are applied first and on their own, because a
 * pure delete arrives with no `orders` key at all.
 */
function applyDelta(payload) {
  markDeltaSynced(payload);
  if (S.accessRevoked) return false;
  if (payload.note === 'full' && payload.snapshot && payload.snapshot.me) {
    const dayChanged = S.d && S.d.today !== payload.snapshot.today;
    S.d = payload.snapshot;
    S.fresh = true;
    if (dayChanged && S.sales) {
      S.sales.today = S.d.today;
      S.sales.fresh = false;
      S.sales.failed = false;
    }
    return true;
  }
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
  if (ex.accessPersonCaps) snap.accessPersonCaps = ex.accessPersonCaps;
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
 * Refresh the few server-derived panels after the order book moved.
 *
 * The delta already patched the order row. Re-reading `/api/bootstrap` here used
 * to reload every ancillary table merely to recalculate dashboard, workload and
 * escalations; the derived endpoint reads only their source rows and returns no
 * duplicate order book. Debounced and one at a time: a burst is one refresh.
 */
function refreshDerived() {
  if (S.derivedBusy) return;
  clearTimeout(S.derivedTimer);
  S.derivedTimer = setTimeout(async () => {
    if (S.derivedBusy) return;
    S.derivedBusy = true;
    try {
      const fresh = await api('/api/derived');
      if (fresh && S.d) {
        const dayChanged = !!fresh.today && S.d.today !== fresh.today;
        if (fresh.dashboard) S.d.dashboard = fresh.dashboard;
        if (fresh.workload) S.d.workload = fresh.workload;
        if (Array.isArray(fresh.escalations)) S.d.escalations = fresh.escalations;
        if (fresh.today) S.d.today = fresh.today;
        if (dayChanged && S.sales) {
          S.sales.today = fresh.today;
          S.sales.fresh = false;
          S.sales.failed = false;
        }
        saveCache();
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
 * The whole-order Hold control lives with the Design approval decision, never
 * in read-only Project Progress. Accounts without the Access tick see no control.
 */
function orderHoldBar(o, options = {}) {
  const held = !!(o && (o.hold_at || (o.live && o.live.held)));
  const may = !!o && !orderIsClosedOrComplete(o) && cap('hold');
  const actionInMenu = !!options.actionInMenu;
  if (!held && !may) return '';
  if (held) {
    const by = (o.live && o.live.heldBy) ? nameOfSub(o.live.heldBy) : '';
    const days = Number((o.live && o.live.holdDays) || 0);
    const why = (o.live && o.live.holdNote) || o.hold_note || '';
    return `<div class="order-hold" data-hold-on="${esc(o.id)}">
      <span class="order-hold-chip">${icon('pause')}Order on hold</span>
      <span class="order-hold-why">${esc(why)}</span>
      <span class="order-hold-meta">${esc(fmt(o.hold_at || (o.live && o.live.heldAt)))}${by ? ' - ' + esc(by) : ''}${days ? ' - ' + days + ' working day(s) stopped' : ''}</span>
      ${may && !actionInMenu ? `<button type="button" class="btn ghost small" data-act="order-hold-release" data-id="${esc(o.id)}">${icon('play')}<span>Release</span></button>` : ''}
    </div>`;
  }
  if (actionInMenu) return '';
  return `<div class="order-hold quiet" data-hold-off="${esc(o.id)}">
    <span class="order-hold-why">Holding an order stops every day count and every reminder on it.</span>
    <button type="button" class="btn ghost small" data-act="order-hold" data-id="${esc(o.id)}">${icon('pause')}<span>Hold order</span></button>
  </div>`;
}

