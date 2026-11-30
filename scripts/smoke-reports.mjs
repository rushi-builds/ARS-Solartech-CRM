/**
 * Reports - the paper that leaves the building.
 *
 * A dashboard is read on a screen by whoever is signed in. A report is read by
 * a customer, a transporter or the CA, on paper, with no app around it. So the
 * checks here are about the document, not the view: the lockup, a document
 * number that two copies can be told apart by, one section per page, totals that
 * are the sum of the rows above them, and nothing on the sheet that only exists
 * on a screen.
 *
 * The one thing a screenshot cannot prove is that the paper is *true* - that a
 * pending lorry is marked pending rather than printed as if it had gone, and
 * that a failed inspection is on the sheet in words. That is most of what is
 * checked below.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="view" class="view"></div><div id="toast"></div></body></html>', {
  url: 'https://crm.test/#/reports',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
const { window } = dom;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.print = () => { window.__prints = (window.__prints || 0) + 1; };
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); fails.push(label); }
};

const stages = [
  { key: 'sal', no: 0, label: 'Order handed over', dept: 'Sales' },
  { key: 'des', no: 1, label: 'Design & BOM', dept: 'Design' },
  { key: 'mat', no: 3, label: 'Material procurement', dept: 'Purchase' },
  { key: 'qc', no: 5, label: 'QC inspection', dept: 'QC' },
];
const orders = [
  {
    id: 'ARS-2627-001', customer: 'Bosch Solar', project: 'Pune plant roof', mt: 42, kwp: 240,
    structure_type: 'GI', po_date: '2026-11-01', conf_date: '2026-11-02', due_date: '2026-12-10',
    priority: 'High', sales_owner: 'Ravi', status: 'open', remarks: 'Trial fit at bay 2',
    a: { sal: '2026-11-02', des: '2026-11-08' }, asg: {}, verif: {},
    live: { stage: 'Material procurement', rag: 'AMBER', progress: 50, plan: { des: '2026-11-06' } },
    qc: { n: 12, fails: 2, failed: ['weld_quality'], by: 'Ketan', at: '2026-11-19' },
  },
  {
    id: 'ARS-2627-002', customer: 'GreenGrid Energy', project: 'Nashik shed', mt: 18, kwp: 120,
    structure_type: 'Rail', po_date: '2026-11-10', conf_date: '2026-11-12', due_date: '2026-12-20',
    priority: 'Medium', sales_owner: 'Amol', status: 'open',
    a: {}, asg: {}, verif: {}, live: { stage: 'Design & BOM', rag: 'RED', progress: 12, plan: {} },
    qc: null,
  },
];
const dispatches = [
  { id: 'd1', order_id: 'ARS-2627-001', batch: 'B-1', qty: 21, pdate: '2026-11-18', adate: '2026-11-19',
    vehicle: 'MH12 AB 1234', transporter: 'VRL Logistics', invoice: 'INV-2291', eway: '3311 4477 8820', lr: 'VRL-90021' },
  { id: 'd2', order_id: 'ARS-2627-002', batch: 'B-2', qty: 9, pdate: '2026-11-25', adate: null,
    vehicle: 'MH14 CD 5678', transporter: 'Gati', invoice: '', eway: '', lr: '' },
];

const fixture = (over = {}) => `(() => {
  cap = () => true;
  S.d = {
    me: { sub: 'u1', name: 'Ravi Kumar', role: 'owner' },
    today: '2026-11-21',
    meta: { stages: ${JSON.stringify(stages)} },
    orders: ${JSON.stringify(orders)},
    dispatches: ${JSON.stringify(dispatches)},
    settings: {}, users: [], deptPeople: [], notifications: [], alerts: [], accessRequests: [],
    dashboard: { kpis: {}, attention: [], byStage: [], capacity: [] },
    ...${JSON.stringify(over)},
  };
  return true;
})()`;

const box = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};
const flat = (el) => el.textContent.replace(/\s+/g, ' ').trim();

/* Late-binding hooks (cap, render, toast…), so the fixture can replace them. */
window.eval(fixture());

const report = (kind) => {
  window.eval(fixture());
  window.eval(`S.report = { kind: ${JSON.stringify(kind)}, id: '' };`);
  return box(window.eval('viewReport()'));
};

