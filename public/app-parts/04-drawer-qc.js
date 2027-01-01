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
  const late = due ? String(due) < String((S.d && S.d.today) || todayLocal()) : false;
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
  const order = (S.d && S.d.orders || []).find((o) => o && o.id === orderId);
  const workflowOpen = !!order && !orderIsClosedOrComplete(order);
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
        ${workflowOpen && f.can_review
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
  const decide = waiting && !orderIsClosedOrComplete(o) && cap('apr');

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
        <button type="button" class="btn small ghost" data-act="stage-changes" data-id="${esc(o.id)}" data-stage="apr" data-name="Design approval">${icon('reopen')} Need Changes</button>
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
    mark('ready', 'done', checker ? `${checker} can verify it` : 'The office can verify it');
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
  if (S.qc.orderId !== orderId || S.qc.loading) {
    if (S.qc.orderId !== orderId || !S.qc.loading) loadQc(orderId);
    return '<div class="empty" style="padding:16px">Loading the inspection…</div>';
  }
  const byItem = new Map((S.qc.items || []).map((r) => [r.item, r]));
  const order = (S.d && S.d.orders || []).find((o) => String(o.id) === String(orderId));
  const workflowOpen = !!order && !orderIsClosedOrComplete(order);
  const can = workflowOpen && !!S.qc.canCheck;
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
    const btns = workflowOpen
      ? [['pass', 'Pass'], ['fail', 'Fail'], ['review', 'Review']].map(([v, text]) =>
        `<button type="button" class="qc-btn ${v}${res === v ? ' on' : ''}" data-act="qc-set"
          data-id="${esc(orderId)}" data-item="${key}" data-result="${v}"
          aria-pressed="${res === v ? 'true' : 'false'}"
          ${can ? '' : 'disabled'} title="${esc(text)} - ${esc(label)}">${esc(text)}</button>`).join('')
      : `<span class="qc-static-verdict">${esc(res ? ({ pass: 'Pass', fail: 'Fail', review: 'Review' }[res] || res) : 'Not checked')}</span>`;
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
  const current = S.qc || {};
  if (current.loading && current.orderId === orderId) return;
  const seq = Math.max(0, Number(current.seq) || 0) + 1;
  S.qc = { ...current, orderId, loading: true, seq };
  try {
    const res = await api('/api/orders/' + encodeURIComponent(orderId) + '/qc');
    if (S.qc.seq !== seq || S.qc.orderId !== orderId) return;
    S.qc = { ...S.qc, items: res.items || [], note: res.note || '', photos: res.photos || [],
      canCheck: !!res.can_check, loading: false };
  } catch {
    if (S.qc.seq !== seq || S.qc.orderId !== orderId) return;
    S.qc = { ...S.qc, items: [], note: '', photos: [], canCheck: false, loading: false };
  }
  if (S.qc.seq === seq && S.qc.orderId === orderId) paintQc(orderId);
}

