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

// Approval returns are stored on the approval step; direct rework can be on
// the design step itself. Read either source without discarding older records.
function designChangeRequest(o) {
  const approvals = o.apr || {};
  const approval = approvals.apr || {};
  const design = approvals.des || {};
  if (approval.state === 'changes') return approval;
  if (design.state === 'changes') return design;
  return null;
}

/** The Design TL approves MF Drawing only, never an unfinished TDS & BOM. */
function mfDrawingWaitingForApproval(o) {
  if (!o) return false;
  const actuals = o.a || {};
  const tdsReady = !o.tds_state || o.tds_state === 'passed' || String(o.design_ready || '') === 'yes';
  return !!(actuals.des && !actuals.apr && !designChangeRequest(o) && tdsReady);
}

function designStagesComplete(o) {
  if (!o) return false;
  const actuals = o.a || {};
  return !!(actuals.des && actuals.apr && !designChangeRequest(o));
}

function designWorkAssignedTo(o, sub) {
  const request = designChangeRequest(o);
  if (request && request.to) return request.to === sub;
  return designPeople(o).some((p) => p.sub === sub);
}

/** Where this drawing has got to, in the words the desk uses. */
function designState(o) {
  if (designChangeRequest(o)) return { label: 'Changes needed', tone: 'bad', icon: 'warn' };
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
  const orders = S.d.orders.filter((o) => o && !orderIsClosedOrComplete(o));
  if (cap('apr')) return orders.filter(mfDrawingWaitingForApproval).length;
  const me = (S.d.me || {}).sub;
  return orders.filter((o) => !(o.a || {}).des && designWorkAssignedTo(o, me)).length;
}

/**
 * The desk.
 *
 * Three lists, because there are three questions a design department asks: what
 * is mine, what is nobody's yet, and what is the TL holding. A designer sees the
 * first two; the TL sees the queue and every drawing, with the load on each
 * designer beside it.
 */
// Current completion records only: a reopened stage no longer has a completion
// date, so this is not an immutable assignment or revision history.
function myRecordedCompletions(orders, stages, sub, assignedStage = stages[0]) {
  if (!sub) return [];
  return (orders || []).filter((o) => o && stages.some((stage) =>
    (o.a || {})[stage] && ((((o.verif || {})[stage] || {}).sub === sub) ||
      deskPeople(o, assignedStage).some((person) => person.sub === sub))));
}

function recordedCompletionRows(orders, stages, assignedStage = stages[0], showActions = true, actionLabels = null, statusLabels = null, actionOptions = null) {
  return orders.map((o) => {
    const finished = stages.filter((key) => (o.a || {})[key]);
    const stage = finished[finished.length - 1] || stages[0];
    const date = (o.a || {})[stage];
    const statusLabel = (statusLabels && statusLabels[stage]) || stageMetaFor(stage).label;
    const actions = showActions
      ? finished.map((key) => {
        const options = typeof actionOptions === 'function' ? actionOptions(key) : actionOptions || {};
        const menu = stageDeskActionMenuHtml(o, stageMetaFor(key), options);
        const label = actionLabels && actionLabels[key];
        return !menu ? '' : label
          ? `<div class="dsg-completion-action"><span class="dsg-completion-label">${esc(label)}</span>${menu}</div>`
          : menu;
      }).join('')
      : '';
    const people = deskPeople(o, assignedStage);
    return `<div class="dsg-row"><div class="dsg-main"><div class="dsg-line">
      <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
      <span class="dsg-cust">${esc(o.customer || 'Customer')}</span>
      ${stage ? `<span class="stage-chip done">${icon('check')}<span>${esc(statusLabel)}</span></span>` : ''}</div>
      <div class="dsg-meta"><span>Completed ${esc(fmt(date))}</span><span class="dot">·</span>
      <span>Sales: ${esc(o.sales_owner || 'Unassigned')}</span>
      ${people.length ? `<span class="dot">·</span><span>${esc(people.map((p) => p.name || p.sub).join(', '))}</span>` : ''}</div></div>
      ${actions ? `<div class="dsg-side desk-completion-actions${actionLabels ? ' dsg-design-completion-actions' : ''}">${actions}</div>` : ''}</div>`;
  }).join('');
}

function myWorkFilter(view, completed, activeCount, completedCount) {
  return `<div class="work-filter" role="group" aria-label="My work status">
    <button type="button" class="work-filter-option${!completed ? ' on' : ''}" aria-pressed="${!completed}" data-act="work-filter" data-view="${esc(view)}" data-filter="active">Active <b>${activeCount}</b></button>
    <button type="button" class="work-filter-option${completed ? ' on' : ''}" aria-pressed="${completed}" data-act="work-filter" data-view="${esc(view)}" data-filter="completed">Completed <b>${completedCount}</b></button>
  </div>`;
}

