/**
 * The work that leaves the gate.
 *
 * Galvanising, powder coating, machining, cutting: ARS does not always do it in
 * its own shed. The steel goes out on a challan, comes back processed, and weeks
 * later a vendor sends a bill. Between those two moments the pieces are in
 * somebody else's custody and the shop has no way to say where they are.
 *
 * A job work record is built around that gap. It has the weight that left, the
 * weight that came back, and the vendor's bill - three numbers that only make
 * sense together. The loss between the first two is the whole reason the record
 * exists: 400 kg out and 380 kg back is either 5% wastage the vendor owes an
 * explanation for, or a challan weighed on a bad scale, and both need to be
 * visible before the bill is paid rather than after.
 *
 * Priced by whatever the vendor quotes, because they do not agree with each
 * other. Galvanisers charge per kg of steel going through the bath. Some charge
 * per kWp of the array being built. Fabricators charge per piece. The basis is
 * a property of the job, not of the vendor, because the same vendor prices two
 * customers differently.
 *
 * Pure by design, like `bom.ts`, `pay.ts`, `quote.ts` and `ship.ts`: numbers in,
 * numbers out, no database anywhere near it. The screen, the paper and the
 * arithmetic test all run this same code.
 */


export type OutsideBasis = 'kg' | 'kwp' | 'nos';

export type OutsideJob = {
  /** What the vendor charges per unit of `basis`. */
  rate: number;
  /** The basis this job was priced on. */
  basis: OutsideBasis;
  /** GST percent the vendor charges. Input tax, not a sale. */
  gstPct?: number | null;
  /** Weight that left the gate, in kg. */
  sentKg?: number | null;
  /** Weight that came back, in kg. Null until it does. */
  backKg?: number | null;
  /** Pieces that left, when the job is priced by the piece. */
  sentNos?: number | null;
  /** Pieces that came back. */
  backNos?: number | null;
  /** Installed capacity on the order, when the job is priced by kWp. */
  kwp?: number | null;
};

export const OUTSIDE_BASES: ReadonlyArray<{ key: OutsideBasis; label: string; short: string; unit: string; note: string }> = [
  {
    key: 'kg',
    label: 'By kg',
    short: 'kg',
    unit: 'kg',
    note: 'The galvaniser weighs the steel going through the bath. The commonest basis.',
  },
  {
    key: 'kwp',
    label: 'By kWp',
    short: 'kWp',
    unit: 'kWp',
    note: 'Charged against the array being built, not the steel. Easier to compare with the order value.',
  },
  {
    key: 'nos',
    label: 'By piece',
    short: 'Nos',
    unit: 'Nos',
    note: 'Per part. Reads naturally for machining and for small jobs, and is what a challan counts.',
  },
];

export const OUTSIDE_STATES: ReadonlyArray<{ key: string; label: string; note: string }> = [
  { key: 'draft', label: 'Being written', note: 'Not yet sent out.' },
  { key: 'out', label: 'Out with the vendor', note: 'Gone out on the challan. The pieces are not in the shed.' },
  { key: 'back', label: 'Back from the vendor', note: 'Returned. Waiting for the bill, if it has not come.' },
  { key: 'billed', label: 'Billed', note: 'The vendor has billed. Waiting for payment.' },
  { key: 'closed', label: 'Closed', note: 'Done and paid. Kept for the record.' },
];

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const pos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The unit the basis is counted in, for a heading or a column. */
export function outsideUnit(basis: OutsideBasis): string {
  const found = OUTSIDE_BASES.find((b) => b.key === basis);
  return found ? found.unit : 'kg';
}

/**
 * What this job is charging for.
 *
 * The basis decides which of the three quantities the rate multiplies. When the
 * quantity is not known yet - a job priced by kg before anything was weighed -
 * this returns null rather than 0, because "not weighed" and "no weight" are
 * different facts and only one of them should print a total.
 *
 * When the job is priced by kg and the weight that came back is known, the bill
 * is on what came back. The shop is charged for steel that was processed, not
 * for steel that went missing in the bath - and the missing weight is reported
 * separately by `outsideShrink`, so it is not hidden, only not billed twice.
 */
