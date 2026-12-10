/**
 * What has left the yard, item by item.
 *
 * A dispatch used to be one number: 4.2 MT. But a customer signs a challan that
 * says "Column 100x50x15x3mm, L-1600 — 25 Nos", and then asks the only question
 * that matters after the lorry goes: how much of *this* is still with you. A
 * tonnage cannot answer that.
 *
 * So every dispatch may carry lines, and the balance is computed per item. Pure
 * arithmetic, no database - for the same reason `bom.ts` is: the number a
 * customer is quoted a balance against should not be worked out inside a request.
 */
import type { BomLine } from './bom';

/** One row of a challan: a part, a length, a count. */
export type ShipLine = {
  line_no?: number | null;
  part_code?: string | null;
  component: string;
  section?: string | null;
  finish?: string | null;
  length_m?: number | null;
  qty: number;
  unit?: string | null;
  remark?: string | null;
};

/**
 * The key that decides whether two rows are the same thing.
 *
 * Part code when the sheet has one, because that is how the design floor and the
 * cut list both name a part. Component + length otherwise, because a shop that
 * has not started using part codes still cuts a 1600 mm column and knows it is
 * different from a 2130 mm one.
 */
export function shipKey(line: { part_code?: string | null; component?: string | null; length_m?: number | null }): string {
  const code = String(line.part_code || '').trim().toUpperCase();
  if (code) return code;
  const name = String(line.component || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const len = Number(line.length_m);
  return `${name}@${Number.isFinite(len) && len > 0 ? len.toFixed(3) : '-'}`;
}

/** A readable label for a row, for a challan and for a balance screen. */
export function shipLabel(line: { part_code?: string | null; component?: string | null; length_m?: number | null }): string {
  const name = String(line.component || line.part_code || 'Part').trim();
  const len = Number(line.length_m);
  if (Number.isFinite(len) && len > 0) return `${name} - L ${Math.round(len * 1000)} mm`;
  return name;
}

export type BalanceRow = {
  key: string;
  part_code: string | null;
  component: string;
  section: string | null;
  length_m: number | null;
  /** What the order's sheet says is needed, across its tables. */
  ordered: number;
  /** What has actually gone out on a lorry. */
  dispatched: number;
  /** ordered - dispatched, never below zero. */
  balance: number;
  unit: string;
};

/**
 * What is still to go, per item.
 *
 * `ordered` comes from the order's BOM lines (already multiplied by the table
 * count by the caller, because the table count is a property of the order, not of
 * this arithmetic). A part the sheet does not mention but a lorry carried still
 * appears - with `ordered: 0` - because hiding it would make the balance look
 * complete when the shop knows it sent something extra.
 */
export function shipBalance(ordered: BomLine[] | ShipLine[], shipped: ShipLine[]): BalanceRow[] {
  const rows = new Map<string, BalanceRow>();
  const put = (line: ShipLine | BomLine, field: 'ordered' | 'dispatched', qty: number) => {
    const key = shipKey(line);
    const existing = rows.get(key);
    if (existing) {
      existing[field] += qty;
      return;
    }
    rows.set(key, {
      key,
      part_code: line.part_code || null,
      component: String(line.component || ''),
      section: (line as any).section || null,
      length_m: (line as any).length_m ?? null,
      ordered: field === 'ordered' ? qty : 0,
      dispatched: field === 'dispatched' ? qty : 0,
      balance: 0,
      unit: String((line as any).unit || 'Nos'),
    });
  };
  for (const line of ordered || []) put(line, 'ordered', Number(line.qty) || 0);
  for (const line of shipped || []) put(line, 'dispatched', Number(line.qty) || 0);
  const out = [...rows.values()];
  for (const row of out) row.balance = Math.max(0, row.ordered - row.dispatched);
  // In the order the sheet lists them, then anything the lorries carried that the
  // sheet did not name.
  const rank = new Map<string, number>();
  (ordered || []).forEach((line, i) => rank.set(shipKey(line), i));
  out.sort((a, b) => {
    const ra = rank.has(a.key) ? rank.get(a.key)! : 9999;
    const rb = rank.has(b.key) ? rank.get(b.key)! : 9999;
    return ra - rb || a.component.localeCompare(b.component) || (a.length_m || 0) - (b.length_m || 0);
  });
  return out;
}

/** Does this order still have anything in the yard? */
export function shipComplete(balance: BalanceRow[]): boolean {
  return balance.length > 0 && balance.every((r) => r.balance === 0);
}

export type DeliveryState = {
  /** Nothing has been recorded about a signature. */
  state: 'not_sent' | 'in_transit' | 'delivered';
  label: string;
  tone: 'idle' | 'wait' | 'done';
  /** Days between the lorry leaving and the signature landing. */
  days: number | null;
};

const dayDiff = (a: string, b: string): number =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

/**
 * Where a lorry got to.
 *
 * The app used to stop at "dispatched". A customer asking "has it reached?" was
 * answered from memory, and a delivery that never arrived had nothing on record
 * to argue with. Three states is all this needs, and the third one carries the
 * proof: who signed, and when.
 */
export function deliveryState(
  d: { adate?: string | null; pdate?: string | null; pod_date?: string | null; pod_by?: string | null },
  today: string,
): DeliveryState {
  const pod = d.pod_date || null;
  const left = d.adate || null;
  if (pod) {
    return {
      state: 'delivered',
      label: d.pod_by ? `Delivered - signed by ${d.pod_by}` : 'Delivered',
      tone: 'done',
      days: left ? Math.max(0, dayDiff(pod, left)) : null,
    };
  }
  if (left) {
    const late = today ? Math.max(0, dayDiff(today, left)) : 0;
    return {
      state: 'in_transit',
      label: late > 0 ? `In transit - ${late} day${late === 1 ? '' : 's'} out` : 'In transit',
      tone: 'wait',
      days: null,
    };
  }
  return { state: 'not_sent', label: 'Planned', tone: 'idle', days: null };
}

/**
 * Total pieces on a dispatch, for the challan's own footer.
 *
 * The office's challan 433 says "Total Quantity (Challan 433): 360 Nos" and then
 * a combined grand total across two challans. This is the first of those two.
 */
export function shipPieces(lines: ShipLine[]): number {
  let n = 0;
  for (const line of lines || []) {
    // Only counted rows add up. A row in metres is a length of section, and
    // adding it to a count of pieces would be adding apples to metres.
    if (String(line.unit || 'Nos') === 'Nos') n += Number(line.qty) || 0;
  }
  return n;
}
