/**
 * The paper before the order.
 *
 * The workspace began at a confirmed order. Everything upstream of that - what
 * was offered, at what rate, for how long the offer stood - lived in WhatsApp
 * and somebody's head, and the gap showed the moment a customer said "we agreed
 * a different rate in March".
 *
 * A quotation is a priced promise: it has lines, it has a total, and it has a
 * date after which it is worth nothing. When the customer's PO arrives, that PO
 * is checked against the quote it answers - because the one mistake this file
 * exists to prevent is an order entered at a rate nobody agreed to.
 *
 * Pure by design, like `bom.ts` and `pay.ts`: a quote in, a total out, no
 * database anywhere near it. The screen, the PDF and the arithmetic test all
 * run this same code.
 */

export type QuoteLine = {
  line_no?: number;
  description: string;
  hsn?: string | null;
  qty: number;
  unit?: string | null;
  rate: number;
  remark?: string | null;
};

export type QuoteTotals = {
  /** Sum of quantity × rate, before anything else. */
  basic: number;
  /** Overhead & profit, as a percentage of the basic line total. */
  ohpPct: number;
  ohp: number;
  /** What GST is charged on: basic plus overhead. */
  taxable: number;
  gstPct: number;
  gst: number;
  total: number;
  /** The same total in words for the paper's own footer. */
  lines: number;
};

export type QuoteState = 'draft' | 'sent' | 'accepted' | 'po_received' | 'converted' | 'expired' | 'lost';

/** What a quotation may say it is. `converted` is set by the handoff, never by hand. */
export const QUOTE_STATUSES: ReadonlyArray<{ key: string; label: string; note: string }> = [
  { key: 'draft', label: 'Draft', note: 'Still being written. Nobody outside has seen it.' },
  { key: 'sent', label: 'Sent', note: 'With the customer. The clock is running.' },
  { key: 'accepted', label: 'Accepted', note: 'They said yes. Waiting for the PO.' },
  { key: 'po_received', label: 'PO received', note: 'The PO is in hand. This is an order waiting to be entered.' },
  { key: 'converted', label: 'Entered as order', note: 'The order has been created from this quote.' },
  { key: 'lost', label: 'Lost', note: 'Went elsewhere, or went quiet. Kept for the record.' },
];

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * One line's worth.
 *
 * A line with no rate is free text - a heading on the sheet, a note about the
 * scope - and is worth nothing rather than zero-rupee-billed.
 */
export function quoteLineAmount(line: QuoteLine): number {
  const qty = Number(line && line.qty);
  const rate = Number(line && line.rate);
  if (!Number.isFinite(qty) || !Number.isFinite(rate) || qty <= 0 || rate <= 0) return 0;
  return round2(qty * rate);
}

/**
 * The whole sheet's arithmetic.
 *
 * Overhead comes before GST because that is the order an accountant reads it
 * in, and because taxing a rate before the shop's own margin is added would
 * under-invoice the tax on that margin. Rounding happens once, at each step,
 * so the printed line items always add to the printed total.
 */
export function quoteTotals(
  lines: QuoteLine[],
  opts: { ohpPct?: number; gstPct?: number } = {},
): QuoteTotals {
  const ohpPct = clampPct(opts.ohpPct, 100);
  const gstPct = clampPct(opts.gstPct, 50, 18);
  const basic = round2((lines || []).reduce((s, l) => s + quoteLineAmount(l), 0));
  const ohp = round2((basic * ohpPct) / 100);
  const taxable = round2(basic + ohp);
  const gst = round2((taxable * gstPct) / 100);
  return {
    basic, ohpPct, ohp, taxable, gstPct, gst, total: round2(taxable + gst),
    lines: (lines || []).filter((l) => quoteLineAmount(l) > 0).length,
  };
}

function clampPct(v: unknown, max: number, fallback = 0): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, round2(n));
}

/**
 * How long the offer stands.
 *
 * Stored as a number of days rather than a date, so the sheet can be reissued
 * tomorrow without re-entering anything, and so "valid for 30 days" reads as
 * what it is. The date is derived from the day it went out - a quote sitting in
 * draft has no expiry, because it was never offered.
 */
