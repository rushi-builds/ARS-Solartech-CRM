/* ── the TDS & BOM phase: part one of Design, on the order itself ───────
 *
 * Sales opens it and names the designer, the designer makes it, Sales
 * verifies their own copy, the customer passes it - and only then does
 * MF & Design begin, with the same designer. The card sits between the
 * order's Details and its Stages because it gates the first of them.
 */

/** Sales-side power on the phase: the handover tick or the order desk. */
function tdsSalesCap() {
  const me = S.d.me || {};
  if (FULL_ROLES.includes(me.role)) return true;
  return !!(cap('sal') || cap('order'));
}

/** The phase's states in the shop's own words - the Worker says the same. */
const TDS_HUMAN_UI = {
  building: 'being made by the designer',
  sales: 'with Sales to verify',
  customer: 'with the customer',
  changes: 'being redone after changes',
  passed: 'passed',
};

/** Write the phase's fields on the in-memory order, where the card reads them. */
function previewTds(orderId, patch) {
  S.d.orders = S.d.orders.map((o) => (o.id === orderId ? { ...o, ...patch } : o));
}

/** The late-change answer, optimistically on the row the banner reads. */
function previewLateChange(orderId, decision, note) {
  const me = S.d.me || {};
  S.d.orders = S.d.orders.map((o) => {
    if (o.id !== orderId) return o;
    let lc = {};
    try {
      const raw = typeof o.late_change === 'string' ? JSON.parse(o.late_change) : o.late_change;
      if (raw && typeof raw === 'object') lc = raw;
    } catch { /* a row written by another build */ }
    return {
      ...o,
      late_change: JSON.stringify({
        ...lc, state: 'decided', decision,
        decision_note: note || null,
        decided_by: me.sub, decided_by_name: me.name || me.email || null,
        decided_at: new Date().toISOString(),
      }),
    };
  });
}

/** One timeline line: what happened, and which revision of the argument. */
function tdsEntryLine(e) {
  const words = {
    start: 'phase started', submit: 'handed to Sales', verify: 'verified by Sales',
    pass: 'customer passed', changes: 'changes asked',
  };
  const what = words[e.action] || e.action || '';
  const rev = e.revision ? ` · Revision ${e.revision}` : '';
  const days = e.days ? ` · +${e.days}d` : '';
  return `${what}${rev}${days}`;
}

/**
 * The phase's own card. It shows whenever the phase exists, and - for the
 * people who may open it - before it exists, so Sales has the button that
 * starts it. An order that never entered the phase and whose viewer cannot
 * start it draws nothing: the drawer keeps its old shape.
 */
function tdsCardHtml(o) {
  const me = S.d.me || {};
  const full = FULL_ROLES.includes(me.role);
  const state = o.tds_state || null;
  const sales = tdsSalesCap();
  const desDone = !!(o.a || {}).des;
  const canStart = sales && !state && !desDone;
  if (!state && !canStart) return '';
  const badge = state
    ? `<span class="stage-badge ${state === 'passed' ? 'ok' : state === 'changes' ? 'late' : ''}">`
      + `${icon(state === 'passed' ? 'check' : state === 'changes' ? 'warn' : 'clock')}`
      + `${esc(TDS_HUMAN_UI[state] || state)}</span>`
    : '<span class="hint">not started</span>';
  const dasg = (o.asg || {}).des || {};
  const onDes = (Array.isArray(dasg.all) ? dasg.all : dasg.sub ? [{ sub: dasg.sub }] : [])
    .some((p) => p && p.sub === me.sub);
  const isDesigner = !!(o.tds_sub && o.tds_sub === me.sub);
  const maySubmit = (state === 'building' || state === 'changes') && (full || isDesigner || onDes);
  const mayVerify = sales && state === 'sales';
  const mayPass = sales && state === 'customer';
  const mayChanges = sales && (state === 'sales' || state === 'customer');
  // The buttons live where the work lives: the Design & BOM stage's two
  // parts and the TDS Approval queue on the Sales desk. This card reads -
  // who has it, which revision, the days in the plan and the history.
  let hist = [];
  try {
    // The Worker sends the column as JSON text; a snapshot that has already
    // parsed it is accepted too, so the card never blanks on either shape.
    const raw = typeof o.tds_history === 'string' ? JSON.parse(o.tds_history || '[]') : o.tds_history;
    if (Array.isArray(raw)) hist = raw;
  } catch { /* a row written by another build */ }
  const history = hist.length
    ? `<details class="tds-history"><summary>Revision history (${hist.length})</summary>`
      + hist.slice(-8).reverse().map((e) => `
        <p><span>${esc(fmt(e.at))}${e.by_name ? ' · ' + esc(e.by_name) : ''}</span><b>${esc(tdsEntryLine(e))}</b></p>`).join('')
      + '</details>'
    : '';
  const note = o.tds_note ? `<span class="stage-note" title="${esc(o.tds_note)}">"${esc(o.tds_note)}"</span>` : '';
  const fields = state ? `<div class="kv">
      <div><div class="k">Designer</div><div class="v">${esc(o.tds_name || 'not named')}</div></div>
      <div><div class="k">Revision</div><div class="v">${esc(o.tds_revision || '1')}</div></div>
      <div><div class="k">Days in the plan</div><div class="v">${esc(o.tds_days || '0')}</div></div>
      ${o.tds_at ? `<div><div class="k">Last move</div><div class="v">${esc(fmt(o.tds_at))}</div></div>` : ''}
    </div>` : `<p class="sub-line">Sales opens it when the order is confirmed: the designer makes the TDS &amp; BOM first, Sales verifies it, the customer passes it - and then MF &amp; Design begins with the same designer.</p>`;
  const afterPass = state === 'passed'
    ? `<p class="sub-line">MF &amp; Design follows - ${esc(o.tds_name || 'the same designer')} carries the order through both parts.</p>`
    : '';
  return `<div class="card tight" style="margin-bottom:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('file')}</span>
        <div><p class="h-eyebrow">Design</p><h3>TDS &amp; BOM</h3></div></div>
      ${badge}
    </div>
    ${fields}
    ${note}
    ${afterPass}
    ${history}
  </div>`;
}

/**
 * A design change asked for after Production has started is Production's
 * decision, not Design's: the banner on the order says what was asked and
 * who answers it, and the answer lands on the same record.
 */