console.log('\nthe reports page: one tab for the orders, one for the whole book');
{
  window.eval(fixture());
  const hub = box(window.eval('viewReports()'));
  const tabs = [...hub.querySelectorAll('.set-tab')];
  ok(tabs.length === 2, 'the page is two tabs, not a wall of registers', String(tabs.length));
  const labels = tabs.map((t) => t.textContent.replace(/\s+/g, ' ').trim());
  ok(/All orders/.test(labels[0]) && /Whole book/.test(labels[1]), 'All orders first, the whole book second',
    labels.join(' | '));
  ok(tabs[0].classList.contains('on') && tabs[0].getAttribute('aria-selected') === 'true',
    'and the orders tab is the one you land on');
  ok(/2/.test(tabs[0].textContent), 'the orders tab says how many there are', labels[0]);

  // All orders: the list itself, searchable, no registers stacked underneath it.
  ok(!!hub.querySelector('[data-rep-search]'), 'a box to find an order by name or number');
  const rows = [...hub.querySelectorAll('.rep-pick-row')];
  ok(rows.length === 2, 'a row per order on the book, all of them - not the first two dozen',
    String(rows.length));
  ok(rows.every((r) => r.tagName === 'BUTTON' && r.dataset.act === 'rep-select'),
    'each row is a pick, not a third copy of the Orders screen');
  ok(rows.some((r) => /Bosch Solar/.test(r.textContent || '')), 'with the customer and the project on it');
  ok(!hub.querySelector('.rep-doc'), 'and no register rows on this tab - that is the other tab',
    String(hub.querySelectorAll('.rep-doc').length));

  // Pick one, and the page asks what to take out of it.
  window.eval("S.repSel = 'ARS-2627-001'");
  const picked = box(window.eval('viewReports()'));
  const sel = picked.querySelector('.rep-sel');
  ok(!!sel, 'picking an order opens its strip');
  ok(/ARS-2627-001/.test(sel.textContent || '') && /Bosch Solar/.test(sel.textContent || ''),
    'which says which order it is', sel.textContent.replace(/\s+/g, ' ').slice(0, 80));
  const acts = [...sel.querySelectorAll('.rep-sel-acts a, .rep-sel-acts button')]
    .map((a) => a.textContent.replace(/\s+/g, ' ').trim());
  ok(acts.some((a) => /Full report/.test(a)), 'Full report is one of the answers', acts.join(' | '));
  ok(acts.some((a) => /Download PDF/.test(a)), 'so is the PDF to send');
  ok(acts.some((a) => /History/.test(a)), 'and History - the audit trail for this order', acts.join(' | '));
  ok(sel.querySelector('.rep-sel-acts a')?.getAttribute('href') === '#/report/order/ARS-2627-001',
    'the report opens that order, not the register');
  ok(/ARS\/INV|INV-/.test(sel.textContent || '') || /No lorry has gone out/.test(sel.textContent || ''),
    'and the invoices that exist are named one by one', sel.textContent.replace(/\s+/g, ' ').slice(-90));
  ok(picked.querySelectorAll('.rep-pick-row.on').length === 1, 'the picked row says it is picked');

  // Typing narrows the list in place, without repainting the page.
  window.eval("S.repPick = 'nashik'");
  const narrowed = box(window.eval('repPickRows()'));
  ok(narrowed.querySelectorAll('.rep-pick-row').length === 1,
    'the box narrows the list to the match - by project name, not just the number',
    String(narrowed.querySelectorAll('.rep-pick-row').length));
  window.eval("S.repPick = 'nothing-like-this'");
  ok(/Nothing matches/.test(flat(box(window.eval('repPickRows()')))),
    'and says so when nothing matches');
  window.eval("S.repPick = ''");

  // The other tab: the registers that cover everything.
  window.eval("S.repTab = 'book'");
  const book = box(window.eval('viewReports()'));
  const docs = [...book.querySelectorAll('.rep-doc')];
  ok(docs.length === 5, 'the whole book tab still offers the five registers', String(docs.length));
  const names = docs.map((d) => d.querySelector('b').textContent);
  ok(['Full report', 'Order register', 'Dispatch register', 'Invoice register', 'Inspection register']
    .every((n) => names.includes(n)), 'the five kinds an office asks for', names.join(' / '));
  ok(docs.every((d) => /^#\/report\//.test(d.getAttribute('href'))), 'each opening its own address');
  ok(docs.every((d) => !!d.querySelector('.rep-doc-count') && !!d.querySelector('.rep-go')),
    'every register row carries its count and its arrow in the same place');
  ok(/2 orders/.test(flat(book)) && /2 lorry loads/.test(flat(book)), 'with how much is on each',
    flat(book).slice(0, 120));
  ok(!book.querySelector('.rep-pick-row'), 'and the orders list is not repeated underneath it');
  ok(!/\.rep-tile/.test(readFileSync('public/styles.css', 'utf8')), 'the old tile grid is gone, not left behind');
  window.eval("S.repTab = 'orders'");
}

console.log('\none project\'s sheet can switch to another without going back');
{
  window.eval(fixture());
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-002' };");
  const sheet = box(window.eval('viewReport()'));
  const swap = sheet.querySelector('[data-report-order]');
  ok(!!swap, 'the order report carries a project switcher');
  const opts = [...swap.querySelectorAll('option')];
  ok(opts.length === 2, 'listing every project on the book', String(opts.length));
  ok(swap.value === 'ARS-2627-002', 'with the one being read already chosen', swap.value);
  ok(sheet.querySelector('.rep-switch') && /\.rep-switch/.test(readFileSync('public/styles.css', 'utf8')),
    'and it is styled, and marked no-print so it never lands on the paper');
  const back = sheet.querySelector('.rep-back');
  ok(!!back && back.getAttribute('href') === '#/reports', 'the bar has a Back that goes to the reports page');
  ok(/\bBack\b/.test(back.textContent || ''), 'and it says Back in words, not an arrow alone');
  const css = readFileSync('public/styles.css', 'utf8');
  const bar = sheet.querySelector('.rep-bar');
  ok(!!bar.querySelector('.rep-back') && !!bar.querySelector('.rep-bar-mid') && !!bar.querySelector('.rep-bar-actions'),
    "the bar is three groups: back, the sheet's own control, the action");
  ok(!/\.rep-bar \.hint \{/.test(css), 'the paragraph that used to wrap across the bar is gone');
  ok(/\.rep-switch select \{ flex: 1 1 auto; min-width: 0;/.test(css),
    'and the project select is allowed to fill its space instead of clipping a name');
}

console.log('\nevery sheet: the lockup, a number, and a minute');
for (const kind of ['full', 'orders', 'dispatch', 'invoices', 'qc']) {
  const doc = report(kind);
  const text = flat(doc);
  ok(!!doc.querySelector('.rep-logo[src="/ars-logo-full.png"]'), `${kind}: the ARS lockup is on it`);
  ok(/ARS\/RPT\/[A-Z]+\/2026-11-21/.test(text), `${kind}: and a document number nobody has to guess`);
  ok(/As on\s*21 November 2026/.test(text), `${kind}: the day it speaks for`);
  // No person's name on a register. It is produced by the system from the
  // register, not written by whoever pressed Print - and a name there reads as
  // an author who may never have opened it.
  ok(!/Prepared by/i.test(text), `${kind}: no person is named as having prepared it`);
  ok(!/Ravi Kumar/.test(text), `${kind}: not even the person who is signed in`);
  ok(/Generated by ARS CRM ·/.test(text), `${kind}: the foot says the system and the minute`);
  // The minute it was made is the real clock, not the snapshot's day: two
  // copies printed an hour apart have to be tellable apart. It lives in the
  // foot, attributed to the system - not to whoever pressed Print.
  ok(/Generated by ARS CRM · \d{1,2} [A-Z][a-z]+ \d{4}, \d{1,2}:\d{2} (am|pm)/.test(text),
    `${kind}: and the minute it was made, attributed to the system`, (text.match(/Generated[^|]{0,44}/) || [''])[0]);
  ok(/ARS Solartech · All Renewable Solutions/.test(text), `${kind}: the foot repeats the company`);
  ok(!!doc.querySelector('[data-act="report-print"]'), `${kind}: a way to keep a copy`);
}

console.log('\ndownloading it hands the page to the browser');
{
  window.eval(fixture());
  window.eval(`S.report = { kind: 'orders', id: '' };`);
  window.eval(`document.querySelector('#view').innerHTML = viewReport();`);
  const btn = window.document.querySelector('[data-act="report-print"]');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  ok(window.__prints === 1, 'the print dialog is what turns it into a PDF - one click, no second screen');
}

console.log('\nthe order register adds up');
{
  const doc = report('orders');
  const rows = [...doc.querySelectorAll('.rep-table tbody tr')];
  ok(rows.length === 2, 'one row per order', String(rows.length));
  const foot = flat(doc.querySelector('.rep-table tfoot'));
  ok(/2 orders/.test(foot), 'the total row counts them', foot);
  ok(/60/.test(foot), 'and sums the tonnes (42 \+ 18)', foot);
  ok(/2 open/.test(foot) && /1 late/.test(foot), 'splitting open from late', foot);
  ok(/Material procurement/.test(flat(rows[0])), 'each row says who is holding it now');
  ok(/At risk/.test(flat(rows[0])) && /Late/.test(flat(rows[1])), 'and its status in words, not only colour');
}

console.log('\nthe dispatch register does not pretend a lorry has gone');
{
  const doc = report('dispatch');
  const rows = [...doc.querySelectorAll('.rep-table tbody tr')];
  ok(rows.length === 2, 'one row per lorry load', String(rows.length));
  const pending = flat(rows.find((r) => /B-2/.test(flat(r))));
  ok(/pending/.test(pending), 'a load with no actual date is marked pending', pending);
  ok(/planned/.test(pending), 'and says the date it was planned for');
  const sent = flat(rows.find((r) => /B-1/.test(flat(r))));
  ok(/INV-2291/.test(sent) && /E-way 3311/.test(sent) && /LR VRL-90021/.test(sent),
    'the load that went carries its invoice, e-way bill and LR', sent);
  ok(/no papers yet/.test(pending), 'and one with no paperwork says so instead of printing a blank');
  ok(/30/.test(flat(doc.querySelector('.rep-table tfoot'))), 'the total is every tonne on the sheet');
  // Newest first: a register is read from the top.
  ok(/B-2/.test(flat(rows[0])), 'the newest lorry is at the top');
}

console.log('\nthe invoice register only lists invoices');
{
  const doc = report('invoices');
  const rows = [...doc.querySelectorAll('.rep-table tbody tr')];
  ok(rows.length === 1, 'a load with no invoice number is not an invoice', String(rows.length));
  ok(/INV-2291/.test(flat(rows[0])) && /Bosch Solar/.test(flat(rows[0])), 'the one that exists has its customer');
  ok(/1 invoice/.test(flat(doc.querySelector('.rep-table tfoot'))), 'and the count says one');
}

console.log('\nthe inspection register says what failed, and for which order');
{
  const doc = report('qc');
  const rows = [...doc.querySelectorAll('.rep-table tbody tr')];
  ok(rows.length === 1, 'only orders with a sheet on them', String(rows.length));
  const text = flat(rows[0]);
  ok(/12/.test(text) && /2 failed/.test(text), 'twelve lines checked, two failed', text);
  ok(/Ketan/.test(text), 'and who checked it');
  ok(/held/.test(flat(doc.querySelector('.rep-table tfoot'))), 'the total says the order is held');
  const empty = (() => {
    window.eval(fixture({ orders: [] }));
    window.eval(`S.report = { kind: 'qc', id: '' };`);
    return box(window.eval('viewReport()'));
  })();
  ok(/No inspection sheet has been filled in yet/.test(flat(empty)), 'an empty register says so in words');
}

console.log('\nthe full report is every register, each on its own page');
{
  const doc = report('full');
  const heads = [...doc.querySelectorAll('.rep-sec-head h2')].map((h) => h.textContent);
  const bare = heads.map((h) => h.replace(/^\d{2}\s*/, ''));
  ok(bare.join('|') === 'Summary|Order book|Dispatch register|Invoice register|Inspection register',
    'five sections, in the order an office reads them', heads.join(' / '));
  ok(heads.every((h) => /^\d{2}\s/.test(h)), 'each one numbered, so "see section 3" lands somewhere', heads[0]);
  const toc = [...doc.querySelectorAll('.rep-cover-toc li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
  ok(toc.length === 5 && /^01 Summary/.test(toc[0]), 'the cover lists them with the same numbers', toc.join(' / ').slice(0, 120));
  ok(!!doc.querySelector('.rep-cover'), 'the full report opens with a cover, not a table');
  ok(/orders on the book/.test(flat(doc.querySelector('.rep-cover-band'))),
    'carrying the four figures that decide whether anyone reads on');
  ok(/Confidential/.test(flat(doc.querySelector('.rep-cover'))), 'and a plain line about who it is for');
  ok(/By customer/.test(flat(doc)), 'the summary breaks the book down by customer');
  ok(/60/.test(flat(doc)) && /30/.test(flat(doc)), 'booked against despatched, separately');
  ok(/ARS\/RPT\/FULL\/2026-11-21/.test(flat(doc)), 'one document number for the whole thing');
}

console.log("\none order's own file");
{
  window.eval(fixture());
  window.eval(`S.report = { kind: 'order', id: 'ARS-2627-001' };`);
  const doc = box(window.eval('viewReport()'));
  const text = flat(doc);
  ok(/Order ARS-2627-001/.test(text), 'it names the order in the title');
  ok(/ARS\/ORD\/ARS-2627-001/.test(text), 'and the file carries the order number as its own document number');
  const heads = [...doc.querySelectorAll('.rep-sec-head h2')].map((h) => h.textContent);
  ok(heads.join('|') === 'Particulars|Value|Production stages|Dispatches|Inspection',
    'particulars, the value, the stages, the lorries and the inspection', heads.join(' / '));
  ok(/Trial fit at bay 2/.test(text), 'remarks are on it, not only in the app');
  ok(/21 MT sent/.test(text) && /21 MT to go/.test(text), 'what has gone and what is still to go', text.slice(0, 200));
  const stageRows = [...doc.querySelectorAll('.rep-sec')][2].querySelectorAll('tbody tr');
  ok(stageRows.length === 4, 'one line per stage', String(stageRows.length));
  ok(/late/.test(flat(stageRows[1])), 'a stage done after its planned date says so', flat(stageRows[1]));
  ok(/pending/.test(flat(stageRows[2])), 'and a stage nobody has reached is pending, not blank');
  ok(doc.querySelectorAll('.rep-sign div').length === 3, 'three lines to sign, because it leaves the building');
  ok(/For ARS Solartech/.test(flat(doc.querySelector('.rep-sign'))), 'the first is the firm issuing it');
  ok(!/Ravi Kumar/.test(flat(doc)), 'and nobody\'s name is pre-printed as an author');

  window.eval(`S.report = { kind: 'order', id: 'NOPE-1' };`);
  ok(/is not on this workspace any more/.test(flat(box(window.eval('viewReport()')))),
    'an order that has been deleted does not print a blank sheet');
}

console.log('\nnothing on the paper was fetched');
{
  let calls = 0;
  const real = window.fetch;
  window.fetch = (...a) => { calls += 1; return real(...a); };
  window.eval(fixture());
  window.eval(`S.report = { kind: 'full', id: '' };`);
  window.eval('viewReport()');
  ok(calls === 0, 'the document is drawn from the snapshot already in hand', String(calls));
}

console.log('\nwhat is put on paper is escaped, like anywhere else');
{
  window.eval(fixture({ orders: [{ ...orders[0], customer: '<img src=x onerror=alert(1)>' }] }));
  window.eval(`S.report = { kind: 'orders', id: '' };`);
  const doc = box(window.eval('viewReport()'));
  ok(!doc.querySelector('img[src="x"]'), 'a customer name cannot inject markup into a report');
  ok(/&lt;img|&lt;IMG/.test(doc.innerHTML) || /onerror/.test(flat(doc)), 'it is printed as text');
}

console.log('\nthe links in, and the shape of the paper');
{
  const html = readFileSync('public/index.html', 'utf8');
  const ordersView = readFileSync('public/app.js', 'utf8');
  ok(/#\/report\/orders/.test(ordersView), 'the order book links straight to its register');
  ok(/#\/report\/dispatch/.test(ordersView), 'the dispatch log links to its own');
  ok(/#\/report\/order\//.test(ordersView), "and an order's drawer links to that order's file");
  ok(!/data-act=\\"print\\"[^>]*Print this list/.test(ordersView),
    'printing the raw table is gone: the register is the paper now');
  ok(/'reports': \{ title/.test(html) || /reports: \{ title/.test(ordersView), 'Reports is a place in the app, not a hidden address');

  ok(/@page \{ size: A4/.test(css), 'the paper is A4');
  ok(/\.rep-sec \+ \.rep-sec \{[^}]*break-before: page/.test(css), 'each section starts a new page');
  ok(/\.rep-table thead \{ display: table-header-group; \}/.test(css), 'a table that runs over keeps its header');
  ok(/\.rep-bar, \.rep-hub[^{]*\{ display: none !important/.test(css), 'the screen chrome is not printed');
  ok(/\.rep-table td \{[\s\S]{0,260}color: #14161a/.test(css), 'ink is stated, not inherited from the dark theme');
  ok(/body\[data-view="report"\]/.test(css), 'the report page drops its app padding when printed');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
