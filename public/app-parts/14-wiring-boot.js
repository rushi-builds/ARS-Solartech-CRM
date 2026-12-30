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
  // Selects act only on change; intercepting their click prevents native selection.
  if (el.matches('select[data-act]')) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!['notif', 'account', 'theme', 'presence'].includes(el.dataset.act)) closePanels();
  await fn(el);
});

/* A <select> is the one control that answers with change rather than click, so
 * the period picker is wired here and not through the click delegate. */
document.addEventListener('change', async (ev) => {
  const el = ev.target.closest('select[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) await fn(el);
});

/* Focusing a stage date field is the signal that somebody is working on it. */
document.addEventListener('focusin', (ev) => {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-act="stage-focus"]') : null;
  if (el) S.openStage = el.dataset.stage || null;
});

document.addEventListener('click', (ev) => {
  if (!ev.target.closest('.pick')) closePicks();
  if (!ev.target.closest('.act-menu')) closeActMenus();
  if (ev.target.closest('.popover') || ev.target.closest('[data-act="notif"]') || ev.target.closest('[data-act="account"]') || ev.target.closest('[data-act="presence"]')) return;
  closePanels();
});

document.addEventListener('change', async (ev) => {
  // One switch for who gets the work. It saves on its own: a switch that needs a
  // Save button beside it is a switch nobody trusts to have taken.
  const auto = ev.target.closest && ev.target.closest('[data-auto-assign]');
  if (!auto) return;
  const want = !!auto.checked;
  const before = S.d.settings.autoAssign === true;
  if (want === before) return;
  const preview = optimistic(() => { S.d.settings = { ...S.d.settings, autoAssign: want }; });
  render();
  try {
    const res = await apiWithDelta('/api/settings', 'PUT', { autoAssign: want });
    preview.commit();
    apply(res);
    render();
    toast(want
      ? 'Auto-assign is on - the next live step goes to the least loaded desk'
      : 'Auto-assign is off - the next live step waits in the pool', 'ok');
  } catch (e) {
    preview.rollback();
    render();
    toast(e.message || 'That did not save', 'err');
  }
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
  // Clear the input now that the file is held, so picking the same picture
  // again (after a Cancel, say) still fires this handler.
  try { input.value = ''; } catch { /* older engines */ }
  try {
    const loaded = await loadPhotoFile(file);
    openPhotoCrop(loaded, (dataUrl) => {
      S.photoDraft = dataUrl;
      const prev = document.getElementById('photoPreview');
      if (prev) prev.innerHTML = `<img class="avatar lg ava-img" src="${esc(dataUrl)}" alt="" />`;
      const rm = document.querySelector('[data-act="clear-photo"]');
      if (rm) rm.hidden = false;
      const pick = document.querySelector('[data-act="pick-photo"]');
      if (pick) pick.textContent = 'Change photo';
    });
  } catch (e) {
    toast(e.message || 'That picture could not be read', 'err');
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    closePicks();
    // An open colour card answers Escape the way Cancel does: the pick it
    // was showing goes away, the saved draft stands.
    if (AVA_PICK) closeAvaPicker();
    if (PHOTO_CROP) closePhotoCrop();
  }
});