/** Repaint QC desk detail and the compact progress summary. */
function paintQc(orderId) {
  document.querySelectorAll('[data-qc-body]').forEach((host) => {
    if (host.dataset.qcBody === orderId) host.innerHTML = qcHtml(orderId);
  });
  document.querySelectorAll('[data-qc-summary]').forEach((el) => {
    if (el.dataset.qcSummary === orderId) el.textContent = qcProgressText(orderId);
  });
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
  // Both counts are counted the same way, in childNodes.
  //
  // The comparison used to be `host.children.length !== next.children.length`
  // and then it *wrote* every childNode, whitespace included. A template that
  // starts and ends with a newline therefore left the host holding one more node
  // than the thing it was compared against, so the fast path never matched: the
  // first paint wrote the markup, `__html` recorded it, and every later paint of
  // the same view took the "nothing in common" branch. That branch wrote the
  // nodes without importing them, which moved them out of the detached template
  // - so on the next call the template was empty, `children.length` was 0, and
  // the host was blanked. Opening the Enquiries tab drew an empty page and the
  // next repaint drew the bar alone.
  if (host.childNodes.length !== next.childNodes.length) {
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

function canEditOrder(o) {
  const me = S.d && S.d.me;
  return !!(o && me && cap('order') && o.created_by && String(o.created_by) === String(me.sub));
}

function orderSummaryHtml(o) {
  const priority = String(o.priority || 'Normal');
  const priorityTone = /urgent|high/i.test(priority) ? 'amber' : 'grey';
  const value = orderValue(o);
  const orderValueText = value.rate === null ? 'Not priced' : inr(value.total);
  const meta = [
    ['Customer', o.customer || '-'],
    ['Project / site', o.project || '-'],
    ['Structure', o.structure_type || '-'],
    ['PO number', o.ref || '-'],
    ['PO date', fmt(o.po_date)],
    ['Confirmed', fmt(o.conf_date)],
    ['Forecast dispatch', fmt(o.live && o.live.forecastDispatch)],
    ['Dispatched', `${n1(o.live && o.live.dispatchedMt)} / ${orderMt(o.mt)} MT`],
    ['Tables', Number(o.tables) > 0 ? n1(o.tables) : '-'],
    ['Sales owner', o.sales_owner || '-'],
    ['Rate / MT', value.rate === null ? '-' : `${inr(value.rate)} / MT`],
    ['Base value', value.rate === null ? '-' : inr(value.basic)],
    ['GST', value.rate === null ? '-' : value.gst === null ? 'Not set' : `${value.gst}%`],
    ['Order value', orderValueText],
    ['Invoiced', value.rate === null ? 'Not priced' : inr(value.sentValue)],
  ];
  return `<section class="card tight order-summary-card" aria-label="Order summary">
    <div class="order-summary-head">
      <div class="order-summary-title">
        <p class="h-eyebrow">Order summary</p>
        <h3>${esc(o.project || o.customer || 'Solar project')}</h3>
        <div class="order-summary-ids"><span class="mono">${esc(orderNo(o))}</span><span>Internal ID <b class="mono">${esc(o.id)}</b></span></div>
      </div>
      <div class="order-summary-actions">
        <span class="badge ${priorityTone}">Priority · ${esc(priority)}</span>
        ${canEditOrder(o) ? `<button type="button" class="btn primary small" data-act="edit-order" data-id="${esc(o.id)}">${icon('pencil')}<span>Edit order</span></button>` : ''}
      </div>
    </div>
    <div class="order-summary-metrics">
      <div><span>Capacity</span><b>${n1(o.kwp)} <small>kWp</small></b></div>
      <div><span>Quantity</span><b>${orderMt(o.mt)} <small>MT</small></b></div>
      <div><span>Customer due date</span><b>${fmt(o.due_date)}</b></div>
    </div>
    <div class="order-summary-grid">${meta.map(([label, text]) => `<div><span>${esc(label)}</span><b>${esc(text)}</b></div>`).join('')}</div>
    ${o.remarks ? `<p class="order-summary-remarks"><b>Remarks</b><span>${esc(o.remarks)}</span></p>` : ''}
  </section>`;
}

function progressInsightText(o, stages) {
  const pipeline = Array.isArray(stages) ? stages : [];
  const total = pipeline.length || 8;
  const done = pipeline.filter((m) => (o.a || {})[m.key]).length;
  const current = pipeline.find((m) => !(o.a || {})[m.key]);
  if (!current) return `${done}/${total} steps done · Complete`;

  const label = current.key === 'apr' ? 'Design Approval'
    : current.dept === 'Purchase' ? 'Purchase'
      : current.dept || current.label || 'Next step';
  const approval = ((o.apr || {})[current.key]) || {};
  const held = !!((o.hold || {})[current.key] || o.hold_at || (o.live && o.live.held));
  if (held) return `On hold · ${done}/${total} steps done`;
  if (approval.state === 'changes') return `${done}/${total} steps done · ${label} changes required`;
  if (current.key === 'apr' && approval.state === 'pending') {
    const since = String((o.a || {}).des || '').slice(0, 10);
    const today = String((S.d && S.d.today) || '').slice(0, 10);
    const startMs = /^\d{4}-\d{2}-\d{2}$/.test(since) ? Date.parse(`${since}T00:00:00Z`) : NaN;
    const endMs = /^\d{4}-\d{2}-\d{2}$/.test(today) ? Date.parse(`${today}T00:00:00Z`) : NaN;
    const days = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, Math.floor((endMs - startMs) / 86400000)) : null;
    const wait = days === null ? 'awaiting approval' : days === 0 ? 'waiting since today'
      : `waiting for ${days} day${days === 1 ? '' : 's'}`;
    return `${done}/${total} steps done · Design Approval ${wait}`;
  }
  const countdown = Number((o.live && o.live.countdown || {})[current.key]);
  if (Number.isFinite(countdown) && countdown < 0) {
    return `${done}/${total} steps done · ${label} overdue by ${Math.abs(countdown)} day${Math.abs(countdown) === 1 ? '' : 's'}`;
  }
  if (o.live && o.live.rag === 'GREEN') return `On schedule · Next: ${label}`;
  if (o.live && o.live.rag === 'AMBER') return `At risk · Next: ${label}`;
  if (o.live && o.live.rag === 'RED') return `Behind schedule · Next: ${label}`;
  return `${done}/${total} steps done · Next: ${label}`;
}

function qcProgressText(orderId) {
  if (!S.qc || S.qc.orderId !== orderId || S.qc.loading) return 'Loading QC status';
  const { checked, total, fails, review } = qcStats(orderId);
  const status = fails || review ? 'Needs review' : checked >= total && total ? 'Complete' : 'In Progress';
  return `${checked}/${total} checks · ${status}`;
}

function progressQcSummaryHtml(orderId) {
  if (!S.qc || S.qc.orderId !== orderId) void loadQc(orderId);
  return `<span class="progress-qc-status" data-qc-summary="${esc(orderId)}">${esc(qcProgressText(orderId))}</span>`;
}

function openDrawer(id, silent) {
  const o = S.d.orders.find((x) => x.id === id);
  if (!o) return;
  const sameRecord = S.open === id;
  S.open = id;
  if (!sameRecord) { paintPresence(); sayPresence(); }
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

  // Final approval at the top of the drawer, above the notes: when every
  // department has finished, this is the one thing left to do on the order,
  // and it should be the first card the eye lands on - not a block buried
  // below the conversation that took scrolling to find.
  const finalApprovalHtml = o.live.rag === 'CLOSED'
    ? (o.approval === 'approved'
      ? `<div class="card tight" style="margin-bottom:14px;border-color:rgba(74,222,128,.35)">
           <b>Final approval given</b>
           <p class="sub-line" style="margin-top:4px">All departments finished and final approval was given${o.approved_at ? ' on ' + fmt(String(o.approved_at).slice(0, 10)) : ''}.</p>
         </div>`
      : `<div class="card tight" style="margin-bottom:14px;border-color:rgba(251,191,36,.4)">
           <b>Waiting for final approval</b>
           <p class="sub-line" style="margin-top:4px">Every department has finished. The sales owner signs off to close the order.</p>
           <div class="inline" style="margin-top:10px">
             ${['closed', 'cancelled'].includes(String(o.status || '').trim().toLowerCase())
               ? '<span class="sub-line">This order is closed or cancelled; final approval cannot be changed.</span>'
               : canFinalApprove(o)
                 ? `<button class="btn primary small" data-act="approve-order" data-id="${esc(o.id)}">Give final approval</button>`
                 : `<span class="sub-line">Waiting for ${esc(finalApprovalOwnerName(o))} to give final approval.</span>`}
           </div>
         </div>`)
    : '';

  const html = `
  <div class="drawer-backdrop" data-drawer-close></div>
  <div class="drawer-panel">
    <div class="drawer-head">
      <div>
        <h3>${esc(o.customer || o.id)}</h3>
        <p class="sub"><span class="mono">${esc(orderNo(o))}</span> · Internal ID <span class="mono">${esc(o.id)}</span>${o.project ? ` · ${esc(o.project)}` : ''}</p>
      </div>
      <button class="icon-btn" data-act="close-drawer" title="Close">×</button>
    </div>

    <div class="inline order-tag-row" style="margin-bottom:14px">
      ${orderStatusBadge(o)}
      <span class="badge grey">${esc(o.live.stage)}</span>
      ${o.live.sopFlag ? `<span class="badge amber">${esc(o.live.sopFlag)}</span>` : ''}
      ${lateProductionTag(o)}
      ${(o.tags || []).map((t) => writable
        ? `<span class="tag" data-act="untag-order" data-id="${esc(o.id)}" data-tag="${esc(t)}" title="Remove tag">${esc(t)}</span>`
        : `<span class="tag" title="${esc(t)}">${esc(t)}</span>`).join('')}
      ${writable ? `<button class="btn ghost small" data-act="tag-order" data-id="${esc(o.id)}">${icon('tag')}<span>Tag</span></button>` : ''}
    </div>

    ${finalApprovalHtml}

    ${orderSummaryHtml(o)}

    <div class="card tight note-card" style="margin:14px 0">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey note-head-ico">${icon('note')}</span>
          <div><p class="h-eyebrow">Conversation</p><h3>Notes &amp; updates</h3></div></div>
        <span class="count-pill note-pill" data-notes-count="${esc(o.id)}">${S.notes.orderId === o.id && S.notes.rows ? S.notes.rows.length || '' : ''}</span>
      </div>
      ${writable ? `<div class="note-compose">
        <textarea data-note-input="${esc(o.id)}" rows="2"
          placeholder="Add a shared note, call summary or update for the team..."></textarea>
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

    ${tdsCardHtml(o)}
    ${lateChangeBar(o)}

    <section class="card tight progress-card" aria-label="Project Progress">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('check')}</span>
          <div><p class="h-eyebrow">Project Progress</p><h3>Stages</h3></div></div>
      </div>
      <div class="progress-insight">
        <div class="progress-insight-main"><span class="progress-insight-mark">${icon(o.live && o.live.held ? 'pause' : 'check')}</span>
          <span>${esc(progressInsightText(o, stages))}</span></div>
        <div class="progress-qc"><span class="progress-qc-label">QC</span>${progressQcSummaryHtml(o.id)}</div>
      </div>
      <div class="stage-wrap">
        ${stageHeadHtml()}
        <div class="stage-list">
          ${stages.map((m) => stageRowHtml(o, m, plan)).join('')}
        </div>
      </div>
    </section>

    <details class="card tight drawer-details" style="margin-bottom:14px">
      <summary class="drawer-details-summary">
        <span class="drawer-details-title"><span class="head-ico grey">${icon('box')}</span>
          <span><small>Additional records</small><b>Files, materials and operations</b></span></span>
        <span class="drawer-details-meta">Open when needed</span>
        <span class="drawer-details-chevron">${icon('chevron')}</span>
      </summary>
      <div class="drawer-details-content">
    <div class="card tight drawer-record-card" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('file')}</span>
          <div><p class="h-eyebrow">Documents</p><h3>Files</h3>
            <small class="sub-line">Drawings, PDFs, photos and sheets attached to this order</small></div></div>
        ${writable ? `<label class="btn ghost small" style="cursor:pointer" title="Attach a drawing, PDF, photo or sheet">
          + Attach
          <input type="file" data-file-input="${esc(o.id)}" hidden
            accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.dwg,.dxf,.stp,.step,.igs,.iges,.xlsx,.xls,.csv,.ods,.docx,.doc,.odt,.txt,.rtf,.zip,.rar,.7z" />
        </label>` : ''}
      </div>
      <div data-files="${esc(o.id)}">${attachmentsHtml(o.id)}</div>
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
        <div class="lead"><span class="head-ico grey">${icon('flame')}</span>
          <div><p class="h-eyebrow">Outside</p><h3>Job work</h3></div></div>
        <div class="inline">
          ${oJobsOf(o.id).length ? `<span class="count-pill">${oJobsOf(o.id).length}</span>` : ''}
          <button class="btn ghost small" data-act="jw-new" data-order="${esc(o.id)}">+ Send out</button>
        </div>
      </div>
      <div data-jw-body="${esc(o.id)}">${outsideHtml(o.id)}</div>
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

      </div>
    </details>

    <div class="drawer-foot">
      <a class="btn" href="#/report/order/${encodeURIComponent(o.id)}"
        title="This order's report, invoice and dispatch note - pick what you need">${icon('file')}<span>Report</span></a>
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

