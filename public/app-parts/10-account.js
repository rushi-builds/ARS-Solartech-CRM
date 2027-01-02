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
    sub: 'The office is told, so this is not silent. You can switch it back on here whenever you like.',
    body: `<label class="field"><span>Why? (optional - the office sees this)</span>
        <textarea name="note" rows="2" maxlength="300" placeholder="e.g. I work off the dashboard, the mailbox fills up"></textarea></label>
      <p class="sub-line">What stops: the daily briefing, tasks assigned to you, slip and escalation alerts.
      What still arrives: a password-reset code if you ask for one - that is security mail, not work mail.
      If you lose your password with mail off, ask the office to reset it.</p>`,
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
  if (!on) toast('Work email off - the office has been told.', 'warn');
  else if (wasAdminMuted) toast('Asked the office to switch it back on.', 'ok');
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
  const settingUp = !on && !!(st && st.secret);
  const parts = [];

  if (codes.length) {
    // Shown once, on the frame the codes are minted. Nothing here can show them
    // again, because the server only ever kept their hashes.
    parts.push('<p class="sub-line" style="margin-top:10px"><b>Recovery codes</b> - write them down now, they are shown once:</p>');
    parts.push(`<p class="mono" data-2fa-recovery style="line-height:1.9">${codes.map((c) => esc(c)).join(' &nbsp; ')}</p>`);
  }

  if (on) {
    const left = Number(st.recovery_left) || 0;
    parts.push(`<p class="sub-line">Asked for after the password. ${left
      ? `${left} recovery code${left === 1 ? '' : 's'} left.`
      : '<b>No recovery codes left</b> - switch it off and on to get a new set.'}</p>`);
    if (S.twoStepOff) {
      parts.push(`<div class="inline" style="margin-top:10px">
        <input class="input gate-code" data-2fa-off-code inputmode="numeric" maxlength="12" placeholder="123 456" style="max-width:170px" />
        <button class="btn small" data-act="2fa-off-confirm">Switch off</button>
        <button class="btn ghost small" data-act="2fa-off-cancel">Keep it on</button>
      </div>`);
    } else {
      parts.push('<div class="inline" style="margin-top:10px"><button class="btn ghost small" data-act="2fa-off">Switch off</button></div>');
    }
  } else if (st && st.secret) {
    const grouped = String(st.secret).replace(/(.{4})/g, '$1 ').trim();
    const qr = st.qr
      ? `<span class="two-step-qr"><img src="${esc(st.qr)}" alt="QR code for your authenticator app" /></span>`
      : `<span class="two-step-qr two-step-qr-fallback"><a href="${esc(st.otpauth || '#')}" rel="noopener">Open the setup link on your phone</a></span>`;
    parts.push(`<div class="two-step-grid">
        <div class="two-step-main">
          <span class="two-step-label">Setup key</span>
          <div class="two-step-key"><span class="mono" data-2fa-secret>${esc(grouped)}</span>
            <button type="button" class="two-step-copy" data-act="2fa-copy">${icon('copy')}Copy</button></div>
          <span class="two-step-label">Verification code</span>
          <div class="inline">
            <input class="input gate-code" data-2fa-code inputmode="numeric" maxlength="7" placeholder="000 000" autocomplete="one-time-code" style="max-width:160px" />
            <button class="btn primary small" data-act="2fa-confirm">Enable 2FA</button>
            <button class="btn ghost small" data-act="2fa-cancel">Cancel</button>
          </div>
        </div>
        <aside class="two-step-scan">
          ${qr}
          <b>Scan with authenticator app</b>
          <small>Google Authenticator, Microsoft Authenticator, or 1Password</small>
        </aside>
      </div>`);
  } else {
    const admin = ['admin', 'owner'].includes(String((S.d.me && S.d.me.role) || ''));
    parts.push(`<p class="sub-line">A code from an app on your phone, after the password.${admin ? ' <b>Recommended for an admin.</b>' : ''}</p>`);
    parts.push('<div class="inline" style="margin-top:10px"><button class="btn small" data-act="2fa-start">Set up two-step sign-in</button></div>');
  }

  return `<div class="card two-step" style="margin-top:14px" data-two-step>
    <div class="card-head">
      <div class="lead">
        <span class="head-ico amber">${icon('lock')}</span>
        <div><h3 class="set-h">Two-step sign-in</h3>
          <p class="set-line">${settingUp ? 'Protect your account with an authenticator app.' : 'A second code after the password, from an app on your phone.'}</p></div>
      </div>
      <span class="badge ${on ? 'green' : 'grey'}">${on ? 'On for this account' : 'Off'}</span>
    </div>
    ${parts.join('\n')}
  </div>`;
}

/** Reads the account's own two-step state, once per visit to the card. */
/**
 * The channels, read once and repainted from the server after every save.
 *
 * `S.conn` holds the last answer rather than the switch positions: the server
 * generates a key on the first save and returns it exactly once, so the screen
 * has no business guessing what a channel now looks like.
 */
function loadConnections(force) {
  if (S.conn && S.plugins && !force) return;
  // The Plugins keys ride along: one masked list, its own failure line,
  // so a feed outage never hides which services are connected.
  const plugGot = api('/api/ai/keys')
    .then((res) => { S.plugins = res; })
    .catch((e) => { S.plugins = { error: e.message, keys: [] }; });
  api('/api/sales/connections').then((res) => {
    S.conn = res;
    return api('/api/settings/panchang-status').catch(() => null);
  }).then((st) => {
    S.panchangConn = st;
    return plugGot;
  }).then(() => {
    if (S.view === 'settings') render();
  }).catch((e) => {
    S.conn = { error: e.message, channels: [] };
    if (S.view === 'settings') render();
  });
}

