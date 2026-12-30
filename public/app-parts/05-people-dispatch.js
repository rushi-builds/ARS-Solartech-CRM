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
    <p class="sub-line" style="margin:8px 18px 14px">Counts come from stage assignments: open = still to do, overdue = past its planned date, done = finished in the last 30 days.</p>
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
    if (!sub || p.away || seen.has(sub)) continue;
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

