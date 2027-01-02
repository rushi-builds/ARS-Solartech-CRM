/* ── the page ──────────────────────────────────────────────── */
/**
 * Connections: where enquiries come from.
 *
 * One card per channel, and each card answers the same four questions in the
 * same place - is it on, is it keyed, what address does the sender post to, and
 * what did it last bring. That is the whole page: a hub of equal cards reads as
 * a list to scan, where a page of forms reads as a page to work through.
 *
 * The address is the load-bearing element, so it is the widest thing on the
 * card and it copies with one click. Everything needed to finish the job beside
 * it is a second line, not a paragraph.
 */
function connectionsPane() {
  const C = S.conn || {};
  // The people a feed can be handed to. A machine that delivers every day must
  // deliver to somebody: an ownerless lead appears on every desk and is rung by
  // none. The list is the shop's own people, not only Sales - an office manager
  // may well be the one who rings the IndiaMART queue.
  const OWNERS = (C.owners || []).length
    ? C.owners
    : (S.d.users || []).filter((u) => u.active).map((u) => ({ sub: u.sub, name: u.name, email: u.email, dept: u.dept }));
  const canEdit = C.canEdit !== false && cap('conn');
  if (C.error) {
    return `<div class="card conn-card"><div class="conn-empty">
      <p>The connections could not be read.</p>
      <p class="muted">${esc(C.error)}</p>
      <button class="sc-btn" data-act="conn-reload">Try again</button>
    </div></div>`;
  }
  if (!C.channels) {
    return `<div class="card conn-card"><div class="conn-empty"><p>Reading the connections...</p></div></div>`;
  }
  const live = C.channels.filter((ch) => ch.enabled).length;
  const recent = C.recent || [];
  const when = (iso) => {
    if (!iso) return 'never';
    const days = Math.round((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days} days ago`;
    return fmt(String(iso).slice(0, 10));
  };
  const CONN_ICONS = { indiamart: 'building', website: 'monitor', email: 'mail', whatsapp: 'whatsapp', phone: 'phone', instagram: 'instagram' };
  const card = (ch) => {
    const level = !ch.enabled ? 'off' : (ch.needsSecret && !ch.hasSecret ? 'warn' : 'on');
    const word = level === 'on' ? 'Connected' : (level === 'warn' ? 'Needs a key' : 'Not connected');
    return `<div class="conn-service${ch.enabled ? ' is-on' : ''}" data-conn="${esc(ch.key)}">
      <div class="conn-top">
        <span class="conn-ico" aria-hidden="true">${icon(CONN_ICONS[ch.key] || 'grid')}</span>
        <h3>${esc(ch.label)}</h3>
        <span class="conn-state ${level}"><span class="conn-dot" aria-hidden="true"></span>${word}</span>
      </div>
      <p class="conn-note">${esc(ch.note)}</p>

      ${ch.fields && ch.fields.length ? `<div class="conn-fields">
        ${ch.fields.map((f) => `<label class="conn-field">
          <span>${esc(f.label)}${f.secret && f.set ? ' · set' : ''}</span>
          <span class="conn-pass"><input type="${f.secret ? 'password' : 'text'}" data-conn-field="${esc(f.key)}"
            data-channel="${esc(ch.key)}" placeholder="${esc(f.hint || '')}"
            value="${f.secret ? '' : esc(f.value || '')}" autocomplete="off" ${canEdit ? '' : 'disabled'} />${f.secret ? `<button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button>` : ''}</span>
        </label>`).join('')}
      </div>` : ''}

      ${ch.needsSecret ? `<label class="conn-field conn-key">
        <span>Key${ch.hasSecret ? ' · one is set' : ''}</span>
        <span class="conn-pass"><input type="password" data-conn-key="${esc(ch.key)}" autocomplete="off"
          placeholder="${ch.hasSecret ? 'Leave blank to keep the one you have' : 'Generate or paste the sender\'s key'}"
          ${canEdit ? '' : 'disabled'} /><button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button></span>
      </label><p class="conn-help-line">${ch.hasSecret ? 'One key is set. Leave it blank to keep it.' : 'Paste the key from the channel dashboard, or switch on and one is generated for you.'} <button type="button" class="conn-text-link" data-act="conn-help" data-key="${esc(ch.key)}">How it works</button></p>` : ''}

      <label class="conn-url">
        <span>Posts to</span>
        <input type="text" readonly value="${esc(ch.url)}" data-conn-url="${esc(ch.key)}" />
        <button type="button" class="sc-btn ghost" data-act="conn-copy" data-key="${esc(ch.key)}">Copy</button>
      </label>

      <label class="conn-owner">
        <span>Own what arrives</span>
        <select data-conn-owner="${esc(ch.key)}" ${canEdit ? '' : 'disabled'}>
          <option value="">Nobody: everybody sees it, nobody owns it</option>
          ${OWNERS.map((p) => `<option value="${esc(p.sub)}"${ch.ownerSub === p.sub ? ' selected' : ''}>${esc(p.name || p.email)}${p.dept ? ' \u00b7 ' + esc(p.dept) : ''}</option>`).join('')}
        </select>
        <small>${ch.ownerSub ? 'Every enquiry from this feed lands on them.' : 'An enquiry with no owner is the one nobody rings.'}</small>
      </label>

      <p class="conn-last${ch.lastOk === false ? ' bad' : ''}">
        Last enquiry: ${esc(when(ch.lastAt))}${ch.lastNote ? ` · ${esc(ch.lastNote)}` : ''}
      </p>
      <div class="conn-actions">
        <button class="sc-btn conn-save" data-act="conn-toggle"
          data-key="${esc(ch.key)}" data-on="1" ${canEdit ? '' : 'disabled'}>
          &#10003; Save connection
        </button>
        ${ch.enabled ? `<button class="sc-btn ghost conn-off" data-act="conn-toggle" data-key="${esc(ch.key)}" data-on="0" ${canEdit ? '' : 'disabled'}>Switch off</button>` : ''}
        ${ch.needsSecret ? '' : `<button class="sc-btn ghost" data-act="conn-help" data-key="${esc(ch.key)}">How it works</button>`}
      </div>
      ${S.connHelp === ch.key ? `<p class="conn-setup">${esc(ch.setup)}</p>` : ''}
      ${S.conn && S.conn.secretOnce && S.conn.secretOnce.key === ch.key ? `<div class="conn-once">
        <p>Paste this into ${esc(ch.label)} now - it is shown once and cannot be read back.</p>
        <code>${esc(S.conn.secretOnce.value)}</code>
      </div>` : ''}
    </div>`;
  };

  const panchangOn = !!(S.panchangConn && S.panchangConn.connected);
  const panchangCard = `<div class="conn-service${panchangOn ? ' is-on' : ''}" data-conn="panchang">
      <div class="conn-top">
        <span class="conn-ico" aria-hidden="true">${icon('calendar')}</span>
        <h3>Panchang calendar</h3>
        <span class="conn-state ${S.panchangConn ? (panchangOn ? 'on' : 'warn') : 'off'}"><span class="conn-dot" aria-hidden="true"></span>${S.panchangConn ? (panchangOn ? 'Connected' : 'Needs a key') : 'Checking'}</span>
      </div>
      <p class="conn-note">Tithi, nakshatra and Rahu Kaal under the calendar in Planning. The key lives in the server secret (SHUBH_API_KEY), never in the browser.</p>
      <p class="conn-setup">${panchangOn
        ? 'Connected. Pick any date in the Planning calendar and its panchang appears under the grid.'
        : 'Not connected yet. Add the free Shubh key as the server secret SHUBH_API_KEY (Cloudflare worker settings), then press Refresh. <a href="https://shubh.live/developers" target="_blank" rel="noopener">Get a free key</a>'}</p>
    </div>`;

  return `<div class="conn-page">
    <div class="conn-head">
      <div>
        <h2>Connections</h2>
        <p>${live ? `${live} of ${C.channels.length} switched on.` : 'Nothing is switched on yet.'} Leads from these land in Enquiries, with the phone number as the key so the same person does not arrive twice.</p>
      </div>
      <span class="conn-head-side">
        <span class="conn-count-pill"><i aria-hidden="true"></i>${C.channels.length} available</span>
        <button class="sc-btn ghost" data-act="conn-reload">Refresh</button>
      </span>
    </div>

    <div class="conn-grid">${C.channels.map(card).join('')}${panchangCard}</div>

    <div class="card conn-log">
      <div class="sc-card-head"><div><h2>What arrived</h2><p>The last ${recent.length} messages from every channel.</p></div></div>
      ${recent.length ? `<table class="sc-table">
        <thead><tr><th>When</th><th>Channel</th><th>What happened</th><th>Enquiry</th></tr></thead>
        <tbody>${recent.map((r) => `<tr>
          <td>${esc(fmt(String(r.at || '').slice(0, 10)))}</td>
          <td>${esc((CHANNEL_LABELS[r.channel] || r.channel))}</td>
          <td>${esc(r.note || r.outcome)}</td>
          <td>${r.lead_id ? `<button class="sc-link" data-act="dash-lead" data-id="${esc(r.lead_id)}">Open</button>` : '<span class="muted">-</span>'}</td>
        </tr>`).join('')}</tbody>
      </table>` : `<p class="sc-empty">Nothing yet. The first message a channel delivers appears here, including the ones it could not read.</p>`}
    </div>
  </div>`;
}

const CHANNEL_LABELS = {
  indiamart: 'IndiaMART', website: 'Website form', email: 'Email',
  whatsapp: 'WhatsApp', phone: 'Phone', instagram: 'Instagram',
};

function viewSettings() {
  loadTwoStep();
  loadConnections();
  const me = S.d.me || {};
  const s = S.d.settings || {};
  const users = S.d.users || [];
  // Two different keys, because they answer two different questions. `settings`
  // is "may this account move the plan and the mail"; access control is the
  // matrix itself, and it belongs to the login an admin ticked for it.
  const canEdit = cap('settings');
  const canAccess = canEditAccess(S.d && S.d.me);
  const canPower = cap('users');
  const hasAdmin = users.some((x) => x.active && String(x.role || '') === 'admin');
  // A workspace with no Admin yet has nobody else to finish the setup, so the
  // owner keeps the letterhead until one exists. A viewer does not: the tab is
  // a form they cannot move, and a form that is all locks is not a tab.
  const backOffice = canAccess || (!hasAdmin && FULL_ROLES.includes(me.role));
  // The mail server, the senders and the escalation day are plumbing: the
  // Worker refuses them from anybody else, so the page does not offer them.
  const canPlumb = canEdit && (canAccess || !hasAdmin);
  const nfy = s.notify || { email: false, whatsapp: false, webhook: '', escalate: 2 };
  const tzList = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
  const tzNow = tzList.includes(nfy.tz) ? nfy.tz : 'Asia/Kolkata';
  const channels = (S.d.meta && S.d.meta.channels) || {};
  const outbox = S.d.notifications || [];

  // Planning, Mail and Team are the `settings` tick. Connections is `conn`, and
  // it is the last tab. The two are separate so an admin can hand out the
  // channels without handing out the shop's planning numbers.
  // Planning, Mail and Team are the `settings` tick; Connections is `conn`, and it
  // is the last tab. The two are separate so an admin can hand out the channels
  // without handing out the shop's own planning numbers.
  //
  // Both sets are always drawn, and closed rather than hidden: the fields show
  // greyed with a lock, which is the difference between "you cannot change this"
  // and "this does not exist". Only Connections - which is nothing but a form of
  // keys - is absent entirely for somebody who was never given it.
  const TABS = [
    { id: 'planning', label: 'Planning', icon: 'chart' },
    { id: 'mail', label: 'Mail', icon: 'send' },
    { id: 'team', label: 'Team', icon: 'users' },
    { id: 'activity', label: 'Activity', icon: 'clock' },
  ];
  if (canAccess) TABS.push({ id: 'access', label: 'Access', icon: 'lock' });
  if (backOffice) TABS.push({ id: 'documents', label: 'Documents', icon: 'file' });
  if (canAccess) TABS.push({ id: 'data', label: 'Data', icon: 'gear' });
  // Last, and only for the people ticked for it. Connections is its own point in
  // Access control: it hands out webhook keys, which is a different thing to
  // trust somebody with than the planning numbers.
  if (cap('conn')) TABS.push({ id: 'connections', label: 'Connections', icon: 'link' });

  // Opens on the first tab this account actually has: somebody ticked only for
  // Connections would otherwise land on an empty Planning panel.
  // Opens where the work is, not where the tab bar starts. Activity is a log, so
  // an account holding only `conn` would otherwise land there; the first tab the
  // person can actually change is the one they came for.
  const firstEdit = ['planning', 'connections'].find((id) => TABS.some((t) => t.id === id));
  const tab = TABS.some((t) => t.id === S.settingsTab) ? S.settingsTab : (firstEdit || TABS[0].id);
  const panel = (id, html) => `<div class="set-panel" data-set-panel="${id}"${tab === id ? '' : ' hidden'}>${html}</div>`;

  return `
  ${settingsProfileCard()}
  ${twoStepOpen() ? twoStepCard() : ''}

  <div class="set-tabs" role="tablist" aria-label="Settings">
    ${TABS.map((t) => `<button type="button" role="tab" aria-selected="${tab === t.id}"
      class="set-tab${tab === t.id ? ' on' : ''}" data-act="set-tab" data-tab="${t.id}">
      ${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}
  </div>

  ${cap('conn') ? panel('connections', connectionsPane()) : ''}
  ${panel('planning', planningPane(s, canEdit, canPlumb))}
  ${panel('mail', `${myMailPane()}${mailAdminPane(s, nfy, canEdit, canPlumb, tzNow, channels, outbox)}`)}
  ${panel('team', `${teamPane(canEdit)}${canEdit || canAccess ? assignPane(s, canEdit) : ''}`)}
  ${panel('activity', activityPane())}
  ${canAccess ? panel('access', `<div class="card flush access-card" data-access-card>${accessCardHtml(canAccess, canPower)}</div>`) : ''}
  ${backOffice ? panel('documents', documentsPanel(canEdit)) : ''}
  ${canAccess ? panel('data', dataPane()) : ''}`;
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
  const today = todayLocal();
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
  // The sales desk's search filters as it is typed, without a round trip: the
  // whole board is already in the browser.
  const salesQ = ev.target && ev.target.closest ? ev.target.closest('#salesQ') : null;
  if (salesQ) {
    S.sales = { ...S.sales, q: String(salesQ.value || ''), limit: 0 };
    const host = $('#view');
    if (host) {
      const live = $('#salesQ');
      const keep = live ? live.value : '';
      const pos = live && live.selectionStart !== undefined ? live.selectionStart : null;
      render();
      const again = $('#salesQ');
      if (again) { again.value = keep; if (pos !== null) { try { again.setSelectionRange(pos, pos); } catch (_) { /* not a text input */ } } }
    }
    return;
  }
  const search = ev.target && ev.target.closest ? ev.target.closest('[data-rep-search]') : null;
  if (search) {
    S.repPick = String(search.value || '');
    const host = $('#repPickList');
    if (host) host.innerHTML = repPickRows();
  }
  // A quotation totals as it is typed. Only the amount column and the figures
  // under it are rewritten, so the cursor stays in the box being typed in.
  if (ev.target && ev.target.closest && ev.target.closest('.q-editor')) repaintQuoteTotals();
});

document.addEventListener('change', (ev) => {
  const owner = ev.target && ev.target.closest ? ev.target.closest('[data-act="sales-owner"]') : null;
  if (owner) {
    S.sales = { ...S.sales, owner: owner.value || '', limit: 0 };
    render();
    return;
  }
  // A feed's owner is a <select>, and a select fires change, not click. Doing it
  // in the click delegate is the shape of bug that leaves a dropdown looking
  // saved and saving nothing.
  const feedOwner = ev.target && ev.target.closest ? ev.target.closest('[data-conn-owner]') : null;
  if (feedOwner) { ACTIONS['conn-owner'](feedOwner); return; }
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
    hint: `${o.live.stage} · ${orderMt(o.mt)} MT · ${o.live.rag}`,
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
        <button type="button" class="btn ghost" data-modal-close>${opts.cancelHtml || 'Cancel'}</button>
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

// Order quantities are stored and planned in metric tonnes. The unit picker is
// an input convenience, not a second quantity: prices remain rupees per MT.
function orderQtyMt(raw, unit) {
  const text = String(raw ?? '').trim().replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || (unit !== 'MT' && unit !== 'kg')) return null;
  return unit === 'kg' ? n / 1000 : n;
}

function orderQtyField(name, unitName, value, unit = 'MT', attrs = '') {
  return `<div class="order-qty" data-order-qty>
    <label class="field"><span>Quantity${name === 'mt' ? ' *' : ''}</span><input name="${esc(name)}" type="number" step="any" min="0" inputmode="decimal" value="${esc(value ?? '')}" ${attrs} data-order-qty-value /></label>
    <label class="field"><span>${name === 'mt' ? 'Unit' : 'Weight unit'}</span>${name === 'mt' ? '' : '<span class="order-unit-picker">'}<select name="${esc(unitName)}" data-order-qty-unit aria-label="${name === 'mt' ? 'Quantity unit' : 'Weight unit'}">
      ${unit === '' ? '<option value="" selected>Choose unit</option>' : ''}
      <option value="MT" ${unit === 'MT' ? 'selected' : ''}>${name === 'mt' ? 'MT (tonne)' : 'MT / tonne'}</option>
      <option value="kg" ${unit === 'kg' ? 'selected' : ''}>kg</option>
    </select>${name === 'mt' ? '' : '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'}</label>
    ${name === 'mt' ? '<small data-order-qty-hint>1 MT = 1,000 kg · rate is per MT</small>' : ''}
  </div>`;
}

function paintOrderQty(root) {
  if (!root) return;
  const input = root.querySelector('[data-order-qty-value]');
  const unit = root.querySelector('[data-order-qty-unit]');
  const hint = root.querySelector('[data-order-qty-hint]');
  if (!input || !unit || !hint) return;
  const mt = orderQtyMt(input.value, unit.value);
  const conversion = mt !== null && unit.value === 'kg'
    ? `${mt} MT · rate is per MT`
    : '1 MT = 1,000 kg · rate is per MT';
  hint.textContent = conversion;
}

document.addEventListener('input', (ev) => {
  const root = ev.target.closest && ev.target.closest('[data-order-qty]');
  if (root) paintOrderQty(root);
});
document.addEventListener('change', (ev) => {
  const root = ev.target.closest && ev.target.closest('[data-order-qty]');
  if (root) paintOrderQty(root);
});

function selectField(label, name, value, options) {
  return `<label class="field"><span>${esc(label)}</span>
    <select name="${name}">${options.map(([v, l]) => opt(v, l, value)).join('')}</select></label>`;
}

function orderModal(existing) {
  const o = existing || {};
  if (existing && !canEditOrder(existing)) {
    toast('Only the person who created this order can edit it.', 'warn', 'View only');
    return;
  }
  const s = S.d.settings;
  const canEditDesign = !existing || !orderIsClosedOrComplete(existing);
  const body = `<div class="form-grid">
    ${field('Customer *', 'customer', o.customer)}
    ${field('Project / site', 'project', o.project)}
    ${field('OC / PO number', 'ref', o.ref, 'text', 'placeholder="OC/26-27/231"')}
    ${field('Structure type', 'structure_type', o.structure_type)}
    ${field('kWp', 'kwp', o.kwp, 'number', 'step="0.01" min="0"')}
    ${orderQtyField('mt', 'mt_unit', o.mt)}
    ${field('How many tables', 'tables', o.tables || 1, 'number', 'step="1" min="1" placeholder="1"')}
    ${canEditDesign ? designReadyField(o.design_ready) : ''}
    ${canEditDesign ? designersField(o) : ''}
    ${field('Rate ₹ per MT', 'rate', o.rate, 'number', 'step="0.01" min="0" placeholder="ex-works"')}
    ${field('GST %', 'gst', o.gst, 'number', 'step="0.01" min="0" max="50" placeholder="0 - 50"')}
    ${field('Grand total ₹ (as on document)', 'grand_total', o.grand_total, 'number', 'step="0.01" min="0" placeholder="Leave blank if unknown"')}
    ${selectField('Priority', 'priority', o.priority || 'Medium', [['High', 'High'], ['Medium', 'Medium'], ['Low', 'Low']])}
    ${field('PO date', 'po_date', o.po_date, 'date')}
    ${field('ERP confirmation date', 'conf_date', o.conf_date, 'date')}
    ${field('Customer due date', 'due_date', o.due_date, 'date')}
    ${salesOwnerField('pushOwnerList', o.sales_owner)}
    ${field('Design days override', 'o_des', o.o_des, 'number', `step="1" min="0" placeholder="${s.dur.des}"`)}
    ${field('Procurement days override', 'o_pro', o.o_pro, 'number', `step="1" min="0" placeholder="${s.dur.pro}"`)}
    ${field('Production days override', 'o_prd', o.o_prd, 'number', 'step="1" min="0" placeholder="auto"')}
    <label class="field wide"><span>Remarks</span><textarea name="remarks">${esc(o.remarks)}</textarea></label>
  </div>${existing ? documentValuesEditorHtml(o.document_values) : ''}`;

  modal({
    title: existing ? `Edit ${o.id}` : 'New order',
    sub: existing ? 'Changing any field re-plans every downstream date.' : 'The schedule is built from the confirmation date and the MT quantity.',
    body,
    submit: existing ? 'Save changes' : 'Create order',
    wide: true,
    async onSubmit(data, form) {
      if (!data.customer || !data.customer.trim()) throw new Error('Customer is required');
      const quantityMt = orderQtyMt(data.mt, data.mt_unit);
      if (quantityMt === null || quantityMt <= 0) throw new Error('Quantity must be a number greater than zero; select MT or kg');
      data.mt = quantityMt;
      delete data.mt_unit;
      // Blank is "not priced yet" and is allowed. A number that is not a price
      // is refused here rather than stored and printed on an invoice later.
      if (data.rate !== '' && data.rate !== undefined && !(Number(data.rate) >= 0)) {
        throw new Error('Rate must be a number of rupees per MT, or left blank');
      }
      if (data.grand_total !== '' && data.grand_total !== undefined && !(Number.isFinite(Number(data.grand_total)) && Number(data.grand_total) >= 0)) {
        throw new Error('Grand total must be a non-negative amount, or left blank');
      }
      if (data.gst !== '' && data.gst !== undefined && !(Number(data.gst) >= 0 && Number(data.gst) <= 50)) {
        throw new Error('GST must be between 0 and 50 percent, or left blank');
      }
      // The Design intake fields are absent from a terminal-order correction
      // form. Do not synthesize an empty designers list: that is itself a
      // workflow write and would block otherwise-permitted commercial fixes.
      const designReadyControl = form.querySelector('[data-pick="design_ready"]');
      if (designReadyControl) {
        const ready = String(data.design_ready || '') === 'yes';
        const designers = ready ? pickedDesigners(form) : [];
        if (ready && !designers.length) throw new Error('Tick the designers who made the drawing');
        data.designers = designers;
      }
      const sourceEditor = form.querySelector('[data-document-values]');
      if (sourceEditor) data.document_values = readDocumentValues(sourceEditor);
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
  document.querySelector('#modalForm')?.addEventListener('click', documentValuesClick);
}

function dispatchModal(orderId) {
  const open = (S.d.orders || []).filter(dispatchEntryOrderAllowed);
  const body = `<div class="form-grid">
    ${selectField('Order *', 'order_id', orderId || '', open.map((o) => [o.id, `${o.id} - ${o.customer || ''} (${orderMt(o.mt)} MT)`]))}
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
    sub: 'Accounts are created in Administration.',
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
const AI_NEEDS_CONFIRM = /^(delete_|update_user$|update_order$|update_enquiry$)/;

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
      content: `Hi ${person} - I'm the ARS software assistant. Ask me about an order, a delay, an approval, anyone's workload, who did what today, an enquiry or the pipeline, or anything about solar and structures. To get something done ("open this order", "add an enquiry", "mark design done", "give the design to Rushikesh"), just say it and I'll do it.`,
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
    + (AI.busy ? `<div class="ai-msg assistant typing"><span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(AI.note || 'Thinking')}</span></div>` : '')
    + (AI.log.length === 1 && !AI.busy && !AI.pending ? `<div class="ai-chips">${aiStarters().map((q) => `<button type="button" class="ai-chip" data-act="ai-ask" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : '');
  log.scrollTop = log.scrollHeight;
}

/** Run one step the model asked for, and say what happened. */
async function aiRunStep(step) {
  AI.busy = true;
  renderAi();
  try {
    const res = await apiWithDelta('/api/ai/act', 'POST', step, { timeout: 60000 });
    apply(res);
    if (/_enquiry$/.test(String(step.act))) loadSales(true);   // the Sales screen reads its own list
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

/** A bare 502/503/504 (no message of ours) or a dropped connection is a hiccup, not an answer. */
function aiTransient(e) {
  if (!e) return false;
  const s = Number(e.status);
  return (!e.code && (s === 502 || s === 503 || s === 504)) || e.name === 'TypeError';
}
/** What to say when the assistant could not answer: our own messages as they are, a sentence for anything else. */
function aiErrorText(e) {
  const s = Number(e && e.status);
  if (e && e.code) return e.message || 'The assistant is unavailable.';
  if (e && e.name === 'TypeError') return 'No connection to the server. Check the network and send it again.';
  if (s >= 500) return `The assistant is not reachable just now (${s}). Your question is back in the box - send it again in a minute.`;
  return (e && e.message) || 'The assistant is unavailable.';
}
/** A few questions worth asking, so an empty chat shows what it can do. Enquiry ones only for people who work in Sales. */
function aiStarters() {
  const q = ['Which orders are late?', 'Who did what today?'];
  if (cap('lead')) q.push('How many enquiries are open?', 'Which follow-ups are overdue?', 'What is the open pipeline worth?');
  return q.slice(0, 4);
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
    const ask = () => apiWithDelta('/api/ai/chat', 'POST', { message: msg, history: AI.log.slice(-9, -1) }, { timeout: 45000 });
    let res;
    try {
      res = await ask();
    } catch (e) {
      if (!aiTransient(e)) throw e;
      // Nothing was done on the first try (the Worker only answers, the browser acts), so asking again is safe.
      AI.note = 'The server hiccuped - trying once more\u2026';
      renderAi();
      await new Promise((r) => setTimeout(r, 1600));
      AI.note = '';
      res = await ask();
    }
    reply = String((res && res.reply) || '');
    action = (res && res.action) || null;
  } catch (e) {
    AI.log.push({ role: 'assistant', content: aiErrorText(e), error: true });
    if (input && !input.value) input.value = msg;   // the question is not lost
  } finally {
    AI.note = '';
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
      toast('Request sent to the office', 'ok');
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

