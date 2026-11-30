/**
 * The money on a document, computed in one place.
 *
 * The screen has its own copy of this arithmetic (public/app.js) because it must
 * redraw without a round trip. A PDF that leaves the building by mail cannot be
 * drawn by the browser, so the Worker has to be able to make the same claim - and
 * the two must agree exactly, rupee for rupee. Everything here is deliberately
 * tiny and total: no database, no formatting that depends on locale, so it can be
 * tested on its own and compared with the sheet.
 */

export function round2(n: unknown): number {
  const x = Number(n);
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
}

/**
 * ₹ with the grouping an Indian invoice uses: ₹12,34,567.00
 *
 * Absent prints as a dash rather than a zero: "not priced" and "₹0.00" are
 * different claims, and only one of them belongs on an invoice.
 */
export function inr(v: unknown): string {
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

/** A plain number with Indian grouping and no currency mark: 12,34,567.00 */
export function num(v: unknown, places = 2): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  const parts = Math.abs(n).toFixed(places).split('.');
  const digits = parts[0];
  const head = digits.length > 3 ? digits.slice(0, -3) : '';
  const tail = digits.slice(-3);
  const grouped = head ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail : tail;
  return `${n < 0 ? '-' : ''}${grouped}${parts[1] ? '.' + parts[1] : ''}`;
}

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function words999(n: number): string {
  const out: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) out.push(`${ONES[h]} hundred`);
  if (rest) {
    if (rest < 20) out.push(ONES[rest]);
    else out.push(TENS[Math.floor(rest / 10)] + (rest % 10 ? '-' + ONES[rest % 10] : ''));
  }
  return out.join(' ');
}

/** ₹12,34,567 → "Twelve lakh thirty-four thousand five hundred sixty-seven" */
export function amountInWords(v: unknown): string {
  const n = Math.round(Math.abs(Number(v) || 0) * 100);
  const rupees = Math.floor(n / 100);
  const paise = n % 100;
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  const bits: string[] = [];
  if (crore) bits.push(`${words999(crore)} crore`);
  if (lakh) bits.push(`${words999(lakh)} lakh`);
  if (thousand) bits.push(`${words999(thousand)} thousand`);
  if (rest) bits.push(words999(rest));
  const main = bits.length ? bits.join(' ') : 'zero';
  const tail = paise ? ` and ${words999(paise)} ${paise === 1 ? 'paisa' : 'paise'}` : '';
  const text = `${main} ${rupees === 1 ? 'rupee' : 'rupees'}${tail} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The order's own price, or null when nobody has priced it yet. */
export function rateOf(order: any): number | null {
  const r = Number(order && order.rate);
  return Number.isFinite(r) && r > 0 ? r : null;
}

export function gstOf(order: any): number | null {
  const raw = order && order.gst;
  if (raw === null || raw === undefined || raw === '') return null;
  const g = Number(raw);
  return Number.isFinite(g) && g >= 0 ? g : null;
}

export type TaxSplit = { kind: 'intra' | 'inter' | 'single'; why?: string };

/** A state name, folded, for comparing two of them. */
export function foldState(v: unknown): string {
  return String(v || '').toLowerCase().replace(/[^a-z]/g, '');
}

/**
 * Where the GST splits.
 *
 * Two states known and different: one IGST line. The same state: CGST and SGST
 * halves. A state missing on either side: no split is claimed at all - a single
 * GST line is honest, inventing a place of supply is not.
 */
export function gstSplit(firmState: unknown, buyerState: unknown): TaxSplit {
  const a = foldState(firmState);
  const b = foldState(buyerState);
  if (!a || !b) return { kind: 'single', why: !a ? 'the firm state is not set' : 'the customer state is not set' };
  return a === b ? { kind: 'intra' } : { kind: 'inter' };
}

export type InvoiceMath = {
  qty: number;
  rate: number | null;
  gst: number | null;
  basic: number | null;
  tax: number | null;
  total: number | null;
  split: TaxSplit;
};

/**
 * What one lorry is worth: quantity × the order's rate, GST against the order's
 * percent, split by place of supply. Anything unpriced comes back null rather
 * than zero - a document must be able to say "not priced".
 */
export function invoiceMath(qty: unknown, order: any, firmState: unknown, buyerState: unknown): InvoiceMath {
  const q = Number(qty) || 0;
  const rate = rateOf(order);
  const gst = gstOf(order);
  const basic = rate === null ? null : round2(q * rate);
  const tax = basic === null || gst === null ? null : round2((basic * gst) / 100);
  const total = basic === null ? null : round2(basic + (tax || 0));
  return { qty: q, rate, gst, basic, tax, total, split: gstSplit(firmState, buyerState) };
}

/** The two halves of an intra-state tax, in paise that add back to the whole. */
export function splitTax(tax: number | null): { cgst: number; sgst: number } {
  const whole = round2(tax || 0);
  const half = round2(whole / 2);
  return { cgst: half, sgst: round2(whole - half) };
}
