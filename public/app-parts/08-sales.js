/* ── the sales desk ──────────────────────────────────────────
 * The enquiry, before there is a customer.
 *
 * Two ideas decide the shape of this screen:
 *
 *  1. **The day comes first.** A board that opens on a funnel chart is a board
 *     somebody looks at in a review. A board that opens on "these four people
 *     are overdue a call" is a board somebody uses at nine in the morning. So
 *     the first tab is the call list, and it is the default.
 *
 *  2. **A number is never shown without its source.** Three different kinds of
 *     guess can put a rupee figure on a lead - a quotation that went out, an
 *     amount a rep typed, and the shop's rate per kWp applied to an unpriced
 *     size - and a total that mixes them is only honest if each row says which
 *     it is. `value_source` travels with every row for exactly that reason.
 */

async function loadSales(force) {
  if (S.sales.loading || (S.sales.fresh && !force)) return;
  S.sales = { ...S.sales, loading: true, error: '' };
  if (S.view === 'sales') render();
  try {
    const res = await api('/api/leads');
    // Spread what is there *now*: the search and the tab may have changed while
    // the request was out, and the copy from before it would put them back.
    S.sales = {
      ...S.sales,
      rows: res.leads || [],
      stages: res.stages || [],
      sources: res.sources || [],
      lostReasons: res.lostReasons || [],
      closeReasons: res.closeReasons || [],
      lost: res.lost || null,
      reps: res.reps || [],
      targets: res.targets || null,
      today: res.today || '',
      fresh: true, loading: false, failed: false, error: '',
    };
  } catch (e) {
    // A list already on screen is better than an error where it was.
    S.sales = { ...S.sales, loading: false, failed: !S.sales.fresh, error: e.message };
  }
  if (S.view === 'sales') render();
}

let leadRequestSeq = 0;
/** One enquiry, opened as the follow-up card over whatever is on screen. */
async function loadLead(id, o = {}) {
  const seq = ++leadRequestSeq;
  if (!eqHost()) EQ_OPENER = document.activeElement;   // focus goes back here when the card closes
  S.lead = { ...eqNone(), id, loading: true, fresh: !!o.fresh };
  if (S.view === 'sales') render();
  let next;
  try {
    // The card's stages and reasons come with the list, which the other tabs do not load.
    const [res] = await Promise.all([api('/api/leads/' + encodeURIComponent(id)), S.sales.fresh ? null : loadSales()]);
    next = { row: res.lead, touches: res.touches || [], card: eqCardOf(res.lead, o.callIn) };
  } catch (e) {
    next = { error: e.message };
  }
  if (seq !== leadRequestSeq || S.lead.id !== id) return;   // closed, or another one opened meanwhile
  S.lead = { ...eqNone(), id, fresh: !!o.fresh, ...next };
  if (S.view === 'sales') render();
}

/** How a lead's money is described, in the shop's words rather than in code. */
const VALUE_SOURCE = {
  quoted: 'quoted',
  rate: 'quoted rate',
  estimate: 'estimated',
  kwp: 'at shop rate',
  none: 'not valued',
};

/** Rupees, short enough for a tile: 12.4 L, 1.2 Cr. */
function inrShort(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e7) return '₹' + (v / 1e7).toFixed(v % 1e7 === 0 ? 0 : 2) + ' Cr';
  if (Math.abs(v) >= 1e5) return '₹' + (v / 1e5).toFixed(v % 1e5 === 0 ? 0 : 2) + ' L';
  if (Math.abs(v) >= 1e3) return '₹' + Math.round(v / 1e3) + 'k';
  return '₹' + Math.round(v);
}

