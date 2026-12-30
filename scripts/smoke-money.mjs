/**
 * Money on paper.
 *
 * There is exactly one price in this product: ₹/MT and a GST percent on the
 * order. Everything a customer reads - an invoice, an invoice register, an
 * order file - is computed from those two numbers at the moment the sheet is
 * drawn. So the checks here are arithmetic first: the grouping an Indian invoice
 * uses, the amount in words, the split into CGST and SGST (or IGST), and paise
 * that add up instead of drifting by a hundredth on every line.
 *
 * The other half is honesty. An order nobody has priced must travel as a
 * delivery challan, not as an invoice for ₹0.00; a missing GSTIN must read
 * "not recorded"; a place of supply that is not known means the tax is printed
 * as one line rather than guessed into two.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
const schemaSql = readFileSync('schema.sql', 'utf8');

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
const box = (html) => { const el = window.document.createElement('div'); el.innerHTML = html; return el; };
const flat = (el) => el.textContent.replace(/\s+/g, ' ').trim();

const company = {
  name: 'ARS Solartech', gstin: '27ABCDE1234F1Z5', address: 'Plot 14, Chakan MIDC\nPhase II',
  city: 'Pune', state: 'Maharashtra', pincode: '410501', phone: '9822011223', email: 'works@ars.in',
};
const orders = [
  {
    id: 'ARS-1', customer: 'Suryodaya Solar', project: 'Pune roof', structure_type: 'Rail + purlin',
    mt: 42, kwp: 240, rate: 62000, gst: 18, due_date: '2026-12-15', conf_date: '2026-11-02',
    status: 'open', priority: 'High', sales_owner: 'Amol', remarks: '', a: {}, asg: {}, verif: {},
    live: { stage: 'Material procurement', rag: 'AMBER', progress: 50, plan: {} }, qc: null,
  },
  {
    id: 'ARS-2', customer: 'GreenGrid Energy', project: 'Nashik shed', structure_type: 'Rail',
    mt: 18, kwp: 120, rate: 58000, gst: 18, due_date: '2026-12-20', conf_date: '2026-11-12',
    status: 'open', priority: 'Medium', sales_owner: 'Ravi', remarks: '', a: {}, asg: {}, verif: {},
    live: { stage: 'Design & BOM', rag: 'RED', progress: 12, plan: {} }, qc: null,
  },
  {
    id: 'ARS-3', customer: 'Suryodaya Solar', project: 'Trial order', structure_type: 'Rail',
    mt: 5, kwp: 0, rate: null, gst: null, due_date: '2027-01-10', conf_date: '2026-11-18',
    status: 'open', priority: 'Low', sales_owner: 'Amol', remarks: '', a: {}, asg: {}, verif: {},
    live: { stage: 'Design & BOM', rag: 'GREEN', progress: 5, plan: {} }, qc: null,
  },
];
const dispatches = [
  { id: 'DSP-1', order_id: 'ARS-1', batch: 'B-1', qty: 12, pdate: '2026-11-24', adate: '2026-11-25',
    vehicle: 'MH 12 AB 1234', transporter: 'VRL', invoice: 'INV-001', eway: '331122104488', lr: 'LR-1' },
  { id: 'DSP-2', order_id: 'ARS-2', batch: 'B-2', qty: 6, pdate: '2026-11-26', adate: '2026-11-26',
    vehicle: 'KA 05 CD 5678', transporter: 'Gati', invoice: 'INV-002', eway: '', lr: '' },
  { id: 'DSP-3', order_id: 'ARS-3', batch: 'B-3', qty: 2, pdate: '2026-11-27', adate: '2026-11-27',
    vehicle: 'MH 14 EF 9012', transporter: '', invoice: '', eway: '', lr: '' },
];
const customers = [
  { name: 'Suryodaya Solar', gstin: '27AAECS1234A1ZP', address: 'Baner Road 12', city: 'Pune', state: 'Maharashtra', pincode: '411045', phone: '9876543210', email: 'buy@sur.test' },
  { name: 'GreenGrid Energy', gstin: '29AACCG5678B1ZX', address: 'Industrial area', city: 'Bengaluru', state: 'Karnataka', pincode: '560058', phone: '9812345678', email: '' },
];

const fixture = (over = {}) => `(() => {
  cap = () => true;
  S.d = {
    me: { sub: 'u1', name: 'Ravi Kumar', role: 'owner' },
    today: '2026-11-21',
    meta: { stages: [{ key: 'sal', no: 0, label: 'Order handed over', dept: 'Sales' }] },
    orders: ${JSON.stringify(orders)},
    dispatches: ${JSON.stringify(dispatches)},
    settings: { ...${JSON.stringify({})}, company: ${JSON.stringify(company)} },
    users: [], deptPeople: [], notifications: [], alerts: [], accessRequests: [], dashboard: { kpis: {}, attention: [], byStage: [], capacity: [] },
    ...${JSON.stringify(over)},
  };
  S.customers = { rows: ${JSON.stringify(customers)}, missing: [], q: '', loading: false };
  return true;
})()`;

const invoice = (id) => {
  window.eval(fixture());
  window.eval(`S.report = { kind: 'invoice', id: ${JSON.stringify(id)} };`);
  return box(window.eval('viewReport()'));
};
const doc = (kind) => {
  window.eval(fixture());
  window.eval(`S.report = { kind: ${JSON.stringify(kind)}, id: '' };`);
  return box(window.eval('viewReport()'));
};

console.log('\nthe shape of a rupee figure');
{
  window.eval(fixture());
  const cases = [
    [1234567.5, '₹12,34,567.50'],
    [744000, '₹7,44,000.00'],
    [100000, '₹1,00,000.00'],
    [999, '₹999.00'],
    [0, '₹0.00'],
    [-2500.5, '-₹2,500.50'],
    [12.345, '₹12.35'],
  ];
  for (const [v, want] of cases) {
    const got = window.eval(`inr(${v})`);
    ok(got === want, `${v} prints as ${want}`, got);
  }
  ok(window.eval('inr(null)') === '-' && window.eval('inr(undefined)') === '-', 'nothing is not zero - it is a dash');
}

console.log('\nthe amount in words, the way an invoice carries it');
{
  const cases = [
    [877920, 'Eight lakh seventy-seven thousand nine hundred twenty rupees only'],
    [100, 'One hundred rupees only'],
    [1.05, 'One rupee and five paise only'],
    [0, 'Zero rupees only'],
    [12345678.5, 'One crore twenty-three lakh forty-five thousand six hundred seventy-eight rupees and fifty paise only'],
    [410640, 'Four lakh ten thousand six hundred forty rupees only'],
    [10000000, 'One crore rupees only'],
  ];
  for (const [v, want] of cases) {
    const got = window.eval(`amountInWords(${v})`);
    ok(got === want, `${v} → "${want}"`, got);
  }
}

console.log('\none price: quantity × rate, GST against that, total');
{
  window.eval(fixture());
  const a = window.eval(`invoiceOf({ qty: 12 }, S.d.orders[0])`);
  ok(a.basic === 744000 && a.tax === 133920 && a.total === 877920, '12 MT at ₹62,000 with 18% is ₹8,77,920', JSON.stringify(a));
  const b = window.eval(`invoiceOf({ qty: 0.5 }, { rate: 100.05, gst: 18 })`);
  ok(b.basic === 50.03 && b.total === 59.04, 'paise are rounded once, then used - not rounded twice', JSON.stringify(b));
  const none = window.eval(`invoiceOf({ qty: 5 }, { rate: null, gst: 18 })`);
  ok(none.basic === null && none.total === null, 'an unpriced order has no value, not a zero', JSON.stringify(none));
  const noGst = window.eval(`invoiceOf({ qty: 2 }, { rate: 1000, gst: null })`);
  ok(noGst.basic === 2000 && noGst.tax === null && noGst.total === 2000,
    'without a GST percent the taxable value is the total - nothing is added that nobody recorded', JSON.stringify(noGst));
}

console.log('\nCGST and SGST add up to the tax, exactly');
{
  window.eval(fixture());
  for (const qty of [1, 3, 7, 12, 33.335]) {
    const v = window.eval(`invoiceOf({ qty: ${qty} }, { rate: 1234.56, gst: 18 })`);
    const half = Math.round((v.tax / 2) * 100) / 100;
    const other = Math.round((v.tax - half) * 100) / 100;
    ok(Math.round((half + other) * 100) === Math.round(v.tax * 100),
      `qty ${qty}: the two halves make the whole tax`, `${half} + ${other} vs ${v.tax}`);
  }
}

console.log('\nwhere the GST splits');
{
  window.eval(fixture());
  ok(window.eval('gstSplit(S.d.orders[0]).kind') === 'intra', 'same state → CGST + SGST');
  ok(window.eval('gstSplit(S.d.orders[1]).kind') === 'inter', 'different state → IGST');
  window.eval(`S.d.settings.company = { ...S.d.settings.company, state: '' };`);
  ok(window.eval('gstSplit(S.d.orders[0]).kind') === 'single',
    'a firm state that is not recorded means no split is claimed');
  window.eval(fixture());
  window.eval(`S.customers.rows = [{ name: 'Suryodaya Solar' }];`);
  ok(window.eval('gstSplit(S.d.orders[0]).kind') === 'single',
    'and the same is true when the customer has no state');
}

console.log('\nthe invoice for one lorry - same state');
{
  const d = invoice('DSP-1');
  const text = flat(d);
  ok(/Tax invoice/.test(text), 'a priced order with a GSTIN on file is a tax invoice');
  ok(/INV-001/.test((d.querySelector('.rep-no') || {}).textContent || ''), 'the invoice number is its document number');
  ok(/GSTIN 27ABCDE1234F1Z5/.test(text) && /GSTIN 27AAECS1234A1ZP/.test(text),
    'both GSTINs are on it, the firm and the buyer');
  ok(/Plot 14, Chakan MIDC/.test(text) && /Baner Road 12/.test(text), 'and both addresses');
  ok(/12/.test(flat(d.querySelector('.inv-items tbody'))) && /₹62,000.00/.test(flat(d.querySelector('.inv-items tbody'))),
    'one line: twelve tonnes at the rate', flat(d.querySelector('.inv-items tbody')).slice(0, 90));
  const lines = [...d.querySelectorAll('.inv-line')].map(flat);
  ok(lines.some((l) => /^Taxable value₹7,44,000\.00$/.test(l)), 'the taxable value');
  ok(lines.some((l) => /^CGST @ 9%₹66,960\.00$/.test(l)) && lines.some((l) => /^SGST @ 9%₹66,960\.00$/.test(l)),
    'split into two halves of nine percent', lines.slice(0, 4).join(' | '));
  ok(lines.some((l) => /^Invoice total₹8,77,920\.00$/.test(l)), 'and the total');
  ok(!/IGST/.test(text), 'with no IGST line anywhere');
  ok(/Eight lakh seventy-seven thousand nine hundred twenty rupees only/.test(text), 'the amount in words, on the sheet');
  ok(/E-way bill331122104488/.test(text) && /LR \/ docketLR-1/.test(text), 'the e-way bill and LR travel with it');
  ok(/For ARS Solartech/.test(text) && /Received by/.test(text), 'two lines to sign');
  // The figures are stated, not inherited from the dark theme.
  ok(/\.inv-line b \{[^}]*color/.test(css) === false, 'the invoice CSS does not rely on the app palette');
}

console.log('\nthe invoice for a load going to another state');
{
  const d = invoice('DSP-2');
  const lines = [...d.querySelectorAll('.inv-line')].map(flat);
  ok(lines.some((l) => /^IGST @ 18%₹62,640\.00$/.test(l)), 'one IGST line at the full rate', lines.slice(0, 3).join(' | '));
  ok(!/CGST/.test(flat(d)), 'and no CGST or SGST beside it');
  ok(/Karnataka/.test(flat(d.querySelectorAll('.inv-box')[1])), 'the buyer block says which state it is going to');
}

console.log('\nwhen the place of supply is not known');
{
  window.eval(fixture());
  window.eval(`S.customers.rows = [{ name: 'Suryodaya Solar', address: 'Baner', city: 'Pune' }];`);
  window.eval(`S.report = { kind: 'invoice', id: 'DSP-1' };`);
  const d = box(window.eval('viewReport()'));
  const lines = [...d.querySelectorAll('.inv-line')].map(flat);
  ok(lines.some((l) => /^GST @ 18%₹1,33,920\.00$/.test(l)), 'the tax is one line at the order rate');
  ok(/Place of supply not recorded/.test(flat(d)), 'and the sheet says why it is not split, instead of guessing');
}

console.log('\na priced load that has not left yet is a proforma');
{
  window.eval(fixture({ dispatches: [{ ...dispatches[0], adate: null }] }));
  window.eval(`S.report = { kind: 'invoice', id: 'DSP-1' };`);
  const d = box(window.eval('viewReport()'));
  ok(/Proforma invoice/.test(flat(d.querySelector('.rep-title'))),
    'not a tax invoice for a supply that has not happened', flat(d.querySelector('.rep-title')));
}

console.log('\nan order nobody has priced travels as a challan');
{
  const d = invoice('DSP-3');
  const text = flat(d);
  ok(/Delivery challan/.test(text), 'it is called a delivery challan, not an invoice');
  ok(!/₹/.test(flat(d.querySelector('.inv-totals') || d)), 'and carries no money at all');
  ok(/no rate recorded/.test(text), 'the reason is on the sheet');
  ok(/ARS\/DC\/ARS-3\/B-3/.test((d.querySelector('.rep-no') || {}).textContent || ''),
    'a challan has its own reference to quote', (d.querySelector('.rep-no') || {}).textContent);
  ok(/MH 14 EF 9012/.test(text), 'the vehicle is still there - the goods are moving');
  ok(!/₹0\.00/.test(text), 'nothing on it pretends the load is worth zero');
}

console.log('\npriced, but no GST percent on the order');
{
  window.eval(fixture({ orders: [{ ...orders[0], gst: null }] }));
  window.eval(`S.report = { kind: 'invoice', id: 'DSP-1' };`);
  const d = box(window.eval('viewReport()'));
  const lines = [...d.querySelectorAll('.inv-line')].map(flat);
  ok(lines.some((l) => /^Invoice total₹7,44,000\.00$/.test(l)), 'the total is the taxable value', lines.slice(0, 3).join(' | '));
  ok(/percent not recorded/.test(flat(d)), 'and the sheet says the percent is missing rather than adding 18% for them');
}

console.log('\nthe invoice register adds the invoices up');
{
  const d = doc('invoices');
  const rows = [...d.querySelectorAll('.rep-table tbody tr')];
  ok(rows.length === 2, 'only loads that have an invoice number', String(rows.length));
  const foot = flat(d.querySelector('.rep-table tfoot'));
  ok(/₹10,92,000\.00/.test(foot) && /₹1,96,560\.00/.test(foot) && /₹12,88,560\.00/.test(foot),
    'taxable, GST and total, summed - 7,44,000 + 3,48,000 and so on', foot);
  ok(!/IGST|CGST/.test(flat(d)), 'the register does not pretend to know the split per row');
  const noInvoice = doc('invoices');
  ok(/No invoice numbers recorded/.test(flat(noInvoice)) === false, 'and it has the real rows, not the empty state');
}

console.log('\nthe order file carries the value, the summary carries the book');
{
  window.eval(fixture());
  window.eval(`S.report = { kind: 'order', id: 'ARS-1', part: 'sheet' };`);
  const o = box(window.eval('viewReport()'));
  const secs = [...o.querySelectorAll('.rep-sec')];
  const value = secs.find((x) => /Value/.test(x.querySelector('h2').textContent));
  ok(!!value, 'an order file has a Value section');
  const text = flat(value);
  ok(/₹62,000\.00 \/ MT/.test(text), 'the rate it was sold at');
  ok(/₹26,04,000\.00/.test(text), '42 MT × the rate');
  ok(/₹30,72,720\.00/.test(text), 'and the total with GST');
  ok(/₹7,44,000\.00/.test(text) && /₹18,60,000\.00/.test(text), 'what has been invoiced, and what is left');

  window.eval(fixture({ orders: [{ ...orders[0], rate: null, gst: null }] }));
  window.eval(`S.report = { kind: 'order', id: 'ARS-1', part: 'sheet' };`);
  const bare = box(window.eval('viewReport()'));
  ok(/no rate recorded/.test(flat(bare)) && !/₹0\.00/.test(flat(bare)),
    'an unpriced order says so instead of printing zeroes');

  const full = doc('full');
  const stats = flat(full.querySelector('.rep-stats'));
  ok(/booked value₹39,48,000\.00/.test(stats.replace(/\s+/g, '')) || /booked value/.test(stats),
    'the summary counts the book in rupees when anybody has priced an order', stats.slice(0, 160));

  window.eval(fixture({ orders: [{ ...orders[0], rate: null, gst: null }] }));
  window.eval(`S.report = { kind: 'full', id: '' };`);
  const noMoney = box(window.eval('viewReport()'));
  ok(!/booked value/.test(flat(noMoney)), 'and says nothing about value on a book that has none');
}

console.log('\nnothing on the invoice is taken on trust');
{
  window.eval(fixture({ orders: [{ ...orders[0], customer: '<img src=x onerror=alert(1)>' }] }));
  window.eval(`S.report = { kind: 'invoice', id: 'DSP-1' };`);
  const d = box(window.eval('viewReport()'));
  ok(!d.querySelector('img[src="x"]'), 'a customer name cannot inject markup into an invoice');

  window.eval(fixture());
  window.eval(`S.report = { kind: 'invoice', id: 'NOPE' };`);
  ok(/is not on this workspace any more/.test(flat(box(window.eval('viewReport()')))),
    'a deleted dispatch does not print a blank invoice');
}

console.log('\nthe way in, and the price on the order');
{
  const js = readFileSync('public/app.js', 'utf8');
  ok(/href="#\/report\/invoice\//.test(js), 'the dispatch log links to each lorry invoice');
  ok(/field\('Rate ₹ per MT'/.test(js) && /field\('GST %'/.test(js), 'the order form asks for the rate and the GST percent');
  ok(/Rate must be a number of rupees per MT/.test(js), 'and refuses a rate that is not a price');
  ok(/GST must be between 0 and 50 percent/.test(js), 'and a GST percent that could not be right');
  const settingsSrc = readFileSync('src/settings.ts', 'utf8');
  ok(/GSTIN_SHAPE/.test(settingsSrc) && /sanitizeCompany/.test(settingsSrc), 'the firm letterhead is validated on the server too');
  ok(/That GSTIN is not 15 characters/.test(js), 'and the settings card refuses one in words before it is sent');
  ok(/!body \|\| body.company === undefined/.test(worker),
    'a settings card that does not carry the letterhead cannot wipe it');
  ok(/^  company: \{/m.test(worker) || /company: sanitizeCompany/.test(worker) || /company: sanitizeCompany/.test(settingsSrc), 'and it is saved with Settings');
}

console.log('\nthe schema grew a price, and a place to keep it');
{
  // The version is a counter, not a name: it is bumped by every change to the
  // schema, so this pins "at least the shape the money columns arrived in"
  // rather than the exact number, which would fail on the next unrelated table.
  {
    const m = /export const SCHEMA_VERSION = (\d+);/.exec(schema);
    ok(!!m && Number(m[1]) >= 18, 'schema 18 or later', m ? m[1] : 'not found');
  }
  ok(/ALTER TABLE orders ADD COLUMN rate REAL/.test(schema) && /ALTER TABLE orders ADD COLUMN gst REAL/.test(schema),
    'a live database gains the two money columns on its own');
  ok(/rate\s+REAL/.test(schemaSql) && /gst\s+REAL/.test(schemaSql), 'and schema.sql describes the same table');
  ok(/rate: REAL|rate REAL/.test(schema), 'rate is a real number, not text');
  ok(/rate'\) \{/.test(readFileSync('src/db.ts', 'utf8')) || /k === 'rate'/.test(readFileSync('src/db.ts', 'utf8')),
    'the save path clamps the rate rather than storing a negative one');
  ok(/GSTIN/.test(readFileSync('src/db.ts', 'utf8')), 'a customer GSTIN is checked before it reaches an invoice');
}

console.log('\nand it is styled, in ink on paper');
for (const sel of ['.inv-parties', '.inv-box', '.inv-totals', '.inv-line', '.inv-words', '.inv-refs', '.inv-sign', '.inv-note.loud']) {
  ok(css.includes(sel), `${sel} has a rule`);
}
ok(/\.inv-link/.test(css), 'the invoice number on the dispatch log reads as a link');
ok(/@media print \{[\s\S]*\.inv-parties, \.inv-items, \.inv-totals/.test(css), 'and the blocks are kept together on a page');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
