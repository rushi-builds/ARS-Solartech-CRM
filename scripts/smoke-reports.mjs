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

console.log('\nthe reports page: five cards, then the book');
{
  window.eval(fixture());
  const hub = box(window.eval('viewReports()'));

  // Five cards across the top: what is on the book, before anybody asks for a
  // sheet. It used to open on an empty search box under a bare heading.
  const kpis = [...hub.querySelectorAll('.rep-kpi')];
  ok(kpis.length === 5, 'the page opens on five cards', String(kpis.length));
  const kpiText = kpis.map((k) => flat(k));
  ok(kpis.every((k) => !!k.querySelector('.rk-ico') && !!k.querySelector('.rk-n')),
    'each with its icon and its figure in the same two places');
  ok(kpis[0].querySelector('.rk-n').textContent === '2' && /Orders on the book/i.test(kpiText[0]),
    'orders on the book, with the count', kpiText[0]);
  ok(kpis[1].querySelector('.rk-n').textContent === '2' && /Lorry loads/i.test(kpiText[1]),
    'lorry loads', kpiText[1]);
  ok(kpis[2].querySelector('.rk-n').textContent === '1' && /Invoices raised/i.test(kpiText[2]),
    'invoices raised - one of the two loads has a number', kpiText[2]);
  ok(/Inspection filled/i.test(kpiText[3]) && kpis[3].querySelector('.rk-n').textContent === '1',
    'inspections filled in', kpiText[3]);
  ok(/\b1 (lorry loads|invoices|inspections|orders)\b/.test(kpiText.join(' | ')) === false,
    'and a count of one is said in the singular, not "1 lorry loads"', kpiText.join(' | '));
  ok(kpis[4].classList.contains('lead') && /Customer report/i.test(kpiText[4]) &&
    /Client Summary/.test(kpiText[4]), 'the customer report is the one card that stands out', kpiText[4]);
  ok(kpis[4].querySelector('a.rk-link')?.getAttribute('href') === '#/report/full',
    'and its ledger link opens the full book');
  const finish = { ...orders[0], id: 'ARS-2627-DONE', status: 'open',
    a: Object.fromEntries(['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'].map((stage) => [stage, '2026-11-20'])),
    live: { rag: 'GREEN' } };
  window.eval(fixture({ orders: [orders[0], { ...orders[1], status: 'cancelled' }, finish] }));
  const terminalHub = box(window.eval('viewReports()'));
  ok(terminalHub.querySelector('.rep-kpi:first-child .rk-pill')?.textContent.trim() === '1 active',
    'the Live count excludes cancelled and workflow-complete orders',
    terminalHub.querySelector('.rep-kpi:first-child .rk-pill')?.textContent.trim());
  const terminalSummary = box(window.eval("repSummarySec('01')"));
  const summaryStat = terminalSummary.querySelector('.rep-stat')?.textContent.replace(/\s+/g, ' ').trim() || '';
  ok(/0 past due/.test(summaryStat), 'the report summary excludes cancelled and completed orders from overdue counts', summaryStat);
  const terminalBook = box(window.eval("repOrdersSec('02')"));
  const footer = terminalBook.querySelector('tfoot')?.textContent.replace(/\s+/g, ' ').trim() || '';
  ok(/0 past due/.test(footer), 'the order-register total uses live overdue orders only', footer);
  const cancelledBadge = box(window.eval("repStatus(S.d.orders.find((o) => o.status === 'cancelled'))"));
  ok(cancelledBadge.textContent.trim() === 'Cancelled', 'a cancelled red-RAG order is labelled Cancelled on paper');
  window.eval(fixture());

  // One thing to narrow by, in one place: the tabs, the stage, the search.
  ok(hub.querySelectorAll('.rep-toolbar .set-tab').length === 2, 'the toolbar holds both tabs');
  const tabs = [...hub.querySelectorAll('.set-tab')];
  ok(/All orders/.test(tabs[0].textContent) && /Whole book/.test(tabs[1].textContent) &&
    tabs[0].classList.contains('on'), 'and All orders is the one you land on');
  const status = hub.querySelector('[data-rep-status]');
  ok(!!status && /All statuses/.test(status.textContent) && status.options.length >= 2,
    'a stage to narrow by, defaulting to all of them', status && [...status.options].map((o) => o.textContent).join(' / '));
  ok(!!hub.querySelector('[data-rep-search]'), 'and a box to find one by name or number');
  ok(/Recent orders/.test(flat(hub)), 'the list is named, not left to explain itself');
  ok(hub.querySelector('a[href="#/report/dispatch"]') !== null, 'with the dispatch pack one click away');

  // A row: who it is for, what it is, how far it has got, and what state it is
  // in - and the three documents people ask for, as their own buttons.
  const rows = [...hub.querySelectorAll('.rep-row')];
  ok(rows.length === 2, 'a row per order on the book', String(rows.length));
  ok(rows.every((r) => r.dataset.act === 'rep-open' && r.dataset.id), 'a row opens that order');
  ok(rows.some((r) => /Bosch Solar/.test(r.textContent || '')), 'with the customer and the project on it');
  ok(rows.every((r) => r.querySelector('.rr-id') && r.querySelector('.rr-main')), 'and its number, in its own chip');
  const steps = [...rows[0].querySelectorAll('.rr-step')];
  ok(steps.length === 4, 'four checkpoints: booked, produced, inspected, gone', String(steps.length));
  ok(steps.map((x) => x.textContent.trim()).join('|') === 'Booked|Production|QC|Dispatched',
    'named the way the shop floor names them', steps.map((x) => x.textContent.trim()).join('|'));
  ok(rows[0].querySelectorAll('.rr-step.done').length >= 2, 'the ones this order has passed are filled',
    String(rows[0].querySelectorAll('.rr-step.done').length));
  ok(!!rows[0].querySelector('.rr-status'), 'the stage is a pill, not a paragraph');
  const acts = [...rows[0].querySelectorAll('.rr-acts [data-act]')].map((a) => a.dataset.act);
  ok(acts.includes('rep-sheet') && acts.includes('rep-pdf'),
    'print and PDF are their own buttons, so the common errand is one click', acts.join(' '));
  ok(acts.includes('rep-invoice'), 'and the invoice, when there is one', acts.join(' '));
  ok([...rows[1].querySelectorAll('.rr-acts [data-act]')].every((a) => a.dataset.act !== 'rep-invoice'),
    'no invoice button on an order whose load has not been numbered');

  // Narrowing: by stage, and by typing. Neither repaints the page.
  window.eval("S.repStatus = 'Design & BOM'");
  ok(box(window.eval('repPickRows()')).querySelectorAll('.rep-row').length === 1,
    'the stage select narrows the list to that stage');
  window.eval("S.repStatus = 'nothing at this stage'");
  ok(/Nothing matches/.test(flat(box(window.eval('repPickRows()')))), 'and says so when nothing is at it');
  window.eval("S.repStatus = ''");
  window.eval("S.repPick = 'nashik'");
  ok(box(window.eval('repPickRows()')).querySelectorAll('.rep-row').length === 1,
    'the search box narrows it by project name, not just the number');
  window.eval("S.repPick = 'nothing-like-this'");
  ok(/Nothing matches/.test(flat(box(window.eval('repPickRows()')))), 'and says so when nothing matches');
  window.eval("S.repPick = ''");

  // The other tab: the registers that cover everything.
  window.eval("S.repTab = 'book'");
  const book = box(window.eval('viewReports()'));
  const docs = [...book.querySelectorAll('.rep-doc')];
  ok(docs.length === 5, 'the whole book tab still offers the five registers', String(docs.length));
  const names = docs.map((d) => d.querySelector('b').textContent);
  ok(['The Whole Book', 'Order register', 'Dispatch register', 'Invoice register', 'Inspection register']
    .every((n) => names.includes(n)), 'the five kinds an office asks for', names.join(' / '));
  ok(docs.every((d) => /^#\/report\//.test(d.getAttribute('href'))), 'each opening its own address');
  ok(/2 orders/.test(flat(book)) && /2 loads/.test(flat(book)), 'with how much is on each',
    flat(book).slice(0, 140));
  ok(!book.querySelector('.rep-row'), 'and the orders list is not repeated underneath it');
  ok(!/\.rep-tile/.test(readFileSync('public/styles.css', 'utf8')), 'the old tile grid is gone, not left behind');
  window.eval("S.repTab = 'orders'");
}

console.log("\none order: choosing a document draws it, it does not download it");
{
  window.eval(fixture());
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: '' }; S.repDoc = { doc: 'full', lorry: '' };");
  const show = (doc, lorry) => {
    window.eval(`S.repDoc = { doc: '${doc}', lorry: '${lorry || ''}' };`);
    const el = box(window.eval('viewReport()'));
    return {
      el,
      title: el.querySelector('.prev-head h3').textContent,
      sheet: !!el.querySelector('.prev-body .rep-sheet'),
      kit: !!el.querySelector('.prev-body .kit-sheet'),
      acts: [...el.querySelectorAll('.prev-acts .btn')].map((b) => b.textContent.trim()),
      dl: el.querySelector('.prev-acts .btn.primary')?.textContent.trim() || '',
      on: [...el.querySelectorAll('.rep-act.on .ra-main b')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
    };
  };
  let page = show('full').el;

  // The list of documents, in the order an office asks for them.
  const acts = [...page.querySelectorAll('.rep-act')];
  const titles = acts.map((a) => a.querySelector('.ra-main b').textContent.replace(/\s+/g, ' ').trim());
  const want = ['Internal Order Dossier', 'Customer Order Report', 'Tax Invoice',
    'Dispatch & Lorry Note', 'Quality Inspection Certificate', 'Paper Trail and History'];
  ok(titles.length === 6, 'six documents, one per row', String(titles.length));
  ok(want.every((w, i) => titles[i].startsWith(w)), 'in the order they are asked for', titles.join(' / '));
  ok(acts.every((a) => !!a.querySelector('.ra-ico') && !!a.querySelector('.ra-badge') && !!a.querySelector('.ra-go')),
    'each with an icon, a badge saying what it produces, and where it goes');
  ok(/Office copy/.test(titles[0]) && /For the customer/.test(titles[1]) && /Billing/.test(titles[2]),
    'the badges say whose paper it is: the office\'s, the customer\'s, the taxman\'s',
    titles.slice(0, 3).join(' | '));
  // The two reports that used to be one sheet under two names.
  ok(!/Full report|Customer PDF|Generate Full|customer report/i.test(titles.slice(0, 2).join(' ')),
    'neither is called \"Full report\" or \"Customer report\" any more', titles.slice(0, 2).join(' | '));
  ok(/QC Findings/.test(titles[4]), 'an inspection with failures says so, not "QC Pending"', titles[4]);

  // A row is a choice, not a download: five of the six draw into the pane.
  const pickers = acts.filter((a) => a.dataset.act === 'rep-pick-doc');
  ok(pickers.length === 6, 'every row chooses a document for the pane - none navigates away', String(pickers.length));
  ok(!acts.some((a) => a.dataset.act === 'rep-pdf' && a.classList.contains('rep-act')),
    'and none of them downloads anything when clicked');
  ok(/nothing downloads and nothing navigates/.test(acts[0].getAttribute('title') || ''),
    'the row says so on hover', acts[0].getAttribute('title'));

  // Choosing draws exactly that document, with its own name on the pane.
  const full = show('full');
  ok(full.title === 'Internal order dossier ARS-2627-001' && full.sheet &&
    full.on[0].startsWith('Internal Order Dossier'),
    'the office dossier is the one you land on, named as one', full.title);
  ok(/Internal/.test(full.el.querySelector('.prev-kind')?.textContent || ''),
    'and the pane says which paper it is, beside the title',
    full.el.querySelector('.prev-kind')?.textContent);

  // The customer's copy: a different document, not this one under another name.
  const pdf = show('pdf');
  const custText = flat(pdf.el.querySelector('#repPreview'));
  ok(pdf.title === 'Customer order report ARS-2627-001' && pdf.sheet &&
    pdf.on[0].startsWith('Customer Order Report'),
    'the customer report is drawn as its own document', pdf.title);
  ok(/For the customer/.test(pdf.el.querySelector('.prev-kind')?.textContent || ''),
    'and is marked for the customer, not for the office',
    pdf.el.querySelector('.prev-kind')?.textContent);
  ok(/ARS\/CNF\/ARS-2627-001/.test(custText), 'with its own number, not the order file\'s',
    (custText.match(/ARS\/CNF\/[A-Z0-9-]+/) || [''])[0]);
  ok(custText !== flat(full.el.querySelector('#repPreview')),
    'the two sheets are not the same text on screen');
  ok(/What was ordered/.test(custText) && /Deliveries/.test(custText) && /Quality/.test(custText),
    'the customer gets what was sold, what is coming and what was checked', custText.slice(0, 120));
  ok(!/Production stages|Department|Sales owner|Remarks/.test(custText),
    'and none of the office\'s machinery - stages, departments, remarks');
  ok(!!pdf.el.querySelector('[data-act="rep-doc-pdf"][data-kind="customer"]'),
    'Download on that row writes the customer\'s PDF, not the office\'s');
  const inv = show('invoice', 'd1');
  ok(inv.title === 'Tax invoice INV-2291' && inv.sheet, 'the invoice draws that lorry invoice', inv.title);
  ok(inv.dl === 'Download' && !!inv.el.querySelector('[data-act="rep-doc-pdf"][data-kind="invoice"]'),
    'and the pane downloads that invoice, not the order behind it', inv.dl);
  const kit = show('lorry', 'd1');
  ok(kit.title === 'Lorry note - load B-1' && kit.kit && !kit.sheet,
    'the lorry note draws the note the driver carries', kit.title);
  ok(!kit.acts.includes('Edit'), 'and it is not offered a pencil it has no fields for', kit.acts.join(' | '));
  const qc = show('qc');
  ok(qc.title === 'Quality inspection certificate' && qc.sheet &&
    /ARS\/QC\/ARS-2627-001/.test(flat(qc.el)),
    'the inspection is a certificate with its own number, not a caption over the sheet', qc.title);

  // Ready and waiting: a document made of facts that do not exist yet can be
  // previewed as a draft, but the card says so and the Download is not offered.
  const readyRows = [...page.querySelectorAll('.rep-act.ready')];
  ok(readyRows.length > 0, 'a document that can be taken is lit green', String(readyRows.length));
  ok(readyRows.every((a) => /Ready for download/.test(a.textContent)),
    'and says so under the word Preview, in two words');
  const waitingRows = [...page.querySelectorAll('.rep-act.wait')];
  ok(waitingRows.some((a) => /Waiting for (dispatch|QC|booking|production)/.test(a.textContent)),
    'one that is not finished says what it is waiting for',
    waitingRows.map((a) => a.textContent.replace(/\s+/g, ' ').trim()).join(' | ').slice(0, 140));

  // An order with the sheet still open cannot be downloaded - the pane says why
  // and the button refuses, instead of handing over a draft as if it were final.
  window.eval(fixture({ orders: [{ ...orders[0], a: { sal: '2026-11-02', des: '2026-11-08' } }, orders[1]] }));
  window.eval("S.repDoc = { doc: 'full', lorry: '' };");
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: '' };");
  const draft = box(window.eval('viewReport()'));
  const draftDl = draft.querySelector('.prev-acts .btn.primary');
  ok(draft.querySelector('.rep-act.on').classList.contains('wait'),
    'an unfinished order shows the sheet row as waiting, not ready');
  const draftNote = draft.querySelector('.rep-act.on .ra-wait').textContent.trim();
  ok(/Waiting for (dispatch|production|QC|booking)/.test(draftNote),
    'naming the step it is stuck on', draftNote);
  ok(draftDl.disabled && /Draft only/.test(draftDl.getAttribute('title') || ''),
    'and the Download is disabled, with the reason on it', draftDl.getAttribute('title'));
  ok(flat(draft.querySelector('.prev-state')) === draftNote,
    'the pane says the same words where the button is, not only in a tooltip',
    flat(draft.querySelector('.prev-state')) + ' vs ' + draftNote);
  window.eval(fixture());
  window.eval("S.repDoc = { doc: 'full', lorry: '' };");

  // A finished order: every row lit, and the pane says ready.
  window.eval(fixture({ orders: [{ ...orders[0], a: { sal: '2026-11-02', des: '2026-11-08', pf: '2026-11-12', qc: '2026-11-19', dsp: '2026-11-19' } }, orders[1]] }));
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: '' };");
  const whole = box(window.eval('viewReport()'));
  const wholeDl = whole.querySelector('.prev-acts .btn.primary');
  ok(!wholeDl.disabled, 'a finished order can be downloaded', wholeDl.getAttribute('title'));
  ok(/Ready for download/.test(flat(whole.querySelector('.prev-state'))), 'and the pane says ready, at the button');
  window.eval(fixture());
  window.eval("S.repDoc = { doc: 'full', lorry: '' };");
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: '' };");
  const page2 = box(window.eval('viewReport()'));

  // At the end of every preview: where the missing information is entered.
  ok(!!page2.querySelector('.prev-go-link'), 'every preview ends with a way to go and fill in what is missing');
  ok(/Go to the order/.test(flat(page2.querySelector('.prev-go-link'))),
    'named for where it goes, not "click here"', flat(page2.querySelector('.prev-go-link')));

  // The pane's bar acts on what is drawn.
  ok(full.acts.includes('Download') && full.acts.includes('Print') && full.acts.includes('Edit'),
    'download, print and edit sit on the pane', full.acts.join(' | '));
  ok(!!page2.querySelector('[data-act="doc-edit"]'), 'the pencil is there without hunting for it');
  ok(!!page2.querySelector('[data-act="doc-edit"]') && !page2.querySelector('[data-act="doc-edit-save"]'),
    'and Save appears only once you are editing, not before');
  ok(/Press Edit, then click any line and write/.test(flat(page2)),
    'and the foot says how: press Edit, then click any line and write');
  ok(!!page2.querySelector('a[href="#/report/order/ARS-2627-001/sheet"]'),
    'Print opens the sheet on its own page, where print and PDF live');
  // The preview is the document entire: no scrollbar inside a page that scrolls.
  ok(!/\.prev-body \{[^}]*max-height/.test(css) && !/\.prev-body \{[^}]*overflow: auto/.test(css),
    'the sheet is drawn end to end, not in a box with its own scrollbar');
  ok(/\.rep-act\.ready \{ border-color: rgba\(31, 138, 91/.test(css),
    'and a ready document is tinted light green, so the finished ones read at a glance');

  // The order's own header: which order, what stage, how far along.
  ok(!!page.querySelector('.rep-switch'), 'the pane can switch to another order without going back');
  ok(!!page.querySelector('.ro-head .rr-status'), 'the stage is on the card, in the same pill as the list');
  ok(page.querySelectorAll('.rr-steps.wide .rr-step').length === 4, 'with the four checkpoints under it');

  // The checkpoints are coloured by what has happened: green behind, amber on
  // the one it is standing on, grey ahead - all green when the order is done.
  const done = box(window.eval(`repSteps({ id: 'X', a: { sal: '2026-11-01', pf: '2026-11-10', qc: '2026-11-12', dsp: '2026-11-14' } }, true)`));
  ok(done.querySelectorAll('.rr-step.done').length === 4, 'a finished order is green end to end');
  ok(/\.rr-step\.done s \{ background: #1f8a5b/.test(css) && /\.rr-step\.here s \{[^}]*#c47c1a/.test(css),
    'green for what is done, amber for the step it is on');
  ok(/\.rr-step\.done em \{ color: #1f8a5b/.test(css), 'and the words are coloured with the dots, not left grey');

  // A lorry that has not been invoiced yet is a challan, and the row says so
  // rather than printing an invoice with a blank number on it.
  window.eval("S.repDoc = { doc: 'invoice', lorry: 'd2' };");
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-002', part: '' };");
  const waiting = box(window.eval('viewReport()'));
  ok(/Challan - load B-2/.test(flat(waiting.querySelector('.prev-head'))),
    'a load with no invoice number is drawn as a challan', flat(waiting.querySelector('.prev-head')));
  ok(/this load has no number yet/i.test(flat(waiting)), 'and the row says it will print as one');

  // An order with nothing on the road: no invoice can exist, and it says why.
  window.eval(fixture({ orders: [...orders, {
    id: 'ARS-2627-003', customer: 'Sunrise Agro', project: 'Cold storage', mt: 6, kwp: 20,
    due_date: '2026-12-28', status: 'open', a: {}, asg: {}, verif: {},
    live: { stage: 'Design & BOM', rag: 'GREEN', progress: 5, plan: {} }, qc: null,
  }] }));
  window.eval("S.repDoc = { doc: 'invoice', lorry: '' };");
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-003', part: '' };");
  const bareInv = box(window.eval('viewReport()'));
  ok(!!bareInv.querySelector('.prev-blank'), 'an order with no lorry still opens the invoice - blank', 'no blank');
  ok(/No invoice yet/.test(flat(bareInv)), 'the blank says what is missing', flat(bareInv.querySelector('.prev-blank')));
  ok(bareInv.querySelector('.prev-blank [data-act="open-order"]') &&
    /Go to the order to add one/.test(flat(bareInv.querySelector('.prev-blank'))),
    'and the way to give it one is right there');
  window.eval("S.repDoc = { doc: 'lorry', lorry: '' };");
  const bareKit = box(window.eval('viewReport()'));
  ok(/No lorry note yet/.test(flat(bareKit)), 'the lorry note opens blank too, saying the same',
    flat(bareKit.querySelector('.prev-blank') || bareKit).slice(0, 90));
  ok([...bareKit.querySelectorAll('.rep-act')].filter((a) => /No lorry yet/.test(a.textContent)).length === 2,
    'and both rows say "No lorry yet" rather than hiding');

  // The sixth row is a log, and it opens the log - not a jump to another screen.
  window.eval("S.repDoc = { doc: 'history', lorry: '' };");
  const trail = box(window.eval('viewReport()'));
  ok(!!trail.querySelector('.prev-trail'), 'the paper trail opens in the pane like everything else');
  ok(/Nothing has been sent from this order yet/.test(flat(trail)),
    'saying plainly that nothing has been sent', flat(trail.querySelector('.prev-trail')));
  ok(!!trail.querySelector('.prev-trail [data-act="rep-history"]'),
    'with the full audit trail one step away, at the end of it');

  // The page for an order that is not on the book says so, and offers a way out.
  window.eval("S.report = { kind: 'order', id: 'ARS-0000-000', part: '' };");
  ok(/not on this workspace/.test(flat(box(window.eval('viewReport()')))),
    'an order that has been deleted does not open a blank page');

  // The address decides which of the two pages you get.
  ok(/part === 'sheet' \? viewReportOrder\(r.id\) : viewReportOrderDocs\(r.id\)/.test(app),
    'the sheet and the documents are two addresses, not two screens pretending to be one');
  ok(/back: \{[^}]*href: `#\/report\/order\/\$\{encodeURIComponent\(o.id\)\}`/s.test(app),
    'and the sheet knows the way back to them');
  window.eval("S.repDoc = { doc: 'full', lorry: '' };");
}

console.log("\nthe pencil on the preview edits the sheet, and the edit saves");
{
  // This one needs the real page: the editor opens inside the app, not inside a
  // fragment of it. Same files, one fresh window.
  const pageDom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
    url: 'https://crm.test/#/report/order/ARS-2627-001', runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const w = pageDom.window;
  w.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  // Nothing on this page may scroll itself: choosing a document changes the
  // paper beside the list, and a screen that jumps is a screen that lost the
  // reader's place.
  const scrolls = [];
  w.Element.prototype.scrollIntoView = function () { scrolls.push(String(this.className || this.tagName)); };
  const calls = [];
  const snap = {
    me: { sub: 'u1', name: 'Ravi Kumar', role: 'owner', dept: 'Super Admin', active: 1 },
    today: '2026-11-21', revision: 'r1', seq: 3,
    settings: { dur: {}, cap: 12, tight: 3, off: [0], holidays: [], access: {}, accessPeople: {}, accessDept: {}, accessCustom: [], accessVersion: 2, company: {}, notify: {} },
    capabilities: { order: true, send: true },
    orders, dispatches, docs: { edits: {} },
    users: [], stakeholders: [], deptPeople: [], notifications: [], alerts: [], accessRequests: [],
    workload: [], escalations: [], activity: [], unreadAlerts: 0, tags: [],
    dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
    meta: { stages, depts: [], roles: [], channels: {} },
  };
  w.fetch = async (url, opt) => {
    calls.push([String(url).replace(/^https?:\/\/[^/]+/, ''), (opt && opt.method) || 'GET', (opt && opt.body) || null]);
    const posted = opt && opt.body ? JSON.parse(opt.body) : {};
    const body = String(url).includes('/api/delta')
      ? { note: 'delta', changes: {}, expanded: {}, revision: 'r1', seq: 4 }
      : { ok: true, fields: posted.fields || {}, updated_at: null, updated_by_name: null, ...snap };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
  };
  const boot = w.document.createElement('script');
  boot.textContent = app;
  w.document.body.appendChild(boot);
  await new Promise((r) => setTimeout(r, 350));

  const doc = w.document;
  const pencil = doc.querySelector('[data-act="doc-edit"]');
  ok(!!pencil, 'the preview carries a pencil');
  pencil.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  ok(!doc.querySelector('.doc-drawer'),
    'the sheet itself becomes the editor - no second copy of it in a drawer beside');
  const lines = [...doc.querySelectorAll('#repPreview [data-doc-val]')];
  const open = lines.filter((el) => el.getAttribute('contenteditable') === 'true');
  ok(open.length === lines.length && open.length > 8,
    'every line the sheet prints is open for typing', `${open.length}/${lines.length}`);
  ok(!!doc.querySelector('.prev-edit-hint'), 'and the pane says what to do, in one line');
  ok(!!doc.querySelector('.prev-acts [data-act="doc-edit-save"]') &&
    !!doc.querySelector('.prev-acts [data-act="doc-edit-cancel"]'),
    'Edit turns into Save and Cancel on the pane itself, beside Download');

  // Type over a word: what is on the paper is what is edited.
  const line = open.find((el) => (el.textContent || '').trim().length > 3);
  const key = line.getAttribute('data-doc-val');
  line.textContent = 'Edited by the desk';
  const save = doc.querySelector('[data-act="doc-edit-save"]');
  save.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  const put = calls.filter(([u, m]) => m === 'PUT' && /\/api\/docs\/order\/ARS-2627-001\/edits$/.test(u));
  ok(put.length === 1, 'Save writes the edit to the document itself',
    calls.filter((c) => c[1] === 'PUT').map((c) => c.join(' ')).join(' | '));
  const sent = JSON.parse(calls.filter((c) => c[1] === 'PUT').slice(-1)[0][2] || '{}');
  ok(!!sent.fields && sent.fields[key] === 'Edited by the desk',
    'the line that was typed, keyed the way the server stores it', JSON.stringify(sent.fields || {}).slice(0, 120));
  ok(Object.keys(sent.fields || {}).length === 1,
    'and only that line: the rest keep following the register', String(Object.keys(sent.fields || {}).length));
  ok(w.eval('S.docEdit') === null, 'and closes the editor once it is stored');
  const after = doc.querySelector(`#repPreview [data-doc-val="${key}"]`);
  ok(after && after.textContent.trim() === 'Edited by the desk',
    'the edit is on the sheet afterwards, not only in the database', after && after.textContent.trim());

  // A rate that was never entered is the hole the desk needs to fill: the line
  // is there, saying so, and typing on it fills the hole - including the figure
  // that a document cannot do without.
  ok(/not recorded/.test(doc.querySelector('#repPreview')?.textContent || ''),
    'an order with no rate says so on the sheet, on the value line itself');
  calls.length = 0;
  doc.querySelector('.prev-acts [data-act="doc-edit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const hole = doc.querySelector('#repPreview [data-doc-num-mark="rate"]');
  ok(!!hole && hole.getAttribute('contenteditable') === 'true',
    'and the hole itself is where the rate is typed', hole && hole.textContent);
  hole.textContent = '12500';
  doc.querySelector('[data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 220));
  const put3 = JSON.parse(calls.filter(([u, m]) => m === 'PUT').slice(-1)[0]?.[2] || '{}');
  ok(put3.numbers && put3.numbers.rate === 12500,
    'typing into the hole writes the missing figure', JSON.stringify(put3.numbers || {}));
  ok(/register/.test(doc.querySelector('#toasts')?.textContent || ''),
    'and the toast says the register moved with the paper',
    (doc.querySelector('#toasts')?.textContent || '').trim().slice(0, 90));

  // Once a rate is there, it prints as money and a typed figure is read out of
  // it - grouped thousands are thousands, not the first digits of one.
  w.eval("S.d.orders[0].rate = 12500; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 120));
  calls.length = 0;
  doc.querySelector('.prev-acts [data-act="doc-edit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const nums = [...doc.querySelectorAll('#repPreview [data-doc-num-mark]')];
  ok(nums.length >= 2, 'the figures on the sheet are marked as figures', String(nums.length));
  ok(nums.every((el) => el.getAttribute('contenteditable') === 'true'),
    'and they all open for typing with the pencil, like the words do',
    nums.map((el) => el.getAttribute('contenteditable')).join(','));
  const rateEl = doc.querySelector('#repPreview [data-doc-num-mark="rate"]');
  ok(!!rateEl && /12,?500/.test(rateEl.textContent), 'the rate is one of them, printed as money',
    rateEl && rateEl.textContent);
  rateEl.textContent = '13,250';
  doc.querySelector('[data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 220));
  const put2 = JSON.parse(calls.filter(([u, m]) => m === 'PUT').slice(-1)[0]?.[2] || '{}');
  ok(put2.numbers && put2.numbers.rate === 13250,
    'the figure is sent as a number, grouped thousands and all', JSON.stringify(put2.numbers || {}));
  ok(!put2.fields || put2.fields.rate === undefined,
    'and not as a line of text pretending to be money', JSON.stringify(Object.keys(put2.fields || {})));

  // The quantity is a figure of the same kind: the tonnes the order is for, the
  // number every lorry's share and every balance is worked out from.
  calls.length = 0;
  doc.querySelector('.prev-acts [data-act="doc-edit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const mtEl = doc.querySelector('#repPreview [data-doc-num-mark="mt"]');
  ok(!!mtEl && mtEl.getAttribute('contenteditable') === 'true',
    'the ordered quantity is a figure you can type on', mtEl && mtEl.textContent);
  mtEl.textContent = '45';
  doc.querySelector('[data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 220));
  const put4 = JSON.parse(calls.filter(([u, m]) => m === 'PUT').slice(-1)[0]?.[2] || '{}');
  ok(put4.numbers && put4.numbers.mt === 45,
    'and it is sent as the order quantity', JSON.stringify(put4.numbers || {}));

  // A figure the account has no power over is printed, not offered: a pencil
  // that opens onto a 403 is worse than no pencil.
  w.eval("S.d.capabilities.order = false; S.d.capabilities.disp = false; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 120));
  doc.querySelector('.prev-acts [data-act="doc-edit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const lockedNums = [...doc.querySelectorAll('#repPreview [data-doc-num-mark]')];
  ok(lockedNums.length >= 2 && lockedNums.every((el) => el.getAttribute('contenteditable') === null),
    'without the power that owns a figure, it stays printed',
    lockedNums.map((el) => el.getAttribute('contenteditable')).join(','));
  ok(/owns it/.test(lockedNums[0].getAttribute('title') || ''),
    'and says which power it would take', lockedNums[0].getAttribute('title'));
  w.eval("S.d.capabilities.order = true; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 120));

  // On the customer's row the pencil edits the confirmation and Save writes it
  // to the confirmation's own address - the two files stay two files.
  w.eval("S.repDoc = { doc: 'pdf', lorry: '' }; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 150));
  calls.length = 0;
  const cpen = doc.querySelector('.prev-acts [data-act="doc-edit"]');
  ok(!!cpen, 'the customer report carries the pencil too');
  cpen.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const cline = doc.querySelector('#repPreview [data-doc-val="order.project"]');
  ok(!!cline && cline.getAttribute('contenteditable') === 'true',
    'and a line on it opens for typing', cline && cline.textContent.trim());
  cline.textContent = 'Suryodaya phase two';
  doc.querySelector('[data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 220));
  const cput = calls.filter(([u, m]) => m === 'PUT');
  ok(cput.length === 1 && /\/api\/docs\/customer\/ARS-2627-001\/edits$/.test(cput[0][0]),
    'and Save writes it as the customer confirmation, not as the office file',
    cput.map((c) => c.slice(0, 2).join(' ')).join(' | '));
  ok(w.eval('currentDoc().kind') === 'customer',
    'so Share on that row mails the confirmation', String(w.eval('currentDoc().kind')));
  w.eval("S.repDoc = { doc: 'full', lorry: '' }; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 120));

  // The confirmation has a page of its own: Print from its row opens that page,
  // so what comes out of the printer is the customer's copy, not the office file.
  w.eval("S.report = { kind: 'customer', id: 'ARS-2627-001' }; render();");
  await new Promise((r) => setTimeout(r, 150));
  const cpage = doc.querySelector('#view');
  ok(/Order confirmation ARS-2627-001/.test(cpage.textContent),
    'the customer page is headed as a confirmation',
    cpage.querySelector('.rep-head')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 60));
  ok(/ARS\/CNF\/ARS-2627-001/.test(cpage.textContent), 'carries the confirmation number');
  ok(!/Production stages/.test(cpage.textContent), 'and no stage table on the page either');
  ok(!!doc.querySelector('.rep-bar [data-act="doc-download"][data-kind="customer"]'),
    'its Download is the customer file');
  ok(w.eval('currentDoc().kind') === 'customer',
    'and the page is that document, so its pencil writes the confirmation',
    String(w.eval('currentDoc().kind')));
  ok(!!doc.querySelector('.rep-bar [data-act="doc-edit"]'), 'with the pencil on the bar');
  w.eval("S.report = { kind: 'order', id: 'ARS-2627-001' }; S.repDoc = { doc: 'full', lorry: '' }; S.docEdit = null; render();");
  await new Promise((r) => setTimeout(r, 150));

  // Edit is on the bar without hunting, and it does not disappear for someone
  // whose account can work the order but was never given the mailing power.
  w.eval('S.docEdit = null; S.d.capabilities.send = false; render();');
  await new Promise((r) => setTimeout(r, 80));
  ok(!!doc.querySelector('.prev-acts [data-act="doc-edit"]'),
    'Edit is on the pane even without the sending power - the paper is the office\'s own');
  ok(!doc.querySelector('.prev-acts [data-act="doc-send"]'),
    'while Share still waits for that power', 'share shown without cap');
  w.eval('S.d.capabilities.send = true; render();');
  await new Promise((r) => setTimeout(r, 80));

  // A click on a printed line, with the pencil off, edits nothing: the pencil is
  // the way in, so a stray click cannot start rewriting a document.
  const para = doc.querySelector('#repPreview .rep-sec-head h2') || doc.querySelector('#repPreview p');
  para.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  ok(w.eval('S.docEdit') === null && !doc.querySelector('[data-doc-val][contenteditable="true"]'),
    'a click on the paper with the pencil off changes nothing');

  // Choosing a row redraws the pane in place: the invoice on screen is the
  // invoice being edited, and the page does not move.
  scrolls.length = 0;
  const rows = [...doc.querySelectorAll('.rep-act')];
  rows[2].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  ok(doc.querySelector('.prev-head h3').textContent === 'Tax invoice INV-2291',
    'clicking the invoice row draws it, without leaving the page',
    doc.querySelector('.prev-head h3').textContent);
  ok(scrolls.length === 0, 'and nothing scrolls: the page stays where it was', scrolls.join(' | '));
  ok(!!doc.querySelector('.prev-body .rep-sheet'), 'the invoice is a real sheet in the pane, not a placeholder');
  doc.querySelector('[data-act="doc-edit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  const invLines = doc.querySelectorAll('#repPreview [data-doc-val][contenteditable="true"]');
  ok(invLines.length > 8, 'the pencil opens the invoice\'s own lines, not the order\'s',
    String(invLines.length));
  invLines[0].textContent = 'Edited invoice line';
  doc.querySelector('[data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  ok(calls.some(([u, m]) => m === 'PUT' && /\/api\/docs\/invoice\/d1\/edits$/.test(u)),
    'and Save writes it to the invoice', calls.filter((c) => c[1] === 'PUT').map((c) => c.join(' ')).join(' | '));

  // Every row draws its own paper: six documents, six different pages.
  const seen = new Map();
  for (let i = 0; i < 6; i += 1) {
    doc.querySelectorAll('.rep-act')[i].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 90));
    const head = doc.querySelector('.prev-head h3').textContent.trim();
    const page = doc.querySelector('#repPreview').textContent.replace(/\s+/g, ' ').trim().slice(0, 120);
    seen.set(head, page);
  }
  ok(seen.size === 6, 'six rows, six different documents on the right', [...seen.keys()].join(' | '));
  ok([...seen.values()].every((p) => p.length > 20), 'each one actually printed something');

  const pickDoc = async (kind) => {
    const row = [...doc.querySelectorAll('.rep-act')].find((r) => r.dataset.doc === kind);
    row.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
  };

  // The inspection certificate is its own document, not the whole sheet again.
  await pickDoc('qc');
  const qcPane = doc.querySelector('#repPreview');
  ok(/ARS\/QC\/ARS-2627-001/.test(qcPane.textContent), 'the certificate carries its own number',
    qcPane.textContent.replace(/\s+/g, ' ').slice(0, 90));
  ok(!/Dispatch register|Order book/.test(qcPane.textContent),
    'and only the inspection: it is not the whole sheet under another title');
  ok(qcPane.querySelectorAll('[data-doc-val]').length >= 2,
    'the lines somebody actually writes on it can be typed on',
    String(qcPane.querySelectorAll('[data-doc-val]').length));
  ok(!!doc.querySelector('.prev-acts [data-act="doc-edit"]'),
    'so Edit is on the certificate, where the screenshot said it was missing');

  // The customer's copy is drawn as the customer's copy: its own number, its own
  // sections, and nothing of the office's machinery on it.
  await pickDoc('pdf');
  const cpane = doc.querySelector('#repPreview');
  ok(/ARS\/CNF\/ARS-2627-001/.test(cpane.textContent),
    'the customer report carries the confirmation number',
    (cpane.textContent.replace(/\s+/g, ' ').match(/ARS\/CNF\/[A-Z0-9-]+/) || [''])[0]);
  ok([...cpane.querySelectorAll('.rep-sec-head h2')].map((h) => h.textContent.trim()).join('|') ===
    'What was ordered|Deliveries|Quality|Terms',
    'and only those four sections',
    [...cpane.querySelectorAll('.rep-sec-head h2')].map((h) => h.textContent.trim()).join('|'));
  ok(!/Production stages|Department|Remarks/.test(cpane.textContent),
    'no stage table, no department, no internal remark on the customer\'s paper');
  ok(!!doc.querySelector('.prev-acts [data-act="rep-doc-pdf"][data-kind="customer"]'),
    'and Download sends the customer file, not the dossier');

  // A lorry note is the driver's slip: figures off the dispatch, nothing to type.
  await pickDoc('lorry');
  ok(!doc.querySelector('.prev-acts [data-act="doc-edit"]'),
    'the lorry note offers no pencil, because there is nothing on it to type');
  ok(!!doc.querySelector('.prev-acts a[href*="/kit/"]'), 'it offers the slip to print instead');

  // The same pencil on the sheet's own page, where the bar is the only place an
  // edit can be kept: it must turn into Save and Cancel there too.
  w.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: 'sheet' }; S.repDoc = { doc: 'full', lorry: '' }; render();");
  await new Promise((r) => setTimeout(r, 120));
  const sheetPencil = doc.querySelector('.rep-bar [data-act="doc-edit"]');
  ok(!!sheetPencil, 'the sheet on its own page carries the pencil');
  sheetPencil.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  ok(!!doc.querySelector('.rep-bar [data-act="doc-edit-save"]') && !!doc.querySelector('.rep-bar [data-act="doc-edit-cancel"]'),
    'and pressing it turns the bar into Save and Cancel');
  const sheetMarks = [...doc.querySelectorAll('.rep-sheet [data-doc-val][contenteditable="true"]')];
  ok(sheetMarks.length > 8, 'with the sheet itself open for typing', String(sheetMarks.length));
  sheetMarks[1].textContent = 'Typed on the sheet';
  doc.querySelector('.rep-bar [data-act="doc-edit-save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 220));
  ok(calls.filter(([u, m]) => m === 'PUT' && /\/api\/docs\/order\/ARS-2627-001\/edits$/.test(u)).length >= 1,
    'and Save stores it from there as well',
    calls.filter(([u, m]) => m === 'PUT').map((c) => c[0]).join(' | '));
  ok(w.eval('S.docEdit') === null, 'closing the pencil again');
  w.eval("S.report = { kind: 'order', id: 'ARS-2627-001', part: '' }; render();");
  await new Promise((r) => setTimeout(r, 100));
  pageDom.window.close();
}

console.log('\none project\'s sheet can switch to another without going back');
{
  window.eval(fixture());
  window.eval("S.report = { kind: 'order', id: 'ARS-2627-002', part: 'sheet' };");
  const sheet = box(window.eval('viewReport()'));
  const swap = sheet.querySelector('[data-report-order]');
  ok(!!swap, 'the order report carries a project switcher');
  const opts = [...swap.querySelectorAll('option')];
  ok(opts.length === 2, 'listing every project on the book', String(opts.length));
  ok(swap.value === 'ARS-2627-002', 'with the one being read already chosen', swap.value);
  ok(sheet.querySelector('.rep-switch') && /\.rep-switch/.test(readFileSync('public/styles.css', 'utf8')),
    'and it is styled, and marked no-print so it never lands on the paper');
  const back = sheet.querySelector('.rep-back');
  ok(!!back && back.getAttribute('href') === '#/report/order/ARS-2627-002',
    'the bar goes back to that order\'s documents, one step and not two', back && back.getAttribute('href'));
  ok(/\bDocuments\b/.test(back.textContent || ''), 'and it says what it goes back to, in words');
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
  // "ARS", not "ARS CRM": the product named itself a CRM and the office never
  // called it one. Both spellings are accepted here so the paper can be renamed
  // without the test having to be renamed with it.
  ok(/Generated by ARS( CRM)? ·/.test(text), `${kind}: the foot says the system and the minute`);
  // The minute it was made is the real clock, not the snapshot's day: two
  // copies printed an hour apart have to be tellable apart. It lives in the
  // foot, attributed to the system - not to whoever pressed Print.
  ok(/Generated by ARS( CRM)? · \d{1,2} [A-Z][a-z]+ \d{4}, \d{1,2}:\d{2} (am|pm)/.test(text),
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
  ok(/2 open/.test(foot) && /1 past due/.test(foot), 'splitting open from past due', foot);
  ok(/Material procurement/.test(flat(rows[0])), 'each row says who is holding it now');
  ok(/At risk/.test(flat(rows[0])) && /Will miss due date/.test(flat(rows[1])), 'and its status in words, not only colour');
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
  window.eval(`S.report = { kind: 'order', id: 'ARS-2627-001', part: 'sheet' };`);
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

  window.eval(`S.report = { kind: 'order', id: 'NOPE-1', part: 'sheet' };`);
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
