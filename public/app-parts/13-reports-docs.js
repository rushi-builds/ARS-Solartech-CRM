/* ── reports ──────────────────────────────────────────────────
 * A report is a document, not a screen.
 *
 * Everything above this line answers a question by drawing a dashboard. The
 * thing that leaves the building - to a customer, a transporter, the CA - is
 * paper: one heading, one table, one total, the logo in the corner. So a report
 * is built here from the snapshot the app already holds, laid out as an A4
 * sheet, and the browser turns it into a PDF (or a printer does the work).
 *
 * Three rules keep the five documents from drifting apart:
 *   · every document has the same head (logo, title, document number, the four
 *     facts that say what it is) and the same foot;
 *   · every table is the same table - a repeated header, right-aligned numbers,
 *     and a total row that is always the last row;
 *   · nothing is fetched. The numbers on the paper are the numbers on the
 *     screen at the moment it is opened, which is what makes it instant and,
 *     more importantly, true when it is printed.
 */

const REPORTS = {
  full: {
    title: 'The Whole Book',
    sub: 'Every register in one file - orders, lorries, invoices and inspections, each on its own page',
    code: 'FULL',
    icon: 'box',
  },
  orders: {
    title: 'Order register',
    sub: 'Every order with its stage, due date and progress',
    code: 'ORD',
    icon: 'box',
  },
  dispatch: {
    title: 'Dispatch register',
    sub: 'Every lorry load with its vehicle and its paperwork',
    code: 'DSP',
    icon: 'truck',
  },
  invoices: {
    title: 'Invoice register',
    sub: 'Invoice numbers against orders, quantities and e-way bills',
    code: 'INV',
    icon: 'file',
  },
  qc: {
    title: 'Inspection register',
    sub: 'What was checked, by whom, and what was found',
    code: 'QC',
    icon: 'check',
  },
};

const REP_LONG_MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/** 2026-11-28 → "28 November 2026". A date on paper is written out in full. */
function repDate(v) {
  const p = String(v || '').slice(0, 10).split('-');
  if (p.length !== 3 || !p[0]) return '-';
  const day = +p[2];
  const mon = REP_LONG_MON[+p[1] - 1];
  if (!day || !mon) return '-';
  return `${day} ${mon} ${p[0]}`;
}

/** The minute the paper was made - two copies printed an hour apart differ. */
function repStamp() {
  const d = new Date();
  const hh = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh < 12 ? 'am' : 'pm';
  return `${repDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)}, ${String(hh % 12 || 12)}:${mm} ${ampm}`;
}

function repDocNo(code) {
  return `ARS/RPT/${code}/${(S.d && S.d.today) || '-'}`;
}

/** A verdict as a word, coloured - never colour alone, so it survives a fax. */
function repTag(word, tone) {
  return `<span class="rep-tag ${tone || ''}">${esc(word)}</span>`;
}

function repStatus(o) {
  const status = String((o && o.status) || '').trim().toLowerCase();
  if (status === 'cancelled') return repTag('Cancelled', 'grey');
  if (status === 'closed' || orderIsClosedOrComplete(o)) return repTag('Closed', 'grey');
  if (o.live && o.live.rag === 'RED') return repTag('Will miss due date', 'red');
  if (o.live && o.live.rag === 'AMBER') return repTag('At risk', 'amber');
  return repTag('On track', 'green');
}

function repIsPastDue(o) {
  return !orderIsClosedOrComplete(o) && !!(o.live && o.live.rag === 'RED');
}

/* One table. Cells arrive already escaped (they carry a <small> or a tag), so
 * the builder does not escape them again - that would print the markup. */
