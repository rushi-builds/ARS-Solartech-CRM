/**
 * When the money comes in.
 *
 * An order carries a rate and a tonnage, so it has a value from the day it is
 * priced. What it did not carry is *when* that value is payable, and the shop
 * runs on the answer: an advance buys the steel, a second tranche lets the lorry
 * leave, the balance follows the signature. Without it on the record, "has he
 * paid?" is answered by scrolling a bank statement and guessing which transfer
 * was whose.
 *
 * Three milestones, because that is how ARS actually sells:
 *
 *   advance           with the order, before steel is bought
 *   before_dispatch    before the lorry leaves the yard
 *   after_delivery     against the signed POD
 *
 * A customer who pays 100% up front is 100/0/0. One who pays on delivery is
 * 0/0/100. Anything that adds to 100 is a valid commercial term, so this is a
 * set of three numbers rather than three enum values - the enum is *which*
 * milestone, the percentage is *how much of it*.
 *
 * Everything here is pure and takes the order value as an argument rather than
 * reading it, so the same arithmetic can be run on the Worker, on the screen,
 * on a challan and in a test with no database in sight. Money never lives in two
 * places: `payPlan` is the only place that divides a contract by a percentage.
 */

/** The three moments money is asked for. Order matters: it is the order of the card. */
import { orderBomOf } from './db';
import { shipBalance } from './ship';
import type { ShipLine } from './ship';

export type PayKind = 'advance' | 'before_dispatch' | 'after_delivery';

export interface PayTerm {
  advance: number;
  before_dispatch: number;
  after_delivery: number;
}

export interface PayRow {
  id?: string;
  kind: PayKind | string;
  amount: number;
  paid_on?: string | null;
  ref?: string | null;
  note?: string | null;
}

export interface PayMilestone {
  kind: PayKind;
  label: string;
  short: string;
  /** What was agreed, as a share of the contract. */
  pct: number;
  /** What that share is worth, tax included. Null when the order is unpriced. */
  amount: number | null;
  received: number;
  remaining: number | null;
  state: 'paid' | 'part' | 'open' | 'unknown';
}

export type PayState = 'unpriced' | 'unset' | 'short' | 'due' | 'part' | 'paid';

export interface PayPlan {
  terms: PayTerm;
  /** The agreed percentages added up. 100 is a whole contract. */
  pct: number;
  /** Whether the terms add up to the contract. False is a mistake worth showing. */
  whole: boolean;
  /** Order value before tax, as the order screen computes it. */
  basic: number | null;
  gst: number | null;
  /** What the customer owes in total, tax included. */
  contract: number | null;
  milestones: PayMilestone[];
  /** Every rupee recorded against this order. */
  received: number;
  /** Contract less received. Negative means the customer has overpaid. */
  remaining: number | null;
  state: PayState;
}

export const PAY_TERMS: ReadonlyArray<{ kind: PayKind; label: string; short: string }> = [
  { kind: 'advance', label: 'Advance with the order', short: 'Advance' },
  { kind: 'before_dispatch', label: 'Before dispatch', short: 'Before dispatch' },
  { kind: 'after_delivery', label: 'After delivery', short: 'After delivery' },
];

/** The terms the shop quotes when nobody says otherwise: 10 / 50 / 40. */
export const PAY_DEFAULT: PayTerm = { advance: 10, before_dispatch: 50, after_delivery: 40 };

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Read a term the way the form sends it.
 *
 * Anything unreadable becomes zero rather than a guess: a term is a commercial
 * promise, and a missing digit must never quietly become a 50.
 */
export function payTerm(raw: any): PayTerm {
  const one = (v: any) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    // A share above 100 of one milestone is a typo, not a term.
    return Math.min(100, round2(n));
  };
  const t = raw || {};
  return {
    advance: one(t.advance),
    before_dispatch: one(t.before_dispatch ?? t.beforeDispatch),
    after_delivery: one(t.after_delivery ?? t.afterDelivery),
  };
}

/** The agreed shares added up. */
export function payPct(terms: PayTerm): number {
  return round2(Number(terms.advance || 0) + Number(terms.before_dispatch || 0) + Number(terms.after_delivery || 0));
}