function loadTwoStep(force) {
  if (S.twoStep && !force) return;
  api('/api/account/2fa').then((res) => {
    S.twoStep = res;
    if (S.view === 'settings') render();
  }).catch(() => { S.twoStep = { on: false, recovery_left: 0, has_secret: false }; });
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
            <div><h3 class="set-h">What you can do</h3>
              <p class="set-line">Your powers, and anything you have asked an admin for.</p></div>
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
  const saved = (S.d && S.d.settings) || {};
  const d = { ...(saved.dur || {}), ...((draft && draft.dur) || {}) };
  const capVal = Number(draft && draft.cap !== undefined ? draft.cap : saved.cap) || 0;
  const qcDays = Number(d.qc) || 0;
  const dspDays = Number(d.dsp) || 0;
  const desDays = Number(d.des) || 0;
  const aprDays = Number(d.apr) || 0;
  const proDays = Number(d.pro) || 0;
  // The chain: design runs, then approval and procurement run side by side, and
  // the later of the two is what production waits for. Production is not a
  // number of days - it is the tonnage over the plant's capacity - so the card
  // shows it as a rate and a worked example.
  const parallel = Math.max(aprDays, proDays);
  const base = desDays + parallel + qcDays + dspDays;
  const sampleMt = 5;
  const prodDays = capVal > 0 ? Math.max(1, Math.ceil(sampleMt / capVal)) : 0;
  const today = String((S.d && S.d.today) || todayLocal()).slice(0, 10);
  const leave = addWorkingDays(today, Math.max(1, base + prodDays));
  // The plant capacity is a planning number like the rest: drawn for everybody,
  // movable only by the account that may save this tab.
  const dis = cap('settings') ? '' : 'disabled';
  const word = (n) => `${n} working ${n === 1 ? 'day' : 'days'}`;
  return `
    <div class="card set-card sop-card">
      <div class="set-card-top">
        <div><h3 class="set-h">The SOP</h3>
          <p class="set-line">How a date on an order is worked out, in one place.</p></div>
      </div>
      <div class="stage-list sop-list">
        <div class="stage-row"><div class="stage-no">1</div><div>
          <div class="stage-name">Order confirmed</div>
          <div class="stage-meta">Confirmation date entered by Sales</div></div></div>
        <div class="stage-row"><div class="stage-no">2</div><div>
          <div class="stage-name">Design &amp; BOM</div>
          <div class="stage-meta">${word(desDays)} after confirmation</div></div></div>
        <div class="stage-row"><div class="stage-no">3</div><div>
          <div class="stage-name">Drawing approval + procurement</div>
          <div class="stage-meta">Approval ${aprDays}d · procurement ${proDays}d, in parallel</div></div></div>
        <div class="stage-row on"><div class="stage-no">4</div><div>
          <div class="stage-name">Production</div>
          <div class="stage-meta">Starts next working day · ${n1(capVal)} MT/day</div></div></div>
        <div class="stage-row"><div class="stage-no">5</div><div>
          <div class="stage-name">QC inspection</div>
          <div class="stage-meta">${word(qcDays)}</div></div></div>
        <div class="stage-row"><div class="stage-no">6</div><div>
          <div class="stage-name">Packing &amp; dispatch</div>
          <div class="stage-meta">${word(dspDays)}</div></div></div>
      </div>
      <p class="sop-base"><span>${icon('clock')}</span>Base lead time: ${word(base)} + Production</p>
      <div class="sop-plant">
        <label class="ps-num"><input type="number" min="0.1" max="200" step="0.1" data-set="cap"
          value="${esc(capVal)}" ${dis} /><i>MT / day</i></label>
        <span class="set-line" style="margin:0">Plant capacity. A ${sampleMt} MT order is ${word(prodDays)} on the plant.</span>
      </div>
      <p class="sop-leave">Confirmed today, ${sampleMt} MT: <b>dispatch ${leave ? fmt(leave) : '-'}</b></p>
      <p class="set-line" style="margin:6px 0 0">Forecast dispatch = latest of approval/material + production days + QC + dispatch. The buffer compares it with the customer's date.</p>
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
/** Loads a picked picture for the crop card. Rejects with a readable reason. */
function loadPhotoFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(String(file.type || ''))) {
      reject(new Error('Pick a picture - JPG, PNG or WebP'));
      return;
    }
    if (file.size > 12_000_000) {
      reject(new Error('That file is very large. Pick a picture under 12 MB.'));
      return;
    }
    const fail = () => reject(new Error('That picture could not be read - try a JPG, PNG or WebP photo'));
    // The blob URL is the quick way in, but a page policy that will not load
    // blob: images drops it on sight, whatever the picture is - which once
    // made every JPG, PNG and WebP fail with the message below. Reading the
    // same file as a data URL needs no such permission, so a refused blob
    // falls back to that instead of refusing the picture altogether.
    const fromDataUrl = () => {
      const reader = new FileReader();
      reader.onerror = fail;
      reader.onload = () => {
        const img = new Image();
        img.onerror = fail;
        img.onload = () => resolve({ img, url: String(reader.result || '') });
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    };
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fromDataUrl();
    };
    img.onload = () => resolve({ img, url });
    img.src = url;
  });
}

/* ── the photo crop card ──────────────────────────────────────────
 * A picture straight off a phone is a rectangle of whatever the camera
 * saw; a profile face is a square. Rather than silently centre-cropping
 * (which cut heads off and read as "the upload failed"), the person sets
 * the crop themselves: drag the picture inside the square frame, slide to
 * zoom, and Use photo renders exactly that square. The render steps down
 * in size and quality until it fits the server's cap, so a good crop of
 * any size lands - the size check that used to fail noisy photos is gone
 * from the path. Nothing is uploaded until the dialog's Save, as before.
 */
let PHOTO_CROP = null;
function closePhotoCrop() {
  if (!PHOTO_CROP) return;
  PHOTO_CROP.host.remove();
  try { URL.revokeObjectURL(PHOTO_CROP.url); } catch { /* already gone */ }
  PHOTO_CROP = null;
}
function openPhotoCrop({ img, url }, onDone) {
  closePhotoCrop();
  const frame = Math.min(320, Math.max(220, window.innerWidth - 72));
  const nw = img.naturalWidth || img.width || frame;
  const nh = img.naturalHeight || img.height || frame;
  const base = Math.max(frame / nw, frame / nh);
  const state = { zoom: 1, x: 0, y: 0 };
  const scale = () => base * state.zoom;
  const clamp = () => {
    state.x = Math.min(0, Math.max(frame - nw * scale(), state.x));
    state.y = Math.min(0, Math.max(frame - nh * scale(), state.y));
  };
  state.x = (frame - nw * scale()) / 2;
  state.y = (frame - nh * scale()) / 2;
  clamp();

  const host = document.createElement('div');
  host.className = 'photo-crop-backdrop';
  host.innerHTML = `
    <div class="photo-crop" role="dialog" aria-label="Crop photo">
      <div class="photo-crop-head"><b>Set your photo</b><span>Move the picture, zoom to fit the frame.</span></div>
      <div class="photo-crop-frame" style="width:${frame}px;height:${frame}px"><img alt="" draggable="false" /></div>
      <div class="photo-crop-zoom">
        <span aria-hidden="true">−</span>
        <input type="range" min="100" max="320" value="100" step="1" aria-label="Zoom" />
        <span aria-hidden="true">+</span>
      </div>
      <div class="photo-crop-actions">
        <button type="button" class="btn ghost small pc-cancel">Cancel</button>
        <button type="button" class="btn primary small pc-use">Use photo</button>
      </div>
    </div>`;
  document.body.appendChild(host);
  PHOTO_CROP = { host, url };
  const pic = host.querySelector('img');
  pic.src = url;
  const paint = () => {
    clamp();
    pic.style.width = `${nw * scale()}px`;
    pic.style.height = `${nh * scale()}px`;
    pic.style.left = `${state.x}px`;
    pic.style.top = `${state.y}px`;
  };
  paint();

  const frameEl = host.querySelector('.photo-crop-frame');
  frameEl.addEventListener('pointerdown', (ev) => {
    try { frameEl.setPointerCapture(ev.pointerId); } catch { /* already released */ }
    const sx = ev.clientX - state.x, sy = ev.clientY - state.y;
    const mv = (e) => { state.x = e.clientX - sx; state.y = e.clientY - sy; paint(); };
    const up = () => {
      frameEl.removeEventListener('pointermove', mv);
      frameEl.removeEventListener('pointerup', up);
    };
    frameEl.addEventListener('pointermove', mv);
    frameEl.addEventListener('pointerup', up);
    ev.preventDefault();
  });
  const zoom = host.querySelector('input[type="range"]');
  zoom.addEventListener('input', () => {
    // Zoom around the frame's centre, so the picture does not jump away.
    const c = frame / 2;
    const px = (c - state.x) / scale(), py = (c - state.y) / scale();
    state.zoom = Number(zoom.value) / 100;
    state.x = c - px * scale();
    state.y = c - py * scale();
    paint();
  });

  const renderCrop = () => {
    const sc = scale();
    const sx = -state.x / sc, sy = -state.y / sc;
    const sw = frame / sc, sh = frame / sc;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // White first: a transparent PNG becomes a white-backed face, not black.
    for (const [size, q] of [[512, 0.85], [512, 0.7], [384, 0.72], [256, 0.7], [176, 0.65]]) {
      canvas.width = size;
      canvas.height = size;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);
      const out = canvas.toDataURL('image/jpeg', q);
      if (out && out.length <= 115_000) return out;
    }
    return canvas.toDataURL('image/jpeg', 0.6);
  };
  const finish = (keep) => {
    const out = keep ? renderCrop() : null;
    closePhotoCrop();
    if (keep && out) onDone(out);
  };
  host.querySelector('.pc-use').addEventListener('click', () => finish(true));
  host.querySelector('.pc-cancel').addEventListener('click', () => finish(false));
  host.addEventListener('pointerdown', (ev) => { if (ev.target === host) finish(false); });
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
    const rawDigits = String(u.phone).replace(/[^0-9]/g, '');
    const digits = rawDigits.length === 10 ? '91' + rawDigits : rawDigits;
    out.push(`<a class="prof-link wa" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener noreferrer"
      title="WhatsApp ${esc(u.phone)}" aria-label="WhatsApp ${esc(u.name || '')}">${whatsappIcon()}</a>`);
  }
  if (u.instagram) {
    // `@handle`, `handle` or a full profile link - all three end up at the same
    // place, and the title says which one was stored so a wrong profile is easy
    // to spot.
    const raw = String(u.instagram).trim();
    const handle = raw.replace(/^@+/, '');
    const href = asLink(raw, (h) => `https://instagram.com/${h.replace(/^@+/, '')}`);
    out.push(`<a class="prof-link ig" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(/^https?:/i.test(raw) ? raw : '@' + handle + ' on Instagram')}" aria-label="Instagram">${brandIcon('instagram')}</a>`);
  }
  if (u.linkedin) {
    const href = asLink(u.linkedin, (h) => `https://linkedin.com/in/${h.replace(/^\/+/, '')}`);
    out.push(`<a class="prof-link li" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(href)}" aria-label="LinkedIn">${brandIcon('linkedin')}</a>`);
  }
  if (u.email) {
    out.push(`<a class="prof-link mail" href="mailto:${esc(u.email)}" title="${esc(u.email)}"
      aria-label="Email ${esc(u.name || '')}">${gmailIcon()}</a>`);
  }
  if (u.custom_url) {
    const href = asLink(u.custom_url, (h) => `https://${h}`);
    out.push(`<a class="prof-link custom" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="${esc(href)}" aria-label="${esc(u.custom_label || 'Link')}">${icon('link')}</a>`);
  }
  if (u.teams) {
    // A full chat link wins; a work email or a handle opens a chat with them.
    const href = asLink(u.teams, (h) => `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(h)}`);
    out.push(`<a class="prof-link teams" href="${esc(href)}" target="_blank" rel="noopener noreferrer"
      title="Microsoft Teams" aria-label="Teams ${esc(u.name || '')}">${teamsIcon()}</a>`);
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
// A timestamp uses the viewer's local day and time; a date-only value stays a date.
function profileWorkDate(v) {
  if (!v) return 'Not recorded';
  const raw = String(v);
  if (!raw.includes('T')) return fmt(raw);
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${fmt(day)} · ${clockOf(raw)}`;
}
// Only current stored assignments and completions; legacy history is not inferred.
function profileWorkHtml(u, history = [], failed = false, leads = [], assignments = [], offers = []) {
  const sub = String(u.sub), departments = deptListOf(u).map((d) => d.toLowerCase());
  const choices = [
    { stage: 'sal', page: 'page_orders', dept: 'Sales', arrived: () => false },
    { stage: 'des', page: 'page_design', dept: 'Design', arrived: () => true },
    { stage: 'apr', page: 'page_design', dept: 'Design', arrived: (o) => !!(o.a || {}).des },
    { stage: 'mat', page: 'page_purchase', dept: 'Purchase', arrived: (o) => !!(o.a || {}).des },
    { stage: 'pf', page: 'page_production', dept: 'Production', assignedStage: 'ps', arrived: (o) => !!(o.a || {}).mat },
    { stage: 'qc', page: 'page_qc', dept: 'QA / QC', arrived: (o) => !!(o.a || {}).pf },
    { stage: 'dsp', page: 'page_dispatchdesk', dept: 'Dispatch', arrived: (o) => !!(o.a || {}).qc },
  ].filter((x) => cap(x.page) || cap('page_orders'));
  const orders = S.d.orders || [], ongoing = [], completed = [];
  const stageName = (stage) => (((S.d.meta || {}).stages || []).find((x) => x.key === stage) || {}).label || stage;
  const teamHas = (team, fallback) => {
    try { return (JSON.parse(team || '[]') || []).some((p) => String(p.sub) === sub); } catch { return String(fallback || '') === sub; }
  };
  const assignedFor = (orderId, stage, beforeId = Infinity) => {
    const events = assignments.filter((x) => x.orderId === orderId && x.stage === stage && Number(x.id) <= beforeId)
      .sort((a, b) => Number(b.id) - Number(a.id));
    if (!events.length || !teamHas(events[0].afterTeam)) return null;
    for (const event of events) {
      if (!teamHas(event.afterTeam)) break;
      if (!teamHas(event.beforeTeam, event.beforeSub) && String(event.beforeSub || '') !== sub) return event;
    }
    return null;
  };
  const completedAssignmentFor = (orderId, choice, beforeId = Infinity) => {
    const candidates = [assignedFor(orderId, choice.stage, beforeId)];
    if (choice.assignedStage) candidates.push(assignedFor(orderId, choice.assignedStage, beforeId));
    return candidates.filter(Boolean).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
  };
  for (const o of orders) for (const c of choices) {
    const assignmentStage = c.assignedStage && deskPeople(o, c.stage).length === 0 ? c.assignedStage : c.stage;
    const assigned = deskPeople(o, assignmentStage).some((p) => String(p.sub) === sub);
    const doneDate = (o.a || {})[c.stage];
    const by = ((o.verif || {})[c.stage]) || {};
    if (assigned && o.status === 'open' && !doneDate && c.arrived(o)) ongoing.push({ o, stage:c.stage, dept:c.dept, assignment:assignedFor(o.id, assignmentStage), offer:offers.find((x) => x.orderId === o.id && x.stage === assignmentStage) });
    if (doneDate && String(by.sub || '') === sub && (assigned || !deskPeople(o, assignmentStage).length) && !history.some((h) => h.orderId === o.id && h.stage === c.stage && (!h.doneOn || h.doneOn === doneDate))) {
      completed.push({ o, stage:c.stage, dept:c.dept, finished:true, doneOn:doneDate, actor:by.name || '', assignment:null });
    }
  }
  for (const event of history) {
    const o = orders.find((x) => x.id === event.orderId), c = choices.find((x) => x.stage === event.stage);
    if (o && c) completed.push({ o, stage:c.stage, dept:c.dept, finished:true, doneOn:event.doneOn, recordedAt:event.at, actor:event.actor, assignment:completedAssignmentFor(o.id, c, Number(event.id) || Infinity) });
  }
  const salesLeads = cap('page_sales') && (departments.includes('sales') || leads.length > 0);
  const relevant = choices.some((x) => departments.includes(x.dept.toLowerCase())) || ongoing.length || completed.length || salesLeads;
  if (!relevant) return '';
  const dateText = profileWorkDate;
  const field = (label, value) => `<div><span>${esc(label)}</span><b>${esc(value || 'Not recorded')}</b></div>`;
  const orderEntry = (x) => {
    const o = x.o, ass = x.assignment, knownOwner = ((S.d.users || []).find((p) => String(p.sub) === String(o.owner_sub)) || {}).name;
    const rawOwner = String(o.sales_owner || '').trim();
    const owner = knownOwner || (rawOwner && rawOwner !== String(o.owner_sub || '') && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawOwner) ? rawOwner : 'Unassigned');
    const stage = x.stage === 'pf' ? 'Production' : `${x.dept} · ${stageName(x.stage)}`;
    const change = x.stage === 'des' ? designChangeRequest(o) : (((o.apr || {})[x.stage] || {}).state === 'changes' ? (o.apr || {})[x.stage] : null);
    const note = change && change.note || '';
    return `<details class="profile-entry"><summary><span><b>${esc(o.id)}</b><small>${esc(stage)}</small></span><span>${esc(o.customer || 'Customer')}</span><i aria-hidden="true">⌄</i></summary>
      <div class="profile-entry-body"><div class="profile-facts">
      ${ass && ass.offeredAt ? field('Offered by', ass.offeredBy) + field('Offered on', dateText(ass.offeredAt)) : (!ass && x.offer ? field('Last accepted offer by', x.offer.offeredBy) + field('Offer accepted on', dateText(x.offer.acceptedAt)) : '')}${field('Assignment recorded by', ass && ass.actor)}${field('Assigned on', ass && dateText(ass.at))}
      ${x.finished ? field('Completed on', x.doneOn && dateText(x.doneOn)) + field('Recorded by', x.actor) + (x.recordedAt ? field('Recorded at', dateText(x.recordedAt)) : '') : ''}${field('Sales owner', owner)}</div>
      ${note && !x.doneOn ? `<p class="profile-entry-note"><b>Current update</b> ${esc(note)}</p>` : ''}
      <details class="profile-entry-notes" data-profile-notes="order" data-id="${esc(o.id)}"><summary>Notes &amp; updates</summary><div class="profile-entry-timeline">Open to load.</div></details>
      <button type="button" class="profile-view" data-act="profile-order" data-id="${esc(o.id)}">View order <span aria-hidden="true">↗</span></button></div></details>`;
  };
  const leadEntry = (l) => `<details class="profile-entry"><summary><span><b>${esc(l.no)}</b><small>${esc(l.stage === 'won' ? 'Won' : l.stage === 'lost' ? 'Lost' : 'Open enquiry')}</small></span><span>${esc(l.prospect)}</span><i aria-hidden="true">⌄</i></summary>
    <div class="profile-entry-body"><div class="profile-facts">${field('Recorded on', dateText(l.created_at))}${field('Recorded by', l.recorded_by)}${field('Sales owner', u.name || 'Unassigned')}${field('Stage', l.stage_label)}${l.source_label ? field('Source', l.source_label) : ''}${!l.open ? field('Outcome on', l.closed_at && dateText(l.closed_at)) : ''}${l.lost_label ? field('Lost reason', l.lost_label) : ''}</div>
    ${l.lost_note ? `<p class="profile-entry-note"><b>Outcome note</b> ${esc(l.lost_note)}</p>` : ''}
    <details class="profile-entry-notes" data-profile-notes="lead" data-id="${esc(l.id)}"><summary>Notes &amp; updates</summary><div class="profile-entry-timeline">Open to load.</div></details>
    <button type="button" class="profile-view" data-act="profile-lead" data-id="${esc(l.id)}">View enquiry <span aria-hidden="true">↗</span></button></div></details>`;
  const section = (title, list, type, tone) => `<details class="profile-work-list ${tone}"><summary><span>${esc(title)}</span><b>${list.length}</b><svg class="profile-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></summary>
    <div class="profile-work-items">${list.length ? list.map(type === 'order' ? orderEntry : leadEntry).join('') : '<p>Nothing recorded yet.</p>'}</div></details>`;
  return `<section class="profile-work"><div class="profile-work-head"><h4>Work overview</h4><small>Recorded work</small></div>
    <p>${failed ? 'History unavailable. Reopen to retry.' : 'Earlier history may be incomplete.'}</p><div class="profile-work-grid">
    ${choices.length ? section('Ongoing work', ongoing, 'order', 'is-active') + (!failed ? section('Completed work', completed, 'order', 'is-complete') : '') : ''}
    ${salesLeads && !failed ? section('Open enquiries', leads.filter((l) => l.open), 'lead', 'is-enquiries') + section('Won enquiries', leads.filter((l) => l.stage === 'won'), 'lead', 'is-complete') + section('Lost enquiries', leads.filter((l) => l.stage === 'lost'), 'lead', 'is-closed') : ''}</div></section>`;
}
async function loadProfileWork(u) {
  const host = document.querySelector('[data-profile-work]');
  if (!host || host.dataset.profileWork !== String(u.sub)) return;
  try {
    const data = await api(`/api/users/${encodeURIComponent(u.sub)}/profile-work-history`);
    if (host.isConnected && host.dataset.profileWork === String(u.sub)) {
      host.innerHTML = profileWorkHtml(u, data.completions || [], false, data.leads || [], data.assignments || [], data.offers || []);
      host.addEventListener('toggle', async (event) => {
        const target = event.target;
        if (!(target instanceof HTMLDetailsElement) || !target.open || !target.dataset.profileNotes || target.dataset.loaded) return;
        const box = target.querySelector('.profile-entry-timeline');
        if (!box) return;
        target.dataset.loaded = 'loading'; box.textContent = 'Loading...';
        try {
          const type = target.dataset.profileNotes, id = encodeURIComponent(target.dataset.id);
          const result = await api(type === 'order' ? `/api/orders/${id}/notes` : `/api/leads/${id}`);
          const entries = type === 'order' ? result.notes || [] : result.touches || [];
          entries.sort((a, b) => String(a.created_at || a.at || '').localeCompare(String(b.created_at || b.at || '')));
          if (!target.isConnected) return;
          box.innerHTML = entries.length ? entries.map((entry) => {
            const at = entry.created_at || entry.at, name = entry.author_name || entry.by_name || '';
            const body = entry.body || entry.note || entry.stage || entry.kind || '';
            return `<div class="profile-timeline-item"><small>${esc(at ? profileWorkDate(at) : '')}${name ? ` · ${esc(name)}` : ''}</small><p>${esc(body)}</p></div>`;
          }).join('') : '<p>No recorded updates.</p>';
          target.dataset.loaded = 'yes';
        } catch {
          if (!target.isConnected) return;
          box.textContent = 'Could not load updates. Close and reopen to retry.'; delete target.dataset.loaded;
        }
      }, true);
    }
  } catch {
    if (host.isConnected && host.dataset.profileWork === String(u.sub)) host.innerHTML = profileWorkHtml(u, [], true);
  }
}

function usageTime(seconds) {
  const total = Math.floor(Math.max(0, Number(seconds) || 0));
  return `${Math.floor(total / 3600)} hr ${Math.floor(total / 60) % 60} min ${total % 60} sec`;
}
async function loadProfileActivity(sub) {
  const host = document.querySelector('[data-profile-activity]');
  if (!host || host.dataset.profileActivity !== String(sub)) return;
  try {
    const data = await api(`/api/users/${encodeURIComponent(sub)}/profile-activity`);
    if (!host.isConnected || host.dataset.profileActivity !== String(sub)) return;
    const today = (data.days || []).find((d) => d.day === data.today);
    // Keep the details and its focused summary in the DOM while refreshing.
    // A focused history must not freeze the displayed number indefinitely.
    if (!host.querySelector('[data-usage-value]')) {
      host.innerHTML = `<div class="usage-today"><span><small>ACTIVE TIME · TODAY</small><b data-usage-value></b></span><span class="usage-pulse" aria-hidden="true">◷</span></div>
        <details><summary>Usage history</summary><div data-usage-history></div></details>`;
    }
    host.querySelector('[data-usage-value]').textContent = today ? usageTime(today.seconds) : 'No time recorded today';
    host.querySelector('[data-usage-history]').innerHTML = `${(data.days || []).length ? `<p><span>Total</span><b>${esc(usageTime(data.totalSeconds))}</b></p>${data.days.map((d) => `<p><span>${esc(fmt(d.day))}</span><b>${esc(usageTime(d.seconds))}</b></p>`).join('')}` : '<p>No usage recorded yet.</p>'}
      <small>Visible and focused · pauses after 2 min idle · older time is estimated.</small>`;
    const card = host.closest('.prof2');
    const first = card && card.querySelector('[data-profile-first]');
    const last = card && card.querySelector('[data-profile-last]');
    if (first) first.textContent = data.firstSignIn ? stampLong(data.firstSignIn) : 'never';
    if (last) last.textContent = `Last sign-in ${data.lastSignIn ? stampLong(data.lastSignIn) : 'never'}`;
  } catch (e) {
    if (!host.isConnected) return;
    host.textContent = 'Could not load private activity. Close and reopen to try again.';
    const card = host.closest('.prof2');
    for (const el of card ? card.querySelectorAll('[data-profile-first], [data-profile-last]') : []) el.textContent = 'Unavailable';
  }
}

/**
 * What changed on this profile, for the card itself.
 *
 * The same edits Activity holds, read where a name is looked at: who changed
 * which field, and when - so a number that looks wrong has a history instead
 * of an argument. Self, an admin, or whoever holds the Users tick.
 */
async function loadProfileChanges(sub) {
  const host = document.querySelector('[data-profile-changes]');
  if (!host || host.dataset.profileChanges !== String(sub)) return;
  try {
    const data = await api(`/api/users/${encodeURIComponent(sub)}/changes`);
    if (!host.isConnected || host.dataset.profileChanges !== String(sub)) return;
    const rows = data.changes || [];
    host.innerHTML = rows.length
      ? `<details><summary>Change history</summary><div class="profile-changes-list">${rows.map((r) => `
          <p><span>${esc(stampLong(r.at))}</span><b>${esc(r.detail || r.action || '')}</b></p>`).join('')}</div></details>`
      : '<p class="sub-line">No profile edits recorded yet.</p>';
  } catch {
    if (host.isConnected && host.dataset.profileChanges === String(sub)) {
      host.innerHTML = '<p class="sub-line">Change history unavailable.</p>';
    }
  }
}

function personCardModal(u) {
  const canManage = cap('users');
  const me = S.d.me || {};
  const isMe = String(u.sub) === String(me.sub);
  const canEdit = canManage || isMe;
  const canActivity = cap('profile_activity');
  // The change history reads where a name is looked at: self, an admin, or
  // whoever holds the Users tick - the same three the Worker allows.
  const canSeeChanges = isMe || canManage || FULL_ROLES.includes(me.role);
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
  ];
  // Department first, then role - the order the card reads in.
  // "Welcome pending" belongs on this line with the rest of the facts about the
  // account: a person whose mail never arrived looks identical to one who was
  // told, until somebody opens the log.
  const meta = [profileDeptTagsOf(u), esc(roleLabel(u.role)), u.active ? '' : 'Disabled',
    u.welcome_pending && u.email && u.active ? 'welcome mail pending' : '']
    .filter(Boolean).join(' · ');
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
          ${canActivity ? '<div class="prof2-last" data-profile-last>Loading sign-in...</div>' : ''}
        </div>
        <div class="prof2-tools">
          <button type="button" class="prof2-like" data-act="like-person" data-id="${esc(u.sub)}"
            aria-pressed="false" aria-label="Like this profile" title="Like">
            ${heart}<b data-like-count hidden></b>
          </button>
          ${canEdit ? `<button type="button" class="prof2-edit" data-act="edit-person" data-sub="${esc(u.sub)}" title="Edit profile" aria-label="Edit profile">${icon('pencil')}</button>` : ''}
        </div>
      </div>
      ${canActivity ? `<div class="profile-usage" data-profile-activity="${esc(u.sub)}">Loading active usage...</div>` : ''}
      ${personLinks(u)}
      <div class="prof-rows prof2-fields">${rows.join('')}${canActivity ? '<div class="prof-row"><span>First sign-in</span><b data-profile-first>Loading...</b></div>' : ''}</div>
      <div data-profile-work="${esc(u.sub)}">${['page_sales', 'page_orders', 'page_design', 'page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk'].some(cap) ? '<p class="profile-loading">Loading work overview...</p>' : ''}</div>
      ${canSeeChanges ? `<div class="profile-usage" data-profile-changes="${esc(u.sub)}">Loading changes...</div>` : ''}
      ${canManage ? `<div class="prof2-actions"><strong>Account actions</strong>
        ${u.email && u.active ? `<button type="button" class="btn ghost" data-act="welcome-person" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Send welcome</button>` : ''}
        <button type="button" class="btn ghost" data-act="reset-password" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Reset password</button>
        ${isMe ? '' : `<button type="button" class="btn delete" data-act="delete-person" data-id="${esc(u.sub)}" data-name="${esc(u.name || u.email || '')}">Delete this User</button>`}
      </div>` : ''}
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
  if (canActivity) {
    void loadProfileActivity(u.sub);
    const activityHost = document.querySelector('[data-profile-activity]');
    const refreshActivity = () => {
      if (!activityHost || !activityHost.isConnected) return;
      void loadProfileActivity(u.sub);
      setTimeout(refreshActivity, 15000);
    };
    setTimeout(refreshActivity, 15000);
  }
  if (canSeeChanges) void loadProfileChanges(u.sub);
  if (['page_sales', 'page_orders', 'page_design', 'page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk'].some(cap)) void loadProfileWork(u);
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

/** The Edit-profile preview face wears the colour being picked (no photo, no tint). */
function tintPhotoPreview(override) {
  const prev = document.querySelector('#photoPreview .avatar');
  if (!prev || prev.classList.contains('ava-img')) return;
  const custom = avaColorOf({ ava_color: override || S.avaColorDraft });
  if (custom) {
    prev.style.background = `linear-gradient(180deg, color-mix(in srgb, ${custom} 82%, white), color-mix(in srgb, ${custom} 88%, black))`;
    prev.style.color = inkForHex(custom);
  } else {
    // Auto follows the name in the form - whoever's face this card is editing,
    // and even as the name is being retyped - not always the signed-in user.
    const me = (S.d && S.d.me) || {};
    const nameField = document.querySelector('#modalForm [name="name"]');
    const hue = avaHueOf({
      name: nameField ? nameField.value : me.name,
      email: me.email,
      ava_hue: S.avaHueDraft,
    });
    prev.style.background = `linear-gradient(180deg, hsl(${hue} 78% 52%), hsl(${hue} 72% 42%))`;
    prev.style.color = '#fff';
  }
  prev.style.border = '0';
}

/**
 * The label beside the + circle: the picked code, or Auto. The circle itself
 * is never repainted - it stays rainbow, the way in, whatever colour is
 * chosen; the choice shows on the face beside it, not on the button.
 */
function paintAvaSwatches() {
  const custom = avaColorOf({ ava_color: S.avaColorDraft });
  const hexEl = document.getElementById('avaColorHex');
  if (hexEl) hexEl.textContent = custom ? custom.toUpperCase() : 'Auto';
  // The quick accent dots carry the ring when one of them is the colour in
  // force; the rainbow + never does - it stays the way into the picker.
  document.querySelectorAll('.ep-preset').forEach((b) => {
    b.classList.toggle('is-on', !!custom && String(b.dataset.color || '').toLowerCase() === custom.toLowerCase());
  });
}

/* ── the profile-colour picker card ───────────────────────────────
 * A small card of their own, in the Photoshop shape: a colour square to move
 * around in, a hue strip under it, the code box, and Auto / Cancel / OK. The
 * preview face follows while it is open, but nothing is saved until OK - and
 * even then only as the draft the dialog's Save writes to the account.
 *
 * The card does not vanish at a stray tap and it does not sit where the app
 * puts it: it can be dragged by its head anywhere on the screen, and where
 * it is left is remembered, so it opens in the same place next time.
 */
let AVA_PICK = null;
function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  // One decimal, not whole numbers: a typed code must come back as itself,
  // and whole-degree rounding drifts a channel or two on the way back.
  return { h: Math.round(h * 10) / 10, s: Math.round(s * 1000) / 10, l: Math.round(l * 1000) / 10 };
}
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}
function paintAvaPicker() {
  if (!AVA_PICK) return;
  const { h, s, l, hex } = AVA_PICK;
  const square = document.querySelector('.ava-square');
  const dot = document.querySelector('.ava-dot');
  const hueDot = document.querySelector('.ava-hue-dot');
  const prev = document.querySelector('.ava-preview');
  const hexIn = document.querySelector('.ava-hexin');
  if (square) square.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h} 100% 50%))`;
  if (dot) { dot.style.left = `${s}%`; dot.style.top = `${100 - l}%`; }
  if (hueDot) hueDot.style.left = `${(h / 360) * 100}%`;
  if (prev) prev.style.background = hex;
  if (hexIn && document.activeElement !== hexIn) hexIn.value = hex.toUpperCase();
  tintPhotoPreview(hex);
}
function closeAvaPicker() {
  if (!AVA_PICK) return;
  const el = document.querySelector('.ava-picker');
  if (el) el.remove();
  AVA_PICK = null;
  tintPhotoPreview();
}
function openAvaPicker() {
  if (AVA_PICK) { paintAvaPicker(); return; }
  const me = (S.d && S.d.me) || {};
  const cur = avaColorOf({ ava_color: S.avaColorDraft });
  const start = cur ? hexToHsl(cur) : { h: avaHueOf({ ...me, ava_hue: S.avaHueDraft }), s: 78, l: 47 };
  AVA_PICK = { ...start, hex: cur || hslToHex(start.h, start.s, start.l) };
  const el = document.createElement('div');
  el.className = 'ava-picker';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Pick a colour');
  el.innerHTML = `
    <div class="ava-picker-head"><b>Pick a colour</b><button type="button" class="ava-picker-x" aria-label="Close">&times;</button></div>
    <div class="ava-square"><span class="ava-dot"></span></div>
    <div class="ava-huebar"><span class="ava-hue-dot"></span></div>
    <div class="ava-picker-row">
      <span class="ava-preview" aria-hidden="true"></span>
      <input class="ava-hexin" spellcheck="false" autocomplete="off" aria-label="Colour code" />
    </div>
    <div class="ava-picker-actions">
      <button type="button" class="btn ghost small ava-auto">Auto</button>
      <span class="ava-spacer"></span>
      <button type="button" class="btn small ava-cancel">Cancel</button>
      <button type="button" class="btn primary small ava-ok">OK</button>
    </div>`;
  document.body.appendChild(el);
  // Where it was left last time, else the middle of the screen - clamped so
  // a remembered spot can never strand it off a smaller window.
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem('ars-ava-picker-pos') || 'null'); } catch { pos = null; }
  const w = el.offsetWidth || 292, hh = el.offsetHeight || 340;
  const clampX = (x) => Math.min(Math.max(x, 4), Math.max(4, window.innerWidth - w - 4));
  const clampY = (y) => Math.min(Math.max(y, 4), Math.max(4, window.innerHeight - hh - 4));
  el.style.left = `${pos && isFinite(pos.x) ? clampX(pos.x) : clampX((window.innerWidth - w) / 2)}px`;
  el.style.top = `${pos && isFinite(pos.y) ? clampY(pos.y) : clampY((window.innerHeight - hh) / 2)}px`;

  // Dragging on a surface: press, move (captured, so fast moves keep hold),
  // release. Works for a finger as well as a mouse.
  const dragSurface = (node, move) => {
    if (!node) return;
    node.addEventListener('pointerdown', (ev) => {
      const go = (e) => {
        const r = node.getBoundingClientRect();
        if (r.width && r.height) move(e, r);
      };
      go(ev);
      try { node.setPointerCapture(ev.pointerId); } catch { /* already released */ }
      const mv = (e) => go(e);
      const up = () => {
        node.removeEventListener('pointermove', mv);
        node.removeEventListener('pointerup', up);
      };
      node.addEventListener('pointermove', mv);
      node.addEventListener('pointerup', up);
      ev.preventDefault();
    });
  };
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  dragSurface(el.querySelector('.ava-square'), (e, r) => {
    AVA_PICK.s = Math.round(clamp01((e.clientX - r.left) / r.width) * 100);
    AVA_PICK.l = Math.round(100 - clamp01((e.clientY - r.top) / r.height) * 100);
    AVA_PICK.hex = hslToHex(AVA_PICK.h, AVA_PICK.s, AVA_PICK.l);
    paintAvaPicker();
  });
  dragSurface(el.querySelector('.ava-huebar'), (e, r) => {
    AVA_PICK.h = Math.round(clamp01((e.clientX - r.left) / r.width) * 360) % 360;
    AVA_PICK.hex = hslToHex(AVA_PICK.h, AVA_PICK.s, AVA_PICK.l);
    paintAvaPicker();
  });

  // The head drags the whole card; where it lands is where it stays next time.
  const head = el.querySelector('.ava-picker-head');
  head.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('.ava-picker-x')) return;
    const r = el.getBoundingClientRect();
    const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
    try { head.setPointerCapture(ev.pointerId); } catch { /* already released */ }
    const mv = (e) => {
      el.style.left = `${Math.min(Math.max(e.clientX - dx, 4), Math.max(4, window.innerWidth - el.offsetWidth - 4))}px`;
      el.style.top = `${Math.min(Math.max(e.clientY - dy, 4), Math.max(4, window.innerHeight - 56))}px`;
    };
    const up = () => {
      head.removeEventListener('pointermove', mv);
      head.removeEventListener('pointerup', up);
      try {
        localStorage.setItem('ars-ava-picker-pos', JSON.stringify({
          x: parseFloat(el.style.left) || 4,
          y: parseFloat(el.style.top) || 4,
        }));
      } catch { /* private window - the card still moves this once */ }
    };
    head.addEventListener('pointermove', mv);
    head.addEventListener('pointerup', up);
    ev.preventDefault();
  });

  const hexIn = el.querySelector('.ava-hexin');
  hexIn.addEventListener('change', () => {
    const v = hexIn.value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(v)) {
      // The code as typed stands as the colour; h/s/l only place the dots.
      const { h, s, l } = hexToHsl(`#${v.toLowerCase()}`);
      AVA_PICK = { h, s, l, hex: `#${v.toLowerCase()}` };
      paintAvaPicker();
    } else {
      hexIn.value = AVA_PICK.hex.toUpperCase();
    }
  });
  el.querySelector('.ava-ok').addEventListener('click', () => {
    S.avaColorDraft = AVA_PICK.hex;
    S.avaHueDraft = null;
    paintAvaSwatches();
    closeAvaPicker();
  });
  el.querySelector('.ava-auto').addEventListener('click', () => {
    S.avaColorDraft = null;
    S.avaHueDraft = null;
    paintAvaSwatches();
    closeAvaPicker();
  });
  el.querySelector('.ava-cancel').addEventListener('click', () => closeAvaPicker());
  el.querySelector('.ava-picker-x').addEventListener('click', () => closeAvaPicker());
  paintAvaPicker();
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
  // The initials-face colour being picked: a hue, or null for "auto" (the
  // colour the name picks), plus a full colour of their own when the picker
  // was used - that one outranks the hue. Like the photo, nothing saves yet.
  S.avaHueDraft = (u.ava_hue === null || u.ava_hue === undefined || u.ava_hue === '') ? null : Number(u.ava_hue);
  S.avaColorDraft = avaColorOf(u);

  // The face band at the top of the card: the preview face with the camera
  // badge and the small Remove link under it (your own face only - an admin
  // editing somebody else does not change their picture here), and the
  // colour picker entry beside them.
  const photoInput = isMe
    ? `<input type="file" id="photoInput" data-photo-input accept="image/png,image/jpeg,image/webp" hidden />`
    : '';

  // Card accent: a few quick colours, then the rainbow + - the way into the
  // full picker card, where any colour can be picked. The + itself never
  // takes the picked colour; it stays rainbow while the face wears the
  // choice. Until one is picked the face keeps the colour the name gives it
  // ("Auto" in the label); the picker's Auto button is the way back.
  const accentPresets = ['#E8912D', '#222222', '#17B978', '#D64550'];
  const faceBand = `<div class="ep-face">
      <div class="ep-selfcol">
        <div class="ep-ava-wrap">
          <span class="photo-preview ep-ava" id="photoPreview">${avatarFor(u, 'avatar lg')}</span>
          ${isMe ? `<button type="button" class="ep-cam" data-act="pick-photo" aria-label="Upload photo" title="Upload photo">${icon('camera')}</button>` : ''}
        </div>
        ${isMe ? `<button type="button" class="ep-remove" data-act="clear-photo" ${u.photo_at ? '' : 'hidden'}>Remove</button>` : ''}
      </div>
      ${photoInput}
      ${isMe ? '<div class="ep-div" aria-hidden="true"></div>' : ''}
      <div class="ava-pick ep-accent"><span class="ep-label">Card accent</span>
        <div class="ava-nowrow ep-accent-row">
          ${accentPresets.map((c) => `<button type="button" class="ava-sw ep-preset${S.avaColorDraft && S.avaColorDraft.toLowerCase() === c.toLowerCase() ? ' is-on' : ''}" data-act="ava-preset" data-color="${c}" style="background:${c}" aria-label="Card accent ${c}" title="Card accent ${c}"></button>`).join('')}
          <button type="button" class="ava-sw ava-custom-pick" data-act="ava-custom-open" title="Pick your own colour" aria-label="Pick your own colour" aria-haspopup="dialog">+</button>
          <span class="ava-nowtxt"><b class="ava-hex" id="avaColorHex">${S.avaColorDraft ? esc(S.avaColorDraft.toUpperCase()) : 'Auto'}</b></span>
        </div>
      </div>
    </div>`;

  modal({
    title: 'Edit profile',
    sub: isMe ? 'Manage how your profile card appears across your workspace.' : `What the card for ${u.name || u.email || 'this person'} shows.`,
    wide: true,
    closeX: true,
    className: 'edit-profile',
    footNote: 'Handles automatically convert into clickable links.',
    body: `
      ${faceBand}
      <div class="ep-sec">Basic details</div>
      <div class="form-grid ep-fields">
        <label class="field"><span>Full name</span>
          <input name="name" value="${esc(u.name || '')}" maxlength="80" required autofocus /></label>
        ${canManage && !isMe
          ? `<label class="field"><span>Login email</span>
              <input name="email" type="email" value="${esc(u.email || '')}" maxlength="120" required /></label>`
          : `<label class="field"><span>Login email</span>
              <span class="ep-input-wrap"><input name="email" type="email" value="${esc(u.email || '')}" readonly disabled /><span class="ep-lock-ico">${icon('lock')}</span></span></label>`}
        <label class="field"><span>Contact number</span>
          <input name="phone" type="tel" value="${esc(u.phone || '')}" maxlength="30" placeholder="+91 98765 43210" /></label>
        <div class="field"><span>Workspace role</span>
          <div class="ep-role-box"><b>${esc(roleLabel(u.role))}</b><i>Managed</i></div></div>
      </div>
      <div class="ep-sec">Social &amp; work links</div>
      <div class="form-grid ep-fields ep-social">
        <label class="field"><span>LinkedIn</span>
          <span class="ep-input-wrap"><span class="ep-field-ico">${brandIcon('linkedin')}</span><input name="linkedin" value="${esc(u.linkedin || '')}" maxlength="200" placeholder="in/handle or profile URL" /></span></label>
        <label class="field"><span>Microsoft Teams</span>
          <span class="ep-input-wrap"><span class="ep-field-ico">${teamsIcon()}</span><input name="teams" value="${esc(u.teams || '')}" maxlength="200" placeholder="Work email or chat link" /></span></label>
        <label class="field"><span>Instagram</span>
          <span class="ep-input-wrap"><span class="ep-field-ico">${brandIcon('instagram')}</span><input name="instagram" value="${esc(u.instagram || '')}" maxlength="120" placeholder="@handle or profile URL" /></span></label>
        <div class="field ep-custom"><span>Custom link</span>
          <div class="ep-custom-row">
            <span class="ep-field-ico">${icon('portfolio')}</span>
            <input name="custom_label" value="${esc(u.custom_label || '')}" maxlength="40" placeholder="Portfolio" aria-label="Custom link label" />
            <input name="custom_url" value="${esc(u.custom_url || '')}" maxlength="300" placeholder="arssolartech.in/portfolio" aria-label="Custom link address" />
          </div></div>
      </div>
      ${canManage && !isMe ? '<p class="sub-line ep-note">Role and department are set in <a href="#/users">Users &amp; roles</a>.</p>' : ''}`,
    submit: 'Save changes',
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
      body.ava_hue = S.avaColorDraft ? null : S.avaHueDraft;
      body.ava_color = S.avaColorDraft;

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
  // The preview face opens already wearing the colour that is saved (or the
  // one being picked), so the dialog and the screen foot agree from the start.
  tintPhotoPreview();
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
  if (p.phone) links.push(`<a class="prof-link wa" href="https://wa.me/${esc(String(p.phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener noreferrer" title="WhatsApp ${esc(p.phone)}" aria-label="WhatsApp">${whatsappIcon()}</a>`);
  if (p.email) links.push(`<a class="prof-link mail" href="mailto:${esc(p.email)}" title="${esc(p.email)}" aria-label="Email">${gmailIcon()}</a>`);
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
      <div class="card set-card">
        <div class="set-card-top">
          <div>
            <h3 class="set-h">People</h3>
            <p class="set-line">${people} ${people === 1 ? 'person' : 'people'} in ${deptsWithPeople.size} ${deptsWithPeople.size === 1 ? 'department' : 'departments'} · ${accounts} with an account${contacts ? `, ${contacts} contact${contacts === 1 ? '' : 's'}` : ''}</p>
          </div>
          <a class="btn small" href="#/users">Users &amp; roles</a>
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
        <p class="set-line" style="margin:12px 18px 16px">Open anyone for their details. Roles and passwords are set in <a href="#/users">Users &amp; roles</a>.</p>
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
    <div class="set-col">
      <div class="card set-card">
        <h3 class="set-h">Letterhead</h3>
        <p class="set-line">Every invoice and challan prints this.</p>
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
            </select>
            <small class="set-line">Same state as the customer: CGST + SGST. Different: IGST.</small></label>
          ${field('PIN', 'co_pincode', c.pincode, 'text', `maxlength="6" inputmode="numeric" ${ro}`)}
        </div>
        <label class="field" style="margin-top:10px"><span>Address</span>
          <textarea name="co_address" rows="3" ${ro} placeholder="Plot / gat no, street, area">${esc(c.address || '')}</textarea></label>
        <p class="set-line" style="margin-top:10px">A GSTIN must be 15 characters; anything else is left blank rather than printed.</p>
      </div>

      <div class="card set-card">
        <h3 class="set-h">Bank &amp; terms</h3>
        <p class="set-line">What every invoice carries under the items. Printed when filled.</p>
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
        <p class="set-line" style="margin-top:10px">One document can override any of these lines without changing the standing ones.</p>
      </div>

      <div class="card set-card">
        <div class="set-card-top">
          <div>
            <h3 class="set-h">Sending</h3>
            <p class="set-line">How a customer's copy of an invoice appears in their inbox.</p>
          </div>
          <span class="badge ${mailsReady ? 'green' : 'grey'}">${mailsReady ? 'Mail ready' : 'No mail key yet'}</span>
        </div>
        <div class="form-grid">
          ${field('Sender name', 'co_from_name', c.sendFromName, 'text', `placeholder="${esc(c.name || 'ARS Solartech')}" ${ro}`)}
          ${field('Sender address', 'co_from_email', c.sendFromEmail, 'email', `placeholder="accounts@yourdomain" ${ro}`)}
          ${field('Reply-to', 'co_reply_to', c.sendReplyTo, 'email', `placeholder="where a reply should land" ${ro}`)}
        </div>
        <p class="set-line" style="margin-top:10px">The sending address must sit on a domain the mail provider has verified; until then mail goes from the alerts address.</p>
      </div>
    </div>
  </div>
  <div class="set-savebar">
    <span class="set-savebar-note">One save: the letterhead, the bank lines and the sending address.</span>
    <div class="inline">
      ${canEdit ? '<button class="btn primary" data-act="save-company">Save documents</button>'
        : '<span class="sub-line">Read-only: an admin holds this tab.</span>'}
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

/* ── the settings page ─────────────────────────────────────── */
/**
 * Settings: one profile card, then one tab per subject.
 *
 * The page it replaces was nineteen cards and a hundred and thirty-seven
 * controls on one screen, and the first thing anybody did with it was scroll
 * past it looking for the one number they came for. A settings page is read,
 * not studied, so it is now a strip of subjects - Planning, Mail, Team,
 * Activity - with the workspace tools behind two more that only a few accounts
 * can open at all.
 *
 * Two rules hold the whole page together and both are drawn here:
 *
 * 1. Read-only is drawn as a disabled field with a lock beside the section. No
 *    sentence explains who holds it, because a page that keeps saying "an admin
 *    holds this" reads like an argument with the person looking at it. The word
 *    "Administration" appears only where it is a real place in the app.
 * 2. A save sends only the keys its own tab owns. Planning saves the calendar,
 *    Mail saves the mail, and neither can put back a number the other one just
 *    changed - the Worker holds the same rule for every absent key.
 */

/** The one card every account gets, on the top of every tab. */
function settingsProfileCard() {
  const me = S.d.me || {};
  const st = S.twoStep || {};
  const two = !!st.on;
  const facts = [roleLabel(me.role), deptLineOf(me)].filter(Boolean).join(' · ');
  return `<div class="card me-card set-me">
    <div class="me-top">
      ${avatarFor(me, 'avatar lg')}
      <div class="me-id">
        <h3 class="set-h">${esc(me.name || me.email || 'Signed in')}</h3>
        <p class="set-line">${esc(facts)}${me.email ? ` · ${esc(me.email)}` : ''}</p>
      </div>
      <button type="button" class="sec-chip${two ? ' is-on' : ''}" data-act="${two ? '2fa-off' : '2fa-start'}"
        title="${two ? 'Two-step is on for this account' : 'Add a six-digit code at sign-in'}">
        ${icon('lock')}<span>Two-step${two ? ' on' : ''}</span></button>
    </div>
    <div class="me-actions">
      <button class="btn small" data-act="my-profile">View profile</button>
      <button class="btn ghost small" data-act="edit-profile">Edit profile</button>
      <button class="btn ghost small" data-act="change-my-password">Change password</button>
      ${canPage('sessions') ? '<a class="btn ghost small" href="#/sessions">My devices</a>' : ''}
    </div>
  </div>`;
}

/** The setup or shut-down steps, drawn only when there is something to do. */
function twoStepOpen() {
  const st = S.twoStep || {};
  return !!((st.has_secret && !st.on) || S.twoStepOff || (S.twoStepRecovery || []).length);
}

/** The one mark that means "not yours to move". Nothing else is written. */
function lockChip() {
  return `<button type="button" class="lock-chip" data-act="locked" title="Administration locked">
    ${icon('lock')}<span>Administration</span></button>`;
}

/* The card asks one question - how often is the floor chased - and the honest
 * answers are five, not a number box in hours. `auto` is the app's own ladder:
 * daily on the first day late, twice a day from the second, every six hours
 * from the fifth. `never` means no chase mail at all, and the dashboard still
 * shows the step red. */
const CHASE_MODES = [
  ['auto', 'Auto'],
  ['never', 'Never'],
  ['daily', 'Once a day'],
  ['twice', 'Twice a day'],
  ['custom', 'Custom'],
];
const CHASE_HOURS = { auto: 24, never: 0, daily: 24, twice: 12 };

function chaseOf(row) {
  const c = String((row || {}).chase || '');
  if (CHASE_MODES.some(([id]) => id === c)) return c;
  // A row saved before this card asked the question is read from the cadence
  // it already carries, so an upgrade never changes how a floor is chased.
  const h = Number((row || {}).mailEvery) || 24;
  if (h === 12) return 'twice';
  if (h >= 24) return 'daily';
  return 'custom';
}

function chasePick(key, row, dis) {
  const mode = chaseOf(row);
  const cells = CHASE_MODES.map(([id, label]) =>
    `<option value="${id}"${id === mode ? ' selected' : ''}>${label}</option>`).join('');
  const days = Number(row && row.days) || 0;
  const hours = Number(row && row.mailEvery) || 24;
  return `<span class="ps-remind">
    <select class="ps-sel" data-chase="${esc(key)}" ${dis} aria-label="How often this step is chased">
      ${cells}
    </select>
    <span class="ps-custom"${mode === 'custom' ? '' : ' hidden'}>
      <input type="number" min="0" max="60" step="1" data-sla="${esc(key)}:days" value="${esc(days)}" ${dis} aria-label="Days late before the chase starts" />
      <i>days late,</i>
      <i>every</i>
      <input type="number" min="1" max="168" step="1" data-sla="${esc(key)}:hours" value="${esc(hours)}" ${dis} aria-label="Hours between chases" />
      <i>hours</i>
    </span>
  </span>`;
}

/**
 * Planning: the numbers on the left, the chain they produce on the right.
 *
 * One row per step. `Days` is the lead time - how long that step takes - and
 * the two production steps have none of their own: they are MT divided by the
 * plant's capacity, which is why capacity sits in the right-hand card as one
 * line rather than as a card of its own. `Reminder` is the five-answer card.
 *
 * There is no "late after" column any more: a step is late the moment its date
 * is behind us, which is what the shop means by late. A custom chase can still
 * ask for a grace, and that is the only place the number appears.
 */
const PLAN_DUR = {
  des: ['dur_des', 'Design & BOM', 'Design'],
  apr: ['dur_apr', 'Drawing approval', 'Design'],
  mat: ['dur_pro', 'Material procurement', 'Purchase'],
  qc: ['dur_qc', 'QC inspection', 'QA / QC'],
  dsp: ['dur_dsp', 'Packing & dispatch', 'Dispatch'],
};

let holCalMonth = '';
let holCalSel = '';
function holCalPad(n) { return String(n).padStart(2, '0'); }
function holCalShift(n) {
  const today = S.d.today || todayLocal();
  const [y, m] = (holCalMonth || today.slice(0, 7)).split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  holCalMonth = `${d.getFullYear()}-${holCalPad(d.getMonth() + 1)}`;
}
function holPanchangHtml(res) {
  const day = (res && (res.day || res.data || res)) || {};
  const limb = (v) => {
    if (!v) return '';
    if (typeof v === 'string') return v;
    const base = String(v.name || '');
    const extra = v.paksha ? ` (${v.paksha})` : v.pada ? ` pada ${v.pada}` : '';
    return base ? `${base}${extra}` : '';
  };
  const lists = [res && res.periods, day.periods, res && res.dayPeriods, res && res.data && res.data.periods];
  let items = [];
  for (const l of lists) {
    if (Array.isArray(l)) items = items.concat(l);
    else if (l && typeof l === 'object') {
      for (const k of Object.keys(l)) {
        const v = l[k];
        if (v && typeof v === 'object') items.push({ name: k, ...v });
      }
    }
  }
  const find = (re) => items.find((x) => re.test(String(x.name || x.kind || x.label || '')));
  const tm = (v) => {
    if (!v) return '';
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
    const m = String(v).match(/(\d{1,2}:\d{2})/);
    return m ? m[1] : String(v);
  };
  const range = (it) => (it ? `${tm(it.start || it.from || it.begin)} - ${tm(it.end || it.to || it.until)}` : '');
  const parts = [];
  const tithi = limb(day.tithi);
  const nak = limb(day.nakshatra);
  if (tithi) parts.push(`Tithi: ${tithi}`);
  if (nak) parts.push(`Nakshatra: ${nak}`);
  const rahu = range(find(/rahu/i));
  if (rahu) parts.push(`Rahu Kaal: ${rahu}`);
  const abhi = range(find(/abhijit/i));
  if (abhi) parts.push(`Abhijit: ${abhi}`);
  if (!parts.length) return 'Panchang details are not in this response yet.';
  return esc(parts.join(' \u00b7 '));
}
async function holLoadPanchang(dateStr) {
  const box = $('#holPanchang');
  if (!box || !dateStr) return;
  box.textContent = 'Loading panchang...';
  try {
    const res = await api(`/api/settings/panchang?date=${encodeURIComponent(dateStr)}`);
    box.innerHTML = holPanchangHtml(res);
  } catch (e) {
    box.textContent = 'Panchang is not connected yet. Add the free Shubh key on the server and it will appear here.';
  }
}
function holCalHtml(s, dis) {
  const today = S.d.today || todayLocal();
  maybeFetchHolPrompt();
  if (!holCalMonth) holCalMonth = today.slice(0, 7);
  if (!holCalSel) holCalSel = today;
  const [yy, mm] = holCalMonth.split('-').map(Number);
  const months = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const firstDow = (new Date(yy, mm - 1, 1).getDay() + 6) % 7;
  const daysIn = new Date(yy, mm, 0).getDate();
  const added = new Set(s.holidays || []);
  const dismissed = new Set(holDismissedDates());
  const cache = new Map();
  for (const h of holCacheItems()) {
    if (h && h.date) cache.set(h.date, String(h.name || ''));
  }
  const offDays = new Set(s.off || []);
  const prevY = mm === 1 ? yy - 1 : yy;
  const prevM = mm === 1 ? 12 : mm - 1;
  const prevDays = new Date(yy, mm - 1, 0).getDate();
  const nextY = mm === 12 ? yy + 1 : yy;
  const nextM = mm === 12 ? 1 : mm + 1;
  const total = Math.ceil((firstDow + daysIn) / 7) * 7;
  const cellFor = (ds, inMonth) => {
    const [cy, cm, cd] = ds.split('-').map(Number);
    const dow = new Date(cy, cm - 1, cd).getDay();
    const isAdded = added.has(ds);
    const nm = cache.get(ds) || '';
    const cls = ['hol-cal-day'];
    if (!inMonth) cls.push('is-adj');
    if (offDays.has(dow)) cls.push('is-off');
    if (isAdded) cls.push('is-hol');
    if (ds === today) cls.push('is-today');
    if (ds === holCalSel) cls.push('is-sel');
    if (!isAdded && dismissed.has(ds)) cls.push('is-declined');
    const label = nm || (isAdded ? 'Holiday' : '');
    const chip = label
      ? `<span class="hol-cal-chip${isAdded ? ' is-added' : ''}">${isAdded ? '🥳 ' : ''}${esc(label)}</span>`
      : '';
    return `<button type="button" class="${cls.join(' ')}" data-act="hol-cal-pick" data-date="${ds}"`
      + ` aria-label="${esc(fmtDay(ds))}"><span class="hol-cal-num">${cd}</span>${chip}</button>`;
  };
  let cells = '';
  for (let i = firstDow - 1; i >= 0; i--) {
    cells += cellFor(`${prevY}-${holCalPad(prevM)}-${holCalPad(prevDays - i)}`, false);
  }
  for (let d = 1; d <= daysIn; d++) {
    cells += cellFor(`${yy}-${holCalPad(mm)}-${holCalPad(d)}`, true);
  }
  for (let d = 1; d <= total - firstDow - daysIn; d++) {
    cells += cellFor(`${nextY}-${holCalPad(nextM)}-${holCalPad(d)}`, false);
  }
  const selAdded = added.has(holCalSel);
  const selName = cache.get(holCalSel) || '';
  const selDeclined = !selAdded && dismissed.has(holCalSel);
  const [sy, sm, sd] = holCalSel.split('-').map(Number);
  const selDow = new Date(sy, sm - 1, sd).getDay();
  const wdName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][selDow];
  const selState = selAdded
    ? (selName ? `Holiday - ${selName}` : 'Holiday')
    : selDeclined ? 'Declined by the office'
    : selName ? 'On the calendar list, not added yet'
    : offDays.has(selDow) ? 'Weekly off day'
    : 'Regular working day';
  const toggle = selAdded
    ? `<button class="btn small ghost" data-act="hol-cal-del" data-date="${esc(holCalSel)}" ${dis}>Remove holiday</button>`
    : `<button class="btn small ghost" data-act="hol-cal-add" data-date="${esc(holCalSel)}" ${dis}>+ Add</button>`;
  const dows = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((x) => `<span>${x}</span>`).join('');
  const inMonthCount = [...added].filter((ds) => ds.slice(0, 7) === holCalMonth).length;
  const dowShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthAdded = [...added].filter((ds) => ds.slice(0, 7) === holCalMonth).sort();
  const upcomingHtml = monthAdded.length ? `<div class="hol-cal-up">
      <p class="hol-cal-up-h">Upcoming Holidays</p>
      ${monthAdded.map((ds) => {
        const [uy, um, ud] = ds.split('-').map(Number);
        const side = ds < today ? 'Past' : dowShort[new Date(uy, um - 1, ud).getDay()];
        return `<div class="hol-cal-up-row"><span class="hol-cal-up-dot" aria-hidden="true"></span>`
          + `<span class="hol-cal-up-txt">${ds.slice(8)} ${MON[um - 1] || ''} \u00b7 ${esc(cache.get(ds) || 'Holiday')}</span>`
          + `<span class="hol-cal-up-side">${side}</span>`
          + `<button type="button" class="hol-cal-up-del" data-act="del-holiday" data-date="${ds}" ${dis} aria-label="Remove holiday">&times;</button></div>`;
      }).join('')}
    </div>` : '';
  return `<div class="hol-cal">
    <div class="hol-cal-head">
      <span class="hol-cal-title">${months[mm - 1]} ${yy} <span class="hol-cal-pill">${inMonthCount} ${inMonthCount === 1 ? 'holiday' : 'holidays'}</span></span>
      <span class="hol-cal-nav">
        <button class="btn small ghost" data-act="hol-cal-prev" aria-label="Previous month">&#8249;</button>
        <button class="btn small ghost" data-act="hol-cal-today">Today</button>
        <button class="btn small ghost" data-act="hol-cal-next" aria-label="Next month">&#8250;</button>
      </span>
    </div>
    <div class="hol-cal-dowrow">${dows}</div>
    <div class="hol-cal-grid">${cells}</div>
    <div class="hol-cal-foot">
      <div class="hol-cal-foot-txt">
        <div class="hol-cal-when"><strong>${wdName}, ${esc(fmtDay(holCalSel))} ${holCalSel.slice(0, 4)}</strong> \u00b7 ${esc(selState)}</div>
        <div id="holPanchang" class="hol-panchang">Pick a date to see its panchang - tithi, nakshatra, Rahu Kaal.</div>
      </div>
      ${toggle}
    </div>
    ${upcomingHtml}
  </div>`;
}

function planningPane(s, canEdit, canPlumb) {
  const dis = canEdit ? '' : 'disabled';
  const sla = s.stageSla || {};
  const dur = s.dur || {};
  const holToday = S.d.today || todayLocal();
  const holList = [...(s.holidays || [])].sort();
  const holUpcoming = holList.filter((h) => h >= holToday);
  const holPast = holList.filter((h) => h < holToday);
  const holChip = (h) => {
    const [, hm, hd] = h.split('-');
    const cached = holCacheItems().find((x) => x && x.date === h);
    const nm = (cached && cached.name) || '';
    return `<div class="hol-up-row"><span class="hol-up-badge"><b>${Number(hd)}</b><small>${MON[Number(hm) - 1] || ''}</small></span>`
      + `<span class="hol-up-txt"><strong>${esc(fmt(h))}</strong><small>${nm ? `${esc(nm)} \u00b7 Holiday` : 'Holiday'}</small></span>`
      + `<button class="btn small ghost hol-up-del" data-act="del-holiday" data-date="${esc(h)}" ${dis} aria-label="Remove holiday">&times;</button></div>`;
  };
  const stages = [...((S.d.meta && S.d.meta.stages) || [])];
  // Sales is step 0 and it is on this table: its date is the confirmation date
  // typed on the order, so it has no lead time of its own - only a chase.
  const rows = [{ key: 'sal', label: 'Sales handover', dept: 'Sales' },
    ...stages.filter((st) => st.key !== 'sal')];
  const body = rows.map((st) => {
    const row = sla[st.key] || {};
    const lead = PLAN_DUR[st.key];
    const isSales = st.key === 'sal';
    const daysCell = lead
      ? `<label class="ps-num"><input type="number" min="0" max="60" step="1"
           data-set="${lead[0]}" value="${esc(Number(dur[lead[0].slice(4)]) || 0)}" ${dis} /><i>${Number(dur[lead[0].slice(4)]) === 1 ? 'day' : 'days'}</i></label>`
      : `<span class="ps-derived">${isSales ? 'from the order' : 'MT ÷ capacity'}</span>`;
    return `<div class="ps-row">
      <span class="ps-name">${esc(st.label)}<small>${esc(st.dept || '')}</small></span>
      ${daysCell}
      ${chasePick(st.key, row, dis)}
    </div>`;
  }).join('');
  const off = s.off || [];
  return `
  <div class="hol-pagehead">
    <h2 class="hol-h1">Working Schedule &amp; Holidays</h2>
    <p class="hol-sub">Manage weekly off-days, regional holidays, and dispatch lead-time buffers.</p>
  </div>
  <div class="hol-flow">
    ${holCalHtml(s, dis)}
    <div class="hol-side">
      <div class="card set-card hol-week">
        <div class="set-card-top">
          <div>
            <h3 class="set-h">The working week</h3>
            <p class="set-line">Unticked days are weekly off and skipped automatically in dispatch schedules.</p>
          </div>
          <span class="set-pill" data-workweek>${DAYS.length - off.length} working days / week</span>
        </div>
        <div class="set-days">
          ${DAYS.map((d, i) => `<label class="set-day${off.includes(i) ? '' : ' on'}">
            <input type="checkbox" data-off="${i}" ${off.includes(i) ? 'checked' : ''} ${dis} />
            <i aria-hidden="true">&#10003;</i><span>${d}</span></label>`).join('')}
        </div>
      </div>
      <div class="card set-card">
        <div class="set-card-top">
          <div>
            <h3 class="set-h">Holidays</h3>
            <p class="set-line">Add individual dates or sync regional holiday calendars.</p>
          </div>
          <button class="btn small ghost hol-sync-btn" data-act="sync-holidays" ${dis}>&#10022; Sync India \u00b7 MH</button>
        </div>
        <div class="ps-hol-row">
          <div class="inline">
            <span class="hol-datewrap"><input type="date" id="holidayDate" ${dis} /></span>
            <button class="btn small primary hol-dark-btn" data-act="add-holiday" ${dis}>+ Add holiday</button>
          </div>
        </div>
        <p class="set-line" style="margin:0">Sync brings the India + Maharashtra list - tick and add.
        Adding a holiday adjusts each order's buffer on its own as its planned dispatch moves.</p>
        <div id="holSyncPreview" class="hol-sync-preview" hidden></div>
        ${holPast.length ? `<details class="hol-past"><summary>Past holidays <span class="hol-past-count">${holPast.length}</span></summary><div class="holiday-tags">${holPast.map(holChip).join('')}</div></details>`
          : holUpcoming.length ? ''
          : '<span class="set-line" style="margin:0">No holidays added.</span>'}
      </div>
      <div class="hol-buffer">
        <span class="hol-buffer-ico" aria-hidden="true">${icon('bell')}</span>
        <div class="hol-buffer-txt">
          <strong>Buffer alert</strong>
          <span class="set-line" style="margin:0">Flag dispatch risk when planned dispatch falls within the buffer window.</span>
        </div>
        <span class="hol-stepper">
          <button type="button" class="hol-step-btn" data-act="tight-step" data-step="-1" ${dis} aria-label="One day less">&#8722;</button>
          <span class="hol-step-val"><input type="number" min="0" max="30" step="1" data-set="tight" value="${esc(Number(s.tight) || 0)}" ${dis} /> days</span>
          <button type="button" class="hol-step-btn" data-act="tight-step" data-step="1" ${dis} aria-label="One day more">+</button>
        </span>
      </div>
    </div>
  </div>
  <div class="set-plan2">
    <div class="set-col">
      <div class="card set-card">
        <div class="set-card-top">
          <div>
            <h3 class="set-h">Step timings</h3>
            <p class="set-line">How long each step takes, and how often the floor is reminded.</p>
          </div>
          ${canEdit ? '' : lockChip()}
        </div>
        <div class="ps-table">
          <div class="ps-head"><span>Step</span><span>Days</span><span>Reminder</span></div>
          ${body}
        </div>
        <p class="ps-note">Auto chases by the app's own ladder: one mail from the first day late,
          two a day from day two, and every six hours from day five, when the owner is told too.
          Never means no chase mail at all; the step still shows red.</p>
        <div class="ps-foot">
          <label class="ps-num"><input type="number" min="1" max="60" step="1" data-notify="escalate"
            value="${esc(Number((s.notify || {}).escalate) || 2)}" ${canPlumb ? '' : 'disabled'} /><i>days late</i></label>
          <span class="set-line" style="margin:0">Escalate to the owner after this many days late.</span>
        </div>
      </div>


    </div>

    <div class="set-col sop-col" data-sop-ref>${sopCard()}</div>
  </div>

  ${canEdit ? `<div class="set-savebar">
    <span class="set-savebar-note">Holidays save the moment they are added. The step timings, chase answers, week and buffer save from here.</span>
    <div class="inline">
      <button class="btn ghost" data-act="reset-planning">Reset defaults</button>
      <button class="btn primary" data-act="save-settings">Save planning</button>
    </div>
  </div>` : ''}`;
}

/**
 * Team: everybody, by the floor they stand on.
 *
 * No controls at all for most accounts - a directory is read. Adding a person
 * and naming a role are the two things that need a power, so they sit on the
 * header rather than as two more boxes in the grid.
 */
function teamPane(canEdit) {
  const users = S.d.users || [];
  const live = users.filter((u) => u && u.active);
  const contacts = (S.d.deptPeople || []).filter((p) => p && !p.account);
  const me = S.d.me || {};
  const buckets = new Map();
  const push = (dept, person, isContact) => {
    const key = String(dept || '').trim() || 'No department';
    const fold = key.toLowerCase();
    if (!buckets.has(fold)) buckets.set(fold, { name: key, people: [] });
    const list = buckets.get(fold).people;
    if (list.some((x) => x.sub && person.sub && x.sub === person.sub)) return;
    list.push({ ...person, isContact });
  };
  // A person is filed once, on the floor they sit on. A second department rides
  // on their card as a chip: "who is in Design?" has one answer per person, and
  // the same name in two blocks reads like two people.
  for (const u of peopleSorted(users)) {
    const depts = deptListOf(u);
    push(depts[0] || u.dept || '', u, false);
  }
  for (const c of contacts) {
    const depts = deptListOf(c);
    push(depts[0] || c.dept || '', c, true);
  }

  const card = (p) => {
    const others = deptListOf(p).slice(1);
    return `<button type="button" class="person-tile${p.isContact ? ' is-contact' : ''}${p.active === 0 || p.active === false ? ' is-off' : ''}"
      data-search="${esc([p.name, p.email, p.isContact ? 'contact' : roleLabel(p.role), ...deptListOf(p)].filter(Boolean).join(' ').toLowerCase())}"
      data-act="${p.isContact ? 'view-contact' : 'view-person'}"
      ${p.isContact ? `data-id="${esc(p.id || '')}"` : `data-sub="${esc(p.sub || '')}"`}
      aria-label="View ${esc(p.name || p.email || 'this person')}">
      <span class="person-tile-ava">${p.isContact ? avatarOf(p.sub, p.name, p.email, 'avatar') : avatarFor(p, 'avatar')}</span>
      <span class="person-tile-main">
        <b>${esc(p.name || 'Unnamed')}${!p.isContact && String(p.sub) === String(me.sub) ? ' <span class="badge blue">you</span>' : ''}</b>
        <small>${p.isContact ? 'Contact' : esc(roleLabel(p.role))}${others.map((d) => `<span class="dept-chip">${esc(d)}</span>`).join('')}</small>
      </span>
      <span class="person-tile-eye" aria-hidden="true">${icon('eye')}</span>
    </button>`;
  };

  // A floor with nobody on it is a fact about the shop, not an empty box: it is
  // named once, with the one way to fix it beside it.
  const empty = (S.d.meta && S.d.meta.depts ? S.d.meta.depts : [])
    .filter((d) => d && !buckets.has(String(d).trim().toLowerCase()));

  const blocks = [...buckets.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => `<div class="team-block" data-team-dept="${esc(b.name)}" data-search-group>
      <p class="team-dept">${esc(b.name)}<span>${b.people.length}</span></p>
      <div class="team-grid">${b.people.map(card).join('')}</div>
    </div>`).join('');
  const emptyRows = empty.length ? `<div class="team-empty">
      ${empty.map((d) => `<div class="team-empty-row">
        <span>${esc(d)}<small>nobody yet</small></span>
        ${canEdit ? `<button type="button" class="link-btn" data-act="add-user">Add person</button>` : ''}
      </div>`).join('')}
    </div>` : '';

  const accounts = live.filter((u) => u.email).length;
  const contactCount = contacts.length;
  const people = users.length + contactCount;
  return `
  <div class="people-search" data-search-scope>
    ${searchBarHtml({ key: 'teamQ', placeholder: 'Search the team', label: 'Search the team' })}
  <div class="card set-card" data-team-card>
    <div class="set-card-top">
      <div>
        <h3 class="set-h">Team</h3>
        <p class="set-line">${people} ${people === 1 ? 'person' : 'people'} in ${buckets.size} ${buckets.size === 1 ? 'department' : 'departments'}
          · ${accounts} with an account, ${contactCount} ${contactCount === 1 ? 'contact' : 'contacts'}.</p>
      </div>
      ${canEdit ? `<div class="inline">
        <button class="btn small" data-act="add-user">+ Add person</button>
        <button class="btn ghost small" data-act="custom-role">Roles</button>
      </div>` : ''}
    </div>
    ${blocks || '<div class="empty">No accounts on this workspace yet.</div>'}
    ${emptyRows}
    <p class="set-line is-hidden" data-search-empty>No one matches that name.</p>
  </div>
  </div>`;
}

/**
 * Mail, for the person reading it: three real answers, then their own log.
 *
 * "How much mail do I get" is the only question this card asks, and it has
 * three honest answers - the morning briefing, everything as it happens, or
 * nothing at all. Everything else about mail is the workspace's, and it is
 * behind Administration.
 */
function myMailPane() {
  const m = myMailState();
  const mode = String((S.d.me && S.d.me.mail_mode) || 'all') === 'digest' ? 'digest' : 'all';
  const pick = (id, title, sub) => {
    const on = m.off ? false : mode === id;
    return `<label class="mm-opt${on ? ' on' : ''}">
      <input type="radio" name="mm" data-mail-choice="${id}" ${on ? 'checked' : ''} />
      <span class="mm-txt"><b>${title}</b><small>${sub}</small></span>
    </label>`;
  };
  const me = S.d.me || {};
  const mine = (S.d.notifications || [])
    .filter((n) => String(n.channel || '') === 'email'
      && (String(n.target || '').toLowerCase() === String(me.email || '').toLowerCase()))
    .slice(0, 6);
  const log = mine.length ? `<div class="mm-log">${mine.map((n) => `<div class="mm-log-row">
      <span class="mm-log-when">${esc(String(n.at || '').slice(0, 16).replace('T', ' '))}</span>
      <span class="mm-log-what">${esc(n.title || 'Mail')}</span>
      <span class="badge ${n.status === 'sent' ? 'green' : n.status === 'failed' ? 'red' : 'grey'}">${esc(n.status || '')}</span>
    </div>`).join('')}</div>`
    : '<p class="set-line" style="margin:0">No mail sent to this address yet.</p>';

  return `
  <div class="card set-card">
    <h3 class="set-h">My mail</h3>
    <p class="set-line">Which mail reaches this address.</p>
    <div class="mm-opts">
      ${pick('digest', 'Daily briefing', 'One mail each morning: what is late, what is due.')}
      ${pick('all', 'Briefing and alerts', 'The briefing, plus a mail the moment a step is assigned or slips.')}
      <label class="mm-opt${m.off ? ' on' : ''}">
        <input type="radio" name="mm" data-mail-choice="off" ${m.off ? 'checked' : ''} />
        <span class="mm-txt"><b>Off</b><small>${m.off
          ? (m.adminMuted ? 'Switched off on this workspace. Switch another option on to ask for it back.' : 'Off. Password-reset codes still arrive.')
          : 'Nothing except password-reset codes. Asks the office first.'}</small></span>
      </label>
    </div>
  </div>

  <div class="card set-card">
    <div class="set-card-top">
      <div>
        <h3 class="set-h">Mail log</h3>
        <p class="set-line">The last few mails sent to this address, and whether they arrived.</p>
      </div>
    </div>
    ${log}
  </div>`;
}

/** The workspace's mail, for the accounts that run it. Folded, so it is a
 *  decision to open it rather than the first thing on the tab. */
function mailAdminPane(s, nfy, canEdit, canPlumb, tzNow, channels, outbox) {
  // Two powers, drawn as one door: the mail server and the senders are the
  // plumbing (`canPlumb`), and one mail to everybody is the Settings power. A
  // card the server would silently discard is a card that teaches the operator
  // the screen lies, so a control nobody can save is not drawn at all.
  if (!canEdit && !canPlumb) {
    return `<div class="card set-card">
      <div class="set-card-top">
        <div><h3 class="set-h">Team mail</h3>
          <p class="set-line">The senders, the schedule, the team list and the log.</p></div>
        ${lockChip()}
      </div>
      <p class="set-line" style="margin:0">${(S.d.users || []).filter((u) => u.active && u.email).length} accounts have mail on.</p>
    </div>`;
  }
  const body = `${canPlumb ? mailDispatchCard(s, nfy, true, tzNow, channels) + whatsappCard(nfy, true, channels) + alertLogCard(outbox, true) : ''}${canEdit ? broadcastCard(true) : ''}`;
  return `<details class="set-door" ${S.doors && S.doors['mail-admin'] ? 'open' : ''} data-drawer="mail-admin">
    <summary>${icon('gear')}<span>Administration</span>
      <small>${canPlumb ? 'senders, schedule, the team list, the log' : 'a message to everybody'}</small></summary>
    <div class="door-body">${body}
      ${canPlumb ? `<div class="set-savebar">
        <span class="set-savebar-note">One save: the schedule, the switches, who gets it and the addresses.</span>
        <div class="inline">
          <button class="btn ghost small" data-act="mail-preview">Preview</button>
          <button class="btn primary" data-act="mail-save">Save mail settings</button>
        </div>
      </div>` : ''}
    </div>
  </details>`;
}

/** WhatsApp, the webhook, and the failing-send log: the second channel and its
 *  receipts. Drawn inside Administration, never on the open tab. */
function whatsappCard(nfy, canEdit, channels) {
  const dis = canEdit ? '' : 'disabled';
  return `<div class="card set-card">
    <h3 class="set-h">WhatsApp &amp; webhook</h3>
    <p class="set-line">A second channel beside mail. The bell in the app always works.</p>
    <div class="del-grid" style="margin-top:12px">
      <label class="del-box">
        <span class="del-box-txt"><b>WhatsApp to account mobile</b><small>Send alerts to your phone</small></span>
        <span class="switch"><input type="checkbox" data-notify="whatsapp" ${nfy.whatsapp ? 'checked' : ''} ${dis} /><span class="switch-track"><span class="switch-dot"></span></span></span>
      </label>
      <label class="field"><span>Automation webhook</span>
        <input type="url" data-notify="webhook" value="${esc(nfy.webhook || '')}" placeholder="https://api.yourdomain.com/webhook" ${dis} />
      </label>
    </div>
    ${canEdit ? `<div class="inline" style="margin-top:12px">
      <button class="btn ghost small" data-act="test-alert">Send test alert</button>
      <button class="btn ghost small" data-act="run-sweep">Run daily sweep</button>
      <button class="btn ghost small" data-act="run-escalations">Run escalation</button>
    </div>` : ''}
  </div>`;
}

function alertLogCard(outbox, canEdit) {
  const failed = (outbox || []).filter((n) => n.status === 'failed').length;
  return `<div class="card set-card">
    <div class="set-card-top">
      <div><h3 class="set-h">Sent log</h3>
        <p class="set-line">What went out, and what the provider refused.</p></div>
      <div class="inline">
        <span class="badge grey">${(outbox || []).length} sent</span>
        ${canEdit && failed ? `<button class="btn ghost small" data-act="retry-alerts">Retry ${failed} failed</button>` : ''}
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>When</th><th>Channel</th><th>To</th><th>Alert</th><th>Status</th></tr></thead>
        <tbody>
          ${(outbox || []).length ? outbox.slice(0, 12).map((n) => `<tr>
            <td class="mono">${esc(String(n.at).slice(0, 16).replace('T', ' '))}</td>
            <td><span class="chan-tag">${esc(n.channel)}</span></td>
            <td>${esc(n.target || '-')}</td>
            <td>${esc(n.title || '')}</td>
            <td><span class="badge ${n.status === 'sent' ? 'green' : n.status === 'failed' ? 'red' : 'grey'}" title="${esc(n.error || '')}">${esc(n.status)}</span></td>
          </tr>`).join('') : '<tr><td colspan="5"><div class="empty">Nothing sent yet.</div></td></tr>'}
        </tbody>
      </table>
    </div>
  </div>`;
}

function broadcastCard(canEdit) {
  const dis = canEdit ? '' : 'disabled';
  return `<div class="card set-card">
    <div class="set-card-top">
      <div><h3 class="set-h">Message everyone</h3>
        <p class="set-line">One mail, once, to every active account with an address.</p></div>
      <span class="badge grey">${(S.d.users || []).filter((u) => u.active && u.email).length} on the list</span>
    </div>
    <label class="field"><span>Subject</span>
      <input data-bc2-subject maxlength="110" placeholder="A message from the office" ${dis} /></label>
    <label class="field" style="margin-top:10px"><span>Message</span>
      <textarea data-bc2-message rows="4" maxlength="1500" ${dis} placeholder="One or two sentences is usually enough."></textarea></label>
    ${canEdit ? `<div class="inline" style="margin-top:12px">
      <button type="button" class="btn primary" data-act="broadcast-all">Send to everyone</button>
    </div>` : ''}
  </div>`;
}

/** What you asked for, and what you changed: the two halves of "activity" that
 *  belong to one person rather than to the workspace's audit trail. */
function activityPane() {
  const me = S.d.me || {};
  const mine = (S.d.accessRequests || []).filter((r) => String(r.sub) === String(me.sub));
  const pending = mine.filter((r) => r.status === 'pending');
  const decided = mine.filter((r) => r.status !== 'pending').slice(0, 4);
  const KIND = { mail: 'Work email off', 'mail-on': 'Mail back on', access: 'More access', page: 'A page' };
  const row = (r) => `<div class="act-row">
      <span class="act-what">${esc(KIND[r.kind] || r.kind || 'Request')}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span>
      <span class="act-when">${esc(String(r.created_at || '').slice(0, 10))}</span>
      <span class="badge ${r.status === 'pending' ? 'grey' : r.status === 'approved' ? 'green' : 'red'}">${r.status === 'pending' ? 'Waiting' : r.status === 'approved' ? 'Approved' : 'Declined'}</span>
    </div>`;
  const requests = pending.length || decided.length
    ? `${pending.map(row).join('')}${decided.map(row).join('')}${pending.length ? '<p class="set-line" style="margin:8px 0 0">The office has been told, and it waits for their answer.</p>' : ''}`
    : '<p class="set-line" style="margin:0">Nothing asked for.</p>';

  if (canSeeActivity() && !S.myActivity && !S.myActivityLoading) loadMyActivity();
  const changes = (S.myActivity || []).slice(0, 8);
  return `
  <div class="card set-card">
    <div class="set-card-top">
      <div><h3 class="set-h">My requests</h3>
        <p class="set-line">What you have asked the office for, and where it stands.</p></div>
      ${FULL_ROLES.includes(me.role) ? '' : '<button class="btn ghost small" data-act="request-access">Ask for more</button>'}
    </div>
    ${requests}
  </div>

  <div class="card set-card">
    <div class="set-card-top">
      <div><h3 class="set-h">My changes</h3>
        <p class="set-line">The last few things you changed yourself.</p></div>
      ${canSeeActivity() ? '<button class="btn ghost small" data-act="my-activity-refresh">Read again</button>' : ''}
    </div>
    ${canSeeActivity()
      ? (changes.length
        ? `<div class="act-list">${changes.map((e) => `<div class="act-row">
            <span class="act-what">${esc(eventText(e, 'changed something'))}${e.entity_id ? ` <span class="mono">${esc(e.entity_id)}</span>` : ''}</span>
            <span class="act-when" title="${esc(stampLong(e.at))}">${esc(relTime(e.at))}</span>
          </div>`).join('')}</div>`
        : `<p class="set-line" style="margin:0">${S.myActivity ? 'Nothing yet.' : 'Reading…'}</p>`)
      : '<p class="set-line" style="margin:0">This workspace keeps the trail for the office.</p>'}
  </div>`;
}

async function loadMyActivity(force) {
  const me = S.d.me || {};
  if (!canSeeActivity() || !me.sub) return;
  if (S.myActivity && !force) return;
  if (S.myActivityLoading) return;
  S.myActivityLoading = true;
  try {
    const qs = new URLSearchParams({ limit: '10', actor: String(me.sub) });
    const res = await api('/api/activity?' + qs.toString());
    S.myActivity = res.activity || [];
  } catch (e) {
    S.myActivity = [];
  } finally {
    S.myActivityLoading = false;
  }
  if (S.view === 'settings') render();
}

/** Backup, export, import: four buttons and the truth about what they do. */
function dataPane() {
  return `<div class="card set-card">
    <h3 class="set-h">Backup &amp; import</h3>
    <p class="set-line">Every table as a zip, with a CSV of each list. Export before an import.</p>
    <div class="inline" style="margin-top:12px">
      <a class="btn small" href="/api/backup" download>Download full backup</a>
      <button class="btn ghost small" data-act="backup-verify" title="Compare a backup's manifest with this workspace">Check a backup</button>
      <input type="file" data-backup-manifest accept=".json,application/json" hidden />
      <button class="btn ghost small" data-act="export">Export orders CSV</button>
      <button class="btn ghost small" data-act="import" ${cap('order') ? '' : 'disabled'}>Import orders</button>
    </div>
    <p class="set-line" style="margin-top:10px">Passwords and photos stay on the server. Imports only create orders.</p>
  </div>`;
}

/**
 * Who gets the work: one switch, and the system does the choosing.
 *
 * The old card asked the shop to write a rule per step - Off, Pool, least busy,
 * a named person - which is four answers to a question nobody asked. What the
 * office actually wants is "hand it to whoever is free", and that is a decision
 * the app can make better than a table can: it can see how much work is already
 * on every desk, and how big that work is.
 *
 * So: one switch, and the picture behind it. On the right of each floor is the
 * same ranking the Worker uses - steel first, steps as the tie-break - drawn from
 * the snapshot this screen already holds, so the person switching it on can see
 * who would get the next job before they switch it on.
 */
const AUTO_STAGE_KEYS = ['des', 'mat', 'ps', 'pf', 'dsp'];

/** The ceiling the Worker enforces, so the two screens cannot say different numbers. */
const AUTO_ASSIGN_CAP = 6;

/** The floors that auto-assign can hand work to, in the order the app lists them. */
function autoFloors() {
  const out = [];
  for (const m of (S.d.meta.stages || [])) {
    if (!AUTO_STAGE_KEYS.includes(m.key)) continue;
    if (!m.dept || out.some((f) => f.dept === m.dept)) continue;
    out.push({ dept: m.dept, label: m.label });
  }
  return out;
}

/**
 * Who is carrying what on one floor, by the same score the Worker picks with.
 *
 * Fewest open steps first, then steel (the MT of the orders whose open steps
 * are theirs), then the name. Reading the snapshot means this can never
 * disagree with the assignment it is describing for long: both sides count the
 * same rows, and an Owner or Admin given the floor stands on it here exactly
 * as the Worker's choice sees them. Past steel, this card breaks a tie by
 * name; the Worker additionally remembers who was handed work last, so level
 * desks take turns there.
 */
function autoLoads(dept) {
  const people = (S.d.users || []).filter((u) => u.active
    && deptListOf(u).some((d) => foldDeptUi(d) === foldDeptUi(dept)));
  const acc = new Map(people.map((u) => [u.sub, { sub: u.sub, name: u.name || u.email || '-', open: 0, mt: 0 }]));
  for (const o of (S.d.orders || [])) {
    if (orderIsClosedOrComplete(o)) continue;
    const mt = Number(o.mt) || 0;
    for (const key of Object.keys(o.asg || {})) {
      const who = (o.asg || {})[key];
      const sub = who && who.sub;
      if (!sub || (o.a || {})[key] || !acc.has(sub)) continue;
      const row = acc.get(sub);
      row.open += 1;
      row.mt = Math.round((row.mt + mt) * 10) / 10;
    }
  }
  return [...acc.values()].sort((x, y) => (x.open - y.open) || (x.mt - y.mt) || x.name.localeCompare(y.name));
}

/** One floor, and who would get the next step on it. */
function autoFloorLine(f) {
  const loads = autoLoads(f.dept);
  if (!loads.length) {
    return `<div class="auto-floor"><span class="auto-floor-h">${esc(f.dept)}</span>
      <span class="auto-floor-empty">Nobody in this department yet - add them in Team.</span></div>`;
  }
  const shown = loads.slice(0, 4).map((p) => `<span class="auto-who${p === loads[0] ? ' next' : ''}">
      ${esc(p.name)} <i>${p.open} step${p.open === 1 ? '' : 's'} · ${p.mt} MT</i></span>`).join('');
  const full = loads.every((p) => p.open >= AUTO_ASSIGN_CAP);
  return `<div class="auto-floor"><span class="auto-floor-h">${esc(f.dept)}</span>
    <span class="auto-floor-list">${shown}</span>
    ${full ? `<span class="auto-floor-full">Every desk is at ${AUTO_ASSIGN_CAP} - the next step waits in the pool.</span>` : ''}</div>`;
}

function assignPane(s, canEdit) {
  const on = s.autoAssign === true;
  const floors = autoFloors();
  return `<details class="set-door" ${S.doors && S.doors['assign'] ? 'open' : ''} data-drawer="assign">
    <summary>${icon('users')}<span>Administration</span><small>who gets the work, and the SOP</small></summary>
    <div class="door-body">
      <div class="card set-card" data-assign-card>
        <div class="set-card-top">
          <div><h3 class="set-h">Auto-assign work</h3>
            <p class="set-line">When a step goes live and nobody holds it, it goes to the person in that department with the least work.</p></div>
          <label class="switch auto-switch" title="${on ? 'On: the system picks the person' : 'Off: the step waits in the pool'}">
            <input type="checkbox" data-auto-assign ${on ? 'checked' : ''} ${canEdit ? '' : 'disabled'} />
            <span class="switch-track"><span class="switch-dot"></span></span>
            <b>${on ? 'On' : 'Off'}</b>
          </label>
        </div>
        <div class="auto-floors">${floors.map(autoFloorLine).join('')}</div>
        <p class="sub-line auto-note">Work is weighed by number of open steps, then by order size. Nobody passes <b>${AUTO_ASSIGN_CAP}</b> open steps.</p>
        <p class="sub-line auto-note">An at-capacity department leaves the step in the pool, and a step already accepted stays put.</p>
        ${canEdit ? '' : `<p class="sub-line">${lockChip()} Only an account that may change the plan can switch this on.</p>`}
      </div>
    </div>
  </details>`;
}