/** The two mutually-exclusive lists inside a desk's all-work view. */
function allWorkSubtabsHtml(view, label, openCount, completedCount, selected) {
  const active = selected === 'completed' ? 'completed' : 'open';
  return `<div class="dsg-all-tabs set-tabs" role="tablist" aria-label="${esc(label)}">
    <button type="button" class="set-tab${active === 'open' ? ' on' : ''}" role="tab"
      aria-selected="${active === 'open' ? 'true' : 'false'}"
      data-act="all-tab" data-view="${esc(view)}" data-tab="open">Open <span class="tab-n">${openCount}</span></button>
    <button type="button" class="set-tab${active === 'completed' ? ' on' : ''}" role="tab"
      aria-selected="${active === 'completed' ? 'true' : 'false'}"
      data-act="all-tab" data-view="${esc(view)}" data-tab="completed">Completed <span class="tab-n">${completedCount}</span></button>
  </div>`;
}

function viewDesign() {
  const m = designStage();
  const team = stageTeam(m);
  const me = (S.d.me || {}).sub;
  const full = FULL_ROLES.includes(S.d.me.role);
  const mayApprove = cap('apr');
  const mayAssign = stageAssignRight(m, false);
  const book = (S.d.orders || []).filter((o) => o);
  const activeOrders = book.filter((o) => !orderIsClosedOrComplete(o));
  // Design is complete only when the TL's approval is recorded. Approval-
  // waiting drawings and every outstanding change request stay in Open.
  const completedDesignOrders = book.filter(designStagesComplete);
  const allOpenDesignOrders = activeOrders.filter((o) => !designStagesComplete(o));
  // The designer's own queue is still only work whose drawing has not yet been
  // submitted. The wider All/Open list also includes the TL's waiting queue.
  const designerOpen = activeOrders.filter((o) => !(o.a || {}).des);
  const mine = designerOpen.filter((o) => designWorkAssignedTo(o, me));
  const recorded = myRecordedCompletions(S.d.orders, ['des'], me);
  const pool = designerOpen.filter((o) => !designPeople(o).length);
  const withTl = activeOrders.filter(mfDrawingWaitingForApproval);
  const submittedMine = withTl.filter((o) => designPeople(o).some((p) => p.sub === me));
  const changes = activeOrders.filter((o) => {
    const request = designChangeRequest(o);
    if (!request) return false;
    // A named rework belongs only to the designer selected for it, even when
    // the person looking at this tab can approve drawings. Legacy requests
    // without a recipient stay visible to the current Design team.
    return request.to ? request.to === me : designPeople(o).some((p) => p.sub === me);
  });
  const drawing = designerOpen.filter((o) => designPeople(o).length);

  // The tabs, in the order the work arrives: the pool first (work nobody has
  // taken), then what is already yours, then the queue, then everything. The
  // order is the workflow, so it is also the order of the cards above.
  const tabs = [
    { id: 'pool', label: 'Open orders', count: pool.length, show: true },
    { id: 'mine', label: 'My work', count: mine.length, show: true },
    { id: 'submitted', label: 'Awaiting approval', count: submittedMine.length, show: submittedMine.length > 0 },
    { id: 'approve', label: 'Approvals', count: withTl.length, show: mayApprove },
    // Sent back with points is its own list, not the approval queue with a
    // different card above it: these are drawings that need work doing, and a
    // figure that names a list has to open that list.
    { id: 'changes', label: 'Changes needed', count: changes.length, show: true },
    // One All view carries its own Open / Completed lists. The count is their
    // sum, and Completed is deliberately based on the TL's approval, not only
    // the designer's submission.
    { id: 'all', label: 'All', count: allOpenDesignOrders.length + completedDesignOrders.length, show: mayAssign || mayApprove },
  ].filter((t) => t.show);
  // It opens on the pool, every time: the first question of a design floor is
  // "what is not taken yet". My work is one click away and still carries its
  // count, so nothing is hidden by the choice.
  const legacyDone = S.designTab === 'done';
  const wanted = legacyDone ? 'all' : S.designTab || 'pool';
  const tab = tabs.some((t) => t.id === wanted) ? wanted : tabs[0].id;
  const allTab = legacyDone ? 'completed' : S.designAllTab === 'completed' ? 'completed' : 'open';
  const isAllCompleted = tab === 'all' && allTab === 'completed';
  const isApproval = tab === 'approve';
  const isSubmitted = tab === 'submitted';
  const isRecorded = tab === 'mine' && (S.workFilter || {}).design === 'completed';

  const list = isRecorded ? recorded : tab === 'mine' ? mine : tab === 'pool' ? pool
    : tab === 'approve' ? withTl : tab === 'submitted' ? submittedMine
      : tab === 'changes' ? changes : tab === 'all'
        ? (isAllCompleted ? completedDesignOrders : allOpenDesignOrders) : [];
  const urgency = (o) => {
    const d = (o.live && o.live.countdown || {}).des;
    return d === null || d === undefined ? 9999 : d;
  };
  const ordered = list.slice().sort((a, b) => urgency(a) - urgency(b) || String(a.id).localeCompare(String(b.id)));
  // "Overdue only" is a switch on the list in front of you, not a fourth tab: the
  // same question is asked of the pool, of your own desk and of the TL's queue.
  const lateAll = ordered.filter((o) => urgency(o) < 0);
  const late = !isRecorded && !isAllCompleted && !!S.designLate;
  const shown = late ? lateAll : ordered;
  // The selection is a set of order ids that survives the poll, and it is read
  // back against the list on screen so a drawing that moved off this tab does
  // not stay ticked out of sight.
  const shownIds = new Set(shown.map((o) => o.id));
  const picked = (isRecorded || isAllCompleted) ? [] : [...(S.dsgPicked || [])].filter((id) => shownIds.has(id));

  // Who is carrying what, for the TL: the list is only useful if it says where
  // the work already sits.
  const load = new Map();
  for (const o of designerOpen) {
    for (const p of designPeople(o)) {
      const key = p.name || p.sub;
      load.set(key, (load.get(key) || 0) + 1);
    }
  }
  const loadChips = [...load.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => `<span class="dsg-load">${esc(name)} <b>${n}</b></span>`).join('');

  const empty = {
    recorded: ['No recorded completions', 'Completed drawings recorded under your account appear here.'],
    mine: ['Nothing on your desk', 'A drawing you accept lands here, with its planned date.'],
    pool: ['No order is waiting for a designer', 'New orders arrive here the moment Sales takes them.'],
    submitted: ['Nothing is awaiting approval', 'A drawing you submitted appears here until the Design TL responds.'],
    approve: ['Nothing waiting for approval', 'A drawing shows up here the moment its designer submits it.'],
    changes: ['Nothing needs changes', 'A drawing sent back with points sits here until it is redrawn.'],
    allOpen: ['No open design work', 'Approval-waiting drawings and work still to finish appear here.'],
    allCompleted: ['No completed drawings yet', 'A drawing appears here after the Design TL approves it.'],
  }[isRecorded ? 'recorded' : tab === 'all' ? (isAllCompleted ? 'allCompleted' : 'allOpen') : tab];

  const rowHtml = (o) => {
    const st = designState(o);
    const due = designDue(o);
    const plan = ((o.live || {}).plan || {}).des;
    const people = designPeople(o);
    const onIt = people.some((p) => p.sub === me);
    const orderActionable = !orderIsClosedOrComplete(o);
    const assignRight = orderActionable && stageAssignRight(m, onIt);
    // Action controls stay on the Design desk. Submitted drawings retain only
    // the designer's safe withdraw/reopen actions; a returned drawing has one
    // explicit action that resubmits it to the TL after the assigned designer fixes it.
    const designRework = !!designChangeRequest(o);
    const workActions = stageDeskActionMenuHtml(o, m, {
      ...(isSubmitted ? { reopenOnly: true } : {}),
      ...(designRework ? {
        reworkOnly: true,
        markLabel: 'Changes fixed - resubmit to TL',
        triggerLabel: 'Changes fixed - resubmit to TL',
        triggerIcon: 'send',
        triggerTone: 'neutral',
        splitTrigger: true,
      } : {}),
    });
    const approvalActions = isApproval ? designApprovalActionMenuHtml(o, m) : '';
    const approvalHold = isApproval ? orderHoldBar(o, { actionInMenu: true }) : '';
    // Who made it, named on the queue rows: those rows carry the decision
    // instead of the picker, so the name has to live in the line above.
    const byLine = (isApproval || isSubmitted) && people.length
      ? `<span class="dsg-by" title="Drawn by ${esc(people.map((p) => p.name || p.sub).join(', '))}">${icon('user')}${esc(people.map((p) => (p.name || p.sub || '').split(' ')[0]).filter(Boolean).join(', '))}</span>`
      : '';
    // A TL handing out a morning's drawings should not click ten times. The box
    // is on the rows he can move, and only when he can move them.
    // What was asked for, on the row itself: the note is the whole reason the
    // drawing is on this list, and hunting for it in the drawer is how a point
    // gets missed twice.
    const apr = designChangeRequest(o) || {};
    const why = !isApproval && apr.note
      ? `<div class="dsg-why">${icon('reopen')}
          <div class="dsg-why-txt">
            <b title="${esc(apr.note)}">${esc(apr.note)}</b>
            <small>${apr.rev ? `Revision ${apr.rev} · ` : ''}${apr.to ? `Assigned to ${esc(nameOfSub(apr.to) || 'the selected designer')} · ` : ''}${esc(nameOfSub(apr.by) || 'A colleague')}${apr.at ? ` · ${fmt(String(apr.at).slice(0, 10))}` : ''}</small>
          </div>
        </div>`
      : '';
    const pickable = assignRight && !isApproval && !isSubmitted && !o.a.des;
    const isPicked = (S.dsgPicked || new Set()).has(o.id);
    // The order's two design parts, side by side: TDS & BOM first, MF Design
    // under it - each with its own state and its own revision, so "where are
    // the changes" answers per part instead of in one lump.
    const tdsState2 = o.tds_state || null;
    const tdsTone = tdsState2 === 'passed' ? 'done' : tdsState2 === 'changes' ? 'bad' : '';
    const tdsIco = tdsState2 === 'passed' ? 'check' : tdsState2 === 'changes' ? 'warn' : 'clock';
    const tdsLabel = !tdsState2 ? 'Not started'
      : tdsState2 === 'passed' ? 'Passed'
        : tdsState2 === 'changes' ? 'Changes needed'
          : TDS_HUMAN_UI[tdsState2] || tdsState2;
    const tdsRev2 = Number(o.tds_revision) || 1;
    const tdsSub2 = !tdsState2 ? 'Sales opens it'
      : tdsState2 === 'changes'
        ? `Revision ${tdsRev2}${o.tds_note ? ` · ${String(o.tds_note).slice(0, 90)}` : ''}`
        : `Revision ${tdsRev2}`;
    const dasg2 = (o.asg || {}).des || {};
    const onDes2 = (Array.isArray(dasg2.all) ? dasg2.all : dasg2.sub ? [{ sub: dasg2.sub }] : [])
      .some((p) => p && p.sub === me);
    const maySubmit2 = orderActionable && (tdsState2 === 'building' || tdsState2 === 'changes')
      && (full || o.tds_sub === me || onDes2);
    const tdsAct2 = maySubmit2
      ? `<button type="button" class="btn small primary" data-act="tds-submit" data-id="${esc(o.id)}">${icon('send')}<span>Hand to Sales</span></button>`
      : '';
    const dcr2 = designChangeRequest(o);
    const mfSub2 = dcr2 && dcr2.rev ? `Revision ${dcr2.rev}` : '';
    const tdsPart = `<div class="dsg-part">
      <div class="part-head"><span class="part-name">TDS &amp; BOM</span>
        <span class="stage-chip ${tdsTone}">${icon(tdsIco)}<span>${esc(tdsLabel)}</span></span></div>
      <span class="part-meta">${esc(tdsSub2)}</span>
      ${tdsAct2 ? `<div class="tds-actions">${tdsAct2}</div>` : ''}
    </div>`;
    const mfPart = `<div class="dsg-part">
      <div class="part-head"><span class="part-name">MF Drawing</span>
        <span class="stage-chip ${esc(st.tone)}">${icon(st.icon)}<span>${esc(st.label)}</span></span></div>
      ${mfSub2 ? `<span class="part-meta">${esc(mfSub2)}</span>` : ''}
    </div>`;
    const designParts = isApproval
      ? `<div class="dsg-parts dsg-parts-approval">${mfPart}</div>`
      : `<div class="dsg-parts">${tdsPart}${mfPart}</div>`;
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
          <span>${esc(orderMt(o.mt))} MT</span><span class="dot">·</span>
          <span class="dsg-date">${icon('calendar')}${esc(plan ? fmt(plan) : '-')}</span>
          ${due.text ? `<span class="dsg-when ${esc(due.tone)}">${esc(due.text)}</span>` : ''}
          ${byLine}
          ${o.files ? `<button type="button" class="dsg-files" data-act="look" data-id="${esc(o.id)}"
            title="Look at the ${o.files === 1 ? 'file' : o.files + ' files'} on ${esc(o.id)}">${icon('paperclip')}${o.files}</button>` : ''}
          ${(o.priority && o.priority !== 'Normal') ? `<span class="badge grey">${esc(o.priority)}</span>` : ''}
        </div>
        ${why}
        ${designParts}
      </div>
      <div class="dsg-side">
        ${isApproval
          // The TL's queue is a decision: approve the drawing or route requested
          // changes to one named designer. Order-level Hold lives on this desk.
          ? `<div class="dsg-approval-tools" role="group" aria-label="Approval and order hold actions">
              ${approvalActions}
              ${approvalHold}
            </div>`
          : isSubmitted
            ? `<div class="dsg-acts">${workActions}</div>`
            : `${people.length || assignRight
                ? `<div class="dsg-who stage-who">${assignRight
                    ? stagePickHtml(o, m, team, (o.asg || {}).des || {}, 'Assign to')
                    : `<span class="who-stack">${whoLines(people.map((p) => p.name || p.sub))}</span>`}</div>`
                : '<span class="dsg-none">Nobody yet</span>'}
              ${workActions}`}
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
    ${tab === 'all' ? allWorkSubtabsHtml('design', 'All Design work status', allOpenDesignOrders.length,
      completedDesignOrders.length, allTab) : ''}
    <div class="dsg-bar">
      ${tab === 'mine' ? myWorkFilter('design', isRecorded, mine.length, recorded.length) : ''}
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
      ${!isRecorded && !isAllCompleted ? `<button type="button" class="dsg-filter${late ? ' on' : ''}" data-act="dsg-late"
        aria-pressed="${late ? 'true' : 'false'}"
        title="${late ? 'Show every drawing again' : 'Show only the drawings that are past their date'}">
        ${icon('clock')}<span>Overdue only</span><b>${lateAll.length}</b>
      </button>` : ''}
    </div>
    ${tab === 'all' && !isAllCompleted && loadChips ? `<div class="dsg-loads"><span class="dsg-load-lbl">With the designers</span>${loadChips}</div>` : ''}
    ${isRecorded ? '<p class="work-history-note">Current completions you marked or are currently assigned to. Reopened work and earlier assignments may not appear.</p>' : ''}
    ${shown.length
      ? `<div class="dsg-list">${isRecorded
          ? recordedCompletionRows(shown, ['des'], 'des')
          : isAllCompleted
            ? shown.map((o) => recordedCompletionRows([o], ['apr'], 'des', true,
              { apr: 'MF Drawing' }, { apr: 'Approved' }, () => ({
                undoOnly: true, splitTrigger: true, triggerLabel: 'Undo', triggerIcon: 'reopen', triggerTone: 'info',
              }))).join('')
            : shown.map(rowHtml).join('')}</div>`
      : `<div class="dsg-empty"><strong>${esc(late ? 'Nothing is overdue' : empty[0])}</strong><span>${esc(late ? 'Every drawing on this list is on time.' : empty[1])}</span></div>`}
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
      late: ['Nothing is overdue', 'Every order on this desk is inside its date.'],
      all: ['No open purchase work', 'Material waiting to be raised or still on its way appears here.'],
      completed: ['No completed material yet', 'Material steps appear here after they are marked complete.'],
    },
    labels: { pool: 'To raise', mine: 'My work', late: 'Overdue', all: 'All' },
    defaultTab: 'pool',
  },
  production: {
    stage: 'ps',
    page: 'page_production',
    title: 'Production desk',
    sub: 'Batches to start, batches running, and what is running late',
    icon: 'gear',
    eyebrow: 'Production desk',
    arrived: (o) => !!((o.a || {}).mat),
    // Two ticks make one desk: it opens at Production start and closes only at
    // Production completion. Until then the batch is still in the shop.
    open: (o) => !((o.a || {}).pf),
    poolKey: 'ps',
    empty: {
      pool: ['Nothing to start', 'A batch arrives here when its drawing is approved and its material is in.'],
      mine: ['Nothing is running', 'A batch you start stays here until it is finished.'],
      late: ['Nothing is overdue', 'Every batch on this desk is inside its date.'],
      all: ['No open Production work', 'Batches still running or waiting to start appear here.'],
      completed: ['No completed batches yet', 'Production appears here after Production completion.'],
    },
    labels: { pool: 'To start', mine: 'Running', late: 'Overdue', all: 'All' },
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
    // Shared pool stays available; assigned inspections appear in My work.
    poolKey: 'qc',
    empty: {
      pool: ['Nothing to inspect', 'A batch arrives here the moment Production finishes it.'],
      mine: ['Nothing on your desk', 'Assigned inspections appear here.'],
      late: ['Nothing is overdue', 'Every inspection on this desk is inside its date.'],
      all: ['No open inspections', 'Inspections waiting to be completed appear here.'],
      completed: ['No completed inspections yet', 'Inspections appear here after QC is complete.'],
    },
    labels: { pool: 'To inspect', mine: 'My work', late: 'Overdue', all: 'All' },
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
      late: ['Nothing is overdue', 'Every load on this desk is inside its date.'],
      all: ['No open dispatch work', 'Loads waiting to leave the yard appear here.'],
      completed: ['No completed dispatches yet', 'Loads appear here after Dispatch is recorded.'],
    },
    labels: { pool: 'Ready to load', mine: 'Loading', late: 'Overdue', all: 'All' },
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
  const book = (S.d.orders || []).filter((o) => o);
  const activeOrders = book.filter((o) => !orderIsClosedOrComplete(o));
  const focusStage = (o) => view === 'production' && (o.a || {}).ps ? 'pf' : stage;

  // Live work is what has arrived and is not finished; completed orders stay
  // available under All / Completed, never in an active queue.
  const live = activeOrders.filter((o) => P.arrived(o) && P.open(o));
  const pool = live.filter((o) => !(o.a || {})[P.poolKey] && !deskPeople(o, P.poolKey).length);
  const mine = live.filter((o) => deskPeople(o, P.poolKey).some((p) => p.sub === me));
  // Production is one desk with two steps: a running job stays here through
  // completion, while a batch that has not started is on Production start.
  const lateAll = live.filter((o) => deskDue(o, focusStage(o)).days < 0);
  const changeStages = view === 'production' ? ['ps', 'pf'] : [stage];
  const changes = live.filter((o) => changeStages.some((key) => (((o.apr || {})[key]) || {}).state === 'changes'));

  const completionStages = view === 'production' ? ['pf'] : [stage];
  const terminalStage = completionStages[completionStages.length - 1];
  const completed = book.filter((o) => !!(o.a || {})[terminalStage]);
  const allOpen = live;
  const allCount = allOpen.length + completed.length;
  const recorded = myRecordedCompletions(S.d.orders, completionStages, me, P.poolKey);
  const requestedTab = (S.deskTab || {})[view];
  const legacyDone = requestedTab === 'done';
  const wanted = legacyDone ? 'all' : requestedTab;
  const tabIds = ['pool', 'mine', 'late', 'changes', 'all']
    .filter((id) => P.labels[id]
      && !(id === 'changes' && !changes.length));
  const countOf = (id) => (id === 'pool' ? pool.length : id === 'mine' ? mine.length
    : id === 'late' ? lateAll.length : id === 'changes' ? changes.length : allCount);
  const tabs = tabIds.map((id) => ({ id, label: P.labels[id], count: countOf(id) }));

  const tab = tabs.some((t) => t.id === wanted) ? wanted : P.defaultTab;
  const allTab = legacyDone ? 'completed' : ((S.deskAllTab || {})[view] === 'completed' ? 'completed' : 'open');
  const isRecorded = tab === 'mine' && (S.workFilter || {})[view] === 'completed';
  const isAllCompleted = tab === 'all' && allTab === 'completed';
  const list = isRecorded ? recorded : tab === 'mine' ? mine : tab === 'pool' ? pool
    : tab === 'late' ? lateAll : tab === 'changes' ? changes : tab === 'all'
      ? (isAllCompleted ? completed : allOpen) : [];
  const ordered = list.slice().sort((a, b) =>
    deskDue(a, focusStage(a)).days - deskDue(b, focusStage(b)).days || String(a.id).localeCompare(String(b.id)));

  const empty = isRecorded ? ['No recorded completions', 'Completed work recorded under your account appears here.']
    : tab === 'all' ? (isAllCompleted
      ? (P.empty.completed || ['No completed work yet', 'Completed work on this desk appears here.'])
      : P.empty.all)
      : (P.empty[tab] || P.empty.all);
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
    const activeStage = focusStage(o);
    const st = deskState(o, activeStage);
    const due = deskDue(o, activeStage);
    const plan = ((o.live || {}).plan || {})[activeStage];
    // Production assigns at start; the completed step remains on the same floor
    // and gets its own controls once the batch is running.
    const people = deskPeople(o, stage);
    const onIt = people.some((p) => p.sub === me);
    const assignRight = stageAssignRight(m, onIt);
    const appr = ((o.apr || {})[activeStage]) || {};
    const why = appr.note
      ? `<div class="dsg-why">${icon('reopen')}
          <div class="dsg-why-txt">
            <b title="${esc(appr.note)}">${esc(appr.note)}</b>
            <small>${esc(nameOfSub(appr.by) || 'a colleague')}${appr.at ? ` · ${fmt(String(appr.at).slice(0, 10))}` : ''}</small>
          </div>
        </div>`
      : '';
    const actionStages = view === 'production' ? ((o.a || {}).ps ? ['ps', 'pf'] : ['ps']) : [stage];
    const workActions = actionStages
      .map((key) => {
        const actionLabel = view === 'production' ? stageMetaFor(key).label : 'Choose action';
        return stageDeskActionMenuHtml(o, stageMetaFor(key), {
          splitTrigger: true,
          triggerLabel: actionLabel,
          triggerIcon: 'list',
          triggerTone: 'neutral',
          ...(view === 'production' ? { markLabel: actionLabel } : {}),
        });
      })
      .filter(Boolean).join('');
    const qcSelected = view === 'qc' && S.qcDeskOrderId === o.id;
    const qcInspector = view === 'qc'
      ? `<button type="button" class="btn small ghost qc-desk-open" data-act="qc-desk-open" data-id="${esc(o.id)}">${icon('shield')}<span>${qcSelected ? 'Close checklist' : 'Open checklist'}</span></button>`
      : '';
    const qcPanel = qcSelected
      ? `<section class="qc-desk-panel" aria-label="QC inspection for ${esc(o.id)}">
          <div class="qc-desk-panel-head"><div><p class="h-eyebrow">Quality inspection</p><b>${esc(o.customer || o.id)}</b></div>
            <button type="button" class="btn ghost small" data-act="qc-desk-open" data-id="${esc(o.id)}">Close</button></div>
          <div data-qc-body="${esc(o.id)}">${qcHtml(o.id)}</div>
        </section>`
      : '';
    return `<div class="dsg-row">
      <div class="dsg-main">
        <div class="dsg-line">
          <button type="button" class="dsg-id" data-act="open-order" data-id="${esc(o.id)}">${esc(o.id)}</button>
          <span class="dsg-cust" title="${esc(o.customer || 'Customer')}">${esc(o.customer || 'Customer')}</span>
          <span class="stage-chip ${esc(st.tone)}">${icon(st.icon)}<span>${esc(st.label)}</span></span>
        </div>
        <div class="dsg-meta">
          <span>${esc(n1(o.kwp))} kWp</span><span class="dot">·</span>
          <span>${esc(orderMt(o.mt))} MT</span><span class="dot">·</span>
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
        ${workActions ? `<div class="desk-stage-actions">${workActions}</div>` : ''}
        ${qcInspector}
      </div>
    </div>
    ${qcPanel}`;
  };

  const card = (tabId, html) => (tabs.some((t) => t.id === tabId)
    ? `<button type="button" class="dsg-kpi" data-act="desk-tab" data-view="${esc(view)}" data-tab="${tabId}"
        title="Show ${esc(P.labels[tabId] || tabId)}">${html}</button>`
    : `<div class="dsg-kpi flat">${html}</div>`);

  return `
  <div class="grid cols-4">
    ${card('mine', kpiTile(P.labels.mine || 'My work', mine.length, mine.length === 1 ? 'order on your desk' : 'orders on your desk', 'accent'))}
    ${card('pool', kpiTile(P.labels.pool, pool.length, 'waiting to be taken', pool.length ? 'amber' : 'green'))}
    ${card('late', kpiTile('Overdue', lateAll.length, 'past their date', lateAll.length ? 'red' : 'green'))}
    ${card('all', kpiTile(P.labels.all, allCount, 'open and completed on this desk', 'blue'))}
  </div>

  <div class="card" style="margin-top:14px">
    <div class="dsg-head">
      <div class="lead"><span class="head-ico grey">${icon(P.icon)}</span>
        <div><p class="h-eyebrow">${esc(P.eyebrow)}</p><h3>${esc(m.label)}</h3></div></div>
      <div class="set-tabs" role="tablist" aria-label="${esc(P.title)}">
        ${tabs.map((t) => `<button type="button" class="set-tab${t.id === tab ? ' on' : ''}"
          role="tab" aria-selected="${t.id === tab ? 'true' : 'false'}"
          data-act="desk-tab" data-view="${esc(view)}" data-tab="${esc(t.id)}">${esc(t.label)} <span class="tab-n">${t.count}</span></button>`).join('')}
      </div>
    </div>
    ${tab === 'all' ? allWorkSubtabsHtml(view, `All ${P.title} status`, allOpen.length, completed.length, allTab) : ''}
    ${tab === 'all' && !isAllCompleted && loadChips ? `<div class="dsg-loads"><span class="dsg-load-lbl">With the team</span>${loadChips}</div>` : ''}
    ${tab === 'mine' ? `<div class="dsg-bar">${myWorkFilter(view, isRecorded, mine.length, recorded.length)}</div>` : ''}
    ${isRecorded ? '<p class="work-history-note">Current completions you marked or are currently assigned to. Reopened work and earlier assignments may not appear.</p>' : ''}
    ${ordered.length
      ? `<div class="dsg-list">${isRecorded
          ? recordedCompletionRows(ordered, completionStages, P.poolKey)
          : isAllCompleted
            ? ordered.map((o) => recordedCompletionRows([o], completionStages, P.poolKey, true,
              view === 'production' ? { pf: 'Production completion' } : null,
              null, () => ({
                undoOnly: true, splitTrigger: true, triggerLabel: 'Undo', triggerIcon: 'reopen', triggerTone: 'info',
              }))).join('')
            : ordered.map(rowHtml).join('')}</div>`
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
    .filter((o) => o && !orderIsClosedOrComplete(o)
      && String(o.status || '').trim().toLowerCase() === 'open'
      && (o.a || {}).qc && !(o.a || {}).dsp)
    .sort((a, b) => deskDue(a, 'dsp').days - deskDue(b, 'dsp').days);
}

/**
 * The dispatch picker is for recording paperwork, not taking workflow work.
 * Orders still in the workflow may need a lorry record reconciled even if they
 * were cancelled or manually closed part-way through. Once every stage is done,
 * only an order whose status remains open stays selectable for late paperwork.
 */
function dispatchEntryOrderAllowed(o) {
  if (!o) return false;
  const status = String(o.status || '').trim().toLowerCase();
  const rag = String((o.live || {}).rag || '').trim().toUpperCase();
  return rag !== 'CLOSED' || status === 'open';
}

/** Orders that have started going but not finished: the balance still in the yard. */
function dispatchPartly() {
  return (S.d.orders || [])
    .filter((o) => o && !orderIsClosedOrComplete(o)
      && String(o.status || '').trim().toLowerCase() === 'open'
      && ((o.live || {}).dispatchedMt > 0))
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

function orderBomWorkflowOpen(orderId) {
  const order = (S.d && S.d.orders || []).find((o) => o && o.id === orderId);
  return !!order && !orderIsClosedOrComplete(order);
}

function orderBomEditAllowed(orderId) {
  return cap('order') && orderBomWorkflowOpen(orderId);
}

function explainBomEditDenied(orderId) {
  toast(orderBomWorkflowOpen(orderId)
    ? 'You cannot change this bill of material.'
    : 'This order is closed or complete; its bill of material is read-only.',
  'warn', 'Bill of material');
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
  const can = !!o.id && orderBomEditAllowed(orderId);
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
  if (!orderBomEditAllowed(orderId)) { explainBomEditDenied(orderId); return; }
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
  if (!orderBomEditAllowed(orderId)) { explainBomEditDenied(orderId); return; }
  modal({
    title: 'Paste the sheet',
    sub: 'Copy the rows out of Excel and paste them here - tab or comma separated. A heading row is ignored.',
    body: `<textarea class="bom-paste" rows="12" spellcheck="false"
        data-bom-paste placeholder="ITEM NO&#9;PART CODE&#9;COMPONENT DESCRIPTION&#9;PROFILE/SECTION&#9;FINISH&#9;LENGTH (M)&#9;UNIT WT.&#9;WT./PC&#9;ACTUAL WEIGHT&#9;QTY">${esc(S.bomPaste || '')}</textarea>
      <p class="hint">Columns: item no, part code, component, section, finish, length, unit weight, per-piece weight, qty.</p>`,
    submit: 'Save the sheet',
    submitClass: 'primary',
    // The dialog hands its submit `(data, form)` - data is the FormData object,
    // not the card. Reading the textarea off the form is the only way to see a
    // field that has no `name` (a paste box is not a form value).
    onSubmit: async (_data, form) => {
      const sheet = (form || document).querySelector('[data-bom-paste]')?.value || '';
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