export function outsideQty(job: OutsideJob): number | null {
  const basis = job.basis;
  if (basis === 'nos') {
    if (job.backNos != null && pos(job.backNos) > 0) return round3(pos(job.backNos));
    if (job.sentNos != null && pos(job.sentNos) > 0) return round3(pos(job.sentNos));
    return null;
  }
  if (basis === 'kwp') {
    return pos(job.kwp) > 0 ? round3(pos(job.kwp)) : null;
  }
  // kg: what came back if it is known, else what went out.
  if (job.backKg != null && pos(job.backKg) > 0) return round3(pos(job.backKg));
  if (job.sentKg != null && pos(job.sentKg) > 0) return round3(pos(job.sentKg));
  return null;
}

/** Which figure the bill was worked out on, in words, for the paper. */
export function outsideQtyLabel(job: OutsideJob): string {
  if (job.basis === 'nos') {
    if (job.backNos != null && pos(job.backNos) > 0) return 'pieces back';
    if (job.sentNos != null && pos(job.sentNos) > 0) return 'pieces sent';
    return 'pieces not counted';
  }
  if (job.basis === 'kwp') return pos(job.kwp) > 0 ? 'capacity' : 'capacity not set';
  if (job.backKg != null && pos(job.backKg) > 0) return 'weight back';
  if (job.sentKg != null && pos(job.sentKg) > 0) return 'weight sent';
  return 'not weighed';
}

export type OutsideCost = {
  basis: OutsideBasis;
  rate: number;
  /** The quantity the rate multiplied, or null when it is not known. */
  qty: number | null;
  /** Rate x quantity, before tax. */
  basic: number;
  gstPct: number;
  gst: number;
  total: number;
  /** True when the qty is known and the rate is above zero: the bill can be worked out. */
  priced: boolean;
};

/**
 * What the vendor's bill comes to.
 *
 * No overhead and no profit. That is the difference between this file and
 * `quote.ts`: a quotation is money coming in, where the shop adds its margin
 * before tax. This is money going out, at the vendor's rate, and applying the
 * shop's margin to it would invent a cost that does not exist. GST sits on the
 * basic amount because it is the vendor's tax, reclaimed as input credit.
 */
export function outsideCost(job: OutsideJob): OutsideCost {
  const basis: OutsideBasis = job.basis === 'kwp' ? 'kwp' : job.basis === 'nos' ? 'nos' : 'kg';
  const rate = pos(job.rate);
  const gstPctRaw = Number(job.gstPct);
  const gstPct = Number.isFinite(gstPctRaw) ? Math.min(100, Math.max(0, gstPctRaw)) : 18;
  const qty = outsideQty({ ...job, basis });
  const priced = qty !== null && rate > 0;
  const basic = priced ? round2(rate * (qty as number)) : 0;
  const gst = round2((basic * gstPct) / 100);
  return { basis, rate, qty, basic, gstPct, gst, total: round2(basic + gst), priced };
}

export type OutsideShrink = {
  /** kg that did not come back, or null when either weigh-in is missing. */
  lostKg: number | null;
  /** Lost weight as a percentage of what went out. */
  lostPct: number | null;
  /** The same, in words: what the shop should say to the vendor. */
  verdict: string;
  /** 'none' | 'ok' | 'watch' | 'bad' | 'heavy' - for the colour of the chip. */
  tone: 'none' | 'ok' | 'watch' | 'bad' | 'heavy';
};

/**
 * The weight that went in and did not come back.
 *
 * This is the figure the whole record exists for. Galvanising does lose a little
 * steel to the acid and to handling - a percent or two is normal and nobody
 * argues about it. Five percent is a conversation. Twelve percent is a phone
 * call and a check that the challan was weighed on the right machine.
 *
 * The thresholds are deliberately blunt. A vendor who is losing more than one
 * percent needs watching, more than three needs a question, and more than five
 * needs the bill held until it is answered. Steel coming *back heavier* is
 * almost always a zinc coating on a thin part or a scale that drifted - worth
 * saying out loud, not worth calling theft.
 */