/** Whether these terms are a whole contract - and so whether they can be billed against. */
export function payWhole(terms: PayTerm): boolean {
  return Math.abs(payPct(terms) - 100) < 0.005;
}

/** One milestone's worth, tax included. Null when the order has no value yet. */
export function payAmount(kind: PayKind, terms: PayTerm, basic: number | null, gst: number | null): number | null {
  if (basic === null || basic === undefined) return null;
  const pct = Number((terms as any)[kind] || 0);
  const contract = Number(basic) + (gst === null || gst === undefined ? 0 : (Number(basic) * Number(gst)) / 100);
  return round2((contract * pct) / 100);
}

/**
 * The whole picture: what was agreed, what it is worth, what has come in.
 *
 * `rows` are the payments actually received. They are attached to a milestone by
 * kind, and a payment of an unrecorded kind still counts towards the total -
 * money that arrived is money that arrived, whatever label it was filed under.
 */
export function payPlan(
  rawTerms: any,
  basic: number | null,
  gst: number | null,
  rows: PayRow[] | null | undefined,
): PayPlan {
  const terms = payTerm(rawTerms);
  const pct = payPct(terms);
  const receivedRows = (rows || []).filter((r) => Number.isFinite(Number(r.amount)) && Number(r.amount) > 0);
  const contract = basic === null || basic === undefined
    ? null
    : round2(Number(basic) + (gst === null || gst === undefined ? 0 : (Number(basic) * Number(gst)) / 100));

  const milestones: PayMilestone[] = PAY_TERMS.map(({ kind, label, short }) => {
    const share = Number((terms as any)[kind] || 0);
    const amount = payAmount(kind, terms, basic, gst);
    const got = receivedRows.filter((r) => String(r.kind) === kind).reduce((s, r) => s + Number(r.amount), 0);
    const received = round2(got);
    let state: PayMilestone['state'] = 'open';
    if (amount === null) state = 'unknown';
    else if (amount <= 0) state = 'open';
    else if (received >= amount - 0.005) state = 'paid';
    else if (received > 0) state = 'part';
    return {
      kind, label, short, pct: share, amount,
      received,
      remaining: amount === null ? null : round2(amount - received),
      state,
    };
  });

  const received = round2(receivedRows.reduce((s, r) => s + Number(r.amount), 0));
  const remaining = contract === null ? null : round2(contract - received);

  let state: PayState;
  if (contract === null) state = 'unpriced';
  else if (pct <= 0) state = 'unset';
  else if (!payWhole(terms)) state = 'short';
  else if (received >= contract - 0.005) state = 'paid';
  else if (received > 0) state = 'part';
  else state = 'due';

  return { terms, pct, whole: payWhole(terms), basic: basic ?? null, gst: gst ?? null, contract, milestones, received, remaining, state };
}

/**
 * The one payment that should have been asked for by now and has not.
 *
 * This is the whole point of putting terms on the order: three milestones are
 * not useful as a table, they are useful as a sentence naming the next thing to
 * do. Returns null when nothing is owed yet, or when the order is settled.
 *
 * `reached` says how far the order has physically got - which is what decides
 * whether "before dispatch" money may be asked for at all.
 */
export function payChase(
  plan: PayPlan,
  reached: { dispatched?: boolean; delivered?: boolean } = {},
): { kind: PayKind; short: string; amount: number; days: number } | null {
  if (plan.state === 'unpriced' || plan.state === 'unset' || plan.state === 'paid') return null;
  // A milestone agreed at zero per cent is not owed, so it is never the next
  // thing to ask for - an order sold on delivery is not chased for its advance.
  const open = plan.milestones.filter(
    (m) => (m.state === 'part' || m.state === 'open') && m.remaining !== null && m.remaining > 0,
  );
  if (!open.length) return null;
  const pick =
    // A milestone that is half in is the one to finish first - it is already late.
    open.find((m) => m.state === 'part') ||
    // Otherwise the earliest milestone the order has actually reached.
    open.find((m) => m.kind === 'advance') ||
    (reached.dispatched ? open.find((m) => m.kind === 'before_dispatch') : null) ||
    (reached.delivered ? open.find((m) => m.kind === 'after_delivery') : null) ||
    null;
  if (!pick || pick.amount === null || pick.remaining === null || pick.remaining <= 0) return null;
  return { kind: pick.kind, short: pick.short, amount: pick.remaining, days: 0 };
}

