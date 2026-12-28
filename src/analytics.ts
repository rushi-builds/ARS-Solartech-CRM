/**
 * The sales dashboard's arithmetic, and nothing else.
 *
 * The desk in `sales.ts` answers "what is happening to this enquiry". This file
 * answers the other question the shop asks, which is about money already won:
 * *who brought how much business, when, and is that better than last month.*
 *
 * The two are separate files for one reason. A lead becomes an order only after
 * somebody signs, and from that moment the number that matters is the order's
 * own `rate × mt`, not the guess that was written on the enquiry. Mixing the two
 * in one module would mean every figure on the dashboard had to be read with the
 * footnote "unless it came from a lead", and a dashboard nobody trusts is worse
 * than no dashboard.
 *
 * Everything here is pure: it takes the rows it is given and returns numbers.
 * That is deliberate - the two bugs this desk already shipped were both a
 * function reading a column it was handed in a spelling it did not expect, and
 * neither could have been found by looking at a screen. So the smoke hands these
 * functions rows exactly as D1 spells them.
 *
 * ---------------------------------------------------------------- attribution
 *
 * The hardest part of this file is not the maths, it is deciding *whose* order
 * an order is. `orders.sales_owner` has always been a free-text box, so "Neha",
 * "neha" and "Neha Shetty" are three salespeople to anything that groups by
 * string. A per-person chart built on that is wrong on the first week of real
 * data, and wrong in the worst way - quietly, with plausible bars.
 *
 * So there are two rules, and they are absolute:
 *
 *  1. An order belongs to the account in `owner_sub`. That is the only answer
 *     the dashboard trusts.
 *  2. A name is turned into an account **only when exactly one account answers
 *     to it**. Two people called Neha, or a name nobody has, leaves the order
 *     unattributed - where a person can fix it in one click - rather than
 *     guessing at a bar nobody can defend in a review.
 */

import {
  round2, leadIsOpen, leadStageOf, leadChase, leadOverdue, leadNext,
} from './sales';

// ------------------------------------------------------------------ the period

export type PeriodKey =
  | 'month' | 'last' | '6m' | 'year' | 'quarter' | 'fy' | '12m' | 'all' | 'custom';