export function outsideShrink(job: OutsideJob): OutsideShrink {
  const sent = pos(job.sentKg);
  const back = pos(job.backKg);
  const none: OutsideShrink = { lostKg: null, lostPct: null, verdict: 'Not yet weighed in and out.', tone: 'none' };
  if (sent <= 0 || back <= 0) return none;
  const lostKg = round3(sent - back);
  const lostPct = round2((lostKg / sent) * 100);
  if (lostKg < 0) {
    return {
      lostKg,
      lostPct,
      verdict: `${Math.abs(lostKg).toFixed(3)} kg came back heavier than it went. Zinc on a thin part, or the scale drifted.`,
      tone: 'heavy',
    };
  }
  if (lostPct <= 1) {
    return { lostKg, lostPct, verdict: `${lostKg.toFixed(3)} kg stayed behind. Normal for a hot dip bath.`, tone: 'ok' };
  }
  if (lostPct <= 3) {
    return { lostKg, lostPct, verdict: `${lostKg.toFixed(3)} kg gone, ${lostPct}% of what went out. Worth a word with the vendor.`, tone: 'watch' };
  }
  if (lostPct <= 5) {
    return { lostKg, lostPct, verdict: `${lostKg.toFixed(3)} kg gone, ${lostPct}%. That is more than a bath should take. Ask before paying.`, tone: 'bad' };
  }
  return {
    lostKg,
    lostPct,
    verdict: `${lostPct}% of the steel did not come back. Hold the bill until the vendor explains which parts.`,
    tone: 'bad',
  };
}

/** Pieces that did not come back, on a job counted by the piece. */
export function outsideMissingPieces(job: OutsideJob): number | null {
  const sent = pos(job.sentNos);
  const back = pos(job.backNos);
  if (sent <= 0 || back <= 0) return null;
  return Math.max(0, round3(sent - back));
}

export type OutsideState = 'draft' | 'out' | 'back' | 'billed' | 'closed';

/**
 * Where the job actually is, read from what has happened rather than from the
 * status column.
 *
 * The stored status is what somebody last pressed. This is what the numbers say.
 * They disagree exactly when a challan or a bill was entered without the button
 * being pressed, and the record is better off trusting the numbers.
 */
export function outsideState(job: OutsideJob & { status?: string | null; billNo?: string | null }): OutsideState {
  const sent = pos(job.sentKg) > 0 || pos(job.sentNos) > 0;
  const back = pos(job.backKg) > 0 || pos(job.backNos) > 0;
  if (!sent && !back) return 'draft';
  if (sent && !back) return 'out';
  if (back && !String(job.billNo || '').trim()) return 'back';
  const stored = String(job.status || '');
  if (stored === 'closed') return 'closed';
  return 'billed';
}

/** What can be pressed next, from where the job is. */
export function outsideNext(state: OutsideState): { key: string; label: string } | null {
  switch (state) {
    case 'draft': return { key: 'out', label: 'Send out on a challan' };
    case 'out': return { key: 'back', label: 'Record what came back' };
    case 'back': return { key: 'billed', label: 'Enter the vendor bill' };
    case 'billed': return { key: 'closed', label: 'Mark paid' };
    default: return null;
  }
}

/** A job work number the vendor will quote back at us. */
export function outsideNo(seq: number): string {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `ARS/JW/${String(n).padStart(3, '0')}`;
}

/**
 * The next number, from the numbers already used.
 *
 * Read from the highest that exists rather than from the count, so deleting the
 * job in the middle of the book does not hand its number to the next one and
 * leave the vendor's register disagreeing with ours.
 */