/**
 * Whether a lorry may leave.
 *
 * "Before dispatch" money is the tranche that gates the gate. This is asked as a
 * question and answered as a fact - the caller decides what to do with a no. It
 * is deliberately not enforced by the engine: the shop must always be able to
 * send a lorry when the customer's director says so on the phone.
 */
export function payBeforeDispatchCleared(plan: PayPlan): boolean {
  if (plan.state === 'unpriced' || plan.state === 'unset') return true;
  const gate = plan.milestones.find((m) => m.kind === 'before_dispatch');
  // No before-dispatch tranche agreed means nothing gates the lorry.
  if (!gate || !gate.amount || gate.amount <= 0) return true;
  // Advance money counts towards the same gate: a customer who paid 60% up front
  // has nothing left to pay "before dispatch".
  const advance = plan.milestones.find((m) => m.kind === 'advance');
  const advancePlus = (advance?.received || 0) + (gate.received || 0);
  const advanceAsked = (advance?.amount || 0) + gate.amount;
  return advancePlus >= advanceAsked - 0.005;
}

/** A percentage as a person writes it: 10, 12.5, never 10.00. */
export function payPctLabel(pct: number): string {
  const n = Number(pct) || 0;
  return Number.isInteger(n) ? String(n) : String(round2(n));
}

// ------------------------------------------------------- appended from worker.ts (split slice 8)

/**
 * An order's payment picture, computed the one way.
 *
 * The order's basic value is tonnage × rate and its contract is that plus GST -
 * the same two numbers the invoice prints, so the card and the paper cannot
 * disagree. `pay.ts` then divides the contract by the agreed shares; nothing
 * here does arithmetic of its own.
 */
export function paymentView(row: any, payments: any[]) {
  const mt = Number(row && row.mt) || 0;
  const rate = row && row.rate !== null && row.rate !== undefined ? Number(row.rate) : null;
  const gst = row && row.gst !== null && row.gst !== undefined ? Number(row.gst) : null;
  const basic = rate === null || !Number.isFinite(rate) ? null : Math.round(mt * rate * 100) / 100;
  const plan = payPlan(
    { advance: row.pay_advance, before_dispatch: row.pay_before_dispatch, after_delivery: row.pay_after_delivery },
    basic, gst, payments,
  );
  return {
    order_id: row.id,
    terms: plan.terms,
    pct: plan.pct,
    whole: plan.whole,
    basic: plan.basic,
    gst: plan.gst,
    contract: plan.contract,
    milestones: plan.milestones,
    received: plan.received,
    remaining: plan.remaining,
    state: plan.state,
  };
}

/**
 * What is still in the yard, per item, for one order.
 *
 * `ordered` is the order's own BOM sheet multiplied by its table count - the
 * table count is a property of the order, so it is applied here rather than
 * stored on every line. An order with no sheet has no `ordered` side, and the
 * answer is simply what the lorries carried.
 */
export async function orderBalance(db: D1Database, orderId: string) {
  const [sheetRows, order, lines] = await Promise.all([
    orderBomOf(db, orderId),
    db.prepare('SELECT id, mt, tables FROM orders WHERE id = ?').bind(orderId).first<any>(),
    db.prepare(`SELECT l.line_no, l.part_code, l.component, l.section, l.finish,
                       l.length_m, l.qty, l.unit, l.remark
                  FROM dispatch_lines l JOIN dispatches d ON d.id = l.dispatch_id
                 WHERE d.order_id = ? ORDER BY d.id, l.line_no`)
      .bind(orderId).all<ShipLine>(),
  ]);
  const tables = Math.max(1, Number(order?.tables) || 1);
  // One table's sheet, multiplied by how many tables the order is: the sheet is
  // written for one, and an order for six is that sheet six times over.
  const sheet = (sheetRows || []).map((line) => ({ ...line, qty: (Number(line.qty) || 0) * tables }));
  return { balance: shipBalance(sheet as any, (lines.results || []) as ShipLine[]), sheet, tables };
}