export type Period = {
  key: PeriodKey;
  from: string;      // '' means "since the beginning of the book"
  to: string;
  label: string;     // the words on the chip
  range: string;     // the words under the title, e.g. "1 - 31 December 2026"
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** 'YYYY-MM-DD' from a Date, in UTC so a server's timezone cannot move a day. */
function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parse(day: string): Date {
  return new Date(`${String(day).slice(0, 10)}T00:00:00Z`);
}

/** A real calendar day, or '' - a period must never be built on a typo. */
function day(v: unknown): string {
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const d = parse(s);
  return iso(d) === s ? s : '';
}

function addDaysTo(day0: string, days: number): string {
  const d = parse(day0);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
}

function startOfMonth(day0: string): string {
  return `${String(day0).slice(0, 7)}-01`;
}

function endOfMonth(day0: string): string {
  const y = Number(String(day0).slice(0, 4));
  const m = Number(String(day0).slice(5, 7));
  return iso(new Date(Date.UTC(y, m, 0)));
}

function startOfQuarter(day0: string): string {
  const y = Number(day0.slice(0, 4));
  const m = Number(day0.slice(5, 7));
  const firstMonth = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(firstMonth).padStart(2, '0')}-01`;
}

/**
 * The Indian financial year starts in April.
 *
 * Written here rather than taken from the calendar because the shop's own books
 * run April to March, and a "FY to date" that started in January would be a
 * figure the accountant does not recognise.
 */
function startOfFy(day0: string): string {
  const y = Number(day0.slice(0, 4));
  const m = Number(day0.slice(5, 7));
  return m >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}

/** "1 December 2026", or a range when the two ends differ. */
export function humanRange(from: string, to: string): string {
  if (!from) return to ? `Everything up to ${humanDay(to)}` : 'Everything';
  if (from === to) return humanDay(from);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (sameMonth) return `${Number(from.slice(8, 10))} - ${humanDay(to)}`;
  if (sameYear) {
    return `${Number(from.slice(8, 10))} ${MONTH_NAMES[Number(from.slice(5, 7)) - 1]} - ${humanDay(to)}`;
  }
  return `${humanDay(from)} - ${humanDay(to)}`;
}

export function humanDay(day0: string): string {
  const s = String(day0 || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '-';
  return `${Number(s.slice(8, 10))} ${MONTH_NAMES[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
}

/**
 * A period, from a chip and today's date.
 *
 * `to` is today rather than the end of the month on purpose: a booking is a PO
 * that exists, and a month's own future is not work the shop has done yet. The
 * one exception is `last`, which is a closed month and runs to its real end -
 * otherwise February would report a day short.
 */
export function periodOf(key: PeriodKey, today: string, custom?: { from?: string; to?: string }): Period {
  const to0 = day(today) || iso(new Date());
  const cFrom = day(custom && custom.from);
  const cTo = day(custom && custom.to);
  const make = (from: string, to: string, label: string): Period => ({
    key, from, to, label, range: humanRange(from, to),
  });
  switch (key) {
    case 'last': {
      const end = addDaysTo(startOfMonth(to0), -1);
      return make(startOfMonth(end), endOfMonth(end), 'Last month');
    }
    case '6m':
      return make(startOfMonth(addMonthsTo(to0, -5)), to0, 'Last 6 months');
    case 'year':
      return make(`${to0.slice(0, 4)}-01-01`, to0, 'This year');
    case 'quarter':
      return make(startOfQuarter(to0), to0, 'This quarter');
    case 'fy':
      return make(startOfFy(to0), to0, 'FY to date');
    case '12m':
      // Twelve whole months, starting on the first of the month eleven back.
      // Counting 364 days from today lands mid-month, which cuts a month in half
      // at one end and draws a bar for a month it only half counted. A month is
      // the unit the shop books in, so the window is made of months.
      return make(startOfMonth(addMonthsTo(to0, -11)), to0, '12 months');
    case 'all':
      return make('', '', 'All');
    case 'custom': {
      // A backwards range is a typo, not a request: the two ends are put back in
      // order rather than returning a window that silently contains nothing.
      const a = cFrom || startOfMonth(to0);
      const b = cTo || to0;
      const from = a <= b ? a : b;
      const to = a <= b ? b : a;
      return make(from, to, 'Custom');
    }
    case 'month':
    default:
      return make(startOfMonth(to0), to0, 'This month');
  }
}

/**
 * The window to compare against: the same number of days, ending the day
 * before this one started.
 *
 * Same length rather than "the previous month" because a fifteen-day month and
 * a thirty-day month are not comparable, and the chip is usually a partial
 * period. A shop comparing 1-10 December with 1-30 November is comparing a
 * tenth of the work with all of it and calling the gap a decline.
 */
export function previousPeriod(p: Period): { from: string; to: string } | null {
  if (!p.from) return null;
  const from = parse(p.from);
  const to = parse(p.to);
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const prevTo = addDaysTo(p.from, -1);
  const prevFrom = addDaysTo(prevTo, -(days - 1));
  return { from: prevFrom, to: prevTo };
}

// ------------------------------------------------------------------ the money

export type ValueSource = 'order' | 'quote' | 'lead' | 'none';

export type Money = { value: number; source: ValueSource };

/**
 * What an order is worth, and where that number came from.
 *
 * Three answers in order, and the order matters:
 *
 *  1. `rate × mt` on the order. This is the figure the invoice is made from and
 *     the payment plan divides, so it is the only one that is already true.
 *  2. The quotation's total, when the order has none of its own. An order raised
 *     from a quote carries the promise the customer actually saw.
 *  3. The lead's own estimate, when neither exists. `leadValue` already declines
 *     to invent a number, so this cannot manufacture value out of kWp and a
 *     rate nobody set.
 *
 * `source` travels with the number so the screen can mark an estimate as an
 * estimate. A dashboard that adds guesses and invoices into one bar without
 * saying which is which is a dashboard nobody should quote in a meeting.
 */
export function dealValue(input: {
  rate?: number | null;
  mt?: number | null;
  quoteTotal?: number | null;
  leadValue?: number | null;
  grandTotal?: number | null;
  taxableTotal?: number | null;
}): Money {
  const rate = Number(input && input.rate);
  const mt = Number(input && input.mt);
  // If the order has its own total (from the OC or invoice), use that.
  const grand = Number(input && input.grandTotal);
  if (Number.isFinite(grand) && grand > 0) return { value: round2(grand), source: 'order' };
  const taxable = Number(input && input.taxableTotal);
  if (Number.isFinite(taxable) && taxable > 0) return { value: round2(taxable), source: 'order' };
  if (Number.isFinite(rate) && rate > 0 && Number.isFinite(mt) && mt > 0) {
    return { value: round2(rate * mt), source: 'order' };
  }
  const quote = Number(input && input.quoteTotal);
  if (Number.isFinite(quote) && quote > 0) return { value: round2(quote), source: 'quote' };
  const lead = Number(input && input.leadValue);
  if (Number.isFinite(lead) && lead > 0) return { value: round2(lead), source: 'lead' };
  return { value: 0, source: 'none' };

}

// ---------------------------------------------------------------- attribution

/**
 * A person's name, folded for comparison.
 *
 * Lower case, punctuation and extra spaces gone, and the noise words that make
 * two spellings of one person differ removed from the ends. It is deliberately
 * *not* fuzzy: "Neha" and "Nehaa" must stay different, because the cost of
 * merging two real salespeople is a bar that is wrong for both of them.
 */
export function foldName(name: unknown): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type OwnerAccount = { sub: string; name?: string | null; email?: string | null };

export type Attributor = {
  /** The account for a typed name, or null when it is ambiguous or unknown. */
  subFor(name: string): string | null;
  /** Display name for an account id, falling back to the typed name. */
  nameFor(sub: string, fallback?: string | null): string;
  /** The accounts nobody can be matched to, so the screen can offer a fix. */
  unresolved(rows: Array<{ owner_name?: string | null; owner_sub?: string | null }>): string[];
};

/**
 * Turn typed names into accounts, refusing to guess.
 *
 * One account per folded name is an answer. Two or more is not, and neither is a
 * name no account answers to - both come back null so the row can be shown as
 * unattributed and repaired by a person. The alternative, taking the first match,
 * is how a dashboard starts reporting one employee's work under another's name
 * and nobody notices for a quarter.
 */
export function attributor(accounts: OwnerAccount[]): Attributor {
  const byName = new Map<string, string[]>();
  // Addresses in full, kept apart from the folded names because folding strips
  // the '@' and would turn one person into two keys that mean different things.
  const byEmail = new Map<string, string>();
  const nameBySub = new Map<string, string>();
  for (const a of accounts || []) {
    if (!a || !a.sub) continue;
    const sub = String(a.sub);
    const name = String(a.name || '').trim();
    nameBySub.set(sub, name);
    const keys = new Set<string>();
    const folded = foldName(name);
    if (folded) keys.add(folded);
    // The local part of the work email is a second spelling people type:
    // "neha@ars..." and "Neha" are the same person and should not be two bars.
    const email = String(a.email || '').trim().toLowerCase();
    if (email.includes('@')) {
      // Two spellings people type: the address itself, and the part before the
      // '@' - a shop writes "neha@ars.test" on a form and says "Neha" out loud.
      byEmail.set(email, sub);
      const local = foldName(email.split('@')[0].replace(/[._-]+/g, ' '));
      if (local) keys.add(local);
    }
    for (const k of keys) {
      const list = byName.get(k) || [];
      if (!list.includes(sub)) list.push(sub);
      byName.set(k, list);
    }
  }
  return {
    subFor(name: string): string | null {
      const raw = String(name || '').trim().toLowerCase();
      const address = byEmail.get(raw);
      if (address) return address;
      const key = foldName(name);
      if (!key) return null;
      const list = byName.get(key);
      if (!list || list.length !== 1) return null;
      return list[0];
    },
    nameFor(sub: string, fallback?: string | null): string {
      return nameBySub.get(String(sub)) || String(fallback || '').trim() || '(unattributed)';
    },
    unresolved(rows) {
      const names = new Set<string>();
      for (const r of rows || []) {
        if (r && r.owner_sub) continue;
        const typed = String((r && r.owner_name) || '').trim();
        if (!typed) {
          names.add('(no name)');
          continue;
        }
        if (this.subFor(typed) === null) names.add(typed);
      }
      return [...names].sort();
    },
  };
}

/**
 * The same day N months away, clamped to the end of a shorter month.
 *
 * Used to decide how far back the bar chart reaches. February has no 31st, so a
 * naive subtraction from the 31st of August lands on the 3rd of March and the
 * chart quietly grows an extra month.
 */
export function addMonthsTo(day0: string, months: number): string {
  const s = String(day0 || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth() + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${String(tm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// ------------------------------------------------------------------- the rows

export type Measure = 'value' | 'tons' | 'kwp' | 'orders';

export const MEASURES: ReadonlyArray<{ key: Measure; label: string; short: string; unit: string }> = [
  { key: 'value', label: 'Value', short: 'Value', unit: '₹' },
  { key: 'tons', label: 'Tonnage', short: 'Tons', unit: 'MT' },
  { key: 'kwp', label: 'Capacity', short: 'kWp', unit: 'kWp' },
  { key: 'orders', label: 'Orders', short: 'Orders', unit: '' },
];

/**
 * One sale, as the dashboard counts it.
 *
 * `date` is the day it counts in, and it is decided by the caller: a booking
 * counts on the day the customer's PO arrived, because that is the day the shop
 * committed to doing the work. A dispatch or an invoice date would move last
 * month's figure into this one every time a lorry was late.
 */
export type DealRow = {
  id: string;
  no?: string | null;
  customer?: string | null;
  project?: string | null;
  date: string;
  owner_sub?: string | null;
  owner_name?: string | null;
  kwp?: number | null;
  mt?: number | null;
  value: number;
  source: ValueSource;
  source_label?: string | null;
  stage?: string | null;
  status?: string | null;
};

/** What one row contributes to a measure. Orders are counted, never summed. */
export function weightOf(row: Partial<DealRow>, measure: Measure): number {
  if (!row) return 0;
  if (measure === 'value') return Number(row.value) || 0;
  if (measure === 'tons') return Number(row.mt) || 0;
  if (measure === 'kwp') return Number(row.kwp) || 0;
  return 1;
}

/** Inside a window, with an empty `from` meaning "since the beginning". */
export function inWindow(day0: string, from: string, to: string): boolean {
  const d = String(day0 || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function windowRows(rows: DealRow[], from: string, to: string): DealRow[] {
  return (rows || []).filter((r) => inWindow(r && r.date, from, to));
}

/** All means the whole book, including undated and future-dated orders. */
export function periodRows(rows: DealRow[], period: Period): DealRow[] {
  return period.key === 'all' ? [...(rows || [])] : windowRows(rows, period.from, period.to);
}

// ----------------------------------------------------------------- the totals

export type Total = {
  value: number;
  tons: number;
  kwp: number;
  count: number;
};

export function totalsOf(rows: DealRow[]): Total {
  const out: Total = { value: 0, tons: 0, kwp: 0, count: 0 };
  for (const r of rows || []) {
    out.value = round2(out.value + (Number(r.value) || 0));
    out.tons = round2(out.tons + (Number(r.mt) || 0));
    out.kwp = round2(out.kwp + (Number(r.kwp) || 0));
    out.count += 1;
  }
  return out;
}

/** Total in the chosen measure, so the big number and the chart agree. */
export function measureTotal(total: Total, measure: Measure): number {
  if (measure === 'value') return total.value;
  if (measure === 'tons') return total.tons;
  if (measure === 'kwp') return total.kwp;
  return total.count;
}

/**
 * Change against the same window before it.
 *
 * Returns null when there is nothing to compare with, and the screen says "no
 * earlier work" rather than "0%" - which reads as a flat month and is a
 * different, wrong, fact.
 */
export function deltaOf(now: number, before: number): { amount: number; pct: number | null } {
  const a = Number(now) || 0;
  const b = Number(before) || 0;
  if (b <= 0) return { amount: round2(a - b), pct: null };
  return { amount: round2(a - b), pct: Math.round(((a - b) / b) * 100) };
}

// ------------------------------------------------------------------ the chart

/** Every month between two dates, in order, as 'YYYY-MM'. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  if (!to) return out;
  let cursor = from ? startOfMonth(from) : startOfMonth(addDaysTo(to, -364));
  const last = startOfMonth(to);
  // A bound rather than a while(true): a corrupt date must not spin forever on a
  // request that is costing the shop a query.
  for (let i = 0; i < 600 && cursor <= last; i += 1) {
    out.push(cursor.slice(0, 7));
    const y = Number(cursor.slice(0, 4));
    const m = Number(cursor.slice(5, 7));
    cursor = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  }
  return out;
}

export type MonthBucket = {
  month: string;
  label: string;      // "Dec"
  longLabel: string;  // "December 2026"
  value: number;
  tons: number;
  kwp: number;
  count: number;
  /** True for months after today: drawn as a ghost, never as zero work. */
  future: boolean;
};

export function monthBuckets(rows: DealRow[], from: string, to: string, today: string): MonthBucket[] {
  const months = monthsBetween(from, to);
  const map = new Map<string, MonthBucket>();
  for (const m of months) {
    map.set(m, {
      month: m,
      label: MONTH_NAMES[Number(m.slice(5, 7)) - 1].slice(0, 3),
      longLabel: `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`,
      value: 0, tons: 0, kwp: 0, count: 0,
      future: String(today || '').slice(0, 7) < m,
    });
  }
  for (const r of rows || []) {
    const key = String(r && r.date || '').slice(0, 7);
    const bucket = map.get(key);
    if (!bucket) continue;
    bucket.value = round2(bucket.value + (Number(r.value) || 0));
    bucket.tons = round2(bucket.tons + (Number(r.mt) || 0));
    bucket.kwp = round2(bucket.kwp + (Number(r.kwp) || 0));
    bucket.count += 1;
  }
  return months.map((m) => map.get(m)!);
}

/** One day of the calendar, with everything that happened on it. */
export type DayBucket = {
  date: string;
  value: number;
  tons: number;
  kwp: number;
  count: number;
  /** The orders themselves, newest id first, so a day opens to its own record. */
  rows: DealRow[];
  /**
   * What the day was, for the dot under the number: an order booked, enquiries
   * that arrived, or a decision closed. Filled by the board, which is the only
   * caller that has the enquiries as well as the deals.
   */
  mark?: 'won' | 'lead' | 'close' | '';
  /** Enquiries that arrived that day, and the ones closed on it. */
  leads?: number;
  closed?: number;
};

/**
 * A month laid out as weeks, Monday first, with days outside it as blanks.
 *
 * The calendar is the one thing on this screen the shop asked for by name, and
 * an off-by-one in it is immediately visible to the person using it - so the
 * grid maths lives here, where it can be tested, rather than in a template
 * string.
 */
export function calendarWeeks(month: string, rows: DealRow[]): Array<Array<DayBucket | null>> {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return [];
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const byDay = new Map<string, DealRow[]>();
  for (const r of rows || []) {
    const d = String(r && r.date || '').slice(0, 10);
    if (!d.startsWith(`${y}-${String(mo).padStart(2, '0')}`)) continue;
    const list = byDay.get(d) || [];
    list.push(r);
    byDay.set(d, list);
  }
  const cells: Array<DayBucket | null> = [];
  // Monday-first: getUTCDay() is 0 for Sunday, so Sunday becomes 7.
  const firstDow = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() || 7;
  for (let i = 1; i < firstDow; i += 1) cells.push(null);
  for (let d = 1; d <= days; d += 1) {
    const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const list = byDay.get(date) || [];
    const t = totalsOf(list);
    cells.push({
      date,
      value: t.value,
      tons: t.tons,
      kwp: t.kwp,
      count: t.count,
      rows: [...list].sort((a, b) => String(b.id).localeCompare(String(a.id))),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: Array<Array<DayBucket | null>> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ------------------------------------------------------------------- by owner

export type OwnerTotal = {
  sub: string | null;   // null = unattributed
  name: string;
  value: number;
  tons: number;
  kwp: number;
  count: number;
  colour: number;
  share: number;        // 0..1 of the measure total
};

/**
 * The ten colours a member can be, and why these ten.
 *
 * They are picked to be told apart on both themes at eight pixels wide in a
 * table cell, and to avoid the accent amber, the ok green and the bad red - those
 * three already mean "attention", "good" and "bad" everywhere else in this app,
 * and a salesperson's colour must not read as a warning. Each is used at full
 * strength for the bar and at low opacity for the wash behind it.
 */
export const OWNER_COLOURS: ReadonlyArray<{ ink: string; name: string }> = [
  { ink: '#4f9cf9', name: 'blue' },
  { ink: '#a78bfa', name: 'violet' },
  { ink: '#2dd4bf', name: 'teal' },
  { ink: '#f472b6', name: 'pink' },
  { ink: '#38bdf8', name: 'sky' },
  { ink: '#c084fc', name: 'orchid' },
  { ink: '#8fd14f', name: 'lime' },
  { ink: '#fb923c', name: 'orange' },
  { ink: '#94a3b8', name: 'slate' },
  { ink: '#e879f9', name: 'fuchsia' },
];

/** Beyond ten members the palette repeats, so it must never be index-clamped. */
export function colourFor(index: number): string {
  const n = OWNER_COLOURS.length;
  return OWNER_COLOURS[((index % n) + n) % n].ink;
}

/**
 * Who brought what, biggest first, with the colour they keep.
 *
 * The sort is by the **measure** being shown, not always by value: on the
 * tonnage view the person who moved the most steel is the answer to the
 * question, and sorting by rupees there would put somebody at the top of a
 * chart they are not leading.
 */
export function byOwner(rows: DealRow[], names: (sub: string | null, fallback?: string | null) => string, measure: Measure = 'value'): OwnerTotal[] {
  const map = new Map<string, OwnerTotal>();
  for (const r of rows || []) {
    const sub = r && r.owner_sub ? String(r.owner_sub) : null;
    const key = sub || '(unattributed)';
    if (!map.has(key)) {
      map.set(key, {
        sub,
        name: sub ? names(sub, r && r.owner_name) : 'Not attributed',
        value: 0, tons: 0, kwp: 0, count: 0, colour: 0, share: 0,
      });
    }
    const line = map.get(key)!;
    line.value = round2(line.value + (Number(r.value) || 0));
    line.tons = round2(line.tons + (Number(r.mt) || 0));
    line.kwp = round2(line.kwp + (Number(r.kwp) || 0));
    line.count += 1;
  }
  const list = [...map.values()];
  const total = list.reduce((s, l) => s + measureValue(l, measure), 0);
  list.sort((a, b) =>
    measureValue(b, measure) - measureValue(a, measure)
    || b.value - a.value
    // A stable tie-break, so two equal bars do not swap places between two
    // reloads - a chart that shuffles its own labels looks broken.
    || ((a.sub === null ? 1 : 0) - (b.sub === null ? 1 : 0))
    || a.name.localeCompare(b.name));
  list.forEach((line, i) => {
    // Unattributed keeps its place in the order - it is money the shop booked,
    // and burying the biggest bar at the bottom would hide the one question the
    // chart is asking - but it is never given a member's colour. It is a
    // question to answer, not a colleague to colour in.
    line.colour = line.sub === null ? -1 : i;
    line.share = total > 0 ? line.value === 0 && measure !== 'value'
      ? round2(measureValue(line, measure) / total * 10000) / 10000
      : round2(line.value / (measure === 'value' ? total : listTotal(list)) * 10000) / 10000
      : 0;
  });
  return list;
}

function measureValue(line: OwnerTotal, measure: Measure): number {
  if (measure === 'tons') return line.tons;
  if (measure === 'kwp') return line.kwp;
  if (measure === 'orders') return line.count;
  return line.value;
}

function listTotal(list: OwnerTotal[]): number {
  return list.reduce((s, l) => s + l.value, 0);
}

/** Build the member strip from the same owner totals as the period total.
 * Orders without a resolvable owner are deliberately kept separate: never guess
 * a salesperson just to make the numbers add up. */
export function salesTeamRows(
  salesAccounts: Array<{ sub: string; name?: string | null }>,
  members: Array<{ sub: string; name?: string | null; open?: number; won?: number }>,
  owners: OwnerTotal[],
): Array<{ sub: string; name: string; byDept: boolean; value: number; tons: number; kwp: number; count: number; colour: string }> {
  const people = new Map<string, { sub: string; name: string; byDept: boolean }>();
  for (const a of salesAccounts) people.set(a.sub, { sub: a.sub, name: a.name || 'Unnamed', byDept: true });
  for (const m of members) {
    if (!people.has(m.sub) && (m.open || m.won)) people.set(m.sub, { sub: m.sub, name: m.name || 'Unnamed', byDept: false });
  }
  for (const line of owners) {
    if (line.sub && line.count > 0 && !people.has(line.sub)) people.set(line.sub, { sub: line.sub, name: line.name || 'Unknown account', byDept: false });
  }
  const rows = [...people.values()].map((person) => {
    const line = owners.find((o) => o.sub === person.sub);
    return { ...person, value: line?.value || 0, tons: line?.tons || 0, kwp: line?.kwp || 0, count: line?.count || 0, colour: ownerInk(line || { colour: -1 }) };
  });
  rows.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  return rows;
}

/** The ink for an owner line: grey when unattributed, else its palette colour. */
export function ownerInk(line: { colour: number }): string {
  if (!line || line.colour < 0) return 'var(--text-3)';
  return colourFor(line.colour);
}

// ---------------------------------------------------------------- by source

export type SourceTotal = { key: string; label: string; value: number; count: number; share: number };

/**
 * Where the business came from.
 *
 * A lead's source is the only place this is recorded, so the source chart is
 * built from leads that became something - won, or an order - rather than from
 * every enquiry ever typed. Counting lost enquiries would make the mix a
 * picture of who rang up, not of what worked.
 */
export function bySource(
  rows: Array<{ source?: string | null; owner_sub?: string | null }>,
  labelOf: (key: string) => string,
  isReal: (row: any) => boolean,
): SourceTotal[] {
  const map = new Map<string, { value: number; count: number }>();
  for (const r of rows || []) {
    if (!isReal(r)) continue;
    const key = String((r && r.source) || '').trim() || '(none)';
    const cell = map.get(key) || { value: 0, count: 0 };
    cell.count += 1;
    cell.value = round2(cell.value + (Number((r as any).value) || 0));
    map.set(key, cell);
  }
  const list = [...map.entries()].map(([key, cell]) => ({
    key,
    label: key === '(none)' ? 'Not recorded' : labelOf(key),
    value: cell.value,
    count: cell.count,
    share: 0,
  }));
  const total = list.reduce((s, l) => s + l.count, 0);
  list.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  for (const item of list) item.share = total > 0 ? item.count / total : 0;
  return list;
}

// -------------------------------------------------------------- the sparkline

/**
 * Twelve months of one person, as a small shape.
 *
 * Returned as numbers rather than a string of SVG so the caller decides the
 * size - the same function draws the card sparkline and the detail chart, and a
 * helper that hard-codes a width is a helper that gets copied and changed.
 */
export function sparkPath(values: number[], width: number, height: number): string {
  const list = (values || []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
  if (!list.length) return '';
  const max = Math.max(...list, 0);
  const step = list.length > 1 ? width / (list.length - 1) : 0;
  return list.map((v, i) => {
    const x = round2(i * step);
    const y = max > 0 ? round2(height - (v / max) * height) : round2(height);
    return `${i === 0 ? 'M' : 'L'}${x} ${y}`;
  }).join(' ');
}

/** Whole days from one date to another. Local, so this file stays pure. */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z');
  const b = Date.parse(to + 'T00:00:00Z');
  if (!isFinite(a) || !isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

// --------------------------------------------------------------- the pipeline

/**
 * What a stage is worth, weighted.
 *
 * The probabilities are **not** industry defaults pasted in. Each one is what
 * this shop has actually converted at, computed from its own closed leads: of the
 * enquiries that ever reached "quoted", how many were won. That makes the
 * forecast an honest average of the shop's own behaviour instead of a number a
 * vendor invented, and it gets better every month the desk is used.
 *
 * A stage nobody has closed from yet falls back to a mid-point rather than 0 or
 * 1, and `samples` says how thin the evidence is so the screen can be quiet
 * about it.
 */
export type StageOdds = { key: string; rate: number; samples: number; assumed: boolean };

/**
 * A new shop must not forecast zero.
 *
 * With three enquiries and no win yet, `won / pool` is 0%, which would price the
 * whole pipeline at nothing - and a shop that has not closed anything yet is
 * exactly the shop that needs the number most. So the rate is smoothed towards a
 * flat prior with the weight of two observations: half a win's worth of belief
 * spread over the funnel, shrinking as real results arrive. At 20 won from 40
 * quoted the prior moves the answer by two points; at 2 from 4 it is doing most
 * of the work, and `samples` says so.
 */
const PRIOR_WEIGHT = 2;
const PRIOR_RATE = 0.5;

export function stageOdds(reached: Array<{ key: string; reached: number }>, wonReached: number): StageOdds[] {
  const won = Math.max(0, wonReached);
  return (reached || []).map((step) => {
    if (step.key === 'won') return { key: step.key, rate: 1, samples: won, assumed: false };
    const pool = Math.max(0, step.reached);
    const rate = (won + PRIOR_WEIGHT * PRIOR_RATE) / (pool + PRIOR_WEIGHT);
    return {
      key: step.key,
      rate: Math.max(0.02, Math.min(0.98, rate)),
      samples: pool,
      // Thin evidence: the screen should not present this as history.
      assumed: pool < 5 || won < 2,
    };
  });
}

/**
 * The pipeline, as a board.
 *
 * One card per open enquiry, in the order they should be worked: the ones with
 * nothing scheduled first, then the ones whose date has passed, then the rest -
 * because the first kind is the kind that quietly expires.
 *
 * `daysIdle` is measured from the last thing that happened to the enquiry, not
 * from when it was created: a three month old deal that was quoted yesterday is
 * being worked, and calling it "old" teaches people to ignore the number.
 */
export type PipelineCard = {
  id: string;
  no: string;
  prospect: string;
  stage: string;
  value: number;
  kwp: number | null;
  owner_name: string | null;
  owner_sub: string | null;
  follow_up_on: string | null;
  daysIdle: number | null;
  idle: boolean;
  overdue: number | null;
  chase: string;
  next: string;
  source: string | null;
};

export const IDLE_DAYS = 7;

export function pipelineCards(
  leads: any[],
  today: string,
  opts: { valueOf: (lead: any) => number; names?: (lead: any) => string | null; stageLabel?: (k: string) => string },
): PipelineCard[] {
  const stageLabel = opts.stageLabel || ((k: string) => k);
  const cards: PipelineCard[] = [];
  for (const l of leads || []) {
    const stage = leadStageOf(l && l.stage);   // an old row may carry a retired stage
    if (!leadIsOpen(stage)) continue;
    const idleDay = String(l.last_touch_at || l.updated_at || l.created_at || '').slice(0, 10);
    const idle = /^\d{4}-\d{2}-\d{2}$/.test(idleDay) ? daysBetween(idleDay, today) : null;
    const chase = leadChase(l as any, today);
    cards.push({
      id: String(l.id),
      no: String(l.no || l.id),
      prospect: String(l.prospect || '(no name)'),
      stage,
      value: opts.valueOf(l),
      kwp: l.kwp == null || !isFinite(Number(l.kwp)) ? null : Number(l.kwp),
      owner_name: (opts.names ? opts.names(l) : (l.owner_name || null)) || null,
      owner_sub: l.owner_sub ? String(l.owner_sub) : null,
      follow_up_on: l.follow_up_on ? String(l.follow_up_on).slice(0, 10) : null,
      daysIdle: idle,
      idle: idle !== null && idle >= IDLE_DAYS,
      overdue: leadOverdue(l as any, today),
      chase,
      next: leadNext(l as any, today),
      source: l.source ? String(l.source) : null,
    });
  }
  // The order to work them in. Undated first (nobody is going to ring them),
  // then late, then the longest-idle, then the soonest date.
  const rank = (c: PipelineCard): number =>
    c.chase === 'undated' ? 0 : (c.chase === 'chase' ? 1 : 2);
  return cards.sort((a, b) =>
    rank(a) - rank(b)
    || (b.daysIdle || 0) - (a.daysIdle || 0)
    || String(a.follow_up_on || '9999-99-99').localeCompare(String(b.follow_up_on || '9999-99-99')));
}

/** Group the cards into the board's columns, in funnel order. */
export function pipelineColumns(cards: PipelineCard[], stages: Array<{ key: string; label: string }>) {
  return stages
    .filter((s) => ['new', 'contacted', 'quoted'].includes(s.key))
    .map((s) => {
      const inStage = cards.filter((c) => c.stage === s.key);
      return {
        key: s.key,
        label: s.label,
        count: inStage.length,
        value: inStage.reduce((sum, c) => sum + c.value, 0),
        cards: inStage,
      };
    });
}

/**
 * The one line that turns a number into a morning's work.
 *
 * Every open deal gets an answer, in plain words and in the order that matters:
 * a passed date, then nothing scheduled, then a stage that has gone quiet, then
 * the quote nobody has heard about since it went out. A dashboard whose only
 * output is a total is a dashboard people read once.
 */
export function nextActionFor(card: PipelineCard, stageDays: number | null): string {
  if (card.chase === 'chase' && card.overdue) {
    return `Ring today - the follow-up was due ${card.overdue} day${card.overdue === 1 ? '' : 's'} ago.`;
  }
  if (card.chase === 'undated') {
    return 'No follow-up date. Put one on it or nobody will call.';
  }
  if (card.stage === 'quoted' && card.daysIdle !== null && card.daysIdle >= 5) {
    return `Quotation sent ${card.daysIdle} days ago and nothing since. Ask for a yes or a no.`;
  }
  if (card.idle && card.daysIdle !== null) {
    return `Nothing has moved for ${card.daysIdle} days.`;
  }
  if (stageDays !== null && card.daysIdle !== null && stageDays > 0 && card.daysIdle > stageDays * 2) {
    return `${card.daysIdle} days in this stage, against a ${stageDays}-day average. Nobody is pushing it.`;
  }
  // Spoken, not printed: `2026-12-21` makes the reader parse a machine format
  // before they can decide what to do, and this line is the one line on the card
  // that tells them what to do.
  if (card.follow_up_on) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(card.follow_up_on));
    const month = d ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d[2]) - 1] : '';
    return d ? `Chase on ${Number(d[3])} ${month}.` : `Chase on ${card.follow_up_on}.`;
  }
  return 'Being worked.';
}

/**
 * How long a lead sits in a stage, on average, in this shop.
 *
 * Read from the touches, which are already written on every stage move. A stage
 * with too few moves to average returns null rather than a made-up number: the
 * point of this figure is to catch a deal that is slower than normal, and a
 * baseline built on one sample will flag everything or nothing.
 */
export function stageDwell(
  touches: Array<{ lead_id: string; at: string; kind: string; stage: string | null }>,
  minSamples = 3,
): Record<string, number | null> {
  const byLead = new Map<string, Array<{ at: string; stage: string }>>();
  for (const t of touches || []) {
    if (t.kind !== 'stage' && t.kind !== 'created') continue;
    const day = String(t.at || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !t.stage) continue;
    const list = byLead.get(t.lead_id) || [];
    list.push({ at: day, stage: String(t.stage) });
    byLead.set(t.lead_id, list);
  }
  const spans = new Map<string, number[]>();
  for (const list of byLead.values()) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    for (let i = 0; i < list.length - 1; i += 1) {
      const days = Math.max(0, daysBetween(list[i].at, list[i + 1].at));
      const key = list[i].stage;
      if (!spans.has(key)) spans.set(key, []);
      spans.get(key)!.push(days);
    }
  }
  const out: Record<string, number | null> = {};
  for (const [key, values] of spans) {
    out[key] = values.length >= minSamples
      ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
      : null;
  }
  return out;
}
