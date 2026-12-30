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
  if (S.d && S.d.analytics && (!A.data || !A.lastFetch || S.d.analytics !== A.data)) {
    // The snapshot's own figures are the same pure function the route serves, on
    // the same enriched rows. Adopting them stamps the cache so opening the tab
    // does not also fire `/api/analytics` - another full order book read for a
    // number that just arrived in this payload. `analytics-retry` still forces
    // a fresh read when somebody wants one.
    A.data = S.d.analytics;
    A.lastFetch = Date.now();
    A.failedAt = 0;
    A.error = '';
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
    routeRow('admin', 'Office report', 'the system mail, to the office - not the owner'),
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
    : `<p class="sub-line" style="margin:0 0 4px">Nothing saved. A line rides at the foot of that morning's briefing, never as a second mail.</p>`;

  return `
  <div class="card mail-card" style="margin-top:14px">
    <div class="mail-head">
      <div class="lead">
        <span class="mail-ico">${icon('send')}</span>
        <div>
          <div class="inline" style="gap:8px">
            <h3 class="set-h" style="margin:0">Email</h3>
            <span class="pill-amber">Office only</span>
          </div>
          <p class="set-line">The morning briefing, the alerts, and who gets them.</p>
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
        <div class="mail-sect-head"><b>What goes out</b><span class="hint">one switch per kind of mail</span></div>
        <div class="mail-features">
          <div class="mail-feat-head"><b>Every morning</b><span>One mail, at the dispatch time above</span></div>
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
            <label class="switch small"><input type="checkbox" data-notify="digestOnlyWithWork" ${mailOn && nfy.digestOnlyWithWork !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Skip people who have nothing to read</b>
              <p>Nothing of their own and nothing waiting in their department - no mail that morning.</p>
            </div>
            <span class="pill-time${mailOn ? '' : ' is-off'}">${mailOn && nfy.digestOnlyWithWork !== false ? 'Quiet' : 'Everyone'}</span>
          </div>

          <div class="mail-feat-head"><b>The moment it happens</b><span>Straight away, whatever the schedule says</span></div>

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
              <b>Office report</b>
              <p>Sign-ins, access requests, refused mail, late steps and gaps - to the office, not the owner.</p>
            </div>
            <span class="pill-time${mailOn && nfy.adminReport ? '' : ' is-off'}">${esc(adminAt)}</span>
          </div>

          <div class="mail-feature">
            <label class="switch small"><input type="checkbox" data-notify="adminInstant" ${mailOn && nfy.adminInstant !== false ? 'checked' : ''} ${kidsDis} />
              <span class="switch-track"><span class="switch-dot"></span></span></label>
            <div class="feature-main">
              <b>Security &amp; user incidents</b>
              <p>An account created, a role or password changed, repeated wrong passwords - to the office, the moment it happens. Never the owner.</p>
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
              // The department's own answer, in one picker: everyone on the
              // floor, or only one role on it. It is read off the switches
              // below, so the picker can never say something the row does not -
              // and it is a shortcut, not a second copy of the truth.
              const roles = [...new Set(people.map((u) => String(u.role || 'viewer')))];
              const muted = people.filter((u) => mute.has(String(u.sub)));
              const unmuted = people.filter((u) => !mute.has(String(u.sub)));
              let deptRole = '';
              if (muted.length && unmuted.length) {
                const only = [...new Set(unmuted.map((u) => String(u.role || 'viewer')))];
                if (only.length === 1) deptRole = only[0];
              } else if (muted.length && !unmuted.length) {
                deptRole = ''; // everyone off is not a role
              }
              return `
              <div class="mail-dept">
                <div class="mail-dept-head">
                  <span class="mail-dept-name">${esc(dept)}</span>
                  <span class="mail-dept-count">${mailOn ? on : 0}/${people.length}</span>
                  <label class="mail-dept-pick" title="Mail everyone in this department, or only one role">
                    <select data-dept-role="${esc(dept)}" ${kidsDis} aria-label="Who on ${esc(dept)} gets mail">
                      <option value=""${deptRole === '' ? ' selected' : ''}>Everyone</option>
                      ${roles.map((r) => `<option value="${esc(r)}"${deptRole === r ? ' selected' : ''}>${esc(roleLabel(r))} only</option>`).join('')}
                    </select>
                  </label>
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
                    <input type="checkbox" data-mail-person="${esc(u.sub)}" data-role="${esc(u.role || 'viewer')}"
                           ${off ? '' : 'checked'} ${kidsDis}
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
              One mail from the office address to the team, or to one department. Somebody who switched
              mail off does not get it.
            </p>
          </div>
          <span class="pill-time">Office</span>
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
            <p class="sub-line" style="margin-top:3px">One mail each: their login, their password, one button in. The office inbox gets a copy.</p>
          </div>
          <span class="pill-time">Office</span>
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

// One role, one floor: the shortcut behind the department's picker. It moves the
// same checkboxes All on / All off move - so a person can still be switched
// individually afterwards, and nothing is saved until Save.
function deptRole(select) {
  const block = select.closest('.mail-dept');
  if (!block) return;
  const want = String(select.value || '');
  let touched = 0;
  for (const box of block.querySelectorAll('[data-mail-person]')) {
    const on = want === '' || String(box.getAttribute('data-role') || '') === want;
    if (box.checked !== on) { box.checked = on; touched++; }
  }
  refreshMailPeopleCount();
  const dept = select.getAttribute('data-dept-role') || 'This department';
  if (!touched) return;
  const label = want ? select.options[select.selectedIndex].textContent.trim() : 'Everyone';
  const mute = Array.from(document.querySelectorAll('[data-mail-person]'))
    .filter((b) => !b.checked).map((b) => b.getAttribute('data-mail-person'));
  saveNotifyExtra({ mailMute: mute }, `${dept}: ${label}`);
}

/* ── access control, one person at a time ─────────────────────── */

/**
 * The fifteen actions the app itself checks, in the order the floor reads them:
 * what comes in (New order), the stages in order, the paper, then the powers.
 * Delete is last on purpose - everything an admin invents is added under it.
 */
const ACCESS_BASE = [
  ['order', 'New order'], ['quote_read', 'Read quotations'], ['quote_write', 'Create and edit quotations'], ['sal', 'Sales handover'], ['des', 'Design'], ['apr', 'Design approval'],
  ['das', 'Design reassign'],
  ['mat', 'Material'], ['ps', 'Prod start'], ['pf', 'Prod done'], ['qc', 'QC'],
  ['dsp', 'Dispatch ready'], ['disp', 'Dispatch log'], ['send', 'Send documents'],
  ['assign_purchase', 'Assign purchase work'], ['assign_production', 'Assign production work'],
  ['assign_qc', 'Assign QC work'], ['assign_dispatch', 'Assign dispatch work'],
  ['assign_control', 'Assign control'],
  ['hold', 'Hold order'], ['ovr', 'Overrides'], ['users', 'Users'],
  // The sales desk's three acts, in the order a lead travels: record it, give it
  // a next date, end it. Split from the screen for the reason spelled out in
  // `plan.ts`: reading the board and deciding a deal is dead are different
  // amounts of trust.
  ['lead', 'Record an enquiry'], ['lfup', 'Set a follow-up'], ['lwon', 'Close a deal won or lost'],
  ['settings', 'Settings'], ['approve', 'Final approval'], ['delete', 'Delete'],
  ['profile_activity', 'View sign-in and usage history'],
  // Settings is two ticks because it is two jobs: the shop's numbers, and the
  // channels that let the outside world write into the desk. `ovr` follows
  // `settings` in the same tab, so it is listed once, above, where it was.
  ['conn', 'Connections'],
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
const PAGE_OF_VIEW = {
  dashboard: 'page_dashboard', orders: 'page_orders', design: 'page_design', dispatch: 'page_dispatch',
  purchase: 'page_purchase', production: 'page_production', qc: 'page_qc', dispatchdesk: 'page_dispatchdesk',
  reports: 'page_reports', report: 'page_reports', customers: 'page_customers',
  quotes: 'page_quotations',
  // Its own tick, not the order book: see page_sales in plan.ts for why the two
  // audiences are different.
  sales: 'page_sales',
  capacity: 'page_capacity', analytics: 'page_analytics', users: 'page_users',
  settings: 'page_settings', activity: 'page_activity', sessions: 'page_sessions',
  kit: 'page_dispatch',
};
const isPageKey = (key) => String(key).startsWith('page_');
/** May this account open that screen? The Worker answered it for everybody. */
function canPage(view) {
  const key = view === 'report' && S.report && S.report.kind === 'quote'
    ? 'page_quotations' : PAGE_OF_VIEW[view];
  if (!key) return true;          // the order drawer, a document: not screens
  const caps = (S.d && S.d.capabilities) || {};
  // A build of the Worker that has never heard of page ticks sends no such key,
  // and a tab newer than the Worker must not lock itself out of every screen
  // while the deploy lands: a key that is absent means "no opinion, show it".
  // An explicit false - the server's own answer - is what hides a page.
  if (!(key in caps)) return true;
  // Settings is one screen holding two ticks, so the door opens for either of
  // them and the tab bar inside decides which rooms are there. Holding
  // Connections without the planning numbers must open Settings on Connections,
  // not a tab whose only content refuses to save.
  if (key === 'page_settings' && (caps.conn || caps.settings || canEditAccess(S.d && S.d.me))) return true;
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

/**
 * Every key the card can save: the actions, then the screens.
 *
 * The screens come from the same catalogue the rail is drawn from, so a screen
 * the Worker knows about is a screen this card can save - the two lists used to
 * be written separately, and the day a desk was added the access card quietly
 * stopped being able to give it.
 */
function accessKeys() {
  return [...accessCatalogue().map(([k]) => k), ...accessPages().flatMap(pagePoints)];
}

/**
 * The points one page holds: its door (when it is a screen) then its acts.
 *
 * Workspace is not a screen - nothing opens into it - so it has no door. It used
 * to draw one, and the Worker dropped the tick on every save: an "Open
 * Workspace" box that came back unticked the next morning.
 */
function pagePoints(p) {
  const acts = Array.isArray(p.controls) ? p.controls : [];
  return ['page_workspace', 'profile_card'].includes(p.key) ? acts.slice() : [p.key, ...acts];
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
  // "All departments" is a subject, not a department: it must not be folded onto
  // a real one, and it has no members.
  if (ui.dept === ACCESS_ALL_DEPTS) {
    ui.sub = '';
    ui.scope = '';
    return ui;
  }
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

/**
 * "All departments" is a subject like any other: something to do for the whole
 * shop at once. It is written as one rule per floor, so a floor keeps the points
 * nobody else needed - ticking here adds to everyone, unticking takes away from
 * everyone, and nothing else moves.
 */
const ACCESS_ALL_DEPTS = '__all__';

/** One person, one permission list across all their Management departments. */
function accessUnified(person) {
  return !!person && deptListOf(person).length > 1
    && deptListOf(person).some((d) => foldDeptUi(d).toLowerCase() === 'management');
}

/** The floors that exist in practice: people on them, or a rule already written. */
function accessLiveDepts() {
  const rules = (S.d && S.d.settings && S.d.settings.accessDept) || {};
  return accessDepts().filter((d) => accessPeopleInDept(d).length
    || Object.keys(rules).some((k) => foldDeptUi(k).toLowerCase() === d.toLowerCase()));
}

/** What one floor's rule says - else what its people's roles say. */
function accessDeptKeys(dept) {
  const s = (S.d && S.d.settings) || {};
  const cat = accessKeys();
  const rules = s.accessDept || {};
  const key = Object.keys(rules).find((d) => foldDeptUi(d).toLowerCase() === String(dept).toLowerCase());
  const list = key && Array.isArray(rules[key]) ? rules[key] : accessRolePreview(dept);
  return list.filter((k) => cat.includes(k));
}

/** The points every floor holds: what "everyone" means on this screen. */
function accessEveryoneKeys() {
  const depts = accessLiveDepts();
  if (!depts.length) return [];
  const lists = depts.map(accessDeptKeys);
  return lists[0].filter((k) => lists.every((l) => l.includes(k)));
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

/* ── One Save, and nothing before it ────────────────────────────────
 * The card is an editor, not a switchboard. A click moves the screen; the
 * record moves when Save is pressed, and not one moment before. The working
 * copy is S.d.settings itself - so a tick, a department, a new access and the
 * page it lives on are all read from one place while somebody works - and
 * `staged.before` is the copy put back if they press Discard or the save fails.
 *
 * It used to be a draft over the ticks only, wiped the moment somebody changed
 * department. Ten ticks into a floor-wide list, one glance at a person threw
 * them away silently, and the Save that followed wrote whatever was left.
 */
const ACCESS_STAGED_GROUPS = ['access', 'accessPeople', 'accessDept', 'accessGrants', 'accessCustom', 'profileDepts'];
const accessClone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));

/** The working copy, when there is one. */
function accessStaged() {
  return (S.accessUI && S.accessUI.staged) || null;
}

/** A cached server baseline cannot describe other unsaved matrix changes. */
function accessBaselineReady(sub) {
  if (!Array.isArray((S.d.accessPersonCaps || {})[sub])) return false;
  const st = accessStaged();
  if (!st) return true;
  const current = S.d.settings || {};
  return ['access', 'accessDept', 'accessGrants', 'accessCustom'].every((k) =>
    JSON.stringify(current[k] ?? null) === JSON.stringify(st.before[k] ?? null))
    && !st.users[sub];
}

/** The first click opens the working copy; every click after it adds a line. */
function accessStageBegin(note) {
  const ui = accessUi();
  if (!ui.staged) {
    const s = S.d.settings || {};
    const before = {};
    for (const k of ACCESS_STAGED_GROUPS) before[k] = accessClone(s[k]);
    ui.staged = { before, notes: [], users: {} };
  }
  if (note) accessStageNote(note);
  return ui.staged;
}

/** One line for the bar: what is waiting to be saved, in the shop's words. */
function accessStageNote(text) {
  const st = S.accessUI && S.accessUI.staged;
  if (!st || !text) return;
  if (!st.notes.includes(text)) st.notes.push(text);
}

/** An account whose departments move with these ticks, remembered for the save. */
function accessStageUserBefore(sub) {
  const st = accessStageBegin();
  if (st.users[sub]) return;
  const u = (S.d.users || []).find((x) => String(x.sub) === String(sub)) || {};
  st.users[sub] = { dept: u.dept || null, depts: accessClone(deptListOf(u)) };
}

/** Put everything back the way it was, exactly. */
function accessDiscardStaged(silent) {
  const st = accessStaged();
  if (!st) return;
  const s = (S.d.settings = S.d.settings || {});
  for (const k of ACCESS_STAGED_GROUPS) {
    if (st.before[k] === null) delete s[k];
    else s[k] = accessClone(st.before[k]);
  }
  for (const [sub, was] of Object.entries(st.users || {})) {
    S.d.users = (S.d.users || []).map((u) => (String(u.sub) === String(sub)
      ? { ...u, dept: was.dept, depts: JSON.stringify(was.depts || []) } : u));
  }
  const ui = accessUi();
  ui.staged = null;
  ui.diff = '';
  refreshAccessCard();
  if (!silent) toast('Changes discarded', 'ok');
}

/** The ticks, written to the working copy - never to a draft that can vanish. */
function stageAccessKeys(keys, force = null) {
  const ui = accessUi();
  const cat = new Set(accessKeys());
  const out = [];
  for (const k of keys) if (cat.has(k) && !out.includes(k)) out.push(k);
  const s = (S.d.settings = S.d.settings || {});
  accessStageBegin();
  const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
  if (ui.sub && ui.scope && !accessUnified(person)) {
    const grants = { ...(s.accessGrants || {}) };
    grants[ui.sub] = { ...(grants[ui.sub] || {}), [ui.scope]: out };
    s.accessGrants = grants;
  } else if (ui.sub) {
    s.accessPeople = { ...(s.accessPeople || {}), [ui.sub]: out };
  } else if (ui.dept === ACCESS_ALL_DEPTS) {
    // Everyone together: the change lands on every floor, and the points only
    // some floors needed stay exactly where they are.
    const prev = accessEveryoneKeys();
    const added = out.filter((k) => !prev.includes(k));
    const removed = prev.filter((k) => !out.includes(k));
    if (force && force.on && !added.includes(force.key)) added.push(force.key);
    if (force && !force.on && !removed.includes(force.key)) removed.push(force.key);
    const dept = { ...(s.accessDept || {}) };
    for (const name of accessLiveDepts()) {
      const cur = accessDeptKeys(name);
      for (const old of Object.keys(dept)) {
        if (foldDeptUi(old).toLowerCase() === name.toLowerCase()) delete dept[old];
      }
      // A floor that already has a point keeps it once: adding a point for
      // everybody must not write the same key twice into a rule.
      dept[name] = [...cur.filter((k) => !removed.includes(k)), ...added.filter((k) => !cur.includes(k))];
    }
    s.accessDept = dept;
    // Everyone means every account, including personal overrides, granted floors
    // and people without a department. Change only the selected points.
    const update = (list) => [...(list || []).filter((k) => !removed.includes(k)), ...added.filter((k) => !(list || []).includes(k))];
    s.access = Object.fromEntries(Object.entries(s.access || {}).map(([role, list]) => [role, update(list)]));
    s.accessPeople = Object.fromEntries(Object.entries(s.accessPeople || {}).map(([sub, list]) => [sub, update(list)]));
    s.accessGrants = Object.fromEntries(Object.entries(s.accessGrants || {}).map(([sub, floors]) =>
      [sub, Object.fromEntries(Object.entries(floors || {}).map(([floor, list]) => [floor, update(list)]))]));
  } else {
    const dept = { ...(s.accessDept || {}) };
    for (const name of Object.keys(dept)) {
      if (foldDeptUi(name).toLowerCase() === String(ui.dept).toLowerCase()) delete dept[name];
    }
    dept[ui.dept] = out;
    s.accessDept = dept;
  }
  return out;
}

/**
 * What this subject may do today, straight from the saved lists.
 *
 * The screen keeps a working copy while somebody is editing (a page tab is a
 * repaint, and a repaint must not throw away a tick), so `accessTicked` reads the
 * working copy and this reads the truth underneath it.
 */
function accessEffective(ui) {
  const s = (S.d && S.d.settings) || {};
  const cat = accessKeys();
  if (!ui.sub && ui.dept === ACCESS_ALL_DEPTS) return accessEveryoneKeys();
  if (!ui.sub) {
    // "All" edits the department's own rule. With no rule yet, the screen shows
    // what those people can do today (their roles) so nothing looks empty that
    // is not - saving is what turns the preview into a rule.
    const rules = s.accessDept || {};
    const key = Object.keys(rules).find((d) => foldDeptUi(d).toLowerCase() === String(ui.dept).toLowerCase());
    if (key && Array.isArray(rules[key])) return rules[key].filter((k) => cat.includes(k));
    return accessRolePreview(ui.dept).filter((k) => cat.includes(k));
  }
  const personForUnified = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
  if (accessUnified(personForUnified)) {
    const own = (s.accessPeople || {})[ui.sub];
    if (Array.isArray(own)) return own.filter((k) => cat.includes(k));
    const effective = (S.d.accessPersonCaps || {})[ui.sub];
    return Array.isArray(effective) ? effective.filter((k) => cat.includes(k)) : [];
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


/** What the card is holding for this subject: the working copy, never a draft. */
function accessTicked(ui) {
  return accessEffective(ui);
}

/** The page a control belongs to - one page owns a control, always. */
function pageOwning(key) {
  return accessPages().find((p) => (p.controls || []).includes(key)) || null;
}

/** One control ticked or unticked, and the page it lives on follows it. */
function applyTick(key, on) {
  const ui = accessUi();
  const list = accessTicked(ui);
  const owner = pageOwning(key);
  const rest = list.filter((k) => k !== key && !(key === 'quote_read' && !on && k === 'quote_write'));
  const label = POINT_LABEL[key] || key;
  accessStageBegin();
  if (!on) {
    accessStageNote(`${owner ? owner.label + ': ' : ''}\u2212 ${label}`);
    return stageAccessKeys(rest, ui.dept === ACCESS_ALL_DEPTS && !ui.sub ? { key, on: false } : null);
  }
  const next = [...rest, key];
  // A control without its page is a permission nobody can use - the screen it
  // acts on would be hidden. Ticking one opens its page; unticking them all
  // leaves the page itself, because "view only" is a real answer.
  if (owner && !next.includes(owner.key)) next.push(owner.key);
  if (key === 'quote_write' && !next.includes('quote_read')) next.push('quote_read');
  accessStageNote(`${owner ? owner.label + ': ' : ''}+ ${label}`);
  return stageAccessKeys(next);
}

/**
 * What changed, point by point.
 *
 * On this screen the difference *is* the decision: "Orders: + Hold an order" is a
 * sentence somebody can check against the meeting, and "Full" is not.
 */
function accessDiffText(before, after) {
  const nameOf = (k) => {
    const p = accessPages().find((x) => x.key === k);
    if (p) return `Open ${p.label}`;
    const custom = accessCatalogue().find(([key]) => key === k);
    return POINT_LABEL[k] || (custom ? custom[1] : k);
  };
  const added = after.filter((k) => !before.includes(k)).map(nameOf);
  const gone = before.filter((k) => !after.includes(k)).map(nameOf);
  const parts = [];
  if (added.length) parts.push(`+ ${added.join(', ')}`);
  if (gone.length) parts.push(`- ${gone.join(', ')}`);
  return parts.join(' · ');
}

/**
 * The door to a page, opened or closed.
 *
 * Closing it takes the page's own points with it: a permission nobody can reach
 * is a tick that lies, and an admin who closes Orders should not have to hunt for
 * the five boxes underneath it.
 */
function applyPageTick(key, on) {
  const page = accessPages().find((p) => p.key === key);
  if (!page) return;
  const owned = new Set([page.key, ...(page.controls || [])]);
  const rest = accessTicked(accessUi()).filter((k) => !owned.has(k));
  accessStageBegin();
  accessStageNote(on ? `${page.label}: opened` : `${page.label}: closed, with its points`);
  return stageAccessKeys(on ? [...rest, page.key, ...(page.key === 'page_quotations' ? ['quote_read'] : [])] : rest);
}

function refreshAccessCard() {
  const host = document.querySelector('[data-access-card]');
  if (!host) return;
  host.innerHTML = accessCardHtml(canEditAccess(S.d && S.d.me), cap('users'));
}

/**
 * The access card.
 *
 * Department → (All | one person) → the ticks that apply. "All" edits the
 * department's own rule, which every account in that department follows; a person
 * overrides it for themselves. The screen says which of the two is in force.
 */
/* ── The pages, as the Access screen shows them ────────────────────
 * The Worker sends the catalogue (`meta.pages`), so a page that exists is a tab
 * here and a control that exists is under it. This table is only the fallback
 * for a client that met a Worker too old to send it: the same twelve screens,
 * in the same order, with the controls each one draws.
 */
const ACCESS_PAGE_FALLBACK = [
  { key: 'page_dashboard', label: 'Dashboard', group: 'Work', controls: [] },
  { key: 'page_orders', label: 'Orders', group: 'Work', controls: ['order', 'sal', 'hold', 'assign_control', 'approve', 'delete'] },
  { key: 'page_quotations', label: 'Quotations', group: 'Work', controls: ['quote_read', 'quote_write'] },
  // Its own screen, and its own controls: an enquiry is worked (logged, moved,
  // closed) but a lead never becomes an order from here - that act stays under
  // Orders, because putting work on the plant is a different promise.
  { key: 'page_sales', label: 'Sales & CRM', group: 'Work', controls: ['lead', 'lfup', 'lwon'] },
  { key: 'page_design', label: 'Design desk', group: 'Work', controls: ['des', 'apr', 'das'] },
  { key: 'page_purchase', label: 'Purchase desk', group: 'Work', controls: ['mat', 'assign_purchase'] },
  { key: 'page_production', label: 'Production desk', group: 'Work', controls: ['ps', 'pf', 'assign_production'] },
  { key: 'page_qc', label: 'QC desk', group: 'Work', controls: ['qc', 'assign_qc'] },
  { key: 'page_dispatchdesk', label: 'Dispatch desk', group: 'Work', controls: ['dsp', 'assign_dispatch'] },
  { key: 'page_dispatch', label: 'Dispatch log', group: 'Work', controls: ['disp', 'send'] },
  { key: 'page_reports', label: 'Reports', group: 'Work', controls: [] },
  { key: 'page_customers', label: 'Customers', group: 'Work', controls: [] },
  { key: 'page_capacity', label: 'Capacity plan', group: 'Work', controls: [] },
  { key: 'page_analytics', label: 'Analytics', group: 'Work', controls: [] },
  { key: 'page_users', label: 'Users & roles', group: 'Administration', controls: ['users'] },
  { key: 'profile_card', label: 'Profile card', group: 'Administration', controls: ['profile_activity'] },
  { key: 'page_settings', label: 'Settings', group: 'Administration', controls: ['settings', 'conn', 'ovr'] },
  { key: 'page_activity', label: 'Activity', group: 'Administration', controls: [] },
  { key: 'page_sessions', label: 'Sessions & devices', group: 'Administration', controls: [] },
];
const WORKSPACE_PAGE = { key: 'page_workspace', label: 'Workspace', group: 'Work', controls: [] };

/** Every page, in the order the sidebar shows them, plus Workspace at the end. */
function accessPages() {
  const sent = S.d && S.d.meta && Array.isArray(S.d.meta.pages) ? S.d.meta.pages : null;
  const list = (sent && sent.length ? sent : ACCESS_PAGE_FALLBACK)
    .filter((p) => p && p.key)
    .map((p) => ({ ...p, controls: Array.isArray(p.controls) ? p.controls : [] }));
  // An access the office invented belongs to the page it was added on, and the
  // ones added before pages were recorded - signing in above all - live in
  // Workspace, the page that is not a screen.
  const claimed = new Set(list.flatMap((p) => p.controls || []));
  const perPage = new Map();
  const loose = [];
  for (const d of ((S.d && S.d.settings && S.d.settings.accessCustom) || [])) {
    const key = d && d.key;
    if (!key || claimed.has(key) || key === 'login') continue;
    const page = list.some((p) => p.key === d.page) ? d.page : '';
    if (page) {
      if (!perPage.has(page)) perPage.set(page, []);
      perPage.get(page).push(key);
    } else {
      loose.push(key);
    }
  }
  const hasLogin = accessCatalogue().some(([k]) => k === 'login');
  const extra = [...(hasLogin ? ['login'] : []), ...loose];
  const out = list.map((p) => ({ ...p, controls: [...(p.controls || []), ...(perPage.get(p.key) || [])] }));
  out.push({ ...WORKSPACE_PAGE, controls: extra });
  return out;
}

/**
 * Every permission, in the words the work uses for the act.
 *
 * The screen used to offer three answers over a list of keys - "Everything" on
 * Orders - and nobody can check a word like that, so each key is a sentence. The office asks narrower
 * questions: may this person add an order? hold one? delete one? So each key has
 * its own sentence, and the panel is a list of those sentences.
 */
const POINT_LABEL = {
  order: 'Add an order',
  quote_read: 'Read quotations',
  quote_write: 'Create and edit quotations',
  sal: 'Confirm the sale',
  hold: 'Hold an order',
  approve: 'Approve the final date',
  delete: 'Delete an order',
  des: 'Work the design',
  apr: 'Approve the drawing',
  das: 'Reassign the design',
  mat: 'Book material',
  ps: 'Start production',
  pf: 'Finish production',
  qc: 'Record QC',
  dsp: 'Mark ready to dispatch',
  disp: 'Log a dispatch',
  send: 'Send documents to a customer',
  // The Sales & CRM board's three acts: an enquiry, its follow-up, and the
  // judgement that a deal is won or lost. Without these, Save would name the
  // keys (`lead`, `lfup`, `lwon`) to the person reading it.
  lead: 'Record an enquiry',
  lfup: 'Set a follow-up',
  lwon: 'Close a deal won or lost',
  users: 'Add people and change access',
  profile_activity: 'View sign-in and active usage history',
  settings: 'Change the planning numbers',
  ovr: 'Override a step',
  login: 'Sign in',
};

/** The page the panel is showing - the last one looked at, or the first. */
function accessPageNow(pages) {
  if (!S.accessUI) S.accessUI = { dept: '', sub: '', scope: '', draft: null };
  const key = S.accessUI.page;
  // Open on a page that has something to decide. A card that opens on Dashboard
  // - three ways to say "yes" about a screen with no controls - teaches nothing
  // about what this screen does.
  return pages.find((p) => p.key === key)
    || pages.find((p) => (p.controls || []).length)
    || pages[0];
}

/**
 * The access card: the pages down the left, the chosen page's controls on the
 * right.
 *
 * The question the screen answers is "what may this person do on this screen?",
 * so it is asked that way - a page at a time, with the controls that page
 * actually draws. Each control is one point, named the way the shop names the
 * act - "Add an order", "Hold an order" - because a tick beside a sentence can
 * be checked and a word like "Everything" cannot.
 */
function accessCardHtml(canEdit, canPower) {
  const s = (S.d && S.d.settings) || {};
  const peopleAccess = s.accessPeople || {};
  const deptRules = s.accessDept || {};
  const ui = accessUi();
  if (ui.saving) canEdit = false;
  const catalog = new Map(accessCatalogue());
  const body = accessTicked(ui);
  const people = accessPeopleInDept(ui.dept);
  const person = ui.sub ? people.find((p) => p.sub === ui.sub) : null;
  const isMe = !!(person && person.sub === S.d.me.sub);
  const ownList = !!(person && Array.isArray(peopleAccess[person.sub]));
  const ruleKey = Object.keys(deptRules).find((d) => foldDeptUi(d).toLowerCase() === String(ui.dept).toLowerCase());
  const deptRule = ruleKey ? deptRules[ruleKey] : null;
  const ownerSel = !!(person && person.role === 'owner');
  const unified = accessUnified(person);
  const otherDept = unified && foldDeptUi(ui.dept).toLowerCase() !== 'management';
  const baselineMissing = unified && !ownList && !accessBaselineReady(person.sub);
  const locked = !canEdit || (isMe && (!ui.scope || unified)) || otherDept || baselineMissing;
  const roleLocked = !canPower && (!!person && (person.role === 'admin' || person.role === 'manager'));
  const customKeys = new Set(((s.accessCustom) || []).map((d) => d.key));

  const everyone = !ui.sub && ui.dept === ACCESS_ALL_DEPTS;
  const deptList = accessDepts();
  if (!everyone && !deptList.some((d) => d.toLowerCase() === String(ui.dept).toLowerCase())) deptList.push(ui.dept);
  // First in the list, where it is found without scrolling: one job for the whole
  // shop at once, written onto every floor's rule.
  const deptOptions = [{ value: ACCESS_ALL_DEPTS, label: 'All departments (everyone)' },
    ...deptList.map((d) => ({ value: d, label: d }))];
  if (canEdit) deptOptions.push({ value: '__custom__', label: '+ Custom department…' });

  const whoName = person ? (person.name || person.email || 'This person') : '';
  const ownDept = person ? (foldDeptUi(person.dept) || ui.dept) : '';
  const grantedDepts = person ? grantDeptsOf(person) : [];
  const scope = person ? (ui.scope || '') : '';
  const heldDepts = person ? deptListOf(person) : [];
  const deptMenu = accessDepts().map((d) => {
    const has = heldDepts.some((x) => foldDeptUi(x).toLowerCase() === d.toLowerCase());
    return { value: has ? '' : d, label: has ? d + ' - added' : d, disabled: has };
  });
  const shownNow = person ? profileDeptsOf(person) : [];
  const shownOn = (d) => shownNow.some((x) => foldDeptUi(x).toLowerCase() === foldDeptUi(d).toLowerCase());
  const pill = (label, value, on, dept, removable) => `<span class="dept-pill${on ? ' is-on' : ''}">
      ${dept ? `<button type="button" class="pill-dot${shownOn(dept) ? ' is-on' : ''}"
        data-act="access-card-dept" data-dept="${esc(dept)}" ${canEdit && !otherDept ? '' : 'disabled'}
        aria-pressed="${shownOn(dept) ? 'true' : 'false'}"
        aria-label="Show ${esc(dept)} on this person's card"
        title="${shownOn(dept) ? 'On the profile card' : 'Add to the profile card'}"></button>` : ''}
      <button type="button" class="pill-name" data-act="access-scope" data-dept="${esc(value)}"
        ${canEdit ? '' : 'disabled'} aria-pressed="${on ? 'true' : 'false'}">${esc(label)}</button>
      ${removable ? `<button type="button" class="pill-x" data-act="access-grant-off" data-dept="${esc(dept)}"
        ${canEdit && !otherDept ? '' : 'disabled'} aria-label="Take ${esc(dept)} away from this person"
        title="Take ${esc(dept)} away">&times;</button>` : ''}
    </span>`;
  const grantRow = person ? `<div class="grant-row">
      <span class="grant-label">Departments</span>
      <span class="grant-chips">
        ${pill(ownDept || 'No department', '', !scope, ownDept, false)}
        ${grantedDepts.map((d) => pill(d, d, foldDeptUi(scope).toLowerCase() === foldDeptUi(d).toLowerCase(), d, true)).join('')}
      </span>
      ${canEdit && !otherDept ? accessPickHtml('data-grant-pick', 'access-grant-add', '',
        [{ value: '', label: '+ Department' }, ...deptMenu],
        { title: 'Give this person another department' }) : ''}
    </div>` : '';

  const scopeLine = person && unified
    ? `<p class="sub-line access-scope">${esc(whoName)} has one access list for all departments. ${otherDept ? 'View only here; edit under Management.' : 'Changes apply to every department.'}</p>`
    : person
    ? (scope
      ? `<p class="sub-line access-scope">${esc(whoName)} gets these in ${esc(scope)}.</p>`
      : `<p class="sub-line access-scope">${esc(whoName)} gets these.</p>`)
    : `<p class="sub-line access-scope">${everyone ? 'Everyone in the shop gets these.' : `Everyone in ${esc(ui.dept)} gets these.`}</p>`;
  const personOptions = [
    { value: '', label: 'All (Everyone in this department)' },
    ...people.map((p) => ({ value: p.sub, label: `${p.name || p.email || 'Unnamed'} · ${roleLabel(p.role)}` })),
  ];

  const who = person
    ? `<span class="access-who"><span class="team-ava">${esc(initials(person.name, person.email))}</span>
        <span><b>${esc(person.name || person.email || 'Unnamed')}</b>${isMe ? ' <span class="badge blue">you</span>' : ''}
        <small class="sub-line">${esc(roleLabel(person.role))}${unified ? ' · one list for all departments' : (ownList ? ' · own list' : (deptRule ? ' · follows the department' : ' · follows the role'))}</small></span></span>`
    : `<span class="access-who"><span class="team-ava">${esc(initials(everyone ? 'All' : ui.dept, ''))}</span>
        <span><b>${everyone ? 'All departments' : `All of ${esc(ui.dept)}`}</b>
        <small class="sub-line">${everyone
    ? `${accessLiveDepts().length} ${accessLiveDepts().length === 1 ? 'department' : 'departments'} · everyone together`
    : `${people.length} active ${people.length === 1 ? 'person' : 'people'}${deptRule ? ' · department rule' : ' · no department rule yet - everyone here follows their role'}`}</small></span></span>`;

  const pages = accessPages();
  const page = accessPageNow(pages);
  const isScreen = !['page_workspace', 'profile_card'].includes(page.key);
  const points = pagePoints(page);
  const held = points.filter((k) => body.includes(k)).length;

  // The rail: the page, and how many of its points this person holds. "3 / 6" is
  // a fact somebody can check against the boxes below; "Full" was a word that
  // sounded like a decision and told nobody what was inside it.
  const railRow = (p) => {
    const pts = pagePoints(p);
    const n = pts.filter((k) => body.includes(k)).length;
    const on = p.key === page.key;
    return `<button type="button" class="acc-page${on ? ' is-on' : ''}" data-act="access-page"
      data-page="${esc(p.key)}" aria-pressed="${on ? 'true' : 'false'}">
      <span class="acc-page-name">${esc(p.label)}</span>
      <span class="acc-state${n ? ' has' : ''}">${n ? `${n} / ${pts.length}` : 'Off'}</span>
    </button>`;
  };
  const work = pages.filter((p) => p.group === 'Work' && p.key !== 'page_workspace');
  const rest = pages.filter((p) => p.key === 'page_workspace');
  const admin = pages.filter((p) => p.group === 'Administration');
  const rail = `
    <div class="acc-rail" role="tablist" aria-label="Pages">
      <p class="acc-group">Work</p>
      ${work.map(railRow).join('')}
      <p class="acc-group">Administration <span class="acc-lock" title="Given only by an Administration account">&#128274;</span></p>
      ${admin.map(railRow).join('')}
      ${rest.map(railRow).join('')}
    </div>`;

  // One point, in the words the work uses - "Add an order", not "order".
  // A label says the act; a detail line, where one is needed, says the reach of
  // it. Only the keys whose reach is wider than their name carry one.
  const POINT_DETAIL = {
    settings: 'Also the holidays, chase timings, the notices and who owns a step.',
    conn: 'The six channels, their keys, and what each one last brought. A key lets whoever holds it write enquiries into the desk.',
  };
  const tickBox = (key, label, detail) => {
    // An owner's Users box shows the matrix, which is the one thing that decides
    // whether they open this screen - and the working list, so a tick made a
    // moment ago survives the repaint that follows it.
    const on = ownerSel && key === 'users'
      ? (ownList ? body.includes('users') : matrixGrantedFor(person, 'users'))
      : body.includes(key);
    const off = locked || roleLocked || (!canPower && ACCESS_POWER.includes(key));
    const custom = customKeys.has(key);
    return `<label class="access-tick${on ? ' on' : ''}${custom ? ' custom' : ''}">
      <input type="checkbox" data-access-tick="${esc(key)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''} />
      <span>${esc(label)}${detail ? ` <i class="access-detail">${esc(detail)}</i>` : ''}</span>
      ${custom && canEdit ? `<button type="button" class="access-x" data-act="del-access-key" data-key="${esc(key)}" title="Remove this access control">×</button>` : ''}
    </label>`;
  };

  const openOn = body.includes(page.key);
  const openOff = locked || roleLocked || (!canPower && page.group === 'Administration');
  // The door first, then what they may do once inside. Closing the door takes its
  // points with it: a permission nobody can reach is a tick that lies. A page
  // that is not a screen has no door at all - Workspace is where invented
  // accesses live, and "open the workspace" was a box nothing could open.
  const pageTick = isScreen ? `<label class="access-tick acc-door${openOn ? ' on' : ''}">
      <input type="checkbox" data-access-page="${esc(page.key)}" ${openOn ? 'checked' : ''} ${openOff ? 'disabled' : ''} />
      <span>Open ${esc(page.label)}</span>
    </label>` : '';
  // The order is the page's own order - the way the work happens - not the
  // catalogue's. An admin reading the Settings points sees "the planning numbers"
  // before "an override", because that is the order of the two jobs.
  const catalogue = new Map(accessCatalogue());
  const drawControls = (page.controls || []).map((k) => [k, catalogue.get(k) || k]);
  const ticks = drawControls.map(([k, fallback]) => tickBox(k, POINT_LABEL[k] || fallback, POINT_DETAIL[k]));

  // A department is many people, and a sentence that says "this person" over a
  // floor is the screen forgetting who it is talking about.
  const whose = person ? 'this person' : (everyone ? 'everyone' : `everyone in ${esc(ui.dept)}`);
  const subtitle = page.key === 'page_workspace'
    ? 'Not a screen. Sign in is the door to the whole app; anything else here is an access the office invented for itself.'
    : (drawControls.length
      ? `Tick what ${whose} may do here.${isScreen ? ' Opening the page is the first point.' : ''}`
      : (isScreen ? 'There is nothing to do on this page beyond opening it.' : `Nothing is ticked for ${whose} here yet.`));

  // Every page can grow a point of its own: the office invents an access, names
  // it, and it belongs to the page it was added on. Workspace keeps the ones that
  // belong to no screen - signing in above all.
  const addAccess = `<div class="access-add">
        <input class="role-input" data-access-new maxlength="40" autocomplete="off"
          placeholder="${isScreen ? `New access on ${esc(page.label)}, e.g. Store entry` : 'New access, e.g. Login'}" ${canEdit ? '' : 'disabled'} />
        <button class="btn ghost small" data-act="add-access-key" ${canEdit ? '' : 'disabled'}>+ Add access</button>
      </div>`;

  const diffLine = S.accessUI && S.accessUI.diff
    ? `<p class="acc-diff" data-access-diff>${esc(S.accessUI.diff)}</p>` : '';

  // The card is an editor: everything below is held until Save. The bar is the
  // one place that says so, and the one place that can throw it all away.
  const st = accessStaged();
  const notes = st ? st.notes.slice() : [];
  const pendingBar = st ? `<div class="access-pending" data-access-pending>
      <span class="access-pending-mark" aria-hidden="true"></span>
      <span class="access-pending-text"><b>Not saved yet</b> - ${esc(notes[notes.length - 1] || 'changes waiting')}${notes.length > 1 ? ` and ${notes.length - 1} more` : ''}. Nothing has reached the record.</span>
      ${canEdit ? '<button type="button" class="link-btn" data-act="discard-access">Discard changes</button>' : ''}
    </div>` : '';

  // Why a box will not move. A disabled tick with no sentence is the screen
  // saying no without saying why, and the next click is a guess.
  const reasons = [];
  if (otherDept) {
    reasons.push('This person has one access list. Open Management to change it.');
  } else if (baselineMissing) {
    reasons.push('Save or discard other access changes first, or refresh to load the current list.');
  } else if (locked) {
    reasons.push(canEdit
      ? 'You can see this, not change it: give the change to another account with the Users tick.'
      : 'You can see this, not change it: giving access is the Administration account\u2019s job.');
  } else if (roleLocked) {
    reasons.push(`An ${accessDefaultLabel(person.role)} may change what a person sees here, not what they may do.`);
  }
  if (canEdit && !canPower) {
    const powers = (page.controls || []).filter((k) => ACCESS_POWER.includes(k));
    if (powers.length) {
      const names = powers.map((k) => POINT_LABEL[k] || k);
      reasons.push(`${names.join(' and ')} ${names.length === 1 ? 'comes' : 'come'} with the Users tick, not with this page.`);
    }
  }
  // A desk that opens on the work floor, not on the door: the tick is the outer
  // gate, but the screen also asks whether they do that work at all.
  const draws = ['des', 'apr', 'das'].some((k) => body.includes(k));
  if (person && page.key === 'page_design' && !draws && !FULL_ROLES.includes(person.role)) {
    reasons.push('Only the people who draw, approve or hand out drawings open this desk - the tick alone will not show it to them.');
  }
  const reasonLines = reasons.map((r) => `<p class="sub-line access-why">${esc(r)}</p>`).join('');

  return `
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('gear')}</span>
        <div><h3 class="set-h">Access</h3>
          <p class="set-line">Pick a department, then a page, then tick exactly what may be done on it. Nothing is saved until you press Save.</p></div>
      </div>
      <div class="inline">
        ${canEdit ? `<button class="btn primary small" data-act="save-access"${st ? '' : ' disabled'} title="${st ? 'Write these changes' : 'Nothing changed yet'}">Save access</button>` : ''}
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
      ${!person && !everyone && deptRule && canEdit ? `<button class="link-btn access-default" data-act="reset-dept-access" data-dept="${esc(ui.dept)}" aria-label="Let ${esc(ui.dept)} follow their roles">Follow roles instead</button>` : ''}
      ${person && ownList && !isMe && canEdit && !unified ? `<button class="link-btn access-default" data-act="reset-person-access" data-sub="${esc(person.sub)}" data-role="${esc(accessDefaultLabel(person.role))}" aria-label="Use ${esc(accessDefaultLabel(person.role))} role default">Default-${esc(accessDefaultLabel(person.role))}</button>` : ''}
    </div>
    <div class="access-person">${who}</div>
    ${grantRow}
    ${scopeLine}
    ${pendingBar}
    ${diffLine}
    ${ownerSel ? `<p class="sub-line access-owner-note">An Owner's page and action ticks control their access. An Admin can restore access when needed.</p>` : ''}
    <div class="acc-split">
      ${rail}
      <div class="acc-detail" role="tabpanel">
        <div class="acc-detail-top">
          <div><h4 class="acc-detail-h">${esc(page.label)}</h4>
            <p class="set-line">${esc(subtitle)}</p>
</div>
          <div class="acc-detail-side">
            ${addAccess}
            ${page.group === 'Administration' ? `<span class="acc-lock-chip" title="Only an Administration account can give this">&#128274; Administration</span>` : ''}
          </div>
        </div>
        <div class="access-ticks acc-points">${pageTick}${ticks.join('')}</div>
        ${customKeys.has('login') && page.key === 'page_workspace'
          ? `<p class="sub-line" style="margin:2px 0 0">Sign in is the door to the whole app. When access is removed, existing sessions close on Save. Admin and the recovery account remain available.</p>${everyone && canEdit ? '<button type="button" class="btn ghost small" data-act="deny-login-everyone">Turn off sign in for everyone</button>' : ''}` : ''}
        ${page.key === 'page_workspace'
          ? `<p class="sub-line" style="margin:2px 0 0">A new access arrives ticked for everybody - take it away from the people who should not have it.</p>` : ''}
        ${isScreen && (page.controls || []).some((k) => customKeys.has(k))
          ? '<p class="sub-line" style="margin:2px 0 0">The dashed points are access this office invented. Each one is saved against the person; <b>Sign in</b> is the one the app itself enforces at the door.</p>' : ''}
        ${reasonLines}
        <p class="acc-count">${held} of ${points.length} ${points.length === 1 ? 'point' : 'points'} given ${everyone ? 'to everyone' : 'on this page'}</p>
      </div>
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
    const res = await apiWithDelta('/api/settings', 'PUT', { notify });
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
    const res = await apiWithDelta('/api/settings', 'PUT', { notify });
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

