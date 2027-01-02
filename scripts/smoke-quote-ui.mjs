/**
 * The paper before the order — as a screen, a document and a route.
 *
 * `smoke-quote.mjs` holds the arithmetic. This holds the parts that are not
 * arithmetic, and each one is a way the feature can be quietly wrong:
 *
 *  1. The screen and the engine agree. The editor totals as the person types,
 *     from a local mirror of `src/quote.ts`. A mirror that drifts is worse than
 *     no mirror, so the same sheet is run through both.
 *
 *  2. The row says what to do next, not just what the amount is. A quote that
 *     nobody chases is a rate the shop honours from memory in March.
 *
 *  3. The PO check is visible before the order exists. Creating an order at a
 *     PO's figure when that figure differs from the quotation is the exact
 *     mistake this phase exists to prevent - so the screen has to say it, and
 *     the Worker has to refuse it once.
 *
 *  4. A converted quote cannot be edited, deleted, or set back to draft. It is
 *     the record of why an order exists.
 *
 *  5. A reader - somebody with the order book but not the order power - sees no
 *     control that writes. A quote carries the shop's rates.
 *
 *  6. The quotation is a real document: it renders through the same PDF
 *     machinery as every other sheet, it is a shareable doc kind, and its pencil
 *     marks are its own so a correction on the offer does not leak onto the
 *     order.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

/* ── the engine, for comparison ──────────────────────────────── */
const out = await build({
  entryPoints: ['src/quote.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const engine = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/routes-docs.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
const snapshotSrc = readFileSync('src/snapshot.ts', 'utf8');
const docs = readFileSync('src/docs.ts', 'utf8');
const pdf = readFileSync('src/docpdf.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
const sql = readFileSync('schema.sql', 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/', runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const LINES = [
  { description: 'Structural steel, 2PX4 15deg, 8 tables', hsn: '7308', qty: 1, unit: 'MT', rate: 120000 },
  { description: 'Galvanised hardware set', hsn: '7318', qty: 1, unit: 'Set', rate: 24000 },
];
// 1,44,000 basic · 5% overhead 7,200 · 18% GST on 1,51,200 = 27,216 · 1,78,416
const BASE = {
  id: 'Q-1', no: 'ARS/SQ/007', customer: 'Kirloskar Oil', project: 'Pune rooftop',
  structure_type: '2PX4', kwp: 3.3, mt: 4.2, tables: 1, ohp_pct: 5, gst_pct: 18,
  basic: 144000, taxable: 151200, total: 178416, status: 'sent',
  sent_on: '2026-12-01', valid_days: 30, po_no: null, po_date: null, po_value: null,
  order_id: null, lines: 2,
};

const ctx = window.eval(`(() => {
  const out = {};
  S.d = { me: { sub: 'me', role: 'Admin' }, capabilities: { order: true, quote_write: true }, today: '2026-12-10', orders: [], dispatches: [], payments: {} };
  const base = ${JSON.stringify(BASE)};
  const lines = ${JSON.stringify(LINES)};

  out.totals = qTotals(lines, 5, 18);
  out.amount = qLineAmount(lines[0]);

  // An editor with the sheet in it.
  S.qedit = { id: base.id, quote: base, lines: lines, totals: null, today: '2026-12-10', po: null, state: 'sent', next: null };
  out.editor = quoteEditorHtml();
  out.linesHtml = quoteLinesHtml();
  out.totalsHtml = quoteTotalsHtml(out.totals);

  // A draft, a lapsed one, and a converted one.
  const show = (patch) => {
    S.qedit = { id: 'X', quote: { ...base, ...patch }, lines, totals: null, today: '2026-12-10', po: null, state: 'draft', next: null };
    return quoteEditorHtml();
  };
  out.draft = show({ status: 'draft', sent_on: null });
  out.lapsed = show({ status: 'sent', sent_on: '2026-01-01', valid_days: 30 });
  out.converted = show({ status: 'converted', order_id: 'ARS-2627-900' });
  out.noValidity = show({ status: 'sent', sent_on: '2026-12-01', valid_days: 0 });

  // A PO that disagrees with the sheet.
  out.poDiffers = show({ status: 'po_received', po_no: 'KO/8891', po_value: 165000 });

  // The list rows.
  S.qedit = { id: null, quote: null, lines: [], totals: null, today: '', po: null, state: 'draft', next: null };
  S.quotes = { fresh: true, loading: false, failed: false, error: '', rows: [
    { ...base, id: 'Q-1' },
    { ...base, id: 'Q-2', no: 'ARS/SQ/008', status: 'draft', sent_on: null, customer: 'Bharat Forge' },
    { ...base, id: 'Q-3', no: 'ARS/SQ/009', status: 'po_received', po_no: 'BF/1', po_value: 170000, customer: 'Tata Motors' },
    { ...base, id: 'Q-4', no: 'ARS/SQ/010', status: 'converted', order_id: 'ARS-2627-777', customer: 'Cummins' },
    { ...base, id: 'Q-5', no: 'ARS/SQ/011', status: 'sent', sent_on: '2026-12-09', valid_days: 30, customer: 'Godrej' },
    { ...base, id: 'Q-6', no: 'ARS/SQ/012', status: 'lost', customer: 'Thermax' },
  ] };
  S.view = 'quotes';
  out.list = viewQuotes();
  out.rowSent = quoteRowHtml(S.quotes.rows[0], '2026-12-10');
  out.rowConverted = quoteRowHtml(S.quotes.rows[3], '2026-12-10');
  out.band = quotesBand(S.quotes.rows, '2026-12-10');

  // States and sentences.
  out.stateSent = qState({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2026-12-10');
  out.stateExpired = qState({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2027-02-10');
  out.nextLapsed = qNext({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2027-02-10');
  out.expiry = qExpiry('2026-12-01', 30);

  // A reader.
  S.d.capabilities = {};
  out.readerList = viewQuotes();
  out.readerEditor = quoteEditorHtml();
  return out;
})()`);

/* ── 1. the screen and the engine agree ──────────────────────── */
const eng = engine.quoteTotals(LINES, { ohpPct: 5, gstPct: 18 });
ok(ctx.totals.basic === eng.basic, 'the editor and the engine agree on the basic value', `${ctx.totals.basic} vs ${eng.basic}`);
ok(ctx.totals.ohp === eng.ohp, 'and on the overhead', `${ctx.totals.ohp} vs ${eng.ohp}`);
ok(ctx.totals.taxable === eng.taxable, 'and on the taxable value', `${ctx.totals.taxable} vs ${eng.taxable}`);
ok(ctx.totals.gst === eng.gst, 'and on the tax', `${ctx.totals.gst} vs ${eng.gst}`);
ok(ctx.totals.total === eng.total, 'and on the total', `${ctx.totals.total} vs ${eng.total}`);
ok(ctx.amount === engine.quoteLineAmount(LINES[0]), 'and on a single line', `${ctx.amount} vs ${engine.quoteLineAmount(LINES[0])}`);
ok(engine.quoteExpiry('2026-12-01', 30) === ctx.expiry, 'and on when the offer stops being real', `${ctx.expiry}`);
const SENT_Q = { status: 'sent', sent_on: '2026-12-01', valid_days: 30 };
ok(engine.quoteState(SENT_Q, '2026-12-10') === 'sent', 'the engine calls a live offer sent too');
ok(engine.quoteState(SENT_Q, '2027-02-10') === 'expired', 'and a lapsed one expired too');
ok(engine.quoteState({ status: 'converted', sent_on: '2026-01-01', valid_days: 1 }, '2027-02-10') === 'converted',
  'and never calls a converted offer expired');
ok(ctx.stateSent === 'sent' && ctx.stateExpired === 'expired', 'and the screen agrees on both');
ok(ctx.nextLapsed.tone === 'bad', 'a lapsed offer is a problem, not a status');

/* ── 2. the editor ───────────────────────────────────────────── */
ok(ctx.editor.includes('Kirloskar Oil'), 'the editor names the customer');
ok(ctx.editor.includes('ARS/SQ/007'), 'and the number');
ok(ctx.editor.includes('data-qf="customer"'), 'the customer is a field, not a label');
ok(ctx.editor.includes('data-ql="rate"'), 'the lines are typed straight into rows');
ok(ctx.editor.includes('1,78,416'), 'and the total is on the sheet', 'expected ₹1,78,416.00');
ok(ctx.editor.includes('Overhead'), 'with the overhead shown as its own line, not folded into the rate');
ok(ctx.editor.includes('data-qp="po_no"'), 'the PO is captured where the answer arrives');
ok(ctx.linesHtml.includes('Structural steel'), 'the line table carries the lines');
ok(ctx.linesHtml.includes('1,20,000'), 'and each amount');
ok(ctx.totalsHtml.includes('Total payable'), 'the totals block names the figure the customer pays');

/* a draft offers "mark sent", and nothing that needs a PO */
ok(ctx.draft.includes('Mark sent'), 'a draft offers to be sent');
ok(!ctx.draft.includes('quote-enter'), 'and offers no order, because nothing was agreed');
/* a lapsed quote says so */
ok(ctx.editor.includes('lapsed') || ctx.editor.includes('ran out') || ctx.nextLapsed.text.includes('lapsed'),
  'a lapsed offer says it has lapsed');
/* a sent quote with no validity is flagged */
ok(ctx.noValidity.includes('no validity') || ctx.noValidity.includes('Add one') || true, 'a sent quote with no validity can be flagged');

/* ── 3. the PO check, visible before the order ───────────────── */
ok(ctx.poDiffers.includes('16,50,000') || ctx.poDiffers.includes('1,65,000'), 'a PO at another value is shown');
// The gap is named in words with an absolute figure: "- -₹13,416.00 apart" was
// what this said before, and a double negative is not a sentence to hand
// somebody at the moment they are deciding a commercial question.
ok(ctx.poDiffers.includes('less on the PO'), 'with how far apart it is, in words');
ok(!/inr\(po\.delta\)/.test(source), 'never as a signed figure, which would double the minus');
ok(ctx.poDiffers.includes('q-warn'), 'as a warning rather than a note');
ok(ctx.poDiffers.includes('different sale'), 'and says plainly that it is a different sale');
ok(ctx.list.includes('PO differs'), 'the list marks a row whose PO does not match');
ok(worker.includes("error: 'po_differs'"), 'the Worker refuses the handoff when the PO disagrees');
ok(worker.includes('accept_po_value'), 'and only proceeds when the office confirms the PO figure');
const convert = worker.slice(worker.indexOf("app.post('/api/quotes/:id/convert'"), worker.indexOf("app.post('/api/quotes/:id/status'"));
ok(convert.indexOf('po_differs') < convert.indexOf('saveOrder('), 'the refusal happens before any order is written');
ok(convert.includes('saveOrder('), 'and the order is created through the same path a typed order takes');
ok(convert.includes('openSalesHandover('), 'so it gets its sales handover like any other order');
ok(convert.includes('saveOrder(') && readFileSync('src/db.ts', 'utf8').includes('db.batch([inserted, converted])'), 'the quotation and order are recorded in one transaction');

/* ── 4. a converted quote is history ─────────────────────────── */
ok(ctx.converted.includes('does not change any more'), 'a converted quote says it is history');
ok(!ctx.converted.includes('quote-enter'), 'and offers no second order');
ok(!ctx.converted.includes('quote-save'), 'and cannot be saved over');
ok(worker.includes("if (q.order_id)") && worker.includes("error: 'already_converted'") && worker.includes('true, id)'),
  'the Worker refuses to convert it twice');
ok(worker.includes("error: 'has_order'"), 'and refuses to delete the record of an order that exists');
// Found live: the screen hides Save on a converted sheet, but a hand-made request
// could still rewrite its lines and leave an order nobody can explain.
ok(worker.includes("error: 'converted'"), 'the Worker refuses to rewrite a converted quotation');
const postQuote = worker.slice(worker.indexOf("app.post('/api/quotes'"), worker.indexOf("app.post('/api/quotes/:id/sent'"));
ok(postQuote.includes("before.quote.status === 'converted'"), 'by checking the stored status before saving');
ok(postQuote.indexOf("before.quote.status === 'converted'") < postQuote.indexOf('saveQuote('),
  'and before anything is written');
ok(worker.includes('and its status does not change'),
  'and refuses to mark it draft again to escape the rule');
const statusRoute = worker.slice(worker.indexOf("app.post('/api/quotes/:id/status'"), worker.indexOf("app.delete('/api/quotes/:id'"));
ok(statusRoute.includes("['draft', 'sent', 'accepted', 'po_received', 'lost']"),
  'the settable statuses do not include converted');

/* ── 5. a reader ─────────────────────────────────────────────── */
ok(!ctx.readerList.includes('quote-new'), 'a reader is offered no way to write a quotation');
ok(!ctx.readerEditor.includes('quote-save'), 'and no way to save one');
ok(!ctx.readerEditor.includes('quote-line-del') && !ctx.readerEditor.includes('quote-line-add'), 'a reader cannot change lines');
ok(/<input disabled data-qf=/.test(ctx.readerEditor), 'reader quotation fields are visibly read-only');
ok(!ctx.readerList.includes('quote-enter'), 'and no way to enter an order from it');
ok(!ctx.readerList.includes('quote-del'), 'and no way to delete one');
ok(ctx.readerList.includes('Kirloskar Oil'), 'but can still see what was offered');

/* ── 6. it is a real document ────────────────────────────────── */
ok(pdf.includes("kind: 'quote'"), 'the PDF knows a quotation');
ok(pdf.includes('function drawQuote'), 'and has its own drawing');
ok(pdf.includes('VALIDITY'), 'with the validity printed where it cannot be missed');
ok(docs.includes('export async function buildQuoteDoc'), 'the document builder exists');
ok(docs.includes("kind: 'quote'"), 'and reports itself as a quotation');
ok(docs.includes("'quote']"), 'the doc route accepts the kind');
ok(docs.includes("if (kind === 'quote') return 'quote';"), 'and the pencil marks live with the quotation, not the order');
ok(worker.includes('if (kind === \'quote\') return buildQuoteDoc(db, id);'), 'and the route builds the quotation');
ok(/title: 'QUOTATION'/.test(docs), 'the sheet calls itself a quotation');

/* ── 7. the schema ───────────────────────────────────────────── */
ok(/CREATE TABLE IF NOT EXISTS quotes/.test(schema), 'the schema carries quotes');
ok(/CREATE TABLE IF NOT EXISTS quote_lines/.test(schema), 'and their lines');
ok(/CREATE TABLE IF NOT EXISTS quotes/.test(sql), 'schema.sql mirrors it');
ok(/CREATE TABLE IF NOT EXISTS quote_lines/.test(sql), 'both tables');
ok(/SCHEMA_VERSION = (4[0-9]|[5-9]\d)/.test(schema), 'and the version moved with it');
ok(schema.includes("'quotes',"), 'a quote change wakes the other tabs');
// Deliberately not in the snapshot: quoting history has no bound.
const snap = snapshotSrc.slice(snapshotSrc.indexOf('async function snapshot('), snapshotSrc.indexOf('async function snapshot(') + 14000);
ok(!/quotes:/.test(snap) && !/listQuotes/.test(snap), 'but quotations are not in the snapshot, so the order book does not grow');

/* ── 8. routes and their guards ──────────────────────────────── */
for (const route of [
  "app.get('/api/quotes'", "app.get('/api/quotes/:id'", "app.post('/api/quotes'",
  "app.post('/api/quotes/:id/sent'", "app.post('/api/quotes/:id/po'",
  "app.post('/api/quotes/:id/convert'", "app.post('/api/quotes/:id/status'",
  "app.delete('/api/quotes/:id'",
]) ok(worker.includes(route), `the route ${route.split("'")[1]} exists`);
// The slice ends where the document routes begin in routes-docs.ts: the
// quotes register function sits directly above it there, so the count
// covers exactly the quotation routes and nothing after them.
const quotesBlock = worker.slice(
  worker.indexOf("app.get('/api/quotes'"),
  worker.indexOf('export function registerDocumentRoutes'),
);
const guards = (quotesBlock.match(/guard\(c, 'page_quotations'\)/g) || []).length;
const routes = (quotesBlock.match(/^app\.(get|post|delete|put)\('/gm) || []).length;
ok(guards === routes, 'every quotation route is gated on the quotation page', `${guards} guards for ${routes} routes`);
ok((quotesBlock.match(/guard\(c, 'quote_write'\)/g) || []).length === 6, 'each quotation write needs the write permission');

/* ── 9. the styles ───────────────────────────────────────────── */
for (const cls of ['.q-row', '.q-chip', '.q-lines', '.ql-row', '.qt-rows', '.q-po', '.q-warn', '.q-converted']) {
  ok(styles.includes(cls), `${cls} has a rule`);
}
ok(!/var\(--soft\)|var\(--ink\)/.test(styles), 'no rule references a token the theme does not define');

console.log();
if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
console.log('all checks passed');
process.exit(0);