document.addEventListener('change', async (ev) => {
  // Access control: the two dropdowns decide whose ticks are on screen, and a
  // tick is remembered as a draft so the next repaint cannot lose it.
  // The access pickers are buttons we draw ourselves, so they act on click
  // (access-dept-set / access-person-set) rather than on a change event.
  // The door to a page, ticked or unticked.
  const accessDoor = ev.target.closest('[data-access-page]');
  if (accessDoor) {
    applyPageTick(accessDoor.dataset.accessPage, accessDoor.checked);
    refreshAccessCard();
    return;
  }
  const accessTick = ev.target.closest('[data-access-tick]');
  if (accessTick) {
    // One page at a time is on screen, so the tick is applied to the working
    // list rather than read back off the DOM: the other pages keep theirs.
    applyTick(accessTick.dataset.accessTick, accessTick.checked);
    refreshAccessCard();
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
  // The mail card's three answers. "Off" is the one with consequences, so it
  // goes through the same dialog every other off-switch here uses.
  const mailChoice = ev.target.closest('[data-mail-choice]');
  if (mailChoice) {
    const want = String(mailChoice.dataset.mailChoice || 'all');
    const m = myMailState();
    try {
      if (want === 'off') {
        if (!m.off) {
          // The choice stays where it was until the dialog agrees: an option
          // that lights up on the click and then opens a question is a control
          // that has already said yes.
          mailChoice.checked = false;
          const mode = String((S.d.me && S.d.me.mail_mode) || 'all') === 'digest' ? 'digest' : 'all';
          const back = document.querySelector(`[data-mail-choice="${mode}"]`);
          if (back) back.checked = true;
          mailOffModal();
        }
        return;
      }
      if (m.off) await saveMyMail(true);
      const mode = want === 'digest' ? 'digest' : 'all';
      if (String((S.d.me && S.d.me.mail_mode) || 'all') !== mode) {
        await apiWithDelta('/api/me', 'PATCH', { mailMode: mode });
        if (S.d.me) S.d.me.mail_mode = mode;
      }
      render();
    } catch (e) {
      toast(e.message || 'Could not save that', 'err');
    }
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

  // The chase answer on Settings -> Planning. Four of the five answers are a
  // cadence on their own; Custom opens the two numbers behind it.
  const chaseSel = ev.target.closest('[data-chase]');
  if (chaseSel) {
    const custom = chaseSel.value === 'custom';
    const box = chaseSel.closest('.ps-remind');
    const inputs = box && box.querySelector('.ps-custom');
    if (inputs) inputs.hidden = !custom;
    return;
  }

  // A lead time or the plant capacity: the SOP on the right is the same numbers,
  // so it is redrawn as they are typed - not one save behind them.
  const planNum = ev.target.closest('[data-set^="dur_"], [data-set="cap"]');
  if (planNum) {
    const dur = {};
    for (const i of document.querySelectorAll('[data-set^="dur_"]')) dur[i.dataset.set.slice(4)] = Number(i.value);
    const capEl = document.querySelector('[data-set="cap"]');
    document.querySelectorAll('[data-sop-ref]').forEach((el) => {
      el.innerHTML = sopCard({ dur, cap: capEl ? Number(capEl.value) : undefined });
    });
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
  if (t.getAttribute && t.getAttribute('data-dept-role')) {
    deptRole(t);
    return;
  }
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
  if (ev.target.id === 'fSort') { S.orderListSort = ev.target.value; render(); }
  if (ev.target.id === 'fDept') { S.orderDept = ev.target.value; render(); }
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
  if (document.hidden) sayPresence();     // off everybody's list now, not at a timeout
  else if (S.d) syncRecover('visible');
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
  // An enquiry panel belongs to the desk. Walking out of it - any other screen in
  // the sidebar - puts it away, so coming back lands on the list rather than on
  // a form somebody had forgotten was open.
  if (S.view !== 'sales') S.lead = eqNone();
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
  if (ev.key === 'Escape' && !document.getElementById('enquiry-portal')) { closePanels(); closeModal(); closeDrawer(); }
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
  let profileLastInteraction = 0, profilePreviousTick = 0, profileSending = false, profileOwner = '';
  let profileClock = null, profileClockLoading = false, profileClockGeneration = 0;
  const profilePending = new Map();
  const profileEligible = (now) => !!(S.d && S.d.me && document.visibilityState === 'visible' && document.hasFocus() && profileLastInteraction && now - profileLastInteraction <= 120000);
  const syncProfileOwner = () => {
    const owner = String((S.d && S.d.me && S.d.me.sub) || '');
    if (owner !== profileOwner) { profilePending.clear(); profilePreviousTick = 0; profileLastInteraction = 0; profileClock = null; profileClockGeneration++; profileOwner = owner; }
  };
  const calibrateProfileClock = async () => {
    if (profileClock || profileClockLoading || !profileOwner) return;
    const owner = profileOwner, generation = profileClockGeneration, start = performance.now();
    profileClockLoading = true;
    try {
      const response = await api('/api/me/usage-clock');
      const end = performance.now();
      if (profileOwner === owner && profileClockGeneration === generation && response.sub === owner && Number.isFinite(response.now) && end - start < 10000) {
        profileClock = { server: response.now, local: (start + end) / 2 };
      }
    } catch { /* Retry while active; do not report using an untrusted clock. */ }
    finally { profileClockLoading = false; }
  };
  const profileServerNow = () => profileClock ? profileClock.server + performance.now() - profileClock.local : null;
  const noteProfileInteraction = () => { syncProfileOwner(); if (document.visibilityState === 'visible' && document.hasFocus()) { profileLastInteraction = performance.now(); void calibrateProfileClock(); } };
  const flushProfileUsage = async () => {
    if (profileSending || !profilePending.size || !profileClock) return;
    if (!S.d || !S.d.me || String(S.d.me.sub) !== profileOwner) { profilePending.clear(); return; }
    const nowMinute = Math.floor(profileServerNow() / 60000);
    for (const minute of profilePending.keys()) if (minute < nowMinute - 2 || minute > nowMinute) profilePending.delete(minute);
    const minutes = [...profilePending].map(([minute, bits]) => ({ minute, low: bits.low, high: bits.high }));
    if (!minutes.length) return;
    const sentOwner = profileOwner;
    profileSending = true;
    try {
      const result = await api('/api/me/active-usage-seconds', 'POST', { minutes }, { keepalive: true });
      if (profileOwner !== sentOwner) return;
      for (const sent of (Array.isArray(result.accepted) ? result.accepted : [])) {
        const bits = profilePending.get(sent.minute);
        if (!bits) continue;
        bits.low &= ~sent.low; bits.high &= ~sent.high;
        if (!bits.low && !bits.high) profilePending.delete(sent.minute);
      }
    } catch { /* Retain recent seconds for the next retry, never manufacture missing time. */ }
    finally { profileSending = false; }
  };
  for (const kind of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input']) document.addEventListener(kind, noteProfileInteraction, { passive: true });
  const pauseProfile = () => { profileLastInteraction = 0; profilePreviousTick = 0; void flushProfileUsage(); profileClock = null; profileClockGeneration++; };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') pauseProfile(); });
  window.addEventListener('blur', pauseProfile);
  window.addEventListener('pagehide', pauseProfile);
  setInterval(() => {
    const now = performance.now();
    syncProfileOwner();
    if (profileEligible(now) && !profileClock) void calibrateProfileClock();
    if (profileEligible(now) && profileClock && profilePreviousTick && now - profilePreviousTick >= 800 && now - profilePreviousTick <= 1500) {
      const second = Math.floor(profileServerNow() / 1000) - 1, minute = Math.floor(second / 60), index = second % 60;
      const bits = profilePending.get(minute) || { low: 0, high: 0 };
      if (index < 30) bits.low |= 1 << index; else bits.high |= 1 << (index - 30);
      profilePending.set(minute, bits);
    }
    profilePreviousTick = profileEligible(now) ? now : 0;
  }, 1000);
  setInterval(() => { void flushProfileUsage(); }, 15000);
  try {
    boot().catch((e) => {
      if (typeof window.__arsBootFail === 'function') window.__arsBootFail((e && e.message) || 'The app stopped while starting.');
    });
  } catch (e) {
    if (typeof window.__arsBootFail === 'function') window.__arsBootFail((e && e.message) || 'The app stopped while starting.');
  }
}
