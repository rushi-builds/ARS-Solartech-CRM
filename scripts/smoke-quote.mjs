/**
 * The paper before the order.
 *
 * The workspace began at a confirmed order, so everything upstream - what was
 * offered, at what rate, and for how long the offer stood - lived in WhatsApp
 * and somebody's head. That is fine until a customer says "we agreed a different
 * rate in March" and there is nothing to say back.
 *
 * What this pins, and why each one matters:
 *
 *  1. The arithmetic. Overhead before GST, because taxing a rate before the
 *     shop's margin is added under-invoices the tax on that margin. Rounded
 *     once per step, so the printed lines add to the printed total.
 *
 *  2. Validity. An offer with no expiry is a price a customer can hold you to
 *     forever, so a sent quote always has a date after which it is worth
 *     nothing - and a quote that has lapsed says so rather than sitting there
 *     looking live.
 *
 *  3. The PO check. This is the reason the quote is stored at all: a PO at a
 *     different value is a typo, a negotiation nobody wrote down, or a mistake,
 *     and all three must be seen *before* an order exists at that figure.
 *
 *  4. The handoff. The order gets exactly what the quote knows, and the rate is
 *     derived so it reproduces the total the customer actually agreed to - not
 *     the total before tax, and not a number that drifts on the first invoice.
 */
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const out = await build({
  entryPoints: ['src/quote.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const q = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const {
  quoteTotals, quoteLineAmount, quoteExpiry, quoteIsExpired, quoteDaysLeft, quoteState,
  quoteNext, quoteNo, nextQuoteSeq, poCheck, quoteToOrderFields, QUOTE_STATUSES,
} = q;

/* ── 1. the arithmetic of a real sheet ───────────────────────── */
// Two structures at 1,20,000 each, 5% overhead, 18% GST.
const LINES = [
  { description: 'Structural steel, 2PX4 15deg, 8 tables', qty: 1, rate: 120000 },
  { description: 'Galvanised hardware set', qty: 1, rate: 24000 },
];
const t = quoteTotals(LINES, { ohpPct: 5, gstPct: 18 });
ok(t.basic === 144000, 'the lines add up before anything else', `got ${t.basic}`);
ok(t.ohpPct === 5 && t.ohp === 7200, 'overhead is a percentage of the line total', `got ${t.ohp}`);
ok(t.taxable === 151200, 'and lands on the taxable value', `got ${t.taxable}`);
ok(t.gst === 27216, 'GST is charged on the line total plus overhead, not before it', `got ${t.gst}`);
ok(t.total === 178416, 'and the total is what the customer pays', `got ${t.total}`);
ok(t.lines === 2, 'the sheet knows how many priced lines it has');

// quantity × rate really is per line
ok(quoteLineAmount({ description: 'x', qty: 3, rate: 1200 }) === 3600, 'a line is quantity times rate');
ok(quoteLineAmount({ description: 'x', qty: 0, rate: 1200 }) === 0, 'a line with no quantity is worth nothing');
ok(quoteLineAmount({ description: 'heading' }) === 0, 'and a heading is not a line item');
ok(quoteTotals([{ description: 'a', qty: 1, rate: 100 }, { description: 'heading' }], {}).lines === 1,
  'headings are not counted as priced lines');

// rounding: a rate with paise must still produce lines that add to the total
const odd = quoteTotals([
  { description: 'a', qty: 3, rate: 3333.33 },
  { description: 'b', qty: 7, rate: 1111.11 },
], { ohpPct: 7.5, gstPct: 18 });
const reSum = Math.round((3 * 3333.33 + 7 * 1111.11) * 100) / 100;
ok(Math.abs(odd.basic - reSum) < 0.01, 'a sheet with paise keeps its paise', `${odd.basic} vs ${reSum}`);
ok(Math.abs(odd.total - (odd.taxable + odd.gst)) < 0.01, 'and the total is still taxable plus tax');

// no terms at all
const bare = quoteTotals([{ description: 'a', qty: 1, rate: 1000 }], {});
ok(bare.ohpPct === 0 && bare.ohp === 0, 'a quote with no overhead adds none');
ok(bare.gstPct === 18, 'but GST defaults to eighteen rather than to nothing', `${bare.gstPct}`);
ok(bare.total === 1180, 'so a bare sheet is still a lawful total', `got ${bare.total}`);

// bad input never becomes a negative invoice
ok(quoteTotals([{ description: 'a', qty: 1, rate: 100 }], { gstPct: 500 }).gstPct === 50,
  'a tax rate above fifty is capped, not trusted');
ok(quoteTotals([{ description: 'a', qty: 1, rate: 100 }], { ohpPct: -20 }).ohpPct === 0,
  'a negative overhead is nothing, not a discount nobody offered');
ok(quoteTotals([{ description: 'a', qty: 1, rate: 100 }], { ohpPct: 'lots' }).ohpPct === 0,
  'a word is nothing');

/* ── 2. validity ─────────────────────────────────────────────── */
ok(quoteExpiry('2026-12-01', 30) === '2026-12-31', 'thirty days from the first of December is the thirty-first');
ok(quoteExpiry('2026-02-01', 30) === '2026-03-03', 'and the calendar is the calendar, not thirty days of thirty', quoteExpiry('2026-02-01', 30));
ok(quoteExpiry(null, 30) === null, 'a quote that was never sent has no expiry');
ok(quoteExpiry('2026-12-01', 0) === null, 'and neither has one with no validity written on it');
ok(quoteExpiry('2026-12-01', 5000) !== null, 'a validity of five thousand days is still given a date');
const far = quoteExpiry('2026-12-01', 5000);
ok(far === '2027-12-01', 'but capped at a year, because a price with no end is a price you are stuck with', String(far));

ok(quoteIsExpired('2026-12-01', 30, '2026-12-31') === false, 'the last day of validity is still valid');
ok(quoteIsExpired('2026-12-01', 30, '2027-01-01') === true, 'the day after it, the offer is gone');
ok(quoteDaysLeft('2026-12-01', 30, '2026-12-21') === 10, 'ten days left is ten days left');
ok(quoteDaysLeft('2026-12-01', 30, '2027-01-05') === -5, 'and a lapsed quote knows how long ago it lapsed');

ok(quoteState({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2026-12-10') === 'sent', 'a live quote is sent');
ok(quoteState({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2027-02-10') === 'expired',
  'a quote that ran out says expired, whatever the stored status says');
ok(quoteState({ status: 'converted', sent_on: '2026-01-01', valid_days: 1 }, '2027-02-10') === 'converted',
  'but a quote already turned into an order is never expired');
ok(quoteState({ status: 'lost', sent_on: '2026-01-01', valid_days: 1 }, '2027-02-10') === 'lost',
  'and a lost one stays lost');
ok(quoteState({}, '2026-12-10') === 'draft', 'a quote with no status is a draft');

/* the sentence the office reads */
ok(quoteNext({ status: 'draft' }, '2026-12-10').text.includes('Not sent'), 'a draft says so');
ok(quoteNext({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2026-12-10').tone === 'neutral',
  'a comfortable quote is not an alarm');
ok(quoteNext({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2026-12-29').tone === 'warn',
  'one that is nearly out is a warning');
ok(quoteNext({ status: 'sent', sent_on: '2026-12-01', valid_days: 30 }, '2027-01-20').tone === 'bad',
  'and one that has lapsed is a problem');
ok(quoteNext({ status: 'po_received' }, '2026-12-10').text.includes('check the PO value'),
  'a PO in hand is told to check the value before entering the order');
ok(quoteNext({ status: 'sent' }, '2026-12-10').tone === 'warn',
  'a quote sent with no validity is flagged, because it can never expire');

/* ── 3. the number and the PO ────────────────────────────────── */
ok(quoteNo(1) === 'ARS/SQ/001', 'the first quote is numbered 001');
ok(quoteNo(42) === 'ARS/SQ/042', 'and the numbers are zero-padded, so they sort');
ok(quoteNo(0) === 'ARS/SQ/001', 'a zero sequence is still a real number');
ok(nextQuoteSeq([{ no: 'ARS/SQ/001' }, { no: 'ARS/SQ/007' }]) === 8, 'the next number follows the highest used');
ok(nextQuoteSeq([]) === 1, 'and the first one is one');
ok(nextQuoteSeq([{ no: null }, { no: 'nonsense' }]) === 1, 'junk does not produce a junk number');

const po = poCheck({ total: 178416, po_value: 178416 });
ok(po.state === 'ok', 'a PO at the quoted value is a match');
const near = poCheck({ total: 178416, po_value: 178416.5 });
ok(near.state === 'ok', 'a rupee of rounding is not a disagreement');
const off = poCheck({ total: 178416, po_value: 165000 });
ok(off.state === 'differs', 'a PO at another value is reported');
ok(off.delta === -13416, 'with exactly how much it differs by', `got ${off.delta}`);
ok(poCheck({ total: 178416 }).state === 'none', 'no PO value yet is not a match, it is nothing');
ok(poCheck({}).state === 'none', 'and neither is an empty quote');
// A 1% difference is a real difference on a large order.
ok(poCheck({ total: 10000000, po_value: 10050000 }, 1).state === 'differs',
  'a fifty-thousand-rupee gap on a crore order is not rounding');

/* ── 4. the handoff ──────────────────────────────────────────── */
const QUOTE = { no: 'ARS/SQ/007', customer: 'Kirloskar Oil', project: 'Pune rooftop', structure_type: '2PX4',
  kwp: 3.3, mt: 4.2, tables: 1, total: 178416, gst_pct: 18, notes: 'Delivery in three weeks' };
const f = quoteToOrderFields(QUOTE, { po_no: 'KO/PO/8891', po_date: '2026-12-08', po_value: 178416 });
ok(f.customer === 'Kirloskar Oil', 'the order carries the customer');
ok(f.project === 'Pune rooftop', 'and the project');
ok(f.mt === 4.2 && f.kwp === 3.3, 'and the tonnage and capacity');
ok(f.po_date === '2026-12-08', 'and the PO date');
ok(f.ref === 'KO/PO/8891', 'and the PO number, as our reference');
ok(f.gst === 18, 'and the tax rate that was quoted');
ok(f.status === 'open', 'an order created from a quote is open');
// The rate must reproduce the total the customer will actually pay.
const reproduced = Math.round(f.rate * f.mt * 100) / 100;
ok(Math.abs(reproduced - 178416) < 0.02, 'the derived rate reproduces the agreed total', `${reproduced} vs 178416`);

// No PO value: fall back to the quote, rather than inventing a rate.
const noPo = quoteToOrderFields(QUOTE, {});
ok(Math.abs(Math.round(noPo.rate * noPo.mt * 100) / 100 - 178416) < 0.02,
  'with no PO value the quoted total is the one used');
// Not priced: no rate at all, not a zero.
const unpriced = quoteToOrderFields({ ...QUOTE, total: null, mt: 4.2 }, {});
ok(unpriced.rate === null, 'a quote with no total produces an order with no rate, not a zero rate');
// No tonnage: cannot derive a rate, and must not divide by zero.
const noMt = quoteToOrderFields({ ...QUOTE, mt: 0 }, { po_value: 100000 });
ok(noMt.rate === null, 'no tonnage means no rate, rather than infinity');
ok(noMt.mt === null, 'and no tonnage on the order');
// The PO value that differs is what the order takes, because the caller decided.
const cheaper = quoteToOrderFields(QUOTE, { po_value: 165000 });
ok(Math.abs(Math.round(cheaper.rate * 4.2 * 100) / 100 - 165000) < 0.02,
  'when the office accepts a PO at another value, the order follows the PO');
// Tables and defaults
ok(quoteToOrderFields({ ...QUOTE, tables: 0 }, {}).tables === 1, 'a quote with no tables is one table, not zero');

/* ── 5. the statuses are the ones the shop uses ──────────────── */
const keys = QUOTE_STATUSES.map((s) => s.key);
for (const k of ['draft', 'sent', 'accepted', 'po_received', 'converted', 'lost']) {
  ok(keys.includes(k), `"${k}" is a status the screen knows`);
}
ok(QUOTE_STATUSES.every((s) => s.label && s.note), 'every status has a label and a sentence');

console.log();
if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
console.log('all checks passed');
process.exit(0);