function repTable(cols, rows, foot, empty) {
  const head = `<thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead>`;
  const body = rows.length
    ? rows.map((r) => `<tr>${r.map((cell, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${cell === '' || cell === null || cell === undefined ? '-' : cell}</td>`).join('')}</tr>`).join('')
    : `<tr><td class="rep-none" colspan="${cols.length}">${esc(empty || 'Nothing recorded yet.')}</td></tr>`;
  const tft = foot
    ? `<tfoot><tr>${foot.map((cell, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${cell}</td>`).join('')}</tr></tfoot>`
    : '';
  return `<table class="rep-table">
    <colgroup>${cols.map((c) => `<col style="width:${c.w}%">`).join('')}</colgroup>
    ${head}<tbody>${body}</tbody>${tft}
  </table>`;
}

/**
 * Each section is a page of its own on the printed copy, and - in a document
 * made of several - carries its number, because a reader who is told "see
 * section 3" should be able to find it. A single-register report has one
 * section and no number: numbering a thing that has one part is decoration.
 */
function repSec(title, note, body, no) {
  return `<section class="rep-sec">
    <div class="rep-sec-head">
      <h2>${no ? `<span class="rep-sec-no">${esc(no)}</span> ` : ''}${esc(title)}</h2>
      ${note ? `<span>${esc(note)}</span>` : ''}
    </div>
    ${body}
  </section>`;
}

/**
 * The cover of a document with more than one part.
 *
 * A full report is a pack, not a screen: what it covers, what is in it, and the
 * four numbers that decide whether anybody reads further. The contents list is
 * the section numbers themselves, so the two cannot drift apart.
 */
function repCover(meta, toc, figures) {
  const firm = repFirm();
  return `<section class="rep-cover">
    <div class="rep-cover-top">
      <img class="rep-logo" src="/ars-logo-full.png" alt="ARS Solartech - All Renewable Solutions" />
      <span class="rep-cover-tag">Confidential · for internal circulation</span>
    </div>
    <h1>${esc(meta.title)}</h1>
    <p class="rep-cover-sub">${esc(meta.sub)}</p>
    ${figures.length ? `<div class="rep-cover-band">${figures.map(([v, k, note]) =>
      `<div><b>${v}</b><span>${esc(k)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`).join('')}</div>` : ''}
    <div class="rep-cover-toc">
      <h2>Contents</h2>
      <ol>${toc.map(([no, title, note]) => `<li>
        <span class="toc-no">${esc(no)}</span>
        <span class="toc-name">${esc(title)}</span>
        <span class="toc-note">${esc(note || '')}</span>
      </li>`).join('')}</ol>
    </div>
    <div class="rep-cover-foot">
      <div><span>As on</span> <b>${esc(repDate(S.d && S.d.today))}</b></div>
      <div><span>Document</span> <b>${esc(meta.docNo)}</b></div>
      <div><span>Issued by</span> <b>${esc(firm.name)}${firm.lines.length ? `, ${esc(firm.lines.slice(0, 2).join(', '))}` : ''}</b></div>
      <div><span>Generated</span> <b>by ARS · ${esc(repStamp())}</b></div>
    </div>
  </section>`;
}

/* ── the sections ────────────────────────────────────────── */

function repOrderList() {
  return (S.d.orders || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

function repDispatchList() {
  // Newest first: a lorry register is read from the top.
  return (S.d.dispatches || []).slice().sort((a, b) => {
    const x = String(a.adate || a.pdate || '');
    const y = String(b.adate || b.pdate || '');
    if (x !== y) return y.localeCompare(x);
    return String(a.id).localeCompare(String(b.id));
  });
}

function repSummarySec(no) {
  const orders = repOrderList();
  const disp = S.d.dispatches || [];
  const mt = orders.reduce((s, o) => s + (Number(o.mt) || 0), 0);
  const kwp = orders.reduce((s, o) => s + (Number(o.kwp) || 0), 0);
  const sent = disp.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const late = orders.filter(repIsPastDue).length;
  const invoices = disp.filter((d) => d.invoice).length;
  const inspected = orders.filter((o) => o.qc && o.qc.n).length;
  const failed = orders.reduce((s, o) => s + ((o.qc && o.qc.fails) || 0), 0);

  const stat = (k, v, note) => `<div class="rep-stat"><b>${v}</b><span>${esc(k)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
  // Value only appears when somebody has priced something: a row of ₹0.00 on a
  // book that has never carried money would be a figure, and a false one.
  const priced = orders.filter((o) => orderRate(o) !== null);
  const bookedValue = priced.reduce((s, o) => s + (orderValue(o).basic || 0), 0);
  const invoicedValue = disp.reduce((s, d) => {
    const o = orders.find((x) => x.id === d.order_id);
    const v = invoiceOf(d, o);
    return s + (v.basic || 0);
  }, 0);
  const stats = `<div class="rep-stats">
    ${stat('orders', String(orders.length), `${orders.filter((o) => o.status === 'open').length} open · ${late} past due`)}
    ${stat('MT booked', n1(mt), 'across the book')}
    ${stat('MT dispatched', n1(sent), `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`)}
    ${stat('kWp', n1(kwp), 'total capacity')}
    ${stat('invoices', String(invoices), 'issued')}
    ${stat('inspected', `${inspected}/${orders.length}`, failed ? `${failed} failed line${failed === 1 ? '' : 's'}` : 'no failures')}
    ${priced.length ? stat('booked value', inr(bookedValue), `${priced.length} of ${orders.length} orders priced`) : ''}
    ${priced.length ? stat('invoiced value', inr(invoicedValue), 'despatched against those rates') : ''}
  </div>`;

  // Per customer: what was ordered, what has left. The one table a manager
  // reads first, because it says who is waiting.
  const byCust = new Map();
  for (const o of orders) {
    const k = o.customer || '-';
    const r = byCust.get(k) || { orders: 0, mt: 0, sent: 0, late: 0 };
    r.orders += 1;
    r.mt += Number(o.mt) || 0;
    if (repIsPastDue(o)) r.late += 1;
    byCust.set(k, r);
  }
  for (const d of disp) {
    const o = orders.find((x) => x.id === d.order_id);
    const r = byCust.get((o && o.customer) || '-');
    if (r) r.sent += Number(d.qty) || 0;
  }
  const custRows = [...byCust.entries()]
    .sort((a, b) => b[1].mt - a[1].mt)
    .map(([name, r]) => [
      `<b>${esc(name)}</b>`,
      String(r.orders),
      n1(r.mt),
      n1(r.sent),
      n1(Math.max(0, r.mt - r.sent)),
      r.late ? repTag(`${r.late} late`, 'red') : repTag('none', 'green'),
    ]);
  const custTable = repTable(
    [{ h: 'Customer', w: 38 }, { h: 'Orders', w: 11, num: true }, { h: 'MT booked', w: 14, num: true },
      { h: 'MT sent', w: 13, num: true }, { h: 'Balance', w: 13, num: true }, { h: 'Will miss due date', w: 20 }],
    custRows,
    ['<b>Total</b>', String(orders.length), n1(mt), n1(sent), n1(Math.max(0, mt - sent)), ''],
    'No customers on the book yet.',
  );

  return repSec('Summary', 'the book at a glance',
    `${stats}
     <h3 class="rep-sub">By customer</h3>
     ${custTable}`, no);
}

function repOrdersSec(no) {
  const rows = repOrderList();
  const cols = [
    { h: 'Order', w: 12 },
    { h: 'Customer / project', w: 27 },
    { h: 'MT', w: 7, num: true },
    { h: 'kWp', w: 8, num: true },
    { h: 'Due', w: 11 },
    { h: 'With whom', w: 15 },
    { h: 'Progress', w: 8, num: true },
    { h: 'Status', w: 12 },
  ];
  const body = rows.map((o) => [
    `<b class="mono">${esc(o.id)}</b>`,
    `<b>${esc(o.customer || '-')}</b>${o.project ? `<small>${esc(o.project)}</small>` : ''}`,
    orderMt(o.mt),
    o.kwp ? n1(o.kwp) : '-',
    esc(fmt(o.due_date)),
    esc((o.live && o.live.stage) || '-'),
    `${Math.round(Number((o.live && o.live.progress) || 0))}%`,
    repStatus(o),
  ]);
  const mt = rows.reduce((s, o) => s + (Number(o.mt) || 0), 0);
  const kwp = rows.reduce((s, o) => s + (Number(o.kwp) || 0), 0);
  const open = rows.filter((o) => o.status === 'open').length;
  const late = rows.filter(repIsPastDue).length;
  const foot = [
    `<b>${rows.length} order${rows.length === 1 ? '' : 's'}</b>`,
    `${open} open · ${late} past due`, n1(mt), n1(kwp), '', '', '', '',
  ];
  return repSec('Order book', `${rows.length} order${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`,
    repTable(cols, body, foot, 'No orders on the book yet.'), no);
}

function repDispatchSec(no) {
  const rows = repDispatchList();
  const byOrder = new Map((S.d.orders || []).map((o) => [o.id, o]));
  const cols = [
    { h: 'Lorry', w: 11 },
    { h: 'Order / customer', w: 24 },
    { h: 'Qty', w: 7, num: true },
    { h: 'Dispatched', w: 12 },
    { h: 'Vehicle / transporter', w: 22 },
    { h: 'Papers', w: 24 },
  ];
  const body = rows.map((d) => {
    const o = byOrder.get(d.order_id);
    const papers = [
      d.invoice ? `Inv ${esc(d.invoice)}` : '',
      d.eway ? `E-way ${esc(d.eway)}` : '',
      d.lr ? `LR ${esc(d.lr)}` : '',
    ].filter(Boolean).join(' · ');
    return [
      `<b class="mono">${esc(d.batch || d.id)}</b>`,
      `<b class="mono">${esc(d.order_id)}</b><small>${esc((o && o.customer) || '')}</small>`,
      n1(d.qty),
      d.adate
        ? esc(fmt(d.adate))
        : `${repTag('pending', 'amber')}${d.pdate ? `<small>planned ${esc(fmt(d.pdate))}</small>` : ''}`,
      `${esc(d.vehicle || '-')}${d.transporter ? `<small>${esc(d.transporter)}</small>` : ''}`,
      papers || '<span class="rep-none-cell">no papers yet</span>',
    ];
  });
  const mt = rows.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const foot = [`<b>${rows.length} load${rows.length === 1 ? '' : 's'}</b>`, '', n1(mt), '', '', ''];
  return repSec('Dispatch register', `${rows.length} lorry load${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`,
    repTable(cols, body, foot, 'Nothing has been dispatched yet.'), no);
}

function repInvoicesSec(no) {
  const rows = repDispatchList().filter((d) => d.invoice);
  const byOrder = new Map((S.d.orders || []).map((o) => [o.id, o]));
  const cols = [
    { h: 'Invoice', w: 18 },
    { h: 'Order / customer', w: 24 },
    { h: 'Qty', w: 7, num: true },
    { h: 'Dispatched', w: 11 },
    { h: 'Taxable', w: 13, num: true },
    { h: 'GST', w: 11, num: true },
    { h: 'Total', w: 16, num: true },
  ];
  const body = rows.map((d) => {
    const o = byOrder.get(d.order_id);
    const v = invoiceOf(d, o);
    return [
      `<b class="mono">${esc(d.invoice)}</b>`,
      `<b class="mono">${esc(d.order_id)}</b><small>${esc((o && o.customer) || '')}</small>`,
      n1(d.qty),
      esc(fmt(d.adate || d.pdate)),
      v.basic === null ? repTag('not priced', 'grey') : inr(v.basic),
      v.tax === null ? '-' : inr(v.tax),
      v.total === null ? '-' : inr(v.total),
    ];
  });
  const mt = rows.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const priced = rows.map((d) => invoiceOf(d, byOrder.get(d.order_id))).filter((v) => v.basic !== null);
  const basic = priced.reduce((s, v) => s + v.basic, 0);
  const tax = priced.reduce((s, v) => s + (v.tax || 0), 0);
  const total = priced.reduce((s, v) => s + (v.total || 0), 0);
  const unpriced = rows.length - priced.length;
  const foot = [
    `<b>${rows.length} invoice${rows.length === 1 ? '' : 's'}</b>`, '', n1(mt), '',
    priced.length ? inr(basic) : '-',
    priced.length ? inr(tax) : '-',
    priced.length ? inr(total) : '-',
  ];
  const note = `${rows.length} invoice${rows.length === 1 ? '' : 's'} · ${n1(mt)} MT`
    + (unpriced ? ` · ${unpriced} load${unpriced === 1 ? '' : 's'} on an unpriced order` : '');
  return repSec('Invoice register', note,
    repTable(cols, body, foot, 'No invoice numbers recorded on any dispatch yet.'), no);
}

function repQcSec(no) {
  const rows = (S.d.orders || []).filter((o) => o.qc && o.qc.n)
    .sort((a, b) => String(b.qc.at || '').localeCompare(String(a.qc.at || '')));
  const cols = [
    { h: 'Order', w: 13 },
    { h: 'Customer', w: 26 },
    { h: 'Checked', w: 10, num: true },
    { h: 'Failed', w: 9, num: true },
    { h: 'Verdict', w: 18 },
    { h: 'By', w: 14 },
    { h: 'On', w: 10 },
  ];
  const body = rows.map((o) => [
    `<b class="mono">${esc(o.id)}</b>`,
    esc(o.customer || '-'),
    String(o.qc.n),
    String(o.qc.fails || 0),
    o.qc.fails ? repTag(`${o.qc.fails} failed`, 'red') : repTag('cleared', 'green'),
    esc(o.qc.by || '-'),
    esc(fmt(o.qc.at)),
  ]);
  const checked = rows.reduce((s, o) => s + (Number(o.qc.n) || 0), 0);
  const failed = rows.reduce((s, o) => s + (Number(o.qc.fails) || 0), 0);
  const foot = [`<b>${rows.length} sheet${rows.length === 1 ? '' : 's'}</b>`, '', String(checked), String(failed),
    failed ? `${rows.filter((o) => o.qc.fails).length} order(s) held` : 'all clear', '', ''];
  return repSec('Inspection register', `${rows.length} inspection sheet${rows.length === 1 ? '' : 's'}`,
    repTable(cols, body, foot, 'No inspection sheet has been filled in yet.'), no);
}

/* ── the sheet ───────────────────────────────────────────── */

/**
 * The firm, as it is printed.
 *
 * Name, address, GSTIN and contact come from Settings → Documents - the same
 * block a tax invoice uses, so a register and an invoice cannot disagree about
 * who issued them. Blank fields simply do not appear; nothing is invented.
 */
function repFirm() {
  const c = (S.d.settings && S.d.settings.company) || {};
  const lines = [];
  if (c.address) lines.push(String(c.address).split('\n').filter(Boolean).join(', '));
  const place = [c.city, c.state, c.pincode].filter(Boolean).join(' · ');
  if (place) lines.push(place);
  const ids = [c.gstin ? `GSTIN ${c.gstin}` : '', [c.phone, c.email].filter(Boolean).join(' · ')]
    .filter(Boolean).join('  ·  ');
  if (ids) lines.push(ids);
  return { name: c.name || 'ARS Solartech', lines };
}

/** The label/value strip under the masthead: what this sheet is, in four facts. */
function repMetaStrip(items) {
  return `<div class="rep-meta">${items
    .map(([k, v]) => `<span><i>${esc(k)}</i> <b>${v}</b></span>`)
    .join('')}</div>`;
}

/**
 * The masthead.
 *
 * The lockup already carries the firm's name and the line under it, so the
 * block beside it holds only what a logo cannot say: where the firm is, its
 * GSTIN, and how to reach it. `plain` drops that block on documents that print
 * both parties in full a few lines lower (an invoice), so the address is not
 * stated twice on one page.
 */
function repHead(meta, stampNo, plain) {
  const firm = repFirm();
  return `<header class="rep-head">
    <div class="rep-brand">
      <img class="rep-logo" src="/ars-logo-full.png" alt="ARS Solartech - All Renewable Solutions" />
      ${plain || !firm.lines.length ? '' : `<div class="rep-firm">${firm.lines
        .map((l) => `<span>${esc(l)}</span>`).join('')}</div>`}
    </div>
    <div class="rep-title">
      <h1>${esc(meta.title)}</h1>
      <p>${esc(meta.sub)}</p>
      <span class="rep-no">${esc(stampNo || repDocNo(meta.code))}</span>
    </div>
  </header>
  ${repMetaStrip(meta.meta || [
    ['As on', esc(repDate(S.d && S.d.today))],
    ['Document', esc(stampNo || repDocNo(meta.code))],
  ])}`;
}

/**
 * The foot.
 *
 * "Prepared by <person>" was wrong for a register: the sheet is produced by the
 * system from the register, not typed by whoever happened to press Print, and a
 * name there reads as an author who may not have seen it. So the foot names the
 * system, the minute, and the document number - the three facts an auditor
 * actually uses. Who changed what lives in the audit log, not on the paper.
 */
function repFoot(meta) {
  const firm = repFirm();
  return `<footer class="rep-foot">
    <span>${esc(firm.name)} · All Renewable Solutions</span>
    <span class="rep-foot-doc">${esc(meta.docNo || repDocNo(meta.code))}</span>
    <span>Generated by ARS · ${esc(repStamp())}</span>
  </footer>`;
}

function repFrame(meta, sections, tail, opts = {}) {
  return `<div class="rep${opts.editing ? ' editing' : ''}">
    <div class="rep-bar no-print">
      <a class="rep-back" href="${esc((opts.back && opts.back.href) || '#/reports')}"
        title="${esc((opts.back && opts.back.title) || 'Every report in one place')}">
        ${icon('chevron')}<span>${esc((opts.back && opts.back.label) || 'Back')}</span>
      </a>
      <div class="rep-bar-mid">${opts.mid || ''}</div>
      <span class="rep-bar-actions">
        <span class="hint" data-doc-typing hidden></span>
        ${opts.bar || ''}
        ${opts.pdfHref
          ? `<a class="btn primary small" href="${esc(opts.pdfHref)}" download
               title="A4 · the same file the customer is mailed">${icon('download')}<span>Download PDF</span></a>`
          : opts.pdf
          ? `<button class="btn primary small" data-act="doc-download" data-kind="${esc(opts.pdf.kind)}" data-id="${esc(opts.pdf.id)}"
               title="A4 · the same file the customer is mailed, edits and all">${icon('download')}<span>Download PDF</span></button>`
          : `<button class="btn primary small" data-act="report-print"
               title="Choose “Save as PDF” in the print dialog to keep a copy">${icon('download')}<span>Download PDF</span></button>`}
      </span>
    </div>
    ${opts.sent || ''}
    <div class="rep-sheet">
      ${opts.cover || repHead(meta, meta.docNo, meta.plain)}
      ${sections.join('')}
      ${tail || ''}
      ${repFoot(meta)}
    </div>
    ${opts.side || ''}
  </div>`;
}

/**
 * One customer's statement of account.
 *
 * The rows and the four figures come from the server, built by the same function
 * that paints the PDF: a statement is the one sheet where a rupee of drift
 * between what the screen says and what the customer was mailed gets argued
 * about on the phone, so there is one model and two ways of drawing it.
 */
function loadStatement(id) {
  if (S.statement && S.statement.id === id && (S.statement.loading || S.statement.data || S.statement.error)) return;
  S.statement = { id, loading: true, data: null, error: '' };
  api('/api/statement/' + encodeURIComponent(id))
    .then((res) => {
      if (!S.statement || S.statement.id !== id) return;
      S.statement = { id, loading: false, data: res.statement || null, error: '' };
      render();
    })
    .catch((e) => {
      if (!S.statement || S.statement.id !== id) return;
      S.statement = { id, loading: false, data: null, error: e.message || 'Could not be built' };
      render();
    });
}

function viewStatement(id) {
  const C = S.customers || {};
  if (!C.rows && !C.loading) loadCustomers();
  loadStatement(id);

  const st = S.statement && S.statement.id === id ? S.statement : { loading: true };
  const data = st.data;
  const customer = (C.rows || []).find((c) => c.id === id);

  const picker = (C.rows || []).length > 1
    ? `<label class="rep-switch no-print"><span>Customer</span>
        <select data-statement-customer aria-label="Open another customer's statement">
          ${(C.rows || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))
            .map((c) => `<option value="${esc(c.id)}" ${c.id === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select></label>`
    : '';

  const canPriced = cap('order') || cap('send');
  const meta = {
    title: 'Statement of account',
    sub: (data && data.buyer && data.buyer.name) || (customer && customer.name) || 'Customer',
    code: 'STM',
    docNo: (data && data.docNo) || 'STMT',
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Customer', esc((data && data.buyer && data.buyer.name) || (customer && customer.name) || '-')],
      ['GSTIN', esc((data && data.buyer && data.buyer.gstin) || (customer && customer.gstin) || '-')],
      ['Orders', String((data && data.summary && data.summary[0] && data.summary[0][1]) || '-').split('·')[0].trim()],
    ],
  };

  let body;
  if (st.error) {
    body = `<section class="rep-sec">
      <div class="empty" style="padding:30px 4px">${esc(st.error)}
        <div style="margin-top:12px"><a class="btn ghost small" href="#/customers">Back to customers</a></div>
      </div></section>`;
  } else if (!data) {
    body = `<section class="rep-sec"><div class="empty" style="padding:30px 4px">Building the statement…</div></section>`;
  } else {
    const rows = data.rows || [];
    const total = (k) => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
    body = `<section class="rep-sec">
      <div class="rep-sec-head"><h2><span class="rep-sec-no">1</span>Invoices</h2>
        <span>${rows.length} document${rows.length === 1 ? '' : 's'}</span></div>
      <div class="rep-sum">${(data.summary || []).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      <table class="rep-table">
        <thead><tr><th>Invoice</th><th>Date</th><th>Order</th><th class="num">Qty (MT)</th>
          <th class="num">Rate</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr>
            <td><b>${esc(r.no)}</b>${r.project ? `<small>${esc(r.project)}</small>` : ''}</td>
            <td>${esc(r.date)}</td>
            <td class="mono">${esc(r.order)}</td>
            <td class="num">${n1(r.qty)}</td>
            <td class="num">${r.rate === null ? 'not priced' : esc(inr(r.rate))}</td>
            <td class="num">${esc(inr(r.basic))}</td>
            <td class="num">${r.total === null ? '-' : esc(inr(r.tax))}</td>
            <td class="num"><b>${esc(inr(r.total))}</b></td>
          </tr>`).join('')
          : `<tr><td colspan="8" class="empty">No invoice has been raised against this customer yet.</td></tr>`}
        </tbody>
        ${rows.length ? `<tfoot><tr><td colspan="3"><b>Total invoiced</b></td>
          <td class="num"><b>${n1(total('qty'))}</b></td>
          <td></td><td class="num"><b>${esc(inr(total('basic')))}</b></td>
          <td class="num"><b>${esc(inr(total('tax')))}</b></td>
          <td class="num"><b>${esc(inr(total('total')))}</b></td></tr></tfoot>` : ''}
      </table>
      <p class="rep-note">${esc(data.note || '')}</p>
    </section>`;
  }

  return repFrame(meta, [body], '', {
    back: { href: '#/customers', label: 'Customers', title: 'Back to the customer master' },
    mid: picker,
    pdfHref: canPriced ? `/api/statement/${encodeURIComponent(id)}/pdf?download=1` : '',
  });
}

/* Lines to sign. An order file that leaves the building is a record of an
 * agreement, so it has somewhere for the names to go - written by hand, which is
 * what a signature is for. The issuer line says who the paper is from; the
 * person who printed it is not the point. */
function repSign(labels) {
  const [a, b, c] = labels || ['For ARS Solartech', 'Checked by', 'Customer acknowledgement'];
  const line = (label) => `<div><span>${esc(label)}</span><b>\u00a0</b></div>`;
  return `<div class="rep-sign">${line(a)}${line(b)}${line(c)}</div>`;
}

/** The order's own file: everything about one order on one sheet. */
/**
 * Section 05 - the shop floor check - and the certificate that is only that
 * section. One body, two documents: the sheet that carries it as part of the
 * order, and the inspection certificate the QC desk hands over on its own.
 */
function repInspectionBody(o, pairFn) {
  const q = o.qc;
  const pair = pairFn || ((k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`);
  if (!q || !q.n) {
    return `<p class="rep-note">No inspection sheet has been filled in for this order yet. Lines checked,
      failures and the verdict are entered on the order, and this certificate is drawn from them.</p>`;
  }
  const verdict = q.fails ? repTag(`${q.fails} failed`, 'red') : repTag('cleared', 'green');
  // The counts are the register's. Who checked it, and what they wrote about it,
  // are words on the certificate - the two lines the pencil may type on here.
  const remark = q.remark || (Array.isArray(q.failed) && q.failed.length
    ? `Failed: ${q.failed.join(', ')}` : 'Nothing failed.');
  return `<div class="rep-grid three">
      ${pair('Lines checked', String(q.n))}
      ${pair('Failed', String(q.fails || 0))}
      ${pair('Verdict', verdict)}
      ${pair('Checked by', esc(q.by || '-'), 'qc.checkedBy')}
      ${pair('On', esc(fmt(q.at)))}
      ${pair('Stage signed off', (o.a && o.a.qc) ? esc(fmt(o.a.qc)) : 'not signed off')}
    </div>
    <p class="rep-remarks"><b>Remarks</b> ${docVal('qc.remark', esc(remark))}</p>`;
}

function repInspectionSec(o) {
  return repSec('Inspection', 'the shop floor check before loading', repInspectionBody(o));
}

/** The inspection certificate on its own: the same section, and nothing else. */
function viewReportQc(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) return '';
  const meta = {
    title: `Inspection certificate ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'QC',
    docNo: `ARS/QC/${o.id}`,
    bar: '',
    meta: [['As on', esc(repDate(S.d && S.d.today))], ['Order', esc(o.id)]],
  };
  return repFrame(meta, [repInspectionSec(o)], repSign(['Inspected by', 'Checked by', 'Approved by']), {});
}

/**
 * The customer's copy: what was ordered, what is coming, and what was checked.
 *
 * It is a different document from the internal file, not the same one with a
 * different heading. The internal file is how the office runs the job - every
 * stage against its plan, who holds it, what slipped, the office's own remarks
 * and the inspection's findings. None of that is a customer's business. What is:
 * the order as agreed, at what rate, what has been delivered and what is left,
 * and whether the load was checked before it left.
 */
function viewReportCustomer(id, opts = {}) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) return '';
  const disp = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const val = orderValue(o);
  const sent = disp.reduce((sum, d) => sum + (Number(d.qty) || 0), 0);
  const meta = {
    title: `Order confirmation ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'CNF',
    docNo: `ARS/CNF/${o.id}`,
    bar: opts.bar || '',
    meta: [['As on', esc(repDate(S.d && S.d.today))], ['Order', esc(o.id)]],
  };
  // The words on this copy are the same words as on the office's: a project
  // name corrected here is corrected on both, because it is one order. The
  // figures are not - quantity and value are worked out from the rate.
  const pair = (k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`;
  const ordered = `<div class="rep-grid">
      ${pair('Project', esc(o.project || '-'), 'order.project')}
      ${pair('Structure', esc(o.structure_type || '-'), 'order.structure')}
      ${pair('Capacity', o.kwp ? `${n1(o.kwp)} kWp` : '-', 'order.capacity')}
      ${pair('Quantity', docNum('mt', `${orderMt(o.mt)} MT`))}
      ${pair('Rate', val.rate === null ? 'not recorded' : `${inr(val.rate)} / MT`)}
      ${pair('Order value', val.basic === null ? '-' : inr(val.basic))}
      ${pair('PO date', esc(fmt(o.po_date)), 'order.poDate')}
      ${pair('Delivery by', esc(fmt(o.due_date)), 'order.dueDate')}
      ${pair('Our reference', esc(o.id), 'refs.ourRef')}
    </div>`;
  const rows = disp.map((d) => [
    `<b class="mono">${esc(d.batch || d.id)}</b>`,
    n1(d.qty),
    d.adate ? esc(fmt(d.adate)) : `planned ${esc(fmt(d.pdate))}`,
    esc(d.vehicle || '-'),
    [d.invoice ? `Invoice ${esc(d.invoice)}` : 'Challan', d.eway ? `E-way ${esc(d.eway)}` : '']
      .filter(Boolean).join(' · '),
  ]);
  const deliveries = disp.length
    ? repTable(
      [{ h: 'Delivery', w: 18 }, { h: 'Qty (MT)', w: 14, num: true }, { h: 'Date', w: 22 },
        { h: 'Vehicle', w: 20 }, { h: 'Papers', w: 26 }],
      rows,
      [`<b>${disp.length} load${disp.length === 1 ? '' : 's'}</b>`, n1(sent), '',
        '', `${orderMt(Math.max(0, (Number(o.mt) || 0) - sent))} MT to come`],
      'Nothing has been dispatched yet.',
    )
    : `<p class="rep-note">Nothing has been dispatched yet. The first load will be listed here, with its
        vehicle and its papers.</p>`;
  const q = o.qc;
  const quality = q && q.n
    ? `<div class="rep-grid three">
        ${pair('Lines inspected', String(q.n))}
        ${pair('Result', q.fails ? repTag(`${q.fails} put right`, 'amber') : repTag('all cleared', 'green'))}
        ${pair('Inspected on', esc(fmt(q.at)))}
      </div>`
    : `<p class="rep-note">The inspection happens before the first load leaves. Its result is added to this
        page when it is done.</p>`;
  const terms = String((S.d.settings && S.d.settings.company && S.d.settings.company.terms) || '').trim();
  const termsSec = [repSec('Terms', 'as agreed with the order',
    `<p class="rep-terms">${docVal('terms', terms ? esc(terms).replace(/\n/g, '<br />') : 'No terms recorded for this workspace yet - press Edit and write them.')}</p>`)];
  return repFrame(meta, [
    repSec('What was ordered', 'the order as agreed', ordered),
    repSec('Deliveries', 'what has gone, and what is still to come', deliveries),
    repSec('Quality', 'checked before the load leaves', quality),
    ...termsSec,
  ], repSign(['For ARS Solartech', 'Received by the customer']), opts);
}

/**
 * The customer's confirmation on its own page - what its row's Print opens, and
 * the only way to print this document rather than the office file behind it.
 */
function viewReportCustomerPage(id) {
  loadDocs();
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  return viewReportCustomer(o.id, {
    bar: docBar('customer', o.id),
    sent: docSentLine('customer', o.id),
    editing: docEditing('customer', o.id),
    pdf: { kind: 'customer', id: o.id },
    back: { href: `#/report/order/${encodeURIComponent(o.id)}`, label: 'Back to the order' },
    mid: `<span class="rep-bar-note">Customer order report ${esc(o.id)} - no stages, no office remarks</span>`,
  });
}

function viewReportOrder(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  loadDocs();
  const editing = docEditing('order', o.id);
  const meta = {
    title: `Order ${o.id}`,
    sub: `${o.customer || 'Customer'} · ${o.project || 'order file'}`,
    code: 'ORD',
    docNo: `ARS/ORD/${o.id}`,
    bar: docBar('order', o.id),
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Order', esc(o.id)],
    ],
  };
  // `key` names the line for the pencil. A line with no key is a figure the
  // register owns - quantity, money - and typing over it on paper would only
  // put the sheet out of step with the book it came from.
  const pair = (k, v, key) => `<div class="rep-pair"><i>${esc(k)}</i><b>${key ? docVal(key, v) : v}</b></div>`;
  const particulars = `<div class="rep-grid">
    ${pair('Customer', esc(o.customer || '-'), 'buyer.name')}
    ${pair('Project', esc(o.project || '-'), 'order.project')}
    ${pair('Structure', esc(o.structure_type || '-'), 'order.structure')}
    ${pair('Capacity', o.kwp ? `${n1(o.kwp)} kWp` : '-', 'order.capacity')}
    ${pair('Quantity', `${orderMt(o.mt)} MT`)}
    ${pair('Priority', esc(o.priority || '-'), 'order.priority')}
    ${pair('PO date', esc(fmt(o.po_date)), 'order.poDate')}
    ${pair('Confirmed', esc(fmt(o.conf_date)), 'order.confDate')}
    ${pair('Due date', esc(fmt(o.due_date)), 'order.dueDate')}
    ${pair('Sales owner', esc(o.sales_owner || '-'), 'order.salesOwner')}
    ${pair('Stage now', esc((o.live && o.live.stage) || '-'))}
    ${pair('Status', repStatus(o), 'order.status')}
  </div>
  ${o.remarks ? `<p class="rep-remarks"><b>Remarks</b> ${docVal('notes', esc(o.remarks))}</p>` : ''}`;

  const stages = (S.d.meta.stages || []).filter((m, i, a) => a.findIndex((x) => x.key === m.key) === i);
  const stageRows = stages.map((m) => {
    const planned = m.key === 'sal' ? o.conf_date : o.live && o.live.plan ? o.live.plan[m.key] : null;
    const actual = (o.a && o.a[m.key]) || null;
    const slip = planned && actual ? daysBetween(planned, actual) : null;
    return [
      esc(m.label || m.key),
      esc(m.dept || '-'),
      esc(fmt(planned)),
      actual ? esc(fmt(actual)) : repTag('pending', 'grey'),
      slip === null ? '-' : slip > 0 ? repTag(`${slip}d late`, 'red') : slip < 0 ? `${Math.abs(slip)}d early` : 'on time',
    ];
  });
  const stageTable = repTable(
    [{ h: 'Stage', w: 30 }, { h: 'Department', w: 18 }, { h: 'Planned', w: 17 },
      { h: 'Actual', w: 17 }, { h: 'Against plan', w: 18 }],
    stageRows, null, 'No stages configured.');

  const mine = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const dispRows = mine.map((d) => [
    `<b class="mono">${esc(d.batch || d.id)}</b>`,
    n1(d.qty),
    esc(fmt(d.pdate)),
    d.adate ? esc(fmt(d.adate)) : repTag('pending', 'amber'),
    esc(d.vehicle || '-'),
    esc(d.transporter || '-'),
    [d.invoice ? `Inv ${esc(d.invoice)}` : '', d.eway ? `E-way ${esc(d.eway)}` : '', d.lr ? `LR ${esc(d.lr)}` : '']
      .filter(Boolean).join(' · ') || '-',
  ]);
  const sent = mine.reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const dispTable = repTable(
    [{ h: 'Batch', w: 12 }, { h: 'Qty', w: 8, num: true }, { h: 'Planned', w: 12 }, { h: 'Actual', w: 12 },
      { h: 'Vehicle', w: 16 }, { h: 'Transporter', w: 16 }, { h: 'Papers', w: 24 }],
    dispRows,
    [`<b>${mine.length} load${mine.length === 1 ? '' : 's'}</b>`, n1(sent), '', '', '', '', `${orderMt(Math.max(0, (Number(o.mt) || 0) - sent))} MT to go`],
    'Nothing dispatched on this order yet.');

  const qcBody = repInspectionBody(o, pair);

  const val = orderValue(o);
  const valueBody = val.rate === null
    ? `<div class="rep-grid">
        ${pair('Rate', docNum('rate', 'not recorded'))}
        ${pair('Quantity', docNum('mt', `${n1(val.mt)} MT`))}
        ${pair('Order value', 'no value until the rate is entered')}
      </div>
      <p class="rep-note">This order has no rate recorded, so it has no value and no lorry on it can be
        invoiced. Press Edit and type the rate here - it is written to the order, and every document that
        mentions money reads it from there.</p>`
    : `<div class="rep-grid">
        ${pair('Rate', docNum('rate', `${inr(val.rate)} / MT`))}
        ${pair('Quantity', docNum('mt', `${n1(val.mt)} MT`))}
        ${pair('Order value', inr(val.basic))}
        ${pair('GST', docNum('gst', val.gst === null ? 'not recorded' : `${val.gst}%`))}
        ${pair('GST amount', val.tax === null ? '-' : inr(val.tax))}
        ${pair('Order total', inr(val.total))}
        ${pair('Invoiced on lorries', inr(val.sentValue))}
        ${pair('Balance to invoice', inr(val.balance))}
      </div>
      <p class="rep-note">${n1(val.sent)} MT of ${n1(val.mt)} MT has left. Each lorry's invoice is its quantity
        against this rate, so the figures move together when the order is re-priced.</p>`;

  const sections = [
    repSec('Particulars', `${orderMt(o.mt)} MT · ${o.kwp ? n1(o.kwp) + ' kWp' : 'capacity not recorded'}`, particulars),
    repSec('Value', val.rate === null ? 'not priced' : `${inr(val.rate)} per MT`, valueBody),
    repSec('Production stages', 'planned against actual', stageTable),
    repSec('Dispatches', `${mine.length} load${mine.length === 1 ? '' : 's'} · ${n1(sent)} MT sent`, dispTable),
    repInspectionSec(o),
  ];
  return repFrame(meta, sections, repSign(), {
    bar: meta.bar,
    mid: repOrderSwitch(o.id),
    back: {
      href: `#/report/order/${encodeURIComponent(o.id)}`,
      label: 'Documents',
      title: 'Everything that can be taken out of this order',
    },
    sent: docSentLine('order', o.id),
    editing,
    pdf: { kind: 'order', id: o.id },
  });
}

const REP_SECTIONS = [
  ['01', 'Summary', 'the book at a glance'],
  ['02', 'Order book', 'every order, and who holds it'],
  ['03', 'Dispatch register', 'every lorry load'],
  ['04', 'Invoice register', 'numbers, taxable value and tax'],
  ['05', 'Inspection register', 'what was checked, and what failed'],
];

function repSingleHtml(kind) {
  const meta = REPORTS[kind];
  if (!meta) return viewReports();
  const orders = S.d.orders || [];
  const disp = S.d.dispatches || [];
  const docNo = repDocNo(meta.code);

  if (kind === 'full') {
    const mt = orders.reduce((s, o) => s + (Number(o.mt) || 0), 0);
    const sent = disp.reduce((s, d) => s + (Number(d.qty) || 0), 0);
    const late = orders.filter(repIsPastDue).length;
    const invoices = disp.filter((d) => d.invoice).length;
    const figures = [
      [String(orders.length), 'orders on the book', `${orders.filter((o) => o.status === 'open').length} open · ${late} past due`],
      [n1(mt), 'MT booked', 'across every order'],
      [n1(sent), 'MT despatched', `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`],
      [String(invoices), 'invoices raised', 'with a number on them'],
    ];
    // A slim running line at the top of every section page: on a six-page pack
    // the reader who drops it on the floor should still know whose it is and
    // which document it belongs to.
    const run = `<div class="rep-run"><span>${esc(repFirm().name)}</span><span>${esc(docNo)}</span></div>`;
    const secs = [
      repSummarySec('01'), repOrdersSec('02'), repDispatchSec('03'), repInvoicesSec('04'), repQcSec('05'),
    ].map((html) => html.replace('<section class="rep-sec">', `<section class="rep-sec">${run}`));
    return repFrame({ ...meta, docNo }, secs,
      repSign(['For ARS Solartech', 'Checked by', 'Approved by']),
      { cover: repCover({ ...meta, docNo }, REP_SECTIONS, figures) });
  }

  const single = kind === 'orders' ? repOrdersSec()
    : kind === 'dispatch' ? repDispatchSec()
      : kind === 'invoices' ? repInvoicesSec()
        : repQcSec();
  const count = kind === 'orders'
    ? `${orders.length} order${orders.length === 1 ? '' : 's'}`
    : kind === 'dispatch'
      ? `${disp.length} lorry load${disp.length === 1 ? '' : 's'}`
      : kind === 'invoices'
        ? `${disp.filter((d) => d.invoice).length} invoice${disp.filter((d) => d.invoice).length === 1 ? '' : 's'}`
        : `${orders.filter((o) => o.qc && o.qc.n).length} inspection sheet${orders.filter((o) => o.qc && o.qc.n).length === 1 ? '' : 's'}`;
  return repFrame({
    ...meta,
    docNo,
    meta: [
      ['As on', esc(repDate(S.d && S.d.today))],
      ['Records', esc(count)],
    ],
  }, [single]);
}

/**
 * The projects on the reports page, filtered by what is typed.
 *
 * A register answers "what is on the book"; this answers the other question, the
 * one that sends somebody hunting through Orders: "give me that one project's
 * file". Every order is a project for a customer, so the row shows both, and
 * what it opens is the same sheet the drawer's Report button prints.
 *
 * The list is capped at 24 rows on screen so a hundred-and-fifty-order workspace
 * does not turn the hub into a scroll; the full report and the registers are
 * still every row, and the box narrows the list in place.
 */
/**
 * The four things that happen to every order, as one line of dots.
 *
 * A stage name alone ("Material procurement") says where the order is but not
 * how far it has come; four checkpoints say both, and they are read off the
 * dates that are already on the order rather than stored a second time.
 */
// [what the eye reads, the key the dates are stored under, what it is waiting
// for when it has not happened yet]
const REP_STEPS = [
  ['Booked', 'sal', 'booking'],
  ['Production', 'pro', 'production'],
  ['QC', 'qc', 'QC'],
  ['Dispatched', 'dsp', 'dispatch'],
];

function repStepDone(o, key) {
  const a = o.a || {};
  const hasLorry = (S.d.dispatches || []).some((d) => d.order_id === o.id && d.adate);
  if (key === 'sal') return !!(o.conf_date || a.sal);
  if (key === 'pro') return !!(a.pf || a.ps);
  if (key === 'qc') return !!(a.qc || (o.qc && o.qc.n));
  if (key === 'dsp') return !!(a.dsp || hasLorry);
  return false;
}

/** The line of dots, with the checkpoint the order is standing on marked. */
function repSteps(o, wide) {
  const done = REP_STEPS.map(([, k]) => repStepDone(o, k));
  const at = done.indexOf(false);
  return `<span class="rr-steps${wide ? ' wide' : ''}">${REP_STEPS.map(([label], i) => {
    const cls = done[i] ? ' done' : i === at ? ' here' : '';
    return `<i class="rr-step${cls}"><s></s><em>${label}</em></i>`;
  }).join('')}</span>`;
}

/** Where the order stands, in the colour the dashboard already uses for it. */
function repStageTone(o) {
  const status = String((o && o.status) || '').trim().toLowerCase();
  if (status === 'closed' || status === 'cancelled') return 'grey';
  const rag = (o.live && o.live.rag) || '';
  return rag === 'RED' || rag === 'LATE' ? 'red' : rag === 'AMBER' ? 'amber' : 'green';
}

/**
 * Every order, as a row you open.
 *
 * The row carries what somebody scanning the book needs before they click: who
 * it is for, what it is, how far it has got, and what state it is in. The small
 * buttons on the right are the three documents that are asked for most - print,
 * PDF, invoice - so the common errand is one click, not three.
 */
function repPickRows() {
  const q = String(S.repPick || '').trim().toLowerCase();
  const status = String(S.repStatus || '').trim();
  const all = (S.d.orders || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!all.length) {
    return `<p class="sub-line" style="margin:0;padding:4px 2px">No orders yet - raise one from
      <a href="#/orders">Orders</a> and its file appears here.</p>`;
  }
  const byStatus = status
    ? all.filter((o) => String((o.live && o.live.stage) || 'not started') === status)
    : all;
  const hit = !q ? byStatus : byStatus.filter((o) => [o.id, o.ref, o.customer, o.project, o.structure_type, o.sales_owner]
    .some((v) => String(v || '').toLowerCase().includes(q)));
  if (!hit.length) {
    const why = status ? ` in “${esc(status)}”` : '';
    return `<p class="sub-line" style="margin:0;padding:4px 2px">Nothing matches${why}${q ? ` “${esc(S.repPick)}”` : ''}.</p>`;
  }
  return hit.map((o) => {
    const inv = (S.d.dispatches || []).filter((d) => d.order_id === o.id && d.invoice)
      .sort((a, b) => String(a.adate || '').localeCompare(String(b.adate || '')))[0];
    return `<div class="rep-row" data-act="rep-open" data-id="${esc(o.id)}" role="button" tabindex="0">
      <span class="rr-id">${esc(o.id)}</span>
      <span class="rr-main">
        <b>${esc(o.customer || '-')}</b>
        <small>${esc(o.project || 'order file')} · ${orderMt(o.mt)} MT</small>
      </span>
      ${repSteps(o)}
      <span class="rr-status ${repStageTone(o)}">${esc((o.live && o.live.stage) || 'not started')}</span>
      <span class="rr-due">${esc(fmt(o.due_date))}</span>
      <span class="rr-acts">
        <button type="button" class="icon-btn" data-act="rep-sheet" data-id="${esc(o.id)}"
          title="The A4 sheet - print it or save it as PDF" aria-label="Print the A4 sheet">${icon('file')}</button>
        <button type="button" class="icon-btn" data-act="rep-pdf" data-id="${esc(o.id)}"
          title="Download the PDF" aria-label="Download the PDF">${icon('download')}</button>
        ${inv ? `<button type="button" class="icon-btn" data-act="rep-invoice" data-id="${esc(inv.id)}"
          title="Invoice ${esc(inv.invoice)}" aria-label="Open the invoice">${icon('paperclip')}</button>` : ''}
      </span>
      <span class="rep-go" aria-hidden="true">${icon('chevron')}</span>
    </div>`;
  }).join('');
}

/** One element out of a page, for the preview pane: no second drawing. */
function repHtmlOf(html, sel) {
  const host = document.createElement('div');
  host.innerHTML = html;
  const el = host.querySelector(sel);
  return el ? el.outerHTML : '';
}

/**
 * Is this document finished enough to be downloaded?
 *
 * A document is made of facts - a lorry that has left, an invoice number, an
 * inspection that was filled in - and until those exist the sheet is a draft.
 * The draft can still be previewed (that is how you see what is missing), but
 * the Download is only offered when the document is real, and says in two words
 * what it is waiting for when it is not.
 */
function repDocState(o, doc, lorry) {
  const ready = { ready: true, note: 'Ready for download' };
  if (doc === 'history') return { ready: false, note: 'A log, not paper' };
  if (doc === 'invoice') {
    if (!lorry) return { ready: false, note: 'No lorry yet' };
    return lorry.invoice ? ready : { ready: false, note: 'Invoice number pending' };
  }
  if (doc === 'lorry') {
    if (!lorry) return { ready: false, note: 'No lorry yet' };
    return lorry.adate ? ready : { ready: false, note: 'Not dispatched yet' };
  }
  if (doc === 'qc') {
    return o.qc && o.qc.n ? ready : { ready: false, note: 'Inspection pending' };
  }
  // The sheet is the whole order, so it is complete when the order is: every
  // checkpoint walked. Before that it prints as a draft, and the first thing
  // still missing names itself.
  const waiting = REP_STEPS.find(([, key]) => !repStepDone(o, key));
  return waiting ? { ready: false, note: `Waiting for ${waiting[2]}` } : ready;
}

/** The order's own sheet, small, for the preview beside the list. */
function repSheetPreview(id) {
  return repHtmlOf(viewReportOrder(id), '.rep-sheet');
}

/**
 * One order: what can be taken out of it on the left, the chosen document on
 * the right.
 *
 * The sheet answers "show me the order". This page answers the question before
 * it - which document do you want? - and choosing one draws it in the pane
 * beside, so the choice is made looking at what you get. Nothing downloads
 * until the Download in the pane's own bar is pressed: the list chooses, the
 * pane acts. The pencil on that bar edits whatever is drawn - the order, or the
 * invoice of one lorry - and saves it to the document itself.
 */
function viewReportOrderDocs(id) {
  const o = (S.d.orders || []).find((x) => x.id === id);
  if (!o) {
    return `<div class="empty" style="padding:60px 12px">
      That order is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  const disp = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .sort((a, b) => String(a.adate || a.pdate || '').localeCompare(String(b.adate || b.pdate || '')));
  const priced = cap('order') || cap('send');
  const sent = disp.reduce((sum, d) => sum + (Number(d.qty) || 0), 0);
  const last = disp[disp.length - 1] || null;
  const qc = o.qc || null;
  // Three states, three words: nothing checked yet, checked and clean, checked
  // with something found. "QC Pending" over a sheet full of failures would be a
  // lie the office would have to correct by opening the order.
  const qcBadge = qc && qc.n ? (qc.fails ? 'QC Findings' : 'QC Ready') : 'QC Pending';

  // The pencil is not hidden behind the sending power: the document is the
  // office's own paper, and a refusal (if the server has one) is reported when
  // Save is pressed rather than by making the button disappear.
  const canEdit = cap('order') || cap('send') || cap('qc');
  const lorries = disp.length === 1 ? '1 Lorry' : `${disp.length} Lorry`;

  // Which document is on the right. Every row opens something - a report that
  // cannot be drawn yet shows the blank it would be drawn from, and the way to
  // fill that in - because a row that navigates away is a row that lied about
  // being a report.
  const sel = S.repDoc && typeof S.repDoc === 'object' ? S.repDoc : { doc: 'full', lorry: '' };
  const DOCS = ['full', 'pdf', 'invoice', 'lorry', 'qc', 'history'];
  const doc = DOCS.includes(sel.doc) ? sel.doc : 'full';
  const lorry = disp.find((d) => d.id === sel.lorry) || last;

  // Which document the pane is actually drawing: the customer's confirmation is
  // its own paper, so its pencil, its Save and its Share are its own too.
  const drawnKind = doc === 'pdf' ? 'customer' : doc === 'invoice' && lorry ? 'invoice' : 'order';
  const drawnId = doc === 'invoice' && lorry ? lorry.id : o.id;
  const editing = docEditing(drawnKind, drawnId);
  const editKind = doc === 'invoice' && lorry ? 'invoice' : 'order';
  const editId = doc === 'invoice' && lorry ? lorry.id : o.id;

  /**
   * One row per document, in the order an office asks for them. A row chooses;
   * nothing on this list downloads or navigates.
   */
  const act = (opt) => {
    const attrs = `type="button" ${opt.act || ''}`;
    return `<button class="rep-act${opt.on ? ' on' : ''}${opt.ready ? ' ready' : ' wait'}" ${attrs}
      ${opt.title ? `title="${esc(opt.title)}"` : ''} ${opt.on ? 'aria-current="true"' : ''}>
      <span class="ra-ico">${icon(opt.icon)}</span>
      <span class="ra-main">
        <b>${esc(opt.head)}<span class="ra-badge">${esc(opt.badge)}</span></b>
        <small>${esc(opt.sub)}</small>
      </span>
      <span class="ra-go">
        <span class="ra-go-line">${esc(opt.go)}${icon('chevron')}</span>
        ${opt.ready
        ? `<span class="ra-ready">${icon('check')}Ready for download</span>`
        : opt.note ? `<span class="ra-wait">${esc(opt.note)}</span>` : ''}
      </span>
    </button>`;
  };

  const pick = (kind, lorryId) => `data-act="rep-pick-doc" data-doc="${kind}" data-lorry="${esc(lorryId || '')}"`;
  const pickTitle = 'Opens it here - nothing downloads and nothing navigates until you ask it to';

  const fullState = repDocState(o, 'full');
  const pdfState = repDocState(o, 'pdf');
  const invState = repDocState(o, 'invoice', lorry);
  const lorryState = repDocState(o, 'lorry', lorry);
  const qcState = repDocState(o, 'qc');
  const historyState = { ready: false, note: 'A log, not paper' };

  // The lorry chips only matter when there is more than one load: each invoice
  // is about one lorry, so each one is picked by its number.
  const lorryChips = disp.length > 1 ? `<div class="ra-chips">
      ${disp.map((d) => `<button type="button" class="rep-chip${doc === 'invoice' && lorry && d.id === lorry.id ? ' on' : ''}"
        ${pick('invoice', d.id)} title="Draw the invoice for load ${esc(d.batch || d.id)}">
        ${esc(d.invoice || d.batch || 'challan')}</button>`).join('')}
    </div>` : '';

  // What the pane shows for a document that has nothing to be drawn from yet:
  // the reason, and the one place that would give it something.
  const blank = (head, why, goLabel, goAct) => `<div class="prev-blank">
      <span class="prev-blank-ico">${icon('file')}</span>
      <b>${esc(head)}</b>
      <p>${esc(why)}</p>
      <button type="button" class="btn ghost small" ${goAct}>${esc(goLabel)}${icon('chevron')}</button>
    </div>`;

  const openOrder = `data-act="open-order" data-id="${esc(o.id)}"`;

  // The paper trail: what has actually left this order, from the one record of
  // sends the app already keeps.
  const trail = () => {
    const rows = [];
    const add = (kind, key, what) => {
      const hit = docs().sends[`${docStore(kind)}:${key}`];
      if (hit) rows.push({ what, hit });
    };
    add('order', o.id, 'Order sheet');
    disp.forEach((d) => add('invoice', d.id, d.invoice ? `Invoice ${d.invoice}` : `Challan ${d.batch || d.id}`));
    rows.sort((a, b) => String(b.hit.sent_at).localeCompare(String(a.hit.sent_at)));
    return `<div class="prev-trail">
      ${rows.length ? rows.map(({ what, hit }) => `<div class="prev-trail-row">
          <span class="dot ${hit.channel === 'whatsapp' ? 'amber' : 'green'}"></span>
          <span><b>${esc(what)}</b> - ${esc(hit.channel === 'whatsapp' ? 'handed to WhatsApp' : 'mailed')} ${esc(stampShort(hit.sent_at))}${hit.to_addr ? ` to ${esc(hit.to_addr)}` : ''}</span>
        </div>`).join('') : `<p class="prev-trail-none">Nothing has been sent from this order yet. Every change made to it is on the audit trail.</p>`}
      <button type="button" class="btn ghost small" data-act="rep-history" data-id="${esc(o.id)}">
        ${icon('clock')}<span>Go to the full audit trail</span>${icon('chevron')}</button>
    </div>`;
  };

  const body = doc === 'history' ? trail()
    : doc === 'invoice' && !lorry
      ? blank('No invoice yet', 'An invoice is drawn from one lorry load. Add a dispatch and the invoice for that lorry appears here.',
        'Go to the order to add one', openOrder)
      : doc === 'lorry' && !lorry
        ? blank('No lorry note yet', 'The note is made when a lorry is loaded: vehicle, batch, weight and the signatures on the gate.',
          'Go to the order to add a dispatch', openOrder)
        : doc === 'invoice'
          ? repHtmlOf(viewReportInvoice(lorry.id), '.rep-sheet')
          : doc === 'lorry'
            ? repHtmlOf(viewKit(o.id, lorry.id), '.kit-sheet')
            : doc === 'qc'
              ? repHtmlOf(viewReportQc(o.id), '.rep-sheet')
              : doc === 'pdf'
                ? repHtmlOf(viewReportCustomer(o.id), '.rep-sheet')
                : repSheetPreview(o.id);

  const title = doc === 'invoice'
    ? (lorry ? (lorry.invoice ? `Tax invoice ${lorry.invoice}` : `Challan - load ${lorry.batch || lorry.id}`) : 'Tax invoice')
    : doc === 'lorry' ? (lorry ? `Lorry note - load ${lorry.batch || lorry.id}` : 'Lorry note')
      : doc === 'qc' ? 'Quality inspection certificate'
        : doc === 'pdf' ? `Customer order report ${o.id}`
          : doc === 'history' ? 'Paper trail' : `Internal order dossier ${o.id}`;
  // Which paper this is, in one word, beside the title: the two reports used to
  // look identical, and the only way to tell them apart was a name in a list.
  const KIND = {
    full: ['Internal', 'grey'], pdf: ['For the customer', 'green'], invoice: ['Tax document', 'amber'],
    lorry: ['For the driver', 'blue'], qc: ['Quality', 'amber'], history: ['Internal log', 'grey'],
  };
  const kind = KIND[doc] || KIND.full;
  const eyebrow = doc === 'qc' ? 'Section 05 of the sheet' : doc === 'history' ? 'Paper trail and history'
    : doc === 'pdf' ? 'What the customer is given' : doc === 'full' ? 'The office copy' : 'Live A4 preview';
  const state = doc === 'history' ? { ready: false, note: 'A log, not paper' } : repDocState(o, doc, lorry);

  // Where the missing information is entered, at the end of the preview where
  // the eye already is when it asks "so what do I do now?".
  const goTo = (() => {
    if (doc === 'history') {
      return `<button type="button" class="prev-go-link" data-act="rep-history" data-id="${esc(o.id)}">
        Go to the full audit trail${icon('chevron')}</button>`;
    }
    if (doc === 'invoice' && lorry) {
      return lorry.invoice
        ? `<a class="prev-go-link" href="#/report/invoice/${encodeURIComponent(lorry.id)}">Go to the invoice page${icon('chevron')}</a>`
        : `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to enter the invoice number${icon('chevron')}</button>`;
    }
    if ((doc === 'invoice' || doc === 'lorry') && !lorry) {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to add a dispatch${icon('chevron')}</button>`;
    }
    if (doc === 'lorry') {
      return lorry.adate
        ? `<a class="prev-go-link" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}">Go to the lorry note${icon('chevron')}</a>`
        : `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - this load has not left yet${icon('chevron')}</button>`;
    }
    if (doc === 'qc') {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order to fill in the inspection${icon('chevron')}</button>`;
    }
    if (doc === 'pdf') {
      return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - the delivery schedule and the rate come from it${icon('chevron')}</button>`;
    }
    return `<button type="button" class="prev-go-link" ${openOrder}>Go to the order - stages, remarks and dispatches${icon('chevron')}</button>`;
  })();

  const footNote = doc === 'qc'
    ? 'The inspection is section 05 of the order sheet - it is filled in on the order itself.'
    : doc === 'lorry'
      ? 'The lorry note the driver carries - the same paper that goes in the cab.'
      : doc === 'pdf'
        ? 'Only what the customer needs: no stages, no departments, no office remarks. Download writes this file.'
        : doc === 'history'
          ? 'What has actually left this order, and when.'
          : 'The whole sheet, end to end - the paper itself is A4. Press Edit, then click any line and write.';

  // The pane's own bar: download, edit, save - about the document drawn.
  const dlAttr = state.ready ? '' : 'disabled aria-disabled="true"';
  const dlTitle = state.ready
    ? 'Download this document as a PDF'
    : `Draft only - ${state.note.toLowerCase()}. Preview it, but there is nothing final to download yet.`;
  const dl = doc === 'history' ? ''
    : doc === 'invoice' && lorry
      ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-doc-pdf" data-kind="invoice" data-id="${esc(lorry.id)}"
           title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
      : doc === 'lorry' && lorry
        ? `<a class="btn primary small" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}"
             title="Open the lorry note to print it">${icon('file')}<span>Open to print</span></a>`
        : doc === 'pdf'
          ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-doc-pdf" data-kind="customer" data-id="${esc(o.id)}"
               title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
          : (doc === 'full' || doc === 'qc') && priced
            ? `<button type="button" class="btn primary small" ${dlAttr} data-act="rep-pdf" data-id="${esc(o.id)}"
                 title="${esc(dlTitle)}">${icon('download')}<span>Download</span></button>`
          : '';

  const printBtn = doc === 'history' ? ''
    : doc === 'invoice' && lorry
      ? `<a class="btn ghost small" href="#/report/invoice/${encodeURIComponent(lorry.id)}"
           title="Open the invoice on its own page">${icon('file')}<span>Print</span></a>`
      : doc === 'lorry' && lorry
        ? `<a class="btn ghost small" href="#/kit/${encodeURIComponent(o.id)}/${encodeURIComponent(lorry.id)}"
             title="Open the lorry note on its own page">${icon('file')}<span>Print</span></a>`
        : doc === 'pdf'
          ? `<a class="btn ghost small" href="#/report/customer/${encodeURIComponent(o.id)}"
               title="Open the customer's confirmation on its own page - print or save from there">${icon('file')}<span>Print</span></a>`
          : (doc === 'full' || doc === 'qc')
            ? `<a class="btn ghost small" href="#/report/order/${encodeURIComponent(o.id)}/sheet"
                 title="Open the sheet on its own page - print or save from there">${icon('file')}<span>Print</span></a>`
            : '';

  // Edit and Save are always on the bar, in one place, beside Download: the
  // pencil was hidden behind a power nobody could see, which is the same as not
  // having it.
  // A blank page and a log have nothing to edit: the pencil would open a
  // different document's fields while the pane says there is no document.
  // The inspection certificate can be typed on only when there is an inspection
  // to write about; a pencil over an empty page would be a button that lies.
  const qcTypable = !!(o.qc && o.qc.n);
  const editTarget = doc === 'full' || doc === 'pdf' || (doc === 'qc' && qcTypable) || (doc === 'invoice' && !!lorry);
  const editBtns = canEdit && editTarget
    ? editing
      ? `<button type="button" class="btn primary small" data-act="doc-edit-save"
            title="Keep this edit on the document itself">${icon('check')}<span>Save</span></button>
         <button type="button" class="btn ghost small" data-act="doc-edit-cancel"
            title="Leave it as it was">${icon('chevron')}<span>Cancel</span></button>`
      : `<button type="button" class="btn ghost small" data-act="doc-edit"
            title="Edit any line on this document">${icon('pencil')}<span>Edit</span></button>`
    : '';

  return `<div class="rep-docs-page">
    <div class="rep-docs-top no-print">
      <a class="rep-back" href="#/reports" title="Every report in one place">
        ${icon('chevron')}<span>Back to Reports</span></a>
      <span class="rep-docs-hint no-print">${icon('file')}
        One report, one A4 sheet - each section starts on its own page</span>
    </div>

    <div class="rep-split">
      <div class="card tight rep-order-pane">
        <div class="ro-head">
          ${repOrderSwitch(o.id)}
          <span class="rr-status ${repStageTone(o)}">${esc((o.live && o.live.stage) || 'not started')}</span>
        </div>
        <p class="ro-meta">${orderMt(o.mt)} MT booked · due ${esc(fmt(o.due_date))}${sent ? ` · ${n1(sent)} MT gone` : ''}</p>
        ${repSteps(o, true)}

        <p class="rep-eyebrow">Select document to generate</p>
        <div class="rep-acts">
          ${act({
    on: doc === 'full', icon: 'file', head: 'Internal Order Dossier', badge: 'Office copy',
    sub: 'Everything about the job: particulars, value, every stage against its plan, the lorries and the inspection.',
    go: doc === 'full' ? 'Active Preview' : 'Preview', act: pick('full'), title: pickTitle,
    ready: fullState.ready, note: fullState.note,
  })}
          ${act({
    on: doc === 'pdf', icon: 'users', head: 'Customer Order Report', badge: 'For the customer',
    sub: 'The confirmation the customer is given: what was ordered and at what rate, the deliveries, the quality check and the terms. No internal stages, no office remarks.',
    go: doc === 'pdf' ? 'Active Preview' : 'Preview', act: pick('pdf'), title: pickTitle,
    ready: pdfState.ready, note: pdfState.note,
  })}
          ${act({
    on: doc === 'invoice', icon: 'file', head: 'Tax Invoice', badge: 'Billing',
    sub: lorry
      ? `GST tax invoice for one lorry load, worked out from the rate on the order.${lorry.invoice ? '' : ' This load has no number yet, so it prints as a challan.'}`
      : 'An invoice is drawn from one lorry load - it opens blank until a lorry goes out.',
    go: doc === 'invoice' ? 'Active Preview' : 'Preview', act: pick('invoice', lorry ? lorry.id : ''), title: pickTitle,
    ready: invState.ready, note: invState.note,
  })}
          ${act({
    on: doc === 'lorry', icon: 'truck', head: 'Dispatch & Lorry Note', badge: lorry ? lorries : '0 Lorry',
    sub: 'Delivery challan, vehicle number slip and gate pass for the driver.',
    go: doc === 'lorry' ? 'Active Preview' : 'Preview', act: pick('lorry', lorry ? lorry.id : ''), title: pickTitle,
    ready: lorryState.ready, note: lorryState.note,
  })}
          ${lorryChips}
          ${act({
    on: doc === 'qc', icon: 'check', head: 'Quality Inspection Certificate', badge: qcBadge,
    sub: qc && qc.n
      ? `${qc.n} lines checked${qc.fails ? `, ${qc.fails} failed` : ', nothing failed'} - drawn with the sheet.`
      : 'Pre-dispatch quality check report and dimensions - filled in on the order.',
    go: doc === 'qc' ? 'Active Preview' : 'Preview', act: pick('qc'), title: pickTitle,
    ready: qcState.ready, note: qcState.note,
  })}
          ${act({
    on: doc === 'history', icon: 'clock', head: 'Paper Trail and History', badge: 'Internal log',
    sub: 'Timestamped log of every stage move and every document sent - the office record, not the customer one.',
    go: doc === 'history' ? 'Active Preview' : 'Preview', act: pick('history'), title: pickTitle,
    ready: historyState.ready, note: historyState.note,
  })}
        </div>
      </div>

      <div class="card tight rep-prev-pane">
        <div class="prev-head">
          <div>
            <p class="h-eyebrow">${esc(eyebrow)}</p>
            <div class="prev-title">
              <h3>${esc(title)}</h3>
              <span class="prev-kind ${kind[1]}">${esc(kind[0])}</span>
            </div>
            ${doc === 'history' ? ''
      : state.ready
        ? `<span class="prev-state ok">${icon('check')}Ready for download</span>`
        : `<span class="prev-state wait">${esc(state.note)}</span>`}
          </div>
          <div class="prev-acts">
            ${dl}
            ${editBtns}
            ${printBtn}
            ${cap('send') && editTarget
      ? `<button type="button" class="btn ghost small" data-act="doc-send"
              title="Mail this document to somebody">${icon('send')}<span>Share</span></button>` : ''}
          </div>
        </div>
        ${editing ? `<p class="prev-edit-hint no-print">${icon('pencil')}
          <span>Click any line on the sheet and write over it - then Save, on the bar.</span></p>` : ''}
        <div class="prev-body${doc === 'lorry' ? ' kit' : ''}${editing ? ' editing' : ''}" id="repPreview">${body}</div>
        <p class="prev-foot">${esc(footNote)}</p>
        ${goTo}
      </div>
    </div>
  </div>`;
}