function lateChangeBar(o) {
  let lc = null;
  try {
    const raw = typeof o.late_change === 'string' ? JSON.parse(o.late_change) : o.late_change;
    if (raw && typeof raw === 'object' && raw.state) lc = raw;
  } catch { /* a row written by another build */ }
  if (!lc) return '';
  const me = S.d.me || {};
  const closed = orderIsClosedOrComplete(o);
  const mayDecide = !closed && (FULL_ROLES.includes(me.role) || cap('ps'));
  const head = `<div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('warn')}</span>
        <div><p class="h-eyebrow">Design</p><h3>Late change</h3></div></div>
      ${lc.state === 'pending'
        ? `<span class="stage-badge late">${icon('warn')}waiting on Production</span>`
        : `<span class="stage-badge ok">${icon('check')}decided</span>`}
    </div>`;
  if (lc.state === 'pending') {
    return `<div class="card tight" style="margin-bottom:14px">
      ${head}
      <p>The drawing was sent back after Production started: ${esc(lc.note || '')}</p>
      <p class="sub-line">Raised by ${esc(lc.by_name || 'Design')} ${esc(fmt(lc.at))}.</p>
      ${mayDecide
        ? `<div class="tds-actions">
            <button type="button" class="btn primary small" data-act="late-change-decision" data-id="${esc(o.id)}" data-decision="accept">${icon('pause')}<span>Pause for the change</span></button>
            <button type="button" class="btn ghost small" data-act="late-change-decision" data-id="${esc(o.id)}" data-decision="reject">${icon('play')}<span>Continue as is</span></button>
          </div>`
        : closed
          ? '<p class="sub-line">The order is closed, cancelled or complete; the late change is kept here for reference.</p>'
          : '<p class="sub-line">Production answers whether the build pauses for it.</p>'}
    </div>`;
  }
  const accepted = lc.decision === 'accept';
  return `<div class="card tight" style="margin-bottom:14px">
    ${head}
    <p>Production ${accepted ? 'pauses for the change' : 'continues - the change applies ahead'}: ${esc(lc.decision_note || lc.note || '')}</p>
    <p class="sub-line">Decided by ${esc(lc.decided_by_name || 'Production')} ${esc(fmt(lc.decided_at))}.</p>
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
        ...(patch.to ? { to: patch.to } : {}),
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
// v4 adds the server-verified Management access baseline.
const CACHE_KEY = 'ars-snapshot-v4';
// How old a cached snapshot may be and still be painted first. The delta repairs
// it, so the age only matters as a sanity bound: a week-old cache in a tab left
// open over a holiday is better replaced than reconciled.
const CACHE_MAX_AGE = 24 * 60 * 60_000;

function saveCache() {
  try {
    if (!S.d || S.accessRevoked) return;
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
  document.getElementById('enquiry-portal')?.remove();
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
const TWO_STEP = { ticket: null, name: '', byEmail: false };

/**
 * An admin account that has not switched two-step on, held at the setup card.
 *
 * Not a 403 on the API - a workspace whose only admin changed phone must still
 * be able to get in and fix it - but the whole screen: no nav, no order book,
 * one card that says what to do. There is no way past it today: the first
 * enrollment is finished here, QR and all, before the workspace opens. After
 * that, the settings switch governs - off in settings stays off.
 */
function needsTwoStep() {
  // Only from a snapshot this page load actually fetched. The cached snapshot is
  // painted first so a reload looks instant, and it can be older than the
  // enrollment that just happened - which is how a gate could appear for an
  // account that already had its key, showing the server's "already on" sentence
  // where the key goes.
  if (!S.fresh) return false;
  return !!(S.d && S.d.security && S.d.security.needs_two_step);
}

function showTwoStepGate() {
  document.getElementById('enquiry-portal')?.remove();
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
      // The same QR the account page shows: the server mints it beside the
      // key, and a phone camera is faster than typing sixteen characters.
      const qrBox = $('#gate2faQrBox');
      const qrImg = $('#gate2faQr');
      const qrFallback = $('#gate2faQrFallback');
      const qrLink = $('#gate2faLink');
      if (res.qr && qrImg && qrBox) {
        qrImg.src = res.qr;
        qrBox.hidden = false;
        if (qrFallback) qrFallback.hidden = true;
      } else if (res.otpauth && qrLink && qrFallback) {
        qrLink.href = res.otpauth;
        qrFallback.hidden = false;
        if (qrBox) qrBox.hidden = true;
      }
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
  TWO_STEP.byEmail = false;
  gate2faMode(false);
  const boxes = Array.from(two.querySelectorAll('[data-otp] input'));
  boxes.forEach((b) => { b.value = ''; b.classList.remove('on'); });
  const hidden = two.querySelector('input[name="code"]');
  if (hidden) hidden.value = '';
  const recInput = two.querySelector('#gate2faRecoveryInput');
  if (recInput) recInput.value = '';
  if (boxes[0]) boxes[0].focus();
}

/**
 * The code gate has two shapes: six boxes for the app (or the mailed code),
 * and one wide field for a recovery code with letters in it. One place owns
 * the swap, the subline and the quiet link's wording, so the three states the
 * gate can be in - app, mailbox, recovery - never disagree.
 */
function gate2faMode(recovery) {
  const digitMode = $('#gate2faDigitMode');
  const recField = $('#gate2faRecoveryField');
  const recBtn = $('#gate2faRecover');
  if (digitMode) digitMode.hidden = !!recovery;
  if (recField) recField.hidden = !recovery;
  if (recBtn) recBtn.textContent = recovery ? 'Use the 6-digit code instead' : 'Use a recovery code';
  const sub = $('#gate2faSub');
  if (sub) {
    sub.textContent = recovery
      ? 'Enter one of the recovery codes you saved. Each one works once.'
      : TWO_STEP.byEmail
        ? 'Enter the 6-digit code from the email.'
        : TWO_STEP.name
          ? `Hi ${TWO_STEP.name}, enter the 6-digit verification code generated by your authenticator app to continue.`
          : 'Enter the 6-digit verification code generated by your authenticator app to continue.';
  }
  if (recovery) {
    const rec = $('#gate2faRecoveryInput');
    if (rec) { rec.value = ''; rec.focus(); }
  } else {
    const box = document.querySelector('#gate2fa [data-otp] input');
    if (box) box.focus();
  }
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

// The server already invalidated the session. Hide the open workspace now,
// rather than waiting for the next poll; stale in-flight replies cannot repaint.
function endSession(denied) {
  S.accessRevoked = true;
  S.d = null;
  S.fresh = false;
  S.justSignedIn = false;
  clearCache();
  stopSync();
  if (denied) showAccessDenied(); else showGate();
}
function accessRevoked() { endSession(true); }

function showSignInAgain() {
  showGate('login');
  const email = document.querySelector('#loginForm input[name=email]');
  if (email) email.focus();
}

async function loadApp(opts = {}) {
  try {
    const fresh = await api('/api/bootstrap');
    if (S.accessRevoked) return;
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
    if (e.status === 401) { endSession(false); if (e.data && e.data.needsSetup) showGate('setup'); }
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
    className: 'auth-modal auth-reset-request',
    closeX: true,
    cancelHtml: S.d && S.d.me ? 'Cancel' : '← Back to sign in',
    headHtml: `<div class="auth-reset-top"><span class="auth-reset-step">STEP 1 / 2</span></div>
    <div class="auth-reset-title"><span class="auth-icon" aria-hidden="true">${icon('key')}</span><h3>Reset password</h3></div>
    <p class="auth-sub">We’ll send a 6-digit verification code to your email. The code is valid for 10 mins.</p>`,
    body: `<label class="field auth-field">
        <span>Email</span>
        <span class="field-ico">${icon('mail')}
          <input name="email" type="email" required autocomplete="username" autofocus
                 placeholder="name@arssolartech.com" value="${esc(email)}" />
        </span>
      </label>`,
    submitHtml: `Send code ${icon('arrowRight')}`,
    busyLabel: 'Sending…',
    async onSubmit(data) {
      const addr = String(data.email || '').trim();
      if (!addr) throw new Error('Enter the email address you sign in with');
      const res = await api('/api/auth/forgot', 'POST', { email: addr });
      closeModal();
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask the office to reset your password', 'warn', 'No mail');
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
 * Six digits are read as two threes everywhere a person proves a code by
 * typing it: 123 456, a breath after the third. The value underneath stays
 * digits (the server strips the space again), and anything with a letter in
 * it - a recovery code being typed - is left exactly as typed. One delegated
 * listener, because the settings card's fields are drawn after this runs.
 */
function wireCodeSpacing() {
  if (wireCodeSpacing.done) return;
  wireCodeSpacing.done = true;
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (!el || !el.classList || !el.classList.contains('gate-code')) return;
    const raw = String(el.value || '');
    if (/[a-zA-Z-]/.test(raw)) return;   // a recovery code being typed: hands off
    const digits = raw.replace(/\D/g, '');
    if (digits.length > 6) return;        // longer than a code: plain-digit recovery codes stay plain
    const shown = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
    if (shown === raw) return;
    const before = raw.slice(0, el.selectionStart || raw.length).replace(/\D/g, '').length;
    el.value = shown;
    let caret = 0; let seen = 0;
    while (caret < shown.length && seen < before) { if (/\d/.test(shown[caret])) seen++; caret++; }
    try { el.setSelectionRange(caret, caret); } catch { /* a field type that refuses */ }
  });
}
wireCodeSpacing();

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
      S.justSignedIn = false;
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
        S.justSignedIn = true;   // this load just proved the password: a first enrollment may follow now
        const wasRevoked = !!S.accessRevoked;
        S.accessRevoked = false;
        apply(res);
        if (S.d && S.d.me) render(); else await loadApp();
        if (wasRevoked) startSync();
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
      const recField = $('#gate2faRecoveryField');
      const typed = recField && !recField.hidden
        ? String((new FormData(twoForm).get('recovery') || '')).trim()
        : String((new FormData(twoForm).get('code') || '')).trim();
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
        S.justSignedIn = true;
        const wasRevoked = !!S.accessRevoked;
        S.accessRevoked = false;
        apply(res);
        if (S.d && S.d.me) render(); else await loadApp();
        if (wasRevoked) startSync();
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
  wireOtp(twoForm);   // the six boxes keep the hidden code field in step, paste included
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
        TWO_STEP.byEmail = true;
        gate2faMode(false);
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

  // A recovery code has letters in it, so it gets the wide field; the six
  // boxes come back when the person changes their mind.
  const recover = $('#gate2faRecover');
  if (recover) {
    recover.addEventListener('click', () => {
      const recField = $('#gate2faRecoveryField');
      gate2faMode(!recField || recField.hidden);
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
  // No "not now" on the setup gate: the first enrollment is finished there,
  // scan and code alike. Once it is proved, the settings switch governs the
  // account from then on - on asks for a code, off asks only for the password.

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
  const refreshStatus = $('#gateRefreshStatus');
  if (refreshStatus) refreshStatus.addEventListener('click', async () => {
    const result = $('#gateRefreshResult');
    refreshStatus.disabled = true;
    if (result) { result.hidden = false; result.textContent = 'Checking sign-in status…'; }
    try {
      const response = await fetch('/api/auth/sign-in-status', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Status unavailable');
      const state = await response.json();
      if (state.everyoneSignIn === true) {
        if (result) { result.hidden = true; result.textContent = ''; }
        showSignInAgain();
      } else if (state.everyoneSignIn === false) {
        if (result) result.textContent = 'Sign-in is still paused. Please check again shortly.';
      } else throw new Error('Status unavailable');
    } catch {
      if (result) result.textContent = 'Could not check status. Please try again.';
    } finally { refreshStatus.disabled = false; }
  });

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
        S.justSignedIn = true;   // setting the password is proving it: the enrollment follows at once
        apply(res);
        render();
        toast('Account created', 'ok');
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
  if (S.accessRevoked) return;
  if (!S.d) { document.getElementById('enquiry-portal')?.remove(); return; }
  // An admin account without a second step gets the setup card and nothing else -
  // but only after this load's own password. A session that simply survived from
  // yesterday lands on the sign-in card first, signs in, and only then meets the
  // enrollment: the second step follows the password, it never replaces it.
  if (needsTwoStep()) {
    if (S.justSignedIn) showTwoStepGate(); else showGate('login');
    return;
  }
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
  paintAvatar($('#sideAvatar'), me);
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
  // The sidebar foot carries the same person: name, then who they are on the
  // floor (sideFootLabel) and the build this tab is running. The commit behind
  // the build stays on hover. The face wears the person's own colour unless
  // they keep a photograph, which paintAvatar already put in its place.
  line('#sideName', who);
  line('#sideTag', sideFootLabel(me));
  const sideAva = $('#sideAvatar');
  if (sideAva) {
    // Their own picked colour outranks every shortcut; the letter ink flips
    // dark on a light pick so the initials never wash out.
    const custom = avaColorOf(me);
    sideAva.classList.toggle('ava-custom', !!custom);
    if (custom) {
      sideAva.style.setProperty('--c', custom);
      sideAva.style.setProperty('--ct', inkForHex(custom));
    } else {
      sideAva.style.removeProperty('--c');
      sideAva.style.removeProperty('--ct');
    }
    sideAva.style.setProperty('--h', avaHueOf(me));
  }
  const sideVer = $('#sideVer');
  if (sideVer && buildInfo().sha) sideVer.title = `Build ${buildInfo().sha}`;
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
  sayPresence();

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
    quotes: viewQuotes,
    sales: viewSalesDash,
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
  syncEnquiryDialog();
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
  due_today: 'amber', handoff: 'amber', mention: 'amber',
  // A step nobody has taken. Amber, not red: nothing is late yet, but a drawing
  // with no name on it is the one thing the TL can still fix today.
  unclaimed: 'amber',
  // The sales desk's own events. All blue on purpose: an enquiry recorded, a
  // lead edited, a stage moved or a call logged is somebody working, not
  // something broken and not something waiting on the reader. Blue is the colour
  // of "this happened" - and it is said here rather than left to fall through,
  // because a fall-through cannot be told apart from a kind nobody mapped.
  created: 'blue', edit: 'blue', stage: 'blue', touch: 'blue', converted: 'blue',
  // An enquiry that came in from a channel: the same blue, for the same reason.
  inbound: 'blue',
  // Design changed after Production started: the floor has to decide - pause for
  // the change, or continue and apply it ahead. Amber, not blue, because it
  // needs a person; not red, because nothing is late yet.
  late_change: 'amber',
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
  const active = orders.filter((o) => o && o.status === 'open' && !orderIsClosedOrComplete(o));
  const closed = orders.filter((o) => String(o.status || '').trim().toLowerCase() !== 'cancelled'
    && (live(o).rag === 'CLOSED' || o.status === 'closed'));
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
  const orderById = new Map((S.d.orders || []).map((o) => [String(o.id), o]));
  const asks = (S.d.stageRequests || []).filter((r) => {
    const order = orderById.get(String(r.order_id));
    return r.to_sub === (S.d.me && S.d.me.sub) && !!order && !orderIsClosedOrComplete(order);
  });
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
    if (orderIsClosedOrComplete(o)) continue;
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
  const awaiting = (S.d.orders || []).filter(canFinalApprove);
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
    { id: 'dashboard' }, { id: 'orders' }, { id: 'sales' },
    { id: 'design' }, { id: 'purchase' }, { id: 'production' },
    { id: 'qc' }, { id: 'dispatchdesk' }, { id: 'dispatch' }, { id: 'quotes' },
    { id: 'reports' }, { id: 'customers' },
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

/**
 * The one word under the name at the foot of the sidebar.
 *
 * On the floor nobody is an "Editor" - the designer is the Designer, the
 * production hand is Production. So the foot names the work, not the access
 * level: Owner and Admin keep their role (that *is* who they are in the app),
 * everyone else is their first department - the primary one, which is also
 * the first word for a person given more than one. Design reads "Designer",
 * the name of the person rather than the desk. An account with no department
 * at all falls back to its role, which is the only honest word left for it.
 */
function sideFootLabel(u) {
  const role = String((u && u.role) || '').toLowerCase();
  if (role === 'owner') return 'Owner';
  if (role === 'admin') return 'Admin';
  const first = deptListOf(u)[0] || '';
  if (first) return first.toLowerCase() === 'design' ? 'Designer' : first;
  return roleLabel(u && u.role);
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
  // RED is an order whose forecast misses its due date, so the badge says that
  // instead of the word "Late", which sat beside "Delayed" and meant neither.
  const label = ({ RED: 'Will miss due date', AMBER: 'At risk', GREEN: 'On track', CLOSED: 'Closed', 'NOT PLANNED': 'Not planned' })[rag] || rag;
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

// The order book's Status cell carries ONE short pill. Production running
// overdue is the loudest fact on the row, so it replaces the rag badge there
// instead of sitting beside it as a second strip nobody can parse at a
// glance. The drawer still draws badge and tag separately, where there is
// room to read both.
// Short stage names for the list pill: the Held by column beside it already
// carries the full name, so the pill only needs to read at a glance and stay
// on one line. The full name rides in the pill's tooltip instead.
const STAGE_SHORT = {
  'Sales handover': 'Sales', 'Design & BOM': 'Design', 'Drawing Approval': 'Drawing',
  'Material Procurement': 'Material', 'QC Inspection': 'QC', 'Packing & Dispatch': 'Dispatch',
};
function stageShort(name) { return STAGE_SHORT[name] || name; }

function statusPill(o) {
  const status = String((o && o.status) || '').trim().toLowerCase();
  if (status === 'cancelled') return '<span class="badge grey">Cancelled</span>';
  const live = (o && o.live) || {};
  // A circled i at the pill's heel: the pill names the trouble in a few
  // words, the tooltip carries the why - dates, days, buffer - for whoever
  // hovers. On a phone the row tap opens the order, where all of it is written.
  const INFO = '<i class="ob-info" aria-hidden="true">i</i>';
  // The loudest fact on the row, named properly: not a bare "overdue" but
  // where the order is stuck and for how long. Production's planned finish
  // is the date the shop works to, so that one still leads.
  const late = lateProduction(o);
  if (late) {
    const what = late.days === 1 ? '1 day' : `${late.days} days`;
    return `<span class="badge red" title="Production was planned to finish ${esc(fmt(late.due))} - ${what} ago; production is still pending">Production late \u00b7 ${late.days}d${INFO}</span>`;
  }
  if (live.rag === 'CLOSED' || orderIsClosedOrComplete(o)) {
    const closedOn = o.a && o.a.dsp ? fmt(o.a.dsp) : '';
    const title = closedOn && closedOn !== '-' ? ` title="Closed on ${esc(closedOn)}"` : '';
    return `<span class="badge closed"${title}>Closed${INFO}</span>`;
  }
  // Amber has two causes and only ever said "At risk". When the stage the
  // order sits on has run past its planned date, say where and since when;
  // when it is only the buffer before the due date that has run thin, say
  // that instead. The badge in the drawer still reads the plain rag.
  if (live.rag === 'AMBER' && live.daysOverdue > 0 && live.stage) {
    const days = live.daysOverdue;
    const what = days === 1 ? '1 day' : `${days} days`;
    // The snapshot strips stageDue before it reaches the browser (payload
    // diet: no screen used to read it), so rebuild the planned date from
    // what the payload does carry - the same inputs the server used: the
    // confirmation date for the handover, the stage's own plan date
    // otherwise. Without either, the tooltip still says how long and where.
    const planKey = { 'Design & BOM': 'des', 'Drawing Approval': 'apr', 'Material Procurement': 'mat', Production: 'pf', 'QC Inspection': 'qc', 'Packing & Dispatch': 'dsp' }[live.stage];
    const planned = live.stageDue || (live.stage === 'Sales handover' ? o.conf_date : planKey ? ((live.plan || {})[planKey] || null) : null);
    const title = planned && /^\d{4}-\d{2}-\d{2}/.test(String(planned))
      ? ` title="${esc(live.stage)} was planned to finish ${esc(fmt(planned))} - ${what} ago; the order is still on this stage"`
      : ` title="${esc(live.stage)} is ${what} past its planned date; the order is still on this stage"`;
    return `<span class="badge amber"${title}>${esc(stageShort(live.stage))} late \u00b7 ${days}d${INFO}</span>`;
  }
  if (live.rag === 'AMBER' && Number.isFinite(live.bufferDays)) {
    const due = o.due_date ? ` (${esc(fmt(o.due_date))})` : '';
    return `<span class="badge amber" title="Only ${live.bufferDays}d of buffer left before the due date${due}">Due date tight${INFO}</span>`;
  }
  if (live.rag === 'RED') {
    return `<span class="badge red" title="Forecast dispatch ${esc(fmt(live.forecastDispatch))} is after the due date ${esc(fmt(o.due_date))}">Will miss due date${INFO}</span>`;
  }
  return ragBadge(live.rag || 'NOT PLANNED');
}

function orderStatusBadge(o) {
  const status = String((o && o.status) || '').trim().toLowerCase();
  if (status === 'cancelled') return '<span class="badge grey">Cancelled</span>';
  return orderIsClosedOrComplete(o) ? ragBadge('CLOSED') : ragBadge((o && o.live && o.live.rag) || 'NOT PLANNED');
}

function orderNeedsFinalApproval(o) {
  const status = String((o && o.status) || '').trim().toLowerCase();
  return !!o && o.live && o.live.rag === 'CLOSED'
    && !['closed', 'cancelled'].includes(status) && o.approval !== 'approved';
}

function foldPersonName(v) {
  return String(v || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* The account that owns this order for final approval: the recorded owner,
 * else the typed sales-owner name when exactly one active account answers to
 * it, else the person who entered the order. The Worker resolves the same
 * chain (with the lead's owner in between) and has the last word. */
function orderSalesOwnerSub(o) {
  const users = (S.d && S.d.users) || [];
  const active = (u) => !!u && u.active !== 0 && u.active !== false;
  const bySub = (sub) => users.find((u) => active(u) && String(u.sub) === String(sub || '').trim());
  const recordedSub = String((o && o.owner_sub) || '').trim();
  if (recordedSub) return recordedSub;
  const typed = String((o && o.sales_owner) || '').trim();
  if (typed) {
    const byEmail = users.find((u) => active(u) && String(u.email || '').trim().toLowerCase() === typed.toLowerCase());
    if (byEmail) return String(byEmail.sub);
    const key = foldPersonName(typed);
    if (key) {
      const hits = new Set();
      for (const u of users) {
        if (!active(u)) continue;
        const keys = new Set([foldPersonName(u.name)]);
        const email = String(u.email || '').toLowerCase();
        if (email.includes('@')) keys.add(foldPersonName(email.split('@')[0].replace(/[._-]+/g, ' ')));
        if (keys.has(key)) hits.add(String(u.sub));
      }
      if (hits.size === 1) return [...hits][0];
    }
  }
  const creator = bySub(o && o.created_by);
  return creator ? String(creator.sub) : null;
}

function finalApprovalOwnerName(o) {
  const sub = orderSalesOwnerSub(o);
  const who = ((S.d && S.d.users) || []).find((u) => String(u.sub) === String(sub || ''));
  return (who && who.name) || String((o && o.sales_owner) || '').trim() || 'the sales owner';
}

/* Who may give final approval on this order: its own sales owner, or an
 * account holding the approve right (Owner/Admin by default). Every other
 * salesperson only sees that approval is pending. */
function canFinalApprove(o) {
  if (!orderNeedsFinalApproval(o)) return false;
  if (cap('approve')) return true;
  const me = (S.d && S.d.me && S.d.me.sub) || '';
  return !!me && String(orderSalesOwnerSub(o) || '') === String(me);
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
/**
 * What is on the lorry, as the sheet the customer signs.
 *
 * This page has called itself "Packing list & delivery challan" since it was
 * written, and until now the only list on it was the order's stages: the parts
 * went out on a PDF nobody could edit, and the printable kit showed a tonnage.
 * A packing list without the packing is a heading.
 *
 * The tonnage still prints underneath, because it is what the invoice is worked
 * out from and the two must be readable against each other.
 */
function kitParts(d, dispatchId) {
  const lines = shipLinesOf(dispatchId);
  const pieces = lines.filter((l) => (l.unit || 'Nos') === 'Nos')
    .reduce((n, l) => n + (Number(l.qty) || 0), 0);
  if (!lines.length) {
    return `<section class="kit-parts empty">
      <h2>Packing list</h2>
      <p class="kit-none">No pieces were recorded against this lorry. The sheet still carries the tonnage
      below, which is what the customer signs for at the gate.</p>
      ${cap('disp') ? `<button type="button" class="btn ghost small no-print" data-act="ship-edit"
        data-id="${esc(dispatchId)}">${icon('box')} Add the pieces</button>` : ''}
    </section>`;
  }
  return `<section class="kit-parts">
    <h2>Packing list</h2>
    <table class="kit-lines">
      <thead><tr>
        <th class="n">#</th><th>Part code</th><th>Description</th><th>Section</th>
        <th class="n">L (m)</th><th class="n">Qty</th><th>Unit</th><th>Finish</th><th>Remark</th>
      </tr></thead>
      <tbody>
        ${lines.map((l, i) => `<tr>
          <td class="n">${i + 1}</td>
          <td class="mono">${esc(l.part_code || '-')}</td>
          <td><b>${esc(l.component || 'Part')}</b></td>
          <td>${esc(l.section || '-')}</td>
          <td class="n">${l.length_m ? n3(l.length_m) : '-'}</td>
          <td class="n">${n1(l.qty)}</td>
          <td>${esc(l.unit || 'Nos')}</td>
          <td>${esc(l.finish || '-')}</td>
          <td class="rm">${esc(l.remark || '')}</td>
        </tr>`).join('')}
      </tbody>
      <tfoot><tr>
        <td colspan="5">${lines.length} line${lines.length === 1 ? '' : 's'}</td>
        <td class="n" colspan="4">${pieces} Nos${d.qty ? ` · ${n1(d.qty)} MT` : ''}</td>
      </tr></tfoot>
    </table>
    ${cap('disp') ? `<button type="button" class="btn ghost small no-print" data-act="ship-edit"
      data-id="${esc(dispatchId)}">${icon('pencil')} Edit the pieces</button>` : ''}
  </section>`;
}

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

      ${kitParts(d, dispatchId)}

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

/**
 * The coming-holiday prompt on the dashboard. The India + Maharashtra
 * list is fetched through the settings route once a day (this browser's
 * cache, today's date as the stamp). The strip shows to every account;
 * only an account that may change the calendar gets the buttons and
 * the day-before modal, and a
 * failed fetch simply means no prompt: the manual add in Settings is
 * untouched either way. "Hide" remembers the date in this browser, so
 * a holiday the plant works through is asked about once, not daily.
 */
function holCacheItems() {
  try {
    const o = JSON.parse(localStorage.getItem('arsHolMH') || '{}');
    return o && Array.isArray(o.items) ? o.items : [];
  } catch (e) { return []; }
}
function holDismissedDates() {
  const fromSettings = (((S.d || {}).settings || {}).holidaysDismissed) || [];
  let local = [];
  try {
    const raw = JSON.parse(localStorage.getItem('arsHolHide') || '[]');
    local = Array.isArray(raw) ? raw : [];
  } catch (e) {}
  return [...fromSettings, ...local];
}
function holDueHoliday() {
  const today = S.d.today || todayLocal();
  const have = new Set((((S.d || {}).settings || {}).holidays) || []);
  const hide = new Set(holDismissedDates());
  const soon = holCacheItems()
    .filter((h) => h && h.date >= today && !have.has(h.date) && !hide.has(h.date))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const first = soon[0];
  if (!first) return null;
  const days = daysBetween(today, first.date);
  return days !== null && days <= 2 ? { date: first.date, name: String(first.name || first.date), days } : null;
}
function holCanDecide() {
  try { return !!cap('settings'); } catch (e) { return false; }
}
/**
 * The strip everybody sees: two days out it says the holiday is coming,
 * and if nobody with the power has answered by the day before, it is
 * still there saying it. Buttons only for an account that may change
 * the calendar; everyone else reads that the answer is theirs to give.
 */
function holConfirmedHoliday() {
  const today = S.d.today || todayLocal();
  const list = [...((((S.d || {}).settings || {}).holidays) || [])].filter((d) => d >= today).sort();
  const first = list[0];
  if (!first) return null;
  const days = daysBetween(today, first);
  if (days === null || days > 2) return null;
  const named = holCacheItems().find((x) => x && x.date === first);
  return { date: first, days, name: named ? String(named.name || '') : '' };
}
function holidayStripHtml() {
  maybeFetchHolPrompt();
  const h = holDueHoliday();
  if (!h) {
    const done = holConfirmedHoliday();
    if (!done) return '';
    let stripHidden = '';
    try { stripHidden = localStorage.getItem('arsHolStripHide') || ''; } catch (e) {}
    if (stripHidden === done.date) return '';
    const whenDone = done.days === 0 ? 'Today' : done.days === 1 ? 'Tomorrow' : 'In 2 days';
    const nameTxt = done.name ? ` \u00b7 ${esc(done.name)}` : '';
    return `<div class="card hol-strip hol-strip-done"><span class="hol-strip-ico" aria-hidden="true">🥳</span><span class="hol-strip-txt"><strong>${esc(whenDone)}</strong>${nameTxt}</span><span class="hol-chip">📅 ${esc(fmtDay(done.date))}</span><span class="hol-chip"><span class="hol-chip-dot"></span>Office closed</span><button class="btn ghost hol-strip-x" data-act="hol-strip-hide" data-date="${esc(done.date)}" aria-label="Hide this holiday strip">&times;</button></div>`;
  }
  const when = h.days === 0 ? 'Today is a holiday' : h.days === 1 ? 'Tomorrow is a holiday' : 'Holiday in 2 days';
  const actions = holCanDecide()
    ? `<button class="btn small ghost" data-act="hol-prompt-hide" data-date="${esc(h.date)}">Decline</button><button class="btn small primary" data-act="hol-prompt-add" data-date="${esc(h.date)}">Approve</button>`
    : '<span class="hol-strip-note">Only an owner can approve or decline. Once they do, this reminder closes for everyone.</span>';
  return `<div class="card hol-strip"><span class="hol-strip-txt"><strong>${when}</strong> \u00b7 ${esc(fmt(h.date))} \u00b7 ${esc(h.name)}</span>${actions}</div>`;
}
function holidayPromptHtml() {
  maybeFetchHolPrompt();
  if (!holCanDecide()) return '';
  const h = holDueHoliday();
  if (!h || h.days > 1) return '';
  let closedToday = '';
  try { closedToday = localStorage.getItem('arsHolModalHide') || ''; } catch (e) {}
  if (closedToday === `${h.date}|${S.d.today || todayLocal()}`) return '';
  return `<div class="hol-modal-backdrop"><div class="hol-modal" role="dialog" aria-modal="true">
    <button class="btn ghost hol-modal-x" data-act="hol-prompt-close" data-date="${esc(h.date)}" aria-label="Close">&times;</button>
    <div class="hol-modal-head"><div class="hol-modal-icon" aria-hidden="true">🥳</div></div>
    <h3>${h.days === 0 ? 'Today is a holiday' : 'Tomorrow is a holiday'}</h3>
    <p class="hol-modal-chip">🎉 ${esc(fmt(h.date))} \u00b7 ${esc(h.name)}</p>
    <p class="hol-modal-note">Add it to the calendar? Every plan will then skip this day \u2014 planned dates, forecast and buffer adjust on their own. Once added, it is added for everyone.</p>
    <div class="hol-modal-actions">
      <button class="btn ghost" data-act="hol-prompt-hide" data-date="${esc(h.date)}">Decline</button>
      <button class="btn primary hol-modal-approve" data-act="hol-prompt-add" data-date="${esc(h.date)}">✨ Approve \u00b7 Add holiday</button>
    </div>
  </div></div>`;
}
/** Live tick-count on the sync preview's Add button and its count line. */
function holSyncRefresh() {
  const box = $('#holSyncPreview');
  if (!box) return;
  const n = box.querySelectorAll('[data-hol-pick]:checked').length;
  const count = box.querySelector('#holSyncCount');
  if (count) count.textContent = `${n} selected`;
  const btn = box.querySelector('[data-act="hol-sync-add"]');
  if (btn) btn.textContent = `Add selected (${n})`;
}
let holFetchBusy = false;
function maybeFetchHolPrompt() {
  if (holFetchBusy) return;
  const today = S.d.today || todayLocal();
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem('arsHolMH') || '{}'); } catch (e) {}
  if (cache.day === today && Array.isArray(cache.items)) return;
  holFetchBusy = true;
  const yr = Number(String(today).slice(0, 4)) || 2027;
  Promise.all([yr, yr + 1].map((y) => api(`/api/settings/holidays-mh?year=${y}`).catch(() => null)))
    .then((results) => {
      const byDate = new Map();
      for (const r of results) {
        for (const h of (r && r.holidays) || []) {
          if (h && h.date && !byDate.has(h.date)) byDate.set(h.date, { date: h.date, name: String(h.name || h.date), scope: h.scope || 'India' });
        }
      }
      const items = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
      try { localStorage.setItem('arsHolMH', JSON.stringify({ day: today, items })); } catch (e) {}
      holFetchBusy = false;
      if (holDueHoliday()) render();
    })
    .catch(() => { holFetchBusy = false; });
}

function todayBoard() {
  const me = S.d.me || {};
  // Three questions, not one: the whole plant, the steps with my name on them,
  // and my floor's steps. "Mine" used to mean the second and the third at once,
  // which is not an answer a department head can work from.
  const scope = ['me', 'dept'].includes(S.todayScope) ? S.todayScope : 'all';
  const myDepts = deptListOf(me);
  const deptLabel = myDepts.length ? myDepts.join(' / ') : 'your';
  const everyone = (S.d.orders || [])
    .filter((o) => !orderIsClosedOrComplete(o))
    .map((o) => {
      const meta = S.d.meta.stages.find((m) => m.key !== 'ps' && !(o.a || {})[m.key]);
      const asg = (o.asg || {})[meta?.key] || {};
      const people = Array.isArray(asg.all) && asg.all.length ? [...asg.all] : [asg];
      // Production is one live step on the board, but start and completion
      // have separate assignees. Include the start team while it is unfinished.
      if (meta?.key === 'pf' && !(o.a || {}).ps) {
        const start = (o.asg || {}).ps || {};
        const team = Array.isArray(start.all) && start.all.length ? start.all : [start];
        for (const p of team) {
          if ((p.sub || p.name) && !people.some((x) => p.sub ? x.sub === p.sub : !x.sub && same(x.name, p.name))) people.push(p);
        }
      }
      const d = o.live.daysLeft;
      return {
        o,
        stageKey: meta?.key,
        who: people.map((p) => p.name || '').filter(Boolean).join(', '),
        d,
        // An account ID distinguishes two people with the same name. Only old
        // name-only records need the name fallback.
        onMe: people.some((p) => p.sub ? !!me.sub && p.sub === me.sub : !!p.name && !!me.name && same(p.name, me.name)),
        onDept: !!(meta && myDepts.some((dept) => same(meta.dept, dept))),
      };
    })
    .sort((a, b) => (a.d ?? 9999) - (b.d ?? 9999));
  const rows = scope === 'me' ? everyone.filter((r) => r.onMe)
    : scope === 'dept' ? everyone.filter((r) => r.onDept)
      : everyone;

  const scopeBtn = (id, label, title) => `<button type="button" class="scope-btn${scope === id ? ' on' : ''}"
      data-act="today-scope" data-scope="${id}" title="${esc(title)}">${esc(label)}</button>`;
  const scopeSwitch = `<span class="scope-switch">
      ${scopeBtn('all', 'Everyone', 'Every live step in the plant')}
      ${scopeBtn('me', 'Me', 'Only the steps with your name on them')}
      ${scopeBtn('dept', 'My dept', `Steps on the ${deptLabel} desk`)}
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
      <div class="empty">${scope === 'me'
    ? `Nothing has your name on it right now - the ${everyone.length} live step${everyone.length === 1 ? '' : 's'} belong to other people.`
    : `Nothing is on the ${esc(deptLabel)} desk right now - the ${everyone.length} live step${everyone.length === 1 ? '' : 's'} belong to other departments.`}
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
        <span class="hint">${rows.filter((r) => r.d === 0).length} due today</span>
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
    ${rows.length > 8 ? `<div class="today-more">
      <span class="sub-line">Showing the 8 most urgent of ${rows.length}.</span>
      <button type="button" class="link-btn" data-act="kpi-go"
        data-go="${esc(JSON.stringify({ view: 'orders', status: 'open' }))}">See all ${rows.length} in Orders</button>
    </div>` : ''}
  </div>`;
}

/**
 * The head of the attention card: what the list adds up to.
 *
 * Four numbers, because they are four different sentences: how many orders are
 * late, how many have only slipped their forecast, how many have sat untouched,
 * and how much tonnage is standing behind all of it. A card whose head is "3 SOP
 * flags" is a card about paperwork; this one is about deliveries.
 */
function attentionBlock(a) {
  const sum = (S.d.dashboard && S.d.dashboard.attentionSummary) || null;
  if (!sum || !sum.count) return '';
  const bits = [];
  if (sum.late) bits.push(`${sum.late} late`);
  if (sum.slipping) bits.push(`${sum.slipping} slipping`);
  if (sum.quiet) bits.push(`${sum.quiet} quiet ${'3'}+ days`);
  if (sum.unassigned) bits.push(`${sum.unassigned} with nobody on it`);
  return `${bits.join(' \u00b7 ')} \u00b7 ${n1(sum.mt)} MT standing`;
}

/**
 * One late order, as the four questions somebody asks out loud.
 *
 * "Kis order ka, kis step par, kaun baitha hai, aur kitne din se kuch nahi hua."
 * The old row answered two of those and left the reader to open the order to
 * find the rest. Each line is still a click into the full record - the drawer is
 * where the history lives - but the list is now readable without it.
 */
function attentionRow(a) {
  const tone = a.tone === 'late' ? 'bad' : (a.tone === 'red' ? 'warn' : 'quiet');
  const quiet = a.quietDays === null || a.quietDays === undefined
    ? '<span class="attn-quiet unknown">never touched</span>'
    : (a.quietOlder
      ? `<span class="attn-quiet old" title="Last activity ${fmtDay(a.quietFrom)}">${a.quietDays}d quiet</span>`
      : `<span class="attn-quiet">${a.quietDays === 0 ? 'today' : a.quietDays + 'd'}</span>`);
  const with_ = a.unassigned
    ? '<span class="attn-who none">nobody</span>'
    : `<span class="attn-who">${esc(a.onStepName || 'unassigned')}</span>`;
  // The delivery line only says something when it says something: an order that
  // is late but still forecasts inside its promise is a different worry from one
  // that has already blown the date.
  const delivery = a.forecast
    ? (a.dueDate && String(a.forecast) > String(a.dueDate)
      ? `<span class="attn-date blown" title="Promised ${fmtDay(a.dueDate)}">${fmtDay(a.forecast)}</span>`
      : `<span class="attn-date" title="Promised ${fmtDay(a.dueDate)}">${fmtDay(a.forecast)}</span>`)
    : '<span class="attn-date none">no forecast</span>';
  const why = [];
  if (a.unassigned) why.push('no name on this step');
  if (a.sopFlag) why.push(a.sopFlag);
  if (a.bufferDays !== null && a.bufferDays !== undefined && a.bufferDays < 0) {
    why.push(`${Math.abs(a.bufferDays)}d past its promise`);
  }
  return `<button class="risk-row attn-row ${tone}" data-act="open-order" data-id="${esc(a.id)}"
      title="${esc(a.id)}${why.length ? ' \u00b7 ' + esc(why.join(' \u00b7 ')) : ''}">
    <span class="rail"></span>
    <span class="attn-order">
      <b>${esc(a.customer || a.id)}</b>
      <small>${esc(a.id)}${a.mt ? ' \u00b7 ' + n1(a.mt) + ' MT' : ''}</small>
    </span>
    <span class="attn-step">
      <b>${a.stepNo ? a.stepNo + '. ' : ''}${esc(a.step || a.stage)}</b>
      <small>${esc(a.stepDept || a.withWhom || '')}</small>
    </span>
    ${with_}
    <span class="attn-late">${a.daysOverdue > 0 ? `<b>+${a.daysOverdue}d</b>` : ragBadge(a.rag)}</span>
    ${quiet}
    ${delivery}
    <span class="attn-go">${icon('chevron')}</span>
    ${why.length ? `<span class="attn-why">${why.map((w) => `<i>${esc(w)}</i>`).join('')}</span>` : ''}
  </button>`;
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

  // No figures in the hero. It used to carry "Open orders" and "Late stages",
  // which are the first and third tiles written a second time, two lines above
  // themselves - and a number nobody has to read twice is the only kind worth
  // showing. The band says the one thing the tiles cannot: where the work is
  // stacked.
  return `
  <section class="hero">
    <div class="hero-copy">
      <p class="h-eyebrow">Operations control tower</p>
      <h2 class="h-title">${greeting()}</h2>
      <p class="h-sub">${top.count
        ? `Bottleneck at <strong>${esc(top.stage || '-')}</strong> · the four figures below are the whole book`
        : 'The four figures below are the whole book.'}</p>
    </div>
  </section>

  <div class="grid cols-4">
    ${kpiTile('Active orders', k.active, `${n1(k.activeMt)} MT in the pipeline`, 'accent', 'open orders',
      { view: 'orders', status: 'open' })}
    ${kpiTile('Will miss due date', k.red, 'the forecast is past the promised date', 'red', 'past due',
      { view: 'orders', status: 'open', rag: 'RED' })}
    ${kpiTile('Steps overdue', k.overdue, 'live steps past their planned date', 'amber', 'past plan',
      { view: 'orders', status: 'open', late: true })}
    ${kpiTile('On track', k.green, `${k.closed} dispatched / closed`, 'green', 'on schedule',
      { view: 'orders', status: 'open', rag: 'GREEN' })}
  </div>

  ${holidayPromptHtml()}${holidayStripHtml()}
  ${todayBoard()}

  <div class="card" style="margin-top:14px">
      <div class="card-head">
        <div class="lead">
          <span class="head-ico grey">${icon('chart')}</span>
          <div><p class="h-eyebrow">Flow</p><h3>Pipeline by department</h3></div>
        </div>
        <span class="hint">bar length is the work waiting on that stage</span>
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

  <div class="card attn" style="margin-top:14px">
      <div class="card-head">
        <div class="lead">
          <span class="head-ico grey">${icon('clock')}</span>
          <div><p class="h-eyebrow">Attention</p><h3>Needs attention</h3></div>
        </div>
        <span class="hint">${attentionBlock()}</span>
      </div>
      ${attention.length ? `
      <div class="attn-legend">
        <span>Order</span><span>Held at</span><span>With</span><span>Overdue</span><span>Quiet</span><span>Delivery</span>
      </div>
      <div class="risk-list">
        ${attention.slice(0, S.attnAll ? 99 : 6).map((a) => attentionRow(a)).join('')}
      </div>
      ${attention.length > 6 ? `<div class="attn-more">
        <button class="btn ghost small" data-act="attn-more">
          ${S.attnAll ? 'Show the first six' : `Show all ${attention.length}`}
        </button>
      </div>` : ''}`
      : `<div class="empty">Nothing is overdue. Every stage is inside its planned date.</div>`}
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
  if (!go) return;
  // A card on the Sales & CRM page opens what it counts, on that same page: a
  // tab of the page, or the enquiry list already narrowed to what was counted.
  if (go.dashTab) {
    S.dash = { ...S.dash, tab: go.dashTab, member: '' };
    S.lead = eqNone();
    location.hash = '#/sales';
    render();
    return;
  }
  if (go.salesTab) {
    S.dash = { ...S.dash, tab: 'desk', member: '' };
    S.lead = eqNone();
    S.sales = { ...S.sales, filter: go.salesTab, stage: '', limit: 0 };
    location.hash = '#/sales';
    render();
    if (!(S.sales && S.sales.fresh)) loadSales();
    return;
  }
  if (!go.view) return;
  if (go.view === 'orders') {
    S.status = go.status || 'open';
    S.rag = go.rag || 'all';
    S.stage = go.stage || 'all';
    S.orderDept = '';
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
// Sort only the visible list, never the shared snapshot. The CRM creation time
// is distinct from the customer's PO date and must not change when an order is
// edited. Missing or invalid dates are placed last in either direction.
function orderCreatedTime(order) {
  const value = typeof order.created_at === 'string' ? order.created_at.trim() : '';
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}
// Creation is an instant, unlike a PO or due date. Show the shop's calendar
// day consistently in India, including orders created around midnight UTC.
function orderCreatedDate(order) {
  const time = orderCreatedTime(order);
  if (time === null) return 'Not recorded';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
  }).formatToParts(new Date(time));
  const part = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${part('day')}/${part('month')}/${part('year')}`;
}
function orderIdCompare(a, b) {
  return String(a.id || '').localeCompare(String(b.id || ''), undefined, { numeric: true, sensitivity: 'base' });
}
function orderCreatedCompare(a, b, oldest = false) {
  const x = orderCreatedTime(a), y = orderCreatedTime(b);
  if (x === null || y === null) {
    if (x !== y) return x === null ? 1 : -1;
  } else if (x !== y) return oldest ? x - y : y - x;
  return oldest ? orderIdCompare(a, b) : orderIdCompare(b, a);
}
function orderDueTime(order) {
  const date = typeof order.due_date === 'string' ? order.due_date.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? time : null;
}
/**
 * The floors a job passes through, in shop order - the same department names
 * the server's stage table uses. The Department wise sort lists every one of
 * them in its second dropdown, even when nothing is waiting there, with how
 * many open orders are stuck at each right now.
 */
const ORDER_DEPTS = ['Sales', 'Design', 'Purchase', 'Production', 'QA / QC', 'Dispatch'];

function orderDeptChoices(orders, stages) {
  const map = new Map();
  ORDER_DEPTS.forEach((dept, i) => map.set(dept, { dept, count: 0, stage: i }));
  for (const s of stages || []) {
    const dept = String((s && s.dept) || '').trim();
    if (dept && !map.has(dept)) map.set(dept, { dept, count: 0, stage: Number.isFinite(Number(s.no)) ? Number(s.no) : 98 });
  }
  for (const o of orders || []) {
    if (!o || orderIsClosedOrComplete(o)) continue;
    const dept = String((o.live && o.live.dept) || '').trim();
    if (!dept) continue;
    const row = map.get(dept) || { dept, count: 0, stage: 99 };
    row.count += 1;
    map.set(dept, row);
  }
  return [...map.values()].sort((a, b) => a.stage - b.stage || a.dept.localeCompare(b.dept));
}

function compareOrderList(a, b, sort) {
  if (sort === 'oldest') return orderCreatedCompare(a, b, true);
  if (sort === 'dept') {
    // Group by the department holding the order, in shop order, then soonest due.
    const sx = Number((a.live || {}).stageNo), sy = Number((b.live || {}).stageNo);
    const nx = Number.isFinite(sx) ? sx : 99, ny = Number.isFinite(sy) ? sy : 99;
    if (nx !== ny) return nx - ny;
    const dx = orderDueTime(a), dy = orderDueTime(b);
    if (dx !== null && dy !== null && dx !== dy) return dx - dy;
    return orderCreatedCompare(a, b);
  }
  if (sort === 'due') {
    const x = orderDueTime(a), y = orderDueTime(b);
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else if (x !== y) return x - y;
  } else if (sort === 'customer') {
    const x = String(a.customer || '').trim(), y = String(b.customer || '').trim();
    if (!x || !y) {
      if (Boolean(x) !== Boolean(y)) return x ? -1 : 1;
    } else {
      const cmp = x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp) return cmp;
    }
  }
  return orderCreatedCompare(a, b);
}
function filteredOrders() {
  const q = S.q.trim().toLowerCase();
  return S.d.orders.filter((o) => {
    const st = String(o.status || 'open').trim().toLowerCase();
    const terminal = orderIsClosedOrComplete(o);
    // Closed is a state, not only a column: an order whose every stage is done
    // (or that somebody closed by hand) is closed even while status still says
    // open, and one waiting for final approval is closed work too. Cancelled has
    // its own tab. Open is the work that is still moving.
    if (S.status === 'closed') {
      if (st === 'cancelled' || !(st === 'closed' || terminal)) return false;
    } else if (S.status === 'open') {
      if (!(st === 'open' && !terminal)) return false;
    } else if (S.status !== 'all' && st !== S.status) return false;
    // Department wise: a picked department narrows to work still stuck there -
    // finished and cancelled orders are not waiting on anybody.
    if (S.orderListSort === 'dept' && S.orderDept && (terminal || String((o.live || {}).dept || '') !== S.orderDept)) return false;
    if (S.rag !== 'all' && (terminal ? S.rag !== 'CLOSED' : o.live.rag !== S.rag)) return false;
    if (S.stage !== 'all' && String(o.live.stageNo) !== S.stage) return false;
    // A step that is past its planned date. Not the rag colour - that is the
    // forecast - so it is its own switch, and the dashboard's Delayed card is
    // the way in. Finished, closed and cancelled orders are not live delay work.
    if (S.lateStep && (terminal || !(Number((o.live || {}).daysOverdue) > 0))) return false;
    if (!q) return true;
    return [o.id, o.ref, o.customer, o.project, o.sales_owner, o.remarks].filter(Boolean).join(' ').toLowerCase().includes(q);
  }).sort((a, b) => compareOrderList(a, b, S.orderListSort));
}

/**
 * Filters that were set from somewhere else (a dashboard card, a stage bar)
 * stay visible above the book, each with its own Clear, because a narrowed list
 * that reads as an empty book is the same bug as a missing number.
 */
function ordersActiveFilters() {
  const bits = [];
  if (S.lateStep) bits.push('<span class="ob-af">Showing orders with an overdue step <button type="button" class="link-btn small" data-act="ord-late-step">Clear filter</button></span>');
  if (S.rag && S.rag !== 'all') {
    const label = { RED: 'Will miss due date', AMBER: 'At risk', GREEN: 'On track', CLOSED: 'Closed' }[S.rag] || S.rag;
    bits.push(`<span class="ob-af">Timeline: ${esc(label)} <button type="button" class="link-btn small" data-act="ord-clear-filter" data-field="rag">Clear filter</button></span>`);
  }
  if (S.stage && S.stage !== 'all') {
    const found = ((S.d.meta && S.d.meta.stages) || []).find((s) => String(s.no) === String(S.stage));
    const label = found ? ((found.no === 0 ? '0 · ' : found.no + ' · ') + (found.label || found.actual || '')) : ('Stage ' + S.stage);
    bits.push(`<span class="ob-af">Stage: ${esc(label)} <button type="button" class="link-btn small" data-act="ord-clear-filter" data-field="stage">Clear filter</button></span>`);
  }
  if (!bits.length) return '';
  return `<div class="ob-active-filter">${bits.join('<span class="ob-af-sep">·</span>')}</div>`;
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
  const open = rows.filter((o) => !orderIsClosedOrComplete(o));
  const mt = open.reduce((s, o) => s + (o.mt || 0), 0);
  const depts = orderDeptChoices(S.d.orders, S.d.meta && S.d.meta.stages);
  if (S.orderDept && !depts.some((d) => d.dept === S.orderDept)) depts.push({ dept: S.orderDept, count: 0, stage: 99 });

  return `
  <div class="ob-tool">
    <label class="ob-search">
      ${icon('search')}
      <input class="search" id="q" placeholder="Search customer, project, order no…" value="${esc(S.q)}" />
    </label>
    <select id="fStatus" class="ob-sel" aria-label="Status">
      ${opt('all', 'All status', S.status)}${opt('open', 'Open', S.status)}${opt('closed', 'Closed', S.status)}${opt('cancelled', 'Cancelled', S.status)}
    </select>
    <label class="ob-sort"><span>Sort by</span><select id="fSort" class="ob-sel" aria-label="Sort orders">
      ${opt('newest', 'Newest first', S.orderListSort)}${opt('oldest', 'Oldest first', S.orderListSort)}${opt('due', 'Due date (soonest)', S.orderListSort)}${opt('customer', 'Customer A-Z', S.orderListSort)}${opt('dept', 'Department wise', S.orderListSort)}
    </select></label>
    ${S.orderListSort === 'dept' ? `<label class="ob-sort"><span>Stuck at</span><select id="fDept" class="ob-sel" aria-label="Which department">
      ${opt('', 'All departments', S.orderDept)}
      ${depts.map((d) => opt(d.dept, `${d.dept} (${d.count})`, S.orderDept)).join('')}
    </select></label>` : ''}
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
    <div class="ob-actions">
      <button class="btn accept small" data-act="import" title="Read an order sheet into the book">${icon('upload')} Import order</button>
      <button class="btn amber small" data-act="new-order" ${cap('order') ? '' : 'disabled'}>+ New order</button>
    </div>
  </div>

  ${ordersActiveFilters()}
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
        <span class="stat late"><b>${rows.filter((o) => !orderIsClosedOrComplete(o) && o.live.rag === 'RED').length}</b>past due</span>
      </div>
    </div>
    <div class="table-wrap">
      <table class="rows-as-cards">
        <thead><tr>
          <th class="pick"><input type="checkbox" id="pickAll" ${rows.length && rows.every((o) => S.picked.has(o.id)) ? 'checked' : ''} title="Select all shown" /></th>
          <th>Order</th><th>Customer / project</th><th class="num">Weight</th><th>Confirmed date</th><th>Due date</th>
          <th>Held by</th><th>Expected dispatch</th><th>Progress</th><th>Status</th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map(orderRow).join('') : `<tr><td colspan="10" class="empty">${esc(emptyMsg)}${
            total ? ' <button type="button" class="link-btn small" data-act="orders-clear">Show everything</button>' : ''}</td></tr>`}
        </tbody>
      </table>
    </div>
  </div>`;
}

function opt(value, label, current) {
  return `<option value="${esc(value)}" ${String(current) === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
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

/**
 * The colour the chip under the expected dispatch date wears - the date
 * itself stays plain. Red when the date is past, when production is past
 * its planned finish, or when the forecast crosses the due date; amber
 * when the date is today or within two days of it, or the stage it sits
 * on is past plan; calm otherwise. Nearness wears amber even on a healthy
 * row - a dispatch two days out deserves the eye before it arrives - but
 * red still outranks it: a calm grey (or merely amber) chip under a red
 * pill would promise a dispatch the row has not earned yet.
 */
function expectedState(o) {
  const live = (o && o.live) || {};
  if (!live.forecastDispatch || live.held || orderIsClosedOrComplete(o)) return '';
  if (live.rag === 'RED' || lateProduction(o)) return 'late';
  const d = daysBetween(S.d.today || todayLocal(), live.forecastDispatch);
  if (d === null || !Number.isFinite(d)) return '';
  if (d < 0) return 'late';
  if (d <= 2 || live.daysOverdue > 0) return 'amber';
  return '';
}

/**
 * Days to the expected dispatch date above it, counted from that date:
 * past it is "Nd late", today is "expected today", ahead is "expected in
 * Nd" - worn in the colour expectedState gives the date, so a future date
 * the row has not earned yet reads as a warning, not a promise. The
 * stage's own lateness is the Status pill's story - it names the stage and
 * counts from the stage's planned date - so this chip only ever speaks for
 * the date it sits under. Nothing on a closed or on-hold order.
 */
function daysLeftChip(o, state) {
  if (orderIsClosedOrComplete(o) || !o.live || o.live.held) return '';
  const forecast = o.live.forecastDispatch;
  if (!forecast) return '';
  const d = daysBetween(S.d.today || todayLocal(), forecast);
  if (d === null || !Number.isFinite(d)) return '';
  const cls = state === 'late' ? 'dleft late' : state === 'amber' ? 'dleft today' : 'dleft';
  if (d < 0) return `<small class="${cls}">${Math.abs(d)}d late</small>`;
  if (d === 0) return `<small class="${cls}">expected today</small>`;
  if (d === 1) return `<small class="${cls}">expected in 1d</small>`;
  return `<small class="${cls}">expected in ${d}d</small>`;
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

/**
 * The browser's own calendar day.
 *
 * Every fallback below used to be `new Date().toISOString()`, which is UTC: on a
 * phone in Pune at 00:30 that is still yesterday, so a screen that had not yet
 * received the snapshot printed the wrong date. The tab is in the shop, so the
 * tab's clock is the right answer.
 */
function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function lateProduction(o) {
  const plan = (o.live && o.live.plan) || {};
  const due = plan.pf;
  if (!due) return null;
  if ((o.a && o.a.pf) || orderIsClosedOrComplete(o)) return null;
  // Production can only be late once the order has actually reached it. An
  // order still sitting on Material - or anything upstream - whose paper
  // production date has slipped past is not "production late": it is late
  // on the stage it is stuck on, and the pill names that stage instead.
  // A started production (a.ps stamped) counts as reached even when the
  // stamps arrived out of order. The snapshot always carries the stage;
  // the no-stage fallback keeps thinner payloads behaving as they did.
  const stage = (o.live || {}).stage;
  const reachedProduction = !stage || stage === 'Production' || stage === 'QC Inspection' || stage === 'Packing & Dispatch' || !!(o.a && o.a.ps);
  if (!reachedProduction) return null;
  const days = daysBetween(due, S.d.today || todayLocal());
  if (!Number.isFinite(days) || days <= 0) return null;
  return { due, days };
}

/** The tag itself, wherever the order is drawn. `title` carries the promise. */
function lateProductionTag(o, size) {
  const late = lateProduction(o);
  if (!late) return '';
  const what = late.days === 1 ? '1 day' : `${late.days} days`;
  return `<span class="late-production-tag${size ? ' ' + size : ''}" title="Production was planned to finish ${esc(fmt(late.due))} - ${what} ago">`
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
  // Final approval, right where "approval pending" reads: one tap here signs
  // the order off without opening it. The Worker still enforces the
  // sales-owner rule and the all-stages-done rule - the button only shows to
  // the order's sales owner (or an approve-right holder stepping in).
  const pct = clampPct(o.live.progress);
  const added = orderCreatedDate(o);
  // Under the customer the book says one thing only: who took the order. The
  // project itself lives inside the order, where it belongs - the list stays
  // clean enough to scan at a glance.
  const takenBy = o.sales_owner || (((S.d.users || []).find((u) => u.sub === o.created_by) || {}).name || '');
  // A bracketed place - "(PUNE)" - travels together or not at all: wrapped
  // whole so it lands on one line instead of splitting "(" from ")" across
  // a wrap.
  const custHtml = esc(o.customer || '-').replace(/\(([^()]*)\)/g, '<span class="cust-br">($1)</span>');
  // A finished order reads finished: the bar is full, so it is full green
  // whatever its last rag was - no grey bars on closed work. Otherwise the
  // bar wears the pill's colour: production past its planned finish paints
  // both red, even when the rag behind it is only amber.
  const barCls = pct >= 100 ? 'green'
    : lateProduction(o) ? 'red'
    : (({ RED: 'red', AMBER: 'amber', GREEN: 'green' })[o.live.rag] || 'grey');
  const fcState = expectedState(o);
  // Under the order number, two quiet lines: our own id (when the world
  // knows the order by the vendor's number) and the day it was added. One
  // line for both truncated into an ellipsis at book width; two read whole.
  const orderDateLine = added !== 'Not recorded' ? added : 'Date unavailable';
  // `data-label` is what the row calls each cell when the table folds into cards
  // on a phone: the head is gone there, and a number with no name is a riddle.
  return `<tr class="clickable ${S.picked.has(o.id) ? 'picked' : ''}" data-act="open-order" data-id="${esc(o.id)}">
    <td class="pick"><input type="checkbox" data-pick="${esc(o.id)}" ${S.picked.has(o.id) ? 'checked' : ''} /></td>
    <td data-label="Order"><div class="ob-order-info"><div class="cell-id"><span class="oid">${esc(orderNo(o))}</span>${stageDots(o)}</div>
      ${o.ref && o.id ? `<small class="sub-line mono">${esc(o.id)}</small>` : ''}
      <small class="sub-line mono" title="Date added to CRM (India time)">${esc(orderDateLine)}</small>
      ${(o.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
      ${o.live.sopFlag ? '<small class="sub-line" style="color:#ffb47a">SOP flag</small>' : ''}</div></td>
    <td data-label="Customer"><span class="cust">${custHtml}</span>
      ${takenBy ? `<small class="sub-line">taken by ${esc(takenBy)}</small>` : ''}</td>
    <td class="num" data-label="Weight">${weightValue(o.mt)}<small class="unit">${weightUnit(o.mt)}</small></td>
    <td data-label="Confirmed date">${fmt(o.conf_date)}</td>
    <td data-label="Due date">${fmt(o.due_date)}</td>
    <td data-label="Held by"><span class="cust">${esc(o.live.stage)}</span><small class="sub-line">${esc(o.live.stage === 'Drawing Approval' ? 'Design TL' : (o.live.head || (o.live.dept === '-' ? 'Closed' : o.live.dept)))}</small></td>
    <td data-label="Expected dispatch">${fmt(o.live.forecastDispatch)}${daysLeftChip(o, fcState)}</td>
    <td data-label="Progress"><span class="prog"><span class="bar ${barCls}"><i style="width:${pct}%"></i></span><b>${pct}%</b></span></td>
    <td data-label="Status">${statusPill(o)}${orderNeedsFinalApproval(o)
      ? (canFinalApprove(o)
        ? `<button type="button" class="btn primary small ob-approve" data-act="approve-order" data-id="${esc(o.id)}" title="Give final approval">Approve</button>`
        : '<small class="sub-line">approval pending</small>')
      : ''}</td>
  </tr>`;
}