export function nextOutsideSeq(rows: Array<{ no?: string | null }>): number {
  let top = 0;
  for (const row of rows || []) {
    const m = /(\d+)\s*$/.exec(String(row && row.no ? row.no : ''));
    if (m) top = Math.max(top, Number(m[1]) || 0);
  }
  return top + 1;
}

/**
 * How much of an order's steel has gone out and come back.
 *
 * An order can be galvanised in several lots, and the question the shop asks is
 * always the same one: how much of this order is out, and how much is back. The
 * answer is a sum over jobs, not a field on the order - because a field has to
 * be kept in step with the jobs and will not be.
 */
export type OutsideLedger = {
  jobs: number;
  sentKg: number;
  backKg: number;
  outKg: number;
  lostKg: number;
  cost: number;
  gst: number;
  total: number;
  /** Jobs still with a vendor, by number, so somebody can go and ask. */
  away: string[];
};

export function outsideLedger(
  rows: Array<OutsideJob & { no?: string | null; status?: string | null; billNo?: string | null }>,
): OutsideLedger {
  const led: OutsideLedger = {
    jobs: 0, sentKg: 0, backKg: 0, outKg: 0, lostKg: 0, cost: 0, gst: 0, total: 0, away: [],
  };
  for (const row of rows || []) {
    led.jobs += 1;
    led.sentKg = round3(led.sentKg + pos(row.sentKg));
    led.backKg = round3(led.backKg + pos(row.backKg));
    const c = outsideCost(row);
    led.cost = round2(led.cost + c.basic);
    led.gst = round2(led.gst + c.gst);
    led.total = round2(led.cost + c.gst);
    const st = outsideState(row);
    if (st === 'out') led.away.push(String(row.no || 'job'));
  }
  led.outKg = round3(Math.max(0, led.sentKg - led.backKg));
  led.lostKg = round3(Math.max(0, led.sentKg - led.backKg));
  return led;
}

/**
 * What the bank of jobs adds up to against the order's own steel weight.
 *
 * If the order is 3,200 kg and 3,900 kg has gone out for galvanising, one of the
 * two numbers is wrong - usually a job entered twice. That is worth catching at
 * entry, not at audit.
 */
export function outsideOverSent(sentKg: number, orderKg: number): boolean {
  const sent = pos(sentKg);
  const order = pos(orderKg);
  if (order <= 0 || sent <= 0) return false;
  // A percent of tolerance: weights are summed from a sheet with rounded cells.
  return sent > order * 1.01;
}

// ------------------------------------------------------- appended from worker.ts (split slice 8)

/**
 * An order's outside process, with the arithmetic already done.
 *
 * The screen could do this itself, and does, for the live repaint. This exists
 * so that the number a person reads and the number a test asserts come from the
 * same function - the same reason `/api/quotes` returns its totals.
 */
/**
 * One job, as the screen and the test both see it.
 *
 * The cost is computed from the stored row rather than stored beside it: a bill
 * amount kept in a column goes stale the moment somebody corrects a weight, and
 * the vendor's bill is the one number in this feature that a human types in.
 */
export function outsideView(row: any) {
  const job = {
    basis: row.basis,
    rate: Number(row.rate) || 0,
    gstPct: row.gst_pct,
    sentKg: row.sent_kg,
    backKg: row.back_kg,
    sentNos: row.sent_nos,
    backNos: row.back_nos,
    kwp: row.kwp,
  };
  const state = outsideState({ ...job, status: row.status, billNo: row.bill_no });
  return {
    ...row,
    state,
    next: outsideNext(state),
    cost: outsideCost(job as any),
    shrink: outsideShrink(job as any),
    missing: outsideMissingPieces(job as any),
    qtyLabel: outsideQtyLabel(job as any),
    unit: outsideUnit(row.basis),
    // What the vendor's bill says, against what our own arithmetic says it
    // should be. A gap here is the commonest thing to query on a job work bill.
    billDelta: row.bill_amount === null || row.bill_amount === undefined
      ? null
      : Math.round((Number(row.bill_amount) - outsideCost(job as any).total) * 100) / 100,
  };
}