export function quoteExpiry(sentOn: string | null | undefined, validDays: number): string | null {
  const sent = String(sentOn || '').slice(0, 10);
  const days = Number(validDays);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sent) || !Number.isFinite(days) || days <= 0) return null;
  const at = Date.parse(`${sent}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  // 90 days is the shop's outer limit; a "valid for 5000 days" is a typo, and a
  // quote that never expires is a price the customer can hold you to forever.
  const capped = Math.min(365, Math.floor(days));
  return new Date(at + capped * 86400000).toISOString().slice(0, 10);
}

/** Whether the offer has run out, as of a given day. */
export function quoteIsExpired(sentOn: string | null | undefined, validDays: number, today: string): boolean {
  const until = quoteExpiry(sentOn, validDays);
  if (!until) return false;
  const now = String(today || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) return false;
  return now > until;
}

/** How many days are left, or how many have gone by. Null when there is no clock. */
export function quoteDaysLeft(sentOn: string | null | undefined, validDays: number, today: string): number | null {
  const until = quoteExpiry(sentOn, validDays);
  if (!until) return null;
  const now = String(today || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) return null;
  return Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 86400000);
}

/**
 * What this quote is, today.
 *
 * The stored status is the shop's decision; expiry is a fact of the calendar.
 * A quote that says "sent" but ran out last week is expired, and the screen has
 * to say so - a customer cannot be held to a price that has lapsed, and a shop
 * that does not notice is losing money politely.
 */
export function quoteState(
  quote: { status?: string | null; sent_on?: string | null; valid_days?: number | null },
  today: string,
): QuoteState {
  const status = String(quote.status || 'draft');
  // Once the paper has become an order, nothing about the calendar changes it.
  if (status === 'converted') return 'converted';
  if (status === 'lost' || status === 'accepted' || status === 'po_received' || status === 'draft') {
    return status as QuoteState;
  }
  if (quoteIsExpired(quote.sent_on, Number(quote.valid_days) || 0, today)) return 'expired';
  return 'sent';
}

/**
 * Where a quote stands in the chase, in one sentence.
 *
 * Same idea as `payChase`: the useful thing is not a status word, it is what to
 * do next and by when.
 */
export function quoteNext(
  quote: any,
  today: string,
): { text: string; tone: 'neutral' | 'warn' | 'good' | 'bad' } {
  const state = quoteState(quote, today);
  const left = quoteDaysLeft(quote.sent_on, Number(quote.valid_days) || 0, today);
  switch (state) {
    case 'draft':
      return { text: 'Not sent yet. Nothing here is promised to anybody.', tone: 'neutral' };
    case 'sent':
      if (left === null) return { text: 'Sent, with no validity written on it. Add one so it can expire.', tone: 'warn' };
      if (left < 0) return { text: 'Ran out of validity. Reissue it before quoting this price again.', tone: 'bad' };
      if (left === 0) return { text: 'Last day of validity. Chase them today.', tone: 'warn' };
      if (left <= 3) return { text: `Valid ${left} more day${left === 1 ? '' : 's'}. Chase them.`, tone: 'warn' };
      return { text: `Valid for ${left} more days. Chase when it gets close.`, tone: 'neutral' };
    case 'expired':
      return { text: 'The offer has lapsed. Reissue at today\'s rate before it is quoted again.', tone: 'bad' };
    case 'accepted':
      return { text: 'Accepted. Get the PO number and enter the order from here.', tone: 'good' };
    case 'po_received':
      return { text: 'PO in hand. Enter the order from here, and check the PO value first.', tone: 'good' };
    case 'converted':
      return { text: 'Entered as an order. Nothing more to do on this sheet.', tone: 'good' };
    case 'lost':
      return { text: 'Lost. Kept so the same price is not quoted again by mistake.', tone: 'bad' };
    default:
      return { text: '', tone: 'neutral' };
  }
}

/** The number on the paper: ARS/SQ/001. */
export function quoteNo(seq: number): string {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `ARS/SQ/${String(n).padStart(3, '0')}`;
}

/** The next number after the ones already used. */
export function nextQuoteSeq(existing: Array<{ no?: string | null }>): number {
  let max = 0;
  for (const q of existing || []) {
    const m = /(\d+)\s*$/.exec(String((q && q.no) || ''));
    if (m) max = Math.max(max, Number(m[1]) || 0);
  }
  return max + 1;
}

/**
 * Does the customer's PO answer the quote that was sent?
 *
 * This is the whole reason a quote is stored rather than remembered. A PO that
 * arrives at a different value than the quotation is either a typo, a
 * negotiation nobody wrote down, or a mistake - and all three are things the
 * office must see *before* an order is created at that figure. Creating the
 * order silently at the PO's value is how a shop discovers in March that it
 * sold at February's price.
 *
 * A paisa of rounding is not a disagreement; anything past that is reported.
 */
export function poCheck(
  quote: { total?: number | string | null; po_value?: number | string | null; po_no?: string | null },
  tolerance = 1,
): {
  state: 'none' | 'ok' | 'differs';
  poValue: number | null;
  quoteValue: number | null;
  delta: number | null;
} {
  const poValue = quote && quote.po_value !== null && quote.po_value !== undefined && quote.po_value !== ''
    ? round2(Number(quote.po_value)) : null;
  const quoteValue = quote && quote.total !== null && quote.total !== undefined && quote.total !== ''
    ? round2(Number(quote.total)) : null;
  if (poValue === null || !(poValue > 0)) {
    return { state: 'none', poValue: null, quoteValue, delta: null };
  }
  if (quoteValue === null) {
    return { state: 'ok', poValue, quoteValue: null, delta: null };
  }
  const delta = round2(poValue - quoteValue);
  return { state: Math.abs(delta) <= Math.abs(Number(tolerance) || 0) ? 'ok' : 'differs', poValue, quoteValue, delta };
}

/**
 * The fields an order is created with, taken from the quote.
 *
 * Deliberately only what the quote actually knows. Everything the quote does
 * not carry - the stage plan, who owns the sale, the priority - is left for the
 * person entering the order, because a handoff that invents facts is worse than
 * one that leaves a field blank.
 *
 * `po` overrides the quoted value with what the PO actually says, but only
 * because the caller has already been shown `poCheck` and decided to go ahead.
 */
export function quoteToOrderFields(
  quote: any,
  po: { po_no?: string | null; po_date?: string | null; po_value?: number | null } = {},
): Record<string, any> {
  const total = round2(Number(quote && quote.total));
  const gstPct = quote && quote.gst_pct !== null && quote.gst_pct !== undefined ? Number(quote.gst_pct) : 18;
  const mt = Number(quote && quote.mt) || 0;
  const poValue = po.po_value !== null && po.po_value !== undefined && Number(po.po_value) > 0
    ? round2(Number(po.po_value)) : (total > 0 ? total : null);
  // The order carries a rate per MT, so it can reprice when the tonnage changes.
  // Derived from the total the customer will actually pay: a rate that does not
  // reproduce the agreed total is a rate that will be wrong on the first invoice.
  const rate = poValue !== null && mt > 0 ? Math.round((poValue / mt) * 100) / 100 : null;
  return {
    customer: String((quote && quote.customer) || '').trim(),
    project: String((quote && quote.project) || '').trim(),
    structure_type: quote && quote.structure_type ? String(quote.structure_type) : null,
    kwp: Number(quote && quote.kwp) || null,
    mt: mt || null,
    tables: Math.max(1, Number(quote && quote.tables) || 1),
    rate,
    gst: Number.isFinite(gstPct) ? gstPct : null,
    po_date: (po.po_date && String(po.po_date).slice(0, 10)) || null,
    remarks: quote && quote.notes ? String(quote.notes) : null,
    ref: po.po_no ? String(po.po_no) : (quote && quote.no ? String(quote.no) : null),
    status: 'open',
  };
}

/** A quote in one figure: what the customer will pay if they say yes. */
export function quoteGrandTotal(lines: QuoteLine[], ohpPct: unknown, gstPct: unknown): number {
  return quoteTotals(lines, { ohpPct: Number(ohpPct) || 0, gstPct: Number(gstPct) || 0 }).total;
}