/**
 * The sheet's own project switcher: the bar of an order report can change which
 * order it is showing without going back to the list first.
 */
function repOrderSwitch(currentId) {
  const orders = (S.d.orders || []).slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (orders.length < 2) return '';
  return `<label class="rep-switch no-print"><span>Project</span>
    <select data-report-order aria-label="Open another project's report">
      ${orders.map((o) => `<option value="${esc(o.id)}" ${o.id === currentId ? 'selected' : ''}>${esc(o.id)} - ${esc(o.customer || 'customer')}${o.project ? ' · ' + esc(o.project) : ''}</option>`).join('')}
    </select></label>`;
}

/** The reports page: what can be printed, and what is on each one. */
function viewReports() {
  // Warm the document cache from here: the hub is one click away from every
  // sheet, so by the time one opens its pencil marks and its last send are
  // already in hand and the paper never repaints after it is drawn.
  loadDocs();
  const orders = S.d.orders || [];
  const disp = S.d.dispatches || [];
  const invoices = disp.filter((d) => d.invoice).length;
  const sheets = orders.filter((o) => o.qc && o.qc.n).length;
  const live = orders.filter((o) => !orderIsClosedOrComplete(o)).length;
  const livePct = orders.length ? Math.round((live / orders.length) * 100) : 0;
  const unbilled = disp.filter((d) => !d.invoice).length;
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

  // "1 lorry loads" is the kind of thing that makes a page feel machine-written,
  // so every count on the page is said in words.
  const count = {
    full: many(orders.length, 'order', 'orders'),
    orders: `${orders.length} on the book`,
    dispatch: many(disp.length, 'load', 'loads'),
    invoices: `${invoices} numbered`,
    qc: `${sheets} filled in`,
  };

  const sentLeave = (rows) => rows.filter((d) => d.adate).length;
  const kpi = (opt) => `<div class="rep-kpi${opt.lead ? ' lead' : ''}">
    <div class="rk-top"><span class="rk-k">${esc(opt.label)}</span><span class="rk-ico">${icon(opt.icon)}</span></div>
    <b class="rk-n">${esc(String(opt.value))}</b>
    <div class="rk-foot">${opt.foot || ''}</div>
  </div>`;

  const pill = (text, tone) => `<span class="rk-pill ${tone}">${esc(text)}</span>`;

  // The five cards the page opens on: what is on the book, and the one document
  // that leaves the building for the customer.
  const cards = `<div class="rep-kpis">
    ${kpi({
    label: 'Orders on the book', icon: 'box', value: orders.length,
    foot: `${pill(live ? `${live} active` : 'none active', live ? 'green' : 'grey')}
      <span class="rk-bar" title="${livePct}% of the book is still moving"><i style="width:${livePct}%"></i></span>`,
  })}
    ${kpi({
    label: 'Lorry loads', icon: 'truck', value: disp.length,
    foot: pill(disp.length ? `${many(sentLeave(disp), 'load', 'loads')} gone` : 'No dispatches', disp.length ? 'blue' : 'grey'),
  })}
    ${kpi({
    label: 'Invoices raised', icon: 'file', value: invoices,
    foot: pill(invoices ? (unbilled ? `${unbilled} pending billing` : 'All numbered') : 'Pending billing',
      unbilled ? 'amber' : invoices ? 'green' : 'grey'),
  })}
    ${kpi({
    label: 'Inspection filled', icon: 'check', value: sheets,
    foot: `${pill(sheets ? (orders.some((o) => o.qc && o.qc.n && o.qc.fails) ? 'Findings' : 'Verified') : 'None yet',
    sheets ? (orders.some((o) => o.qc && o.qc.n && o.qc.fails) ? 'amber' : 'green') : 'grey')}
      ${sheets ? `<span class="rk-check">${icon('check')}</span>` : ''}`,
  })}
    ${kpi({
    label: 'Customer report', icon: 'users', value: 'Client Summary', lead: true,
    foot: `<a class="rk-link" href="#/report/full">Export Ledger ${icon('chevron')}</a>`,
  })}
  </div>`;

  /**
   * A register, as a card: what it is, what it holds, how much of it there is.
   * The five used to be five thin rows, which read as a menu; a card says what
   * you get before you click it.
   */
  const doc = (kind) => {
    const meta = REPORTS[kind];
    return `<a class="rep-doc" href="#/report/${kind}">
      <span class="rep-doc-ico">${icon(meta.icon)}</span>
      <span class="rep-doc-main">
        <b>${esc(meta.title)}</b>
        <span>${esc(meta.sub)}</span>
      </span>
      <span class="rep-doc-count">${esc(count[kind])}</span>
      <span class="rep-go" aria-hidden="true">${icon('chevron')}</span>
    </a>`;
  };

  const tab = S.repTab === 'book' ? 'book' : 'orders';
  const stages = [...new Set(orders.map((o) => String((o.live && o.live.stage) || 'not started')))].sort();

  return `<div class="rep-hub">
    ${cards}

    <div class="card tight rep-main">
      <div class="rep-toolbar no-print">
        <div class="set-tabs" role="tablist" aria-label="Reports">
          <button type="button" role="tab" class="set-tab${tab === 'orders' ? ' on' : ''}"
            aria-selected="${tab === 'orders'}" data-act="rep-tab" data-tab="orders">
            ${icon('box')}<span>All orders</span><span class="rep-tab-n">${orders.length}</span></button>
          <button type="button" role="tab" class="set-tab${tab === 'book' ? ' on' : ''}"
            aria-selected="${tab === 'book'}" data-act="rep-tab" data-tab="book">
            ${icon('grid')}<span>Whole book</span></button>
        </div>
        ${tab === 'orders' ? `<div class="rep-tools">
          <select class="rep-status" data-rep-status aria-label="Filter orders by what stage they are at">
            <option value="">All statuses</option>
            ${stages.map((st) => `<option value="${esc(st)}" ${st === S.repStatus ? 'selected' : ''}>${esc(st)}</option>`).join('')}
          </select>
          <label class="search-wrap rep-search">
            ${icon('search')}
            <input class="search" data-rep-search value="${esc(S.repPick || '')}" autocomplete="off"
              placeholder="Search order ID, customer, or project" aria-label="Find an order" />
          </label>
        </div>` : ''}
      </div>

      ${tab === 'orders' ? `
        <div class="rep-list-head">
          <div>
            <b>Recent orders</b>
            <p class="sub-line">Click any order to open its live A4 preview, invoice, lorry note and QC sheet.</p>
          </div>
          <a class="btn ghost small" href="#/report/dispatch"
            title="Every lorry load, with its vehicle, invoice and e-way bill">${icon('box')}<span>Quick Dispatch Pack</span></a>
        </div>
        <div class="rep-pick-list" id="repPickList">${repPickRows()}</div>`
    : `<div class="rep-list-head">
          <div>
            <b>The whole book</b>
            <p class="sub-line">Every register, everything on it - not a page of it.</p>
          </div>
        </div>
        <div class="rep-docs">${doc('full')}${doc('orders')}${doc('dispatch')}${doc('invoices')}${doc('qc')}</div>`}

      <p class="rep-hint-line">Every sheet carries the ARS lockup, a document number and the
        minute it was made, so two copies can be told apart.</p>
    </div>
  </div>`;
}

/**
 * One quotation, as paper.
 *
 * The sheet is drawn here from the same figures the PDF is built from, so what
 * the office checks on screen is what the customer receives. Download and mail
 * both go through the Worker's PDF, because a quotation that leaves the building
 * must be the one document, not two renderings of it.
 */
function viewReportQuote(id) {
  const q = S.qedit && String(S.qedit.id) === String(id) ? S.qedit.quote
    : (S.quotes.rows || []).find((r) => String(r.id) === String(id));
  if (!q) {
    // Opened from a bookmark or a mail before the list was read.
    if (!S.quotes.fresh && !S.quotes.loading) loadQuotes();
    return `<div class="empty" style="padding:60px 12px">
      <span class="empty-ico">${icon('rupee')}</span>
      <div>Reading the quotation…</div>
      <div style="margin-top:12px"><a class="btn ghost small" href="#/quotes">Back to quotations</a></div>
    </div>`;
  }
  const lines = (S.qedit && String(S.qedit.id) === String(id) && (S.qedit.lines || []).length)
    ? S.qedit.lines
    : (QLINE_CACHE[id] || []);
  if (!lines.length && !S.quotes.loading) loadQuoteSheetFor(id);
  const today = (S.d && S.d.today) || '';
  const t = qTotals(lines, q.ohp_pct, q.gst_pct);
  const meta = {
    title: `Quotation ${q.no || ''}`,
    sub: `${q.customer || 'Customer'} · ${q.project || 'offer'}`,
    code: 'SQ',
    docNo: q.no || `ARS/SQ/${id}`,
    bar: '',
    meta: [
      ['As on', esc(repDate(today))],
      ['Ref', esc(q.no || '')],
    ],
  };
  const pair = (k, v) => `<div class="rep-pair"><i>${esc(k)}</i><b>${v}</b></div>`;
  const particulars = `<div class="rep-grid">
    ${pair('Structure', esc(q.structure_type || '-'))}
    ${pair('Capacity', q.kwp ? `${n1(q.kwp)} kWp` : '-')}
    ${pair('Quantity', q.mt ? `${n1(q.mt)} MT` : '-')}
    ${pair('Tables', String(q.tables || 1))}
  </div>`;
  const until = qExpiry(q.sent_on, q.valid_days);
  const rows = lines.map((l, i) => `<tr>
    <td class="mono">${i + 1}</td>
    <td>${esc(l.description || '')}${l.remark ? `<small class="rep-sub">${esc(l.remark)}</small>` : ''}</td>
    <td class="mono">${esc(l.hsn || '-')}</td>
    <td class="num">${n1(l.qty)}</td>
    <td>${esc(l.unit || 'Nos')}</td>
    <td class="num">${inr(l.rate)}</td>
    <td class="num">${inr(qLineAmount(l))}</td>
  </tr>`).join('');
  const sheet = `<div class="rep-sec">
    <h4>What is offered</h4>
    <table class="rep-table">
      <thead><tr><th>#</th><th>Description</th><th>HSN</th><th class="num">Qty</th><th>Unit</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="7" class="dim" style="padding:14px">No lines on this sheet yet.</td></tr>'}</tbody>
    </table>
    <div class="rep-totals">
      <div><span>Basic</span><b>${inr(t.basic)}</b></div>
      <div><span>Overhead &amp; profit (${n1(t.ohpPct)}%)</span><b>${inr(t.ohp)}</b></div>
      <div><span>Taxable value</span><b>${inr(t.taxable)}</b></div>
      <div><span>GST (${n1(t.gstPct)}%)</span><b>${inr(t.gst)}</b></div>
      <div class="grand"><span>Total payable</span><b>${inr(t.total)}</b></div>
    </div>
  </div>
  <div class="rep-sec rep-validity">
    <h4>Validity</h4>
    <p>${until ? `This offer stands until <b>${esc(fmt(until))}</b>.` : 'This offer has no stated validity. Add one before it is sent again.'}</p>
  </div>`;

  return repFrame(meta, [particulars, sheet], '', {
    back: { href: '#/quotes', label: 'Quotations' },
    mid: cap('quote_write') && qState(q, today) !== 'converted'
      ? `<button class="btn ghost small" data-act="quote-open" data-id="${esc(id)}">${icon('pencil')}<span>Edit</span></button>
         ${cap('order') ? `<button class="btn ghost small" data-act="quote-enter" data-id="${esc(id)}">${icon('box')}<span>Enter order</span></button>` : ''}`
      : '',
    pdf: { kind: 'quote', id },
    sent: qState(q, today) === 'converted'
      ? `<div class="rep-sent ok">${icon('check')} Entered as order <b>${esc(q.order_id || '')}</b>.</div>` : '',
  });
}

function loadQuoteSheetFor(id) {
  if (!id) return;
  api(`/api/quotes/${encodeURIComponent(id)}`)
    .then((res) => {
      QLINE_CACHE[id] = res.lines || [];
      if (S.report && String(S.report.id) === String(id)) render();
    })
    .catch(() => {});
}

function viewReport() {
  const r = S.report || {};
  if (r.kind === 'order') {
    return r.part === 'sheet' ? viewReportOrder(r.id) : viewReportOrderDocs(r.id);
  }
  // An invoice is a document about one lorry load, not a register.
  if (r.kind === 'invoice') return viewReportInvoice(r.id);
  // The customer's own document has its own address, so a printed copy is the
  // customer's copy and a bookmark reopens it.
  if (r.kind === 'customer' && r.id) return viewReportCustomerPage(r.id);
  // A quotation is its own paper with its own number, and it exists before any
  // order does - so it gets its own page rather than a row on the report list.
  if (r.kind === 'quote' && r.id) return viewReportQuote(r.id);
  return repSingleHtml(r.kind || 'full');
}

/* ── money ────────────────────────────────────────────────────
 * One price, on the order, and everything else derived from it.
 *
 * The temptation with money is to store totals - an invoice value here, an
 * order value there - and then to spend the rest of the product's life finding
 * the places where two of them disagree. So nothing is stored but ₹/MT and the
 * GST percent on the order; a lorry's invoice is its quantity against that
 * rate, worked out when the sheet is drawn. Change the rate and every document
 * changes with it, together.
 */

function round2(n) {
  const x = Number(n);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
}

/** ₹ with the grouping an Indian invoice uses: ₹12,34,567.00 */
function inr(v) {
  // Absent is a dash, not a zero: "not priced" and "₹0.00" are different
  // claims, and only one of them belongs on paper.
  if (v === null || v === undefined || v === '') return '-';
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  const parts = Math.abs(n).toFixed(2).split('.');
  const digits = parts[0];
  const head = digits.length > 3 ? digits.slice(0, -3) : '';
  const tail = digits.slice(-3);
  const grouped = head ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail : tail;
  return `${n < 0 ? '-' : ''}₹${grouped}.${parts[1]}`;
}

/** ₹12,34,567 → "Twelve lakh thirty-four thousand five hundred sixty-seven" */
const MONEY_ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const MONEY_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function words999(n) {
  const out = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) out.push(`${MONEY_ONES[h]} hundred`);
  if (rest) {
    if (rest < 20) out.push(MONEY_ONES[rest]);
    else out.push(MONEY_TENS[Math.floor(rest / 10)] + (rest % 10 ? '-' + MONEY_ONES[rest % 10] : ''));
  }
  return out.join(' ');
}

