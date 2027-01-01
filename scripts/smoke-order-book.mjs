/**
 * The order book, drawn the way the shop drew it.
 *
 * The screen is the one place everybody in the office looks at every morning,
 * so it is checked as markup: the toolbar as pills with the two coloured
 * actions, the head with its three figures, and a row that answers the same
 * questions in the same order as the mock - id and milestones, customer and
 * project, weight with its unit, both dates, who holds it, forecast with the
 * late chip, progress bar, status.
 *
 * The view is rendered from a snapshot written here, not from the network.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

let bad = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
// Signed out: boot stops at the gate, and this smoke drives the view itself.
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));

const order = (over) => ({
  id: 'ARS-2627-001', customer: 'ECG Solar and Renewables', project: 'Solar Modules Mounting Structure',
  mt: 12, status: 'open', tags: [], asg: {}, verif: {},
  sales_owner: 'ketan',
  live: {
    rag: 'RED', stage: 'Sales handover', dept: 'Sales', stageNo: 0, progress: 25,
    daysLeft: -9, bufferDays: 0, forecastDispatch: '2026-12-17', plan: {},
  },
  conf_date: '2026-11-23', due_date: '2026-12-08', created_at: '2026-12-02T10:00:00.000Z',
  ...over,
});

window.eval(`
  S.q = ''; S.status = 'all'; S.rag = 'all'; S.stage = 'all';
  S.picked = new Set();
  S.d = {
    me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management' },
    today: '2026-12-26',
    orders: ${JSON.stringify([order({}), order({ id: 'ARS-2627-004', customer: 'ktm', project: '', mt: 0, created_at: '2026-12-01T10:00:00.000Z', live: { rag: 'CLOSED', stage: 'Closed', dept: 'Dispatched', stageNo: 7, progress: 100, daysLeft: null, bufferDays: null, forecastDispatch: '', plan: {} } })])},
    meta: { stages: [{ no: 0, label: 'Sales handover' }, { no: 1, label: 'Sales order' }, { no: 7, label: 'Dispatch' }] },
    capabilities: { order: true, disp: true, dsp: true, qc: true, settings: true, users: true, delete: true },
    settings: { tight: 3 }, users: [], notices: [], alerts: [],
  };
`);
const markup = window.eval('viewOrders()');
const d = window.document.createElement('div');
d.innerHTML = markup;

console.log('the toolbar is the mock: pills on the page, two colours on the right');
{
  const tool = d.querySelector('.ob-tool');
  ok(!!tool, 'the toolbar sits on the page, above the card');
  ok(!tool.closest('.card'), 'and is not boxed inside the card');
  ok(!!tool.querySelector('.ob-search svg'), 'the search box carries a magnifier');
  ok(/Search customer, project, order no/.test(tool.querySelector('.ob-search input').placeholder),
    'and says what it searches');
  const sels = [...tool.querySelectorAll('select.ob-sel:not(#fSort)')];
  ok(sels.length === 1, 'one filter select beside the sorter', String(sels.length));
  ok(sels[0].options[0].textContent === 'All status', 'named the way the shop named it', sels[0].options[0].textContent);
  ok(sels[0].options.length === 4, 'with every status it had before', String(sels[0].options.length));
  ok(!/\bshown\b|Overdue step/.test(tool.textContent), 'the toolbar does not show the count or overdue-step control');
  const sorter = tool.querySelector('#fSort');
  ok(!!sorter && sorter.value === 'newest' && sorter.getAttribute('aria-label') === 'Sort orders', 'sorting is labelled and defaults to newest first');
  ok([...sorter.options].map((o) => o.textContent.trim()).join(' | ') === 'Newest first | Oldest first | Due date (soonest) | Customer A-Z | Department wise', 'all five sorting options are available');
  const green = tool.querySelector('.btn.accept');
  ok(!!green && /Import order/.test(green.textContent), 'Import order is the soft green button');
  ok(!!green && /data-act="import"/.test(green.outerHTML), 'and still opens the importer');
  const amber = tool.querySelector('.btn.amber');
  ok(!!amber && /New order/.test(amber.textContent), '+ New order is the soft amber button');
  ok(!!amber && /data-act="new-order"/.test(amber.outerHTML), 'and still opens the new-order form');
  const labels = [...tool.querySelectorAll('button, a')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());
  ok(labels.join(' | ') === 'Import order | + New order',
    'and the toolbar carries only the two action buttons', labels.join(' | '));
  ok(!/Save view|\bReport\b|\bExport\b/.test(tool.textContent),
    'no Save view, Report or Export beside them');
}

console.log('\nthe three tools the mock drops are still reachable, in the palette');
{
  const find = (q) => window.eval(`paletteItems(${JSON.stringify(q)}).map((i) => i.label)`);
  ok(find('export').includes('Export orders'), 'Export orders is a command');
  ok(find('register').includes('Order register'), 'the A4 order register is a command');
  ok(find('save').includes('Save this view'), 'and saving the current filters is one too');
  ok(find('new order').includes('New order'), 'creating an order keeps its command as well');
}

console.log('\nthe head says the book, the count and the three figures');
{
  const head = d.querySelector('.order-book .ob-head');
  ok(!!head, 'the card head');
  ok(/Order book/.test(head.textContent), 'names the book');
  ok(/2 orders/.test(head.querySelector('h3').textContent), 'and counts them', head.querySelector('h3').textContent);
  ok(!!head.querySelector('.head-ico svg'), 'with the box glyph beside it');
  const stats = [...head.querySelectorAll('.stat')];
  ok(stats.length === 3, 'three figures', String(stats.length));
  ok(stats.map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | ')
    === '12MT to dispatch | 1open | 1past due',
    'the weight, the open count and the past-due count, each with its label',
    stats.map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  ok(!!head.querySelector('.stat.late'), 'and the past-due one can wear the red');
  ok(/\.order-book \.strip \.stat \{[^}]*border-left/.test(css), 'the figures are separated by hairlines');
}

console.log('\nthe sheet has the mock columns, in the mock order');
{
  const heads = [...d.querySelectorAll('.order-book thead th')].map((t) => t.textContent.trim()).filter(Boolean);
  ok(heads.join(' | ') === 'Order | Customer / project | Weight | Confirmed date | Due date | Held by | Expected dispatch | Progress | Status',
    'columns in the shop order, without an extra date column', heads.join(' | '));
  ok(!!d.querySelector('.order-book thead th.pick input'), 'the pick-all box leads');
  ok(/\.order-book \.table-wrap th \{[^}]*text-transform: uppercase/.test(css), 'the head is small caps');
}

console.log('\na row answers the same questions in the same order');
{
  const row = d.querySelector('.order-book tbody tr');
  ok(!!row, 'a row');
  ok(!!row.querySelector('.oid') && /ARS-2627-001/.test(row.textContent), 'the order number, as itself');
  ok(!!row.querySelector('.oid') && !row.querySelector('.oid.mono'), 'in the table face, not as code');
  ok(!!row.querySelector('.cell-id .dots'), 'with its milestone dots right under it');
  ok(/ECG Solar and Renewables/.test(row.querySelector('.cust').textContent), 'the customer');
  ok(/taken by ketan/.test(row.querySelector('[data-label="Customer"]').textContent), 'and taken-by under the customer, nothing else');
  ok(!/Solar Modules Mounting Structure/.test(row.querySelector('[data-label="Customer"]').textContent), 'and no project text cluttering the list');
  const mt = row.querySelector('td[data-label="Weight"]');
  ok(!!mt && /12/.test(mt.textContent) && !!mt.querySelector('.unit') && /MT/.test(mt.querySelector('.unit').textContent),
    'the weight with its unit on the same line');
  ok(row.querySelector('[data-label="Order"] .sub-line').textContent.trim() === '02/Dec/2026', 'CRM creation date sits under the order number');
  ok(/23 Nov 26/.test(row.textContent) && /08 Dec 26/.test(row.textContent), 'both dates as day month year, short');
  ok(/Sales handover/.test(row.textContent) && /Sales/.test(row.textContent), 'who holds it, and which desk');
  ok(/17 Dec 26/.test(row.textContent), 'the forecast dispatch');
  ok(!!row.querySelector('.dleft') && /9d late/.test(row.querySelector('.dleft').textContent),
    'with its days counted from the date right above it: late, in so many words', row.querySelector('.dleft') ? row.querySelector('.dleft').textContent : '');
  const prog = row.querySelector('.prog');
  ok(!!prog && !!prog.querySelector('.bar i') && /25%/.test(prog.textContent), 'the progress bar and its number');
  ok(!!row.querySelector('.badge.red') && /Will miss due date/.test(row.textContent), 'and the status as a chip');
  ok(/\.order-book \.prog \.bar \{ width/.test(css), 'the bar is the width the mock draws');
}

console.log('\nthe closed order reads as closed, not as a late one');
{
  const rows = [...d.querySelectorAll('.order-book tbody tr')];
  const closed = rows[1];
  ok(!!closed && /ARS-2627-004/.test(closed.textContent), 'the second row');
  ok(/Closed/.test(closed.querySelector('[data-label="Status"]').textContent), 'and the status reads Closed');
  ok(!!closed.querySelector('[data-label="Status"] .badge.closed'), 'and the closed pill wears light green, not grey');
  ok(!closed.querySelector('.dleft'), 'and no days-left chip on a finished order');
}

console.log('\ncancelled work is terminal in the book, not overdue work');
{
  const cancelled = order({
    id: 'ARS-2627-CAN', customer: 'Cancelled Solar', status: 'cancelled', a: {},
    live: {
      rag: 'RED', stage: 'Design & BOM', dept: 'Design', stageNo: 1, progress: 12,
      daysLeft: -9, daysOverdue: 9, bufferDays: -6, forecastDispatch: '2026-12-17',
      plan: { pf: '2026-12-01' },
    },
  });
  window.eval(`S.d.today = '2026-12-18'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.lateStep = false; S.d.orders = ${JSON.stringify([cancelled])};`);
  const book = window.document.createElement('div');
  book.innerHTML = window.eval('viewOrders()');
  const row = book.querySelector('tbody tr');
  ok(!!row && /Cancelled/.test(row.querySelector('[data-label="Status"]').textContent)
    && !/Will miss due date/.test(row.querySelector('[data-label="Status"]').textContent),
    'the status says Cancelled, not a live RAG warning');
  ok(!row.querySelector('.dleft') && !row.querySelector('.late-production-tag'),
    'no expected-dispatch chip or Production late warnings remain');
  ok([...book.querySelectorAll('.ob-head .stat')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | ')
    === '0MT to dispatch | 0open | 0past due',
    'book totals exclude cancelled tonnes and lateness', [...book.querySelectorAll('.ob-head .stat')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  window.eval("S.rag = 'CLOSED'");
  ok(window.eval('filteredOrders().length') === 1, 'the Closed timeline filter includes terminal cancelled orders');
  window.eval("S.rag = 'RED'");
  ok(window.eval('filteredOrders().length') === 0, 'a cancelled order cannot be filtered in as live past-due work');
  window.eval("S.rag = 'all'; S.status = 'all'");
}

console.log('\nthe Closed filter holds done work, including what waits for approval');
{
  const done = order({
    id: 'ARS-2627-004', customer: 'Done Solar', status: 'open', approval: 'pending',
    live: { rag: 'CLOSED', stage: 'Closed', dept: 'Dispatched', stageNo: 7, progress: 100, daysLeft: null, bufferDays: null, forecastDispatch: '', plan: {} },
  });
  const moving = order({ id: 'ARS-2627-001', customer: 'Moving Solar' });
  window.eval(`S.d.today = '2026-12-18'; S.status = 'closed'; S.rag = 'all'; S.stage = 'all'; S.lateStep = false;
    S.d.orders = ${JSON.stringify([moving, done])};`);
  const closedBook = window.document.createElement('div');
  closedBook.innerHTML = window.eval('viewOrders()');
  const rows = [...closedBook.querySelectorAll('tbody tr')];
  ok(rows.length === 1 && /ARS-2627-004/.test(rows[0].textContent), 'a completed order still marked open is in Closed', rows.map((r) => r.dataset.id).join(','));
  ok(/approval pending/.test(rows[0].querySelector('[data-label="Status"]').textContent), 'and says approval pending under its status');
  // The account that may sign off does not have to open the order to find the
  // button: it sits on the row, where the pending line reads.
  window.eval(`S.d.capabilities.approve = true`);
  const approveBook = window.document.createElement('div');
  approveBook.innerHTML = window.eval('viewOrders()');
  const approveBtn = approveBook.querySelector('[data-act="approve-order"]');
  ok(!!approveBtn && approveBtn.dataset.id === 'ARS-2627-004' && /Approve/.test(approveBtn.textContent),
    'and the account that signs off gets the Approve button right there', approveBtn && approveBtn.dataset.id);
  window.eval(`S.d.capabilities.approve = false`);
  // Without the approve right, the sales owner of this very order still gets
  // the button - and only that sales owner: another salesperson sees the
  // pending line and no button.
  window.eval(`S.d.orders = ${JSON.stringify([{ ...done, owner_sub: 'u1' }])}; S.status = 'closed';`);
  const mineBook = window.document.createElement('div');
  mineBook.innerHTML = window.eval('viewOrders()');
  const mineBtn = mineBook.querySelector('[data-act="approve-order"]');
  ok(!!mineBtn && mineBtn.dataset.id === 'ARS-2627-004',
    'and the sales owner of the order gets the button without the approve right', mineBtn && mineBtn.dataset.id);
  window.eval(`S.d.me.sub = 'u2'`);
  const otherBook = window.document.createElement('div');
  otherBook.innerHTML = window.eval('viewOrders()');
  ok(!otherBook.querySelector('[data-act="approve-order"]')
    && /approval pending/.test(otherBook.querySelector('[data-label="Status"]').textContent),
    'but another salesperson only sees approval pending');
  window.eval(`S.d.me.sub = 'u1'; S.d.orders = ${JSON.stringify([moving, done])};`);
  window.eval("S.status = 'open'");
  const openBook = window.document.createElement('div');
  openBook.innerHTML = window.eval('viewOrders()');
  const openIds = [...openBook.querySelectorAll('tbody tr')].map((r) => r.dataset.id);
  ok(openIds.length === 1 && openIds[0] === 'ARS-2627-001', 'and it is no longer listed as open work', openIds.join(','));
  window.eval("S.status = 'all';");
  window.eval(`S.d.orders = ${JSON.stringify([moving, done])};`);
}

console.log('\ndepartment wise shows where open work is stuck');
{
  const design = order({ id: 'ARS-2627-011', customer: 'Design Co', live: { rag: 'GREEN', stage: 'Design & BOM', dept: 'Design', stageNo: 1, progress: 30, daysLeft: 5, bufferDays: 2, forecastDispatch: '2026-12-22', plan: {} } });
  const dispatch = order({ id: 'ARS-2627-012', customer: 'Dispatch Co', live: { rag: 'GREEN', stage: 'Dispatch', dept: 'Dispatch', stageNo: 6, progress: 90, daysLeft: 3, bufferDays: 1, forecastDispatch: '2026-12-20', plan: {} } });
  const done = order({ id: 'ARS-2627-013', customer: 'Done Co', live: { rag: 'CLOSED', stage: 'Closed', dept: 'Dispatch', stageNo: 7, progress: 100, daysLeft: null, bufferDays: null, forecastDispatch: '', plan: {} } });
  window.eval(`S.d.today = '2026-12-18'; S.q = ''; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.lateStep = false; S.orderListSort = 'dept'; S.orderDept = ''; S.d.orders = ${JSON.stringify([done, dispatch, design])};`);
  ok(window.eval('filteredOrders().map((o) => o.id).join(",")') === 'ARS-2627-011,ARS-2627-012,ARS-2627-013', 'department wise lists open work in shop order, finished last', window.eval('filteredOrders().map((o) => o.id).join(",")'));
  const host = window.document.createElement('div');
  host.innerHTML = window.eval('viewOrders()');
  const deptSel = host.querySelector('#fDept');
  ok(!!deptSel, 'choosing Department wise opens the department dropdown');
  ok([...deptSel.options].map((o) => o.textContent.replace(/\s+/g, ' ').trim()).join(' | ') === 'All departments | Sales (0) | Design (1) | Purchase (0) | Production (0) | QA / QC (0) | Dispatch (1)', 'every department is listed, in shop order, with how many orders wait there', [...deptSel.options].map((o) => o.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  window.eval("S.orderDept = 'Design'");
  ok(window.eval('filteredOrders().map((o) => o.id).join(",")') === 'ARS-2627-011', 'picking a department shows only orders stuck there', window.eval('filteredOrders().map((o) => o.id).join(",")'));
  window.eval("S.orderListSort = 'newest'; S.orderDept = '';");
  window.eval(`S.d.orders = ${JSON.stringify([design])};`);
}

console.log('\nthe layout holds on a phone');
{
  ok(/#view table\.rows-as-cards td \{/.test(css), 'the rows still fold into cards');
  ok(/@media \(max-width: 760px\) \{\s*\.ob-search \{ max-width: none; \}/.test(css), 'and the toolbar stops stretching');
}

console.log('\nCRM dates and dashboard overdue filter');
{
  ok(window.eval("orderCreatedDate({created_at:'2026-12-01T20:00:00Z'})") === '02/Dec/2026', 'creation date uses India time across UTC midnight');
  ok(window.eval("orderCreatedDate({created_at:'invalid'})") === 'Not recorded', 'invalid creation dates are not guessed');
  ok(window.eval("orderCreatedDate({})") === 'Not recorded', 'missing creation dates are not guessed');
  const refRow = window.document.createElement('tbody');
  refRow.innerHTML = window.eval(`orderRow(${JSON.stringify(order({ref: 'OC/26-27/254', created_at: '2026-12-17T10:00:00Z'}))})`);
  const orderCell = refRow.querySelector('[data-label="Order"]');
  ok(orderCell.textContent.indexOf('OC/26-27/254') < orderCell.textContent.indexOf('ARS-2627-001') && orderCell.textContent.indexOf('ARS-2627-001') < orderCell.textContent.indexOf('17/Dec/2026'), 'added date follows the reference and CRM order number');
  const missingRow = window.document.createElement('tbody');
  missingRow.innerHTML = window.eval(`orderRow(${JSON.stringify(order({created_at: null}))})`);
  ok(missingRow.querySelector('[data-label="Order"] .sub-line').textContent.trim() === 'Date unavailable', 'missing creation dates do not show a made-up date');
  window.eval('S.lateStep = true');
  const delayed = window.document.createElement('div');
  delayed.innerHTML = window.eval('viewOrders()');
  ok(!!delayed.querySelector('.ob-active-filter [data-act="ord-late-step"]'), 'dashboard overdue filter is visible and clearable when active');
  ok(!delayed.querySelector('.ob-tool [data-act="ord-late-step"]'), 'active overdue filter stays out of the toolbar');
  window.eval('window.__savedRender = render; render = () => {}; ACTIONS["ord-late-step"]()');
  ok(window.eval('S.lateStep') === false, 'clear filter removes the dashboard overdue restriction');
  window.eval('S.lateStep = true; ACTIONS["orders-clear"]()');
  ok(window.eval('S.lateStep') === false, 'show everything also clears the dashboard overdue restriction');
  window.eval("S.rag = 'RED'; S.stage = '1'");
  const narrowed = window.document.createElement('div');
  narrowed.innerHTML = window.eval('viewOrders()');
  ok(!!narrowed.querySelector('.ob-active-filter [data-act="ord-clear-filter"][data-field="rag"]'), 'a timeline filter set from a card is visible with its Clear');
  ok(!!narrowed.querySelector('.ob-active-filter [data-act="ord-clear-filter"][data-field="stage"]'), 'and so is a stage filter');
  window.eval('window.__savedRender2 = render; render = () => {}; ACTIONS["ord-clear-filter"]({ dataset: { field: "rag" } });');
  ok(window.eval('S.rag') === 'all' && window.eval('S.stage') === '1', 'clearing the timeline keeps the stage');
  window.eval('ACTIONS["ord-clear-filter"]({ dataset: { field: "stage" } }); render = window.__savedRender2;');
  ok(window.eval('S.stage') === 'all', 'and clearing the stage restores every stage');
  window.eval('render = window.__savedRender');
}

console.log('\nsorting uses CRM creation time and respects existing filters');
{
  const fixtures = [
    order({ id: 'A-1', customer: 'Zulu Solar', created_at: '2025-01-01T00:00:00Z', po_date: '2027-01-01', due_date: null }),
    order({ id: 'A-3', customer: 'alpha Energy', created_at: '2026-02-01T00:00:00Z', po_date: '2020-01-01', due_date: '2026-02-15' }),
    order({ id: 'A-2', customer: 'Beta Power', created_at: '2026-02-01T00:00:00Z', due_date: '2026-01-15', status: 'closed' }),
    order({ id: 'A-4', customer: '', created_at: null, due_date: 'invalid' }),
  ];
  window.eval(`S.d.orders = ${JSON.stringify(fixtures)}; S.orderListSort = 'newest'; S.q = ''; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.lateStep = false;`);
  const ids = () => window.eval('filteredOrders().map((o) => o.id).join(",")');
  ok(ids() === 'A-3,A-2,A-1,A-4', 'newest uses creation time, not PO date, and missing times go last', ids());
  ok(window.eval('S.d.orders.map((o) => o.id).join(",")') === 'A-1,A-3,A-2,A-4', 'sorting does not mutate the shared snapshot');
  window.eval("S.orderListSort = 'oldest'");
  ok(ids() === 'A-1,A-2,A-3,A-4', 'oldest first has deterministic ties and missing times last', ids());
  window.eval("S.orderListSort = 'due'");
  ok(ids() === 'A-2,A-3,A-1,A-4', 'due date is soonest first with invalid and missing dates last', ids());
  window.eval("S.orderListSort = 'customer'");
  ok(ids() === 'A-3,A-2,A-1,A-4', 'customer sorting ignores case and leaves empty names last', ids());
  window.eval("S.q = 'power'; S.status = 'closed'; S.orderListSort = 'newest'");
  ok(ids() === 'A-2', 'search and status filters still work with sorting', ids());
  window.eval("S.q = ''; S.status = 'all'; S.orderListSort = 'newest'; S.d.orders.push(" + JSON.stringify(order({ id: 'A-5', created_at: '2026-03-01T00:00:00Z' })) + ")");
  ok(ids().startsWith('A-5,'), 'a newly added order rises to the top');
  window.eval("S.d.orders.find((o) => o.id === 'A-1').updated_at = '2028-01-01T00:00:00Z'");
  ok(ids().startsWith('A-5,'), 'editing an older order does not make it newest');
  const host = window.document.createElement('div');
  window.document.body.appendChild(host);
  window.__ordersHost = host;
  window.eval('window.__oldRender = render; render = () => patchHtml(window.__ordersHost, viewOrders())');
  window.eval('render()');
  const select = host.querySelector('#fSort');
  select.value = 'oldest';
  select.dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(window.eval('S.orderListSort') === 'oldest' && host.querySelector('#fSort').value === 'oldest', 'the sorting control updates the live view');
  ok(/A-1/.test(host.querySelector('tbody tr').textContent), 'the painted rows actually reorder');
  window.eval('render = window.__oldRender');
  host.remove();
}

console.log('\nWith whom reads the TL pool even on a stale snapshot head');
{
  window.eval("S.q = ''; S.status = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-9', live: { rag: 'AMBER', stage: 'Drawing Approval', dept: 'Design', stageNo: 2, progress: 25, daysLeft: -1, bufferDays: 6, forecastDispatch: '2027-01-05', plan: {}, head: 'Om Tale \u00b7 Pooja Jadhav' } })) + "]");
  const stall = window.document.createElement('div');
  stall.innerHTML = window.eval('viewOrders()');
  const cell = stall.querySelector('td[data-label="Held by"]');
  ok(!!cell && /Design TL/.test(cell.textContent), 'Drawing Approval reads Design TL, not a stale snapshot name', cell ? cell.textContent.trim() : '');
  ok(!!cell && !/Om Tale/.test(cell.textContent), 'and the stale names are gone');
}

console.log('\nweight reads in kilos under a tonne');
{
  window.eval("S.d.orders = [" + JSON.stringify(order({ id: 'A-10', mt: 0.25 })) + "]");
  const wbox = window.document.createElement('div');
  wbox.innerHTML = window.eval('viewOrders()');
  const wcell = wbox.querySelector('td[data-label="Weight"]');
  ok(!!wcell && /250/.test(wcell.textContent) && /kg/.test((wcell.querySelector('.unit') || {}).textContent || ''),
    'a quarter-tonne order reads 250 with kg under it', wcell ? wcell.textContent.trim() : '');
}

console.log('\nthe book fits its card, with three columns centred');
{
  ok(/\.order-book \.table-wrap table \{ table-layout: fixed/.test(css), 'the table takes the card width in fixed columns');
  ok(/td\[data-label="Held by"\][^{]*\{ text-align: center/.test(css), 'Held by reads centred under its heading');
  ok(/td\[data-label="Expected dispatch"\][^{]*\{ text-align: center/.test(css), 'the expected dates sit centred under their heading');
  ok(/td\[data-label="Confirmed date"\][^{]*\{ text-align: center/.test(css), 'and the confirmed dates sit centred too');
  ok(/th:nth-child\(10\)[^{]*\{ text-align: center/.test(css), 'and Status heading centres over its pills like the rest');
  ok(/\.card\.flush\.order-book > \.table-wrap th \{ position: static/.test(css), 'and the header cells sit static, stretched to their row, so the divider runs straight');
  ok(/td\.pick, th\.pick \{ display: table-cell/.test(css), 'and the checkbox column cells stay table cells instead of lifting out of the row');
  ok(/\.ob-approve \{[^}]*margin-left: 8px/.test(css), 'and final approval keeps its distance from the pill beside it');
}

console.log('\noverdue production is one pill, not two');
{
  window.eval("S.d.today = '2026-12-18'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-11', live: { rag: 'RED', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: -17, bufferDays: -2, forecastDispatch: '2027-01-03', plan: { pf: '2026-12-01' } } })) + "]");
  const stall = window.document.createElement('div');
  stall.innerHTML = window.eval('viewOrders()');
  const cell = stall.querySelector('td[data-label="Status"]');
  ok(!!cell && /Production late \u00b7 17d/.test(cell.textContent), 'the one pill names Production, with its days', cell ? cell.textContent.trim() : '');
  ok(!!cell && cell.querySelectorAll('.badge').length === 1 && !/Will miss due date/.test(cell.textContent), 'and no second strip sits beside it');
}


console.log('\nproduction late paints the bar red even when the rag is only amber');
{
  window.eval("S.d.today = '2026-12-18'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-14', live: { rag: 'AMBER', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: -17, daysOverdue: 17, stageDue: '2026-12-01', bufferDays: 9, forecastDispatch: '2027-01-03', plan: { pf: '2026-12-01' } } })) + "]");
  const box = window.document.createElement('div');
  box.innerHTML = window.eval('viewOrders()');
  const row = box.querySelector('tbody tr');
  const pill = row ? row.querySelector('[data-label="Status"] .badge') : null;
  ok(!!pill && pill.classList.contains('red') && /Production late/.test(pill.textContent), 'the pill is red', pill ? pill.textContent.trim() : '');
  ok(!!row && !!row.querySelector('.prog .bar.red'), 'and the bar wears the same red, not the rag amber');
}

console.log('\nthe expected chip carries the colour, the date stays plain');
{
  // Production 8 days past plan, forecast still in the future: the chip
  // must warn in red, matching the pill - not promise calmly. The date
  // above it stays plain black; only the chip takes the colour.
  window.eval("S.d.today = '2027-01-01'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-16', live: { rag: 'AMBER', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: -8, daysOverdue: 8, stageDue: '2026-12-24', bufferDays: 2, forecastDispatch: '2027-01-03', plan: { pf: '2026-12-24', dsp: '2026-12-26' } } })) + "]");
  const box = window.document.createElement('div');
  box.innerHTML = window.eval('viewOrders()');
  const cell = box.querySelector('[data-label="Expected dispatch"]');
  ok(!!cell && !cell.querySelector('.ob-fc') && /03 Jan 27/.test(cell.textContent), 'the date itself stays plain while production is past plan', cell ? cell.textContent.trim() : '');
  const chip = cell ? cell.querySelector('.dleft') : null;
  ok(!!chip && chip.classList.contains('late') && /expected in 2d/.test(chip.textContent), 'and its chip warns in the same red instead of calm grey', chip ? chip.textContent.trim() : '');
}

console.log('\na healthy row still warns yellow as dispatch comes near');
{
  // Nothing wrong anywhere - but the dispatch is two days out, so the chip
  // wears amber and asks for the eye. (That red still outranks nearness is
  // the production-late block above: expected in 2d there stayed red.)
  window.eval("S.d.today = '2027-01-01'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-19', due_date: '2027-01-20', live: { rag: 'GREEN', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: 2, daysOverdue: 0, bufferDays: 14, forecastDispatch: '2027-01-03', plan: { pf: '2027-01-05' } } })) + "]");
  const box = window.document.createElement('div');
  box.innerHTML = window.eval('viewOrders()');
  const near = box.querySelector('[data-label="Expected dispatch"] .dleft');
  ok(!!near && near.classList.contains('today') && /expected in 2d/.test(near.textContent), 'two days out on a healthy row, the chip is yellow', near ? near.textContent.trim() : '');
  // The same healthy row five days out stays plain - nearness, not a
  // permanent tint.
  window.eval("S.d.orders = [" + JSON.stringify(order({ id: 'A-19', due_date: '2027-01-20', live: { rag: 'GREEN', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: 5, daysOverdue: 0, bufferDays: 14, forecastDispatch: '2027-01-06', plan: { pf: '2027-01-08' } } })) + "]");
  box.innerHTML = window.eval('viewOrders()');
  const far = box.querySelector('[data-label="Expected dispatch"] .dleft');
  ok(!!far && !far.classList.contains('today') && !far.classList.contains('late') && /expected in 5d/.test(far.textContent), 'five days out it stays plain', far ? far.textContent.trim() : '');
}

console.log('\nproduction late only once production is actually reached');
{
  // The screenshot row: Material Procurement still pending while the plan's
  // production finish slipped 36 days ago and the forecast sits past the
  // due date. The pill must not call that "Production late" - production
  // has not even begun; the order is stuck on Material.
  window.eval("S.d.today = '2027-01-01'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-17', due_date: '2026-12-31', live: { rag: 'RED', stage: 'Material Procurement', dept: 'Purchase', stageNo: 3, progress: 38, daysLeft: -36, daysOverdue: 36, bufferDays: -10, forecastDispatch: '2027-01-10', plan: { mat: '2026-11-26', pf: '2026-11-26' } } })) + "]");
  const box = window.document.createElement('div');
  box.innerHTML = window.eval('viewOrders()');
  const pill = box.querySelector('[data-label="Status"] .badge');
  ok(!!pill && /Will miss due date/.test(pill.textContent) && !/Production late/.test(pill.textContent), 'stuck on Material past its due date, the pill says the due date will be missed - not production late', pill ? pill.textContent.trim() : '');
  const cell = box.querySelector('[data-label="Expected dispatch"]');
  const chip = cell ? cell.querySelector('.dleft') : null;
  ok(!!chip && chip.classList.contains('late') && /expected in 9d/.test(chip.textContent), 'and the chip counts down to the forecast in red', chip ? chip.textContent.trim() : '');
  ok(!!cell && !cell.querySelector('.ob-fc'), 'while the date itself stays plain');
  // Same stuck stage, forecast still inside the due date: the amber pill
  // names Material, the stage the order is actually waiting on.
  window.eval("S.d.orders = [" + JSON.stringify(order({ id: 'A-18', due_date: '2027-01-20', live: { rag: 'AMBER', stage: 'Material Procurement', dept: 'Purchase', stageNo: 3, progress: 38, daysLeft: -5, daysOverdue: 5, bufferDays: 14, forecastDispatch: '2027-01-06', plan: { mat: '2026-12-27', pf: '2026-12-30' } } })) + "]");
  box.innerHTML = window.eval('viewOrders()');
  const pill2 = box.querySelector('[data-label="Status"] .badge');
  ok(!!pill2 && pill2.classList.contains('amber') && /Material late \u00b7 5d/.test(pill2.textContent), 'inside the due date it stays the amber Material pill', pill2 ? pill2.textContent.trim() : '');
}

console.log('\norder cell: our id on its own line, added date under it');
{
  const refRow = window.document.createElement('tbody');
  refRow.innerHTML = window.eval(`orderRow(${JSON.stringify(order({ id: 'ARS-2627-099', ref: 'OC/26-27/099' }))})`);
  const subs = [...refRow.querySelectorAll('[data-label="Order"] .sub-line')].map((s) => s.textContent.trim());
  ok(subs.length === 2 && subs[0] === 'ARS-2627-099' && subs[1] === '02/Dec/2026', 'vendor number on top, our id, then the added date - each on its own line', subs.join(' | '));
}

console.log('\na bracketed place in a customer name travels together');
{
  const refRow = window.document.createElement('tbody');
  refRow.innerHTML = window.eval(`orderRow(${JSON.stringify(order({ customer: 'RS Power Systems Private Limited (Pune)' }))})`);
  const br = refRow.querySelector('.cust-br');
  ok(!!br && br.textContent === '(Pune)', 'the bracketed part is wrapped whole so a wrap cannot split it', br ? br.textContent : 'missing');
}

console.log('\namber says where it is stuck and why it is at risk');
{
  window.eval("S.d.today = '2026-12-18'; S.status = 'all'; S.rag = 'all'; S.stage = 'all'; S.d.orders = [" + JSON.stringify(order({ id: 'A-12', live: { rag: 'AMBER', stage: 'Material Procurement', dept: 'Purchase', stageNo: 3, progress: 38, daysLeft: 6, daysOverdue: 5, stageDue: '2026-12-13', bufferDays: 4, forecastDispatch: '2026-12-24', plan: { mat: '2026-12-13', pf: '2027-01-02' } } })) + "]");
  const box = window.document.createElement('div');
  box.innerHTML = window.eval('viewOrders()');
  const cell = box.querySelector('td[data-label="Status"]');
  ok(!!cell && /Material late \u00b7 5d/.test(cell.textContent), 'the amber pill names the stage it is stuck on, and since when', cell ? cell.textContent.trim() : '');
  ok(!!cell && !!cell.querySelector('.badge.amber') && !!cell.querySelector('.ob-info'), 'and it stays amber, under the reds, with the detail icon');
  ok(!!cell && /Material Procurement was planned to finish 13 Dec 26/.test(cell.querySelector('.badge').getAttribute('title') || ''), 'and the full name with its planned date rides in the tooltip');
  const chip = box.querySelector('[data-label="Expected dispatch"] .dleft');
  ok(!!chip && /expected in 6d/.test(chip.textContent), 'expected dispatch counts down to its own date', chip ? chip.textContent.trim() : '');
  ok(!!chip && chip.classList.contains('today'), 'and its chip wears amber while the stage is past plan', chip ? chip.textContent.trim() : '');
  // As the snapshot actually sends it: stageDue stripped on the wire.
  window.eval("S.d.orders = [" + JSON.stringify(order({ id: 'A-15', live: { rag: 'AMBER', stage: 'Material Procurement', dept: 'Purchase', stageNo: 3, progress: 38, daysLeft: 6, daysOverdue: 5, bufferDays: 4, forecastDispatch: '2026-12-24', plan: { mat: '2026-12-13', pf: '2027-01-02' } } })) + "]");
  box.innerHTML = window.eval('viewOrders()');
  const stripped = box.querySelector('[data-label="Status"] .badge');
  ok(!!stripped && /Material Procurement was planned to finish 13 Dec 26/.test(stripped.getAttribute('title') || ''), 'with no stageDue on the wire the tooltip rebuilds the date from the plan', stripped ? stripped.getAttribute('title') : 'no pill');
  window.eval("S.d.orders = [" + JSON.stringify(order({ id: 'A-13', live: { rag: 'AMBER', stage: 'Production', dept: 'Production', stageNo: 4, progress: 50, daysLeft: 9, daysOverdue: 0, stageDue: '2026-12-27', bufferDays: 2, forecastDispatch: '2026-12-27', plan: { pf: '2026-12-27' } } })) + "]");
  box.innerHTML = window.eval('viewOrders()');
  const tight = box.querySelector('td[data-label="Status"]');
  ok(!!tight && /Due date tight/.test(tight.textContent) && !!tight.querySelector('.ob-info'), 'a thin buffer says so instead of a bare At risk', tight ? tight.textContent.trim() : '');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