/** The whole desk. */
function viewSales() {
  const D = S.sales;
  if (!D.fresh && !D.loading && !D.failed) loadSales();
  if (!D.fresh) {
    return `<div class="card">${D.failed
      ? `<div class="empty"><span class="empty-ico">${icon('warn')}</span>
           <div>The sales desk could not be read.</div>
           <small class="hint">${esc(D.error || '')}</small>
           <button class="btn small ghost" data-act="sales-reload" style="margin-top:10px">Try again</button></div>`
      : `<div class="empty"><span>Loading enquiries…</span></div>`}</div>`;
  }

  const today = D.today || todayLocal();
  // The person filter is about whose work this is, so the figures above follow it.
  // The search is about finding one row, so they do not.
  const mine = (D.rows || []).filter((l) => !D.owner || String(l.owner_sub || 'none') === D.owner);
  const stageKey = D.stage || '';
  const rows = mine.filter((l) => salesFound(l, D.q) && (!stageKey || l.stage === stageKey));

  // Every open enquiry is in exactly one of the first four, so nobody is missed.
  const by = (key) => salesFiltered(rows, key).length;
  const tabs = [
    { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Today' },
    { key: 'ahead', label: 'Upcoming' }, { key: 'undated', label: 'No date' },
    { key: 'open', label: 'All open' }, { key: 'won', label: 'Won' }, { key: 'lost', label: 'Lost' },
    { key: 'closed', label: 'Closed' }, { key: 'all', label: 'All enquiries' },
  ].map((t) => ({ ...t, count: by(t.key) })).filter((t) => t.key !== 'closed' || t.count || D.filter === 'closed');
  const tab = tabs.find((t) => t.key === D.filter) ? D.filter
    : (tabs.find((t) => t.count > 0) || tabs[0]).key;
  const shown = salesFiltered(rows, tab);
  const page = shown.slice(0, D.limit || 100);
  const people = salesOwners(D.rows || []);

  const fn = salesCount(mine);

  // Four facts about the month, and the foot of each says what the number means
  // rather than what it is worth. Two rules, and they are the same rule twice:
  //
  //  - the foot never repeats the figure above it. "0" over "₹0 open value" is
  //    one fact printed twice, and on a quiet Monday the whole row read as four
  //    zeroes arguing with each other.
  //  - the foot never tells the rep off. "Nobody is going to ring them" was a
  //    reproach dressed as a caption, and an untrue one: a rep may have rung the
  //    customer this morning and simply not written the next date down. An empty
  //    foot says what is true of it instead - "all enquiries have a set date".
  const calls = (fn.overdue || 0) + (fn.dueToday || 0);
  return `
  <div class="grid cols-4">
    ${kpiTile('Open enquiries', fn.inPlay,
      !fn.inPlay ? 'no open enquiries at present'
        // A value of zero on work that exists is not "worth nothing": nobody has
        // priced it yet. Saying so is the difference between a quiet month and a
        // pipeline nobody has quoted.
        : (fn.inPlayAmount ? `${inrShort(fn.inPlayAmount)} in open value${fn.guessed ? `, ${fn.guessed} estimated` : ''}` : 'value not quoted yet'),
      'accent', undefined, { salesTab: 'open' })}
    ${kpiTile('Won', fn.won,
      fn.won ? `${inrShort(fn.wonAmount)}, ${fn.ordered} with an order` : 'no enquiries won yet', 'green',
      undefined, { salesTab: 'won' })}
    ${kpiTile('Follow-ups due', calls,
      fn.overdue ? `${fn.overdue} overdue, ${fn.dueToday || 0} due today` : (calls ? 'all due today' : 'nothing due today'),
      fn.overdue ? 'amber' : 'blue',
      undefined, { salesTab: fn.overdue ? 'overdue' : 'today' })}
    ${kpiTile('Win rate', fn.winRate === null || fn.winRate === undefined ? '-' : `${fn.winRate}%`,
      fn.decided ? `from ${fn.decided} won or lost` : 'nothing won or lost yet',
      fn.winRate === null || fn.winRate === undefined ? 'blue' : (fn.winRate >= 50 ? 'green' : 'amber'),
      undefined, { salesTab: 'all' })}
  </div>

  ${salesTargetBand(D, today)}

  <div class="card flush" style="margin-top:14px">
    <div class="card-head sales-listhead">
      <div class="lead">
        <span class="head-ico grey">${icon('rupee')}</span>
        <div><p class="h-eyebrow">Enquiries</p><h3>${shown.length} enquir${shown.length === 1 ? 'y' : 'ies'}</h3></div>
      </div>
      <div class="inline">
        ${stageKey ? `<button type="button" class="sales-stage-chip" data-act="sales-stage-clear" title="Clear this stage filter">Stage: ${esc(((D.stages || []).find((s) => s.key === stageKey) || {}).label || stageKey)} ×</button>` : ''}
        <label class="search-wrap">${icon('search')}
          <input class="search" id="salesQ" placeholder="Search name, phone, city, LD no…" value="${esc(D.q || '')}" />
        </label>
      </div>
    </div>
    <div class="sales-tabs">
      ${tabs.map((t) => `<button class="sales-tab${t.key === tab ? ' on' : ''}" data-act="sales-tab" data-tab="${t.key}">
        ${esc(t.label)}<b>${t.count}</b></button>`).join('')}
      ${people.length > 1 ? `<label class="sales-owner">
        <span class="hint">Sales person</span>
        <select data-act="sales-owner">
          <option value="">Everybody</option>
          ${people.map((p) => `<option value="${esc(p.sub)}"${D.owner === p.sub ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select></label>` : ''}
    </div>
    ${shown.length ? `<div class="sales-list">${page.map((l) => salesRowHtml(l, today)).join('')}</div>
        ${shown.length > page.length ? `<div class="sales-more"><button class="btn small" data-act="sales-more">Show ${Math.min(100, shown.length - page.length)} more</button>
          <small class="hint">${page.length} of ${shown.length}</small></div>` : ''}`
      : `<div class="empty"><span class="empty-ico">${icon('rupee')}</span>
           <div>${rows.length ? 'Nothing in this tab.' : (D.q ? 'No enquiry matches this search.' : 'No enquiries yet.')}</div>
           ${D.q && rows.length ? `<button class="btn small" data-act="sales-tab" data-tab="all" style="margin-top:12px">Show ${rows.length} found in other tabs</button>` : ''}
         </div>`}
  </div>

  ${salesFunnelCard(D, fn)}
  ${salesLostCard(D)}
  ${D.reps.length ? salesRepCard(D) : ''}`;
}

/* ===========================================================================
   The sales dashboard
   ===========================================================================

   Three tabs over one page: the board (what the shop sold), the team (who sold
   it) and the board of enquiries that was already there. They are one page
   because they are the same question asked at three distances, and a person
   checking a number wants to move between them without losing the period they
   picked.

   The charts are inline SVG built here, by hand. Not for purity - because the
   repo ships no runtime dependency in `public/`, the app has to work on a phone
   in a showroom with two bars of signal, and a chart library is 60kB to draw
   thirteen rectangles. The geometry is the part that can be wrong, so it is
   arithmetic with named terms rather than numbers buried in a template string.
*/

// Each response belongs to the selection that started it. A slower previous
// request must never replace the numbers for the user's most recent choice.
let dashRequestSeq = 0;
async function loadDash(force) {
  const D = S.dash;
  if (D.loading && !force) return;
  if (D.data && !force) return;
  const seq = ++dashRequestSeq;
  const qs = new URLSearchParams({ period: D.period, measure: D.measure });
  if (D.period === 'custom') {
    if (D.from) qs.set('from', D.from);
    if (D.to) qs.set('to', D.to);
  }
  S.dash = { ...D, loading: true, data: null, error: '', customPending: false };
  if (S.view === 'sales') render();
  try {
    const res = await api('/api/sales/board?' + qs.toString());
    if (seq !== dashRequestSeq) return;
    S.dash = { ...S.dash, data: res, loading: false, error: '' };
  } catch (e) {
    if (seq !== dashRequestSeq) return;
    S.dash = { ...S.dash, data: null, loading: false, error: e.message };
  }
  if (S.view === 'sales') render();
}

/** Rupees as the axis wants them: short, and never wider than three characters. */
function axisMoney(v) {
  const n = Math.abs(Number(v) || 0);
  if (n >= 1e7) return String(Math.round((Number(v) || 0) / 1e6) / 10).replace(/\.0$/, '') + 'Cr';
  if (n >= 1e5) return String(Math.round((Number(v) || 0) / 1e4) / 10).replace(/\.0$/, '') + 'L';
  if (n >= 1e3) return Math.round((Number(v) || 0) / 1e3) + 'k';
  return String(Math.round(Number(v) || 0));
}

/** A measure's value in the unit the label promises. */
function measureText(v, measure) {
  const n = Number(v) || 0;
  if (measure === 'value') return inrShort(n);
  if (measure === 'tons') return n1(n) + ' MT';
  if (measure === 'kwp') return n1(n) + ' kWp';
  return String(Math.round(n));
}

/** The measure total of one bucket or one owner, by the same rule the server used. */
function measureOf(row, measure) {
  if (!row) return 0;
  if (measure === 'value') return Number(row.value) || 0;
  if (measure === 'tons') return Number(row.tons) || 0;
  if (measure === 'kwp') return Number(row.kwp) || 0;
  // The board calls the counting measure "orders"; anything else falls through
  // to it, because a row always has a count and never has an unknown unit.
  return Number(row.count) || 0;
}

/** An owner's colour: the palette ink, or the muted grey for unattributed work. */
function ownerColour(line) {
  if (!line || line.colour === null || line.colour === undefined || line.colour < 0) return 'var(--text-3)';
  const palette = (S.dash.data && S.dash.data.colours) || [];
  const c = palette[line.colour % palette.length];
  return c ? c.ink : 'var(--text-3)';
}

function dashControls(D) {
  const d = D.data || {};
  const custom = D.period === 'custom';
  const now = !D.loading && !D.customPending && (d.period || {}).key === D.period
    ? ((d.period || {}).label || (d.period || {}).range || '') : '';
  return `<div class="sc-periods">
    <div class="sc-picker">
      <span class="sc-picker-label">Showing</span>
      <select class="sc-select" data-act="dash-period-pick" aria-label="Which period">
        ${PERIOD_CHOICES.map((p) => `<option value="${p.key}"${D.period === p.key ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}
      </select>
      ${custom ? `<span class="sc-range">
        <label>From <input type="date" id="dashFrom" value="${esc(D.from || '')}" /></label>
        <label>To <input type="date" id="dashTo" value="${esc(D.to || '')}" /></label>
        <button class="sc-btn" data-act="dash-apply">Apply</button>
      </span>` : ''}
    </div>
    ${now ? `<span class="sc-when">${esc(now)}</span>` : ''}
  </div>`;
}

function dashPendingView(D) {
  const message = D.customPending ? 'Choose both dates and press Apply.'
    : D.error ? `The sales data could not be read: ${esc(D.error)}` : 'Loading sales data...';
  return `<div class="sc-page">${dashControls(D)}<div class="sc-card"><p class="sc-empty">${message}</p>
    ${D.error ? '<button class="sc-btn" data-act="dash-reload">Try again</button>' : ''}</div></div>`;
}


/** The measure's own name, so a heading never says "value". */
function measureLabel(measure) {
  const found = (S.dash.data && S.dash.data.measures || []).find((m) => m.key === measure);
  return found ? String(found.label || found.short || measure) : 'Value';
}


// An unresolved owner is not a salesperson. Keep those orders visible beside
// the member totals, with a route back to each order for a human to check.
function dashUnassigned(d) {
  const list = d.unassignedOrders || [];
  if (!list.length) return '';
  return `<details class="sc-unassigned"><summary><b>${list.length} order${list.length === 1 ? '' : 's'} without a matched sales owner</b><span>Review orders</span></summary>
    <p>No owner was guessed. Check the sales owner on these orders.</p>
    <div>${list.map((o) => `<button type="button" data-act="open-order" data-id="${esc(o.id)}"><b>${esc(o.id)}</b><span>${esc(o.customer || 'Customer')}${o.owner_name ? ` · ${esc(o.owner_name)}` : ''}</span></button>`).join('')}</div>
  </details>`;
}
function dashCountNote(d) {
  if (d.bookCount === undefined) return '';
  return `${Number(d.total?.count) || 0} orders in this period · ${Number(d.bookCount) || 0} in the order book${d.outsidePeriod ? ` · ${Number(d.outsidePeriod)} outside this period` : ''}`;
}

/**
 * The people, one row each.
 *
 * A row, not a card: five cards in a row was a wall of equal boxes where nobody
 * could see whose bar was longer. A row lines the numbers up in a column, so the
 * eye compares them without being told to.
 */
function dashPeople(D) {
  const d = D.data;
  const measure = d.measure || 'value';
  const people = d.teams || [];
  if (!people.length && !(d.unassignedOrders || []).length) {
    return `<div class="sc-card">
      <div class="sc-card-head"><div><h2>Who is on it</h2><p>Nobody is in the Sales department yet.</p></div></div>
      <p class="sc-empty">Set a person's department to Sales and they appear here.</p>
    </div>`;
  }
  const total = measureOf({ value: d.total.value, tons: d.total.tons, kwp: d.total.kwp, count: d.total.count }, measure);
  const peak = Math.max(1, ...people.map((p) => measureOf(p, measure)));
  return `<div class="sc-card">
    <div class="sc-card-head">
      <div><h2>Who is on it</h2><p>${esc(dashCountNote(d) || `${measureLabel(measure)}, this period`)}</p></div>
      <span class="sc-card-total">${esc(measureText(total, measure))}</span>
    </div>
    <div class="sc-people">
      ${people.map((p) => {
        const line = (d.owners || []).find((o) => o.sub === p.sub);
        const ink = line ? ownerColour(line) : 'var(--text-3)';
        const mine = measureOf({ value: p.value, tons: p.tons, kwp: p.kwp, count: p.count }, measure);
        return `<button class="sc-person" data-act="dash-member" data-sub="${esc(p.sub)}">
          <i class="sc-person-dot" style="background:${ink}"></i>
          <b class="sc-person-name">${esc(p.name || 'Unnamed')}</b>
          <span class="sc-person-bar"><i style="width:${Math.round((mine / peak) * 100)}%;background:${ink}"></i></span>
          <span class="sc-person-num">${esc(measureText(mine, measure))}</span>
          <span class="sc-person-sub">${p.count} order${p.count === 1 ? '' : 's'}${p.byDept === false ? ' \u00b7 from another department' : ''}</span>
        </button>`;
      }).join('')}
    </div>
    ${dashUnassigned(d)}
  </div>`;
}


function salesMemberOrderRow(o) {
  return `<button class="sc-day-row" data-act="open-order" data-id="${esc(o.id)}">
    <i class="sc-day-dot won"></i><span class="sc-day-name">${esc(o.customer || 'Customer')}</span>
    <span class="sc-day-meta">${esc(o.date ? fmt(o.date) : '-')}</span><b>${esc(inrShort(o.value))}</b>
  </button>`;
}

/** A person, opened: their numbers, their trend, their orders and enquiries. */
function dashMember(D) {
  const d = D.data;
  const sub = S.dash.member;
  if (!d || !sub) return '';
  const chart = d.membersChart || {};
  const file = (d.members || []).find((m) => m.sub === sub) || null;
  const line = (d.owners || []).find((o) => o.sub === sub);
  const team = (d.teams || []).find((t) => t.sub === sub) || {};
  const ink = (line && line.colour) || team.colour || 'var(--accent)';
  const name = (file && file.name) || (line && line.name) || team.name || 'This member';
  const leads = (file && file.leads) || [];
  const orders = (file && file.recent) || [];
  const open = leads.filter((l) => !l.closed_at && !['won', 'lost', 'closed'].includes(l.stage));
  const won = leads.filter((l) => l.stage === 'won');
  const lost = leads.filter((l) => l.stage === 'lost');
  const openValue = open.reduce((n, l) => n + (Number(l.value) || 0), 0);
  const wonValue = won.reduce((n, l) => n + (Number(l.value) || 0), 0);
  const orderValue = Number((file && file.ordersValue) || 0);
  const decided = won.length + lost.length;
  const winRate = decided ? Math.round((won.length / decided) * 100) : null;
  const months = chart[sub] || [];
  const monthPeak = Math.max(1, ...months.map((m) => Number(m.value) || 0));
  // The kundali: the month they actually had, then the two halves of their
  // work - the book still open, and what closed. A "Members" page that is a row
  // of names is a directory; this is the file somebody reads before a review.
  const stageRows = [
    { key: 'new', label: 'New' },
    { key: 'contacted', label: 'Under discussion' },
    { key: 'quoted', label: 'Quotation sent' },
  ].map((r) => {
    const here = open.filter((l) => l.stage === r.key);
    return { ...r, count: here.length, value: here.reduce((n, l) => n + (Number(l.value) || 0), 0) };
  });
  const stagePeak = Math.max(1, ...stageRows.map((r) => r.count));
  return `<div class="sc-card sc-file" style="--member:${ink}">
    <div class="sc-file-head">
      <span class="sc-file-avatar" style="background:${ink}">${esc(initialsOf(name))}</span>
      <div class="sc-file-who">
        <h2>${esc(name)}</h2>
        <p>${esc(team.dept || 'Sales')} · ${Number((file && file.orders) || 0)} orders all time · ${open.length} open · ${winRate === null ? 'nothing decided' : winRate + '% won'}</p>
      </div>
      <button class="sc-btn ghost" data-act="dash-member" data-sub="">Close</button>
    </div>

    <div class="sc-file-kpis">
      <div><span>Booked · all time</span><b>${esc(inrShort(orderValue))}</b><em>${Number((file && file.orders) || 0)} orders</em></div>
      <div><span>Open</span><b>${esc(inrShort(openValue))}</b><em>${open.length} enquiries</em></div>
      <div><span>Won</span><b>${won.length}</b><em>${esc(inrShort(wonValue))}</em></div>
      <div><span>Win rate</span><b>${winRate === null ? '-' : winRate + '%'}</b><em>${decided} decided</em></div>
    </div>

    ${months.length ? `<div class="sc-file-year">
      <div class="sc-file-year-head"><span>Twelve months</span><b>${esc(inrShort(months.reduce((n, m) => n + (Number(m.value) || 0), 0)))}</b></div>
      <div class="sc-file-months">
        ${months.map((m) => `<i title="${esc(m.month)} · ${esc(inrShort(m.value))}${m.count ? ` · ${m.count}` : ''}"
          style="height:${m.value ? Math.max(12, Math.round((m.value / monthPeak) * 100)) : 4}%;background:${ink}"></i>`).join('')}
      </div>
      <div class="sc-file-year-foot"><span>${esc((months[0] || {}).month || '')}</span><span>${esc((months[months.length - 1] || {}).month || '')}</span></div>
    </div>` : ''}

    <div class="sc-file-cols">
      <div class="sc-file-col">
        <p class="sc-file-label">What they are carrying</p>
        ${open.length ? stageRows.map((r) => `<div class="sc-file-stage${r.count ? '' : ' none'}">
          <span>${esc(r.label)}</span>
          <span class="sc-file-track"><i style="width:${Math.round((r.count / stagePeak) * 100)}%"></i></span>
          <b>${r.count}</b>
          <em>${r.value ? esc(inrShort(r.value)) : '-'}</em>
        </div>`).join('') : '<p class="sc-empty">Nothing open on their book.</p>'}
        ${open.length ? `<div class="sc-file-open">
          ${open.slice(0, 5).map((l) => `<button class="sc-day-row" data-act="dash-lead" data-id="${esc(l.id)}">
            <i class="sc-day-dot"></i>
            <span class="sc-day-name">${esc(l.prospect || l.no || '-')}</span>
            <span class="sc-day-meta">${esc(l.follow_up_on || 'no date')}</span>
            <b>${esc(inrShort(l.value))}</b>
          </button>`).join('')}
        </div>` : ''}
        ${lost.length ? `<p class="sc-file-label sc-file-label-gap">Lost</p>
          <div class="sc-file-closed">
            ${lost.slice(0, 3).map((l) => `<span class="sc-file-pill lost">Lost</span>
              <span class="sc-day-name">${esc(l.prospect || l.no || '-')}</span>
              <b>${esc(inrShort(l.value))}</b>`).join('')}
          </div>` : ''}
      </div>
      <div class="sc-file-col">
        <p class="sc-file-label">What they booked · all time</p>
        ${orders.length ? `<div class="sc-file-orders">
          ${orders.slice(0, 6).map(salesMemberOrderRow).join('')}
          ${orders.length > 6 ? `<details class="sc-unassigned"><summary><b>Earlier orders</b><span>${orders.length - 6} more</span></summary>${orders.slice(6).map(salesMemberOrderRow).join('')}</details>` : ''}
        </div>` : '<p class="sc-empty">No booked orders are recorded for this member.</p>'}
      </div>
    </div>
  </div>`;
}

/** The last day of a month that has something booked, so a new month opens on
 *  its own news rather than on a blank first page. */
function lastBookedDay(calendars, month) {
  const days = (calendars[month] || []).flat().filter(Boolean).filter((x) => Number(x.count) > 0);
  if (!days.length) return '';
  return days[days.length - 1].date;
}

/** Two letters for the avatar, taken from the name rather than invented. */
function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '-';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/**
 * The Members tab.
 *
 * "Who is on the desk" is a different question from "how is the month going", so
 * it is its own tab - the one the shop asked for. It is the same list as the
 * dashboard's strip, built by the same function, because two lists of the same
 * people is two lists that disagree by the third release.
 *
 * A click opens the person's file: their numbers, their open / won / lost, their
 * trend, and everything they are working on right now.
 */
function dashMembersPage(D) {
  const d = D.data;
  if (!d || D.customPending) return dashPendingView(D);
  const people = d.teams || [];
  const measure = d.measure || 'value';
  if (!people.length && !(d.unassignedOrders || []).length) {
    return `<div class="sc-page">
      ${dashControls(D)}
      <div class="sc-card">
        <div class="sc-card-head"><div><h2>Nobody on the desk</h2>
          <p>Set a person's department to Sales and they appear here.</p></div></div>
        <p class="sc-empty">Access control decides what a person may do; the department decides whether they are on this desk.</p>
      </div>
    </div>`;
  }
  return `<div class="sc-page">
    ${dashControls(D)}
    ${S.dash.member ? dashMember(D) : ''}
    <div class="sc-card">
      <div class="sc-card-head">
        <div><h2>Members</h2><p>${esc(dashCountNote(d) || `${people.length} members`)}. Open a member for their file.</p></div>
        <span class="sc-card-total">${esc(measureText(measureOf({ value: d.total.value, tons: d.total.tons, kwp: d.total.kwp, count: d.total.count }, measure), measure))}</span>
      </div>
      <div class="sc-people">
        ${people.map((p) => {
          const line = (d.owners || []).find((o) => o.sub === p.sub);
          const ink = line ? ownerColour(line) : 'var(--text-3)';
          const mine = measureOf({ value: p.value, tons: p.tons, kwp: p.kwp, count: p.count }, measure);
          const file = (d.members || []).find((m) => m.sub === p.sub) || null;
          const peak = Math.max(1, ...people.map((x) => measureOf(x, measure)));
          // The same five columns as the dashboard strip: dot, name, bar,
          // number, and the line under the number. A person who has enquiries
          // but no order still gets a row, and the row says what they have.
          return `<button class="sc-person${S.dash.member === p.sub ? ' on' : ''}" data-act="dash-member" data-sub="${esc(p.sub)}">
            <i class="sc-person-dot" style="background:${ink}"></i>
            <span class="sc-person-name">${esc(p.name)}</span>
            <span class="sc-person-bar"><i style="width:${Math.round((mine / peak) * 100)}%;background:${ink}"></i></span>
            <b class="sc-person-num">${esc(measureText(mine, measure))}</b>
            <span class="sc-person-sub">${p.count} ${p.count === 1 ? 'order' : 'orders'}${file && file.open ? ` · ${file.open} open` : ''}</span>
          </button>`;
        }).join('')}
      </div>
      ${dashUnassigned(d)}
    </div>
  </div>`;
}

/** The dashboard: five blocks, in the order the questions are asked. */
/**
 * The dashboard: four coloured figures, the year, the targets, the calendar and
 * the people - in the order the questions are asked.
 *
 * The layout is the one a CRM screen should have: a row of four equal tiles at
 * the top, each with its own colour and its own one-line note so the eye can
 * find "the one that is wrong" without reading all four; then the chart and the
 * targets side by side; then the calendar and the people. Each card is one
 * subject and none of them is a paragraph.
 */
function dashBoard() {
  const D = S.dash;
  const d = D.data;
  if (!d || D.customPending) return dashPendingView(D);
  // One screen, read top to bottom: the four numbers somebody is judged on,
  // then the month's own days with that day's bookings beside them, then the
  // people. The monthly chart is gone on purpose - it was the largest thing on
  // the page and it answered a question ("how did last March go") that nobody
  // opens a CRM in the morning to ask.
  return `<div class="sc-page">
    ${dashControls(D)}
    ${dashTiles(D)}
    <div class="sc-two">
      ${dashTrend(D)}
      ${dashRing(D)}
    </div>
    ${dashMonth(D)}
    <div class="sc-two sc-two-even">
      ${dashStar(D)}
      ${dashPeople(D)}
    </div>
    ${S.dash.member ? dashMember(D) : ''}
  </div>`;
}

/**
 * Four figures, each its own colour.
 *
 * A colour per tile rather than one accent for all four, because on a dashboard
 * the colour is the fastest index: "the amber one" is how somebody tells another
 * person which number they mean. The icon is a second index, and it is drawn in
 * the tile's own tint rather than a picture of its own.
 */
function dashTiles(D) {
  const d = D.data;
  const t = d.total || { value: 0, tons: 0, kwp: 0, count: 0 };
  const dlt = d.delta || {};
  const fn = d.funnel || null;
  const measure = d.measure || 'value';
  const deal = (n) => `${n} ${n === 1 ? 'enquiry' : 'enquiries'}`;
  // The first tile follows the measure chips, because it is the same number as
  // the chart underneath it: switching the chart to kWp and leaving "Booked"
  // in rupees above it is a page that disagrees with itself. The other three
  // keep their own unit, and their note names it.
  const booked = measureOf(t, measure);
  const bookedLabel = measure === 'value' ? 'Booked'
    : (measure === 'orders' ? 'Orders booked' : `${measureLabel(measure)} booked`);
  const bookedNote = measure === 'value'
    ? `${t.count} order${t.count === 1 ? '' : 's'} in ${esc((d.period || {}).label || 'this period')}`
    : `${t.count} order${t.count === 1 ? '' : 's'} · ${inrShort(t.value)}`;
  const bookedDelta = dlt[measure] || (measure === 'value' ? dlt.value : null);
  return `<div class="sc-tiles">
    ${dashTile({
      key: 'booked', icon: 'trend', tone: 'gold', label: bookedLabel,
      value: measureText(booked, measure),
      note: bookedNote,
      foot: bookedDelta && bookedDelta.pct !== null
        ? `${bookedDelta.pct > 0 ? '+' : ''}${bookedDelta.pct}% against before` : 'no earlier period',
      delta: bookedDelta,
      go: { view: 'orders', status: 'all' },
    })}
    ${dashTile({
      key: 'pipeline', icon: 'layers', tone: 'blue', label: 'Enquiries in play',
      value: String(fn ? fn.openCount : 0),
      note: fn ? `${inrShort(fn.openValue)} open pipeline` : 'nothing open',
      foot: fn && fn.decided ? `${fn.decided} decided so far` : 'nothing closed yet',
      go: { salesTab: 'open' },
    })}
    ${dashTile({
      key: 'win', icon: 'target', tone: 'violet', label: 'Win rate',
      value: fn && fn.winRate !== null ? fn.winRate + '%' : '-',
      note: fn ? `${fn.decided} enquiries decided` : 'nothing decided yet',
      foot: fn && fn.lost ? `${fn.lost} lost · ${inrShort(fn.lostAmount)}` : 'nothing lost yet',
      go: { dashTab: 'pipeline' },
    })}
    ${dashTile({
      key: 'orders', icon: 'check', tone: 'green', label: 'Orders won',
      value: String(t.count),
      note: `${n1(t.tons)} MT · ${n1(t.kwp)} kWp`,
      foot: `avg ${inrShort(d.average || 0)} an order`,
      go: { view: 'orders', status: 'all' },
    })}
  </div>`;
}

/** One tile. The tone names a colour role; the stylesheet holds the values. */
function dashTile(o) {
  const dir = o.delta && o.delta.pct !== null ? (o.delta.pct > 0 ? 'up' : (o.delta.pct < 0 ? 'down' : 'flat')) : 'none';
  const tile = `<div class="sc-tile ${esc(o.tone)}" data-tile="${esc(o.key)}">
    <div class="sc-tile-top">
      <span class="sc-tile-label">${esc(o.label)}</span>
      <span class="sc-tile-ico">${icon(o.icon)}</span>
    </div>
    <b class="sc-tile-value">${esc(o.value)}</b>
    <p class="sc-tile-note">${o.note}</p>
    <div class="sc-tile-foot">
      <span class="sc-tile-delta ${dir}">${esc(o.foot)}</span>
    </div>
  </div>`;
  if (!o.go) return tile;
  return `<button type="button" class="sc-tile-go" data-act="kpi-go" data-go="${esc(JSON.stringify(o.go))}"
    title="Show ${esc(o.label)}">${tile}</button>`;
}

/**
 * The periods the chart offers, in the order a person thinks in.
 *
 * A select rather than a row of chips: the row was tried and it was the widest
 * thing on the page. The grain follows the pick - a month is days, a year is
 * months - so one control answers "how is it going" at every size.
 */
const PERIOD_CHOICES = [
  { key: 'all', label: 'All' },
  { key: 'month', label: 'This month' },
  { key: 'last', label: 'Last month' },
  { key: '6m', label: 'Last 6 months' },
  { key: 'year', label: 'This year' },
  { key: 'custom', label: 'Custom dates' },
];

/**
 * The trend: what came in, what was booked, what was said no to - side by side.
 *
 * Three bars per column, because the question is a comparison and a single bar
 * cannot make one. The grain follows the period control: "this month" is days,
 * "this year" is months. Hovering a column names the day and its numbers in the
 * tooltip; the tallest bar sets the scale, and a line across the top is the
 * target, because a bar chart with no line cannot tell you if the month was good.
 */
function dashTrend(D) {
  const d = D.data;
  const t = d.trend || { grain: 'month', bars: [] };
  const bars = t.bars || [];
  const grain = t.grain === 'day' ? 'day' : 'month';
  if (!bars.length) {
    return `<div class="sc-card"><div class="sc-card-head"><div><h2>Trend</h2><p>Nothing to plot yet.</p></div></div>
      <p class="sc-empty">Add an enquiry and the bars appear.</p></div>`;
  }
  // The ceiling is the tallest of everything drawn, so a bar never overflows the
  // card and the target line never sits above the plot by accident.
  const peak = Math.max(1, ...bars.map((b) => Math.max(Number(b.won) || 0, Number(b.open) || 0)));
  const targets = (d.targetLine || []).map((x) => Number(x) || 0);
  const line = grain === 'month' ? (targets.length === bars.length ? targets : []) : [];
  const ceiling = Math.max(peak, ...line, 1);
  // Only the ends and the middle are labelled: a day number on every column of
  // a month is a wall of digits, and the tooltip carries the rest.
  const dense = bars.length > 16;
  const chosen = S.dash.chartBar || '';
  return `<div class="sc-card sc-trend">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('chart')}</span>
        <div><p class="sc-eyebrow">${esc((d.period || {}).label || 'This period')}</p>
          <h2>Enquiries, orders and losses</h2></div></div>
      <select class="tr-pick" data-act="dash-period-pick" aria-label="Which period">
        ${PERIOD_CHOICES.map((x) => `<option value="${esc(x.key)}"${(d.period || {}).key === x.key ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}
      </select>
      <div class="tr-legend">
        <span><i class="won"></i>Booked</span>
        <span><i class="open"></i>Came in</span>
        ${line.length ? '<span><i class="target"></i>Target</span>' : ''}
      </div>
    </div>
    <div class="tr-plot">
      <div class="tr-axis">
        <span>${esc(axisMoney(ceiling))}</span>
        <span>${esc(axisMoney(ceiling / 2))}</span>
        <span>0</span>
      </div>
      <div class="tr-bars" style="--n:${bars.length}">
        <i class="tr-grid g1"></i><i class="tr-grid g2"></i><i class="tr-grid g0"></i>
        ${line.length ? `<div class="tr-line">${line.map((v) => `<b style="height:${Math.round((v / ceiling) * 100)}%"></b>`).join('')}</div>` : ''}
        ${bars.map((b) => {
          const w = Math.round(((Number(b.won) || 0) / ceiling) * 100);
          const o = Math.round(((Number(b.open) || 0) / ceiling) * 100);
          const tip = grain === 'day'
            ? `${repDate(b.key)} · ${inrShort(Number(b.won) || 0)} booked · ${inrShort(Number(b.open) || 0)} enquired`
            : `${fmtMonth(b.key)} · ${inrShort(Number(b.won) || 0)} booked · ${inrShort(Number(b.open) || 0)} enquired`;
          return `<button class="tr-col${dense ? ' dense' : ''}${chosen === b.key ? ' on' : ''}" data-act="dash-trend-bar"
            data-key="${esc(b.key)}" title="${esc(tip)}" aria-label="${esc(tip)}">
            <span class="tr-pair">
              <i class="tr-ghost" style="height:${Math.max(w, o)}%"></i>
              <i class="tr-bar won" style="height:${Math.max(w, 0)}%"></i>
              <i class="tr-bar open" style="height:${Math.max(o, 0)}%"></i>
            </span>
            <em>${esc(String(b.label))}</em>
          </button>`;
        }).join('')}
      </div>
    </div>
    <div class="tr-foot">
      <span class="tr-total"><b>${esc(inrShort(bars.reduce((n, b) => n + (Number(b.won) || 0), 0)))}</b> booked in ${esc(grain === 'day' ? 'this month' : 'these months')}</span>
      <span class="tr-total"><b>${bars.reduce((n, b) => n + (Number(b.orders) || 0), 0)}</b> orders</span>
      <span class="tr-hint">${grain === 'day' ? 'One column per day' : 'One column per month'}</span>
    </div>
  </div>`;
}

/**
 * The ring: where every enquiry stands, and how much of the number is covered.
 *
 * Won, in play and lost are a partition - each enquiry is in exactly one - so
 * the ring is the whole board and not a decoration. The centre carries what the
 * eye looks for first, and the target beside it is a figure rather than a slice,
 * because "covered 76%" is a fraction and a slice would make the target look
 * like a fourth stage.
 */
function dashRing(D) {
  const d = D.data;
  const r = d.targetRing || null;
  if (!r) return '';
  // The ring is the month's money: what is booked, what the pipeline is worth
  // at the shop's own odds, and what is still to find. A donut of three stages
  // was the other candidate and it answered "how many enquiries", which the
  // team strip underneath already answers.
  const segs = (r.segments || []).filter((x) => Number(x.share) > 0);
  const inks = ['var(--ok)', 'var(--t-blue)', 'var(--surface-3)'];
  const R = 46;
  const C = 2 * Math.PI * R;
  let at = 0;
  const arcs = segs.length
    ? segs.map((seg) => {
      const len = Math.max(0, seg.share * C - 2.5);
      const dash = `${len} ${C - len}`;
      const offset = -at;
      at += seg.share * C;
      const ink = seg.key === 'gap' ? 'var(--accent-3)' : (inks[seg.colour] || 'var(--accent)');
      return `<circle class="rg-arc ${esc(seg.key)}" cx="60" cy="60" r="${R}" stroke="${ink}"
        stroke-dasharray="${dash}" stroke-dashoffset="${offset}" />`;
    }).join('')
    : `<circle class="rg-arc" cx="60" cy="60" r="${R}" stroke="var(--surface-3)" stroke-dasharray="${C} 0" />`;
  const covered = r.covered;
  // The number is the sales team's own. It used to say an admin sets it in
  // Settings, which sent a rep to a screen they cannot open to do their job.
  const role = String(((S.d || {}).me || {}).role || '');
  // Anybody who can open this page works the number, so anybody who can open it
  // may set it. A person's own target is still a manager's call, which is why
  // the sheet only writes the shop's.
  const setsTarget = cap('page_sales') || cap('ovr') || cap('lead') || role === 'owner' || role === 'admin';
  const big = covered === null ? esc(inrShort(r.booked || 0)) : `${covered}%`;
  const small = covered === null ? 'booked' : 'of target';
  return `<div class="sc-card sc-ring">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('target')}</span>
        <div><p class="sc-eyebrow">${esc(fmtMonth(r.month))}</p><h2>Target and cover</h2></div></div>
      ${setsTarget ? `<button class="rg-set" data-act="dash-target">${icon('target')}<span>${r.target > 0 ? 'Change' : 'Set target'}</span></button>`
        : `<span class="rg-chip${covered !== null && covered >= 100 ? ' done' : ''}">${r.target > 0
          ? (covered !== null && covered >= 100 ? 'target met' : esc(inrShort(r.target)) + ' set')
          : 'no target'}</span>`}
    </div>
    <div class="rg-body">
      <div class="rg-dial">
        <svg viewBox="0 0 120 120" role="img" aria-label="${covered === null ? 'No target set' : `${covered}% of the month's target`}">
          <circle class="rg-track" cx="60" cy="60" r="${R}" />
          ${arcs}
        </svg>
        <div class="rg-mid">
          <b>${big}</b>
          <span>${esc(small)}</span>
        </div>
      </div>
      <div class="rg-side">
        ${r.target > 0 ? `
          <div class="rg-money"><b>${esc(inrShort(r.booked))}</b><span>booked</span></div>
          <div class="rg-cover"><i style="width:${Math.min(100, covered || 0)}%"></i></div>
          <p class="rg-left">${r.left > 0 ? `${esc(inrShort(r.left))} still to go` : 'Target met for this month'}</p>`
        : `<p class="rg-none">No target for ${esc(fmtMonth(r.month))} yet. Set it here and this ring fills from what you have already booked.</p>`}
        <div class="rg-legend">
          ${(r.segments || []).map((seg, i) => `<span class="${esc(seg.key)}">
            <i style="background:${seg.key === 'gap' ? 'var(--accent-3)' : (inks[i] || 'var(--accent)')}"></i>
            ${esc(seg.label)}<b>${esc(inrShort(seg.value))}</b></span>`).join('')}
        </div>
        <div class="rg-stages">
          ${(r.slices || []).filter((sl) => Number(sl.count) > 0).map((sl) => `<span class="${esc(sl.key)}"><b>${sl.count}</b>${esc(sl.label)}</span>`).join('')}
        </div>
      </div>
    </div>
  </div>`;
}

/**
 * One person, named: who moved the most on the day the page opened.
 *
 * The team strip says who exists. This says who did something, which is the
 * question a manager asks across the desk in the morning, and it is the only
 * place on the page that congratulates anybody.
 */
function dashStar(D) {
  const d = D.data;
  const star = d.dayStar;
  const tl = d.dayTimeline || { day: '', items: [] };
  const today = (d.today || '').slice(0, 10);
  const when = tl.day === today ? 'today' : repDate(tl.day || today);
  if (!star) {
    return `<div class="sc-card sc-star quiet">
      <div class="sc-card-head"><div class="sc-card-lead"><span class="sc-head-ico">${icon('flame')}</span>
        <div><p class="sc-eyebrow">${esc(when)}</p><h2>Nothing booked yet</h2></div></div></div>
      <div class="star-body">
        <p class="star-quiet">The first order of the day lands here with the person who brought it.</p>
      </div>
    </div>`;
  }
  return `<div class="sc-card sc-star">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('flame')}</span>
        <div><p class="sc-eyebrow">${esc(when)}</p><h2>Most on it</h2></div></div>
      <span class="star-badge">${star.count} order${star.count === 1 ? '' : 's'}</span>
    </div>
    <div class="star-body">
      <button class="star-person" data-act="dash-member" data-sub="${esc(star.sub)}">
        <span class="star-ava">${esc(initials(star.name, ''))}</span>
        <span class="star-who"><b>${esc(star.name || 'Unnamed')}</b><em>${esc(inrShort(star.value))} booked</em></span>
        <span class="star-go">${icon('trend')}</span>
      </button>
      <div class="star-day">
        ${(tl.items || []).slice(0, 4).map((it) => `<span class="star-item ${esc(it.what || it.kind)}">
          <i></i>${esc(it.title)}${it.value ? `<b>${esc(inrShort(it.value))}</b>` : ''}
        </span>`).join('') || '<span class="star-item"><i></i>No activity logged yet today.</span>'}
      </div>
    </div>
  </div>`;
}

/**
 * The month, small, with the days that have work on them marked.
 *
 * A calendar on a dashboard is not a diary - it is the answer to "which days
 * were busy", so the only thing it encodes is how much was booked on a day. A
 * day with work is filled; the busiest is filled darkest. Clicking one opens that
 * day's orders, because a mark that cannot be opened is a decoration.
 */
function dashMonth(D) {
  const d = D.data;
  const today = (d.today || '').slice(0, 10);
  // The month being looked at, chosen inside the card. The server sends a year
  // of grids, so stepping back a month is a redraw and not a request.
  const month = S.dash.calMonth || today.slice(0, 7);
  const weeks = (d.calendars && d.calendars[month]) || (month === today.slice(0, 7) ? d.calendar : null) || [];
  const days = weeks.flat().filter(Boolean);
  const chosen = S.dash.day || today;
  if (!days.length) {
    return `<div class="sc-card sc-cal-card">
      <div class="sc-card-head"><div><h2>${esc(fmtMonth(month))}</h2><p>No month to show.</p></div></div>
    </div>`;
  }
  const peak = Math.max(1, ...days.map((x) => Number(x.value) || 0));
  const busy = days.filter((x) => Number(x.count) > 0).length;
  const dow = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  // A year of month names to step through, newest first, and the years that the
  // year-of-grids actually covers.
  const months = Object.keys(d.calendars || { [today.slice(0, 7)]: [] }).sort().reverse();
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  const year = month.slice(0, 4);
  return `<div class="sc-month">
    <div class="sc-card sc-cal-card">
      <div class="sc-cal-head">
        <button class="sc-cal-nav" data-act="dash-cal-step" data-step="-1" aria-label="Previous month">${icon('back')}</button>
        <select class="sc-cal-sel" data-act="dash-cal-month" aria-label="Which month">
          ${months.filter((m) => m.slice(0, 4) === year).map((m) => `<option value="${esc(m)}"${m === month ? ' selected' : ''}>${esc(fmtMonth(m))}</option>`).join('')}
        </select>
        <select class="sc-cal-sel sc-cal-sel-year" data-act="dash-cal-year" aria-label="Which year">
          ${years.map((y) => `<option value="${esc(y)}"${y === year ? ' selected' : ''}>${esc(y)}</option>`).join('')}
        </select>
        <button class="sc-cal-nav" data-act="dash-cal-step" data-step="1" aria-label="Next month">${icon('next')}</button>
        <div class="sc-cal-right">
          <span class="sc-cal-count">${busy} day${busy === 1 ? '' : 's'} booked</span>
          <button class="sc-cal-today" data-act="dash-cal-today">Today</button>
        </div>
      </div>
      <div class="sc-cal">
        <div class="sc-cal-dow">${dow.map((x) => `<span>${x}</span>`).join('')}</div>
        <div class="sc-cal-grid">
          ${weeks.flatMap((w) => w.map((cell) => {
            if (!cell) return '<span class="sc-cal-blank"></span>';
            const n = Number(cell.value) || 0;
            const level = n ? Math.max(1, Math.round((n / peak) * 4)) : 0;
            const cls = [
              'sc-cal-day',
              level ? 'has l' + level : 'empty',
              cell.date === today ? 'today' : '',
              chosen === cell.date ? 'on' : '',
            ].filter(Boolean).join(' ');
            const tip = n ? `${cell.date} · ${inrShort(n)} · ${cell.count}` : `${cell.date} · nothing booked`;
            // A dot under the number says what the day was: an order booked, an
            // enquiry that arrived, something closed. The fill behind the number
            // is how much it was worth, so the two read together.
            const mark = cell.mark ? `<i class="sc-cal-mark ${esc(cell.mark)}"></i>` : '';
            return `<button class="${cls}" data-act="dash-day" data-day="${esc(cell.date)}"
              title="${esc(tip)}" aria-label="${esc(tip)}">${Number(cell.date.slice(8, 10))}${mark}</button>`;
          }).join('')).join('')}
        </div>
      </div>
      <div class="sc-cal-legend">
        <span><i class="mark-won"></i>order booked</span>
        <span><i class="mark-lead"></i>enquiry in</span>
        <span><i class="mark-close"></i>closed</span>
        <span><i class="d2"></i>some</span>
        <span><i class="d4"></i>most</span>
      </div>
    </div>
    ${dashDay(d, chosen, month)}
  </div>`;
}

/**
 * What happened on one day, beside the calendar rather than under it.
 *
 * The calendar is small on purpose: the question it answers is "which day",
 * and that is a glance. What happened on the day is the part that gets read,
 * so it gets the width and the rows.
 */
function dashDay(d, date, month) {
  const grid = (d.calendars && d.calendars[String(date || '').slice(0, 7)])
    || (month && d.calendars && d.calendars[month]) || d.calendar || [];
  const cell = grid.flat().find((x) => x && x.date === date);
  const rows = (cell && cell.rows) || [];
  const events = ((d.dayEvents || {})[date] || []).slice(0, 14);
  const leads = (d.pipeline ? (d.pipeline.cards || []) : [])
    .filter((x) => String(x.follow_up_on || '').slice(0, 10) === date);
  const booked = rows.reduce((n, r) => n + (Number(r.value) || 0), 0);
  const isToday = date === (d.today || '').slice(0, 10);
  const items = events.length + leads.length;
  // The date is the card's title, in the shape the reference uses: one line,
  // then a count of what is on it. "What happened" is a timeline, not a table -
  // the time sits on the left and the event on the right, in the order it
  // happened, because that is the order somebody reads a day in.
  const pretty = date
    ? new Date(date + 'T00:00:00Z').toLocaleString('en-GB',
      { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : 'Pick a day';
  const kindInk = { order: 'won', won: 'won', lost: 'lost', lead: 'lead', touch: 'touch' };
  const body = [
    events.length ? `<div class="sc-tl">
             ${events.map((it) => `<button type="button" class="sc-tl-row ${esc(it.what || it.kind)}" data-act="${it.what === 'order' ? 'open-order' : 'dash-lead'}" data-id="${esc(it.id || '')}">
         <span class="sc-tl-time">${esc(it.time || '')}</span>
         <span class="sc-tl-dot ${esc(kindInk[it.what || it.kind] || 'lead')}"></span>
         <span class="sc-tl-body">
           <b>${esc(it.title)}</b>
           ${it.detail ? `<em>${esc(it.detail)}</em>` : ''}
         </span>
         ${it.value ? `<span class="sc-tl-val">${esc(inrShort(it.value))}</span>` : ''}
       </button>`).join('')}
    </div>` : '',
    leads.length ? `<div class="sc-day-list">
      <p class="sc-day-label">To chase</p>
      ${leads.map((l) => `<button class="sc-day-row" data-act="dash-lead" data-id="${esc(l.id)}">
        <i class="sc-day-dot chase"></i>
        <span class="sc-day-name">${esc(l.prospect || l.no || '-')}</span>
        <span class="sc-day-meta">${esc(l.owner_name || '')}</span>
        <b>${esc(inrShort(l.value))}</b>
      </button>`).join('')}
    </div>` : '',
  ].filter(Boolean).join('');
  return `<div class="sc-card sc-day">
    <div class="sc-day-head">
      <div class="sc-day-title">
        <h2>${esc(pretty)}${isToday ? ' <span class="sc-today-tag">today</span>' : ''}</h2>
        <p>${items
          ? `${items} ${items === 1 ? 'item' : 'items'}${booked ? ` · ${esc(inrShort(booked))} booked` : ''}`
          : 'nothing booked, nothing due'}</p>
      </div>
      <span class="sc-day-badge">${items} ${items === 1 ? 'item' : 'items'}</span>
    </div>
    <div class="sc-day-body">
      ${body || `<div class="sc-day-quiet"><span>${icon('clock')}</span><p>A quiet day. Nothing booked, no call logged, nothing due.</p></div>`}
    </div>
    <div class="sc-day-foot">
      <span class="sc-day-foot-time">All times in India time</span>
    </div>
  </div>`;
}

/**
 * Targets, and how far the month has got.
 *
 * A bar, not a dial: the question is "how much of the number is done", and a bar
 * answers a fraction better than an arc does - it has a length you can compare
 * with the one under it. The figure is printed to the right so the bar does not
 * have to be read precisely.
 */
function dashTargets(D) {
  const d = D.data;
  const line = d.targetLine || [];
  const buckets = d.buckets || [];
  const monthKey = (d.today || '').slice(0, 7);
  const thisMonth = buckets.find((b) => String(b.month) === monthKey);
  const target = (() => {
    const idx = buckets.findIndex((b) => String(b.month) === monthKey);
    return idx >= 0 ? Number(line[idx]) || 0 : 0;
  })();
  const booked = thisMonth ? Number(thisMonth.value) || 0 : 0;
  const pct = target > 0 ? Math.min(999, Math.round((booked / target) * 100)) : 0;
  const t = d.total || { kwp: 0, tons: 0 };
  // Only a row with something to be measured against gets a bar. The pipeline
  // is not a slice of the month's target - it is work for later - so it is
  // shown as its own number rather than drawn as 300% of a bar that means
  // something else.
  const openValue = Number((d.funnel || {}).openValue) || 0;
  const rows = [
    { label: 'Booked this month', value: booked, of: target, money: true },
    { label: 'Open pipeline', value: openValue, of: 0, money: true, note: 'not part of the target' },
    { label: 'Capacity booked', value: t.kwp || 0, of: 0, money: false, unit: 'kWp', note: 'in production' },
  ];
  return `<div class="sc-card sc-goals">
    <div class="sc-card-head">
      <div><h2>Targets</h2><p>${target > 0 ? `${esc(inrShort(target))} set for ${esc(fmtMonth(monthKey))}` : 'No target set for this month'}</p></div>
      ${target > 0 ? `<span class="sc-goal-pct${pct >= 100 ? ' done' : ''}">${pct}%</span>` : ''}
    </div>
    <div class="sc-goals-body">
      ${rows.map((r) => {
        const have = r.of > 0 ? Math.min(100, Math.round((r.value / r.of) * 100)) : 0;
        const say = r.money ? inrShort(r.value) : `${n1(r.value)} ${r.unit}`;
        const of = r.of > 0 ? (r.money ? ` of ${esc(inrShort(r.of))}` : ` of ${n1(r.of)}`) : '';
        return `<div class="sc-goal">
          <div class="sc-goal-line">
            <span>${esc(r.label)}${r.note ? `<em>${esc(r.note)}</em>` : ''}</span>
            <b>${esc(say)}<small>${of}</small></b>
          </div>
          ${r.of > 0 ? `<span class="sc-goal-bar"><i style="width:${Math.max(have > 0 ? 2 : 0, have)}%"></i></span>` : ''}
        </div>`;
      }).join('')}
    </div>
    ${target > 0 ? '' : `<p class="sc-goal-hint">An admin can set this month's number in Settings -> Planning, and it appears here with the line on the chart.</p>`}
  </div>`;
}

/** "December 2026" from "2026-12", and "" from anything else. */
function fmtMonth(key) {
  if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return '';
  return new Date(key + '-01T00:00:00Z')
    .toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The pipeline, on its own page.
 *
 * A board needs width and the dashboard needs air, so they are two places. The
 * forecast sits on top because it is the number the pipeline exists to produce.
 */
/**
 * The TDS Approval queue, on the Sales desk as its own tab: what the
 * designers have handed over and Sales has to answer. Approve and MF &
 * Design begins with the same designer; need-changes opens the note-and-days
 * dialog, and the days join the plan beside hold_days.
 */
function dashTdsPage() {
  const orders = (S.d.orders || []).filter((o) => o && o.status === 'open' && !orderIsClosedOrComplete(o));
  const toStart = orders
    .filter((o) => !o.tds_state && !(o.a || {}).des && String(o.design_ready || '') !== 'yes')
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const pending = orders
    .filter((o) => o.tds_state === 'sales' || o.tds_state === 'customer')
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const recentTds = Object.entries(S.actionFeedback || {})
    .filter(([key, feedback]) => key.startsWith('tds-approval:') && Date.now() - Number(feedback.at || 0) < ACTION_FEEDBACK_TTL)
    .map(([key, feedback]) => {
      const id = key.slice('tds-approval:'.length);
      return { id, feedback, order: orders.find((o) => String(o.id) === id) };
    })
    .filter((item) => item.order && !pending.some((o) => String(o.id) === item.id))
    .sort((a, b) => Number(b.feedback.at || 0) - Number(a.feedback.at || 0))[0] || null;
  if (!pending.length && !toStart.length && !recentTds) {
    return `<div class="tds-queue-empty">${icon('check')}
      <p><b>Nothing is waiting on Sales</b>
      <span>Every TDS &amp; BOM has been started or answered. The next one lands here when an order needs it.</span></p></div>`;
  }
  const startRows = toStart.map((o) => `<div class="tds-q-row">
    <div class="tds-q-main">
      <div class="tds-q-line">
        <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
        <span class="dsg-cust" title="${esc(o.customer || 'Customer')}">${esc(o.customer || 'Customer')}</span>
        <span class="part-meta">Design not started</span>
      </div>
    </div>
    <div class="tds-q-acts">
      <button type="button" class="btn small primary" data-act="tds-start" data-id="${esc(o.id)}">${icon('check')}<span>Start TDS &amp; BOM</span></button>
    </div>
  </div>`).join('');
  const approvalRows = pending.map((o) => {
    const rev = Number(o.tds_revision) || 1;
    const days = Number(o.tds_days) || 0;
    return `<div class="tds-q-row">
      <div class="tds-q-main">
        <div class="tds-q-line">
          <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
          <span class="dsg-cust" title="${esc(o.customer || 'Customer')}">${esc(o.customer || 'Customer')}</span>
          <span class="dsg-by">${icon('user')}${esc(o.tds_name || 'designer not named')}</span>
          <span class="part-meta">Revision ${rev}${days ? ` · ${days} day(s) added to the plan` : ''}</span>
        </div>
      </div>
      <div class="tds-q-acts">${tdsApprovalActionMenuHtml(o)}</div>
    </div>`;
  }).join('');
  const recentRow = recentTds ? `<div class="tds-q-row tds-q-result">
    <div class="tds-q-main">
      <div class="tds-q-line">
        <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(recentTds.id)}">${esc(recentTds.id)}</button>
        <span class="dsg-cust" title="${esc(recentTds.order.customer || 'Customer')}">${esc(recentTds.order.customer || 'Customer')}</span>
        <span class="part-meta">Just answered</span>
      </div>
    </div>
    <div class="tds-q-acts">
      <button type="button" class="act-btn result-${esc(recentTds.feedback.tone)}" disabled>
        ${icon(recentTds.feedback.icon)}<span>${esc(recentTds.feedback.label)}</span>
      </button>
    </div>
  </div>` : '';
  return `<div class="tds-queue">
    ${toStart.length ? `<div class="tds-q-head">
      <p class="sc-eyebrow">Start TDS &amp; BOM</p>
      <h3>${toStart.length} ready for Design</h3>
      <p class="sub-line">Sales names the designer who makes the TDS &amp; BOM and carries MF &amp; Design too.</p>
    </div>${startRows}` : ''}
    ${pending.length ? `<div class="tds-q-head">
      <p class="sc-eyebrow">TDS Approvals</p>
      <h3>${pending.length} waiting on Sales</h3>
      <p class="sub-line">Approve and MF &amp; Design begins with the same designer. Need changes sends it back with the days you name - every round is Revision 1, 2, 3...</p>
    </div>${approvalRows}` : ''}
    ${recentRow ? `<div class="tds-q-head"><p class="sc-eyebrow">Latest response</p></div>${recentRow}` : ''}
  </div>`;
}

function dashPipelinePage() {
  const D = S.dash;
  const d = D.data;
  if (!d || D.customPending) return dashPendingView(D);
  const p = d.pipeline || null;
  const fn = d.funnel || null;
  return `<div class="sc-page">
    ${dashControls(D)}
    ${dashForecast(D)}
    ${dashFunnel(fn)}
    ${dashPipeline(D)}
    ${dashQuality(D)}
  </div>`;
}

function dashFunnel(fn) {
  if (!fn || !(fn.steps || []).length) return '';
  const steps = fn.steps;
  const top = Math.max(1, ...steps.map((f) => f.reached));
  return `<div class="sc-card">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('funnel')}</span>
        <div><p class="sc-eyebrow">Pipeline</p><h3>Where enquiries stop</h3></div></div>
      <small class="sc-hint">${fn.openCount} open · ${esc(inrShort(fn.openValue))}</small>
    </div>
    <div class="funnel-rows">
      ${steps.map((f, i) => `<button class="funnel-row" data-act="dash-funnel-tab" data-tab="open" data-stage="${esc(f.key)}">
        <span class="funnel-name">${esc(f.label)}</span>
        <span class="funnel-track"><i style="width:${Math.max(6, Math.round((f.reached / top) * 100))}%"></i></span>
        <span class="funnel-num">${f.reached}</span>
        <span class="funnel-rate">${i === 0 ? '' : (f.rate === null ? '-' : f.rate + '%')}</span>
      </button>`).join('')}
    </div>
    <div class="funnel-foot">
      <span><b>${fn.decided}</b> decided</span>
      <span><b>${fn.winRate === null ? '-' : fn.winRate + '%'}</b> win rate</span>
      <span><b>${fn.lost}</b> lost · ${esc(inrShort(fn.lostAmount))}</span>
    </div>
  </div>`;
}

/**
 * The pipeline, as a board.
 *
 * Four columns, one card per open enquiry, and each card says the thing that
 * makes it worth opening: what it is worth, and whether anybody has touched it.
 * The order inside a column is the order to work them in, so the leftmost card
 * in "New" is the one that has gone quiet longest.
 *
 * Cards are buttons, not drag handles. Dragging is a mouse gesture that cannot be
 * done from a phone and cannot be done with a keyboard, and the desk already has
 * a drawer with the stage buttons in it. Opening the card is the same click on
 * every device.
 */

function dashPipeline(D) {
  const d = D.data;
  const p = d && d.pipeline;
  if (!p) return '';
  const cols = p.columns || [];
  if (!cols.length) return '';
  const worker = (c) => {
    const ink = c.owner_sub
      ? ownerColour({ sub: c.owner_sub, colour: (d.owners || []).findIndex((o) => o.sub === c.owner_sub) })
      : 'var(--text-3)';
    return `<button class="pipe-card${c.idle ? ' idle' : ''}${c.chase === 'undated' ? ' undated' : ''}"
      data-act="dash-lead" data-id="${esc(c.id)}">
      <span class="pipe-top">
        <span class="pipe-name">${esc(c.prospect)}</span>
        <span class="pipe-dot" style="background:${ink}" title="${esc(c.owner_name || 'Nobody')}"></span>
      </span>
      <span class="pipe-mid">
        <b>${esc(inrShort(c.value))}</b>
        <small>${c.kwp ? esc(n1(c.kwp)) + ' kWp' : 'no size'}</small>
      </span>
      <span class="pipe-next">${esc(c.next)}</span>
      <span class="pipe-foot">
        <span>${esc(c.owner_name || 'Nobody')}</span>
        <span>${c.daysIdle === null ? '' : esc(String(c.daysIdle)) + 'd'}</span>
      </span>
    </button>`;
  };
  return `<div class="sc-card sc-pipe">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('funnel')}</span>
        <div><p class="sc-eyebrow">The work</p><h3>Pipeline</h3></div></div>
      <div class="inline pipe-flags">
        ${p.undated ? `<span class="pipe-flag warn">${p.undated} with no date</span>` : ''}
        ${p.late ? `<span class="pipe-flag bad">${p.late} late</span>` : ''}
        ${p.idle ? `<span class="pipe-flag">${p.idle} quiet 7+ days</span>` : ''}
      </div>
    </div>
    <div class="pipe-board">
      ${cols.map((col) => `<div class="pipe-col" data-stage="${esc(col.key)}">
        <div class="pipe-col-head">
          <span class="pipe-col-name">${esc(col.label)}</span>
          <span class="pipe-col-num">${col.count}</span>
          <span class="pipe-col-val">${esc(inrShort(col.value))}</span>
        </div>
        <div class="pipe-cards">
          ${col.cards.length ? col.cards.map(worker).join('') : '<p class="pipe-empty">Nothing here.</p>'}
        </div>
      </div>`).join('')}
    </div>
  </div>`;
}

/** What the pipeline is worth if the shop's own conversion rates hold. */

function dashForecast(D) {
  const d = D.data;
  const p = d && d.pipeline;
  if (!p) return '';
  const booked = (d.total || {}).value || 0;
  const total = booked + p.weighted;
  const thin = (p.odds || []).filter((o) => o.assumed && o.key !== 'won').length;
  return `<div class="sc-card">
    <div class="sc-card-head">
      <div class="sc-card-lead"><span class="sc-head-ico">${icon('chart')}</span>
        <div><p class="sc-eyebrow">Likely</p><h3>What this period will close at</h3></div></div>
      <small class="sc-hint">${thin ? 'Weighted by this shop\'s own rates where there is enough history' : 'Weighted by this shop\'s own conversion rates'}</small>
    </div>
    <div class="fc-row">
      <div class="fc-fig"><b>${esc(inrShort(booked))}</b><span>booked</span></div>
      <div class="fc-op">+</div>
      <div class="fc-fig"><b>${esc(inrShort(p.weighted))}</b><span>pipeline, weighted</span></div>
      <div class="fc-op">=</div>
      <div class="fc-fig strong"><b>${esc(inrShort(total))}</b><span>expected</span></div>
    </div>
    <div class="fc-odds">
      ${(p.odds || []).filter((o) => o.key !== 'won').map((o) => `<span class="${o.assumed ? 'thin' : ''}">
        ${esc(o.key === 'new' ? 'New' : (o.key === 'contacted' ? 'Under discussion' : 'Quotation sent'))}
        <b>${o.rate}%</b>${o.assumed ? '<i>assumed</i>' : ''}</span>`).join('')}
    </div>
  </div>`;
}

/** The whole board tab. */

function dashQuality(D) {
  const d = D.data;
  if (!d) return '';
  const losses = d.losses || [];
  const sources = d.sourceQuality || [];
  if (!losses.length && !sources.length) return '';
  return `<div class="sc-split">
    <div class="card">
      <div class="sc-card-head"><div class="sc-card-lead"><span class="sc-head-ico">${icon('warn')}</span>
        <div><p class="sc-eyebrow">Losses</p><h3>Why enquiries were lost</h3></div></div>
        <small class="sc-hint">${losses.reduce((s2, l) => s2 + l.count, 0)} lost</small></div>
      <div class="quality-rows">
        ${losses.length ? losses.map((l) => `<button type="button" class="quality-row" data-act="sales-lost-tab" title="Show the lost enquiries">
          <span class="q-name">${esc(l.label)}</span>
          <span class="q-bar"><i style="width:${Math.round((l.count / losses[0].count) * 100)}%"></i></span>
          <span class="q-num">${l.count}</span>
          <span class="q-val">${esc(inrShort(l.value))}</span>
        </button>`).join('') : '<p class="pipe-empty">Nothing has been lost.</p>'}
      </div>
    </div>
    <div class="card">
      <div class="sc-card-head"><div class="sc-card-lead"><span class="sc-head-ico">${icon('tag')}</span>
        <div><p class="sc-eyebrow">Channels</p><h3>Which source pays</h3></div></div>
        <small class="sc-hint">won, of everything that arrived</small></div>
      <div class="quality-rows">
        ${sources.length ? sources.slice(0, 6).map((q) => `<div class="quality-row">
          <span class="q-name">${esc(q.label)}</span>
          <span class="q-bar"><i style="width:${q.rate === null ? 0 : q.rate}%"></i></span>
          <span class="q-num">${q.won}/${q.leads}</span>
          <span class="q-val">${esc(inrShort(q.value))}</span>
        </div>`).join('') : '<p class="pipe-empty">No enquiries with a source yet.</p>'}
      </div>
    </div>
  </div>`;
}

/** The two rings: who, and from where. */


function viewSalesDash() {
  const D = S.dash;
  if (!D.data && !D.loading && !D.error && !D.customPending) loadDash();
  // Four places, because the desk has four jobs: look at the month, read every
  // enquiry in it, work the board, and read a person. The list is the second of
  // them - it is what the desk opens after the shape of the month - so it is a
  // tab beside them and not a shortcut in the corner.
  // Enquiries is a tab, not a button in the head.
  //
  // It was reachable only through "All enquiries" in the corner, which is where
  // a page puts a shortcut to something else - so the one list the desk works
  // all day read as a side door. It is the second thing anybody opens: the
  // month's shape, then every enquiry in it.
  const tabs = [
    { key: 'board', label: 'Overview' },
    { key: 'desk', label: 'Enquiries' },
    { key: 'pipeline', label: 'Pipeline' },
    { key: 'members', label: 'Members' },
  ];
  // The queue of TDS & BOMs the designers have handed over. It is Sales's
  // screen - the people who answer it - so the tab is there for them and not
  // for everybody who can read the desk.
  if (tdsSalesCap()) tabs.push({ key: 'tds', label: 'TDS Approvals' });
  // 'desk' is also still a place a link can land on - a funnel row opens the
  // list filtered to its stage - so it is a valid state even though the tab bar
  // now names it outright.
  const tab = tabs.some((t) => t.key === D.tab) || D.tab === 'desk' ? D.tab : 'board';
  return `<div class="dash-bar">
    <div class="dash-tabs">
      ${tabs.map((t) => `<button class="dash-tab${tab === t.key ? ' on' : ''}"
        data-act="dash-tab" data-tab="${t.key}">${esc(t.label)}</button>`).join('')}
    </div>
    <div class="dash-bar-tools">
      ${tab === 'desk' && cap('lead') ? `<button class="dash-new" data-act="lead-new">${icon('plus')}<span>New Enquiry</span></button>` : ''}
    </div>
  </div>
  <div class="dash-body">
    ${tab === 'desk' ? viewSales()
      : tab === 'pipeline' ? dashPipelinePage()
        : tab === 'members' ? dashMembersPage(D)
          : tab === 'tds' ? dashTdsPage()
            : dashBoard()}
  </div>`;
}

/** The tab, turned into rows. Kept apart from the markup so the smoke can test it. */
function salesFiltered(rows, tab) {
  const soonest = (a, b) => (String(a.follow_up_on || '9999') + (a.follow_up_time || '99')).localeCompare(String(b.follow_up_on || '9999') + (b.follow_up_time || '99'));
  if (tab === 'overdue') return rows.filter((l) => l.chase === 'chase').sort((a, b) => (b.overdue || 0) - (a.overdue || 0));
  if (tab === 'today') return rows.filter((l) => l.chase === 'today').sort(soonest);
  if (tab === 'ahead') return rows.filter((l) => l.chase === 'ahead').sort(soonest);
  if (tab === 'undated') return rows.filter((l) => l.chase === 'undated');
  if (tab === 'open') return rows.filter((l) => l.open).sort(soonest);
  if (tab === 'won' || tab === 'lost' || tab === 'closed') return rows.filter((l) => l.stage === tab);
  return [...rows];
}

/** Whether a row is what was typed. Every word has to be somewhere in it, and a
 * number is matched on its digits, so 98200 11111 finds 9820011111. */
function salesFound(l, q) {
  const text = String(q || '').trim().toLowerCase();
  if (!text) return true;
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 4 && /^[\d\s+()-]+$/.test(text)
    && [l.phone, l.whatsapp].some((p) => String(p || '').replace(/\D/g, '').includes(eqDigits(digits)))) return true;
  const hay = [l.no, l.prospect, l.project, l.site, l.city, l.phone, l.whatsapp, l.email, l.contact, l.owner_name,
    l.source_label, l.segment, l.structure_type, l.coating, l.order_id].filter(Boolean).join(' ').toLowerCase();
  return text.split(/\s+/).every((w) => hay.includes(w));
}

/** Who the enquiries on this list belong to, by account, so a renamed person keeps their rows. */
function salesOwners(rows) {
  const map = new Map();
  rows.forEach((l) => map.set(String(l.owner_sub || 'none'), l.owner_sub ? (l.owner_name || 'Former user') : 'Not assigned'));
  return [...map].map(([sub, name]) => ({ sub, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The figures over the list, counted from the rows it shows. */
function salesCount(rows) {
  const fn = { by: {}, inPlay: 0, inPlayAmount: 0, guessed: 0, won: 0, wonAmount: 0, ordered: 0, lost: 0, overdue: 0, dueToday: 0 };
  for (const l of rows) {
    const amount = Number(l.value_calc) || 0;
    const step = fn.by[l.stage] || (fn.by[l.stage] = { count: 0, amount: 0 });
    step.count += 1;
    step.amount += amount;
    if (l.open) {
      fn.inPlay += 1;
      fn.inPlayAmount += amount;
      if (l.value_source === 'estimate' || l.value_source === 'kwp') fn.guessed += 1;
      if (l.chase === 'chase') fn.overdue += 1;
      if (l.chase === 'today') fn.dueToday += 1;
    } else if (l.stage === 'won') {
      fn.won += 1;
      fn.wonAmount += amount;
      if (l.order_id) fn.ordered += 1;
    } else if (l.stage === 'lost') fn.lost += 1;
  }
  fn.decided = fn.won + fn.lost;
  fn.winRate = fn.decided ? Math.round((fn.won / fn.decided) * 100) : null;
  return fn;
}

/** One lead, as a line on the board. */
function salesRowHtml(l, today) {
  const late = l.chase === 'chase';
  const tone = late ? 'late' : (l.chase === 'today' ? 'today' : (l.chase === 'undated' ? 'undated' : ''));
  return `<div class="sales-row ${tone}" data-act="lead-open" data-id="${esc(l.id)}" role="button" tabindex="0">
    <div class="sales-who">
      <div class="sales-name">${esc(l.prospect)}</div>
      <small class="sub-line">
        ${l.channel ? `<span class="src-chip" title="Arrived by itself from ${esc(l.channel_label)}">${esc(l.channel_label)}</span>` : ''}
        ${esc([l.no, l.city || l.site, l.project].filter(Boolean).join(' · '))}
      </small>
    </div>
    <div class="sales-stage">
      <span class="sales-chip">${esc(l.stage_label || l.stage)}</span>
      <div class="sales-bar"><i style="width:${Number(l.progress) || 0}%"></i></div>
    </div>
    <div class="sales-money">
      <b>${inrShort(l.value_calc)}</b>
      <small class="sub-line">${esc(VALUE_SOURCE[l.value_source] || '')}${l.kwp ? ' · ' + n1(l.kwp) + ' kW' : ''}</small>
    </div>
    <div class="sales-when">
      ${l.open
        ? (late ? `<span class="sales-due late">${l.overdue}d late</span>`
          : (l.chase === 'today' ? `<span class="sales-due today">${l.follow_up_time ? esc(eqClock(l.follow_up_time)) : 'today'}</span>`
            : (l.chase === 'undated' ? `<span class="sales-due undated">no date</span>`
              : `<span class="sales-due">${eqWhen(l)}</span>`)))
        : `<span class="sales-due">${l.closed_at ? fmt(String(l.closed_at)) : ''}</span>`}
      <small class="sub-line">${esc(l.owner_name || 'Not assigned')}</small>
    </div>
  </div>`;
}

/** The funnel, drawn as a row of counters rather than a chart nobody reads. */
function salesFunnelCard(D, fn) {
  const stages = (D.stages || []).filter((s) => s.key !== 'lost' && s.key !== 'closed');
  const total = Math.max(1, ...stages.map((s) => (fn.by[s.key] || {}).count || 0));
  return `<div class="card" style="margin-top:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('chart')}</span>
        <div><p class="h-eyebrow">The funnel</p><h3>Where the enquiries are</h3></div></div>
      <small class="hint">${fn.decided ? `win rate ${fn.winRate}% over ${fn.decided} decided` : 'nothing decided yet'}</small>
    </div>
    <div class="sales-funnel">
      ${stages.map((s) => {
        const c = fn.by[s.key] || { count: 0, amount: 0 };
        return `<button type="button" class="sales-step${S.sales.stage === s.key ? ' on' : ''}" data-act="sales-stage" data-stage="${esc(s.key)}"
          title="Show ${esc(s.label)} enquiries">
          <span class="sales-step-label">${esc(s.label)}</span>
          <span class="sales-step-bar"><i style="width:${Math.round((c.count / total) * 100)}%"></i></span>
          <span class="sales-step-num"><b>${c.count}</b><small>${inrShort(c.amount)}</small></span>
        </button>`;
      }).join('')}
    </div>
    ${fn.decided && fn.decided < 5 ? `<p class="hint" style="margin-top:10px">Only ${fn.decided} decided deal${fn.decided === 1 ? '' : 's'} so far - the win rate will move a lot for a while.</p>` : ''}
  </div>`;
}

/** Why the deals that died, died. The useful part of a lost lead. */
function salesLostCard(D) {
  const lost = D.lost || {};
  const reasons = (D.lostReasons || []);
  const total = reasons.reduce((s, r) => s + (lost[r.key] || 0), 0);
  if (!total) return '';
  return `<div class="card" style="margin-top:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('withdraw')}</span>
        <div><p class="h-eyebrow">What went wrong</p><h3>${total} lost, by reason</h3></div></div>
    </div>
    <div class="sales-lost">
      ${reasons.filter((r) => lost[r.key]).map((r) => `<button type="button" class="sales-lost-row" data-act="sales-lost-tab"
        title="Show the lost enquiries">
        <span>${esc(r.label)}</span>
        <span class="sales-lost-bar"><i style="width:${Math.round(((lost[r.key] || 0) / total) * 100)}%"></i></span>
        <b>${lost[r.key]}</b>
        <small class="hint">${esc(r.fixes)}</small>
      </button>`).join('')}
    </div>
  </div>`;
}

/** Who is doing the work, busiest first. */
function salesRepCard(D) {
  return `<div class="card flush" style="margin-top:14px">
    <div class="card-head">
      <div class="lead"><span class="head-ico grey">${icon('users')}</span>
        <div><p class="h-eyebrow">The desk</p><h3>Who is working what</h3></div></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Rep</th><th class="num">Leads</th><th class="num">Open</th>
        <th class="num">Quoted</th><th class="num">Won</th><th class="num">Lost</th>
        <th class="num">Won value</th><th class="num">Win rate</th></tr></thead>
      <tbody>${D.reps.map((r) => `<tr>
        <td><span class="cust">${esc(r.name)}</span></td>
        <td class="num">${r.leads}</td>
        <td class="num">${r.open}${r.inPlayAmount ? `<small class="sub-line">${inrShort(r.inPlayAmount)}</small>` : ''}</td>
        <td class="num">${r.quoted}</td>
        <td class="num">${r.won}</td>
        <td class="num">${r.lost}</td>
        <td class="num">${inrShort(r.wonAmount)}</td>
        <td class="num">${r.winRate === null ? '<span class="hint">-</span>' : r.winRate + '%'}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </div>`;
}

/** The month's target against what was won, for the company and for each person who has one. */
function salesTargetBand(D, today) {
  const T = (D.targets || {}).shop;
  const reps = (D.targets || {}).reps || [];
  const month = (D.targets || {}).month || today.slice(0, 7);
  const monthLabel = new Date(month + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric' });
  const has = T && T.target;
  if (!has && !reps.length) {
    return `<div class="card" style="margin-top:14px">
      <div class="note"><strong>No target for ${esc(monthLabel)}.</strong>
        ${cap('ovr') ? `<div style="flex:1"></div><button class="btn small" data-act="sales-target">Set the month's target</button>` : ''}</div>
    </div>`;
  }
  const names = new Map(salesPeople().map((p) => [p.sub, p.name]));
  const ahead = has && Number(T.ahead) >= 0;
  return `<div class="card" style="margin-top:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('chart')}</span>
        <div><p class="h-eyebrow">Target</p><h3>${esc(monthLabel)}</h3></div></div>
      <div class="inline">
        ${has ? `<span class="sales-pace ${ahead ? 'ahead' : 'behind'}">${inrShort(Math.abs(T.ahead))} ${ahead ? 'ahead of pace' : 'behind pace'}</span>` : ''}
        ${cap('ovr') ? `<button class="btn ghost small" data-act="sales-target">Change</button>` : ''}
      </div>
    </div>
    ${has ? `<div class="sales-target-bar">
      <div class="sales-target-fill" style="width:${Math.min(100, Number(T.pct) || 0)}%"></div>
      <div class="sales-target-pace" style="left:${Math.min(100, Math.round((T.expected / (T.target || 1)) * 100))}%" title="where the month should be by today"></div>
    </div>
    <div class="sales-target-legend">
      <span><b>${inrShort(T.booked)}</b> won of ${inrShort(T.target)}</span>
      <span class="hint">${T.pct}% · day ${T.elapsed} of ${T.days} · ${inrShort(T.left)} to go</span>
    </div>` : ''}
    ${reps.length ? `<div class="sales-rep-targets">${reps.map((r) => `<div>
      <span>${esc(names.get(r.owner) || 'Former user')}</span>
      <div class="sales-step-bar"><i style="width:${Math.min(100, Number(r.pct) || 0)}%"></i></div>
      <small><b>${inrShort(r.booked)}</b> of ${inrShort(r.target)}</small></div>`).join('')}</div>` : ''}
    <p class="hint sales-target-basis">Counts enquiries marked Won this month. Orders entered are on the Overview tab.</p>
  </div>`;
}

/* ═══ The enquiry: one form, one card ══════════════════════════════════════
 *
 * Two small windows over the list, and nothing else:
 *
 *  - **The form** (`leadFormHtml`) says who is asking and for what. It is used to
 *    add an enquiry and, later, to correct one. Paste a message and it fills
 *    itself. A filled box turns light green; an empty one turns light red after
 *    Auto-fill or Save. The panel beside it scores the record and prices it.
 *  - **The card** (`leadCardHtml`) says what happens next: the stage, the next
 *    call and what the customer said. It opens after saving and from the list.
 *
 * Both drafts live in `S.lead` (`form` and `card`), so a live update never loses
 * what was typed. `S.lead.auto` remembers which boxes Auto-fill wrote: a second
 * message may replace those, and never anything the person typed.
 *
 * Everything is namespaced `eq*` / `.eq-*`, away from the global `.field` rules.
 */

const EQ_TYPES = ['EPC contractor', 'Developer / IPP', 'Dealer', 'Industrial end-user', 'Government / PSU'];
const EQ_STRUCTURES = ['MMS', 'Rooftop', 'Ground mount', 'RCC', 'Elevated', 'Carport', 'Canopy'];
const EQ_COATINGS = ['HDG', 'Galvanised', 'Pre-galvanised'];
const EQ_PRIORITIES = [['High', 'bad'], ['Medium', 'accent'], ['Low', 'ok']];
/** What has to be filled, what it is worth on the ring, and the box to go to. A pair counts once. */
const EQ_TRACK = [
  ['prospect', 'Company / customer name', 20, ['prospect']], ['phone', 'Phone no.', 15, ['phone']],
  ['source', 'Lead source', 5, ['source']], ['city', 'City / area', 10, ['city']],
  ['segment', 'Customer type', 5, ['segment']], ['structure_type', 'Structure type', 10, ['structure_type']],
  ['coating', 'Coating', 5, ['coating']], ['qty', 'Project size or material', 20, ['kwp', 'qty']],
  ['rate', 'Rate per kW or kg', 10, ['rate_kg', 'rate_kw']],
];
/** What a reader may fill. `contact`, `email`, `site` and `project` have no box here; they are kept and shown on the card. */
const EQ_READS = ['prospect', 'phone', 'city', 'segment', 'structure_type', 'coating', 'kwp', 'mt', 'rate_kw', 'rate_kg', 'source',
  'contact', 'email', 'site', 'project'];
const EQ_NUMBERS = ['kwp', 'mt', 'rate_kw', 'rate_kg'];
let EQ_OPENER = null;

const EQ_X = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const eqNone = () => ({ id: null, mode: '', row: null, touches: [], loading: false, error: '', form: null, card: null });
const eqForm = () => (S.lead && S.lead.form) || {};
const eqSet = (patch) => { S.lead.form = { ...eqForm(), ...patch }; };
const eqVal = (F, k) => (F[k] === null || F[k] === undefined ? '' : String(F[k]));
const eqNum = (v) => (Number(v) > 0 && Number.isFinite(Number(v)) ? Number(v) : 0);
const eqEditing = () => !!(S.lead && S.lead.mode === 'edit');

/** Digits only: +91 and a leading 0 are dropped. Never shortened - eleven digits is a mistake to show, not to cut. */
function eqDigits(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[^\d]/g, '')
    .replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
}
const eqToday = () => (S.sales && S.sales.today) || todayLocal();
function eqFuDate(days) {
  return new Date(Date.parse(eqToday() + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
/** Rupees the way the office says them: lakh and crore, not a row of digits. */
function eqMoney(n) {
  if (!(n > 0)) return '-';
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}
/** Steel as typed, in tonnes. The box holds the number and the unit beside it says kg or MT. */
const eqMt = (F) => Math.round(eqNum(F.qty) * (F.unit === '1000' ? 1000 : 1) * 1000) / 1e6;
const eqSteel = (mt) => (mt < 1 ? `${Math.round(mt * 1000)} kg` : `${+mt.toFixed(2)} MT`);

function eqBlank() {
  return { priority: 'Medium', enquiry_on: eqToday(), unit: '1' };
}
/** A saved enquiry as the form holds it. */
function eqFromRow(l) {
  const mt = eqNum(l.mt);
  const F = { unit: mt >= 1 ? '1000' : '1', qty: mt ? String(mt >= 1 ? mt : Math.round(mt * 1000)) : '' };
  for (const k of ['prospect', 'phone', 'whatsapp', 'email', 'contact', 'city', 'site', 'project', 'source', 'campaign', 'segment',
    'structure_type', 'coating', 'kwp', 'rate_kw', 'rate_kg', 'priority', 'enquiry_on', 'notes', 'owner_sub']) F[k] = eqVal(l, k);
  for (const k of ['phone', 'whatsapp']) if (eqDigits(F[k]).length === 10) F[k] = eqDigits(F[k]);
  return F;
}

/* ── what the books already know ── */

/** "Sunrise EPC Pvt. Ltd." and "sunrise epc private limited" are one company. */
const eqNorm = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\b(pvt|private|ltd|limited|llp|co|company|corp|inc)\b/g, ' ').replace(/\s+/g, ' ').trim();
function eqNameMatch(a, b) {
  const x = eqNorm(a);
  const y = eqNorm(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x)));
}

/** Every company the shop has met, for the name box to complete. */
function eqKnown() {
  const names = new Map();
  const add = (n) => { const t = String(n || '').trim(); if (t) names.set(eqNorm(t) || t.toLowerCase(), t); };
  ((S.customers && S.customers.rows) || []).forEach((c) => add(c.name));
  ((S.d && S.d.orders) || []).forEach((o) => add(o.customer));
  ((S.sales && S.sales.rows) || []).forEach((l) => add(l.prospect));
  return [...names.values()].sort((a, b) => a.localeCompare(b)).slice(0, 400);
}

/** The company being typed, found in the customer master, the order book and the enquiries. */
function eqMatch(F) {
  const name = eqVal(F, 'prospect').trim();
  if (name.length < 3) return null;
  const orders = ((S.d && S.d.orders) || []).filter((o) => eqNameMatch(o.customer, name));
  const leads = ((S.sales && S.sales.rows) || []).filter((l) => l.id !== S.lead.id && eqNameMatch(l.prospect, name));
  const cust = ((S.customers && S.customers.rows) || []).find((c) => eqNameMatch(c.name, name));
  if (!orders.length && !leads.length && !cust) return null;
  const src = cust || leads.find((l) => l.phone || l.city) || {};
  const reuse = {};
  for (const k of ['phone', 'city']) {   // only what would fill an empty box
    const v = k === 'phone' ? eqDigits(src[k]) : String(src[k] || '');
    if (v && eqVal(F, k).trim() === '') reuse[k] = v;
  }
  return { orders: orders.length, leads: leads.length, reuse };
}

/** The same number already on file, as the row itself. A deal still open comes first. */
function eqDupRow(F) {
  const key = eqDigits(F.phone);
  if (key.length !== 10) return null;
  const hits = ((S.sales && S.sales.rows) || []).filter((l) => l.id !== S.lead.id
    && (eqDigits(l.phone) === key || eqDigits(l.whatsapp) === key));
  return hits.find((l) => l.open) || hits[0] || null;
}
function eqDup(F) {
  const hit = eqDupRow(F);
  if (!hit || S.lead.dupOk === hit.id) return '';
  const bits = [hit.prospect || hit.no, hit.project, hit.stage_label, hit.owner_name].filter(Boolean).map(esc).join(' · ');
  return `<div class="eq-note" role="status"><span><b>This number is already on file</b>${bits}</span>
    <span class="eq-note-acts"><button type="button" class="eq-link" data-act="lead-dup-open" data-id="${esc(hit.id)}">Open it</button>
    ${eqEditing() ? '' : `<button type="button" class="eq-link" data-act="lead-dup-new" data-id="${esc(hit.id)}">Continue as new</button>`}</span></div>`;
}

/** Tonnes per kW in this shop's own books: the median of past orders, the same
 * structure type when there are enough of them. Null when there is nothing to go on. */
function eqRatio(F) {
  const done = ((S.d && S.d.orders) || []).filter((o) => Number(o.kwp) > 0 && Number(o.mt) > 0);
  const type = eqVal(F, 'structure_type');
  let pool = type ? done.filter((o) => structureType(o.structure_type) === type) : [];
  if (pool.length < 3) pool = done;
  if (pool.length < 3) return null;
  const r = pool.map((o) => Number(o.mt) / Number(o.kwp)).sort((x, y) => x - y);
  return { r: r[Math.floor(r.length / 2)], n: pool.length };
}

/** Steel and value, with where each came from. Per kg wins when both rates are filled,
 * as it does on the server. An estimate is said to be one. */
function eqCalc(F) {
  const kw = eqNum(F.kwp);
  const typed = eqMt(F);
  const kg = eqNum(F.rate_kg);
  const rw = eqNum(F.rate_kw);
  const ratio = (kw && !typed) || (typed && !kw) ? eqRatio(F) : null;
  const guess = kw && !typed && ratio ? Math.max(0.1, Math.round(kw * ratio.r * 10) / 10) : 0;
  const steel = typed ? { mt: typed, how: 'As entered' }
    : guess ? { mt: guess, how: `From ${ratio.n} past orders`, est: true } : null;
  let value = null;
  if (kg && typed) value = { amount: kg * typed * 1000, how: 'By rate / kg' };
  else if (rw && kw) value = { amount: rw * kw, how: 'By rate / kW' };
  else if (kg && guess) value = { amount: kg * guess * 1000, how: 'Estimated', est: true };
  else if (rw && typed && ratio) value = { amount: rw * typed / ratio.r, how: 'Estimated', est: true };
  else if (S.lead.row && Number(S.lead.row.value_calc) > 0 && !kg && !rw) value = { amount: Number(S.lead.row.value_calc), how: VALUE_SOURCE[S.lead.row.value_source] || '' };
  if (value) value.amount = Math.round(value.amount);
  return { steel, value, why: !kw && !typed ? 'Add a size' : (!kg && !rw ? 'Add a rate' : (kg ? 'Add the material' : 'Add the kW')) };
}

/** What could be filled with one tap, each with its reason. Nothing is written until it is pressed. */
function eqSuggest(F, calc) {
  const out = [];
  const m = eqMatch(F);
  const kwp = eqNum(F.kwp);
  const sizes = ((S.d && S.d.orders) || []).map((o) => Number(o.kwp)).filter((n) => n > 0).sort((a, b) => a - b);
  if (m && Object.keys(m.reuse).length) {
    const had = m.orders ? `${m.orders} past order${m.orders > 1 ? 's' : ''}` : `${m.leads || 1} past enquir${m.leads > 1 ? 'ies' : 'y'}`;
    out.push(['reuse', '', `Use saved ${Object.keys(m.reuse).join(' and ')}`, `Known customer, ${had}`]);
  }
  if (calc.steel && calc.steel.est) out.push(['qty', String(calc.steel.mt), `Material: ${calc.steel.mt} MT`, calc.steel.how]);
  if (eqVal(F, 'priority') !== 'High') {
    if (m && m.orders >= 2) out.push(['priority', 'High', 'Priority: High', `Repeat customer, ${m.orders} orders`]);
    else if (kwp && sizes.length >= 8 && kwp >= sizes[Math.floor(sizes.length * 0.75)]) out.push(['priority', 'High', 'Priority: High', 'Above your usual order size']);
  }
  return out;
}

/* ── is it filled ── */

function eqGood(F, k) {
  if (k === 'qty') return eqMt(F) > 0;
  if (k === 'kwp' || k === 'rate_kg' || k === 'rate_kw') return eqNum(F[k]) > 0;
  if (k === 'phone') {
    if (eqEditing() && eqDigits(F.phone) && eqDigits(F.phone) === eqDigits(S.lead.row.phone)) return true;   // an old landline stays
    return /^[6-9]\d{9}$/.test(eqDigits(F.phone));
  }
  if (k === 'source') return eqVal(F, 'source') !== '' && (F.source !== 'other' || eqVal(F, 'campaign').trim() !== '');
  return eqVal(F, k).trim() !== '';
}
const eqMissing = (F) => EQ_TRACK.filter(([, , , boxes]) => !boxes.some((b) => eqGood(F, b)));
function eqState(F, k) {
  if (eqGood(F, k)) return ' ok';
  if (!S.lead.checked) return '';
  const row = EQ_TRACK.find(([, , , boxes]) => boxes.includes(k));
  return row && !row[3].some((b) => eqGood(F, b)) ? ' miss' : '';
}

/* ── the boxes ── */

const eqTag = (k) => `id="eq-${k}" data-lead-field="${k}"`;
function eqWrap(F, k, label, inner, cls) {
  return `<div class="eq-f${cls ? ' ' + cls : ''}${eqState(F, k)}" data-f="${k}"><label for="eq-${k}">${esc(label)}</label>${inner}</div>`;
}
function eqText(F, k, label, cls, o = {}) {
  return eqWrap(F, k, label, `<div class="eq-box">${o.pre ? `<span class="eq-pre">${o.pre}</span>` : ''}
    <input ${eqTag(k)} type="${o.type || 'text'}" value="${esc(eqVal(F, k))}"${o.type === 'number' ? ' min="0" step="any" inputmode="decimal"' : ''}${o.mode ? ` inputmode="${o.mode}"` : ''}${o.list ? ` list="${o.list}"` : ''}${o.ph ? ` placeholder="${esc(o.ph)}"` : ''} autocomplete="off" />${o.post || ''}</div>${o.after || ''}`, cls);
}
/** A dropdown whose last choice, Other, turns the same box into a typing box. */
function eqList(F, k, label, items, cls) {
  const cur = eqVal(F, k);
  const typing = !!(S.lead.typing || {})[k] || (cur !== '' && !items.includes(cur));
  return eqWrap(F, k, label, typing
    ? `<div class="eq-box"><input ${eqTag(k)} type="text" value="${esc(cur)}" placeholder="Type here" autocomplete="off" /><button type="button" class="eq-back" data-act="lead-list" data-field="${k}">List</button></div>`
    : `<div class="eq-box eq-sel"><select ${eqTag(k)}${cur ? '' : ' class="none"'}><option value="">Select</option>
      ${items.map((o) => `<option${o === cur ? ' selected' : ''}>${esc(o)}</option>`).join('')}<option value="__other">Other</option></select></div>`, cls);
}
/** The same for the source, which is stored as a key with the typed words beside it. */
function eqSource(F, cls) {
  const cur = eqVal(F, 'source');
  const all = (S.sales && S.sales.sources) || [];
  const items = all.filter((s) => s.key !== 'other' && (s.pick !== false || s.key === cur));
  return eqWrap(F, 'source', 'Lead source', cur === 'other'
    ? `<div class="eq-box"><input id="eq-source" data-lead-field="campaign" type="text" value="${esc(eqVal(F, 'campaign'))}" placeholder="Type here" autocomplete="off" /><button type="button" class="eq-back" data-act="lead-list" data-field="source">List</button></div>`
    : `<div class="eq-box eq-sel"><select ${eqTag('source')}${cur ? '' : ' class="none"'}><option value="">Select</option>
      ${items.map((s) => `<option value="${esc(s.key)}"${s.key === cur ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}<option value="other">Other</option></select></div>`, cls);
}

function eqPhoneHint(F) {
  const d = eqDigits(F.phone);
  if (!d || eqGood(F, 'phone') || !S.lead.phoneSeen) return '';
  return d.length === 10 ? 'Mobile numbers start with 6 to 9.' : `${d.length} digits, needs 10.`;
}

/* ── the panel beside the form ── */

const eqScore = (F) => EQ_TRACK.reduce((s, [, , p, boxes]) => s + (boxes.some((b) => eqGood(F, b)) ? p : 0), 0);
const eqTier = (n) => (n === 100 ? 'Complete' : n >= 70 ? 'Almost done' : n >= 40 ? 'Good start' : 'Just started');
function eqSideHtml(F) {
  const c = eqCalc(F);
  const sug = eqSuggest(F, c);
  const left = eqMissing(F);
  return `<div class="eq-tiles">
      <div class="eq-card"><h4>Steel</h4><b>${c.steel ? eqSteel(c.steel.mt) : '-'}</b><small>${c.steel ? esc(c.steel.how) : (eqNum(F.kwp) ? 'Add the material' : 'Add a size')}</small></div>
      <div class="eq-card"><h4>Value</h4><b>${c.value ? eqMoney(c.value.amount) : '-'}</b><small>${esc(c.value ? c.value.how : c.why)}</small></div>
    </div>
    ${sug.length ? `<div class="eq-card eq-only"><h4>Suggested</h4>${sug.map(([k, v, label, why]) =>
      `<button type="button" class="eq-sug" data-act="lead-suggest" data-field="${k}" data-value="${esc(v)}"><b>${esc(label)}</b><small>${esc(why)}</small></button>`).join('')}</div>` : ''}
    <div class="eq-card eq-only">${left.length ? `<h4>To complete</h4><ul class="eq-todo">${left.map(([, label, p, boxes]) =>
      `<li><button type="button" data-act="lead-focus" data-field="${boxes[0]}"><span>${esc(label)}</span><i>+${p}</i></button></li>`).join('')}</ul>`
      : '<span class="eq-ready">Ready to save</span>'}</div>`;
}

/* ── the form ── */

function leadFormHtml() {
  const F = eqForm();
  const L = S.lead;
  const edit = eqEditing();
  const score = eqScore(F);
  const users = ((S.d && S.d.users) || []).filter((u) => u.sub && u.name && u.active !== 0 && u.active !== false);
  const owner = eqVal(F, 'owner_sub');
  const canDelete = edit && cap('delete') && L.row.stage !== 'won' && !L.row.order_id;
  return `<div class="enquiry-overlay"><section class="enquiry-dialog eq" role="dialog" aria-modal="true" aria-labelledby="enquiry-title" tabindex="-1">
    <header class="eq-head"><h3 id="enquiry-title">${edit ? `Edit enquiry <small>${esc(L.row.no)}</small>` : 'New enquiry'}</h3>
      <button type="button" class="eq-x" data-act="lead-close" aria-label="Close">${EQ_X}</button></header>
    <div class="eq-main">
    <div class="eq-body">
      ${edit ? '' : `<div class="eq-paste">
        <textarea class="eq-area" id="eqPaste" aria-label="Enquiry message to fill from" placeholder="Paste the IndiaMART or WhatsApp message here">${esc(eqVal(F, 'paste'))}</textarea>
        <button type="button" class="btn" data-act="lead-parse">Auto-fill</button>
        <p id="eqPasteMsg" role="status">${esc(L.said || 'Paste, press Auto-fill, check, save.')}</p>
      </div>`}

      <section><h4 class="eq-title">Customer</h4><div class="eq-grid">
        ${eqText(F, 'prospect', 'Company / customer name', 'm1', { list: 'eqCustomers' })}
        ${eqText(F, 'phone', 'Phone no.', 'm1', { type: 'tel', mode: 'numeric', pre: '+91', after: `<small class="eq-err" id="eqPhoneErr">${eqPhoneHint(F)}</small>` })}
        <div class="eq-wide" id="eqDup">${eqDup(F)}</div>
        ${eqSource(F, '')}
        ${eqText(F, 'city', 'City / area', '')}
      </div></section>

      <section><h4 class="eq-title">Requirement</h4><div class="eq-grid">
        ${eqList(F, 'segment', 'Customer type', EQ_TYPES, 't m1')}
        ${eqList(F, 'structure_type', 'Structure type', EQ_STRUCTURES, 't')}
        ${eqList(F, 'coating', 'Coating', EQ_COATINGS, 't')}
      </div></section>

      <section><h4 class="eq-title">Size and rate</h4><div class="eq-grid">
        ${eqText(F, 'kwp', 'Project size', '', { type: 'number', post: '<span class="eq-pre end">kW</span>' })}
        ${eqText(F, 'qty', 'Material needed', '', { type: 'number', post: `<select class="eq-unit" id="eq-unit" data-lead-field="unit" aria-label="Material unit">
          <option value="1"${F.unit === '1000' ? '' : ' selected'}>kg</option><option value="1000"${F.unit === '1000' ? ' selected' : ''}>Ton / MT</option></select>` })}
        <p class="eq-tip">Fill any one.</p>
        ${eqText(F, 'rate_kw', 'Rate per kW', '', { type: 'number', pre: '₹' })}
        ${eqText(F, 'rate_kg', 'Rate per kg', '', { type: 'number', pre: '₹' })}
        <p class="eq-tip">Fill any one rate. If both are filled, rate per kg is used.</p>
        <div class="eq-f m1"><span class="eq-lab" id="eq-prio">Priority</span><div class="eq-seg" role="group" aria-labelledby="eq-prio">
          ${EQ_PRIORITIES.map(([p, tone]) => `<button type="button" data-act="lead-pick" data-value="${p}" aria-pressed="${eqVal(F, 'priority') === p}"><i style="background:var(--${tone})"></i>${p}</button>`).join('')}</div></div>
        ${eqText(F, 'enquiry_on', 'Enquiry date', 'm1', { type: 'date' })}
      </div></section>

      ${edit ? `<section><h4 class="eq-title">Other details</h4><div class="eq-grid">
        ${eqText(F, 'contact', 'Contact person', '')}
        ${eqText(F, 'whatsapp', 'WhatsApp no.', '', { type: 'tel', mode: 'numeric' })}
        ${eqText(F, 'email', 'Email', 'm1', { type: 'email' })}
        <div class="eq-f m1"><label for="eq-owner_sub">Sales person</label><div class="eq-box eq-sel"><select ${eqTag('owner_sub')}>
          <option value="">Not assigned</option>
          ${owner && !users.some((u) => u.sub === owner) ? `<option value="${esc(owner)}" selected>${esc(L.row.owner_name || 'Former user')}</option>` : ''}
          ${users.map((u) => `<option value="${esc(u.sub)}"${u.sub === owner ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div></div>
        ${eqText(F, 'project', 'Project', 'm1')}
        ${eqText(F, 'site', 'Site address', 'm1')}
        <div class="eq-f eq-wide"><label for="eq-notes">Details</label><textarea class="eq-area" ${eqTag('notes')}>${esc(eqVal(F, 'notes'))}</textarea></div>
      </div></section>` : ''}
    </div>
    <aside class="eq-side" aria-label="Readiness"><div class="eq-sidein">
      <div class="eq-score"><div class="eq-ring${score === 100 ? ' full' : ''}" id="eqRing" style="--p:${score}" role="img" aria-label="Readiness ${score} out of 100"><b id="eqScoreNum">${score}</b></div>
        <div><b id="eqTier">${eqTier(score)}</b><small>Readiness</small></div></div>
      <div id="eqSide">${eqSideHtml(F)}</div>
    </div></aside>
    </div>
    <footer class="eq-foot">
      <button type="button" class="btn quiet" data-act="lead-close">Cancel</button>
      ${canDelete ? `<button type="button" class="btn quiet eq-del" data-act="lead-del" data-id="${esc(L.row.id)}" data-name="${esc(L.row.prospect)}">Delete</button>` : ''}
      <span class="eq-msg" id="eqMsg" role="alert">${esc(L.msg || '')}</span>
      <button type="button" class="btn primary" data-act="lead-create"${L.saving ? ' disabled' : ''}>${L.saving ? 'Saving…' : (edit ? 'Save changes' : 'Save enquiry')}</button>
    </footer>
    <datalist id="eqCustomers">${eqKnown().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
  </section></div>`;
}

/* ── the follow-up card ── */

const EQ_DAYS = [[0, 'Today'], [1, 'Tomorrow'], [3, 'In 3 days'], [7, 'In 1 week']];
const eqCardOf = (l, days) => ({
  stage: l.stage, reason: '', note: '', correct: false,
  next_on: l.follow_up_on || (days >= 0 && l.open ? eqFuDate(days) : ''), next_time: l.follow_up_time || '',
});
const eqStageOpen = (key) => !!((S.sales.stages || []).find((s) => s.key === key) || { open: key !== 'won' && key !== 'lost' && key !== 'closed' }).open;
const eqClock = (t) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
  return m ? `${(Number(m[1]) % 12) || 12}:${m[2]} ${Number(m[1]) < 12 ? 'am' : 'pm'}` : '';
};
const eqWhen = (l) => (l.follow_up_on ? fmt(String(l.follow_up_on)) + (l.follow_up_time ? `, ${eqClock(l.follow_up_time)}` : '') : '');
const eqTouchName = (t) => ({
  created: 'Added', call: 'Call', edit: 'Details edited', correct: 'Corrected', converted: 'Order linked', inbound: 'Came in again',
}[t.kind] || '');
function eqTouchHtml(t) {
  const stage = t.kind === 'stage' || t.kind === 'correct' ? ((S.sales.stages || []).find((s) => s.key === t.stage) || {}).label || t.stage || '' : '';
  const head = [eqTouchName(t), stage].filter(Boolean).join(': ') || t.kind;
  return `<li><div><b>${esc(head)}</b><small>${esc(fmt(String(t.at || '').slice(0, 10)))}${t.by_name ? ' · ' + esc(t.by_name) : ''}</small></div>
    ${t.note ? `<p>${esc(t.note)}</p>` : ''}${t.next_on ? `<small>Next call ${esc(fmt(String(t.next_on)))}</small>` : ''}</li>`;
}

function leadCardHtml() {
  const L = S.lead;
  const l = L.row;
  const shell = (head, body, foot) => `<div class="enquiry-overlay"><section class="enquiry-dialog eq eq-fu" role="dialog" aria-modal="true" aria-labelledby="enquiry-title" tabindex="-1">
    <header class="eq-head"><div>${head}</div><button type="button" class="eq-x" data-act="lead-close" aria-label="Close">${EQ_X}</button></header>
    <div class="eq-fubody">${body}</div>${foot}</section></div>`;
  if (!l) {
    return shell('<h3 id="enquiry-title">Enquiry</h3>', `<p class="eq-quiet">${esc(L.error || 'Loading…')}</p>`, '');
  }
  const C = L.card || eqCardOf(l);
  const ended = !l.open;
  const mayMove = (key) => cap(eqStageOpen(key) && l.open ? 'lfup' : 'lwon');
  const locked = ended && !C.correct;
  const stages = (S.sales.stages || []).filter((s) => s.key === C.stage || s.key === l.stage || mayMove(s.key));
  const reasons = C.stage === l.stage ? [] : (C.stage === 'lost' ? S.sales.lostReasons : C.stage === 'closed' ? S.sales.closeReasons : []) || [];
  const canDate = cap('lfup') && eqStageOpen(C.stage) && !locked;
  const canNote = cap('lead') || cap('lfup') || cap('lwon');
  const mt = eqNum(l.mt);
  const facts = [
    l.kwp ? `${n1(l.kwp)} kW` : '', mt ? eqSteel(mt) : '', l.structure_type, l.coating, l.segment,
    l.rate_kg ? `₹${Number(l.rate_kg).toLocaleString('en-IN')} per kg` : (l.rate_kw ? `₹${Number(l.rate_kw).toLocaleString('en-IN')} per kW` : ''),
    l.priority ? `${l.priority} priority` : '',
  ].filter(Boolean);
  const people = [l.contact === l.prospect ? '' : l.contact, l.source_label && l.source ? l.source_label : '', l.owner_name || 'Not assigned', l.enquiry_on ? `Enquired ${fmt(String(l.enquiry_on))}` : ''].filter(Boolean);
  const wa = eqDigits(l.whatsapp || l.phone);
  const last = [...L.touches].reverse().find((t) => t.kind === 'call' || t.kind === 'stage');
  const orders = l.stage === 'won' && !l.order_id && cap('order')
    ? ((S.d && S.d.orders) || []).slice().sort((a, b) => Number(eqNameMatch(b.customer, l.prospect)) - Number(eqNameMatch(a.customer, l.prospect))).slice(0, 60) : null;

  const head = `<h3 id="enquiry-title">${esc(l.prospect)}</h3>
    <p>${esc([l.no, l.city].filter(Boolean).join(' · '))}${l.value_calc > 0 ? ` · ${eqMoney(l.value_calc)} <span>${esc(VALUE_SOURCE[l.value_source] || '')}</span>` : ''}</p>`;
  const body = `
    <div class="eq-about">
      ${facts.length ? `<p>${esc(facts.join(' · '))}</p>` : ''}<p>${esc(people.join(' · '))}</p>
      ${l.project || l.site ? `<p>${esc([l.project, l.site].filter(Boolean).join(', '))}</p>` : ''}
      <div class="eq-acts">
        ${l.phone ? `<a class="btn small" href="tel:${esc(l.phone)}">${icon('phone')}<span>Call ${esc(l.phone)}</span></a>` : ''}
        ${wa.length === 10 && cap('send') ? `<a class="btn small" href="https://wa.me/91${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        ${cap('lead') ? '<button type="button" class="btn small" data-act="lead-edit">Edit details</button>' : ''}
      </div>
    </div>
    <div class="eq-f"><span class="eq-lab" id="eq-stage">Stage</span>
      ${locked ? `<p class="eq-ended">${esc(l.stage_label)}${l.lost_label ? `: ${esc(l.lost_label)}` : ''}${l.closed_at ? ` <small>${esc(fmt(String(l.closed_at)))}</small>` : ''}
          ${!l.order_id && cap('lwon') ? '<button type="button" class="eq-link" data-act="lead-correct">Marked by mistake?</button>' : ''}</p>`
        : `<div class="eq-stages" role="group" aria-labelledby="eq-stage">${stages.map((s) =>
          `<button type="button" data-act="lead-stage" data-stage="${esc(s.key)}" aria-pressed="${C.stage === s.key}"${mayMove(s.key) || s.key === l.stage ? '' : ' disabled'}>${esc(s.label)}</button>`).join('')}</div>`}</div>
    ${l.order_id ? `<p class="eq-ended">Order <b>${esc(l.order_id)}</b></p>` : ''}
    ${cap('quote_write') && l.stage !== 'lost' && l.stage !== 'closed' && !l.order_id ? `<div class="eq-f"><span class="eq-lab">Quotation</span>
      <p class="eq-tip">Starts a quotation from this enquiry: customer, structure, kWp and MT. Saving it moves the enquiry to Quoted; when it becomes an order the enquiry is won and linked for you.</p>
      <div class="inline" style="margin-top:8px">
        <button class="btn primary small" data-act="lead-quote">${icon('plus')} Make quotation</button>
        ${((S.quotes && S.quotes.rows) || []).filter((q) => q.lead_id === l.id).map((q) => `<button class="btn small" data-act="quote-open" data-id="${esc(q.id)}">${esc(q.no)}</button>`).join('')}
      </div></div>` : ''}
    ${orders ? `<div class="eq-f"><label for="leadOrder">Link the order</label><div class="eq-box"><input id="leadOrder" data-card="order" list="eqOrders" value="${esc(C.order || '')}" placeholder="Order no." autocomplete="off" />
        <button type="button" class="eq-back" data-act="lead-convert">Link</button></div>
      <datalist id="eqOrders">${orders.map((o) => `<option value="${esc(o.id)}">${esc(o.customer || '')}</option>`).join('')}</datalist></div>` : ''}
    ${reasons.length ? `<div class="eq-f"><label for="eqReason">Reason</label><div class="eq-box eq-sel"><select id="eqReason" data-card="reason"${C.reason ? '' : ' class="none"'}><option value="">Select</option>
      ${reasons.map((r) => `<option value="${esc(r.key)}"${C.reason === r.key ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div></div>` : ''}
    ${canDate ? `<div class="eq-f"><span class="eq-lab" id="eq-next">Next call</span>
      ${last || l.overdue ? `<p class="eq-tip">${last ? `Last update ${esc(fmt(String(last.at || '').slice(0, 10)))}` : ''}${l.overdue ? `${last ? '. ' : ''}<b>${l.overdue} day${l.overdue > 1 ? 's' : ''} late</b>` : ''}</p>` : ''}
      <div class="eq-days" role="group" aria-labelledby="eq-next">${EQ_DAYS.map(([d, label]) =>
        `<button type="button" data-act="lead-day" data-days="${d}" aria-pressed="${C.next_on === eqFuDate(d)}">${label}</button>`).join('')}</div>
      <div class="eq-pair"><div class="eq-box"><input type="date" data-card="next_on" aria-label="Next call date" value="${esc(C.next_on)}" /></div>
        <div class="eq-box"><input type="time" data-card="next_time" aria-label="Next call time" value="${esc(C.next_time)}" /></div></div></div>` : ''}
    ${canNote ? `<div class="eq-f"><label for="eqNote">${C.correct ? 'Why is this being corrected?' : 'Note'}</label>
      <textarea class="eq-area" id="eqNote" data-card="note" placeholder="${C.correct ? '' : 'What did the customer say?'}">${esc(C.note)}</textarea></div>` : ''}
    ${l.notes ? `<details class="eq-more"><summary>Enquiry message</summary><p>${esc(l.notes)}</p></details>` : ''}
    ${L.touches.length ? `<details class="eq-more"${L.fresh ? '' : ' open'}><summary>History (${L.touches.length})</summary><ol class="eq-history">${[...L.touches].reverse().map(eqTouchHtml).join('')}</ol></details>` : ''}`;
  const foot = `<footer class="eq-foot"><button type="button" class="btn quiet" data-act="lead-close">${L.fresh ? 'Skip' : 'Close'}</button>
    <span class="eq-msg" id="eqMsg" role="alert">${esc(L.msg || '')}</span>
    ${canNote ? `<button type="button" class="btn primary" data-act="lead-follow"${L.saving ? ' disabled' : ''}>${L.saving ? 'Saving…' : 'Save follow-up'}</button>` : ''}</footer>`;
  return shell(head, body, foot);
}

/* ── showing them ── */

/** Keep the window outside animated page containers and their stacking contexts. */
function syncEnquiryDialog() {
  let host = document.getElementById('enquiry-portal');
  const id = S.view === 'sales' && S.lead && S.lead.id;
  if (!id || (id === '__new__' && !cap('lead'))) {
    if (host) {
      host.remove();
      const back = EQ_OPENER;
      EQ_OPENER = null;
      if (back && back.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
    }
    return;
  }
  if (!host) {
    host = document.createElement('div');
    host.id = 'enquiry-portal';
    document.body.appendChild(host);
  }
  const form = id === '__new__' || eqEditing();
  const what = `${id}${form ? ':form' : (S.lead.row ? '' : ':loading')}`;
  // Patch instead of replacing on each refresh, preserving typed input and scroll.
  if (host.dataset.what !== what) host.innerHTML = '';
  patchHtml(host, form ? leadFormHtml() : leadCardHtml());
  if (host.dataset.what === what) return;
  host.dataset.what = what;
  setTimeout(() => {
    if (!host.isConnected) return;
    const touch = window.matchMedia && window.matchMedia('(hover: none)').matches;   // no keyboard over a phone screen nobody asked for
    const first = !touch && id === '__new__' ? host.querySelector('#eq-prospect') : host.querySelector('.enquiry-dialog');
    if (first) first.focus({ preventScroll: true });
  }, 40);
}

const eqHost = () => document.getElementById('enquiry-portal');
function eqSay(text) {
  S.lead.msg = text;
  const n = eqHost() && eqHost().querySelector('#eqMsg');
  if (n) n.textContent = text;
}

/** Colours, ring and panel, updated in place so typing never repaints the form. */
function eqRefresh() {
  const host = eqHost();
  if (!host || !S.lead.form) return;
  const F = eqForm();
  const put = (id, html) => { const n = host.querySelector('#' + id); if (n && n.innerHTML !== html) n.innerHTML = html; };
  host.querySelectorAll('[data-f]').forEach((n) => {
    const st = eqState(F, n.dataset.f).trim();
    n.classList.toggle('ok', st === 'ok');
    n.classList.toggle('miss', st === 'miss');
    if (st !== 'miss') n.classList.remove('blink');
  });
  host.querySelectorAll('.eq-box select').forEach((s) => s.classList.toggle('none', !s.value));
  host.querySelectorAll('[data-act="lead-pick"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === eqVal(F, 'priority'))));
  put('eqDup', eqDup(F));
  put('eqPhoneErr', eqPhoneHint(F));
  put('eqSide', eqSideHtml(F));
  const n = eqScore(F);
  const ring = host.querySelector('#eqRing');
  if (ring) { ring.style.setProperty('--p', String(n)); ring.classList.toggle('full', n === 100); ring.setAttribute('aria-label', `Readiness ${n} out of 100`); }
  put('eqScoreNum', String(n));
  put('eqTier', eqTier(n));
}
/** Empty boxes blink light red four times, then stay light red. */
function eqBlink() {
  const host = eqHost();
  if (host) host.querySelectorAll('.eq-f.miss').forEach((n) => { n.classList.remove('blink'); void n.offsetWidth; n.classList.add('blink'); });
}
function eqFocus(k) {
  const el = eqHost() && eqHost().querySelector(`#eq-${k}`);
  if (!el) return;
  el.focus();
  if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
/** One box redrawn, for when a dropdown becomes a typing box or back. */
function eqRedraw() { syncEnquiryDialog(); eqRefresh(); }

/* ── reading a pasted enquiry ──
 *
 * The quick reader: instant, offline, and it never guesses. A wrong fill costs
 * more than an empty box, so anything ambiguous is left for the assistant or the
 * person. It reads English, Hindi and Marathi in both scripts, and words that
 * were run together. Measured by scripts/smoke-enquiry-reader.mjs. */

// What it is called on the form, and every way it is written. Devanagari is
// matched on the stem, because the ending changes: पुणे, पुण्यात, पुण्याला.
const EQ_CITIES = [
  ['Pimpri-Chinchwad', 'pimpri[\\s-]*chinchwad|chinchwad|pimpri', 'पिंपरी|चिंचवड'], ['Navi Mumbai', 'navi\\s*mumbai', 'नवी मुंबई|नवी मुम्बई'],
  ['Chhatrapati Sambhajinagar', '(?:chh?atrapati\\s*)?sambh?aji\\s*nagar|aurangabad', 'संभाजी\\s*नगर|औरंगाबाद'],
  ['Pune', 'pune|punya|poona', 'पुणे|पुण्या|पुणें'], ['Mumbai', 'mumbai|bombay', 'मुंबई|मुम्बई'], ['Thane', 'thane|thanya', 'ठाणे|ठाण्या'],
  ['Nashik', 'nashik|nasik', 'नाशिक|नासिक'], ['Nagpur', 'nagpur', 'नागप[ूु]र'], ['Kolhapur', 'kolhapur', 'कोल्हाप[ूु]र'], ['Satara', 'satara|satarya', 'सातारा|साताऱ्या|सातार्‍या'],
  ['Sangli', 'sangli', 'सांगली'], ['Solapur', 'solapur|sholapur', 'सोलाप[ूु]र'], ['Ahilyanagar', 'ahmednagar|ahilya\\s*nagar', 'अहमदनगर|अहिल्यानगर'],
  ['Jalgaon', 'jalgaon', 'जळगाव|जलगांव'], ['Dhule', 'dhule', 'धुळे|धुळ्या'], ['Nandurbar', 'nandurbar', 'नंदुरबार'], ['Jalna', 'jalna', 'जालना|जालन्या'],
  ['Beed', 'beed', 'बीड'], ['Latur', 'latur', 'लात[ूु]र'], ['Dharashiv', 'dharashiv|osmanabad', 'धाराशिव|उस्मानाबाद'], ['Nanded', 'nanded', 'नांदेड'],
  ['Parbhani', 'parbhani', 'परभणी'], ['Hingoli', 'hingoli', 'हिंगोली'], ['Amravati', 'amravati', 'अमरावती'], ['Akola', 'akola', 'अकोला|अकोल्या'],
  ['Yavatmal', 'yavatmal', 'यवतमाळ'], ['Wardha', 'wardha', 'वर्धा'], ['Chandrapur', 'chandrapur', 'चंद्रप[ूु]र'], ['Ratnagiri', 'ratnagiri', 'रत्नागिरी'],
  ['Baramati', 'baramati', 'बारामती'], ['Karad', 'karad', 'कराड'], ['Ichalkaranji', 'ichalkaranji', 'इचलकरंजी'], ['Chakan', 'chakan', 'चाकण'], ['Ranjangaon', 'ranjangaon', 'रांजणगाव'],
  ['Panvel', 'panvel', 'पनवेल'], ['Kalyan', 'kalyan', ''], ['Bhiwandi', 'bhiwandi', 'भिवंडी'], ['Vasai', 'vasai', 'वसई'], ['Palghar', 'palghar', 'पालघर'],
  ['Ahmedabad', 'ahmedabad|amdavad', 'अहमदाबाद'], ['Surat', 'surat', 'सूरत'], ['Vadodara', 'vadodara|baroda', 'वडोदरा|बड़ौदा|बडोदा'], ['Rajkot', 'rajkot', 'राजकोट'], ['Vapi', 'vapi', 'वापी'],
  ['Delhi', 'delhi', 'दिल्ली'], ['Noida', 'noida', 'नोएडा'], ['Gurugram', 'gurugram|gurgaon', 'गुरुग्राम|गुड़गांव'], ['Jaipur', 'jaipur', 'जयप[ूु]र'], ['Jodhpur', 'jodhpur', 'जोधप[ूु]र'], ['Udaipur', 'udaipur', 'उदयप[ूु]र'],
  ['Indore', 'indore', 'इंदौर|इंदूर'], ['Bhopal', 'bhopal', 'भोपाल|भोपाळ'], ['Raipur', 'raipur', 'रायप[ूु]र'], ['Lucknow', 'lucknow', 'लखनऊ|लखनौ'], ['Kanpur', 'kanpur', 'कानप[ूु]र'], ['Patna', 'patna', 'पटना'],
  ['Hyderabad', 'hyderabad', 'हैदराबाद'], ['Bengaluru', 'bengaluru|bangalore', 'बेंगलुरु|बंगलोर|बेंगलोर'], ['Hubballi', 'hubballi|hubli', 'हुबळी|हुबली'], ['Belagavi', 'belagavi|belgaum', 'बेळगाव|बेलगाम'],
  ['Chennai', 'chennai', 'चेन्नई'], ['Coimbatore', 'coimbatore', 'कोयंबटूर'], ['Kolkata', 'kolkata', 'कोलकाता'], ['Panaji', 'panaji|panjim', 'पणजी'], ['Goa', 'goa', 'गोवा|गोव्या'],
].map(([name, latin, deva]) => ({ name, latin, deva }));

/** The one place the message is about, or '' when it names none or cannot decide. */
function eqCity(low) {
  // "punyat", "nashikmadhe", "satara la": the ending is stuck on. "Puneet" is a person.
  const tail = '(?:t|at|la|cha|chi|che|hun|madhe|madhye|mein|me|mai)?';
  let rest = low;
  const hits = [];
  for (const c of EQ_CITIES) {
    const re = new RegExp(`(?<![a-z])(?:${c.latin})${tail}(?![a-z])${c.deva ? `|${c.deva}` : ''}`, 'g');
    // Blanked once read, so "navi mumbai" is not also Mumbai.
    rest = rest.replace(re, (m, at) => { hits.push({ name: c.name, at }); return ' '.repeat(m.length); });
  }
  if (!hits.length) {
    // Words run together: only inside a token too long to be a word or a name.
    for (const token of low.match(/[a-z0-9]{16,}/g) || []) {
      for (const c of EQ_CITIES) if (new RegExp(c.latin.split('|').filter((x) => x.length > 3).join('|') || '$^').test(token)) hits.push({ name: c.name, at: 0 });
    }
  }
  const names = [...new Set(hits.map((h) => h.name))];
  if (names.length <= 1) return names[0] || '';
  // Two places: the site is the one that matters, and only if the message says so.
  const site = hits.filter((h) => /(?:site|project|plant|location|deliver\w*|साइट|साईट|प्रकल्प|प्रोजेक्ट)[^.\n]{0,18}$/.test(low.slice(0, h.at)));
  const at = [...new Set(site.map((h) => h.name))];
  return at.length === 1 ? at[0] : '';
}

/** Pull what can be pulled out of a pasted message. Labelled lines first, then patterns. */
function eqParse(text) {
  const t = String(text || '').slice(0, 12000).replace(/\r/g, '').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  const out = {};
  const LABEL = "(?:contact|company|firm|customer|buyer|sender|project|mobile|phone|mob|tel|e-?mail|city|location|area|address|site|name|requirement|material|नाव|नाम|कंपनी|शहर|पत्ता|पता|मोबाईल|मोबाइल|फोन)";
  const line = (labels) => {
    const m = t.match(new RegExp('(?:^|[\\n,;|])[ \\t]*(?:' + labels + ')[ \\t]*[:\\-\u2013][ \\t]*([^\\n]+)', 'i'));
    // "Name: Rajesh, City: Pune" on one line stops at the next label.
    return m ? m[1].replace(new RegExp(`[ \\t,;|]+${LABEL}[a-z' \\t]{0,14}[:\\-\u2013].*$`, 'i'), '').replace(/[\s,;|]+$/, '').trim().replace(/\s+/g, ' ') : '';
  };

  // From here each thing that is read is blanked, so 85/kg cannot also be a weight.
  let low = t.toLowerCase().replace(/(?<!\d)\d{1,3}(?:,\d{2,3})*,\d{3}(?!\d)/g, (n) => n.replace(/,/g, ''));
  const take = (re, use) => {
    const m = low.match(re);
    if (!m || use(m) === false) return false;
    low = low.slice(0, m.index) + ' '.repeat(m[0].length) + low.slice(m.index + m[0].length);
    return true;
  };
  const NUM = '(\\d+(?:\\.\\d+)?)';
  const KG = '(?:kgs?|kilo(?!\\s?w)(?:gram)?s?|किलो(?!\\s?व)|के\\.?जी)';
  const KW = '(?:k\\.?\\s?w\\.?p?|kilo\\s?watts?|किलो\\s?व्?ह?[ॅाॉ]?ट|के\\.?\\s?डब्ल्यू)(?!h)';
  const MW = '(?:m\\.?\\s?w\\.?p?|mega\\s?watts?|मेगा\\s?व्?ह?[ॅाॉ]?ट|एम\\.?\\s?डब्ल्यू)(?!h)';
  const TON = '(?:mts?(?!r|e|\\s*(?:height|high|clear|span|long|wide))|metric\\s*ton(?:ne)?s?|ton(?:ne)?s?|tan(?![a-z])|मेट्रिक\\s*टन|टन|एमटी)';

  const mail = low.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/);
  if (mail) { out.email = t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)[0]; low = low.replace(mail[0], ' '.repeat(mail[0].length)); }

  // Exactly ten digits, spaced any way. Eleven is a typing mistake and is never cut to fit.
  const phone = (m) => { out.phone = m[1].replace(/\D/g, ''); };
  take(/(?<!\d)(?:\+?\s?91[\s-]*|0)?([6-9](?:[\s.-]?\d){9})(?!\d)/, phone) ||
    take(new RegExp(`(?<!\\d)([6-9]\\d{9})(?=\\d{2,4}\\s?(?:${KW}|${MW}|${TON}))`), phone);

  const RS = '(?:₹|rs\\.?|inr|rupees?|rupaye|rupay|रु\\.?(?!प)|रुपये|रुपए|रुपयें)';
  const PER = '(?:\\/|per(?![a-z])|prati|प्रति|पर)';
  const rate = (unit, key, min, max, times = 1) => {
    const use = (m) => { const v = Number(m[1]); if (v < min || v > max) return false; out[key] = String(Math.round(v * times * 100) / 100); return true; };
    return take(new RegExp(`${NUM}\\s*(?:\\/-)?\\s*${RS}?\\s*${PER}\\s*(?:1\\s*)?${unit}`), use) ||
      take(new RegExp(`${RS}\\s*${NUM}\\s*(?:\\/-)?\\s*${unit}`), use) ||
      take(new RegExp(`${NUM}\\s*(?:\\/-)?\\s*${RS}\\s*${unit}`), use);
  };
  rate(KG, 'rate_kg', 20, 1000) || rate(TON, 'rate_kg', 20000, 500000, 0.001) ||
    take(new RegExp(`(?:rates?|bhaa?v|(?<![a-z])dar|रेट|दर|भाव)[\\s:=-]*${NUM}\\s*${KG}`), (m) => (Number(m[1]) >= 20 && Number(m[1]) <= 150 ? void (out.rate_kg = m[1]) : false));
  rate(KW, 'rate_kw', 500, 50000) || rate('(?:watts?|wp?(?![a-z])|वॅट|वाट)', 'rate_kw', 0.5, 50, 1000);

  take(new RegExp(NUM + '\\s*-?\\s*' + MW), (m) => (Number(m[1]) > 0 ? void (out.kwp = String(Math.round(Number(m[1]) * 1000))) : false)) ||
    take(new RegExp(NUM + '\\s*-?\\s*' + KW), (m) => (Number(m[1]) > 0 ? void (out.kwp = m[1]) : false));
  take(new RegExp(NUM + '\\s*-?\\s*' + TON), (m) => (Number(m[1]) > 0 ? void (out.mt = m[1]) : false)) ||
    // Under 100 kg is the weight of one panel, not of a structure.
    take(new RegExp(NUM + '\\s*' + KG), (m) => (Number(m[1]) >= 100 ? void (out.mt = String(Math.round(Number(m[1])) / 1000)) : false));

  const first = (list) => (list.find(([re]) => re.test(low)) || [])[1];
  const st = first([
    [/car\s*port|कार\s*पोर्ट/, 'Carport'], [/canopy|कॅनोपी|कैनोपी/, 'Canopy'], [/elevated|एलिव्हेटेड|एलिवेटेड/, 'Elevated'],
    [/ground[\s-]*(?:mount|par|pe|var)|jamini|(?<![a-z])jamin|zameen|ग्रा[उऊ]ंड|जमिन|जमीन|ज़मीन/, 'Ground mount'],
    [/(?<!p)roof|chhat(?!ra)|terrace|(?<!प्रू)रू?फ\s*टॉप|रुफ\s*टॉप|छत(?!्र)|छप्पर|टेरेस/, 'Rooftop'],
    [/(?<![a-z])rcc(?![a-z])|आरसीसी/, 'RCC'],
  ]) || structureType(t);   // the short names the order book uses
  if (st) out.structure_type = st;
  // HDG is hot-dip galvanised; GI is pre-galvanised. Say HDG and it is HDG.
  const coat = first([
    [/hdg|hot[\s-]*dip|एचडीजी|हॉट\s*डि/, 'HDG'],
    [/pre[\s-]*galv|(?<![a-z])g\.?i\.?(?![a-z])|प्री[\s-]*ग|जीआय|जीआई/, 'Pre-galvanised'],
    [/galvani[sz]|गॅल्व|गैल्व/, 'Galvanised'],
    [/(?<![a-z])(?:painted|paint|epoxy|powder[\s-]*coat\w*)(?![a-z])/, 'Painted'],
  ]);
  if (coat) out.coating = coat;

  const project = line('project name|project');
  if (project) out.project = project;
  let contact = line("sender(?:'s)? name|contact person|contact name|customer name|buyer(?:'s)? name|name|नाव|नाम");
  let company = line('company name|company|firm|society name|society|organi[sz]ation|business name|business|कंपनी');
  if (!company) {
    const m = t.match(/((?:[A-Z][\w&'.-]*[ \t]+){1,5}(?:Pvt\.?[ \t]*Ltd\.?|Private[ \t]+Limited|LLP|Limited|Ltd\.?|Enterprises?|Industries|Traders|Infra\w*|Constructions?|Engineers|Engineering|Associates))(?![a-z])/);
    if (m) company = m[1].replace(/^(?:(?:Dear|Hi|Hello|From|Regards|Thanks|This|We|Is|Are|At|For|Need|Kindly|Sir|Quote|I|Am)[ \t]+)+/, '').replace(/\.$/, '').trim();
    if (/^ars\b/i.test(company)) company = '';   // that is us, not the customer
  }
  if (!contact) {
    const m = t.match(/(?:my name is|myself|mera naam|(?:maj[hz]?e|maze|majha) na(?:av|v|w))[ \t]+([A-Za-z]+(?:[ \t]+[A-Za-z]+){0,2})/i) ||
      t.match(/(?:माझे नाव|माझं नाव|मेरा नाम)[ \t]+(\S+(?:[ \t]+\S+){0,2})/) ||
      t.match(/(?:I am|I'm|This is)[ \t]+([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,2})/) ||
      t.match(/(?:^|\n)[ \t]*([A-Z][a-z]+[ \t]+[A-Z][a-z]+)[ \t]+here\b/);
    if (m) contact = m[1].split(/[ \t]+(?:hai|aahe|ahe|from|and|here|है|आहे|से|और|आणि)(?![a-z])/i)[0].replace(/[,.;।]+$/, '').trim();
  }
  if (contact) out.contact = contact;
  if (company || contact) out.prospect = company || contact;

  const said = line('city|location|area|town|शहर|गाव');
  const city = (said && eqCity(said.toLowerCase())) || said || eqCity(low);
  if (city) out.city = city;
  const site = line('site address|address|site|पत्ता|पता');
  if (site) out.site = site;

  const kinds = [
    ['EPC contractor', /(?<![a-z])epc(?![a-z])/],
    ['Developer / IPP', /(?<![a-z])(developer|ipp|power producer)(?![a-z])/],
    ['Dealer', /(?<![a-z])(dealer|distributor|trader|reseller)(?![a-z])|डीलर/],
    ['Industrial end-user', /(?<![a-z])(factory|industrial|manufacturing unit)(?![a-z])|कारखान|फॅक्टरी|फैक्ट्री/],
    ['Government / PSU', /(?<![a-z])(government|govt|psu|mseb|msedcl|nhpc|ntpc)(?![a-z])|सरकारी/],
  ].filter(([, re]) => re.test(low));
  if (kinds.length === 1) out.segment = kinds[0][0];
  if (/india\s*mart|इंडिया\s*मार्ट/.test(low)) out.source = 'indiamart';
  else if (/(?:from|through|via)\s+(?:your|the)\s+website|website\s+(?:enquiry|inquiry|lead)/.test(low)) out.source = 'website';
  return out;
}

function eqSayPaste(text) {
  S.lead.said = text;
  const n = eqHost() && eqHost().querySelector('#eqPasteMsg');
  if (n) n.textContent = text;
}

/** Put what a reader found into the boxes that are empty or that a reader filled. Returns how many it changed. */
function eqTake(found) {
  const auto = S.lead.auto || (S.lead.auto = {});
  const F = { ...eqForm() };
  const typing = { ...(S.lead.typing || {}) };
  let n = 0;
  for (const k of EQ_READS) {
    if (found[k] === undefined || found[k] === null || found[k] === '') continue;
    if (EQ_NUMBERS.includes(k) && !(Number(found[k]) > 0)) continue;
    const box = k === 'mt' ? 'qty' : k;
    if (eqVal(F, box).trim() !== '' && !auto[box]) continue;   // typed by the person: never overwritten
    if (k === 'mt') {
      const mt = Number(found.mt);
      F.unit = mt >= 1 ? '1000' : '1';
      F.qty = String(mt >= 1 ? mt : Math.round(mt * 1000));
    } else F[k] = String(found[k]);
    if (['segment', 'structure_type', 'coating'].includes(k)) typing[k] = false;
    if (!auto[box]) n += 1;
    auto[box] = true;
  }
  S.lead.form = F;
  S.lead.typing = typing;
  return n;
}
/** How many boxes on the form a reader has filled, and how many are still empty. */
function eqFilledSay() {
  const auto = S.lead.auto || {};
  const n = EQ_TRACK.reduce((s, [, , , boxes]) => s + boxes.filter((b) => auto[b]).length, 0);
  const left = eqMissing(eqForm()).length;
  if (!n) return left ? `Nothing to fill from this message, ${left} left.` : 'Everything is filled.';
  return `${n} box${n > 1 ? 'es' : ''} filled${left ? `, ${left} left` : ''}. Check before saving.`;
}

/** The assistant's reading of the same text, for what the quick reader left empty. It is
 * optional: with no key, no network or a limit reached, the quick reader's result stands. */
async function eqAiParse(raw, requestId) {
  const L = S.lead;
  if (!L || L.id !== '__new__' || L.aiOff || raw.trim().length < 12) return;
  eqSayPaste(`${eqFilledSay()} Still reading…`);
  let res = null;
  try {
    res = await api('/api/leads/parse', 'POST', { text: raw }, { timeout: 26000 });
  } catch (e) {
    if (e && (e.code === 'ai_not_configured' || /not switched on/i.test(String(e.message || '')))) L.aiOff = true;
  }
  if (S.lead !== L || L.parseRequest !== requestId || !eqHost()) return;
  const f = (res && res.fields) || {};
  eqTake(f);
  if (f.priority && L.auto && !L.prioSet) eqSet({ priority: String(f.priority) });
  if (Number(f.follow_up_days) >= 0 && f.follow_up_days !== undefined) L.callIn = Number(f.follow_up_days);   // offered on the card
  eqRedraw();
  eqSayPaste(eqFilledSay());
}

function eqRunParse() {
  const host = eqHost();
  if (!host || S.lead.id !== '__new__') return;
  const box = host.querySelector('#eqPaste');
  const raw = String(box ? box.value : eqVal(eqForm(), 'paste'));
  const requestId = S.lead.parseRequest = (S.lead.parseRequest || 0) + 1;
  if (!raw.trim()) { eqSayPaste('Paste a message first.'); if (box) box.focus(); return; }
  // Another message is another customer: what the last one filled goes first, so
  // two people are never mixed into one enquiry. What was typed stays.
  if (S.lead.readRaw !== undefined && S.lead.readRaw !== raw) {
    const gone = {};
    for (const k of Object.keys(S.lead.auto || {})) gone[k] = '';
    eqSet(gone);
    S.lead.auto = {};
    delete S.lead.callIn;
  }
  S.lead.readRaw = raw;
  const found = eqParse(raw);
  eqTake(found);
  eqSet({ paste: raw, notes: raw.trim().slice(0, 3000) });   // the message itself stays on the record
  S.lead.checked = true;
  S.lead.phoneSeen = true;
  eqRedraw();
  eqBlink();
  eqSayPaste(eqFilledSay());
  // The provider allows the whole company a limited number of questions a day, so
  // one is only spent when the quick reader left something important empty.
  if (!['prospect', 'city', 'structure_type'].every((k) => found[k]) || !(found.kwp || found.mt)) eqAiParse(raw, requestId);
}

/* ── save, close ── */

/** The form as the API wants it. */
function eqBody() {
  const F = eqForm();
  const text = (k) => eqVal(F, k).trim();
  const num = (k) => (eqNum(F[k]) ? Number(F[k]) : null);
  const calc = eqCalc(F);
  const out = {
    prospect: text('prospect'), phone: eqDigits(F.phone), whatsapp: eqDigits(F.whatsapp), email: text('email'), contact: text('contact') === text('prospect') && S.lead.id === '__new__' ? '' : text('contact'),
    city: text('city'), site: text('site'), project: text('project'), source: text('source'), segment: text('segment'),
    structure_type: text('structure_type'), coating: text('coating'), kwp: num('kwp'), mt: eqMt(F) || null,
    rate_kw: num('rate_kw'), rate_kg: num('rate_kg'), priority: text('priority'), enquiry_on: text('enquiry_on') || eqToday(), notes: eqVal(F, 'notes'),
  };
  if (F.source === 'other') out.campaign = text('campaign');
  // The list must show the figure the form showed. When it was worked out from past
  // orders the server cannot repeat it, so it is saved as the estimate it is.
  if (calc.value && calc.value.est) out.value = calc.value.amount;
  return out;
}

/** Only what was changed, so a colleague's edit to another box is never undone. */
function eqChanges() {
  const before = eqFromRow(S.lead.row);
  const F = eqForm();
  const body = eqBody();
  const out = {};
  const moved = (k) => eqVal(F, k).trim() !== eqVal(before, k).trim();
  for (const k of ['prospect', 'phone', 'whatsapp', 'email', 'contact', 'city', 'site', 'project', 'source', 'segment', 'structure_type',
    'coating', 'kwp', 'rate_kw', 'rate_kg', 'priority', 'enquiry_on', 'notes']) if (moved(k)) out[k] = body[k];
  if (eqMt(F) !== eqMt(before)) out.mt = body.mt;
  if (moved('owner_sub')) out.owner_sub = eqVal(F, 'owner_sub');
  if (F.source === 'other' && (moved('campaign') || moved('source'))) out.campaign = body.campaign;
  // One number for both unless somebody gave a second one.
  if (out.phone && !('whatsapp' in out) && eqDigits(before.whatsapp) === eqDigits(before.phone)) out.whatsapp = out.phone;
  if (body.value && ['kwp', 'mt', 'rate_kw', 'rate_kg'].some((k) => k in out)) out.value = body.value;
  return out;
}

const eqDirty = () => {
  const L = S.lead || {};
  if (L.id === '__new__') return ['paste', 'prospect', 'phone', 'source', 'city', 'segment', 'structure_type', 'coating', 'kwp', 'qty', 'rate_kw', 'rate_kg'].some((k) => eqVal(eqForm(), k).trim() !== '');
  if (eqEditing()) return Object.keys(eqChanges()).length > 0;
  return !!(L.card && L.card.note.trim());
};
function eqClose() {
  S.lead = eqEditing() && S.lead.row
    ? { ...S.lead, mode: '', form: null, msg: '', saving: false } : eqNone();
  render();
}
function eqRequestClose() {
  if (S.lead.saving) return false;
  const what = S.lead.id === '__new__' ? 'Close without saving this enquiry?' : (eqEditing() ? 'Close without saving the changes?' : 'Close without saving the note?');
  if (eqDirty() && !confirm(what)) return false;
  eqClose();
  return true;
}
/** After any save: the list, and the other tabs' figures the next time they are opened. */
async function eqSaved() {
  S.dash = { ...S.dash, data: null };
  await loadSales(true);
}

async function eqSubmit() {
  const L = S.lead;
  if (!L || !L.form || L.saving) return null;
  const F = eqForm();
  const edit = eqEditing();
  L.phoneSeen = true;
  const stop = (msg, k) => { eqRefresh(); eqSay(msg); if (k) eqFocus(k); return null; };
  let body;
  if (edit) {
    body = eqChanges();
    if (!eqVal(F, 'prospect').trim()) return stop('Enter the company or customer name.', 'prospect');
    if (body.phone && !eqGood(F, 'phone')) return stop('Check the phone number.', 'phone');
    if (!Object.keys(body).length) { eqClose(); return null; }
    body = { ...body, id: L.id, rev: L.row.rev };
  } else {
    L.checked = true;
    const left = eqMissing(F);
    if (left.length) { stop(`${left.length} box${left.length > 1 ? 'es' : ''} left`, left[0][3][0]); eqBlink(); return null; }
    const dup = eqDupRow(F);
    if (dup && L.dupOk !== dup.id) return stop('This number is already on file. Open it, or continue as new.');
    body = { ...eqBody(), whatsapp: eqDigits(F.whatsapp) || eqDigits(F.phone), client_key: L.key };
    if (dup && !dup.open) body.prev_lead_id = dup.id;   // the same customer coming back
  }
  if (eqVal(F, 'enquiry_on') > eqToday()) return stop('The enquiry date is in the future.', 'enquiry_on');
  L.saving = true;
  L.msg = '';
  syncEnquiryDialog();
  try {
    const r = await apiWithDelta('/api/leads', 'POST', body);
    toast(edit ? 'Changes saved' : `${(r && r.no) || 'Enquiry'} saved`, 'ok', 'Enquiry');
    const callIn = L.callIn;
    if (S.lead === L) S.lead = { ...eqNone(), id: (r && r.id) || L.id, loading: true, fresh: !edit };
    await eqSaved();
    if (S.lead.id === ((r && r.id) || L.id)) await loadLead(S.lead.id, { fresh: !edit, callIn });
    return r;
  } catch (e) {
    if (S.lead !== L) { toast(e.message, 'err', 'Enquiry'); return null; }
    L.saving = false;
    if (e.code === 'stale' && e.data && e.data.lead) {
      // Take the newest version and lay this person's own changes back over it.
      const mine = eqFromRow(L.row);
      const next = eqFromRow(e.data.lead);
      for (const k of Object.keys(next)) if (eqVal(F, k) !== eqVal(mine, k)) next[k] = F[k];
      L.row = e.data.lead;
      L.form = next;
    }
    L.msg = e.message;
    eqRedraw();
    return null;
  }
}

async function eqFollow() {
  const L = S.lead;
  const l = L.row;
  const C = L.card;
  if (!l || !C || L.saving) return null;
  const moving = C.stage !== l.stage;
  const note = C.note.trim();
  if (C.correct && moving && !note) { eqSay('Write why this is being corrected.'); return null; }
  if (moving && (C.stage === 'lost' || C.stage === 'closed')) {
    if (!C.reason) { eqSay('Choose a reason.'); return null; }
    if (C.reason === 'other' && !note) { eqSay('Write the reason in the note.'); return null; }
  }
  const body = { rev: l.rev, note };
  if (moving) Object.assign(body, { stage: C.stage, reason: C.reason || undefined, correct: C.correct || undefined });
  if (eqStageOpen(C.stage) && cap('lfup')) {
    if (C.next_time && !C.next_on) { eqSay('Choose a date with the time.'); return null; }
    if (C.next_on && C.next_on !== (l.follow_up_on || '') && C.next_on < eqToday()) { eqSay('The next call date has already passed.'); return null; }
    if (C.next_on !== (l.follow_up_on || '') || C.next_time !== (l.follow_up_time || '')) {
      if (C.next_on) Object.assign(body, { next_on: C.next_on, next_time: C.next_time });
      else body.clear_next = true;
    }
  }
  if (!note && !moving && !('next_on' in body) && !body.clear_next) { eqClose(); return null; }
  L.saving = true;
  L.msg = '';
  syncEnquiryDialog();
  try {
    const r = await apiWithDelta(`/api/leads/${encodeURIComponent(l.id)}/follow`, 'POST', body);
    toast('Follow-up saved', 'ok', 'Enquiry');
    // Won leads straight to the next thing to do: linking the order.
    const stay = moving && C.stage === 'won' && cap('order') && S.lead === L;
    if (S.lead === L) S.lead = stay ? { ...eqNone(), id: l.id, loading: true } : eqNone();
    render();
    await eqSaved();
    if (stay) await loadLead(l.id);
    return r;
  } catch (e) {
    if (S.lead !== L) { toast(e.message, 'err', 'Enquiry'); return null; }
    L.saving = false;
    L.msg = e.message;
    if (e.code === 'stale' && e.data && e.data.lead) {
      const now = e.data.lead;
      const old = eqCardOf(l);
      const latest = eqCardOf(now);
      for (const k of ['stage', 'next_on', 'next_time']) if (C[k] === old[k]) C[k] = latest[k];   // untouched here: show theirs
      L.row = now;
      api('/api/leads/' + encodeURIComponent(l.id)).then((d) => { if (S.lead === L) { L.touches = d.touches || []; syncEnquiryDialog(); } }).catch(() => {});
    }
    syncEnquiryDialog();
    return null;
  }
}

/* ── events: one set of listeners, added once ── */

const eqOpen = () => !!(S.lead && S.lead.id && eqHost());

function eqOnInput(ev) {
  const el = ev.target;
  if (!eqOpen() || !el.closest || !el.closest('#enquiry-portal')) return;
  if (el.dataset.card) {
    const C = S.lead.card;
    if (!C) return;
    C[el.dataset.card] = el.value;
    if (S.lead.msg) eqSay('');
    if (el.dataset.card === 'next_on') eqHost().querySelectorAll('[data-act="lead-day"]').forEach((b) => b.setAttribute('aria-pressed', String(eqFuDate(Number(b.dataset.days)) === el.value)));
    if (el.tagName === 'SELECT') el.classList.toggle('none', !el.value);
    return;
  }
  if (!S.lead.form) return;
  if (el.id === 'eqPaste') { S.lead.parseRequest = (S.lead.parseRequest || 0) + 1; eqSet({ paste: el.value }); return; }
  const name = el.dataset.leadField;
  if (!name) return;
  if (S.lead.msg) eqSay('');
  let v = el.value;
  if (name === 'phone' || name === 'whatsapp') {
    v = eqDigits(v);
    if (el.value !== v) el.value = v;   // +91, spaces and a leading 0 go as they are typed or pasted
  }
  const box = name === 'unit' ? 'qty' : (name === 'campaign' ? 'source' : name);
  if (S.lead.auto) delete S.lead.auto[box];   // the person's own from here on
  if (v === '__other' || (name === 'source' && v === 'other')) {
    S.lead.typing = { ...(S.lead.typing || {}), [name]: true };
    eqSet(name === 'source' ? { source: 'other', campaign: '' } : { [name]: '' });
    el.blur();   // a box with focus is never redrawn, and this one has to change
    eqRedraw();
    eqFocus(name);
    return;
  }
  eqSet({ [name]: v });
  eqRefresh();
}

/** The phone is checked as the person leaves it, not only at Save. */
function eqOnBlur(ev) {
  if (!eqOpen() || !S.lead.form || !ev.target.dataset || ev.target.dataset.leadField !== 'phone') return;
  S.lead.phoneSeen = !!ev.target.value;
  eqRefresh();
}

function eqOnKey(ev) {
  if (!eqOpen()) {
    const row = (ev.key === 'Enter' || ev.key === ' ') && ev.target && ev.target.classList && ev.target.classList.contains('sales-row') ? ev.target : null;
    if (row) { ev.preventDefault(); row.click(); }
    return;
  }
  const host = eqHost();
  if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); eqRequestClose(); return; }
  if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    const save = host.querySelector('.eq-foot .btn.primary');
    if (save) save.click();
    return;
  }
  if (ev.key !== 'Tab') return;
  const items = Array.from(host.querySelectorAll('button, input, select, textarea, summary, a[href]'))
    .filter((n) => !n.disabled && n.getClientRects().length);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (!host.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
  else if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
}

let EQ_DOWN = null;
(function eqInit() {
  if (window.__eqInit) return;
  window.__eqInit = true;
  document.addEventListener('input', eqOnInput);
  document.addEventListener('change', eqOnInput);
  document.addEventListener('focusout', eqOnBlur);
  document.addEventListener('keydown', eqOnKey, true);
  document.addEventListener('paste', (ev) => {
    if (ev.target && ev.target.id === 'eqPaste') setTimeout(eqRunParse, 0);   // pasting is the request: fill straight away
  }, true);
  // Only a press that both starts and ends on the dim backdrop closes it, so
  // dragging a text selection out of a box never throws the form away.
  document.addEventListener('pointerdown', (ev) => { EQ_DOWN = ev.target; }, true);
  document.addEventListener('click', (ev) => {
    if (eqOpen() && ev.target && ev.target.classList && ev.target.classList.contains('enquiry-overlay') && EQ_DOWN === ev.target) eqRequestClose();
  });
})();


/* ── the month's target ── */

/** Everybody an enquiry can belong to, by account: the users, and whoever already has one. */
function salesPeople() {
  const map = new Map();
  ((S.sales && S.sales.rows) || []).forEach((l) => { if (l.owner_sub) map.set(String(l.owner_sub), l.owner_name || 'Former user'); });
  (((S.sales || {}).targets || {}).reps || []).forEach((t) => { if (t.owner && !map.has(t.owner)) map.set(t.owner, ''); });
  ((S.d && S.d.users) || []).forEach((u) => { if (u.sub && u.name && (map.has(u.sub) || (u.active !== 0 && u.active !== false))) map.set(String(u.sub), u.name); });
  return [...map].map(([sub, name]) => ({ sub, name: name || 'Former user' })).sort((a, b) => a.name.localeCompare(b.name));
}
/**
 * This month's number.
 *
 * One box and who it is for, because a target is a single figure - the shop's,
 * or one person's. There is no "edit the whole plan" screen here on purpose: the
 * number that gets missed is the one nobody agreed to out loud.
 */
function salesTargetModal() {
  const D = S.sales;
  const month = (D.targets || {}).month || (D.today || '').slice(0, 7);
  const shop = (D.targets || {}).shop || {};
  const reps = salesPeople();
  modal({
    title: 'A target for the month',
    sub: `What ${month} is supposed to be worth. A target is what turns a count into a pace.`,
    body: `<div class="pod-form">
      <label class="field"><span>For</span>
        <select data-target="sub">
          <option value="">The whole company</option>
          ${reps.map((r) => `<option value="${esc(r.sub)}">${esc(r.name)}</option>`).join('')}
        </select></label>
      <label class="field"><span>Month</span>
        <input data-target="month" type="month" value="${esc(month)}" /></label>
      <label class="field"><span>Amount (₹)</span>
        <input data-target="amount" type="number" min="0" step="1000"
          value="${Number(shop.target) || ''}" placeholder="e.g. 25000000" /></label>
    </div>
    <p class="hint">The bar fills from enquiries marked Won this month.</p>`,
    submit: 'Save the target',
    submitClass: 'primary',
    onSubmit: async () => {
      const get = (k) => document.querySelector(`[data-target="${k}"]`)?.value || '';
      const amount = Number(get('amount')) || 0;
      const m = get('month');
      if (!/^\d{4}-\d{2}$/.test(m)) { toast('Which month?', 'err', 'Sales'); return; }
      await apiWithDelta('/api/sales/target', 'POST', { sub: get('sub'), month: m, amount });
      toast('Target saved', 'ok', 'Sales');
      closeModal();
      await loadSales(true);
      render();
    },
  });
  // The amount shown is the one being changed: picking a person brings their own.
  const pick = document.querySelector('[data-target="sub"]');
  if (pick) pick.addEventListener('change', () => {
    const mine = ((D.targets || {}).reps || []).find((r) => r.owner === pick.value);
    const box = document.querySelector('[data-target="amount"]');
    if (box) box.value = Number(pick.value ? (mine || {}).target : shop.target) || '';
  });
}

function viewQuotes() {
  const Q = S.quotes;
  if (!Q.fresh && !Q.loading && !Q.failed) loadQuotes();
  const today = (S.d && S.d.today) || todayLocal();
  // An open sheet is the editor; the list is what is behind it.
  if (S.qedit.id) return quoteEditorHtml();
  if (!Q.fresh && !Q.loading) {
    return `<div class="card">${Q.failed
      ? `<div class="empty"><span class="empty-ico">${icon('warn')}</span><div>Quotations could not be read.</div>
           <small class="hint">${esc(Q.error || '')}</small>
           <button class="btn small ghost" data-act="quote-reload" style="margin-top:10px">Try again</button></div>`
      : `<div class="empty"><span>Loading quotations…</span></div>`}</div>`;
  }
  if (!Q.fresh) return `<div class="card"><div class="empty"><span>Loading quotations…</span></div></div>`;

  const rows = Q.rows || [];
  const open = rows.filter((q) => !['converted', 'lost'].includes(qState(q, today)));
  const closed = rows.filter((q) => ['converted', 'lost'].includes(qState(q, today)));

  return `
  ${quotesBand(rows, today)}
  ${rows.length ? '' : `<div class="card" style="margin-top:14px">
    <div class="empty"><span class="empty-ico">${icon('rupee')}</span>
      <div>No quotation has been written yet.</div>
      <small class="hint">A quotation is what goes to a customer before the PO. It keeps the rate you offered and the date it stops being real.</small>
      ${cap('quote_write') ? `<button class="btn primary small" data-act="quote-new" style="margin-top:12px">${icon('plus')} New quotation</button>` : ''}
    </div></div>`}

  ${open.length ? `<div class="card" style="margin-top:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('rupee')}</span>
        <div><p class="h-eyebrow">On the table</p><h3>Open quotations</h3></div></div>
      <div class="inline"><span class="count-pill">${open.length}</span>
        ${cap('quote_write') ? `<button class="btn primary small" data-act="quote-new">${icon('plus')} New quotation</button>` : ''}</div>
    </div>
    <div class="q-list">${open.map((q) => quoteRowHtml(q, today)).join('')}</div>
  </div>` : ''}

  ${closed.length ? `<div class="card" style="margin-top:14px">
    <div class="drawer-sec-head">
      <div class="lead"><span class="head-ico grey">${icon('file')}</span>
        <div><p class="h-eyebrow">History</p><h3>Entered and lost</h3></div></div>
      <span class="hint">${closed.length}</span>
    </div>
    <div class="q-list quiet">${closed.map((q) => quoteRowHtml(q, today)).join('')}</div>
  </div>` : ''}`;
}

/**
 * The editor.
 *
 * A sheet, not a form: the lines are typed straight into rows, and the total
 * moves as they are typed. Nothing here waits for a round trip - the arithmetic
 * is local, and saving is one press.
 */
function quoteEditorHtml() {
  const E = S.qedit;
  const q = E.quote || {};
  const today = E.today || (S.d && S.d.today) || '';
  const totals = qTotals(E.lines, q.ohp_pct, q.gst_pct);
  const state = E.quote ? qState(E.quote, today) : 'draft';
  const next = E.quote ? qNext(E.quote, today) : { text: 'Not sent yet. Nothing here is promised to anybody.', tone: 'neutral' };
  const po = qPoCheck(q);
  const can = cap('quote_write') && state !== 'converted';
  const isNew = !E.id;

  return `
  <div class="q-editor">
    <div class="q-ed-head">
      <div>
        <p class="h-eyebrow">${isNew ? 'New' : esc(q.no || '')}</p>
        <h2>${isNew ? 'A new quotation' : esc(q.customer || '')}</h2>
        <div class="inline" style="margin-top:6px">
          ${isNew ? '' : qChip(q, today)}
          <span class="q-next inline-next ${next.tone}">${esc(next.text)}</span>
        </div>
      </div>
      <div class="inline">
        <button class="btn ghost" data-act="quote-back">Close</button>
        ${isNew ? '' : `<a class="btn" href="#/report/quote/${encodeURIComponent(E.id)}">${icon('file')}<span>Sheet</span></a>`}
        ${can && state !== 'converted' ? `<button class="btn primary" data-act="quote-save" data-id="${esc(E.id || '')}">${icon('check')}<span>${isNew ? 'Save the sheet' : 'Save changes'}</span></button>` : ''}
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="q-fields">
        <label class="field"><span>Customer</span>
          <input ${can ? '' : 'disabled'} data-qf="customer" value="${esc(q.customer || '')}" placeholder="Kirloskar Oil Engines Ltd" /></label>
        <label class="field"><span>Project</span>
          <input ${can ? '' : 'disabled'} data-qf="project" value="${esc(q.project || '')}" placeholder="Pune rooftop" /></label>
        <label class="field"><span>Structure</span>
          <input ${can ? '' : 'disabled'} data-qf="structure_type" value="${esc(q.structure_type || '')}" placeholder="2PX4 15°" /></label>
        <label class="field"><span>Capacity (kWp)</span>
          <input ${can ? '' : 'disabled'} data-qf="kwp" type="number" step="0.01" value="${q.kwp ?? ''}" placeholder="3.3" /></label>
        <label class="field"><span>Quantity (MT)</span>
          <input ${can ? '' : 'disabled'} data-qf="mt" type="number" step="0.01" value="${q.mt ?? ''}" placeholder="4.2" /></label>
        <label class="field"><span>Tables</span>
          <input ${can ? '' : 'disabled'} data-qf="tables" type="number" step="1" min="1" value="${q.tables ?? 1}" /></label>
        <label class="field"><span>Overhead &amp; profit %</span>
          <input ${can ? '' : 'disabled'} data-qf="ohp_pct" type="number" step="0.5" min="0" value="${q.ohp_pct ?? 0}" /></label>
        <label class="field"><span>GST %</span>
          <input ${can ? '' : 'disabled'} data-qf="gst_pct" type="number" step="0.5" min="0" max="50" value="${q.gst_pct ?? 18}" /></label>
        <label class="field"><span>Valid for (days)</span>
          <input ${can ? '' : 'disabled'} data-qf="valid_days" type="number" step="1" min="0" max="365" value="${q.valid_days ?? 30}" /></label>
        <label class="field"><span>Sent on</span>
          <input ${can ? '' : 'disabled'} data-qf="sent_on" type="date" value="${esc(q.sent_on || '')}" /></label>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('file')}</span>
          <div><p class="h-eyebrow">What is offered</p><h3>Lines</h3></div></div>
        ${can ? '<button class="btn ghost small" data-act="quote-line-add">+ Add a line</button>' : ''}
      </div>
      <div class="q-lines" data-q-lines>${quoteLinesHtml()}</div>
      <div class="q-total" data-q-total>${quoteTotalsHtml(totals)}</div>
    </div>

    ${E.id ? `<div class="card" style="margin-bottom:14px">
      <div class="drawer-sec-head">
        <div class="lead"><span class="head-ico grey">${icon('check')}</span>
          <div><p class="h-eyebrow">The customer's answer</p><h3>Purchase order</h3></div></div>
        ${po.state === 'ok' ? `<span class="q-chip done">${icon('check')}Matches the quotation</span>` : ''}
        ${po.state === 'differs' ? `<span class="q-chip warn">${icon('warn')}${inr(Math.abs(po.delta))} ${po.delta > 0 ? 'more' : 'less'}</span>` : ''}
      </div>
      <div class="q-po">
        <label class="field"><span>PO number</span>
          <input ${can ? '' : 'disabled'} data-qp="po_no" value="${esc(q.po_no || '')}" placeholder="KO/PO/8891" /></label>
        <label class="field"><span>PO date</span>
          <input ${can ? '' : 'disabled'} data-qp="po_date" type="date" value="${esc(q.po_date || '')}" /></label>
        <label class="field"><span>PO value (tax included)</span>
          <input ${can ? '' : 'disabled'} data-qp="po_value" type="number" step="0.01" value="${q.po_value ?? ''}" placeholder="${q.total ?? ''}" /></label>
        ${can ? `<button class="btn ghost small" data-act="quote-po-save" data-id="${esc(E.id)}">${icon('check')}<span>Record the PO</span></button>` : ''}
      </div>
      ${po.state === 'differs' ? `<div class="q-warn">${icon('warn')}
        <span>The PO says <b>${inr(po.poValue)}</b> and the quotation says <b>${inr(po.quoteValue)}</b> - <b>${inr(Math.abs(po.delta))}</b> ${po.delta > 0 ? 'more on the PO' : 'less on the PO'}.
        Entering the order at the PO's figure is a different sale; the screen will ask before it does.</span></div>` : ''}
    </div>` : ''}

    ${can && E.id && state !== 'converted' ? `<div class="q-foot-acts">
      ${state === 'draft' ? `<button class="btn ghost" data-act="quote-status" data-id="${esc(E.id)}" data-s="sent">${icon('send')}<span>Mark sent - starts the clock</span></button>` : ''}
      ${state === 'sent' || state === 'expired' ? `<button class="btn ghost" data-act="quote-status" data-id="${esc(E.id)}" data-s="accepted">${icon('check')}<span>The customer accepted</span></button>` : ''}
      ${state === 'sent' || state === 'expired' ? `<button class="btn ghost danger" data-act="quote-status" data-id="${esc(E.id)}" data-s="lost">Lost it</button>` : ''}
      ${cap('order') && ['accepted', 'po_received', 'sent', 'expired'].includes(state)
        ? `<button class="btn primary" data-act="quote-enter" data-id="${esc(E.id)}">${icon('box')}<span>Enter the order</span></button>` : ''}
    </div>` : ''}
    ${state === 'converted' ? `<div class="q-converted">${icon('check')}
      <span>This quotation is order <b>${esc(q.order_id || '')}</b>. It is kept as the record of what was offered, and it does not change any more.</span></div>` : ''}
  </div>`;
}

function quoteLinesHtml() {
  const lines = S.qedit.lines || [];
  const can = cap('quote_write') && (S.qedit.quote || {}).status !== 'converted';
  return `<div class="ql-head">
      <span>#</span><span>Description</span><span>HSN</span><span class="num">Qty</span>
      <span>Unit</span><span class="num">Rate</span><span class="num">Amount</span><span></span>
    </div>
    ${lines.map((l, i) => `<div class="ql-row" data-line="${i}">
      <span class="mono dim">${i + 1}</span>
      <input ${can ? '' : 'disabled'} data-ql="description" value="${esc(l.description || '')}" placeholder="Structural steel, 2PX4 15°" aria-label="Description" />
      <input ${can ? '' : 'disabled'} data-ql="hsn" value="${esc(l.hsn || '')}" placeholder="7308" aria-label="HSN" />
      <input ${can ? '' : 'disabled'} data-ql="qty" type="number" step="0.01" min="0" value="${l.qty ?? 1}" class="num" aria-label="Quantity" />
      <input ${can ? '' : 'disabled'} data-ql="unit" value="${esc(l.unit || '')}" placeholder="MT" aria-label="Unit" />
      <input ${can ? '' : 'disabled'} data-ql="rate" type="number" step="0.01" min="0" value="${l.rate ?? ''}" class="num" aria-label="Rate" />
      <span class="num ql-amt">${inr(qLineAmount(l))}</span>
      ${can ? `<button type="button" class="icon-btn" data-act="quote-line-del" data-row="${i}" title="Remove this line">×</button>` : "<span></span>"}
    </div>`).join('')}
    ${lines.length ? '' : `<div class="q-empty-lines"><span>No lines yet.</span>
      ${can ? '<button class="btn ghost small" data-act="quote-line-add">+ Add the first line</button>' : ''}</div>`}`;
}

function quoteTotalsHtml(t) {
  return `<div class="qt-rows">
    <div><span>Basic</span><b>${inr(t.basic)}</b></div>
    <div><span>Overhead &amp; profit (${n1(t.ohpPct)}%)</span><b>${inr(t.ohp)}</b></div>
    <div><span>Taxable value</span><b>${inr(t.taxable)}</b></div>
    <div><span>GST (${n1(t.gstPct)}%)</span><b>${inr(t.gst)}</b></div>
    <div class="grand"><span>Total payable</span><b>${inr(t.total)}</b></div>
  </div>`;
}

/** Read the typed sheet back out of the DOM. */
function readQuoteForm() {
  const get = (k) => {
    const el = document.querySelector(`[data-qf="${k}"]`);
    return el ? el.value : '';
  };
  const poGet = (k) => {
    const el = document.querySelector(`[data-qp="${k}"]`);
    return el ? el.value : '';
  };
  const host = document.querySelector('[data-q-lines]');
  const lines = host ? [...host.querySelectorAll('.ql-row')].map((row) => ({
    description: (row.querySelector('[data-ql="description"]')?.value || '').trim(),
    hsn: (row.querySelector('[data-ql="hsn"]')?.value || '').trim(),
    qty: Number(row.querySelector('[data-ql="qty"]')?.value) || 0,
    unit: (row.querySelector('[data-ql="unit"]')?.value || '').trim(),
    rate: Number(row.querySelector('[data-ql="rate"]')?.value) || 0,
  })) : [];
  const num = (k) => {
    const v = get(k);
    return v === '' ? null : Number(v);
  };
  return {
    form: {
      customer: get('customer').trim(),
      project: get('project').trim(),
      structure_type: get('structure_type').trim(),
      kwp: num('kwp'), mt: num('mt'),
      tables: Number(get('tables')) || 1,
      ohp_pct: Number(get('ohp_pct')) || 0,
      gst_pct: Number(get('gst_pct')) || 0,
      valid_days: Number(get('valid_days')) || 0,
      sent_on: get('sent_on') || '',
    },
    po: { po_no: poGet('po_no').trim(), po_date: poGet('po_date'), po_value: poGet('po_value') === '' ? null : Number(poGet('po_value')) },
    lines,
  };
}

/** Repaint the line table and the total from what is typed, without a round trip. */
function repaintQuoteTotals() {
  const { form, lines } = readQuoteForm();
  const host = document.querySelector('[data-q-lines]');
  const totalHost = document.querySelector('[data-q-total]');
  if (host) {
    // Only the amount column changes as a rate is typed; rebuilding the rows
    // would take the cursor out of the box the person is typing in.
    const rows = host.querySelectorAll('.ql-row');
    rows.forEach((row, i) => {
      const amt = row.querySelector('.ql-amt');
      if (amt) amt.textContent = inr(qLineAmount(lines[i]));
    });
  }
  if (totalHost) totalHost.innerHTML = quoteTotalsHtml(qTotals(lines, form.ohp_pct, form.gst_pct));
}

/** An enquiry as the first draft of its quotation. The rate stays empty: a price on a document the
 * customer will read is somebody's decision. The recent-orders note is there to help make it. */
function leadToQuote(l) {
  const what = [l.coating, l.structure_type, 'solar mounting structure'].filter(Boolean).join(' ');
  const contact = [l.contact, l.phone && `+91 ${l.phone}`].filter(Boolean).join(', ');
  const notes = [`From enquiry ${l.no}`, contact && `Contact: ${contact}`, l.city && `Location: ${l.city}`, l.site && `Delivery: ${l.site}`, l.notes]
    .filter(Boolean).join('\n').slice(0, 2000);
  return {
    quote: { lead_id: l.id, customer: l.prospect || '', project: l.project || '', structure_type: l.structure_type || '', kwp: l.kwp || '', mt: l.mt || '', notes },
    lines: [{ description: `${what}${l.kwp ? ` for ${l.kwp} kWp` : ''}`, hsn: '', qty: Number(l.mt) > 0 ? Number(l.mt) : 1, unit: 'MT', rate: '' }],
  };
}
/** What the shop's own recent orders ran at, per MT, for the same kind of structure when there are enough of them. */
function recentRateNote(type) {
  const orders = ((S.d && S.d.orders) || []).filter((o) => Number(o.rate) > 0);
  let pool = type ? orders.filter((o) => structureType(o.structure_type) === type) : [];
  const same = pool.length >= 3;
  if (!same) pool = orders;
  if (pool.length < 3) return '';
  const r = pool.map((o) => Number(o.rate)).sort((x, y) => x - y);
  return `Your last ${pool.length} ${same ? type + ' ' : ''}orders ran about ${inr(r[Math.floor(r.length / 2)])} per MT`;
}

/** What the paper did to the enquiry behind it, said out loud: a silent miss is how a pipeline drifts from the books. */
function leadSyncToast(res, event) {
  if (!res || !res.leadSync || res.leadSync === 'unchanged') return;
  const no = res.leadNo || 'The enquiry';
  if (res.leadSync === 'moved') toast(event === 'made' ? `${no} moved to Quoted` : `${no} is won and linked to this order`, 'ok', 'Enquiry');
  else if (res.leadSync === 'linked') toast(`${no} linked to this order`, 'ok', 'Enquiry');
  else if (res.leadSync === 'no_tick') toast(`${no} was not moved: ${event === 'made' ? 'moving a deal along' : 'closing a deal as won'} needs its own tick in Access control. Someone who has it can move it.`, '', 'Enquiry');
  else if (res.leadSync === 'failed') toast(`${no} could not be updated. ${event === 'made' ? 'Open it and move it to Quoted by hand.' : 'Open it and use "Link the order".'}`, 'err', 'Enquiry');
}

function openQuoteEditor(id, prefill) {
  if (!id) {
    const draft = prefill || {};
    S.qedit = {
      id: null,
      quote: { ohp_pct: 0, gst_pct: 18, valid_days: 30, tables: 1, ...(draft.quote || {}) },
      lines: draft.lines && draft.lines.length ? draft.lines : [{ description: '', hsn: '', qty: 1, unit: 'MT', rate: '' }],
      totals: null, today: (S.d && S.d.today) || '', po: null, state: 'draft', next: null,
    };
    S.view = 'quotes';
    if (location.hash !== '#/quotes') history.replaceState(null, '', '#/quotes');
    render();
    return;
  }
  const row = (S.quotes.rows || []).find((q) => String(q.id) === String(id));
  if (!row) { toast('That quotation is not in the list - refresh and try again', 'err'); return; }
  S.qedit = {
    id: row.id,
    quote: { ...row, lines: undefined },
    lines: (row.lineRows || qLinesFromList(row)),
    totals: null,
    today: (S.d && S.d.today) || '',
    po: qPoCheck(row),
    state: qState(row, (S.d && S.d.today) || ''),
    next: qNext(row, (S.d && S.d.today) || ''),
  };
  // The list does not carry the lines (one request for the whole list is the
  // point), so the sheet is read when one is opened.
  loadQuoteSheet(id);
  render();
}

let QLINE_CACHE = {};
function qLinesFromList(row) { return QLINE_CACHE[row.id] || []; }

async function loadQuoteSheet(id) {
  try {
    const res = await api(`/api/quotes/${encodeURIComponent(id)}`);
    if (String(S.qedit.id) !== String(id)) return;
    QLINE_CACHE[id] = res.lines || [];
    S.qedit = { ...S.qedit, quote: { ...res.quote }, lines: res.lines || [], totals: res.totals, today: res.today, po: res.po, state: res.state, next: res.next };
    if (S.view === 'quotes') render();
  } catch (e) {
    toast(e.message, 'err', 'Quotation');
  }
}

/**
 * Enter the order from a quotation.
 *
 * The one write in this feature that matters. It sends to the Worker, which
 * creates the order through the same path a typed order takes - so the sales
 * handover, the stage plan and the design assignment all happen. A PO that
 * disagrees with the sheet is refused once, by name, and only goes ahead when
 * somebody confirms the PO's figure is the one to use.
 */
function quoteEnterModal(id) {
  const row = (S.quotes.rows || []).find((q) => String(q.id) === String(id)) || (S.qedit.quote || {});
  const po = qPoCheck(row);
  const differs = po.state === 'differs';
  modal({
    title: `Enter the order from ${row.no || 'this quotation'}`,
    sub: 'The order is created here, with the sales handover and the stage plan, exactly as a typed order would be. The quotation then becomes history.',
    body: `<div class="quote-enter">
      <div class="qe-facts">
        <div><span>Customer</span><b>${esc(row.customer || '-')}</b></div>
        <div><span>Project</span><b>${esc(row.project || '-')}</b></div>
        <div><span>Quantity</span><b>${row.mt ? n1(row.mt) + ' MT' : '-'}</b></div>
        <div><span>Order value</span><b>${inr(differs ? po.poValue : row.total)}</b></div>
      </div>
      ${differs ? `<div class="q-warn">${icon('warn')}
        <span>The PO says <b>${inr(po.poValue)}</b> and this quotation says <b>${inr(po.quoteValue)}</b> - <b>${inr(Math.abs(po.delta))}</b> ${po.delta > 0 ? 'more on the PO' : 'less on the PO'}.
        Tick below only if the PO's figure is the agreed one.</span></div>
        <label class="field qe-accept"><span>
          <input type="checkbox" data-qe-accept /> Enter the order at the PO's value, not the quotation's
        </span></label>` : ''}
      <p class="hint">The rate is derived from the total so that the first invoice reproduces what the customer agreed to. Nothing here changes the quotation itself.</p>
    </div>`,
    submit: 'Enter the order',
    submitClass: 'primary',
    onSubmit: async (_data, form) => {
      const accept = !!(form || document).querySelector('[data-qe-accept]')?.checked;
      await apiWithDelta(`/api/quotes/${encodeURIComponent(id)}/convert`, 'POST', { accept_po_value: accept })
        .then((res) => {
          S.qedit = { id: null, quote: null, lines: [], totals: null, today: '', po: null, state: 'draft', next: null };
          S.quotes = { ...S.quotes, fresh: false };
          toast(`Order ${res.orderId} entered`, 'ok', 'From the quotation');
          leadSyncToast(res, 'ordered');
          if (res.warning) toast(res.warning, 'err', 'From the quotation');
          setTimeout(() => { location.hash = '#/orders'; }, 400);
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