/** The amount in words, the way a tax invoice carries it. */
function amountInWords(v) {
  const n = Math.round(Math.abs(Number(v) || 0) * 100);
  const rupees = Math.floor(n / 100);
  const paise = n % 100;
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  const bits = [];
  if (crore) bits.push(`${words999(crore)} crore`);
  if (lakh) bits.push(`${words999(lakh)} lakh`);
  if (thousand) bits.push(`${words999(thousand)} thousand`);
  if (rest) bits.push(words999(rest));
  const main = bits.length ? bits.join(' ') : 'zero';
  // One rupee, two rupees; one paisa, fifty paise. Small thing, but an invoice
  // that says "one rupees" is an invoice somebody else typed.
  const tail = paise ? ` and ${words999(paise)} ${paise === 1 ? 'paisa' : 'paise'}` : '';
  // A line on a document, not a sentence: it begins with a capital and ends in
  // "only", the way an Indian invoice has always read it.
  const text = `${main} ${rupees === 1 ? 'rupee' : 'rupees'}${tail} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The order's own price, or null when nobody has priced it yet. */
function orderRate(o) {
  const r = o ? Number(o.rate) : NaN;
  return Number.isFinite(r) && r > 0 ? r : null;
}
function orderGst(o) {
  const g = o && o.gst !== null && o.gst !== undefined && o.gst !== '' ? Number(o.gst) : NaN;
  return Number.isFinite(g) && g >= 0 ? g : null;
}

/**
 * What one lorry is worth.
 *
 * `basic` is quantity × rate, `tax` is that against the order's GST percent,
 * and `total` is what the customer owes for this load. Anything unpriced comes
 * back null rather than zero: a document must be able to say "not priced",
 * which a number cannot.
 */
function invoiceOf(d, o) {
  const qty = Number(d && d.qty) || 0;
  const rate = orderRate(o);
  const gst = orderGst(o);
  const basic = rate === null ? null : round2(qty * rate);
  const tax = basic === null || gst === null ? null : round2((basic * gst) / 100);
  const total = basic === null ? null : round2(basic + (tax || 0));
  return { qty, rate, gst, basic, tax, total };
}

/** An order's whole value, and how much of it has been invoiced. */
function orderValue(o) {
  const rate = orderRate(o);
  const gst = orderGst(o);
  const mt = Number(o && o.mt) || 0;
  const basic = rate === null ? null : round2(mt * rate);
  const tax = basic === null || gst === null ? null : round2((basic * gst) / 100);
  const sent = (S.d.dispatches || []).filter((d) => d.order_id === o.id)
    .reduce((s, d) => s + (Number(d.qty) || 0), 0);
  const sentValue = rate === null ? null : round2(sent * rate);
  return {
    rate, gst, mt, basic, tax,
    total: basic === null ? null : round2(basic + (tax || 0)),
    sent, sentValue,
    balance: basic === null ? null : round2(basic - sentValue),
  };
}

/** A state name, folded, for comparing two of them. */
function foldState(v) {
  return String(v || '').toLowerCase().replace(/[^a-z]/g, '');
}

/** The buyer's master record, when the customer list is already in hand. */
function customerOf(o) {
  const rows = (S.customers && S.customers.rows) || [];
  const name = String((o && o.customer) || '').trim().toLowerCase();
  if (!name) return null;
  return rows.find((c) => String(c.name || '').trim().toLowerCase() === name) || null;
}

/**
 * Where the GST splits.
 *
 * Two states known and different: one IGST line. The same state: CGST and SGST
 * halves. A state missing on either side: no split is claimed at all - a single
 * GST line is honest, inventing a place of supply is not.
 */
function gstSplit(o) {
  const firm = (S.d.settings && S.d.settings.company) || {};
  const cust = customerOf(o);
  const a = foldState(firm.state);
  const b = foldState(cust && cust.state);
  if (!a || !b) return { kind: 'single', why: !a ? 'the firm state is not set' : 'the customer state is not set' };
  return a === b ? { kind: 'intra' } : { kind: 'inter' };
}

/* ── the invoice / challan for one lorry ───────────────────────
 * A lorry leaves with two possible papers.
 *
 * If the order carries a rate, the load has a value and the paper is an
 * invoice: quantity × rate, GST split by place of supply, the total in words.
 * If the order has not been priced, the same load still needs paper to travel
 * with, and the honest name for that is a delivery challan - quantities and
 * transport details, no money columns at all. It never prints ₹0.00 for an
 * amount nobody has agreed to.
 */

function invLine(label, value) {
  return `<div class="inv-line"><span>${esc(label)}</span><b>${value}</b></div>`;
}

function invAddress(name, lines) {
  const filled = lines.filter(Boolean).map((l) => `<span>${esc(l)}</span>`).join('');
  return `<div class="inv-box">
    <h3>${esc(name)}</h3>
    ${filled || '<span class="rep-none-cell">address not recorded</span>'}
  </div>`;
}

function viewReportInvoice(id) {
  const d = (S.d.dispatches || []).find((x) => x.id === id);
  if (!d) {
    return `<div class="empty" style="padding:60px 12px">
      That dispatch is not on this workspace any more.
      <div style="margin-top:12px"><a class="btn ghost small" href="#/reports">Back to reports</a></div>
    </div>`;
  }
  const o = (S.d.orders || []).find((x) => x.id === d.order_id) || null;
  const firm = (S.d.settings && S.d.settings.company) || {};
  const inv = invoiceOf(d, o);
  const priced = inv.basic !== null;
  const kind = priced ? 'invoice' : 'challan';

  // The buyer's address and GSTIN live in the customer master, which is not in
  // the snapshot. One small request, cached for the session; a viewer without
  // the order power simply gets the name and no split, which is still true.
  if (S.customers.rows === null && !S.customers.loading && cap('order')) loadCustomers();
  loadDocs();
  const master = customerOf(o);
  const loading = S.customers.rows === null && S.customers.loading;

  const split = priced ? gstSplit(o) : { kind: 'single' };
  // An invoice is raised when the goods go. A priced load still on the floor is
  // a proforma - calling it a tax invoice before the lorry moves would be a
  // claim about a supply that has not happened.
  const title = !priced ? 'Delivery challan'
    : !d.adate ? 'Proforma invoice'
      : firm.gstin ? 'Tax invoice' : 'Invoice';
  const docNo = d.invoice ? String(d.invoice) : `ARS/DC/${d.order_id}${d.batch ? '/' + d.batch : ''}`;
  const editing = docEditing(kind, d.id);
  const meta = {
    title,
    sub: priced
      ? `${d.batch ? 'Batch ' + d.batch + ' · ' : ''}${n1(d.qty)} MT against order ${d.order_id}`
      : `${d.batch ? 'Batch ' + d.batch + ' · ' : ''}${n1(d.qty)} MT against order ${d.order_id} - goods move, no value is invoiced`,
    code: 'INV',
    docNo,
    plain: true,
    bar: docBar(kind, d.id),
    meta: [
      ['Date', esc(repDate(d.adate || d.pdate))],
      ['Order', esc(d.order_id)],
      ['Raised by', 'ARS'],
    ],
  };

  /* Every printed line is resolved once: an edit for this sheet, else what the
     register and the customer master say. Blank edits simply fall through. */
  const name = docField(kind, d.id, 'buyer.name', (o && o.customer) || 'Customer');
  const addrEdit = docField(kind, d.id, 'buyer.address', '');
  const gstin = docField(kind, d.id, 'buyer.gstin', (master && master.gstin) || '');
  const contact = docField(kind, d.id, 'buyer.phone', '') || docField(kind, d.id, 'buyer.email', '')
    || (master ? [master.phone, master.email].filter(Boolean).join(' · ') : '');
  const masterAddr = master
    ? [master.address ? String(master.address).replace(/\n/g, ', ') : '',
      [master.city, master.state, master.pincode].filter(Boolean).join(' · ')].filter(Boolean).join('\n')
    : '';
  const addrText = addrEdit || masterAddr;

  const buyerBox = `<div class="inv-box">
    <h3>${docVal('buyer.name', esc(name))}</h3>
    ${loading && !addrText ? '<span class="rep-none-cell">loading the customer master…</span>'
      : docBlock('buyer.address', addrText ? esc(addrText) : '<span class="rep-none-cell">address not recorded</span>')}
    <span>${docVal('buyer.gstin', gstin ? `GSTIN ${esc(gstin)}` : '<span class="rep-none-cell">GSTIN not recorded</span>')}</span>
    ${contact ? `<span>${docVal('buyer.phone', esc(contact))}</span>` : ''}
  </div>`;

  const firmLines = [
    firm.address ? firm.address.split('\n').join(', ') : '',
    [firm.city, firm.state, firm.pincode].filter(Boolean).join(' · '),
    firm.gstin ? `GSTIN ${firm.gstin}` : 'GSTIN not recorded',
    [firm.phone, firm.email].filter(Boolean).join(' · '),
  ];
  const parties = `<div class="inv-parties">
    ${invAddress(firm.name || 'ARS Solartech', firmLines)}
    ${buyerBox}
  </div>`;

  const description = docField(kind, d.id, 'item.description',
    `Solar mounting structure${o && o.structure_type ? ' - ' + o.structure_type : ''}`);
  const hsn = docField(kind, d.id, 'item.hsn', '');
  const unit = docField(kind, d.id, 'item.unit', 'MT');
  const item = `<table class="rep-table inv-items">
    <colgroup>${priced
      ? '<col style="width:46%"><col style="width:10%"><col style="width:12%"><col style="width:16%"><col style="width:16%">'
      : '<col style="width:52%"><col style="width:12%"><col style="width:18%"><col style="width:18%">'}</colgroup>
    <thead><tr><th>Description</th><th>HSN / SAC</th><th class="num">Qty (${esc(unit)})</th>${priced ? '<th class="num">Rate</th><th class="num">Taxable value</th>' : '<th class="num">Dispatched</th>'}<th class="num">${priced ? 'GST' : 'Vehicle'}</th></tr></thead>
    <tbody><tr>
      <td>${docVal('item.description', `<b>${esc(description)}</b>`)}
        <small>${o && o.project ? esc(o.project) + ' · ' : ''}Order ${esc(d.order_id)}${d.batch ? ' · batch ' + esc(d.batch) : ''}</small></td>
      <td>${docVal('item.hsn', hsn ? esc(hsn) : '<span class="rep-none-cell">-</span>')}</td>
      <td class="num">${docNum('qty', n1(d.qty))}</td>
      ${priced ? `<td class="num">${docNum('rate', inr(inv.rate))}</td>
        <td class="num">${inr(inv.basic)}</td>
        <td class="num">${docNum('gst', inv.gst === null ? 'not set' : inv.gst + '%')}</td>` : `<td class="num">${esc(fmt(d.adate || d.pdate))}</td>
        <td class="num">${docVal('transport.vehicle', esc(docField(kind, d.id, 'transport.vehicle', d.vehicle || '-')))}</td>`}
    </tr></tbody>
  </table>`;

  const taxRows = priced ? (() => {
    const rows = [`<div class="inv-line"><span>Taxable value</span><b>${inr(inv.basic)}</b></div>`];
    if (inv.tax === null) {
      rows.push(`<div class="inv-line muted"><span>GST</span><b>percent not recorded on this order</b></div>`);
    } else if (split.kind === 'intra') {
      const half = round2(inv.tax / 2);
      const other = round2(inv.tax - half);
      rows.push(`<div class="inv-line"><span>CGST @ ${round2(inv.gst / 2)}%</span><b>${inr(half)}</b></div>`);
      rows.push(`<div class="inv-line"><span>SGST @ ${round2(inv.gst - round2(inv.gst / 2))}%</span><b>${inr(other)}</b></div>`);
    } else if (split.kind === 'inter') {
      rows.push(`<div class="inv-line"><span>IGST @ ${inv.gst}%</span><b>${inr(inv.tax)}</b></div>`);
    } else {
      rows.push(`<div class="inv-line"><span>GST @ ${inv.gst}%</span><b>${inr(inv.tax)}</b></div>`);
      rows.push(`<div class="inv-note">Place of supply not recorded - ${esc(split.why)}, so the tax is shown as one line rather than split into CGST and SGST.</div>`);
    }
    return rows.join('');
  })() : '';

  const totals = priced ? `<div class="inv-totals">
    <div class="inv-totals-rows">${taxRows}
      <div class="inv-line total"><span>Invoice total</span><b>${inr(inv.total)}</b></div>
    </div>
    <p class="inv-words"><i>Amount in words</i> <b>${esc(amountInWords(inv.total))}</b></p>
  </div>` : `<p class="inv-note loud">This order has no rate recorded, so this load has no invoice value.
    Add the rate on order ${esc(d.order_id)} to raise an invoice against it - until then this sheet travels as a delivery challan.</p>`;

  const refLine = (label, key, value) => `<div class="inv-line">
    <span>${esc(label)}</span><b>${docVal(key, value)}</b></div>`;
  const refs = `<div class="inv-refs">
    ${invLine('Order', esc(d.order_id))}
    ${invLine('Batch / lot', esc(d.batch || '-'))}
    ${invLine('Dispatched', esc(d.adate ? fmt(d.adate) : 'not yet - planned ' + fmt(d.pdate)))}
    ${refLine('Vehicle', 'transport.vehicle', esc(docField(kind, d.id, 'transport.vehicle', d.vehicle || '-')))}
    ${refLine('Transporter', 'transport.transporter', esc(docField(kind, d.id, 'transport.transporter', d.transporter || '-')))}
    ${refLine('LR / docket', 'transport.lr', esc(docField(kind, d.id, 'transport.lr', d.lr || '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${refLine('E-way bill', 'transport.eway', esc(docField(kind, d.id, 'transport.eway', d.eway || '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${refLine('Our reference', 'refs.ourRef', esc(docField(kind, d.id, 'refs.ourRef', d.id)))}
    ${refLine("Buyer's order", 'refs.buyerOrder', esc(docField(kind, d.id, 'refs.buyerOrder', '')) || '<span class="rep-none-cell">not recorded</span>')}
    ${invLine('Invoice number', d.invoice ? esc(d.invoice) : '<span class="rep-none-cell">not recorded</span>')}
  </div>`;

  // Bank and terms: this sheet's own lines, else the office's standing ones.
  const bank = (() => {
    const edited = {
      name: docField(kind, d.id, 'bank.name', ''), account: docField(kind, d.id, 'bank.account', ''),
      ifsc: docField(kind, d.id, 'bank.ifsc', ''), branch: docField(kind, d.id, 'bank.branch', ''),
      upi: docField(kind, d.id, 'bank.upi', ''),
    };
    const standing = firm.bank || {};
    const pick = (k) => edited[k] || standing[k] || '';
    const rows = [['Bank', 'bank.name'], ['Account', 'bank.account'], ['IFSC', 'bank.ifsc'], ['Branch', 'bank.branch'], ['UPI', 'bank.upi']]
      .map(([label, key]) => [label, key, pick(key.split('.')[1])])
      .filter(([, , v]) => v);
    if (!rows.length) return '';
    return `<div class="inv-block">
      <h4>Bank details</h4>
      ${rows.map(([label, key, v]) => `<div class="inv-line"><span>${esc(label)}</span><b>${docVal(key, esc(v))}</b></div>`).join('')}
    </div>`;
  })();
  const termsText = docField(kind, d.id, 'terms', String(firm.terms || ''));
  const declaration = docField(kind, d.id, 'declaration', String(firm.declaration || ''));
  const notes = docField(kind, d.id, 'notes', '');
  const signatory = docField(kind, d.id, 'signatory', 'Authorised signatory');

  const footBlocks = `<div class="inv-foot-blocks">
    ${bank}
    ${termsText ? `<div class="inv-block"><h4>Terms &amp; conditions</h4>
      <p class="inv-terms doc-val" data-doc-val="terms">${esc(termsText).replace(/\n/g, '<br />')}</p></div>` : ''}
    ${declaration ? `<div class="inv-block wide"><h4>Declaration</h4>
      <p class="inv-terms doc-val" data-doc-val="declaration">${esc(declaration).replace(/\n/g, '<br />')}</p></div>` : ''}
    ${notes ? `<div class="inv-block wide"><h4>Notes</h4>
      <p class="inv-terms doc-val" data-doc-val="notes">${esc(notes).replace(/\n/g, '<br />')}</p></div>` : ''}
  </div>`;

  const signed = `<div class="inv-sign">
    <div class="rep-sign-box"><span>For ${esc(firm.name || 'ARS Solartech')}</span><b>${docVal('signatory', esc(signatory))}</b></div>
    <div class="rep-sign-box"><span>Received by</span><b>Buyer / transporter</b></div>
  </div>`;

  return repFrame(meta, [parties + item + totals + refs + footBlocks + signed], '',
    {
      bar: meta.bar,
      sent: docSentLine(kind, d.id),
      editing,
      pdf: { kind, id: d.id },
    });
}

/* ── documents: the pencil and the envelope ───────────────────
 * Two things happen to a sheet after it is drawn, and both are about the same
 * question: is what the customer receives the thing this office stands behind?
 *
 * **The pencil.** Every line that is the document's own - the buyer block as it
 * prints here, the item description, the transport references, the bank and
 * terms - can be typed over, and the change belongs to that one sheet. A number
 * is different: quantity is the lorry's, rate and GST are the order's, so
 * changing one changes the register too and the panel says so before it happens.
 * A document with no edits prints exactly what the register says.
 *
 * **The envelope.** The PDF is built by the Worker, from the same facts, and
 * mailed with a covering note and a link that needs no login. WhatsApp opens the
 * person's own app rather than pretending to send: what is recorded is the
 * hand-off, which is what actually happened.
 *
 * The edits and the last send are read once for the whole session (one small
 * request) so opening a document never waits for a round trip, and every save
 * updates the local copy from the response - no refetch, no flicker.
 */

/* Which store a URL kind reads from: a challan and an invoice are one sheet. */
// A challan and an invoice are one sheet; the customer's confirmation and the
// order file are one order. The store follows the job, not the paper.
function docStore(kind) { return kind === 'invoice' || kind === 'challan' ? 'invoice' : 'order'; }

function docs() {
  if (!S.docs) S.docs = { edits: {}, sends: {}, loaded: false, loading: false };
  return S.docs;
}

/** One read for the session. Called when a report screen first draws. */
function loadDocs(force) {
  const c = docs();
  if (c.loading || (c.loaded && !force)) return;
  c.loading = true;
  api('/api/docs/sends').then((res) => {
    c.edits = {};
    for (const row of res.edits || []) c.edits[`${row.kind}:${row.id}`] = row;
    c.sends = res.sends || {};
    c.loaded = true;
    c.loading = false;
    if (S.view === 'report') render();
  }).catch(() => { c.loading = false; });
}

function docFieldsOf(kind, id) {
  const row = docs().edits[`${docStore(kind)}:${id}`];
  return (row && row.fields) || {};
}

function docField(kind, id, key, fallback) {
  const v = docFieldsOf(kind, id)[key];
  return v === undefined || v === null || v === '' ? fallback : v;
}

function docLastSend(kind, id) {
  return docs().sends[`${docStore(kind)}:${id}`] || null;
}

function docEditing(kind, id) {
  return !!(S.docEdit && S.docEdit.kind === kind && S.docEdit.id === id);
}

/* ── writing on the paper itself ──────────────────────────────
 * The pencil used to open a drawer beside the sheet: two copies of one
 * document, one of them a form, and what you edited was the copy. This does the
 * obvious thing instead. Press Edit, the sheet becomes a page you can type on,
 * click the word you want and write over it, press Save. There is no second
 * copy, because the element that is on the screen is the field.
 */

/** Every line on the sheet the pencil may write on, in document order. */
function docMarks() {
  return $$('#view [data-doc-val]');
}

/** What those lines say right now - the text an edit starts from. */
function docInlineSnapshot() {
  const out = {};
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val');
    if (key) out[key] = el.textContent;
  }
  return out;
}

/** The figures on the sheet: a number typed here writes to the register. */
function docNumMarks() {
  return $$('#view [data-doc-num-mark]');
}

/** The first number in a line of paper: "₹12,000.00 / MT" is 12000. */
function numFromText(text) {
  // Commas are grouped thousands ("13,250", "1,25,000"), not separators to
  // stop at - "13,250" typed on the paper must save as 13250, not 13.
  const m = String(text == null ? '' : text).replace(/,/g, '').replace(/[^0-9.\-]/g, ' ').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** The figures that changed, keyed the way the register stores them. */
function docNumCollect() {
  const before = (S.docBase && S.docBase.nums) || {};
  const out = {};
  for (const el of docNumMarks()) {
    const key = el.getAttribute('data-doc-num-mark') || '';
    if (!key) continue;
    const now = numFromText(el.textContent);
    if (now === null) continue;
    if (before[key] !== undefined && Math.abs(Number(before[key]) - now) < 1e-9) continue;
    out[key] = now;
  }
  return out;
}

/** A repaint in the middle of a sentence must not throw the sentence away. */
function docInlineRestore(snap) {
  if (!snap) return;
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val');
    if (!key || snap[key] === undefined) continue;
    if (el.getAttribute('contenteditable') !== 'true') continue;
    if (el.textContent !== snap[key]) el.textContent = snap[key];
  }
}

/**
 * The pencil's state, on the sheet: lines already saved read as the edit, and
 * while the pencil is on every line is open for typing.
 */
function paintDocMarks() {
  const marks = docMarks();
  const nums = docNumMarks();
  if (!marks.length && !nums.length) return;
  const doc = currentDoc();
  if (!doc) return;
  const on = docEditing(doc.kind, doc.id);
  const fields = docFieldsOf(doc.kind, doc.id);
  for (const el of marks) {
    const key = el.getAttribute('data-doc-val') || '';
    const saved = key && Object.prototype.hasOwnProperty.call(fields, key)
      ? String(fields[key] == null ? '' : fields[key]) : '';
    el.classList.toggle('doc-live', on);
    // A line with an edit on it reads as the edit, pencil or no pencil: the
    // sheet in front of you is the sheet that was signed off.
    if (saved) el.textContent = saved;
    if (!on) {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      continue;
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
  }
  // The figures: quantity, rate, GST. Typing over one of these writes to the
  // register the figure really lives in, so the paper and the book cannot part.
  // A figure the account has no power over stays printed: the pencil must not
  // offer an edit the server would refuse.
  const powerOf = (key) => (key === 'qty' ? 'disp' : 'order');
  for (const el of nums) {
    const key = el.getAttribute('data-doc-num-mark') || '';
    const may = !!(S.d && S.d.capabilities && S.d.capabilities[powerOf(key)]);
    el.classList.toggle('doc-live', on && may);
    if (!on || !may) {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      el.setAttribute('title', may
        ? 'A figure from the register - press Edit to change it'
        : 'A figure from the register - changing it needs the power that owns it');
      continue;
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('title', 'Change the figure - it writes to the register');
  }
}

/**
 * The lines that actually changed. Only those go to the server, so every line
 * nobody touched keeps following the register - re-price an order and its sheet
 * still moves with it.
 */
function docInlineCollect() {
  const before = (S.docBase && S.docBase.texts) || {};
  const out = {};
  for (const el of docMarks()) {
    const key = el.getAttribute('data-doc-val') || '';
    if (!key) continue;
    const now = String(el.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const was = before[key] === undefined ? null : String(before[key]).replace(/\s+/g, ' ').trim();
    if (was !== null && was === now) continue;
    out[key] = now;
  }
  return out;
}

/** The document the URL is pointing at, if it is one that can be edited or sent. */
function currentDoc() {
  const r = S.report;
  if (!r) return null;
  // On an order's page the pane decides what is being edited: an invoice drawn
  // in it is that invoice, not the order behind it.
  if (r.kind === 'order' && S.repDoc && S.repDoc.doc === 'invoice' && S.repDoc.lorry) {
    return { kind: 'invoice', id: S.repDoc.lorry };
  }
  // The customer's confirmation is drawn from the same order but is its own
  // paper: what is mailed from that row is the confirmation, not the file.
  if (r.kind === 'order' && S.repDoc && S.repDoc.doc === 'pdf' && r.id) {
    return { kind: 'customer', id: r.id };
  }
  if (r.kind === 'order' && r.id) return { kind: 'order', id: r.id };
  if (r.kind === 'customer' && r.id) return { kind: 'customer', id: r.id };
  if ((r.kind === 'invoice' || r.kind === 'challan') && r.id) return { kind: r.kind, id: r.id };
  return null;
}

/** A line the pencil may reach. Always wrapped, so the sheet is the same DOM in
 *  both modes and entering edit mode does not rebuild it (which would jump). */
function docVal(key, html) {
  return `<span class="doc-val" data-doc-val="${esc(key)}">${html}</span>`;
}

/** A block (an address, a terms paragraph) rather than a fragment of a line. */
function docBlock(key, html) {
  return `<div class="doc-val doc-block" data-doc-val="${esc(key)}">${html}</div>`;
}

/** A figure whose real home is the register; the pencil there says where. */
function docNum(key, html) {
  return `<span class="doc-val doc-num" data-doc-num-mark="${esc(key)}">${html}</span>`;
}

function stampShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${repDate(iso)} ${hh}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Whether this document has been sent, and to whom - one line, above the sheet. */
function docSentLine(kind, id) {
  const s = docLastSend(kind, id);
  if (!s) {
    return `<div class="rep-sent no-print"><span class="dot grey"></span>
      <span>Not sent yet.</span>
      ${cap('send') ? '<span class="hint">Send mails the PDF with a link the customer can open.</span>' : ''}</div>`;
  }
  const how = s.channel === 'whatsapp' ? 'Handed to WhatsApp' : 'Mailed';
  return `<div class="rep-sent no-print"><span class="dot green"></span>
    <span><b>${esc(how)}</b> ${esc(stampShort(s.sent_at))}${s.to_addr ? ` · ${esc(s.to_addr)}` : ''}</span>
    <span class="hint">${s.channel === 'whatsapp' ? 'the message opened in the sender’s own WhatsApp' : 'with the PDF attached and a link in the body'}</span></div>`;
}

/**
 * "Ravi is typing…", and "Ravi is also editing this", in one line of the bar.
 *
 * A hint that arrives while somebody is typing must not redraw the sheet: the
 * caret would move and the word would be lost. So there is one element for it,
 * written in place - and only when its text actually changes.
 */
function updateDocHint() {
  const host = document.querySelector('#view [data-doc-typing]');
  if (!host) return;
  const doc = S.docEdit || currentDoc();
  const key = doc && doc.kind && doc.id ? `${docStore(doc.kind)}:${doc.id}` : '';
  const raw = doc && doc.kind && doc.id ? `${doc.kind}:${doc.id}` : '';
  let text = '';
  if (key && LIVE.typing && LIVE.typing.doc && (LIVE.typing.doc === raw || LIVE.typing.doc === key)) {
    text = `${LIVE.typing.name || 'Someone'} is typing…`;
  } else if (doc && doc.kind && doc.id && docEditing(doc.kind, doc.id)) {
    const others = docAlsoEditing(doc.kind, doc.id);
    if (others.length) {
      const names = others.map((p) => p.name || 'Someone').join(', ');
      text = `${names} ${others.length > 1 ? 'are' : 'is'} also editing this - save before they do`;
    }
  }
  if (host.textContent === text) return;
  host.textContent = text;
  host.hidden = !text;
}

/** Kept for the call sites that used it: the hint is the only thing that moves. */
function repaintDocBar() {
  updateDocHint();
}

/** The buttons a document carries, when this account may send. */
function docBar(kind, id) {
  // With the pencil on, the bar is Save and Cancel: the sheet is the editor now,
  // so it is also the only place the edit can be kept or dropped.
  if (docEditing(kind, id)) {
    return `<button class="btn primary small" data-act="doc-edit-save"
        title="Keep this edit on the document itself">${icon('check')}<span>Save</span></button>
      <button class="btn ghost small" data-act="doc-edit-cancel"
        title="Leave it as it was">${icon('chevron')}<span>Cancel</span></button>`;
  }
  // Editing the office's own paper is not the same permission as mailing it out.
  const can = cap('order') || cap('send') || cap('qc');
  return `${can ? `<button class="btn ghost small" data-act="doc-edit">${icon('pencil')}<span>Edit</span></button>` : ''}
    ${cap('send') ? `<button class="btn ghost small" data-act="doc-send">${icon('send')}<span>Send</span></button>` : ''}`;
}

/** Keep the sheet in step while somebody types: the same text, no re-render. */
/** Save the server's PDF - the one the customer is mailed, edits included. */
function openDocFile(kind, id) {
  const a = document.createElement('a');
  a.href = `/api/docs/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/pdf?download=1`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** "Asia/Kolkata" → "IST", "UTC" → "UTC". A label that lies about the zone is
 * worse than no label: the cron reads the zone, not the label. */
function tzShort(tz) {
  const zone = String(tz || 'Asia/Kolkata');
  if (/kolkata|calcutta/i.test(zone)) return 'IST';
  if (/^UTC$/i.test(zone)) return 'UTC';
  const city = zone.split('/').pop() || zone;
  return city.replace(/_/g, ' ');
}

function docPreview(key, value) {
  $$('[data-doc-val]').forEach((el) => {
    if (el.dataset.docVal !== key) return;
    el.textContent = value || '';
    el.classList.toggle('doc-val-empty', !value);
  });
}

/**
 * Who this document goes to, and what can go with it.
 *
 * A customer's own details are the default, because the sheet was drawn for
 * them; everything is editable, because the accounts person on the phone knows
 * the right address and this screen does not.
 */
function docRecipients(kind, id) {
  const d = kind === 'order' ? null : (S.d.dispatches || []).find((x) => x.id === id);
  const o = kind === 'order'
    ? (S.d.orders || []).find((x) => x.id === id)
    : (S.d.orders || []).find((x) => x.id === (d && d.order_id));
  const master = customerOf(o);
  const email = docField(kind, id, 'buyer.email', (master && master.email) || '');
  const phone = docField(kind, id, 'buyer.phone', (master && master.phone) || '');
  return { order: o, dispatch: d, name: (master && master.name) || (o && o.customer) || '', email, phone };
}

/** Every sheet an order owns: its lorries' papers, and its own file. */
function docChoicesForOrder(orderId) {
  const out = [];
  for (const d of (S.d.dispatches || []).filter((x) => x.order_id === orderId)) {
    const o = (S.d.orders || []).find((x) => x.id === orderId);
    const priced = !!o && orderRate(o) !== null;
    out.push({
      kind: priced ? 'invoice' : 'challan',
      id: d.id,
      label: `${priced ? 'Invoice' : 'Challan'} ${d.invoice || d.id} · ${n1(d.qty)} MT${d.vehicle ? ` · ${d.vehicle}` : ''}`,
    });
  }
  out.push({ kind: 'order', id: orderId, label: `Order file ${orderId}` });
  return out;
}

function docSendModal(kind, id) {
  const who = docRecipients(kind, id);
  const orderId = kind === 'order' ? id : (who.dispatch && who.dispatch.order_id) || '';
  const order = (S.d.orders || []).find((x) => x.id === orderId);
  const priced = !!order && orderRate(order) !== null;
  const first = (S.d.dispatches || []).find((x) => x.id === id);
  const docNo = kind === 'order' ? `ARS/ORD/${orderId}`
    : (first && first.invoice ? String(first.invoice) : `ARS/DC/${orderId}${first && first.batch ? '/' + first.batch : ''}`);
  const docLabel = kind === 'order' ? `the order file ${docNo}`
    : `${priced ? 'invoice' : 'delivery challan'} ${docNo}`;
  const choices = docChoicesForOrder(orderId);
  const money = first && priced ? invoiceOf(first, order) : null;
  const defaultMsg = priced && money && money.total !== null
    ? `Please find ${docLabel} attached - ${n1(first.qty)} MT against order ${orderId}, ${inr(money.total)} including GST. The payment terms are on the sheet; write to us if anything needs correcting.`
    : `Please find ${docLabel} attached, against order ${orderId}. The lorry papers travel with the load.`;

  const body = `<div class="doc-send">
    <label class="field"><span>What to send</span>
      <select name="what">
        <option value="self">This document</option>
        <option value="order">Everything on order ${esc(orderId)} (${choices.length} sheets)</option>
        <option value="custom">Choose documents…</option>
      </select></label>
    <div class="doc-custom" hidden>
      ${choices.map((c, i) => `<label class="doc-pick"><input type="checkbox" name="pick" value="${esc(c.kind)}:${esc(c.id)}" ${i === 0 ? 'checked' : ''} />
        <span>${esc(c.label)}</span></label>`).join('')}
    </div>
    <div class="doc-channel" role="radiogroup" aria-label="How to send">
      <button type="button" class="doc-chan on" data-chan="email">${icon('send')}<span>Email</span></button>
      <button type="button" class="doc-chan" data-chan="whatsapp">${icon('phone')}<span>WhatsApp</span></button>
    </div>
    <label class="field doc-to-mail"><span>To</span>
      <input name="to" type="email" value="${esc(who.email)}" placeholder="accounts@customer.co.in" /></label>
    <label class="field doc-to-wa" hidden><span>WhatsApp number</span>
      <input name="phone" value="${esc(who.phone)}" placeholder="98220 11223" /></label>
    <label class="field"><span>Message</span>
      <textarea name="message" rows="4">${esc(defaultMsg)}</textarea></label>
    <p class="hint doc-send-note">The PDF is generated from this document as it stands, edited lines included, and a
      link in the body opens it without a login. Sending is recorded against the ${esc(kind === 'order' ? 'order file' : 'invoice')}.</p>
    <div class="doc-send-actions">
      <button type="button" class="btn ghost small" data-act="doc-link-copy">${icon('link')}<span>Copy link only</span></button>
      <span class="hint" data-doc-send-status></span>
    </div>
  </div>`;

  modal({
    title: 'Send this document',
    sub: who.name ? `${who.name}${who.email ? ` · ${who.email}` : ''}` : 'Pick who receives it',
    body,
    submit: 'Send',
    wide: true,
    closeX: true,
    async onSubmit(data) {
      const status = $('[data-doc-send-status]');
      const channel = S.docChannel === 'whatsapp' ? 'whatsapp' : 'email';
      let list = [{ kind, id }];
      const what = String(data.what || 'self');
      if (what === 'order') list = choices.map((c) => ({ kind: c.kind, id: c.id }));
      if (what === 'custom') {
        list = $$('[name="pick"]:checked').map((el) => {
          const [k, i] = String(el.value).split(':');
          return { kind: k, id: i };
        });
      }
      if (!list.length) throw new Error('Pick at least one document');
      if (status) status.textContent = 'Sending…';
      const res = await apiWithDelta(`/api/docs/${kind}/${id}/send`, 'POST', {
        channel,
        to: channel === 'email' ? data.to : '',
        phone: channel === 'whatsapp' ? data.phone : '',
        message: data.message,
        docs: list,
      });
      apply(res);
      loadDocs(true);
      if (S.docSendsLocal) S.docSendsLocal = null;
      closeModal();
      if (channel === 'whatsapp' && res.waUrl) {
        window.open(res.waUrl, '_blank', 'noopener');
        toast('WhatsApp opened with the message and link - press send there', 'ok');
      } else {
        toast(`Sent to ${res.to}${list.length > 1 ? ` · ${list.length} sheets` : ''}`, 'ok');
      }
      render();
    },
  });

  // Two pieces of wiring that exist only inside this dialog: the channel switch
  // (which swaps the address field) and the document picker.
  const host = $('#modal');
  const chanBtns = $$('[data-chan]', host);
  chanBtns.forEach((b) => b.addEventListener('click', () => {
    S.docChannel = b.dataset.chan;
    chanBtns.forEach((x) => x.classList.toggle('on', x === b));
    const mail = $('.doc-to-mail', host);
    const wa = $('.doc-to-wa', host);
    if (mail) mail.hidden = S.docChannel !== 'email';
    if (wa) wa.hidden = S.docChannel !== 'whatsapp';
  }));
  const what = $('[name="what"]', host);
  const custom = $('.doc-custom', host);
  if (what && custom) {
    what.addEventListener('change', () => {
      custom.hidden = what.value !== 'custom';
    });
  }
}

/** Copy, with a fallback for browsers that refuse the modern API outside a secure context. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// While somebody types in the drawer, the sheet follows on the same keystroke.
// One delegated listener, so re-rendering the drawer never stacks handlers.
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el && el.dataset && el.dataset.docField) docPreview(el.dataset.docField, el.value);
});

/* ── CSV export ────────────────────────────────────────────── */
function downloadCsv(name, text) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportOrders() {
  const head = ['Order', 'Customer', 'Project', 'Structure', 'kWp', 'MT', 'PO date', 'Confirmed', 'Due date',
    'Stage', 'Department', 'Head', 'Forecast dispatch', 'Planned dispatch', 'Buffer days', 'Status',
    'Progress %', 'Dispatched MT', 'Balance MT', 'Priority', 'Sales owner', 'Remarks'];
  const lines = [head.map(csvCell).join(',')];
  for (const o of S.d.orders) {
    lines.push([
      o.id, o.ref, o.customer, o.project, o.structure_type, o.kwp, o.mt, o.po_date, o.conf_date, o.due_date,
      o.live.stage, o.live.dept, o.live.head, o.live.forecastDispatch, o.live.plannedDispatch,
      o.live.bufferDays, o.live.rag, o.live.progress, o.live.dispatchedMt, o.live.balanceMt,
      o.priority, o.sales_owner, o.remarks,
    ].map(csvCell).join(','));
  }
  downloadCsv(`ARS-orders-${S.d.today}.csv`, lines.join('\n'));
}

function exportDispatches() {
  const rows = S.d.dispatches;
  const byOrder = new Map(S.d.orders.map((o) => [o.id, o]));
  const head = ['Dispatch', 'Order', 'Customer', 'Batch', 'MT', 'Planned', 'Actual', 'Vehicle', 'Transporter', 'Invoice', 'E-way', 'LR', 'QC ref', 'Remarks'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const o = byOrder.get(r.order_id);
    lines.push([r.id, r.order_id, o ? o.customer : '', r.batch, r.qty, r.pdate, r.adate, r.vehicle,
      r.transporter, r.invoice, r.eway, r.lr, r.qc_ref, r.remarks].map(csvCell).join(','));
  }
  downloadCsv(`ARS-dispatch-${S.d.today}.csv`, lines.join('\n'));
}

/* ══════════════════════════════════════════════════════════════
   actions
   ══════════════════════════════════════════════════════════════ */
const ACTIONS = {
  // The bell is the only thing these four move, so the bell is the only thing
  // they repaint. They used to follow the delta with a full `/api/bootstrap` -
  // every order, every dispatch, every setting - to change one boolean on one
  // alert. On a workspace with a year of orders that is the difference between
  // a click and a wait, and it was fetching rows nobody was looking at.
  'alerts-read-all': async () => {
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).map((a) => ({ ...a, read_at: a.read_at || S.d.today }));
      S.d.unreadAlerts = 0;
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/read', 'POST', {});
      preview.commit();
      apply(res); renderNotifs();
      toast('Notifications marked read', 'ok');
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alerts-clear': async () => {
    if (!confirm('Clear every alert you have already read? Unread ones stay.')) return;
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).filter((a) => !a.read_at);
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/clear', 'POST', { all: false });
      preview.commit();
      apply(res); renderNotifs();
      toast(res.removed ? `${res.removed} alert(s) cleared` : 'Nothing read to clear', 'ok');
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alert-read': async (el) => {
    const id = el.dataset.id;
    const preview = optimistic(() => {
      S.d.alerts = (S.d.alerts || []).map((a) => (String(a.id) === String(id) ? { ...a, read_at: a.read_at || S.d.today } : a));
      S.d.unreadAlerts = Math.max(0, Number(S.d.unreadAlerts || 1) - 1);
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/read', 'POST', { alertId: id });
      preview.commit();
      apply(res); renderNotifs();
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'alert-dismiss': async (el) => {
    const id = el.dataset.id;
    const preview = optimistic(() => {
      const left = (S.d.alerts || []).filter((a) => String(a.id) !== String(id));
      S.d.alerts = left;
      S.d.unreadAlerts = left.filter((a) => !a.read_at).length;
    }, { quiet: true });
    renderNotifs();
    try {
      const res = await apiWithDelta('/api/notifications/' + encodeURIComponent(id), 'DELETE');
      preview.commit();
      apply(res); renderNotifs();
    } catch (e) {
      preview.rollback();
      renderNotifs();
      toast(e.message, 'err');
    }
  },
  'del-file': (el) => {
    // A × next to a drawing is too small a click for "this is gone". The row
    // leaves the CRM only after the person proves it is them - and the archived
    // copy stays in Drive either way, so a mistake here is recoverable.
    const id = el.dataset.id;
    const order = el.dataset.order;
    const att = (S.files.rows || []).find((f) => f.id === id) || {};
    const keeps = att.storage === 'gdrive';
    modal({
      title: 'Remove this file from the order',
      sub: keeps
        ? 'The file stays in the Drive archive - only the ARS entry is removed. Enter your login password.'
        : 'This removes the ARS entry. Enter your login password to confirm.',
      submit: 'Remove file',
      body: `<label class="field"><span>Your password</span>
        <input type="password" name="password" autocomplete="current-password" required />
        <small class="sub-line">${keeps ? 'The archived copy is never deleted - it is the record of what was received. Enter your login password to remove the ARS entry.' : 'Enter your login password. Only the person who uploaded it, or an admin, can remove it.'}</small>
      </label>`,
      onSubmit: async (data) => {
        const was = (S.files.rows || []).slice();
        paintFiles(order, was.filter((f) => String(f.id) !== String(id)));
        closeModal();
        try {
          const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(id), 'DELETE', { password: data.password });
          S.files.orderId = order;
          S.files.rows = res.attachments || [];
          const host = document.querySelector(`[data-files="${order}"]`);
          if (host) host.innerHTML = attachmentsHtml(order);
          apply(res.snapshot);
          toast(keeps ? 'Removed from the order - the file is still in the archive' : 'File removed', 'ok');
        } catch (e) {
          paintFiles(order, was);
          toast(e.message, 'err');
        }
      },
    });
  },
  'file-ok': async (el) => {
    const order = el.dataset.order;
    el.disabled = true;
    // The card says "verified" on the click; the answer replaces the list with
    // the server's own rows a moment later.
    const was = (S.files.rows || []).slice();
    paintFiles(order, was.map((f) => (String(f.id) === String(el.dataset.id) ? { ...f, review_status: 'approved' } : f)));
    try {
      const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(el.dataset.id) + '/review', 'POST', { verdict: 'approved' });
      paintFiles(order, res.attachments || []);
      apply(res.snapshot);
      // Verifying a drawing also finishes Drawing approval, so say so: a stage
      // that ticks itself silently is a stage nobody trusts.
      toast(res.stage === 'apr'
        ? 'Verified - drawing approval marked done, the order moves on'
        : 'Verified - the team can use this file', 'ok', 'Verified');
    } catch (e) {
      paintFiles(order, was);
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'file-no': (el) => {
    const order = el.dataset.order;
    const id = el.dataset.id;
    modal({
      title: 'Send this file back',
      sub: 'Say what is wrong, so the uploader knows what to send instead.',
      submit: 'Send back',
      body: `<label class="field"><span>Reason</span>
        <input name="note" maxlength="120" placeholder="Wrong drawing / old revision / cut-off page 2…" required />
      </label>`,
      onSubmit: async (data) => {
        const was = (S.files.rows || []).slice();
        paintFiles(order, was.map((f) => (String(f.id) === String(id)
          ? { ...f, review_status: 'rejected', review_note: data.note } : f)));
        closeModal();
        try {
          const res = await apiWithDelta('/api/attachments/' + encodeURIComponent(id) + '/review', 'POST', {
            verdict: 'rejected',
            note: data.note,
          });
          paintFiles(order, res.attachments || []);
          apply(res.snapshot);
          toast('Sent back - it stays on the order with the reason', 'warn', 'Sent back');
        } catch (e) {
          paintFiles(order, was);
          toast(e.message, 'err');
        }
      },
    });
  },
  'palette-open': () => paletteOpen(),
  'palette-close': () => paletteClose(),
  'print': () => window.print(),
  // A report is already laid out for paper; "download" is the browser's own
  // print-to-PDF, which keeps the logo and the type exactly as drawn.
  'report-print': () => window.print(),
  // The two halves of the reports page. Changing tab keeps the picked order, so
  // coming back to the list does not lose what you were looking at.
  'rep-tab': (el) => {
    const tab = el.dataset.tab === 'book' ? 'book' : 'orders';
    if (tab === S.repTab) return;
    S.repTab = tab;
    render();
  },
  // A row is a door, not a tick: it opens that order's documents, where the
  // choice of what to produce actually lives.
  'rep-open': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/order/' + encodeURIComponent(id);
  },
  // The three errands on a row: the sheet, the PDF, the invoice. They are their
  // own buttons because most people arrive knowing which one they want.
  'rep-sheet': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/order/' + encodeURIComponent(id) + '/sheet';
  },
  'rep-pdf': (el) => {
    const id = el.dataset.id || '';
    if (id) openDocFile('order', id);
  },
  'rep-invoice': (el) => {
    const id = el.dataset.id || '';
    if (id) location.hash = '#/report/invoice/' + encodeURIComponent(id);
  },
  // A document row chooses what the pane shows. It never downloads: the list is
  // for looking, the Download on the pane is for taking.
  'rep-pick-doc': (el) => {
    const doc = el.dataset.doc || 'full';
    S.repDoc = { doc, lorry: el.dataset.lorry || '' };
    // Nothing scrolls and nothing else moves: choosing a document changes the
    // paper beside the list, and the pane marks the change with a half-second
    // of light so the eye finds it without the page jumping under the pointer.
    S.docEdit = null;
    S.docBase = null;
    render();
    const pane = $('#repPreview');
    if (pane) {
      pane.classList.remove('swap');
      void pane.offsetWidth;
      pane.classList.add('swap');
    }
  },
  // The pane's Download, for a document that is not the order's own sheet.
  'rep-doc-pdf': (el) => {
    const kind = el.dataset.kind || 'order';
    const id = el.dataset.id || '';
    if (id) openDocFile(kind, id);
  },
  // History is the audit trail, narrowed to this order's own number: every stage
  // move, every note, every document sent, in one list.
  'rep-history': (el) => {
    const id = el.dataset.id || '';
    S.activity.entity = 'all';
    S.activity.actor = '';
    S.activity.from = '';
    S.activity.to = '';
    S.activity.q = id;
    S.activity.rows = null;
    location.hash = '#/activity';
    render();
  },

  'save-routes': async (el) => {
    const routes = routesFromDom();
    const before = (S.d.settings.notify.routes || {});
    // A typo in a sender is an address that never leaves; say so before saving
    // rather than learning it from a bounce.
    const bad = Object.entries(routes).filter(([, r]) => r.from && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.from));
    if (bad.length) { toast(`"${bad[0][1].from}" is not an address`, 'err'); return; }
    if (JSON.stringify(before) === JSON.stringify({ ...before, ...routes })) { toast('Nothing changed', 'ok'); return; }
    await saveNotifyExtra({ routes: { ...before, ...routes } }, 'Sending addresses saved');
  },

  /**
   * Ask the assistant for a few lines to choose from.
   *
   * Deliberately two dialogs and never one click: the model proposes, the person
   * picks, and only the picked line is saved. Nothing the assistant writes can
   * reach the team's inbox without somebody reading it first.
   */
  /**
   * The admin writing to the team.
   *
   * A confirmation step, because this is the one control on the card that puts a
   * mail in every inbox at once: the dialog names the audience and the number of
   * people before anything is sent.
   */
  'broadcast-all': async () => {
    const subjectEl = $('[data-bc2-subject]');
    const msgEl = $('[data-bc2-message]');
    const subject = String((subjectEl && subjectEl.value) || '').trim();
    const message = String((msgEl && msgEl.value) || '').trim();
    if (message.length < 5) { if (msgEl) msgEl.focus(); toast('Write the message first', 'warn'); return; }
    const people = (S.d.users || []).filter((u) => u.active && u.email).length;
    modal({
      title: 'Mail everyone?',
      sub: `${people} ${people === 1 ? 'person' : 'people'} will get this from the office address. It cannot be unsent.`,
      body: `<div class="bc-preview">
        <b>${esc(subject || 'A message from the office')}</b>
        <p>${esc(message)}</p>
      </div>`,
      submit: 'Send it',
      submitClass: 'primary',
      centerTitle: false,
      onSubmit() {
        // Working at once: one press, one run of the mailer, and the dialog has
        // no business staying on screen while it walks the department.
        closeModal();
        if (subjectEl) subjectEl.value = '';
        if (msgEl) msgEl.value = '';
        return api('/api/mail/broadcast', 'POST', { dept: '', subject, message })
          .then((res) => toast(`${res.sent} sent${res.skipped ? ` · ${res.skipped} already had it` : ''}${res.failed ? ` · ${res.failed} failed` : ''}`, res.failed ? 'warn' : 'ok', 'Message'))
          .catch((e) => toast(e.message, 'err'));
      },
    });
  },

  'mail-broadcast': async () => {
    const deptEl = $('[data-bc-dept]');
    const subjectEl = $('[data-bc-subject]');
    const msgEl = $('[data-bc-message]');
    const dept = String((deptEl && deptEl.value) || '').trim();
    const subject = String((subjectEl && subjectEl.value) || '').trim();
    const message = String((msgEl && msgEl.value) || '').trim();
    if (message.length < 5) { if (msgEl) msgEl.focus(); toast('Write the message first', 'warn'); return; }
    const people = (S.d.users || []).filter((u) => u.active && u.email &&
      (!dept || foldDeptUi(u.dept) === foldDeptUi(dept))).length;
    modal({
      title: dept ? `Send to ${dept}?` : 'Send to everyone?',
      sub: `${people} ${people === 1 ? 'person' : 'people'} will get this from the office address. It cannot be unsent.`,
      body: `<div class="bc-preview">
        <b>${esc(subject || 'A message from the office')}</b>
        <p>${esc(message)}</p>
      </div>`,
      submit: 'Send it',
      submitClass: 'primary',
      centerTitle: false,
      onSubmit() {
        // Working at once, same as the whole-office message above.
        closeModal();
        if (subjectEl) subjectEl.value = '';
        if (msgEl) msgEl.value = '';
        return api('/api/mail/broadcast', 'POST', { dept, subject, message })
          .then((res) => toast(`${res.sent} sent${res.skipped ? ` · ${res.skipped} already had it` : ''}${res.failed ? ` · ${res.failed} failed` : ''}`, res.failed ? 'warn' : 'ok', 'Message'))
          .catch((e) => toast(e.message, 'err'));
      },
    });
  },

  'notice-suggest': async () => {
    modal({
      title: 'Suggest a line',
      sub: 'Give a theme. The assistant writes a few options; you pick one. Nothing is saved until you do.',
      body: field('Theme', 'theme', '', 'text', 'required maxlength="60" placeholder="lunch, Diwali, safety, Friday"'),
      submit: 'Suggest lines',
      async onSubmit(data) {
        const theme = String(data.theme || '').trim();
        if (!theme) throw new Error('Give a theme first');
        // Working at once: the assistant takes as long as it takes, so the press
        // is answered first and the ideas open over the same dialog when they
        // arrive.
        toast('Asking the assistant…', 'ok');
        const res = await api('/api/ai/notices', 'POST', { theme });
        if (!res.configured) throw new Error('The assistant is not switched on - add OPENAI_API_KEY to the Worker secrets.');
        const ideas = res.ideas || [];
        if (!ideas.length) throw new Error('Nothing usable came back. Try a different theme.');
        openNoticeIdeas(ideas);
      },
    });
  },

  'notice-idea': async (el) => {
    const text = String(el.dataset.text || '').trim();
    if (!text) return;
    const list = (S.d.settings.notify.notices || []).slice();
    if (list.length >= 12) { toast('Twelve lines is the limit - delete one first', 'warn'); return; }
    const days = [...new Set(S.noticeDays || [])].sort((a, b) => a - b);
    list.push({ id: 'n' + Math.random().toString(36).slice(2, 10), text: text.slice(0, 240),
      days: days.length ? days : [1, 2, 3, 4, 5, 6], on: true });
    closeModal();
    await saveNotifyExtra({ notices: list }, 'Line added to the briefing');
  },

  /**
   * The manual run. Reports what it decided rather than what it sent, so a first
   * run reads "started from now" instead of a silent zero.
   */
  'mail-events-run': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Running the mail rules…', 'ok');
    const res = await api('/api/mail/events/run', 'POST', {});
    const bits = [];
    if (res.security) bits.push(`${res.security} security`);
    if (res.sales) bits.push(`${res.sales} new order`);
    if (res.turn) bits.push(`${res.turn} hand-off`);
    let msg = bits.length ? `Sent ${bits.join(' · ')}` : 'Nothing new to send';
    if (res.seeded && res.seeded.length) msg = 'Started from now - nothing historical is mailed';
    if (res.capped) msg += ` · ${res.capped} held back by the limit`;
    toast(msg, bits.length ? 'ok' : '', 'Event mail');
  },

  /**
   * The days a line will ride on, picked before it is saved.
   *
   * The pills used to exist only on a saved row, so the first thing anybody did
   * with a new line - choosing its days - had no control at all, and the line
   * arrived on Mon-Sat whatever the person wanted. Picking a day costs no
   * request: it is the shape of what you are about to write.
   */
  'notice-day-pick': (el) => {
    const day = Number(el.dataset.day);
    if (!Number.isInteger(day)) return;
    const set = new Set(S.noticeDays || []);
    if (set.has(day)) set.delete(day); else set.add(day);
    S.noticeDays = [...set].sort((a, b) => a - b);
    render();
  },

  'notice-add': async (el) => {
    const input = $('[data-notice-new]');
    const text = String((input && input.value) || '').replace(/\s+/g, ' ').trim();
    if (!text) { if (input) input.focus(); return; }
    S.noticeDraft = '';
    const days = [...new Set(S.noticeDays || [])].sort((a, b) => a - b);
    if (!days.length) { toast('Pick at least one day for the line', 'warn'); return; }
    const list = (S.d.settings.notify.notices || []).slice();
    if (list.length >= 12) { toast('Twelve lines is the limit - delete one first', 'warn'); return; }
    list.push({ id: 'n' + Math.random().toString(36).slice(2, 10), text: text.slice(0, 240), days, on: true });
    await saveNotifyExtra({ notices: list }, `Line added - ${noticeDaySummary(days)}`);
  },

  'notice-del': async (el) => {
    const id = el.dataset.notice;
    const list = (S.d.settings.notify.notices || []).filter((n) => n.id !== id);
    await saveNotifyExtra({ notices: list }, 'Line removed');
  },

  'notice-day': async (el) => {
    const id = el.dataset.notice;
    const day = Number(el.dataset.day);
    const list = (S.d.settings.notify.notices || []).map((n) => {
      if (n.id !== id) return n;
      const days = new Set(n.days || []);
      if (days.has(day)) days.delete(day); else days.add(day);
      return { ...n, days: [...days].sort((a, b) => a - b) };
    });
    const target = list.find((n) => n.id === id);
    if (target && !target.days.length) { toast('Pick at least one day, or switch the line off', 'warn'); return; }
    await saveNotifyExtra({ notices: list }, 'Days updated');
  },
  // The sheet on screen and the file the customer opens are drawn by two
  // renderers, so the download on a document is the server's own PDF rather than
  // the browser's print of the screen: one artefact, the one that was mailed.
  // A backup is only worth the day it can be trusted: the zip carries a manifest
  // of row counts, and this holds the workspace against it.
  // A WhatsApp message that never arrived can be mailed by hand, once. It is
  // never done for you: a copy of every message in the inbox is not a feature.
  'resend-email': (el) => {
    const id = el.dataset.id;
    if (!id) return;
    // Painted first: the row moves to email on the press, and the request only
    // makes it true. A refusal puts the row back and says why.
    const list = S.d && Array.isArray(S.d.notifications) ? S.d.notifications : [];
    const row = list.find((n) => n.id === id);
    const was = row ? { channel: row.channel, status: row.status } : null;
    const preview = optimistic(() => {
      if (row) { row.channel = 'email'; row.status = 'queued'; }
    });
    toast('Sending by email…', 'ok');
    return api(`/api/notifications/${encodeURIComponent(id)}/resend`, 'POST', { channel: 'email' })
      .then((res) => {
        preview.commit();
        if (row) row.status = 'sent';
        render();
        toast(`Sent by email${res.to ? ' to ' + res.to : ''}`, 'ok');
      })
      .catch((e) => {
        preview.rollback();
        if (was && row) { row.channel = was.channel; row.status = was.status; }
        render();
        toast(e.message, 'err');
      });
  },
  /* ── two-step sign-in ─────────────────────────────────────── */
  '2fa-start': async (el) => {
    // The key is the server's to invent, so the press is answered with a line
    // while it is made - a button that sits there looks broken.
    el.disabled = true;
    toast('Making a key for the app…', 'ok');
    try {
      const res = await api('/api/account/2fa/start', 'POST', {});
      S.twoStep = { on: false, recovery_left: 0, has_secret: true, secret: res.secret, otpauth: res.otpauth, qr: res.qr || '', account: res.account };
      render();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      el.disabled = false;
    }
  },
  '2fa-copy': async () => {
    const keyEl = $('[data-2fa-secret]');
    const secret = keyEl ? keyEl.textContent.replace(/\s+/g, '') : '';
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
    } catch {
      const box = document.createElement('textarea');
      box.value = secret;
      document.body.appendChild(box);
      box.select();
      try { document.execCommand('copy'); } catch { /* the key is on screen either way */ }
      box.remove();
    }
    toast('Setup key copied', 'ok');
  },
  '2fa-cancel': () => {
    // The secret is left in the database switched off; starting again replaces it.
    S.twoStep = null;
    loadTwoStep(true);
    render();
  },
  '2fa-confirm': (el) => {
    const field = $('[data-2fa-code]');
    const code = String((field && field.value) || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) { toast('Six digits, from the app', 'warn'); if (field) field.focus(); return; }
    el.disabled = true;
    return api('/api/account/2fa/confirm', 'POST', { code })
      .then((res) => {
        S.twoStepRecovery = res.recovery || [];
        S.twoStep = { on: true, recovery_left: (res.recovery || []).length, has_secret: true };
        S.twoStepRecoveryShown = true;
        // The snapshot this page loaded with still says the setup gate is
        // owed; the server just turned two-step on, so say so here or the
        // next paint bounces this tab onto the card it just finished.
        if (S.d && S.d.security) S.d.security.needs_two_step = false;
        render();
        toast('Two-step sign-in is on - save the recovery codes', 'ok');
      })
      .catch((e) => { toast(e.message, 'err'); })
      .finally(() => { el.disabled = false; });
  },
  '2fa-off': () => {
    // A code, not a browser prompt: the same rule as everywhere else - the
    // screen that decides it is the screen that draws it.
    S.twoStepOff = true;
    render();
  },
  '2fa-off-cancel': () => { S.twoStepOff = false; render(); },
  '2fa-off-confirm': (el) => {
    const field = $('[data-2fa-off-code]');
    const code = String((field && field.value) || '').trim();
    if (!code) { toast('Enter the code, or a recovery code', 'warn'); return; }
    el.disabled = true;
    return api('/api/account/2fa/off', 'POST', { code })
      .then(() => {
        S.twoStep = { on: false, recovery_left: 0, has_secret: false };
        S.twoStepRecovery = [];
        S.twoStepOff = false;
        // Off in settings is the person's proved choice, and the server now
        // keeps it that way (ever-enrolled): the next sign-in asks for the
        // password only, so the snapshot flag goes with it here too.
        if (S.d && S.d.security) S.d.security.needs_two_step = false;
        render();
        toast('Two-step sign-in is off', 'ok');
      })
      .catch((e) => { toast(e.message, 'err'); })
      .finally(() => { el.disabled = false; });
  },
  'backup-verify': () => {
    const input = $('[data-backup-manifest]');
    if (input) input.click();
  },
  'doc-download': (el) => {
    const kind = el.dataset.kind;
    const id = el.dataset.id;
    if (!kind || !id) return;
    openDocFile(kind, id);
  },

  /* ── documents: the pencil and the envelope ───────────────── */
  'doc-edit': () => {
    const doc = currentDoc();
    if (!doc) return;
    // The sheet as it stands, before a word of it changes: an edit is a
    // difference from this, so the lines nobody touches stay the register's.
    const nums = {};
    for (const el of docNumMarks()) {
      const key = el.getAttribute('data-doc-num-mark') || '';
      const n = numFromText(el.textContent);
      if (key && n !== null) nums[key] = n;
    }
    S.docBase = { kind: doc.kind, id: doc.id, texts: docInlineSnapshot(), nums };
    S.docEdit = doc;
    render();
  },
  'doc-edit-cancel': () => {
    S.docEdit = null;
    S.docBase = null;
    render();
  },
  'doc-edit-save': async (el) => {
    const doc = S.docEdit || currentDoc();
    if (!doc) return;
    // What was typed, laid over what was already saved: a line nobody touched
    // is not sent, and a line nobody ever saved keeps printing the register.
    const fields = { ...docFieldsOf(doc.kind, doc.id), ...docInlineCollect() };
    const numbers = docNumCollect();
    el.disabled = true;
    // The edit is on the document on the click, and the document prints it from
    // that moment; the request only makes it the saved version.
    const key = `${docStore(doc.kind)}:${doc.id}`;
    const was = docs().edits[key];
    const preview = optimistic(() => {
      docs().edits[key] = {
        kind: docStore(doc.kind), id: doc.id, fields,
        updated_at: was ? was.updated_at : null, updated_by_name: (S.d.me && (S.d.me.name || S.d.me.email)) || null,
      };
    });
    try {
      // The version this screen was drawn from. The server compares it with the
      // saved one, so a second person's save cannot be silently typed over.
      const baseAt = (was && was.updated_at) || null;
      const res = await apiWithDelta(`/api/docs/${doc.kind}/${doc.id}/edits`, 'PUT', { fields, numbers, baseAt });
      preview.commit();
      apply(res);
      docs().edits[`${docStore(doc.kind)}:${doc.id}`] = {
        kind: docStore(doc.kind), id: doc.id, fields: res.fields || {},
        updated_at: res.updated_at || null, updated_by_name: res.updated_by_name || null,
      };
      S.docEdit = null;
      S.docBase = null;
      render();
      // A figure is the one edit that changes the register as well, and the
      // person who typed it should be told which of the two just moved.
      toast(Object.keys(numbers).length ? 'Saved - the register moved with this document' : 'Saved on this document', 'ok');
    } catch (e) {
      preview.rollback();
      if (was) docs().edits[key] = was; else delete docs().edits[key];
      render();
      toast(e.message, 'err');
      // A stale copy is not a failed save: somebody else's version is the one on
      // the paper, so the screen fetches it instead of leaving the typist with a
      // sheet that no longer matches the file.
      if (e && (e.code === 'stale_doc' || e.status === 409)) loadDocs(true);
    } finally {
      el.disabled = false;
    }
  },
  'doc-send': () => {
    const doc = currentDoc();
    if (doc) docSendModal(doc.kind, doc.id);
  },
  'doc-link-copy': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const doc = currentDoc();
    if (!doc) return;
    const status = $('[data-doc-send-status]');
    if (status) status.textContent = 'Making a link…';
    try {
      const res = await api(`/api/docs/${doc.kind}/${doc.id}/link`, 'POST', {});
      const copied = await copyToClipboard(res.url);
      if (status) status.textContent = copied ? `Link copied · expires ${repDate(res.expiresAt)}` : res.url;
      else toast(copied ? 'Link copied' : res.url, 'ok');
    } catch (e) {
      if (status) status.textContent = e.message;
      else toast(e.message, 'err');
    }
  },
  'save-view': () => saveViewModal(),
  'apply-view': (el) => applyView(el.dataset.view),
  'del-view': (el) => deleteView(el.dataset.view),
  'new-customer': () => customerModal(null),
  'edit-customer': (el) => {
    const c = (S.customers.rows || []).find((x) => x.id === el.dataset.id);
    if (c) customerModal(c);
  },
  'del-customer': async (el) => {
    if (!confirm(`Delete ${el.dataset.name} from the customer master? Orders stay as they are.`)) return;
    const gone = el.dataset.id;
    const was = { rows: S.customers.rows, missing: S.customers.missing };
    // The row leaves the customer master on the click.
    const preview = optimistic(() => {
      S.customers = { ...S.customers, rows: (was.rows || []).filter((c) => String(c.id) !== String(gone)) };
    });
    try {
      const res = await apiWithDelta('/api/customers/' + encodeURIComponent(gone), 'DELETE');
      preview.commit();
      S.customers.rows = res.customers;
      S.customers.missing = res.missing;
      render();
      toast('Customer deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'customers-backfill': async (el) => {
    // Working at once: this reads the whole order book, so it is a job.
    if (el) el.disabled = true;
    toast('Reading the order book…', 'ok');
    try {
      const res = await apiWithDelta('/api/customers/backfill', 'POST', {});
      S.customers.rows = res.customers;
      S.customers.missing = res.missing;
      render();
      toast(`${res.added} customer(s) added from the order book`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },
  'note-at': (el) => {
    const id = el.dataset.id;
    const box = document.querySelector(`[data-note-input="${id}"]`);
    if (!box) return;
    box.focus();
    const pos = box.selectionStart ?? box.value.length;
    box.value = box.value.slice(0, pos) + '@' + box.value.slice(pos);
    box.setSelectionRange(pos + 1, pos + 1);
    paintNoteMentions(box);
  },
  'note-attach': (el) => {
    const input = document.querySelector(`[data-file-input="${el.dataset.id}"]`);
    if (input) input.click();
  },
  'note-mention': (el) => insertNoteMention(el),
  'add-note': async (el) => {
    const id = el.dataset.id;
    const box = document.querySelector(`[data-note-input="${id}"]`);
    const body = box ? box.value.trim() : '';
    if (!body) { if (box) box.focus(); return; }
    const verdict = S.notes.verdict || null;
    // The entry is on the order in this frame. The server owns the id, so the
    // first version is a stand-in with the same shape; the answer replaces it
    // milliseconds later, and a refusal puts the box back with what was typed
    // still in it - being fast costs nothing.
    const before = S.notes;
    const temp = {
      id: `tmp-${Date.now()}`, body, verdict,
      author_sub: S.d.me.sub, author_name: S.d.me.name || S.d.me.email || '',
      created_at: new Date().toISOString(),
    };
    const preview = optimistic(() => {
      S.notes = { ...before, orderId: id, rows: [temp, ...(before.rows || [])], verdict: null };
    }, { quiet: true });
    if (box) box.value = '';
    paintNoteChalk(id, null);
    const repaint = () => {
      const host = document.querySelector(`[data-notes="${id}"]`);
      if (host) host.innerHTML = notesHtml(id);
      paintNoteCount(id);
    };
    repaint();
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(id) + '/notes', 'POST', { body, verdict });
      preview.commit();
      S.notes = { orderId: id, rows: res.notes || [], verdict: null };
      repaint();
      toast(verdict ? `Entry added - ${VERDICT_LABEL[verdict]}` : 'Entry added', verdict === 'fail' ? 'warn' : 'ok');
    } catch (e) {
      preview.rollback();
      S.notes = before;
      if (box) box.value = body;
      repaint();
      toast(e.message, 'err');
    }
    el.disabled = false;
  },
  'note-verdict-menu': (el) => {
    // The three verdicts stay out of the way until somebody asks for one: a
    // composer with four controls in it reads as a form, and a note is a line.
    const tools = el.closest('.note-tools');
    if (!tools) return;
    const open = !tools.classList.contains('chips-open');
    tools.classList.toggle('chips-open', open);
    el.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) tools.querySelector('.v-chip')?.focus();
  },
  'note-verdict': (el) => {
    // The chip is a toggle: the same one again means "no verdict, just a note".
    const v = el.dataset.v;
    S.notes.verdict = S.notes.verdict === v ? null : v;
    paintNoteChalk(el.dataset.id, S.notes.verdict);
  },
  'del-note': async (el) => {
    if (!confirm('Delete this note?')) return;
    const id = el.dataset.id;
    const noteId = el.dataset.note;
    const before = S.notes;
    const repaint = () => {
      const host = document.querySelector(`[data-notes="${id}"]`);
      if (host) host.innerHTML = notesHtml(id);
      paintNoteCount(id);
    };
    // The entry leaves the thread on the click; the delete follows it.
    const preview = optimistic(() => {
      S.notes = { ...before, orderId: id, rows: (before.rows || []).filter((n) => String(n.id) !== String(noteId)) };
    }, { quiet: true });
    repaint();
    try {
      const res = await api(`/api/orders/${encodeURIComponent(id)}/notes/${encodeURIComponent(noteId)}`, 'DELETE');
      preview.commit();
      S.notes = { ...S.notes, orderId: id, rows: res.notes || [] };
      repaint();
    } catch (e) {
      preview.rollback();
      S.notes = before;
      repaint();
      toast(e.message, 'err');
    }
  },
  'import-dispatches': () => dispatchImportModal(),
  'tag-order': (el) => tagModal(el.dataset.id),
  'untag-order': (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (!o) return;
    const tags = (o.tags || []).filter((t) => t !== el.dataset.tag);
    // The chip is off the row before the request leaves.
    return paintThen(() => {
      const copy = S.d.orders.slice();
      const at = copy.findIndex((x) => x.id === o.id);
      copy[at] = { ...o, tags };
      S.d.orders = copy;
    }, () => apiWithDelta('/api/orders/' + encodeURIComponent(o.id) + '/tags', 'PUT', { tags }));
  },
  'bulk-clear': () => { S.picked.clear(); render(); },
  'audit-clear': () => {
    Object.assign(S.activity, { q: '', entity: 'all', actor: '', from: '', to: '' });
    loadActivity();
  },
  'audit-more': () => loadActivity(true),
  // The page re-reads itself on every visit and whenever a delta says something
  // moved; this is for the person who does not want to take that on trust.
  'audit-refresh': () => { S.activity.dirty = true; render(); },
  'sessions-refresh': () => loadSessions(),
  'analytics-retry': () => { S.analytics.failedAt = 0; loadAnalytics(true); },
  // A row in the live panel: who opened what, on which device, and what they
  // changed last.
  'live-person': (el) => { livePersonModal(el.dataset.sub); },
  'revoke-session': async (el) => {
    const id = el.dataset.id;
    if (!confirm('Sign that device out? It will have to sign in again.')) return;
    el.disabled = true;
    // The device leaves the list on the click; the list is reloaded from the
    // server's own answer a moment later.
    const was = (S.sessions && S.sessions.rows) || [];
    S.sessions = { ...(S.sessions || {}), rows: was.filter((r) => String(r.id) !== String(id)) };
    render();
    try {
      const res = await apiWithDelta('/api/sessions/revoke', 'POST', { id });
      await loadSessions();
      render();
      toast(res.revoked ? 'Device signed out' : 'That device was already gone', 'ok');
    } catch (e) {
      S.sessions = { ...(S.sessions || {}), rows: was };
      render();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'revoke-others': async (el) => {
    if (!confirm('Sign out every other device? You stay signed in here.')) return;
    // Working at once: the press is acknowledged before the Worker answers.
    if (el) el.disabled = true;
    toast('Signing the other devices out…', 'ok');
    try {
      const res = await apiWithDelta('/api/sessions/revoke-others', 'POST');
      await loadSessions();
      toast(res.revoked ? `${res.revoked} device(s) signed out` : 'No other devices to sign out', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },
  'open-order': (el) => openDrawer(el.dataset.id),
  'profile-order': (el) => { const id = el.dataset.id; closeModal(); openDrawer(id); },
  'profile-lead': (el) => { const id = el.dataset.id; closeModal(); location.hash = '#/sales'; void loadLead(id); },
  // The attention card opens six rows by default: a dashboard is read standing
  // up, and twelve rows push the shortcuts off the screen. Anyone who wants the
  // rest asks for it.
  'attn-more': () => { S.attnAll = !S.attnAll; render(); },
  'close-drawer': () => closeDrawer(),
  'new-order': () => orderModal(null),
  'edit-order': (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (o) orderModal(o);
  },
  // Every filter off, in one press: the count in the header and the dashboard
  // tile should point at the same list.
  'orders-clear': () => {
    S.q = '';
    S.status = 'all';
    S.rag = 'all';
    S.stage = 'all';
    S.orderDept = '';
    S.lateStep = false;
    render();
  },
  'delete-order': async (el) => {
    const o = S.d.orders.find((x) => x.id === el.dataset.id);
    if (!o) return;
    if (!confirm(`Delete order ${o.id} for ${o.customer || 'customer'}? Its stages and dispatches are removed too.`)) return;
    // The order leaves the book and the drawer closes on the click: a deleted
    // order that stays on screen is a second in which somebody edits it.
    const preview = optimistic(() => { S.d.orders = S.d.orders.filter((x) => x.id !== o.id); });
    closeDrawer();
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(o.id), 'DELETE');
      preview.commit();
      apply(res); render(); toast('Order deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'stage-focus': (el) => {
    S.openStage = el.dataset.stage || null;
  },
  'stage-set': async (el) => {
    const id = el.dataset.id;
    const stage = el.dataset.stage;
    const before = (S.d.orders || []).find((o) => o && String(o.id) === String(id));
    const designResubmit = stage === 'des' && !!designChangeRequest(before || {});
    // The planned date is read-only and there is no second date box: the day a
    // step is signed off is the day the button is pressed.
    const date = S.d.today;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { actual: date }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${stage}`, 'POST', { date });
      preview.commit();
      apply(res);
      writeActionFeedbackFromElement(el, stage === 'apr' ? 'Approved' : designResubmit ? 'Resubmitted' : 'Marked done', 'ok', 'check');
      render();
      if (stage === 'apr') toast('Drawing approved', 'ok', 'Approved');
      else if (designResubmit) toast('Changes fixed - sent to the Design TL', 'ok', 'Resubmitted');
      else toast(`Stage marked done on ${fmt(date)}`, 'ok');
    } catch (e) { preview.rollback(); toast(e.message, 'err'); el.disabled = false; }
  },
  // Undoing an accidental completion is an admin act, and it is written down:
  // the reason goes into Activity beside the date that came off.
  'stage-reopen': (el) => {
    const { id, stage, name } = el.dataset;
    modal({
      title: `Undo the completion of ${name || 'this step'}?`,
      sub: 'The completion date is cleared and the step returns to its department. The reason stays in Activity.',
      submit: 'Undo completion',
      body: `<label class="field"><span>Why should this completion be undone?</span>
        <textarea name="reason" rows="3" maxlength="400" required autofocus
          placeholder="e.g. wrong drawing uploaded - the customer changed the panel layout"></textarea></label>`,
      onSubmit: async (data) => {
        const reason = String(data.reason || '').trim();
        if (reason.length < 3) { toast('Write why - it goes in the log', 'err'); return; }
        // The done date comes off the row on the press, and the dialog closes
        // with it. A refusal puts the date back and says why.
        const preview = optimistic(() => { previewStage(id, stage, { actual: null }); });
        closeModal();
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}`, 'POST', { date: null, reason });
          preview.commit();
          apply(res);
          clearActionFeedbackFromElement(el);
          render();
          if (S.open === id) openDrawer(id, true);
          toast('Completion undone - the reason is in Activity', 'info', 'Undo');
        } catch (e) {
          preview.rollback();
          render();
          toast(e.message, 'err');
        }
      },
    });
  },
  // The step cannot be signed off while the work in front of it is still open.
  // The button says which step it is waiting for instead of letting the click do
  // nothing, and the server refuses the same thing from an old tab.
  // A tab on the Design desk. It lives in the state, not in the DOM, so the
  // poll that repaints every twenty seconds cannot throw the person back to
  // the first tab while they are reading the third.
  'dsg-tab': (el) => {
    S.designTab = el.dataset.tab || 'pool';
    render();
  },
  'all-tab': (el) => {
    const choice = el.dataset.tab === 'completed' ? 'completed' : 'open';
    const view = el.dataset.view || '';
    if (view === 'design') {
      // Normalize the legacy `done` parent tab so the nested choice can change.
      S.designTab = 'all';
      S.designAllTab = choice;
    } else if (DESK_PROFILES[view]) {
      if (!S.deskAllTab) S.deskAllTab = {};
      if (!S.deskTab) S.deskTab = {};
      S.deskTab[view] = 'all';
      S.deskAllTab[view] = choice;
    } else return;
    render();
  },
  // One handler for every floor's desk, so choosing a list behaves the same
  // whichever department is looking. The choice is remembered per page.
  'desk-tab': (el) => {
    // Dispatch renders at #/dispatchdesk, but its shared desk profile is named
    // `dispatch`. Prefer the view printed on the control, with a route fallback
    // for older markup, so its selector always writes the profile it reads.
    const routeView = S.view === 'dispatchdesk' ? 'dispatch' : S.view;
    const view = el.dataset.view || routeView;
    if (!DESK_PROFILES[view]) return;
    if (!S.deskTab) S.deskTab = {};
    S.deskTab[view] = el.dataset.tab || 'pool';
    render();
  },
  'work-filter': (el) => {
    const view = el.dataset.view;
    if (!['design', 'purchase', 'production', 'qc', 'dispatch'].includes(view)) return;
    if (!S.workFilter) S.workFilter = {};
    S.workFilter[view] = el.dataset.filter === 'completed' ? 'completed' : 'active';
    render();
  },
  // The drawing, on screen, with the decision under it.
  'look': (el) => {
    lookOpen(el.dataset.id, el.dataset.file || '');
  },
  'look-step': (el) => {
    lookStep(Number(el.dataset.to) || 1);
  },
  // Approving from the viewer is the same act as approving from the row - the
  // same endpoint, the same date - so nothing about the queue changes except
  // that the person has actually seen what he is signing.
  'look-approve': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, 'apr', { actual: S.d.today }); });
    closeModal();
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/apr`, 'POST', { date: S.d.today });
      preview.commit();
      apply(res);
      render();
      toast('Drawing approved', 'ok', 'Approved');
    } catch (e) {
      preview.rollback();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  // The switch above the list. It narrows what is in front of you - the pool,
  // your own desk, the TL's queue - rather than adding a fifth tab for a
  // question that applies to all of them.
  'dsg-late': () => {
    S.designLate = !S.designLate;
    render();
  },
  'dsg-clear': () => {
    S.dsgPicked = new Set();
    render();
  },
  // Several drawings, one name. One request and one bell: it is one decision,
  // and ten POSTs would have been ten mails to the same person.
  'dsg-bulk': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const sel = document.querySelector('[data-dsg-bulk]');
    const sub = sel ? String(sel.value || '') : '';
    const ids = [...(S.dsgPicked || new Set())];
    if (!ids.length) return;
    if (!sub) {
      toast('Pick who should get them first', 'warn', 'Assign');
      if (sel) sel.focus();
      return;
    }
    const who = (stageTeam(designStage()).find((p) => p.sub === sub) || {}).name || 'the designer';
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/orders/bulk', 'POST', { ids, action: 'assign', stage: 'des', sub });
      S.dsgPicked = new Set();
      apply(res);
      render();
      const n = Number(res.changed) || ids.length;
      toast(`${n} drawing${n === 1 ? '' : 's'} given to ${who}`, 'ok', 'Assigned');
    } catch (e) {
      el.disabled = false;
      toast(e.message, 'err');
    }
  },

  /* ── the bill of material ─────────────────────────────────── */
  // Choosing a configuration: the sheet is copied onto the order, so what the
  // order was built from cannot change under it later.
  'bom-pick': (el) => bomPickModal(el.dataset.id),
  'bom-paste': (el) => bomPasteModal(el.dataset.id),
  'bom-apply': (el) => {
    const { id, cfg } = el.dataset;
    if (!orderBomEditAllowed(id)) { closeModal(); explainBomEditDenied(id); return; }
    // The sheet is the shop's own product list, already in the snapshot, so the
    // rows can go on the order before the Worker has agreed to them.
    const sheet = ((S.d.bom && S.d.bom.configs) || []).find((c) => String(c.id) === String(cfg));
    closeModal();
    return paintThen(
      () => {
        if (!sheet) return;
        S.bom = { orderId: id, lines: (sheet.lines || []).map((l) => ({ ...l })), totals: null, loading: false, error: '' };
        S.d.bom = S.d.bom || {};
        S.d.bom.orders = { ...(S.d.bom.orders || {}), [id]: S.bom.lines };
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/bom`, 'POST', { config_id: cfg }),
      () => { loadBom(id, true); toast('Sheet put on the order', 'ok', 'Bill of material'); },
    );
  },
  'bom-clear': (el) => {
    const id = el.dataset.id;
    if (!orderBomEditAllowed(id)) { explainBomEditDenied(id); return; }
    return paintThen(
      () => {
        S.bom = { orderId: id, lines: [], totals: null, loading: false, error: '' };
        if (S.d.bom && S.d.bom.orders) S.d.bom.orders = { ...S.d.bom.orders, [id]: [] };
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/bom`, 'DELETE'),
      () => toast('Sheet cleared - the order still works without one', 'ok', 'Bill of material'),
    );
  },
  /* ── the work that leaves the gate ────────────────────────── */
  'jw-new': (el) => {
    const orderId = el.dataset.order;
    modal({
      title: 'Send work out',
      sub: 'Galvanising and powder coating go out on a challan, come back weighed, and are billed weeks later. Record all three here.',
      body: outsideFormHtml({ order_id: orderId, basis: 'kg', gst_pct: 18 }),
      submit: 'Save the job',
      onSubmit: () => {
        const root = document.querySelector('.modal-body') || document;
        const form = readOutsideForm(root);
        if (!form.vendor || !form.process) {
          toast('A job needs a vendor and a process', 'warn', 'Outside'); return Promise.resolve();
        }
        closeModal();
        return paintThen(
          () => { S.outside = { ...(S.outside || {}), loading: true }; },
          () => apiWithDelta('/api/outside', 'POST', { ...form, order_id: orderId }),
          () => { toast('Job sent out', 'ok', 'Outside'); loadOutside(orderId, true); },
        );
      },
    });
  },
  'jw-edit': (el) => {
    const job = ((S.outside && S.outside.rows) || []).find((j) => String(j.id) === String(el.dataset.id));
    if (!job) { toast('That job is not loaded any more', 'warn'); return; }
    modal({
      title: `Edit ${job.no}`,
      sub: 'Weights, the challan and the vendor bill all move here. A closed job does not.',
      body: outsideFormHtml(job),
      submit: 'Save',
      onSubmit: () => {
        const root = document.querySelector('.modal-body') || document;
        const form = readOutsideForm(root);
        closeModal();
        return paintThen(
          () => { S.outside = { ...S.outside, loading: true }; },
          () => apiWithDelta('/api/outside', 'POST', { ...form, id: job.id, order_id: job.order_id }),
          () => { toast('Job updated', 'ok', 'Outside'); loadOutside(job.order_id, true); },
        );
      },
    });
  },
  'jw-next': (el) => {
    const id = el.dataset.id;
    const status = el.dataset.s;
    const job = ((S.outside && S.outside.rows) || []).find((j) => String(j.id) === String(id));
    const say = {
      out: 'Sent out', back: 'Back in the shed', billed: 'Billed', closed: 'Paid',
    }[status] || 'Moved';
    return paintThen(
      () => {},
      () => apiWithDelta(`/api/outside/${encodeURIComponent(id)}/status`, 'POST', { status }),
      () => {
        toast(say, 'ok', 'Outside');
        if (job) loadOutside(job.order_id, true);
      },
    );
  },

  /* ── the packing list, and the signature ──────────────────── */
  /* ── when the money comes in ──────────────────────────────── */
  'pay-terms': (el) => payTermsModal(el.dataset.id),
  'pay-preset': (el) => {
    const [a, b, c] = String(el.dataset.v || '').split(',').map((n) => Number(n) || 0);
    const set = (k, v) => {
      const box = document.querySelector(`[data-terms="${k}"]`);
      if (box) box.value = v;
    };
    set('advance', a); set('before_dispatch', b); set('after_delivery', c);
    // The sum sits below the three boxes and has to follow a preset like it
    // follows typing.
    const host = document.querySelector('[data-terms-sum]');
    if (host) {
      const total = Math.round((a + b + c) * 100) / 100;
      const whole = Math.abs(total - 100) < 0.005;
      host.className = 'terms-sum' + (whole ? ' ok' : ' off');
      host.innerHTML = whole
        ? `${icon('check')} Adds to <b>100%</b> - a whole contract.`
        : `${icon('warn')} Adds to <b>${pctLabel(total)}%</b>${total > 100 ? ' - more than the contract' : ` - ${pctLabel(100 - total)}% short of it`}.`;
    }
  },
  'pay-add': (el) => payAddModal(el.dataset.id, el.dataset.kind),
  'pay-del': (el) => {
    const { id, pay } = el.dataset;
    return paintThen(
      () => {
        const map = { ...(S.d.payments || {}) };
        map[id] = (map[id] || []).filter((r) => String(r.id) !== String(pay));
        S.d.payments = map;
      },
      () => apiWithDelta(`/api/orders/${encodeURIComponent(id)}/payments/${encodeURIComponent(pay)}`, 'DELETE'),
      () => toast('Payment removed', 'warn', 'Money'),
    );
  },
  /* ── quotations ───────────────────────────────────────────── */
  /* ── the sales desk ───────────────────────────────────────── */
  'sales-reload': () => loadSales(true),
  'sales-tab': (el) => {
    S.sales = { ...S.sales, filter: el.dataset.tab || '', stage: '', limit: 0 };
    render();
  },
  // A funnel row narrows the list to that stage; the chip in the list head
  // clears it, and choosing any tab clears it as well.
  'sales-stage': (el) => {
    const key = el.dataset.stage || '';
    S.sales = { ...S.sales, filter: 'all', stage: S.sales.stage === key ? '' : key, limit: 0 };
    render();
  },
  'sales-stage-clear': () => {
    S.sales = { ...S.sales, stage: '', limit: 0 };
    render();
  },
  // A lost reason or a loss bar opens the Lost enquiries on this same page.
  'sales-lost-tab': () => {
    S.dash = { ...S.dash, tab: 'desk', member: '' };
    S.lead = eqNone();
    S.sales = { ...S.sales, filter: 'lost', stage: '', limit: 0 };
    render();
    if (!(S.sales && S.sales.fresh)) loadSales();
  },
  'sales-more': () => { S.sales = { ...S.sales, limit: (S.sales.limit || 100) + 100 }; render(); },
  // The list is its own dataset, loaded on demand: opening it is a request, not
  // only a repaint, or the page shows an empty table that reads as a CRM with no
  // customers in it.
  'sales-open': () => {
    S.dash = { ...S.dash, tab: 'desk', member: '' };
    S.lead = eqNone();
    S.sales = { ...S.sales, filter: 'open' };
    render();
    loadSales();
  },
  'dash-tab': (el) => {
    S.dash = { ...S.dash, tab: el.dataset.tab || 'board', member: '' };
    // An open enquiry is a panel over this page, not a page of its own. Choosing
    // a tab is leaving the panel - without this it stayed on screen and the tab
    // did nothing anybody could see, which is how a shop gets stuck on a form
    // with no way back to the list.
    S.lead = eqNone();
    render();
    // Enquiries is a request, not only a repaint: the list is its own dataset
    // and opening the tab without fetching it drew an empty table, which reads
    // as a CRM with no enquiries in it. Paint first, then fetch - the tab has
    // already changed by the time the request goes out.
    if (S.dash.tab === 'desk' && !(S.sales && S.sales.fresh)) loadSales();
  },
  // A funnel step is a question about the enquiries, so it opens them - on the
  // Enquiries tab, filtered to what is still in play, rather than a dashboard
  // that filters itself into a shape nobody can read.
  'dash-funnel-tab': (el) => {
    S.dash = { ...S.dash, tab: 'desk', member: '' };
    S.lead = eqNone();
    S.sales = { ...S.sales, filter: 'all', stage: el.dataset.stage || '', limit: 0 };
    render();
    if (!(S.sales && S.sales.fresh)) loadSales();
  },
  'dash-period-pick': (el) => {
    const period = el.dataset.period || el.value || 'all';
    if (!PERIOD_CHOICES.some((p) => p.key === period)) return;
    if (period === 'custom') {
      // Cancel an in-flight request while the dates are being selected.
      dashRequestSeq += 1;
      S.dash = { ...S.dash, period, customPending: true, loading: false, error: '', day: '', month: '', member: '' };
      render();
      return;
    }
    S.dash = { ...S.dash, period, customPending: false, day: '', month: '', member: '' };
    loadDash(true);
  },
  'dash-apply': () => {
    const from = (document.getElementById('dashFrom') || {}).value || '';
    const to = (document.getElementById('dashTo') || {}).value || '';
    if (!from || !to) { toast('Select both dates, then press Apply', 'err'); return; }
    S.dash = { ...S.dash, period: 'custom', from: from <= to ? from : to, to: from <= to ? to : from,
      customPending: false, day: '', month: '', member: '' };
    loadDash(true);
  },
  'dash-measure': (el) => {
    // Changing the measure must not re-read the book: the server sends every
    // shape for every measure, and the switch is a redraw, not a request.
    S.dash = { ...S.dash, measure: el.dataset.measure || 'value' };
    render();
  },
  // A bar is a month: clicking it opens that month's orders in the day panel's
  // place, because "what was October" is the same question as "what was the
  // 5th", asked at a different size.
  // A pipeline card opens the enquiry itself, in the same drawer the desk uses -
  // the board is a way of choosing what to work, not a second place to edit it.
  'dash-lead': (el) => { loadLead(el.dataset.id); },
  'dash-month': (el) => {
    const month = el.dataset.month || '';
    S.dash = { ...S.dash, month: S.dash.month === month ? '' : month, day: '' };
    render();
  },
  'dash-day': (el) => {
    const day = el.dataset.day || '';
    // A day press also moves the month being looked at, so the grid and the
    // panel can never be showing two different months.
    S.dash = {
      ...S.dash,
      day: S.dash.day === day ? '' : day,
      calMonth: day ? day.slice(0, 7) : S.dash.calMonth,
    };
    render();
  },
  // A bar of the trend chart is a day or a month: clicking it opens that day in
  // the panel beside the calendar, which is the same question at a fine grain.
  'dash-trend-bar': (el) => {
    const key = el.dataset.key || '';
    if (!key) return;
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      S.dash = { ...S.dash, day: key, calMonth: key.slice(0, 7), chartBar: key };
    } else if (/^\d{4}-\d{2}$/.test(key)) {
      S.dash = { ...S.dash, chartBar: key, calMonth: key };
    }
    render();
  },
  'dash-cal-step': (el) => {
    // One month either way, from whichever month is open. The grid for it is
    // already on the page, so this is a redraw and not a request.
    const step = Number(el.dataset.step) || 0;
    const months = Object.keys((S.dash.data && S.dash.data.calendars) || {}).sort();
    const today = String((S.dash.data && S.dash.data.today) || '').slice(0, 7);
    const here = S.dash.calMonth || today;
    const i = months.indexOf(here);
    const next = months[Math.max(0, Math.min(months.length - 1, (i < 0 ? months.length - 1 : i) + step))] || here;
    if (next === here) return;
    S.dash = {
      ...S.dash,
      calMonth: next,
      day: next === today ? String((S.dash.data && S.dash.data.today) || '').slice(0, 10)
        : (lastBookedDay((S.dash.data && S.dash.data.calendars) || {}, next) || `${next}-01`),
    };
    render();
  },
  'dash-cal-today': () => {
    const today = String((S.dash.data && S.dash.data.today) || '').slice(0, 10);
    if (!today) return;
    S.dash = { ...S.dash, calMonth: today.slice(0, 7), day: today };
    render();
  },
  'dash-cal-month': (el) => {
    const month = el.value || '';
    if (!month) return;
    // The panel follows the month. Landing on a month with no chosen day and
    // leaving the old day's rows beside it is the panel and the grid showing two
    // different months, which is worse than an empty panel.
    const today = String((S.dash.data && S.dash.data.today) || '').slice(0, 10);
    S.dash = {
      ...S.dash,
      calMonth: month,
      day: month === today.slice(0, 7)
        ? today
        : (lastBookedDay((S.dash.data && S.dash.data.calendars) || {}, month) || `${month}-01`),
    };
    render();
  },
  'dash-cal-year': (el) => {
    const year = el.value || '';
    const now = String((S.dash.data && S.dash.data.today) || '').slice(0, 7);
    if (!year) return;
    // Keeping the month when the year changes is what makes the two selects
    // feel like one control: step a year back, still looking at December.
    const months = Object.keys((S.dash.data && S.dash.data.calendars) || {});
    const sameMonth = months.find((m) => m.slice(0, 4) === year && m.slice(5) === now.slice(5));
    const fallback = months.filter((m) => m.slice(0, 4) === year).sort().reverse()[0];
    const month = sameMonth || fallback || now;
    const today = String((S.dash.data && S.dash.data.today) || '').slice(0, 10);
    S.dash = {
      ...S.dash,
      calMonth: month,
      day: month === today.slice(0, 7)
        ? today
        : (lastBookedDay((S.dash.data && S.dash.data.calendars) || {}, month) || `${month}-01`),
    };
    render();
  },
  'dash-member': (el) => {
    const sub = el.dataset.sub || '';
    S.dash = { ...S.dash, member: S.dash.member === sub ? '' : sub };
    render();
  },
  // The month's number, set from the ring that draws it. The board already
  // knows every month on the chart, so the sheet offers the ones it is showing
  // rather than a calendar picker nobody asked for.
  'dash-target': () => {
    const d = (S.dash.data || {});
    const ring = d.targetRing || {};
    const months = ((d.calendars && Object.keys(d.calendars)) || []).sort().reverse();
    const chosen = ring.month || String(d.today || '').slice(0, 7);
    modal({
      title: ring.target > 0 ? 'Change the target' : 'Set a target',
      sub: 'What this month is supposed to be worth. The ring fills from what has already been booked.',
      body: `<div class="pod-form">
        <label class="field"><span>Month</span>
          <select data-target-month>
            ${(months.length ? months : [chosen]).map((m) => `<option value="${esc(m)}"${m === chosen ? ' selected' : ''}>${esc(fmtMonth(m))}</option>`).join('')}
          </select></label>
        <label class="field"><span>Amount (₹)</span>
          <input data-target-amount type="number" min="0" step="10000"
            value="${Number(ring.target) || ''}" placeholder="e.g. 3200000" /></label>
      </div>
      <p class="hint">Booked so far this month: <b>${esc(inrShort(ring.booked || 0))}</b>.
        The ring shows this number as the covered share, and the weight of the open pipeline beside it.</p>`,
      submit: 'Save the target',
      submitClass: 'primary',
      onSubmit: async () => {
        const amount = Number((document.querySelector('[data-target-amount]') || {}).value || 0);
        const month = (document.querySelector('[data-target-month]') || {}).value || chosen;
        if (!/^\d{4}-\d{2}$/.test(month)) { toast('Which month?', 'err', 'Sales'); return; }
        // The sheet closes on the press, not on the answer: a save that is slow
        // must not leave somebody pressing a button that looks dead.
        closeModal();
        toast(amount ? 'Saving the target...' : 'Clearing the target...', 'ok', 'Sales');
        await apiWithDelta('/api/sales/target', 'POST', { sub: '', month, amount });
        toast(amount ? 'Target saved' : 'Target cleared', 'ok', 'Sales');
        await loadDash(true);
        render();
      },
    });
  },
  'dash-reload': () => loadDash(true),
  'lead-new': () => {
    S.dash = { ...S.dash, tab: 'desk', member: '' };
    EQ_OPENER = document.activeElement;   // focus goes back here when the form closes
    // One key per opened form: Save pressed twice, or retried after a timeout, is one enquiry.
    S.lead = { ...eqNone(), id: '__new__', form: eqBlank(), key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}` };
    render();
  },
  'lead-open': (el) => loadLead(el.dataset.id),
  'lead-close': () => { eqRequestClose(); },
  'lead-edit': () => {
    const L = S.lead;
    if (!L.row || (L.card && L.card.note.trim() && !confirm('Leave without saving the note?'))) return;
    S.lead = { ...L, mode: 'edit', form: eqFromRow(L.row), typing: {}, msg: '', card: eqCardOf(L.row) };
    render();
  },
  'lead-dup-open': (el) => {
    if (eqDirty() && !confirm('Open the saved enquiry? What you typed here will be lost.')) return;
    return loadLead(el.dataset.id);
  },
  'lead-dup-new': (el) => { S.lead.dupOk = el.dataset.id; eqSay(''); eqRefresh(); },
  'lead-list': (el) => {
    const k = el.dataset.field;
    S.lead.typing = { ...(S.lead.typing || {}), [k]: false };
    eqSet(k === 'source' ? { source: '', campaign: '' } : { [k]: '' });
    if (S.lead.auto) delete S.lead.auto[k];
    eqRedraw();
    eqFocus(k);
  },
  'lead-pick': (el) => { S.lead.prioSet = true; eqSet({ priority: el.dataset.value }); eqRefresh(); },
  'lead-parse': () => eqRunParse(),
  'lead-focus': (el) => eqFocus(el.dataset.field),
  'lead-suggest': (el) => {
    const { field, value } = el.dataset;
    if (field === 'priority') { S.lead.prioSet = true; eqSet({ priority: value }); }
    else if (field === 'qty') eqSet({ qty: value, unit: '1000' });
    else {
      const m = eqMatch(eqForm());
      if (m) eqSet(m.reuse);
    }
    eqRedraw();
  },
  'lead-create': () => eqSubmit(),
  'lead-stage': (el) => {
    const C = S.lead.card;
    if (!C || !S.lead.row) return;
    if (C.stage !== el.dataset.stage) C.reason = '';
    C.stage = el.dataset.stage;
    S.lead.msg = '';
    syncEnquiryDialog();
  },
  'lead-correct': () => { if (S.lead.card) { S.lead.card.correct = true; syncEnquiryDialog(); } },
  'lead-day': (el) => {
    const C = S.lead.card;
    if (!C) return;
    C.next_on = eqFuDate(Number(el.dataset.days));
    S.lead.msg = '';
    syncEnquiryDialog();
  },
  'lead-follow': () => eqFollow(),
  'lead-del': async (el) => {
    const { id, name } = el.dataset;
    if (!confirm(`Delete the enquiry from ${name}? Its history goes with it.`)) return;
    S.lead.saving = true;
    render();
    try {
      await apiWithDelta(`/api/leads/${encodeURIComponent(id)}`, 'DELETE');
    } catch (e) { S.lead.saving = false; S.lead.msg = e.message; render(); return; }
    toast('Enquiry deleted', 'warn', 'Enquiry');
    S.lead = eqNone();
    render();
    await eqSaved();
  },
  'lead-convert': async () => {
    const id = S.lead.id;
    const orderId = String((S.lead.card || {}).order || '').trim();
    if (!orderId) { eqSay('Choose the order.'); return; }
    const L = S.lead;
    const send = (confirmed) => apiWithDelta(`/api/leads/${encodeURIComponent(id)}/convert`, 'POST', { order_id: orderId, confirm: confirmed });
    L.saving = true;
    render();
    try {
      await send(false).catch((e) => {
        if (e.code !== 'other_customer' || !confirm(e.message)) throw e;
        return send(true);
      });
    } catch (e) {
      L.saving = false;
      L.msg = e.code === 'other_customer' ? '' : e.message;
      render();
      return;
    }
    toast(`Linked to ${orderId}`, 'ok', 'Enquiry');
    await eqSaved();
    if (S.lead.id === id) await loadLead(id);
  },
  'sales-target': () => salesTargetModal(),
  'quote-reload': () => loadQuotes(true),
  'quote-new': () => openQuoteEditor(null),
  'quote-open': (el) => openQuoteEditor(el.dataset.id),
  'quote-back': () => {
    S.qedit = { id: null, quote: null, lines: [], totals: null, today: '', po: null, state: 'draft', next: null };
    loadQuotes(true);
    render();
  },
  'quote-line-add': () => {
    S.qedit.lines = [...(S.qedit.lines || []), { description: '', hsn: '', qty: 1, unit: 'MT', rate: '' }];
    const host = document.querySelector('[data-q-lines]');
    if (host) {
      host.innerHTML = quoteLinesHtml();
      // The new row is the one the person wants to type in.
      const rows = host.querySelectorAll('.ql-row');
      rows[rows.length - 1]?.querySelector('[data-ql="description"]')?.focus();
    }
  },
  'quote-line-del': (el) => {
    const at = Number(el.dataset.row);
    S.qedit.lines = (S.qedit.lines || []).filter((_, i) => i !== at);
    const host = document.querySelector('[data-q-lines]');
    if (host) host.innerHTML = quoteLinesHtml();
    repaintQuoteTotals();
  },
  'quote-save': (el) => {
    const id = el.dataset.id || null;
    const { form, lines } = readQuoteForm();
    if (!form.customer) { toast('Which customer is this quotation for?', 'err', 'Quotation'); return; }
    if (!lines.filter((l) => l.description || l.rate > 0).length) {
      toast('A quotation needs at least one priced line', 'err', 'Quotation');
      return;
    }
    el.disabled = true;
    return apiWithDelta('/api/quotes', 'POST', { ...form, id: id || undefined, lines })
      .then((res) => {
        toast(`${res.no} saved - ${inr(res.total)}`, 'ok', 'Quotation');
        S.quotes = { ...S.quotes, fresh: false };
        QLINE_CACHE[res.id] = lines;
        if (!id) {
          // A first save turns the editor into an edit of the saved sheet, so the
          // PO block and the actions appear without leaving the page.
          S.qedit = { ...S.qedit, id: res.id, quote: { ...form, id: res.id, no: res.no, total: res.total, status: 'draft' } };
          loadQuoteSheet(res.id);
        } else {
          S.qedit = { ...S.qedit, quote: { ...S.qedit.quote, ...form, total: res.total } };
          loadQuoteSheet(res.id);
        }
        loadQuotes(true);
        return res;
      })
      .finally(() => { el.disabled = false; });
  },
  'quote-status': (el) => {
    const { id, s: status } = el.dataset;
    const body = status === 'sent' ? { on: (S.d && S.d.today) || '' , valid_days: Number(document.querySelector('[data-qf="valid_days"]')?.value) || 30 } : {};
    const path = status === 'sent' ? `/api/quotes/${encodeURIComponent(id)}/sent` : `/api/quotes/${encodeURIComponent(id)}/status`;
    el.disabled = true;
    return apiWithDelta(path, 'POST', status === 'sent' ? body : { status })
      .then((res) => {
        toast(status === 'sent'
          ? `Marked sent - the clock is running until ${fmt(res.expires)}`
          : `Marked ${status}`, 'ok', 'Quotation');
        S.quotes = { ...S.quotes, fresh: false };
        loadQuoteSheet(id);
        loadQuotes(true);
        return res;
      })
      .finally(() => { el.disabled = false; });
  },
  'quote-po-save': (el) => {
    const id = el.dataset.id;
    const { po } = readQuoteForm();
    if (!po.po_no) { toast('A PO needs its number', 'err', 'Quotation'); return; }
    el.disabled = true;
    return apiWithDelta(`/api/quotes/${encodeURIComponent(id)}/po`, 'POST', po)
      .then((res) => {
        if (res.po && res.po.state === 'differs') {
          toast(`PO differs from the quotation by ${inr(res.po.delta)}`, 'warn', 'Check before entering the order');
        } else {
          toast('PO recorded', 'ok', 'Quotation');
        }
        S.quotes = { ...S.quotes, fresh: false };
        loadQuoteSheet(id);
        loadQuotes(true);
        return res;
      })
      .finally(() => { el.disabled = false; });
  },
  'quote-enter': (el) => quoteEnterModal(el.dataset.id),
  'quote-del': (el) => {
    const id = el.dataset.id;
    const row = (S.quotes.rows || []).find((q) => String(q.id) === String(id)) || {};
    modal({
      title: `Delete ${row.no || 'this quotation'}?`,
      sub: 'The sheet goes. If an order was entered from it, the quotation is kept as that order\'s record and cannot be deleted.',
      body: '<p class="hint">This cannot be undone.</p>',
      submit: 'Delete it',
      submitClass: 'danger',
      onSubmit: () => {
        // The row leaves on the press, like every other write in the app.
        closeModal();
        return paintThen(
          () => { S.quotes = { ...S.quotes, rows: (S.quotes.rows || []).filter((q) => String(q.id) !== String(id)) }; },
          () => apiWithDelta(`/api/quotes/${encodeURIComponent(id)}`, 'DELETE'),
          () => { toast('Quotation deleted', 'warn'); loadQuotes(true); },
        );
      },
    });
  },
  'ship-edit': (el) => shipEditModal(el.dataset.id),
  'pod-open': (el) => podModal(el.dataset.id),
  'ship-add': () => {
    // Pick up whatever the last row says before adding, so the reader is not
    // looking at a stale list when they press + after typing.
    const typed = readShipRows();
    if (typed.length) shipRows = typed;
    shipRows.push({
      component: '', section: '', part_code: null, remark: null,
      finish: shipFinish || (shipRows.find((r) => r.finish) || {}).finish || null,
      length_m: null, qty: 1, unit: 'Nos',
    });
    const host = document.querySelector('[data-ship-edit]');
    if (host) host.innerHTML = shipEditRowsHtml();
    const total = document.querySelector('[data-ship-total]');
    if (total) total.textContent = shipEditTotal();
  },
  'ship-del': (el) => {
    const at = Number(el.dataset.row);
    shipRows.splice(at, 1);
    if (!shipRows.length) shipRows.push({ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' });
    const host = document.querySelector('[data-ship-edit]');
    if (host) host.innerHTML = shipEditRowsHtml();
    const total = document.querySelector('[data-ship-total]');
    if (total) total.textContent = shipEditTotal();
  },
  // The order's sheet, minus what has already gone: the packing list for the
  // next lorry is the balance, and filling it by hand is how a row gets missed.
  'ship-from-bom': async (el) => {
    const orderId = (S.d.dispatches || []).find((x) => x.id === el.dataset.id)?.order_id;
    if (!orderId) return;
    el.disabled = true;
    // Working at once: the rows cannot be known before the balance is read, so
    // the press is answered here - the footer says it is fetching - and the job
    // then reports how much of the order is still to go.
    const tell = document.querySelector('[data-ship-total]');
    if (tell) tell.textContent = 'Reading the balance\u2026';
    try {
      const res = await api(`/api/orders/${encodeURIComponent(orderId)}/ship`);
      const left = (res.balance || []).filter((r) => r.balance > 0);
      if (!left.length) {
        if (tell) tell.textContent = shipEditTotal();
        toast('Nothing is left to send on this order', 'warn');
        el.disabled = false;
        return;
      }
      shipRows = left.map((r) => ({
        component: r.component, section: r.section || '', length_m: r.length_m, qty: r.balance, unit: r.unit || 'Nos',
      }));
      const host = document.querySelector('[data-ship-edit]');
      if (host) host.innerHTML = shipEditRowsHtml();
      const total = document.querySelector('[data-ship-total]');
      if (total) total.textContent = shipEditTotal();
      toast(`${left.length} part${left.length === 1 ? '' : 's'} still to go`, 'ok', 'From the balance');
    } catch (e) {
      if (tell) tell.textContent = shipEditTotal();
      toast(e.message, 'err');
    }
    el.disabled = false;
  },
  'pod-clear': (el) => {
    const id = el.dataset.id;
    closeModal();
    return paintThen(
      () => {
        S.d.dispatches = (S.d.dispatches || []).map((d) => (String(d.id) === String(id)
          ? { ...d, pod_by: '', pod_date: '', pod_no: '' } : d));
      },
      () => apiWithDelta(`/api/dispatches/${encodeURIComponent(id)}/pod`, 'POST', { clear: true }),
      () => toast('Signature removed', 'warn', 'Proof of delivery'),
    );
  },
  'stage-blocked': (el) => {
    const wait = el.dataset.wait || 'the step above';
    toast(`${wait} is still open - finish that first`, 'err');
  },
  // "Need changes" is a note, not a tick: the people on the step only have what
  // is written here. On the approval it sends the drawing back to its designer;
  // on any other step it says the work has to be redone, and the step wears
  // Changes Needed until it is marked again.
  'stage-changes': (el) => {
    const { id, stage, name } = el.dataset;
    const feedbackKey = el.dataset.feedbackKey || '';
    const onApr = !stage || stage === 'apr';
    const order = (S.d.orders || []).find((o) => o.id === id) || {};
    const eligible = new Map(stageTeam(designStage()).map((p) => [p.sub, p]));
    const recipients = onApr ? designPeople(order).map((p) => eligible.get(p.sub)).filter(Boolean) : [];
    const recipientField = onApr
      ? recipients.length
        ? `<label class="field"><span>Responsible designer *</span>
            <select name="to_sub" required>
              <option value="">Choose one designer</option>
              ${recipients.map((p) => `<option value="${esc(p.sub)}">${esc(p.name || p.email || p.sub)}</option>`).join('')}
            </select>
            <small class="sub-line">Only this assigned designer receives the request. The shared assignment list stays unchanged.</small>
          </label>`
        : '<p class="stage-change-no-recipient">No active Design assignee is available. Assign a designer on the Design desk before sending this request.</p>'
      : '';
    modal({
      title: onApr ? 'What needs to change?' : `What needs to change in ${name || 'this step'}?`,
      sub: onApr
        ? 'Choose one responsible designer and explain what needs to be corrected.'
        : 'The note goes to the people responsible for this step, and the status changes until it is completed again.',
      submit: 'Send it back',
      submitClass: 'primary',
      body: `${recipientField}<label class="field"><span>Points to fix</span>
        <textarea name="note" rows="4" maxlength="1200" required autofocus
          placeholder="e.g. BOM row 3 - MS angle 50x50 is missing; drawing shows 6 purlins, quote says 7"></textarea>
        <small class="sub-line">Write a few words so the next step is clear.</small></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write what needs to change', 'err'); return; }
        const toSub = onApr ? String(data.to_sub || '').trim() : '';
        if (onApr && !toSub) { toast('Choose the responsible designer', 'err'); return; }
        const url = onApr
          ? `/api/orders/${encodeURIComponent(id)}/stages/apr/changes`
          : `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/rework`;
        // The note and the red chip land on the row before the request leaves.
        // The assignee is stored separately from the existing shared assignment.
        const preview = optimistic(() => { previewStage(id, stage || 'apr', { note, to: toSub }); });
        closeModal();
        try {
          const payload = onApr ? { note, to_sub: toSub } : { note };
          const res = await apiWithDelta(url, 'POST', payload);
          preview.commit();
          apply(res);
          writeActionFeedback(feedbackKey, 'Need changes', 'bad', 'reopen');
          render();
          if (S.open === id) { openDrawer(id, true); void loadNotes(id); }
          toast(
            onApr ? 'Sent back to Design with your note' : 'Sent back with your note',
            onApr ? 'bad' : 'ok',
            onApr ? 'Need changes' : '',
          );
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  // ── the TDS & BOM phase: part one of Design ─────────────────────────────
  // Sales opens it and names the designer who carries both parts; the
  // designer hands it back; Sales verifies their own copy, the customer
  // passes it - and the days a need-changes costs go into the plan.
  'tds-start': (el) => {
    const id = el.dataset.id;
    const team = stageTeam({ key: 'des', dept: 'Design', label: 'Design & BOM' });
    if (!team.length) { toast('No designer is available on the Design desk', 'err'); return; }
    modal({
      title: 'Start the TDS & BOM',
      sub: 'Sales opens the first part of Design. The designer you name makes the TDS & BOM and carries MF & Design too - the same hands both parts.',
      submit: 'Start it',
      body: `<label class="field"><span>Who makes the TDS & BOM?</span>
        <select name="sub" required autofocus>${team.map((p) => `<option value="${esc(p.sub)}">${esc(p.name || p.sub)}</option>`).join('')}</select>
        <small class="sub-line">They get it on their desk, and the Design row carries their name before anything else can assign it.</small></label>`,
      onSubmit: async (data) => {
        const sub = String(data.sub || '');
        if (!sub) { toast('Pick the designer', 'err'); return; }
        const who = team.find((p) => p.sub === sub);
        closeModal();
        const preview = optimistic(() => {
          previewTds(id, {
            tds_state: 'building', tds_revision: 1, tds_note: null,
            tds_sub: sub, tds_name: (who && who.name) || sub, tds_at: S.d.today,
          });
          previewStage(id, 'des', { subs: [sub] });
        });
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/start`, 'POST', { sub });
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast('TDS & BOM started - the designer has it', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  'tds-submit': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewTds(id, { tds_state: 'sales', tds_at: S.d.today }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/submit`, 'POST', {});
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('Handed to Sales to verify', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'tds-verify': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewTds(id, { tds_state: 'customer', tds_at: S.d.today }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/verify`, 'POST', {});
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('Verified - the customer has it now', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'tds-pass': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewTds(id, { tds_state: 'passed', tds_at: S.d.today }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/pass`, 'POST', {});
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('Customer passed - MF & Design begins', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // Sales answers the queue in one click: the verdict records, the middle
  // step is answered with it, and MF & Design unlocks - two calls, one
  // decision, the same designer carries on.
  'tds-approve': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const o = (S.d.orders || []).find((x) => x.id === id);
    const fromSales = !!o && o.tds_state === 'sales';
    const preview = optimistic(() => { previewTds(id, { tds_state: 'passed', tds_at: S.d.today }); });
    try {
      if (fromSales) {
        const v = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/verify`, 'POST', {});
        apply(v);
      }
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/pass`, 'POST', {});
      preview.commit();
      apply(res);
      writeActionFeedbackFromElement(el, 'Approved', 'ok', 'check');
      render();
      if (S.open === id) openDrawer(id, true);
      toast('TDS & BOM approved - MF & Design begins', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // The days are the point of this dialog: the system asks, the answer is
  // added to the plan beside hold_days, and every future date moves by them.
  'tds-changes': (el) => {
    const { id } = el.dataset;
    const feedbackKey = el.dataset.feedbackKey || '';
    modal({
      title: 'What needs to change?',
      sub: 'The designer redoes the TDS & BOM at the next revision. The days you answer are added below - every future date on this order moves by them.',
      submit: 'Mark need-changes',
      body: `<label class="field"><span>Points to fix</span>
        <textarea name="note" rows="4" maxlength="1200" required autofocus
          placeholder="e.g. BOM row 3 - MS angle 50x50 is missing; drawing shows 6 purlins, quote says 7"></textarea>
        <small class="sub-line">At least a few words - that note is all the designer gets.</small></label>
        <label class="field"><span>How many working days will the redo take?</span>
        <input type="number" name="days" min="0" max="60" step="1" value="0" required inputmode="numeric">
        <small class="sub-line">0, 1, 2, 3, 4, 5... up to 60. These working days are added to the schedule below.</small></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        const days = Math.trunc(Number(data.days));
        if (note.length < 3) { toast('Write what needs to change', 'err'); return; }
        if (!Number.isFinite(days) || days < 0 || days > 60) { toast('Days must be between 0 and 60', 'err'); return; }
        closeModal();
        const preview = optimistic(() => { previewTds(id, { tds_state: 'changes', tds_note: note, tds_at: S.d.today }); });
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/tds/changes`, 'POST', { note, days });
          preview.commit();
          apply(res);
          writeActionFeedback(feedbackKey, 'Need changes', 'bad', 'reopen');
          render();
          if (S.open === id) openDrawer(id, true);
          toast(`Revision marked - ${days} working day${days === 1 ? '' : 's'} added to the plan`, 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  // A late change is Production's call: pause the build for it, or continue
  // and apply it ahead. Either way the person who asked hears the answer.
  'late-change-decision': (el) => {
    const { id, decision } = el.dataset;
    const accept = decision === 'accept';
    modal({
      title: accept ? 'Pause the build for the change?' : 'Continue and apply the change ahead?',
      sub: accept
        ? 'Production stops for the change; the person who asked hears that it was accepted.'
        : 'The current build stands; the change is applied after it. The person who asked hears the answer.',
      submit: accept ? 'Pause for it' : 'Continue',
      body: `<label class="field"><span>Note (optional)</span>
        <textarea name="note" rows="3" maxlength="600"
          placeholder="e.g. stop the batch - the gutter touches the frame we are bending"></textarea></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        closeModal();
        const preview = optimistic(() => { previewLateChange(id, decision, note); });
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/late-change/decision`, 'POST', { decision, note });
          preview.commit();
          apply(res); render();
          if (S.open === id) openDrawer(id, true);
          toast(accept ? 'Production will pause for the change' : 'Production continues - the change applies ahead', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  // "On hold" is a sentence, not a switch: the reason is the whole value of it.
  // The step keeps its place and its date; what stops is the clock.
  // The whole order: a dialog that asks why, because the reason is the answer
  // the floor gets when it asks why nothing on this order is moving.
  'order-hold': (el) => {
    const id = el.dataset.id;
    const feedbackKey = el.dataset.feedbackKey || '';
    modal({
      title: `Put order ${id} on hold?`,
      sub: 'Every step on it stops counting: no days left, no overdue, no reminders. The plan moves on by the working days it spends stopped.',
      submit: 'Hold the order',
      body: `<label class="field"><span>Why is the whole order on hold?</span>
        <textarea name="note" rows="3" maxlength="400" required autofocus
          placeholder="e.g. customer site not ready; advance payment not received"></textarea></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write why the order is on hold', 'err'); return; }
        const preview = optimistic(() => { previewOrderHold(id, true, note); });
        closeModal();
        try {
          const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/hold`, 'POST', { hold: true, note });
          preview.commit();
          apply(res);
          writeActionFeedback(feedbackKey, 'Hold', 'hold', 'pause');
          render();
          if (S.open === id) openDrawer(id, true);
          toast('Order on hold - nothing on it is counting', 'warn', 'Hold');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
          render();
        }
      },
    });
  },
  'order-hold-release': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    const preview = optimistic(() => { previewOrderHold(id, false); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/hold`, 'POST', { hold: false });
      preview.commit();
      apply(res);
      clearActionFeedbackFromElement(el);
      render();
      if (S.open === id) openDrawer(id, true);
      toast('Order released - the plan has moved on by the days it lost', 'ok');
    } catch (e) {
      preview.rollback();
      el.disabled = false;
      toast(e.message, 'err');
      render();
    }
  },
  'stage-hold': (el) => {
    const { id, stage, name } = el.dataset;
    const feedbackKey = el.dataset.feedbackKey || '';
    modal({
      title: `Put ${name || 'this step'} on hold?`,
      sub: 'The step keeps its place and its planned date. Reminder mails for it stop until it is resumed.',
      submit: 'Put it on hold',
      body: `<label class="field"><span>Why is it on hold?</span>
        <textarea name="note" rows="3" maxlength="200" required autofocus
          placeholder="e.g. customer has not released the advance; the panel layout is with their consultant"></textarea></label>`,
      onSubmit: async (data) => {
        const note = String(data.note || '').trim();
        if (note.length < 3) { toast('Write why it is on hold', 'err'); return; }
        // The row wears the hold the moment the reason is written, not when the
        // request comes back.
        const preview = optimistic(() => { previewStage(id, stage, { hold: true, note }); });
        closeModal();
        try {
          const res = await apiWithDelta(
            `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/hold`, 'POST', { hold: true, note },
          );
          preview.commit();
          apply(res);
          writeActionFeedback(feedbackKey, 'Hold', 'hold', 'pause');
          render();
          if (S.open === id) openDrawer(id, true);
          toast('On hold - the reason is on the row', 'ok');
        } catch (e) {
          preview.rollback();
          toast(e.message, 'err');
        }
      },
    });
  },
  'stage-resume': async (el) => {
    const { id, stage } = el.dataset;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { hold: false }); });
    try {
      const res = await apiWithDelta(
        `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/hold`, 'POST', { hold: false },
      );
      preview.commit();
      apply(res);
      clearActionFeedbackFromElement(el);
      render();
      if (S.open === id) openDrawer(id, true);
      toast('Off hold - the clock is running again', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // Taking a step that nobody has picked up. Two designers may share it: this
  // adds your name instead of replacing whoever is already on it.
  'stage-claim': async (el) => {
    const { id, stage } = el.dataset;
    el.disabled = true;
    // My name goes on the step now; accepting twice adds nothing, so the
    // preview only ever adds me to whoever is already there.
    const preview = optimistic(() => {
      const o = (S.d.orders || []).find((x) => x.id === id);
      const on = ((o && o.asg && o.asg[stage] && o.asg[stage].all) || []).map((p) => p.sub);
      previewStage(id, stage, { subs: [...new Set([...on, S.d.me.sub])] });
    });
    try {
      const res = await apiWithDelta(
        `/api/orders/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/claim`, 'POST', {},
      );
      preview.commit();
      apply(res); render();
      if (S.open === id) openDrawer(id, true);
      toast('It is on you now', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // The picker is drawn by us, so opening and closing it is ours to handle too.
  'act-menu-open': (el) => {
    const wrap = el.closest('.act-menu');
    if (!wrap) return;
    const wasOpen = wrap.classList.contains('open');
    closeActMenus();
    closePicks();
    if (wasOpen) return;
    wrap.classList.add('open');
    const list = wrap.querySelector('.act-list');
    if (list) list.hidden = false;
    el.setAttribute('aria-expanded', 'true');
  },
  // Production completion cannot be ticked before the shop has started, so the
  // row offers the start itself instead of a refusal later.
  'stage-start-first': async (el) => {
    el.disabled = true;
    closeActMenus();
    const preview = optimistic(() => { previewStage(el.dataset.ps, 'ps', { actual: S.d.today }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(el.dataset.ps)}/stages/ps`, 'POST', { date: S.d.today });
      preview.commit();
      apply(res); render();
      if (S.open) openDrawer(S.open, true);
      toast('Production started', 'ok');
    } catch (e) {
      preview.rollback();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'pick-open': (el) => {
    const wrap = el.closest('.pick');
    if (!wrap) return;
    const wasOpen = wrap.classList.contains('open');
    closePicks();
    if (wasOpen) return;
    wrap.classList.add('open');
    const menu = wrap.querySelector('.pick-menu');
    if (menu) { menu.hidden = false; fitPickMenu(menu, wrap); }
    el.setAttribute('aria-expanded', 'true');
  },
  // Ticking a name adds them to the step, ticking them again takes them off.
  // Two or three people on one stage is the normal case, so this is a list and
  // not a choice.
  // Ticking a name is a multi-select: the menu stays open, the tick lands at
  // once, and the whole team is saved together. Closing the picker after every
  // name made a shared step look like it could only hold one person - the second
  // click landed on the name that was already ticked and took it off again.
  'assign-toggle': (el) => {
    const pick = el.closest('.pick');
    if (!pick) return;
    const on = el.getAttribute('aria-selected') === 'true';
    const clear = !!el.dataset.clear;
    const target = el.dataset.sub || '';
    pick.querySelectorAll('.pick-opt[data-sub]').forEach((o) => {
      const tick = clear
        ? o.dataset.sub === ''
        : o.dataset.sub === target
          ? !on
          : o.getAttribute('aria-selected') === 'true';
      o.setAttribute('aria-selected', tick ? 'true' : 'false');
      o.classList.toggle('on', tick);
    });
    paintPick(pick);
    queueAssignSave(pick);
  },
  // Nobody is put on a step by somebody else's click: the request waits for them.
  'stage-request': async (el) => {
    const { order, stage, sub } = el.dataset;
    closePicks();
    // The ask is in the record on the click, so the row says somebody has been
    // asked before the mail leaves.
    const preview = optimistic(() => {
      S.d.stageRequests = [
        ...(S.d.stageRequests || []).filter((r) => !(r.order_id === order && r.stage === stage && r.to_sub === sub)),
        {
          id: `tmp-${Date.now()}`, order_id: order, stage, to_sub: sub || null,
          from_sub: S.d.me.sub, from_name: S.d.me.name || '', status: 'pending',
          created_at: new Date().toISOString(),
        },
      ];
    });
    try {
      const res = await api(
        `/api/orders/${encodeURIComponent(order)}/stages/${encodeURIComponent(stage)}/request`,
        'POST',
        { subs: sub ? [sub] : [] },
      );
      preview.commit();
      apply(res); render(); if (S.open === order) openDrawer(order, true);
      toast('Request sent - the step moves when they accept', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'req-accept': (el) => answerWork(el, true),
  'req-decline': (el) => answerWork(el, false),
  // The designer chips on the order form, kept in the hidden field the form sends.
  'designer-toggle': (el) => {
    const box = el.closest('.field') && el.closest('.field').querySelector('[name="designers_pick"]');
    if (!box) return;
    let cur = [];
    try { cur = JSON.parse(box.value || '[]') || []; } catch { cur = []; }
    const sub = el.dataset.sub || '';
    if (!sub) return;
    const next = cur.includes(sub) ? cur.filter((s) => s !== sub) : [...cur, sub];
    box.value = JSON.stringify(next);
    const on = next.includes(sub);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  },
  'stage-clear': async (el) => {
    const id = el.dataset.id;
    const stage = el.dataset.stage;
    el.disabled = true;
    const preview = optimistic(() => { previewStage(id, stage, { actual: null }); });
    try {
      const res = await apiWithDelta(`/api/orders/${encodeURIComponent(id)}/stages/${stage}`, 'POST', { date: null });
      preview.commit();
      apply(res);
      clearActionFeedbackFromElement(el);
      render(); toast('Withdrawn - the drawing is back with you', 'ok');
    } catch (e) { preview.rollback(); toast(e.message, 'err'); el.disabled = false; }
  },
  'new-dispatch': (el) => dispatchModal(el.dataset.order || ''),
  'del-dispatch': async (el) => {
    if (!confirm('Delete this dispatch entry?')) return;
    const id = el.dataset.id;
    const preview = optimistic(() => {
      S.d.dispatches = (S.d.dispatches || []).filter((d) => String(d.id) !== String(id));
    });
    try {
      const res = await apiWithDelta('/api/dispatches/' + encodeURIComponent(id), 'DELETE');
      preview.commit();
      apply(res); render(); toast('Dispatch deleted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'toggle-user': async (el) => {
    const active = el.dataset.active === '1';
    const sub = el.dataset.id;
    const before = (S.d.users || []).find((u) => u.sub === sub);
    // The switch moves on the click, and the row says so; a refusal puts it back.
    const preview = optimistic(() => {
      patchUserLocal({ ...(before || { sub }), active: active ? 0 : 1 });
    });
    try {
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { active: active ? 0 : 1 });
      preview.commit();
      patchUserLocal(res.user); apply(res); render();
      toast(active ? 'Account disabled' : 'Account enabled', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'add-access-role': () => accessRoleModal(),
  'add-access-role-inline': async () => {
    const input = $('#newAccessRole');
    try { await addAccessRole(input ? input.value : ''); render(); }
    catch (e) { toast(e.message, 'err'); }
  },
  'del-access-role': async (el) => {
    const role = el.dataset.role;
    if (!confirm(`Remove the custom role "${role}" from the access matrix?`)) return;
    const access = { ...(S.d.settings.access || {}) };
    delete access[role];
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, access }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, access });
      preview.commit();
      apply(res); render(); toast('Custom role removed', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  /* ── Email & AI Dispatch ─────────────────────────────────────────── */

  // Save reads the card's own controls, not the whole notify object, so the
  // legacy Alerts card below cannot overwrite a value this one just wrote.
  // Department-wide bulk: the reason to have a list at all is that clicking
  // twelve switches is not something anyone does twice.
  'mail-dept-all': (el) => toggleDept(el.getAttribute('data-dept'), true),
  'mail-dept-none': (el) => toggleDept(el.getAttribute('data-dept'), false),

  // The day pills and the limit dropdown are pure UI state until
  // Save - nothing is written to the server by clicking them. That is
  // deliberate: half-applied mail settings are worse than an unsaved form.
  'mail-day': (el) => {
    if (el.disabled) return;
    el.classList.toggle('on');
    el.classList.toggle('off', !el.classList.contains('on'));
  },

  'mail-save': async () => {
    // One button for one tab, and it sends only the one thing that tab owns:
    // the delivery settings. Sending the whole
    // settings object was how a save here could put back a planning number the
    // operator had changed a minute earlier - the same value written twice, from
    // two cards that did not know about each other.
    const typedRoutes = $$('[data-route]').length ? routesFromDom() : null;
    const notify = typedRoutes
      ? { ...mailNotifyFromDom(), routes: { ...(S.d.settings.notify.routes || {}), ...typedRoutes } }
      : mailNotifyFromDom();
    // The chase answers moved to Planning with the rest of the step timings, so
    // this save no longer guesses at them from inputs that are not here. It
    // sends the mail object and nothing else, and the Worker keeps the SLA.
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, notify }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { notify });
      preview.commit();
      apply(res); render();
      const warn = (res && res.warnings) || [];
      toast(warn.length ? warn[0] : 'Mail settings saved', warn.length ? 'err' : 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message || 'Could not save', 'err');
    }
  },

  // One mail, to the person who clicked. The server decides the recipient from
  // the session, so this cannot be pointed at somebody else by editing the page.
  'mail-test': async () => {
    toast('Sending a test to your own address…', 'ok');
    try {
      const r = await api('/api/mail/test', 'POST', {});
      if (r.ok) toast(`Test sent to ${r.to}`, 'ok');
      else toast(`Not sent: ${r.error || r.message || 'unknown'}`, 'err');
    } catch (e) {
      toast(e.message || 'Test failed', 'err');
    }
  },

  'mail-preview': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Preparing the briefing preview…', 'ok');
    try {
      const r = await api('/api/digest/preview');
      if (!r || !r.html) { toast('Nothing to preview today', 'err'); return; }
      modal({
        title: 'Briefing preview',
        body: `<p class="sub-line" style="margin-bottom:10px">This is exactly what a briefing looks like. Subject: <b>${esc(r.subject || '')}</b></p>
               <iframe title="Briefing preview" style="width:100%;height:60vh;border:1px solid var(--line-2);border-radius:10px;background:#fff" sandbox srcdoc="${esc(r.html)}"></iframe>`,
        actions: [{ label: 'Close', act: 'modal-close' }],
      });
    } catch (e) {
      toast(e.message || 'Preview failed', 'err');
    }
  },

  // A welcome for the whole team, one mail each, in order.
  'welcome-all': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const people = (S.d.users || []).filter((u) => u.email && u.active);
    if (!people.length) { toast('Nobody has an email address yet', 'warn'); return; }
    if (!confirm(`Send a welcome mail to ${people.length} ${people.length === 1 ? 'person' : 'people'}?\n\nEach one gets their own login and their own way in - the office password (first name, capital letter, @123), or a set-password code for an Owner's own login, which keeps the password it has. Nobody receives anyone else's mail.`)) return;
    const btn = document.querySelector('[data-act="welcome-all"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    try {
      const r = await api('/api/mail/welcome', 'POST', {});
      const tail = r.failed ? ` · ${r.failed} failed` : '';
      toast(`Welcome sent: ${r.sent} of ${r.total}${tail}${r.skipped ? ` · ${r.skipped} skipped` : ''}`,
        r.failed ? 'warn' : 'ok', r.failed ? 'Some inboxes did not get it' : 'Check the Dispatch logs');
    } catch (e) {
      toast(e.message || 'Could not send the welcome mails', 'err');
    } finally {
      const again = document.querySelector('[data-act="welcome-all"]');
      if (again) { again.disabled = false; again.textContent = 'Send a welcome to everyone'; }
    }
  },

  // "Send it later": nothing is mailed, and nothing is forgotten either. The
  // people stop being chased on the Team card and wait in Settings - Mail, where
  // the welcome card lists them with a Send button each.
  'welcome-later': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const s0 = S.d.settings || {};
    const held = welcomeHeldSet();
    const owed = welcomeOwed().filter((u) => !held.has(String(u.sub)));
    if (!owed.length) { render(); return; }
    el.disabled = true;
    try {
      const next = [...held, ...owed.map((u) => String(u.sub))];
      const res = await apiWithDelta('/api/settings', 'PUT',
        { ...s0, notify: { ...(s0.notify || {}), welcomeHold: next } });
      apply(res);
      render();
      toast(`Kept for later - send ${owed.length === 1 ? 'it' : 'them'} from Settings, Mail`,
        'ok', 'Waiting in Welcome mail');
    } catch (e) {
      toast(e.message || 'Could not put the welcome off', 'err');
    } finally {
      el.disabled = false;
    }
  },

  // The batch: only the people who are still waiting. Pressing it again after
  // everybody has been told sends nothing, which is the point.
  'welcome-pending': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const owed = (S.d.users || []).filter((u) => u.welcome_pending && u.email && u.active);
    if (!owed.length) { toast('Everybody has already been told', 'ok'); return; }
    if (!confirm(`Send the welcome to ${owed.length} ${owed.length === 1 ? 'person' : 'people'}?\n\nEach one gets their own login and their own way in - the office password (first name, capital letter, @123), or a set-password code for an Owner's own login, which keeps the password it has. Nobody who has already been welcomed is mailed again.`)) return;
    el.disabled = true;
    const label = el.textContent;
    el.textContent = 'Sending…';
    try {
      const r = await api('/api/mail/welcome', 'POST', { pending: true });
      const tail = r.failed ? ` · ${r.failed} failed` : '';
      toast(`Welcome sent: ${r.sent} of ${r.total}${tail}`, r.failed ? 'warn' : 'ok',
        r.pending ? `${r.pending} still waiting` : 'Nobody is left waiting');
      // Only the people the server says it actually sent to stop waiting.
      const told = new Set((r.people || []).filter((p) => p.status === 'sent')
        .map((p) => String(p.to || '').toLowerCase()));
      S.d.users = (S.d.users || []).map((u) => (told.has(String(u.email || '').toLowerCase())
        ? { ...u, welcome_pending: 0 } : u));
      render();
    } catch (e) {
      toast(e.message || 'Could not send the welcome mails', 'err');
    } finally {
      el.disabled = false;
      el.textContent = label;
    }
  },

  // One person, one mail. Nobody types a password: the mail carries the office
  // rule (`Amit@123`), the Worker sets the account to the same word as it sends,
  // and the button only has to say which person it is for. The one exception is
  // the owner's own login, which keeps its password - that mail carries a
  // set-password code instead, so the account never depends on a mailbox.
  'welcome-person': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const id = el.getAttribute('data-id');
    const name = el.getAttribute('data-name') || 'this person';
    if (!id) return;
    const user = (S.d.users || []).find((u) => u.sub === id) || {};
    const pw = standardPassword(user.name || name, user.email);
    if (!confirm(`Send ${name} a welcome mail?\n\nTheir login: ${user.email || ''}\nPassword: ${pw}\n\nThe password is set on the account as this mail goes, so what they read works. It is the same rule for everybody - first name, capital letter, @123. An Owner's own login is the one exception: it keeps the password it has, and the mail carries a set-password code instead.`)) return;
    el.disabled = true;
    const label = el.textContent;
    el.textContent = 'Sending…';
    try {
      const r = await api(`/api/users/${encodeURIComponent(id)}/welcome`, 'POST', {});
      toast(r.status === 'sent'
        ? `Welcome sent to ${r.to}${r.mode === 'code' ? ' \u00b7 with a set-password code' : ''}`
        : `Not sent: ${r.error || r.status}`,
        r.status === 'sent' ? 'ok' : 'err');
    } catch (e) {
      toast(e.message || 'Could not send the welcome', 'err');
    } finally {
      el.disabled = false;
      el.textContent = label;
    }
  },

  'mail-logs': async () => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    toast('Reading the mail log…', 'ok');
    try {
      const r = await api('/api/mail/logs?limit=80');
      const rows = r.logs || [];
      const body = rows.length
        ? `<div class="table-wrap"><table>
             <thead><tr><th>When</th><th>Kind</th><th>To</th><th>From</th><th>Status</th></tr></thead>
             <tbody>${rows.map((l) => `<tr>
               <td class="mono">${esc(String(l.at || '').slice(0, 16))}</td>
               <td>${esc(l.kind || '')}</td>
               <td>${esc(l.to_addr || '')}<small class="sub-line">${esc(l.subject || '')}</small></td>
               <td>${esc(l.from_addr || '')}</td>
               <td><span class="badge ${l.status === 'sent' ? 'green' : 'red'}">${esc(l.status || '')}</span>
                 ${l.error ? `<small class="sub-line">${esc(l.error)}</small>` : ''}</td>
             </tr>`).join('')}</tbody></table></div>`
        : '<p class="sub-line">Nothing has been sent yet. A row appears here for every attempt, including failures.</p>';
      modal({
        title: 'Dispatch logs',
        body: `<p class="sub-line" style="margin-bottom:10px">${r.summary && r.summary.sent ? `Sent: ${r.summary.sent}` : ''}${r.summary && r.summary.failed ? ` · Failed: ${r.summary.failed}` : ''}</p>${body}`,
        actions: [{ label: 'Close', act: 'modal-close' }],
      });
    } catch (e) {
      toast(e.message || 'Could not read the log', 'err');
    }
  },

  'preview-digest': async () => {
    window.open('/api/digest/preview', '_blank', 'noopener');
  },
  'run-digest': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/digest/run', 'POST', {});
      const skipped = res.quiet ? ` · ${res.quiet} skipped (nothing to read)` : '';
      const firsts = res.firsts ? ` · ${res.firsts} first-ever${res.firsts === 1 ? '' : 's'} sent anyway` : '';
      toast(res.failed
        ? `Sent ${res.sent}, failed ${res.failed} - check the outbox`
        : `Briefing sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}${skipped}${firsts}`,
      res.failed ? 'err' : 'ok');
      render();
    } catch (e) { toast(e.message, 'err'); } finally { el.disabled = false; }
  },
  'run-sweep': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/alerts/run', 'POST', {});
      renderNotifs();
      toast(`${res.raised} alert(s) raised · ${res.delivered} message(s) sent`, res.raised ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
    el.disabled = false;
  },
  'retry-alerts': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/notifications/retry', 'POST', {});
      renderNotifs();
      toast(res.sent ? `${res.sent} message(s) re-sent` : `Still failing (${res.still}) - check the channel keys`, res.sent ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
    el.disabled = false;
  },
  'test-alert': async (el) => {
    // Working at once: a test message is a round trip through somebody else's
    // mail server, so the press is answered immediately.
    if (el) el.disabled = true;
    toast('Queuing a test alert to you…', 'ok');
    try {
      const res = await apiWithDelta('/api/notifications/test', 'POST');
      apply(res); render();
      toast(res.channels ? `${res.channels} alert(s) queued to you` : 'No channel is enabled yet - turn one on and save first', res.channels ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); }
  },
  'run-escalations': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    el.disabled = true;
    try {
      const res = await apiWithDelta('/api/escalations/run', 'POST');
      apply(res); render();
      toast(`${res.orders} overdue order(s) · ${res.alerts} alert(s) queued`, res.alerts ? 'ok' : 'err');
    } catch (e) { toast(e.message, 'err'); el.disabled = false; }
  },
  'save-company': async (el) => {
    const panel = document.querySelector('.set-panel[data-set-panel="documents"]');
    if (!panel) return;
    const val = (n) => {
      const f = panel.querySelector(`[name="${n}"]`);
      return f ? String(f.value || '').trim() : '';
    };
    const company = {
      name: val('co_name'),
      gstin: val('co_gstin').toUpperCase(),
      address: val('co_address'),
      city: val('co_city'),
      state: val('co_state'),
      pincode: val('co_pincode'),
      phone: val('co_phone'),
      email: val('co_email'),
      bank: {
        name: val('co_bank_name'),
        account: val('co_bank_account'),
        ifsc: val('co_bank_ifsc').toUpperCase(),
        branch: val('co_bank_branch'),
        upi: val('co_bank_upi'),
      },
      terms: val('co_terms'),
      declaration: val('co_declaration'),
      sendFromName: val('co_from_name'),
      sendFromEmail: val('co_from_email'),
      sendReplyTo: val('co_reply_to'),
    };
    if (!company.name) return toast('The firm needs a name - it is printed at the top of every sheet', 'err');
    // Refused here, in words, before it can reach a document: the server would
    // only blank it, and a field that quietly empties itself is worse than one
    // that says what it wants.
    if (company.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(company.gstin)) {
      return toast('That GSTIN is not 15 characters in the GST shape (27ABCDE1234F1Z5) - nothing was saved', 'err');
    }
    el.disabled = true;
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, company }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, company });
      preview.commit();
      apply(res);
      render();
      const first = (res.warnings || [])[0];
      toast(first || 'Letterhead saved - every document prints it from now on', first ? 'warn' : 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  // ------------------------------------------------------------- connections
  'conn-reload': () => { S.conn = null; S.plugins = null; loadConnections(true); },
  'plug-save': async (el) => {
    const cardEl = el.closest('[data-plug]');
    if (!cardEl) return;
    const slug = cardEl.dataset.plug;
    const val = (sel) => { const i = cardEl.querySelector(sel); return i ? i.value.trim() : ''; };
    const key = val('[data-plug-key]');
    if (!key) { toast('Paste the key first'); return; }
    const label = val('[data-plug-field="label"]');
    const model = val('[data-plug-field="model"]');
    // Painted first, reconciled when the server answers: a card that waits
    // on the round trip reads as broken (the conn-toggle rule).
    const before = S.plugins;
    const optimistic = { slug, label, model, connected: true, last4: key.slice(-4), at: '' };
    S.plugins = { ...(S.plugins || {}), keys: [...((S.plugins && S.plugins.keys) || []).filter((k) => k.slug !== slug), optimistic] };
    render();
    try {
      S.plugins = await api('/api/ai/keys', 'POST', { slug, key, label, model });
      render();
      toast('Connection saved');
    } catch (e) {
      S.plugins = before;
      render();
      toast(e.message);
    }
  },
  'plug-remove': async (el) => {
    const slug = el.dataset.slug;
    const before = S.plugins;
    S.plugins = { ...(S.plugins || {}), keys: ((S.plugins && S.plugins.keys) || []).filter((k) => k.slug !== slug) };
    render();
    try {
      S.plugins = await api(`/api/ai/keys/${encodeURIComponent(slug)}`, 'DELETE');
      render();
      toast('Connection removed');
    } catch (e) {
      S.plugins = before;
      render();
      toast(e.message);
    }
  },
  'plug-pick': (el) => { S.plugPick = el.dataset.slug; render(); },
  'plug-connect': async (el) => {
    const slug = S.plugPick;
    if (!slug) return;
    const cardEl = el.closest('.plug-add');
    const val = (sel) => { const i = cardEl && cardEl.querySelector(sel); return i ? i.value.trim() : ''; };
    const key = val('[data-plug-add-key]');
    if (!key) { toast('Paste the key first'); return; }
    const label = val('[data-plug-add-label]');
    const before = S.plugins;
    S.plugins = { ...(S.plugins || {}), keys: [...((S.plugins && S.plugins.keys) || []).filter((k) => k.slug !== slug), { slug, label, model: '', connected: true, last4: key.slice(-4), at: '' }] };
    S.plugPick = null;
    S.plugQuery = '';
    render();
    try {
      S.plugins = await api('/api/ai/keys', 'POST', { slug, key, label });
      render();
      toast('Connected');
    } catch (e) {
      S.plugins = before;
      render();
      toast(e.message);
    }
  },
  'conn-help': (el) => { S.connHelp = S.connHelp === el.dataset.key ? '' : el.dataset.key; render(); },
  'conn-eye': (el) => {
    const wrap = el.closest('.conn-pass');
    const inp = wrap && wrap.querySelector('input');
    if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    el.innerHTML = icon(show ? 'eyeOff' : 'eye');
    el.setAttribute('aria-label', show ? 'Hide key' : 'Show key');
  },
  'tight-step': (el) => {
    const inp = document.querySelector('[data-set="tight"]');
    if (!inp) return;
    const v = Math.max(0, Math.min(30, (Number(inp.value) || 0) + Number(el.dataset.step || 0)));
    inp.value = String(v);
  },
  'conn-copy': async (el) => {
    const input = document.querySelector(`[data-conn-url="${el.dataset.key}"]`);
    const text = input ? input.value : '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('Address copied');
    } catch {
      // A browser that will not give the clipboard (or a page not on https) still
      // gets the address selected, which is one keystroke from copied.
      if (input) { input.focus(); input.select(); }
      toast('Select and copy the address');
    }
  },
  // Handing a feed to a person is its own act, saved on the pick, because it is
  // one decision and it is not a form: the dropdown is the form.
  'conn-owner': async (el) => {
    const key = el.dataset.connOwner;
    const ownerSub = el.value;
    // The card repaints on the pick, not on the answer. A dropdown that goes
    // back where it was for 300ms reads as "that did not work", and the claim is
    // the shop's own decision - only the server saying no makes it wrong.
    const before = S.conn && S.conn.channels ? S.conn.channels.slice() : null;
    const chosen = ((S.conn || {}).owners || (S.d.users || []))
      .find((p) => p.sub === ownerSub) || null;
    if (S.conn && S.conn.channels) {
      S.conn = {
        ...S.conn,
        channels: S.conn.channels.map((x) => (x.key === key
          ? { ...x, ownerSub, ownerName: ownerSub && chosen ? (chosen.name || chosen.email || '') : '' }
          : x)),
      };
      render();
      toast(ownerSub ? 'Those enquiries now land on that person' : 'Those enquiries are now everybody\'s');
    }
    try {
      const res = await api(`/api/sales/connections/${encodeURIComponent(key)}`, 'POST', { owner_sub: ownerSub });
      S.conn = { ...(S.conn || {}), channels: res.channels, canEdit: true };
      render();
    } catch (e) {
      if (before) S.conn = { ...S.conn, channels: before };
      render();
      toast(e.message || 'That did not save');
    }
  },
  'conn-toggle': async (el) => {
    const key = el.dataset.key;
    const on = el.dataset.on === '1';
    // The switch moves under the pointer before the round trip: a switch that
    // sits still for 300ms reads as a broken switch.
    // The card repaints on the press, not on the answer: the switch, the chip and
    // the footer are all local facts until the server disagrees, and a switch
    // that sits still for 300ms reads as a broken switch.
    const before = S.conn && S.conn.channels ? S.conn.channels.slice() : null;
    if (S.conn && S.conn.channels) {
      S.conn = {
        ...S.conn,
        channels: S.conn.channels.map((x) => (x.key === key ? { ...x, enabled: on } : x)),
      };
      render();
    }
    if (el) el.disabled = true;
    const keyField = document.querySelector(`[data-conn-key="${key}"]`);
    const secret = keyField ? keyField.value.trim() : undefined;
    const body = { enabled: on };
    if (secret) body.secret = secret;
    // The card's own fields ride along on the same save: a phone number ID
    // typed beside the key is part of the connection, and leaving it behind
    // would save a card that looks complete and does nothing. A blank secret
    // field is left out, so saving never wipes a token already set.
    const cardEl = el ? el.closest('[data-conn]') : null;
    if (cardEl) {
      cardEl.querySelectorAll('[data-conn-field]').forEach((inp) => {
        const v = inp.value.trim();
        if (inp.type !== 'password' || v) body[inp.dataset.connField] = v;
      });
    }
    try {
      const res = await api(`/api/sales/connections/${encodeURIComponent(key)}`, 'POST', body);
      S.conn = { ...(S.conn || {}), channels: res.channels, canEdit: true };
      if (res.secret) {
        // Shown once, on the save that made it. It is the only time the server
        // will say it, so it is put in front of the person rather than filed.
        S.conn.secretOnce = { key, value: res.secret };
      }
      render();
      const wasOn = !!(before || []).find((x) => x.key === key && x.enabled);
      toast(on ? (wasOn ? 'Connection saved' : 'Channel switched on') : 'Channel switched off');
    } catch (e) {
      // The switch goes back where it was: a channel that reads "on" while the
      // server refused it is a channel the shop thinks is delivering.
      if (before) S.conn = { ...S.conn, channels: before };
      render();
      toast(e.message || 'That did not save');
    }
  },
  'set-tab': (el) => {
    const tab = el.dataset.tab;
    if (!tab || tab === S.settingsTab) return;
    S.settingsTab = tab;
    render();
    // The bar stays where it was instead of jumping under the pointer.
    const again = document.querySelector(`.set-tab[data-tab="${tab}"]`);
    if (again) again.focus({ preventScroll: true });
  },
  'reset-planning': () => {
    // The form, not the server: nothing changes until Save planning settings is
    // pressed, so a mis-click costs a look at the SOP and nothing else.
    const DEFAULTS = { dur_des: 5, dur_apr: 2, dur_pro: 7, dur_qc: 1, dur_dsp: 1, cap: 8, tight: 3 };
    for (const [name, value] of Object.entries(DEFAULTS)) {
      const input = document.querySelector(`[data-set="${name}"]`);
      if (input) input.value = String(value);
    }
    for (const box of document.querySelectorAll('[data-off]')) {
      const off = Number(box.dataset.off) === 0;
      box.checked = off;
      const chip = box.closest('.set-day');
      if (chip) chip.classList.toggle('on', !off);
    }
    paintWorkweek();
    const dur = {};
    for (const i of document.querySelectorAll('[data-set^="dur_"]')) dur[i.dataset.set.slice(4)] = Number(i.value);
    const capEl = document.querySelector('[data-set="cap"]');
    const cap = capEl ? Number(capEl.value) : undefined;
    document.querySelectorAll('[data-sop-ref]').forEach((el) => { el.innerHTML = sopCard({ dur, cap }); });
    toast('Defaults are back in the form - save to keep them', 'ok');
  },
  // What a lock says when it is pressed: the name of the place, and nothing
  // about who holds it. A page that keeps explaining itself is a page that
  // argues with the person reading it.
  'locked': () => toast('Administration locked', 'warn'),

  'my-activity-refresh': () => { S.myActivity = null; render(); },

  'save-settings': async () => {
    const dur = {};
    $$('[data-set^="dur_"]').forEach((i) => { dur[i.dataset.set.slice(4)] = Number(i.value); });
    // The step timings and the chase answers are on this tab now, so this save
    // carries them. One row per step: the answer, and - only for Custom - the
    // two numbers behind it. Everything else is derived from the answer, so a
    // row can never hold a cadence its own dropdown contradicts.
    const stageSla = { ...(S.d.settings.stageSla || {}) };
    $$('[data-chase]').forEach((sel) => {
      const key = sel.dataset.chase;
      if (!key) return;
      const mode = CHASE_MODES.some(([id]) => id === sel.value) ? sel.value : 'auto';
      const row = { chase: mode, days: 0, mailEvery: CHASE_HOURS[mode] };
      if (mode === 'custom') {
        const box = sel.closest('.ps-remind') || sel.parentElement;
        const dEl = box && box.querySelector('[data-sla$=":days"]');
        const hEl = box && box.querySelector('[data-sla$=":hours"]');
        row.days = Math.max(0, Math.min(60, Math.round(Number(dEl && dEl.value) || 0)));
        row.mailEvery = Math.max(1, Math.min(168, Math.round(Number(hEl && hEl.value) || 24)));
      }
      stageSla[key] = row;
    });
    const escEl = $('[data-notify="escalate"]');
    const notify = escEl && !escEl.disabled
      ? { ...(S.d.settings.notify || {}), escalate: Math.max(1, Math.min(60, Number(escEl.value) || 2)) }
      : undefined;
    const capVal = $('[data-set="cap"]');
    const tight = $('[data-set="tight"]');
    const off = $$('[data-off]').filter((i) => i.checked).map((i) => Number(i.dataset.off));
    // Only the plan: the lead times, the calendar and the chase. The mail
    // numbers moved to the Mail tab, the access matrix has its own card, and
    // auto-assign has a switch that saves itself - a save that carries every key
    // is a save that can undo somebody else's change.
    const body = {
      dur,
      cap: capVal ? Number(capVal.value) : S.d.settings.cap,
      tight: tight ? Number(tight.value) : S.d.settings.tight,
      off,
      holidays: S.d.settings.holidays,
      stageSla,
    };
    if (notify) body.notify = notify;
    // The panel is saved on the click: every number on it is in the record
    // before the request leaves, and the request is what makes it true.
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, ...body }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', body);
      preview.commit();
      apply(res); render(); toast('Planning settings saved', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  // Access: one page on screen at a time, and one Save. Switching page, subject
  // or floor is a repaint of the panel - nothing is written until Save.
  'access-page': (el) => {
    const page = el.getAttribute('data-page');
    if (!page) return;
    if (S.accessUI) S.accessUI.page = page;
    refreshAccessCard();
  },

  'deny-login-everyone': () => { applyTick('login', false); refreshAccessCard(); },

  // Discard: everything the card is holding goes back to what the record says.
  'discard-access': () => accessDiscardStaged(false),

  // The one button that writes. Everything the card holds - the ticks, the
  // floors, the grants and the accesses the office invented - goes in one
  // request, and the departments a person was given go with it, so a granted
  // floor is never half saved.
  'save-access': async () => {
    const ui = accessUi();
    const st = accessStaged();
    const s0 = S.d.settings || {};
    if (ui.saving) return;
    if (!st) {
      toast('Nothing changed yet - tick what should change, then Save', '');
      return;
    }
    const who = ui.sub
      ? ((S.d.users || []).find((p) => String(p.sub) === String(ui.sub)) || {}).name || 'this person'
      : `everyone in ${ui.dept}`;
    // A personal list is an explicit decision, even if it currently resembles
    // a role or one floor. Removing it can widen a multi-floor account (or make
    // an Editor lose a personally granted action) the next time rules change.
    const accessPeople = { ...(s0.accessPeople || {}) };
    const body = {
      ...s0,
      access: s0.access || {},
      accessPeople,
      accessDept: s0.accessDept || {},
      accessGrants: s0.accessGrants || {},
      accessCustom: s0.accessCustom || [],
      profileDepts: s0.profileDepts || {},
    };
    const notes = st.notes.slice();
    const line = notes.length ? notes.join(' \u00b7 ') : 'no point changed';
    // The bar clears and the sentence appears before the request leaves: a save
    // that waits for its own round trip looks unsaved and gets pressed twice.
    if (S.accessUI) {
      S.accessUI.staged = null;
      S.accessUI.saving = true;
      S.accessUI.diff = `Saving access for ${who}...`;
    }
    refreshAccessCard();
    render();
    toast('Saving access...', '', `For ${who}`);
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', body);
      apply(res);
    } catch (e) {
      // A save that did not go through is not a save: the screen goes back to
      // what the record still says, and the operator is told once.
      S.accessUI.saving = false;
      S.accessUI.staged = { before: st.before, notes, users: st.users };
      accessDiscardStaged(true);
      S.accessUI.diff = '';
      refreshAccessCard();
      render();
      toast('Save could not be confirmed. Refresh and check the access before trying again.', 'err');
      return;
    }
    // The floors this person was given are also on the account: assignment and
    // the hand-over alerts read that list, and the two must not disagree.
    let accountFailed = false;
    for (const sub of Object.keys(st.users || {})) {
      const u = (S.d.users || []).find((x) => String(x.sub) === String(sub));
      if (!u) continue;
      try {
        const list = deptListOf(u);
        const userRes = await api(`/api/users/${encodeURIComponent(sub)}`, 'PATCH',
          { dept: list[0] || u.dept || null, depts: list });
        if (userRes && userRes.user) patchUserLocal(userRes.user);
      } catch (e) {
        accountFailed = true;
      }
    }
    if (S.accessUI) S.accessUI.saving = false;
    if (accountFailed) {
      if (S.accessUI) S.accessUI.diff = `Access saved for ${who}, but the account update could not be confirmed.`;
      toast('Access saved, but the account update could not be confirmed. Refresh and check the departments.', 'err');
    } else {
      if (S.accessUI) S.accessUI.diff = `Saved for ${who}: ${line}`;
      toast(notes.length ? 'Access saved' : 'Nothing changed', notes.length ? 'ok' : '', `Saved for ${who}`);
    }
    refreshAccessCard();
    render();
  },
  // Undo a department rule: everyone in it goes back to following their role,
  // which is the state every workspace was in before this screen existed.
  'reset-dept-access': (el) => {
    const dept = el.dataset.dept;
    accessStageBegin(`${dept}: back to their role defaults`);
    const s0 = (S.d.settings = S.d.settings || {});
    const accessDept = { ...(s0.accessDept || {}) };
    for (const name of Object.keys(accessDept)) {
      if (foldDeptUi(name).toLowerCase() === String(dept).toLowerCase()) delete accessDept[name];
    }
    s0.accessDept = accessDept;
    refreshAccessCard();
  },

  // The department picker: switching department drops the person selection,
  // because a person belongs to exactly one of places.
  'access-dept-set': (el) => {
    const ui = accessUi();
    const value = el.dataset.value || '';
    closePicks();
    if (value === '__custom__') { ACTIONS['add-access-dept'](); return; }
    ui.dept = value;
    ui.sub = '';
    // A new subject is a new question, but not a new working copy: what was
    // ticked for the last person is still waiting for the one Save.
    S.accessUI.diff = '';
    refreshAccessCard();
  },
  // The members picker: "" is All of them, anything else is one account.
  'access-person-set': (el) => {
    const ui = accessUi();
    closePicks();
    ui.sub = el.dataset.value || '';
    // A person opens on their own department, never on a floor the last person
    // was being given.
    ui.scope = '';
    S.accessUI.diff = '';
    refreshAccessCard();
  },

  // Which floor of this person the ticks below belong to: their own, or one they
  // have been given.
  'access-scope': (el) => {
    const ui = accessUi();
    if (!ui.sub) return;
    const dept = foldDeptUi(el.dataset.dept || '');
    S.accessUI.diff = '';
    ui.scope = dept;
    accessUi();
    refreshAccessCard();
  },

  // Which of their departments the person's own card shows. A display choice,
  // but still a change to the record: it waits for the same Save.
  'access-card-dept': (el) => {
    const ui = accessUi();
    if (!ui.sub) return;
    const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    if (!person) return;
    const dept = foldDeptUi(el.dataset.dept || '');
    const all = deptListOf(person);
    if (!dept || !all.length) return;
    const cur = profileDeptsOf(person);
    const on = cur.some((d) => d.toLowerCase() === dept.toLowerCase());
    if (on && cur.length === 1) {
      toast('The card shows at least one department', 'err');
      return;
    }
    const want = on ? cur.filter((d) => d.toLowerCase() !== dept.toLowerCase()) : [dept, ...cur];
    // The person's own order, so the primary stays first on the card.
    const ordered = all.filter((d) => want.some((x) => x.toLowerCase() === d.toLowerCase()));
    const s0 = (S.d.settings = S.d.settings || {});
    const map = { ...(s0.profileDepts || {}) };
    if (ordered.length === all.length) delete map[ui.sub];
    else map[ui.sub] = ordered;
    accessStageBegin(`${person.name || 'This person'}: ${dept} ${on ? 'hidden on' : 'shown on'} the card`);
    s0.profileDepts = map;
    refreshAccessCard();
  },

  // Give this person another department. The pill appears and the floor's ticks
  // open underneath, starting from that floor's own rule - and the account gets
  // the department when Save is pressed, so nothing half-happens.
  'access-grant-add': (el) => {
    const value = String(el.dataset.value || '').trim();
    closePicks();
    if (!value) return;
    const ui = accessUi();
    if (!ui.sub) return;
    const dept = foldDeptUi(value);
    const sub = ui.sub;
    const person = (S.d.users || []).find((p) => String(p.sub) === String(sub)) || {};
    const name = person.name || 'this person';
    const s0 = S.d.settings || {};
    // Already theirs: just open it, so a click is never a no-op.
    if (Object.keys((s0.accessGrants || {})[sub] || {}).some((k) => foldDeptUi(k).toLowerCase() === dept.toLowerCase())) {
      ui.scope = dept;
      refreshAccessCard();
      return;
    }
    // The first extra department turns a Management person's existing effective
    // access into one explicit list before the new floor is added. Never guess
    // at an old grant: wait for the server's answer if it is not loaded.
    const management = dept.toLowerCase() === 'management'
      || deptListOf(person).some((d) => foldDeptUi(d).toLowerCase() === 'management');
    const own = (s0.accessPeople || {})[sub];
    const baseline = (S.d.accessPersonCaps || {})[sub];
    if (management && !Array.isArray(own) && !accessBaselineReady(sub)) {
      toast('Save or discard other access changes first, or refresh and try again', 'err');
      return;
    }
    accessStageBegin(`${dept} added to ${name}`);
    if (management && !Array.isArray(own)) {
      const cat = new Set(accessKeys());
      s0.accessPeople = { ...(s0.accessPeople || {}), [sub]: baseline.filter((k) => cat.has(k)) };
    }
    accessStageUserBefore(sub);
    accessGrantLocal(sub, dept, []);
    S.accessUI.scope = dept;
    refreshAccessCard();
    toast(management ? `${dept} added to ${name} - the same access applies to every department` : `${dept} added to ${name} - tick what they need, then Save access`, 'ok');
  },
  // Take a department away from this person: the grant and the department both
  // go, so they stop being counted on that floor for assignment and alerts too.
  // No question is asked - Discard is the question, and it is on the bar.
  'access-grant-off': (el) => {
    const ui = accessUi();
    const person = (S.d.users || []).find((p) => String(p.sub) === String(ui.sub));
    const dept = foldDeptUi(String(el.dataset.dept || ''));
    if (!person || !dept) return;
    const name = person.name || person.email || 'this person';
    const sub = person.sub;
    accessStageBegin(`${dept} taken away from ${name}`);
    accessStageUserBefore(sub);
    accessGrantOffLocal(sub, dept);
    if (S.accessUI && String(S.accessUI.scope) === dept) S.accessUI.scope = '';
    refreshAccessCard();
  },
  // A department that has no account yet - the rule can exist before the people
  // do, which is how a new team is set up on purpose rather than by accident.
  'add-access-dept': () => {
    const body = `<div class="form-grid">
      <label class="field wide"><span>Department name *</span>
        <input name="dept" autocomplete="off" placeholder="e.g. Fabrication" required maxlength="40" />
      </label>
    </div>
    <p class="sub-line" style="margin-top:10px">The name is saved on the first person you put in it. Picking it here lets you set its access first.</p>`;
    modal({
      title: 'Custom department',
      sub: 'Any name the plant actually uses.',
      body,
      submit: 'Use this department',
      onSubmit(data) {
        const name = String(data.dept || '').trim().replace(/\s+/g, ' ');
        if (!name) throw new Error('Type a department name');
        if (!/^[A-Za-z0-9][A-Za-z0-9 &/._()+-]{0,39}$/.test(name)) throw new Error('Use letters, digits and spaces');
        accessUi();
        S.accessUI.dept = foldDeptUi(name);
        S.accessUI.sub = '';
        closeModal();
        refreshAccessCard();
        toast(`${name} selected - tick what it may do, then Save`, 'ok');
      },
    });
  },
  // A new access control, added under the last one - "Login" is the example the
  // operator gave. The slug is derived from what they type, so the tick the
  // server checks and the tick on screen can never drift apart. Like every other
  // click on this card, it waits for Save.
  'add-access-key': () => {
    const input = document.querySelector('[data-access-new]');
    const label = String((input && input.value) || '').trim();
    if (!label) return toast('Type what the access is for, e.g. Login', 'err');
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
    if (!/^[a-z][a-z0-9_]{1,23}$/.test(key)) return toast('Use letters and digits, e.g. Login or Store entry', 'err');
    const s0 = (S.d.settings = S.d.settings || {});
    const custom = Array.isArray(s0.accessCustom) ? s0.accessCustom : [];
    if (ACCESS_BASE.some(([k]) => k === key) || custom.some((d) => d.key === key)) {
      return toast(`"${label}" is already in the list`, 'err');
    }
    if (custom.length >= 12) return toast('Twelve custom access controls are enough', 'err');
    accessStageBegin(`New access: ${label}`);
    // The page it was added on owns it. Workspace is not a screen, so an access
    // added there belongs to no page and stays on Workspace.
    const host = accessPageNow(accessPages());
    const onPage = host && host.key !== 'page_workspace' ? host.key : '';
    s0.accessCustom = [...custom, { key, label, ...(onPage ? { page: onPage } : {}) }];
    if (input) input.value = '';
    // Show it ticked for whoever is on screen: adding a control and then having
    // to hunt for it is how a permission gets half-applied. Its page comes with
    // it - a point on a page nobody can open is a point nobody can use.
    const ui = accessUi();
    stageAccessKeys([...accessTicked(ui), ...(onPage ? [onPage] : []), key]);
    refreshAccessCard();
    toast(`"${label}" added - tick who may use it, then Save`, 'ok');
  },
  // Removing an invented access takes it off every list in the same breath: a key
  // nobody can see is a tick that lies whichever way it is left.
  'del-access-key': (el) => {
    const key = el.dataset.key;
    const s0 = (S.d.settings = S.d.settings || {});
    const custom = Array.isArray(s0.accessCustom) ? s0.accessCustom : [];
    const def = custom.find((d) => d.key === key);
    if (!def) return;
    accessStageBegin(`${def.label} removed`);
    stageAccessKeys(accessTicked(accessUi()).filter((k) => k !== key));
    const access = {};
    for (const [role, list] of Object.entries(s0.access || {})) access[role] = (list || []).filter((k) => k !== key);
    const accessPeople = {};
    for (const [sub, list] of Object.entries(s0.accessPeople || {})) accessPeople[sub] = (list || []).filter((k) => k !== key);
    const accessDept = {};
    for (const [dept, list] of Object.entries(s0.accessDept || {})) accessDept[dept] = (list || []).filter((k) => k !== key);
    const accessGrants = {};
    for (const [sub, byDept] of Object.entries(s0.accessGrants || {})) {
      const mine = {};
      for (const [dept, list] of Object.entries(byDept || {})) mine[dept] = (list || []).filter((k) => k !== key);
      accessGrants[sub] = mine;
    }
    const accessCustom = custom.filter((d) => d.key !== key);
    s0.access = access;
    s0.accessPeople = accessPeople;
    s0.accessDept = accessDept;
    s0.accessGrants = accessGrants;
    s0.accessCustom = accessCustom;
    refreshAccessCard();
  },
  // Back to the role: drop this person's own list, so the role decides again.
  'reset-person-access': (el) => {
    const sub = el.dataset.sub;
    const s0 = (S.d.settings = S.d.settings || {});
    const accessPeople = { ...(s0.accessPeople || {}) };
    if (!(sub in accessPeople)) return;
    accessStageBegin(`${el.dataset.role || 'Role'} defaults restored`);
    delete accessPeople[sub];
    s0.accessPeople = accessPeople;
    refreshAccessCard();
  },
  'save-stakeholders': async () => {
    const map = new Map();
    $$('[data-stake]').forEach((i) => {
      const dept = i.dataset.dept;
      if (!map.has(dept)) map.set(dept, { dept });
      map.get(dept)[i.dataset.stake] = i.value;
    });
    const rows = Array.from(map.values());
    // The heads are in the record on the click: the drawer's "head" line and the
    // mail routing both read them, and neither should wait for a round trip.
    const preview = optimistic(() => { S.d.stakeholders = rows; });
    try {
      const res = await apiWithDelta('/api/stakeholders', 'PUT', { rows });
      preview.commit();
      apply(res); render(); toast('Department heads saved', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'add-holiday': async () => {
    const input = $('#holidayDate');
    if (!input || !input.value) return toast('Pick a date first', 'err');
    const holidays = [...new Set([...S.d.settings.holidays, input.value])].sort();
    // The holiday is in the calendar on the click, before the save.
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); toast('Holiday added', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'del-holiday': async (el) => {
    const holidays = S.d.settings.holidays.filter((h) => h !== el.dataset.date);
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); toast('Holiday removed', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  // India + Maharashtra sync: the list arrives through the settings route
  // (worker-side, so no CORS, no key), shows as a tick-list right here, and
  // only the ticks are saved - a plant works on some listed days, so the
  // calendar is never filled blind. The fetched list also feeds the
  // dashboard prompt's cache.
  'sync-holidays': async () => {
    const box = $('#holSyncPreview');
    if (!box) return;
    box.hidden = false;
    box.textContent = 'Working at once: loading India + Maharashtra holidays\u2026';
    const yr = Number(String(S.d.today || todayLocal()).slice(0, 4)) || 2027;
    try {
      const results = await Promise.all([yr, yr + 1].map((y) => api(`/api/settings/holidays-mh?year=${y}`)));
      const byDate = new Map();
      for (const r of results) {
        for (const h of (r && r.holidays) || []) {
          if (h && h.date && !byDate.has(h.date)) byDate.set(h.date, { date: h.date, name: String(h.name || h.date), scope: h.scope || 'India' });
        }
      }
      const items = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
      try { localStorage.setItem('arsHolMH', JSON.stringify({ day: S.d.today || todayLocal(), items })); } catch (e) {}
      const today = S.d.today || todayLocal();
      const have = new Set(S.d.settings.holidays || []);
      const soon = items.filter((h) => h.date >= today);
      if (!soon.length) { box.innerHTML = '<p class="set-line" style="margin:0">No upcoming holidays found.</p>'; return; }
      const addedCount = soon.filter((h) => have.has(h.date)).length;
      const tickedCount = soon.length - addedCount;
      box.innerHTML = `<div class="hol-sync-head">
          <div><div class="hol-sync-title">India + Maharashtra</div><div class="hol-sync-sub">${soon.length} holidays \u00b7 ${addedCount} already added \u00b7 ${yr}-${yr + 1}</div></div>
          <div class="inline"><button class="btn small ghost" data-act="hol-sync-all">All</button><button class="btn small ghost" data-act="hol-sync-none">None</button></div>
        </div>
        <div class="hol-sync-list">`
        + soon.map((h) => have.has(h.date)
          ? `<label class="hol-sync-row is-added"><input type="checkbox" checked disabled /><span class="hol-sync-date">${esc(fmt(h.date))}</span><span class="hol-sync-name">${esc(h.name)}</span><span class="tag">${esc(h.scope || 'India')}</span><span class="tag">Added</span></label>`
          : `<label class="hol-sync-row"><input type="checkbox" data-hol-pick value="${esc(h.date)}" checked /><span class="hol-sync-date">${esc(fmt(h.date))}</span><span class="hol-sync-name">${esc(h.name)}</span><span class="tag">${esc(h.scope || 'India')}</span></label>`).join('')
        + `</div>
        <div class="hol-sync-foot"><span class="hol-sync-count" id="holSyncCount">${tickedCount} selected</span><div class="inline"><button class="btn small ghost" data-act="hol-sync-cancel">Cancel</button><button class="btn small primary" data-act="hol-sync-add">Add selected (${tickedCount})</button></div></div>`;
      if (!box.dataset.bound) { box.dataset.bound = '1'; box.addEventListener('change', () => holSyncRefresh()); }
      holSyncRefresh();
    } catch (e) {
      box.innerHTML = `<p class="set-line" style="margin:0">Could not reach the holiday calendar (${esc(e.message || 'network')}) \u2014 add manually below.</p>`;
    }
  },
  'hol-sync-all': () => {
    $$('#holSyncPreview [data-hol-pick]').forEach((i) => { i.checked = true; });
    holSyncRefresh();
  },
  'hol-sync-none': () => {
    $$('#holSyncPreview [data-hol-pick]').forEach((i) => { i.checked = false; });
    holSyncRefresh();
  },
  'hol-sync-add': async () => {
    const picked = $$('#holSyncPreview [data-hol-pick]:checked').map((i) => i.value).filter(Boolean);
    if (!picked.length) return toast('Tick at least one holiday first', 'err');
    const holidays = [...new Set([...(S.d.settings.holidays || []), ...picked])].sort();
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render();
      toast(`${picked.length} ${picked.length === 1 ? 'holiday' : 'holidays'} added`, 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'hol-sync-cancel': () => {
    const box = $('#holSyncPreview');
    if (box) { box.hidden = true; box.innerHTML = ''; }
  },
  'hol-prompt-add': async (el) => {
    const picked = el.dataset.date;
    if (!picked) return;
    const holidays = [...new Set([...(S.d.settings.holidays || []), picked])].sort();
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); toast('Holiday added', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  // Decline is the office's answer, not this browser's: it is saved into
  // settings so the strip and modal stay gone for every account (and the
  // local copy keeps this browser quiet even if the save is refused).
  // The cross closes the modal for today only (this browser): the strip
  // stays up for everyone, and Decline below remains the office's answer.
  'hol-prompt-close': (el) => {
    try { localStorage.setItem('arsHolModalHide', `${el.dataset.date}|${S.d.today || todayLocal()}`); } catch (e) {}
    render();
  },
  // The confirmed strip's cross hides it in this browser only, for
  // that holiday; everyone else keeps seeing the news until the day.
  'hol-strip-hide': (el) => {
    try { localStorage.setItem('arsHolStripHide', el.dataset.date || ''); } catch (e) {}
    render();
  },
  'hol-cal-prev': () => { holCalShift(-1); render(); },
  'hol-cal-next': () => { holCalShift(1); render(); },
  'hol-cal-today': () => {
    const today = S.d.today || todayLocal();
    holCalMonth = today.slice(0, 7);
    holCalSel = today;
    render();
    holLoadPanchang(today);
  },
  'hol-cal-pick': (el) => {
    holCalSel = el.dataset.date || holCalSel;
    holCalMonth = String(holCalSel).slice(0, 7);
    render();
    holLoadPanchang(holCalSel);
  },
  'hol-cal-add': async (el) => {
    const picked = el.dataset.date;
    if (!picked) return;
    const holidays = [...new Set([...S.d.settings.holidays, picked])].sort();
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); holLoadPanchang(picked); toast('Holiday added', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'hol-cal-del': async (el) => {
    const picked = el.dataset.date;
    const holidays = S.d.settings.holidays.filter((h) => h !== picked);
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidays }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidays });
      preview.commit();
      apply(res); render(); holLoadPanchang(picked); toast('Holiday removed', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'hol-prompt-hide': async (el) => {
    const picked = el.dataset.date;
    try {
      const raw = JSON.parse(localStorage.getItem('arsHolHide') || '[]');
      const list = Array.isArray(raw) ? raw : [];
      if (picked && !list.includes(picked)) list.push(picked);
      localStorage.setItem('arsHolHide', JSON.stringify(list));
    } catch (e) {}
    const declined = [...new Set([...(((S.d.settings || {}).holidaysDismissed) || []), ...(picked ? [picked] : [])])].sort();
    const preview = optimistic(() => { S.d.settings = { ...S.d.settings, holidaysDismissed: declined }; });
    try {
      const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, holidaysDismissed: declined });
      preview.commit();
      apply(res); render();
      toast('Declined - closed for everyone', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
    }
  },
  'today-scope': (el) => {
    const wanted = el.dataset.scope;
    const scope = wanted === 'me' || wanted === 'dept' ? wanted : 'all';
    if (scope === (S.todayScope || 'all')) return;
    S.todayScope = scope;
    render();
  },
  'open-stage': (el) => {
    S.stage = el.dataset.stage;
    S.status = 'open';
    location.hash = '#/orders';
    render();
  },
  // The dashboard's delayed-step filter remains visible and clearable on arrival.
  'ord-late-step': () => {
    S.lateStep = !S.lateStep;
    render();
  },
  // Timeline and stage filters opened from a card stay visible above the book
  // with their own Clear, so a narrowed list never reads as an empty one.
  'ord-clear-filter': (el) => {
    const field = el.dataset.field;
    if (field === 'rag') S.rag = 'all';
    if (field === 'stage') S.stage = 'all';
    render();
  },
  // Any card that names a list: set the filters, then go there.
  'kpi-go': (el) => {
    let go = {};
    try { go = JSON.parse(el.dataset.go || '{}'); } catch { go = {}; }
    goWhere(go);
  },
  'custom-role': (el) => customRoleModal(el.dataset.id, el.dataset.name || '', el.dataset.current || ''),
  'approve-order': async (el) => {
    const id = el.dataset.id;
    el.disabled = true;
    // The stamp is on the order at once: "approved" is one word on one row.
    const preview = optimistic(() => {
      const copy = S.d.orders.slice();
      const at = copy.findIndex((o) => o.id === id);
      if (at >= 0) copy[at] = { ...copy[at], approval: 'approved', approved_at: S.d.today };
      S.d.orders = copy;
    });
    try {
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(id) + '/approval', 'POST', { decision: 'approve' });
      preview.commit();
      apply(res); render(); if (S.open === id) openDrawer(id, true);
      toast('Final approval given', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      el.disabled = false;
      toast(e.message, 'err');
    }
  },
  'request-access': () => requestAccessModal(),
  'req-approve': async (el) => {
    el.disabled = true;
    const preview = decideRequestLocally(el.dataset.id, 'approved');
    try {
      const res = await apiWithDelta('/api/access-requests/' + encodeURIComponent(el.dataset.id) + '/decision', 'POST', { decision: 'approve' });
      preview.commit();
      apply(res); render();
      toast(el.dataset.kind === 'mail' ? 'Their work email stays off'
        : el.dataset.kind === 'mail-on' ? 'Their work email is back on'
          : 'Access granted', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  'req-deny': async (el) => {
    const kind = el.dataset.kind;
    const ask = kind === 'mail'
      ? 'Switch their work email back on?'
      : kind === 'mail-on'
        ? 'Keep their work email off?'
        : 'Deny this access request?';
    if (!confirm(ask)) return;
    el.disabled = true;
    const preview = decideRequestLocally(el.dataset.id, 'denied');
    try {
      const res = await apiWithDelta('/api/access-requests/' + encodeURIComponent(el.dataset.id) + '/decision', 'POST', { decision: 'deny' });
      apply(res); render();
      toast(kind === 'mail' ? 'Their work email is back on'
        : kind === 'mail-on' ? 'Their work email stays off'
          : 'Request denied', 'ok');
    } catch (e) {
      preview.rollback();
      render();
      toast(e.message, 'err');
      el.disabled = false;
    }
  },
  notif: () => togglePanel('#notifPanel'),
  presence: () => { togglePanel('#herePanel'); paintPresence(); },
  // The menu is also the only place the like count is read, so it is read when
  // the menu opens and not on a poll: a heart count is not worth a query a
  // minute for a panel nobody has open.
  account: () => {
    const wasClosed = !!($('#accountMenu') || {}).hidden;
    togglePanel('#accountMenu');
    if (wasClosed) refreshMyLikes();
  },
  'my-profile': () => {
    closePanels();
    const me = S.d.me || {};
    personCardModal((S.d.users || []).find((u) => String(u.sub) === String(me.sub)) || me);
  },
  // A password is changed through a mailed code, the same door "Forgot your
  // password?" opens - one path to a new password, wherever you start from.
  'change-password': () => {
    closePanels();
    forgotPasswordFlow((S.d.me && S.d.me.email) || '');
  },
  theme: () => toggleTheme(),
  'close-panels': () => closePanels(),
  'add-user': () => addUserModal(),
  'reset-password': (el) => resetPasswordModal(el.dataset.id, el.dataset.name || 'user'),
  // A person tile on the team card, or the eye in the directory: same card.
  'view-person': (el) => {
    const u = (S.d.users || []).find((x) => String(x.sub) === String(el.dataset.sub));
    if (u) personCardModal(u);
  },
  'view-contact': (el) => {
    const p = (S.d.deptPeople || []).find((x) => String(x.id || '') === String(el.dataset.id || ''));
    if (p) departmentContactModal(p);
  },
  'edit-person': (el) => {
    const u = (S.d.users || []).find((x) => String(x.sub) === String(el.dataset.sub));
    if (u) editPersonModal(u);
  },
  'qc-desk-open': (el) => {
    const id = el.dataset.id || '';
    S.qcDeskOrderId = S.qcDeskOrderId === id ? null : id;
    render();
  },
  // Ticking a QC line. The verdict lands on the screen first - an inspector with
  // a part in one hand should never watch a spinner after tapping Pass - and the
  // whole sheet is written behind it, because the sheet is the document and a
  // line that saves on its own is a line somebody can lose.
  'qc-set': (el) => {
    const orderId = el.dataset.id;
    const item = el.dataset.item;
    const result = el.dataset.result;
    if (!orderId || !item || S.qc.orderId !== orderId) return;
    const row = (S.qc.items || []).find((r) => r.item === item);
    const same = row && row.result === result;
    // Pressing the verdict that is already on is how a line is taken back: the
    // fix was made, the line starts again. A custom line goes back to waiting
    // rather than off the sheet - the check is still this lot's.
    if (same && row && row.label) {
      S.qc.items = S.qc.items.map((r) => (r.item === item ? { ...r, result: 'pending' } : r));
    } else if (same) {
      S.qc.items = S.qc.items.filter((r) => r.item !== item);
    } else {
      S.qc.items = [
        ...S.qc.items.filter((r) => r.item !== item),
        { item, result, note: row ? row.note : '', label: row ? row.label : null },
      ];
    }
    // The row is painted in place, not the whole sheet: replacing twelve rows
    // on every click is what made the buttons feel like they jumped, and it
    // took the focus with it.
    qcPaintRow(item);
    qcPaintSummary(orderId);
    qcWrite(orderId);
  },
  'qc-all': (el) => {
    const orderId = el.dataset.id;
    const result = el.dataset.result;
    if (!orderId || !QC_RESULTS_UI.includes(result) || S.qc.orderId !== orderId) return;
    const byItem = new Map((S.qc.items || []).map((r) => [r.item, r]));
    // Every line, in one click - the twelve fixed ones and any the shop added.
    S.qc.items = qcLines(orderId).map(([item]) => {
      const row = byItem.get(item);
      return { item, result, note: row ? row.note : '', label: row ? row.label : null };
    });
    qcPaintRows(orderId);
    qcPaintSummary(orderId);
    qcWrite(orderId);
    toast(`Every line set to ${result === 'review' ? 'under review' : result}`, result === 'fail' ? 'warn' : 'ok');
  },
  'qc-add-line': (el) => {
    const orderId = el.dataset.id;
    if (!orderId || S.qc.orderId !== orderId) return;
    const box = document.querySelector(`[data-qc-new-label="${orderId}"]`);
    const label = (box ? box.value : '').trim();
    if (!label) { if (box) box.focus(); return; }
    // The key is generated here, never typed: it has to be stable across
    // reloads and short enough to print, and a sentence cannot be either.
    const key = 'x_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    S.qc.items = [...(S.qc.items || []), { item: key, result: 'pending', note: null, label }];
    paintQc(orderId);
    qcWrite(orderId);
  },
  'qc-remove-line': (el) => {
    const orderId = el.dataset.id;
    const item = el.dataset.item;
    if (!orderId || !item || S.qc.orderId !== orderId) return;
    S.qc.items = (S.qc.items || []).filter((r) => r.item !== item);
    paintQc(orderId);
    qcWrite(orderId);
  },
  'kit-print': () => window.print(),
  // Back to the record, not to the top of the orders list: the person came from
  // one order's drawer and that is where they were working.
  'kit-back': (el) => {
    S.open = el.dataset.id || null;
    location.hash = '#/orders';
    if (S.open) setTimeout(() => { try { openDrawer(S.open); } catch { /* the drawer can wait for a click */ } }, 0);
  },
  'like-person': (el) => {
    // Instant, then honest. The heart fills and the count moves on the click -
    // waiting for a round trip before showing anything is what made a like feel
    // like a form submission. The request goes out right behind it; the answer
    // is the number of record, and a failure puts the heart back.
    const sub = el.dataset.id;
    el.dataset.dirty = '1';            // this card's number is the click's now
    const count = el.querySelector('[data-like-count]');
    const wasOn = el.classList.contains('on');
    const before = Number(el.dataset.likes) || 0;
    const nowOn = !wasOn;
    const after = Math.max(0, before + (nowOn ? 1 : -1));

    el.classList.toggle('on', nowOn);
    el.setAttribute('aria-pressed', nowOn ? 'true' : 'false');
    el.dataset.likes = String(after);
    if (count) setLikeCount(count, after);
    popHeart(el);
    // Only when turning it on. Hearts for un-liking would be a celebration of
    // taking something back.
    if (nowOn && !wasOn) burstHearts(el);

    // One request per person at a time, in order: a fast double click must not
    // race two toggles and land on whichever the server answers last.
    const run = (LIKE_QUEUE.get(sub) || Promise.resolve()).then(async () => {
      try {
        const r = await api('/api/users/' + encodeURIComponent(sub) + '/likes', 'POST', {});
        if (!el.isConnected) return;
        const truth = Number(r.likes) || 0;
        el.dataset.likes = String(truth);
        if (count) setLikeCount(count, truth);
        el.classList.toggle('on', !!r.liked);
        el.setAttribute('aria-pressed', r.liked ? 'true' : 'false');
      } catch (e) {
        if (!el.isConnected) return;
        el.dataset.likes = String(before);
        el.classList.toggle('on', wasOn);
        el.setAttribute('aria-pressed', wasOn ? 'true' : 'false');
        if (count) setLikeCount(count, before);
        toast(e.message || 'That like did not save', 'err');
      }
    });
    LIKE_QUEUE.set(sub, run.catch(() => {}));
  },
  'delete-person': (el) => {
    const sub = el.dataset.id;
    const name = el.dataset.name || 'this person';
    modal({
      title: 'Delete this User?',
      icon: '<span class="warn-ico red">⚠</span>',
      sub: `${name} will be removed from the workspace.`,
      submit: 'Delete this User',
      submitClass: 'delete',
      body: `<p class="sub-line" style="margin:0">This cannot be undone. Their sessions, likes and personal alerts are removed with the account. Work they finished stays in the audit trail.</p>`,
      async onSubmit() {
        const preview = optimistic(() => {
          S.d.users = (S.d.users || []).filter((u) => String(u.sub) !== String(sub));
          S.d.deptPeople = (S.d.deptPeople || []).map((p) =>
            String(p.sub || '') === String(sub) ? { ...p, sub: null } : p);
        });
        closeModal();
        try {
          await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'DELETE');
          preview.commit();
          render();
          toast('User deleted', 'ok', 'Removed');
        } catch (e) {
          preview.rollback();
          render();
          toast(e.message, 'err');
        }
      },
    });
  },
  // Your own account: the two things the app never let a person do.
  'edit-profile': () => profileModal(),
  // Photo picking inside the profile dialog. The file input is hidden and the
  // button presses it, because a naked file input is the ugliest control on the
  // web; the actual upload happens on Save, like every other field.
  'pick-photo': () => {
    const input = document.getElementById('photoInput');
    if (input) input.click();
  },
  // The + circle: open the picker card. It manages its own picks and only
  // hands a colour back on OK (or back to Auto), like the photo's Save.
  'ava-custom-open': () => openAvaPicker(),
  // A quick accent dot: the colour lands on the draft (and the preview face)
  // at once, exactly like an OK in the picker card - Save profile persists it.
  'ava-preset': (el) => {
    S.avaColorDraft = String(el.dataset.color || '').toLowerCase();
    paintAvaSwatches();
    tintPhotoPreview();
  },
  'clear-photo': () => {
    S.photoDraft = null;
    const prev = document.getElementById('photoPreview');
    if (prev) prev.innerHTML = avatarFor({ ...(S.d.me || {}), photo_at: null }, 'avatar lg');
    tintPhotoPreview();
    const rm = document.querySelector('[data-act="clear-photo"]');
    if (rm) {
      rm.hidden = true;
    }
  },
  'change-my-password': () => myPasswordModal(),
  // The eye next to a password field. One button, two states: type what you
  // meant to type, and put it back before someone walking past reads it.
  // "Didn't receive code? Resend" - a second code for the same address. The
  // server already refuses to send more than five an hour and answers the same
  // way either way, so this button cannot be used to find out who has an account.
  'pw-resend': async (el) => {
    // Working at once: a job rather than a click - the press is answered here and the answer arrives when it arrives.
    const form = $('#modalForm');
    const email = form && form.dataset.email;
    if (!email) return;
    el.disabled = true;
    try {
      const res = await api('/api/auth/forgot', 'POST', { email });
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask the office to reset your password', 'warn', 'No mail');
        return;
      }
      toast(`A new code is on its way to ${email}`, 'ok', 'Check your inbox');
      const boxes = $$('[data-otp] input', form);
      boxes.forEach((b) => { b.value = ''; b.classList.remove('on'); });
      const hidden = form.querySelector('input[name="code"]');
      if (hidden) hidden.value = '';
      if (boxes[0]) boxes[0].focus();
    } catch (e) {
      toast(e.message || 'Could not resend the code', 'err');
    } finally {
      el.disabled = false;
    }
  },

  // "Forgot password? Reset via email" - on the card, where the person who has
  // forgotten it is standing. The code goes to their own address, and the six
  // boxes that take it are the same card the sign-in screen opens.
  'reset-via-email': async () => {
    const email = String((S.d.me && S.d.me.email) || '').trim();
    closeModal();
    if (!email) {
      toast('This account has no email on it - ask the office to reset your password', 'warn', 'No address');
      forgotPasswordFlow('');
      return;
    }
    try {
      const res = await api('/api/auth/forgot', 'POST', { email });
      if (res && res.mail === 'off') {
        toast('This workspace cannot send mail - ask the office to reset your password', 'warn', 'No mail');
        return;
      }
      toast(`A 6-digit code is on its way to ${email}`, 'ok', 'Check your inbox');
      resetPasswordFlow(email);
    } catch (e) {
      toast(e.message || 'Could not send the code', 'err');
    }
  },

  'pw-eye': (el) => {
    const input = el.parentElement && el.parentElement.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.innerHTML = icon(show ? 'eyeOff' : 'eye');
    el.title = show ? 'Hide password' : 'View password';
    el.setAttribute('aria-label', el.title);
    el.classList.toggle('on', show);
    try { input.focus({ preventScroll: true }); } catch { input.focus(); }
  },
  signout: async () => {
    stopSync();
    try { await api('/api/auth/logout', 'POST'); } catch { /* ignore */ }
    clearCache();
    S.d = null;
    location.reload();
  },
  import: () => importModal(),
  export: () => { exportOrders(); exportDispatches(); },
  'ai-toggle': () => {
    const panel = $('#aiPanel');
    if (!panel) return;
    panel.hidden = !panel.hidden;
    const fab = $('.ai-fab');
    if (fab) fab.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      renderAi();
      const input = $('#aiInput');
      if (input) input.focus();
    }
  },
  'ai-ask': (el) => sendAi(el.dataset.q),
  'ai-confirm': async () => {
    if (!AI.pending) return;
    const step = AI.pending;
    step.params = step.params || {};
    step.params.confirm = true;   // the button is the confirmation the server asks for
    AI.pending = null;
    renderAi();
    await aiRunStep(step);
  },
  'ai-cancel': () => {
    AI.log.push({ role: 'assistant', content: 'Action cancelled.' });
    AI.pending = null;
    renderAi();
  },
};