/**
 * A note with the people it names drawn as mentions.
 *
 * The server reads the same "@Name" tokens when the note is saved, so the
 * highlighted words and the person who was told cannot disagree. Everything
 * outside a matched name is escaped exactly as before - a mention is a span,
 * never HTML from the note.
 */
function noteBodyHtml(body) {
  const raw = String(body || '');
  const people = (S.d && S.d.users) || [];
  const needles = [];
  for (const u of people) {
    for (const field of [u && u.name, u && u.email]) {
      const v = String(field || '').trim();
      if (v && !needles.some((x) => x.toLowerCase() === v.toLowerCase())) needles.push(v);
    }
  }
  if (!raw.includes('@') || !needles.length) return esc(raw);
  needles.sort((a, b) => b.length - a.length);
  const pattern = needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp('(^|[\\s(])@(' + pattern + ')(?=$|[\\s.,;:!?)\\]}])', 'giu');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(raw))) {
    const at = m.index + m[1].length;
    out += esc(raw.slice(last, at));
    out += `<span class="note-at-tag">@${esc(m[2])}</span>`;
    last = at + 1 + m[2].length;
    if (re.lastIndex < last) re.lastIndex = last;
  }
  out += esc(raw.slice(last));
  return out;
}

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
  return `${rows.some((n) => n.kind === 'history') ? '<p class="note-count">Earlier change requests may have shortened notes.</p>' : ''}<div class="note-list">${rows.map((n) => {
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
          ${n.kind === 'history' ? '<span class="note-kind">Change request</span>' : n.kind === 'update' ? '<span class="note-kind">update</span>' : ''}
        </div>
        <p>${noteBodyHtml(n.body)}</p>
      </div>
      ${cap('delete') && n.kind !== 'history' ? `<button class="note-x" data-act="del-note" data-id="${esc(n.order_id)}" data-note="${esc(n.id)}" title="Delete this note" aria-label="Delete note">×</button>` : ''}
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
  return (((S.d || {}).deptPeople) || []).filter((p) => {
    if (!p.sub || p.account !== true || p.active !== true) return false;
    // Role never hides a name here: an Owner or Admin who was given this floor
    // in Management works it like anybody else on it, so they are offered too.
    // Who may *assign* is decided separately (stageAssignRight).
    // Primary and additional departments are one membership list. The step's
    // own floor is the eligibility rule, not the manager's floor or a broad
    // stage permission granted to somebody elsewhere.
    const works = deptListOf(p).some((d) => foldDeptUi(d) === foldDeptUi(m.dept));
    if (!works || seen.has(p.sub)) return false;
    // Drawing Approval is the TLs' queue, not the whole floor's: only account
    // holders carrying the apr tick are offered for it - the same people the
    // approval mail goes to (tellApprovers). Every other step still offers
    // the department's whole floor. `can` rides on deptPeople already.
    if (m.key === 'apr' && !(Array.isArray(p.can) && p.can.includes('apr'))) return false;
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
    <span>Assigned To</span><span>Done Date</span>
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
 * Four ways in: Assign control above everything, then a manager, somebody
 * already working the step (a
 * team is a list, so a colleague on it may add one more), and the TL - the
 * `das` tick, "Design reassign" - who moves drawings between designers without
 * having to draw them. Assignment ticks are already scoped in Access Control,
 * so a manager may sit in another department; the picker still offers only the
 * active members who belong to this step's department. Everybody else asks.
 */
function stageAssignRight(m, onIt) {
  // Assign control overrides every floor rule below: its holder may put any
  // active account on any step, from any department.
  if (cap('assign_control')) return true;
  // Assignment ticks are already floor-scoped in Access Control. They authorize
  // the manager from any department; the picker itself remains limited to the
  // active members in this step's own department (stageTeam).
  const full = FULL_ROLES.includes(S.d.me.role);
  if (m.key === 'des') {
    if (full && (cap('des') || cap('das'))) return true;
    if (onIt && cap('des')) return true;
    return cap('das');
  }
  if (cap(m.key) && (full || onIt)) return true;
  const assignKey = { mat: 'assign_purchase', ps: 'assign_production',
    pf: 'assign_production', qc: 'assign_qc', dsp: 'assign_dispatch' }[m.key];
  return !!assignKey && cap(assignKey);
}

/** A floor member may take work; a cross-floor assignment tick never implies it. */
function stageClaimRight(m, team = stageTeam(m)) {
  const me = (S.d && S.d.me) || {};
  const worksHere = (team || []).some((p) => p && p.sub === me.sub);
  return worksHere && (cap(m.key) || (m.key === 'des' && cap('das')));
}

/**
 * Who works this step - a picker drawn by us rather than a native <select>.
 *
 * The native menu cannot be rounded, cannot show an avatar and drops a grey
 * system list over a dark panel, so the closed control and the list are both
 * ours. The value is applied on choose, exactly like the old select did.
 */
/**
 * The quiet warning on a name in the assign list: this account has not used
 * the dashboard for two or more days, or never has. Somebody online right now
 * with a tab in front is plainly not idle, whatever their last sign-in says.
 * Returns [short label, full sentence] or null.
 */
function idleNoteOf(p) {
  if (!p || p.account !== true) return null;
  const here = ((typeof LIVE !== 'undefined' && LIVE.here) || [])
    .find((h) => h && String(h.sub) === String(p.sub));
  if (here && !here.away) return null;
  if (p.never) return ['never opened', 'This person has never opened the dashboard'];
  const days = Number(p.idle || 0);
  return days >= 2 ? [`${days}d inactive`, `Has not opened the dashboard for ${days} days`] : null;
}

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
  const canAssign = stageAssignRight(m, mine);
  // The list is this step's own department, whoever is picking. Assign
  // control widens who may assign on a step, not who may be picked for it:
  // opening Design offers the designers, Production the production floor.
  const list = team;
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
      ${pickFilterHtml(list.length, 'a name')}
      ${canAssign ? `<button type="button" class="pick-opt${all.length ? '' : ' on'}" role="option"
        aria-selected="${all.length ? 'false' : 'true'}" data-act="assign-toggle" ${attr} data-sub="" data-clear="1">
        ${icon('user')}<span>Nobody yet</span>
      </button>` : ''}
      ${list.map((p) => {
        const note = idleNoteOf(p);
        return `
        <button type="button" class="pick-opt${isOn(p) ? ' on' : ''}" role="option"
          aria-selected="${isOn(p) ? 'true' : 'false'}" data-act="${act}" ${attr} data-sub="${esc(p.sub)}">
          <span class="avatar xs">${esc(initials(p.name, p.email))}</span><span>${esc(p.name || p.email)}</span>${note ? `<span class="pick-idle" title="${esc(note[1])}">${icon('info')}<span>${esc(note[0])}</span></span>` : ''}
        </button>`;
      }).join('')}
      ${list.length ? '' : '<span class="pick-empty">Nobody in this team yet</span>'}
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
  const team = stageTeam(stageMetaFor('des'));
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
 *   #   STAGE / TASK      STATUS       PLANNED     ASSIGNED TO      DONE
 *   2   Design & BOM      Done         03 Dec      Om, Rushi        05 Dec
 *       (Designer)
 *
 * Every row is the same shape and Project Progress reports what happened:
 * state, planned/completed dates and assignees. The desk that owns the work
 * carries the completion controls; the assignee cell is the one exception -
 * whoever may assign on a step gets the desk picker here too, so an
 * exception like Assign control can be made where the order is open.
 */
/**
 * The two read-only parts inside the Design & BOM stage: TDS & BOM first,
 * MF Design under it. Actions are on the Sales and Design desks; Project
 * Progress only says where each part is.
 */
function tdsProgressPartsHtml(o, stateChip) {
  const state = o.tds_state || null;
  const settled = !!(o.a || {}).des || String(o.design_ready || '') === 'yes' || state === 'passed';
  const chip = (label, tone, ico) =>
    `<span class="stage-chip ${tone}">${icon(ico)}<span>${esc(label)}</span></span>`;
  const tdsChip = settled
    ? chip('Passed', 'done', 'check')
    : !state ? chip('Not started', '', 'clock')
      : state === 'changes' ? chip('Changes needed', 'bad', 'warn')
        : chip(TDS_HUMAN_UI[state] || state, '', 'clock');
  const revision = Number(o.tds_revision) || 1;
  const tdsNote = state === 'changes' && o.tds_note
    ? `<span class="stage-note" title="${esc(o.tds_note)}">Revision ${revision} · "${esc(o.tds_note)}"</span>` : '';
  return `<div class="stage-parts" aria-label="Design parts">
    <div class="stage-part">
      <div class="part-info">
        <span class="part-name">TDS &amp; BOM</span>${tdsChip}${tdsNote}
      </div>
    </div>
    <div class="stage-part">
      <div class="part-info">
        <span class="part-name">MF Design</span>${stateChip}
      </div>
    </div>
  </div>`;
}

function stageRowHtml(o, m, plan) {
  const actual = o.a ? o.a[m.key] : null;
  const planned = m.key === 'sal' ? o.conf_date : plan ? plan[m.key] : null;
  const asg = (o.asg || {})[m.key] || {};
  const hold = (o.hold || {})[m.key] || null;
  const onStage = Array.isArray(asg.all) ? asg.all : asg.sub ? [{ sub: asg.sub, name: asg.name }] : [];
  const seq = (S.d.meta.stages.findIndex((s) => s.key === m.key) + 1) || m.no;
  const idx = S.d.meta.stages.findIndex((s) => s.key === m.key);
  const earlierOpen = S.d.meta.stages.slice(0, Math.max(0, idx)).some((st) => !(o.a || {})[st.key]);
  const isCurrent = !actual && !earlierOpen;
  const orderHeld = !!((o.live && o.live.held) || o.hold_at);

  const planCell = `<span class="date-chip">${icon('calendar')}<span class="date-txt">${esc(planned ? fmt(planned) : '-')}</span></span>`;
  const doneCell = actual
    ? `<span class="date-chip ok">${icon('check')}<span class="date-txt">${esc(fmt(actual))}</span></span>`
    : '<span class="date-none">-</span>';
  const teamNames = onStage.map((p) => p.name || p.sub).filter(Boolean);
  // A finished step nobody was put on (Sales above all) still names who did
  // it: the verif credit already travels with the order, so showing it here
  // costs no extra payload - it is the only name the step has.
  if (!teamNames.length && actual) {
    const doneByName = String((((o.verif || {})[m.key] || {}).name) || '').trim();
    if (doneByName) teamNames.push(doneByName);
  }
  // The picker lives here only for whoever may assign on this step (the desk
  // picker's own rule, Assign control included) and only while the step is
  // still open work; everybody else keeps the read-only name stack.
  const mayAssignHere = !actual && !orderIsClosedOrComplete(o)
    && stageAssignRight(m, onStage.some((p) => p.sub === S.d.me.sub));
  const asgCell = mayAssignHere
    ? stagePickHtml(o, m, stageTeam(m), asg, 'Assign to')
    : teamNames.length
      ? `<span class="who-stack${actual ? ' was' : ''}" title="${esc(teamNames.join(', '))}">${whoLines(teamNames)}</span>`
      : '<span class="stage-assignee-empty">-</span>';

  const verdict = (o.apr || {})[m.key] || null;
  const state = stageChip(o, m, actual, onStage, { earlierOpen, isCurrent });
  const held = !actual && (!!hold || (isCurrent && orderHeld));
  const holdNote = (hold && hold.note) || (orderHeld && o.live && o.live.holdNote) || o.hold_note || '';
  const shown = held ? { label: 'On Hold', tone: 'hold', title: holdNote } : state;
  const stateIcon = shown.tone === 'done' ? 'check' : shown.tone === 'bad' ? 'warn'
    : shown.tone === 'hold' ? 'pause' : shown.label === 'Unclaimed' ? 'user' : 'clock';
  const stateChip = `<span class="stage-chip ${esc(shown.tone)}" title="${esc(shown.title || '')}">${icon(stateIcon)}<span>${esc(shown.label)}</span></span>`;
  const stateCell = `${stateChip}${held ? '' : stageCountdown(o, m.key)}`;
  const changesNote = verdict && verdict.state === 'changes' && verdict.note
    ? `<span class="stage-note" title="${esc(verdict.note)}">${verdict.rev ? `Revision ${verdict.rev} · ` : ''}${esc(verdict.note)}</span>`
    : '';

  const row = `<div class="stage-row ${actual ? 'done' : ''} ${isCurrent ? 'current' : ''} ${held ? 'held' : ''}">
    <div class="stage-rail" data-lbl="#"><span class="stage-dot ${actual ? 'ok' : isCurrent ? 'now' : ''}">${actual ? icon('check') : esc(String(seq))}</span></div>
    <div class="stage-cell">
      <span class="stage-name">${esc(m.label)}</span>
      <span class="stage-sub">(${esc(m.actual)})</span>
      ${changesNote}
    </div>
    <div class="stage-state" data-lbl="Status">${stateCell}</div>
    <div class="stage-plan" data-lbl="Planned Date">${planCell}</div>
    <div class="stage-who" data-lbl="Assigned To">${asgCell}</div>
    <div class="stage-done-cell" data-lbl="Done Date">${doneCell}</div>
  </div>`;
  return m.key === 'des'
    ? `<div class="stage-block${actual ? ' done' : ''}${isCurrent ? ' current' : ''}${held ? ' held' : ''}">${row}${tdsProgressPartsHtml(o, stateChip)}</div>`
    : row;
}

const ORDER_COMPLETION_STAGES = ['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'];
const ACTION_FEEDBACK_TTL = 15000;

function orderIsClosedOrComplete(o) {
  if (!o) return false;
  if (['closed', 'cancelled'].includes(String(o.status || '').trim().toLowerCase())
    || (o.live && o.live.rag === 'CLOSED')) return true;
  const actuals = o.a || {};
  return ORDER_COMPLETION_STAGES.every((stage) => !!actuals[stage]);
}

function stageActionFeedbackKey(orderId, stage) {
  return `stage:${String(orderId || '')}:${String(stage || '')}`;
}

function actionFeedbackFor(key) {
  const feedback = key && (S.actionFeedback || {})[key];
  if (!feedback) return null;
  if (Date.now() - Number(feedback.at || 0) >= ACTION_FEEDBACK_TTL) {
    delete S.actionFeedback[key];
    return null;
  }
  return feedback;
}

function writeActionFeedback(key, label, tone, iconName) {
  if (!key) return;
  if (!S.actionFeedback) S.actionFeedback = {};
  const at = Date.now();
  S.actionFeedback[key] = {
    label,
    tone,
    icon: iconName || (tone === 'bad' ? 'reopen' : tone === 'hold' ? 'pause' : 'check'),
    at,
  };
  setTimeout(() => {
    if (!S.actionFeedback || Number(S.actionFeedback[key]?.at) !== at) return;
    delete S.actionFeedback[key];
    render();
  }, ACTION_FEEDBACK_TTL);
}

function writeActionFeedbackFromElement(el, label, tone, iconName) {
  writeActionFeedback(el && el.dataset ? el.dataset.feedbackKey : '', label, tone, iconName);
}

function clearActionFeedbackFromElement(el) {
  const key = el && el.dataset ? el.dataset.feedbackKey : '';
  if (key && S.actionFeedback) delete S.actionFeedback[key];
}

/** Render one chooser for desk actions, Design TL decisions and Sales TDS review. */
function actionChooserMenuHtml(actions, options = {}) {
  if (!actions.length) return '';
  const feedbackKey = options.feedbackKey || '';
  const feedback = actionFeedbackFor(feedbackKey);
  const menuClass = options.menuClass ? ` ${esc(options.menuClass)}` : '';
  const items = actions.map((a) => {
    const separator = a.separatorBefore ? '<div class="act-opt-separator" role="separator"></div>' : '';
    const content = a.description
      ? `<span class="dsg-approval-option-icon">${icon(a.icon)}</span>
        <span class="dsg-approval-option-copy"><b>${esc(a.label)}</b><small>${esc(a.description)}</small></span>`
      : `${icon(a.icon)}<span>${esc(a.label)}</span>`;
    const detailed = a.description ? ' dsg-approval-detailed' : '';
    const accessibleLabel = a.description ? `${a.label}. ${a.description}` : a.label;
    const feedbackAttr = feedbackKey ? ` data-feedback-key="${esc(feedbackKey)}"` : '';
    return `${separator}<button type="button" class="act-opt ${esc(a.tone || '')}${detailed}" role="menuitem"
      aria-label="${esc(accessibleLabel)}" data-act="${a.act}"${a.extra ? ` ${a.extra}` : ''}${feedbackAttr}>${content}</button>`;
  }).join('');
  const menuFooter = options.menuFooter
    ? `<div class="dsg-approval-note" role="note">${icon(options.menuFooterIcon || 'info')}<span>${esc(options.menuFooter)}</span></div>`
    : '';
  const menuContent = options.menuFooter
    ? `<div class="act-list dsg-approval-popover" hidden><div class="dsg-approval-options" role="menu">${items}</div>${menuFooter}</div>`
    : `<div class="act-list" role="menu" hidden>${items}</div>`;
  const triggerLabel = (feedback && feedback.label) || options.triggerLabel || actions[0].label;
  const triggerIcon = (feedback && feedback.icon) || options.triggerIcon || actions[0].icon;
  const triggerTone = feedback ? `result-${feedback.tone}` : options.triggerTone || actions[0].tone || 'neutral';
  const trigger = options.splitTrigger
    ? `<span class="dsg-approval-trigger-main">${icon(triggerIcon)}<span>${esc(triggerLabel)}</span></span>
      <span class="dsg-approval-trigger-caret" aria-hidden="true">${icon('chevron')}</span>`
    : `${icon(triggerIcon)}<span>${esc(triggerLabel)}</span>${icon('chevron')}`;
  const triggerAria = options.splitTrigger ? ` aria-label="${esc(triggerLabel)}; open actions"` : '';
  const actionTitle = feedback ? `${triggerLabel}; open actions` : actions.map((a) => a.label).join(' / ');
  return `<div class="act-menu desk-act-menu${menuClass}">
    <button type="button" class="act-btn ${esc(triggerTone)}" data-act="act-menu-open"
      aria-haspopup="menu" aria-expanded="false" title="${esc(actionTitle)}"${triggerAria}>
      ${trigger}
    </button>
    ${menuContent}
  </div>`;
}

/**
 * The work actions live on their department's desk, not on Project Progress.
 * Keep the same endpoint and authorization vocabulary in one renderer so Design
 * and the four shared department desks cannot quietly offer different actions.
 */
function stageDeskActionMenuHtml(o, m, options = {}) {
  if (!o || orderIsClosedOrComplete(o)) return '';
  const stage = m.key;
  const actual = (o.a || {})[stage];
  const hold = ((o.hold || {})[stage]) || null;
  const asg = ((o.asg || {})[stage]) || {};
  const onStage = Array.isArray(asg.all) ? asg.all.filter((p) => p && p.sub)
    : asg.sub ? [{ sub: asg.sub, name: asg.name }] : [];
  const me = (S.d && S.d.me) || {};
  const onIt = onStage.some((p) => p.sub === me.sub);
  const full = FULL_ROLES.includes(me.role);
  const mayWork = !onStage.length || onIt || full;
  const tdsBlocks = stage === 'des' && !!o.tds_state && o.tds_state !== 'passed'
    && String(o.design_ready || '') !== 'yes';
  const approval = ((o.apr || {})[stage]) || {};
  const nextStage = NEXT_STAGE_OF[stage];
  const mayRequestChanges = stage === 'apr'
    ? cap('apr')
    : cap(stage) || (nextStage && cap(nextStage)) || ['admin', 'manager'].includes(String(me.role || ''));
  const prefixActions = Array.isArray(options.prefixActions) ? [...options.prefixActions] : [];
  const actions = [];
  const undo = actual && full && cap(stage)
    ? { label: 'Undo', act: 'stage-reopen', icon: 'reopen', tone: options.undoTone || '',
      separatorBefore: !!options.undoSeparator,
      extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}" data-name="${esc(m.label)}"` }
    : null;
  const requestedDesigner = stage === 'des' ? designChangeRequest(o)?.to : null;
  const mayCompleteRework = !requestedDesigner || requestedDesigner === me.sub || full;

  if (actual) {
    if (options.reworkOnly) {
      if (cap(stage) && mayWork && mayCompleteRework) {
        actions.push({ label: options.markLabel || 'Changes fixed - resubmit to TL', act: 'stage-set', icon: 'send', tone: 'ok',
          extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}"` });
      }
    } else if (options.undoOnly) {
      if (undo) actions.push(undo);
    } else {
      if (options.undoFirst && undo) actions.push(undo);
      actions.push(...prefixActions);
      if (!options.undoFirst && undo) actions.push(undo);
      const mayWithdraw = stage === 'des' && approval.state !== 'approved' && onIt && cap('des');
      if (mayWithdraw) {
        actions.push({ label: 'Withdraw', act: 'stage-clear', icon: 'withdraw', tone: '',
          extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}"` });
      }
      if (!options.reopenOnly && mayRequestChanges) {
        actions.push({ label: 'Need Changes', act: 'stage-changes', icon: 'reopen', tone: 'bad',
          extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}" data-name="${esc(m.label)}"` });
      }
    }
  } else if (!options.undoOnly) {
    actions.push(...prefixActions);
    const mayMark = cap(stage) && mayWork && (!options.reworkOnly || mayCompleteRework);
    if (mayMark) {
      const idx = S.d.meta.stages.findIndex((s) => s.key === stage);
      const firstOpen = S.d.meta.stages.slice(0, Math.max(0, idx)).find((s) => !(o.a || {})[s.key]);
      const wait = firstOpen ? firstOpen.label || firstOpen.actual || 'the step above'
        : tdsBlocks ? 'the TDS & BOM' : '';
      const markLabel = options.markLabel || (stage === 'apr' ? 'Approve' : 'Mark Done');
      actions.push(firstOpen || tdsBlocks
        ? { label: stage === 'apr' ? 'Approve' : markLabel, act: 'stage-blocked', icon: 'check', tone: 'ok blocked',
          extra: `data-wait="${esc(wait)}" data-name="${esc(m.label)}"` }
        : { label: stage === 'apr' ? 'Approve' : markLabel, act: 'stage-set', icon: 'check', tone: 'ok',
          extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}"` });
      if (!options.reworkOnly) {
        actions.push(hold
          ? { label: 'Resume', act: 'stage-resume', icon: 'play', tone: 'hold',
            extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}"` }
          : { label: 'On Hold', act: 'stage-hold', icon: 'pause', tone: 'hold',
            extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}" data-name="${esc(m.label)}"` });
      }
    }
    if (!options.reworkOnly && mayRequestChanges) {
      actions.push({ label: 'Need Changes', act: 'stage-changes', icon: 'reopen', tone: 'bad',
        extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}" data-name="${esc(m.label)}"` });
    }
    if (!options.reworkOnly) {
      const team = stageTeam(m);
      if (!onStage.length && stageClaimRight(m, team)) {
        actions.push({ label: 'Accept', act: 'stage-claim', icon: 'user', tone: 'take',
          extra: `data-id="${esc(o.id)}" data-stage="${esc(stage)}"` });
      }
    }
  }

  const feedbackKey = options.feedbackKey || stageActionFeedbackKey(o.id, stage);
  return actionChooserMenuHtml(actions, { ...options, feedbackKey });
}

/** One compact action chooser: the TL must pick each decision inside the menu. */
function designApprovalActionMenuHtml(o, m) {
  if (!o || orderIsClosedOrComplete(o)) return '';
  const id = esc(o.id);
  const me = (S.d && S.d.me) || {};
  const full = FULL_ROLES.includes(me.role);
  const designAssignment = designPeople(o);
  const onDesign = designAssignment.some((person) => person.sub === me.sub);
  const designApproval = ((o.apr || {}).des) || {};
  const mayHold = cap('hold');
  const held = !!(o.hold_at || (o.live && o.live.held));
  const actions = [];
  const undo = o.a && o.a.des && full && cap('des')
    ? { label: 'Undo', act: 'stage-reopen', icon: 'reopen', tone: 'info',
      extra: `data-id="${id}" data-stage="des" data-name="${esc(m.label)}"` }
    : null;
  const withdraw = o.a && o.a.des && designApproval.state !== 'approved' && onDesign && cap('des')
    ? { label: 'Withdraw', act: 'stage-clear', icon: 'withdraw', tone: '',
      extra: `data-id="${id}" data-stage="des"` }
    : null;
  if (cap('apr')) {
    actions.push({ label: 'Approve', act: 'stage-set', icon: 'check', tone: 'ok',
      extra: `data-id="${id}" data-stage="apr"` });
    actions.push({ label: 'Need changes', act: 'stage-changes', icon: 'reopen', tone: 'bad',
      extra: `data-id="${id}" data-stage="apr" data-name="Design approval"` });
  }
  if (mayHold) {
    actions.push({
      label: held ? 'Release order' : 'Hold order',
      act: held ? 'order-hold-release' : 'order-hold',
      icon: held ? 'play' : 'pause',
      tone: 'hold',
      separatorBefore: true,
      extra: `data-id="${id}"`,
    });
  }
  if (withdraw) actions.push(withdraw);
  if (undo) actions.push(undo);
  return actionChooserMenuHtml(actions, {
    feedbackKey: stageActionFeedbackKey(o.id, 'apr'),
    splitTrigger: true,
    triggerLabel: 'Choose action',
    triggerIcon: 'list',
    triggerTone: 'neutral',
    menuClass: 'dsg-approval-menu',
    menuFooter: mayHold ? 'Selecting Hold stops every day count and reminder.' : '',
  });
}

function tdsApprovalActionMenuHtml(o) {
  if (!o || orderIsClosedOrComplete(o)) return '';
  const id = esc(o.id);
  return actionChooserMenuHtml([
    { label: 'Approve', act: 'tds-approve', icon: 'check', tone: 'ok', extra: `data-id="${id}"` },
    { label: 'Need changes', act: 'tds-changes', icon: 'reopen', tone: 'bad', extra: `data-id="${id}"` },
  ], {
    feedbackKey: `tds-approval:${String(o.id)}`,
    splitTrigger: true,
    triggerLabel: 'Choose action',
    triggerIcon: 'list',
    triggerTone: 'neutral',
    menuClass: 'dsg-approval-menu',
  });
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
  const verdict = (o.apr || {})[m.key] || null;
  const state = verdict && verdict.state;
  if (state === 'changes') return { label: 'Changes Required', tone: 'bad', title: verdict.note || '' };
  if (actual) return { label: m.key === 'apr' ? 'Approved' : 'Marked Done', tone: 'done' };
  if (m.key === 'apr' && state === 'pending') return { label: 'Awaiting Approval', tone: 'wait' };
  if (view && view.earlierOpen) return { label: 'Not Started', tone: 'idle' };
  if ((onStage || []).length) return { label: 'In Progress', tone: 'on' };
  if (view && view.isCurrent) return { label: 'Unclaimed', tone: 'idle' };
  return { label: 'Not Started', tone: 'idle' };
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
  paintPresence();
  sayPresence();
  const host = $('#drawer');
  host.classList.remove('open');
  host.innerHTML = '';
  // The markup cache has to go with the markup. It used to stay, so opening the
  // same order again found "nothing to paint" and left an empty drawer: the row
  // was clickable and every click did nothing until the page was reloaded.
  host.__html = null;
}

