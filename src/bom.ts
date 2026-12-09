/**
 * The bill of material - the exchange rate between kWp and kg.
 *
 * The shop sells in kWp and buys, fabricates, galvanises and dispatches in kg
 * and Nos. Those are not two independent numbers typed on a form; they are the
 * same sheet read from two ends:
 *
 *     2PX4_15°  →  8 modules × 550 Wp  →  4.4 kWp
 *               →  189.2 kg of steel, 12 parts, 82 pieces of hardware
 *
 * Until this file existed, `kwp` and `mt` were two free inputs and the sheet
 * that connects them lived in Excel beside the app. That is why a mis-keyed
 * order becomes a wrong invoice: nobody was checking one against the other.
 *
 * Everything here is pure. No database, no clock, no fetch - so the arithmetic
 * that a customer's money depends on can be tested on its own, which is the
 * whole reason it is not inside the Worker.
 */

/** The columns of the sheet, exactly as the design floor reads them left to right. */
export type BomLine = {
  item_no: string;
  part_code?: string | null;
  component: string;
  section?: string | null;
  finish?: string | null;
  /** Cut length in metres, when the part is cut from a length of section. */
  length_m?: number | null;
  /** Unit weight in kg/m, for a section cut from a length. */
  unit_wt?: number | null;
  /** The sheet's WT./PC: kg for one piece. When present it is authoritative. */
  pc_wt?: number | null;
  /** Pieces on one table. */
  qty: number;
  sort?: number | null;
};

/** Hardware is counted, not weighed: a bolt has no length and no kg/m. */
export function isHardware(line: BomLine): boolean {
  const code = String(line.part_code || '').trim().toUpperCase();
  const name = String(line.component || '').toUpperCase();
  if (code.startsWith('HW')) return true;
  return /\b(BOLT|NUT|WASHER|FASTENER)\b/.test(name);
}

/**
 * The weight of one piece, before the table count.
 *
 * Three ways a part can carry its weight, and the sheet uses all three:
 *   - an explicit WT./PC (kg per piece) - what the sheet prints, and what the
 *     TOTAL WEIGHT column is actually built from;
 *   - a section's kg/m × its cut length;
 *   - a plate whose weight is only ever stated: kg on its own, used as the piece.
 *
 * Hardware has none of them and weighs nothing in the total, exactly as the
 * sheet leaves it out of the 144 kg while still counting it in the Nos.
 */
export function pieceWeight(line: BomLine): number {
  if (isHardware(line)) return 0;
  const perPiece = Number(line.pc_wt) || 0;
  if (perPiece > 0) return perPiece;
  const unit = Number(line.unit_wt) || 0;
  const len = Number(line.length_m) || 0;
  if (!unit) return 0;
  // kg/m × metres for a cut part; kg on its own for a plate whose weight is
  // stated rather than derived.
  if (len > 0) return unit * len;
  return unit;
}

/** One line's total weight: one piece × pieces on the table × tables. */
export function lineWeight(line: BomLine, tables = 1): number {
  const per = pieceWeight(line);
  const qty = Number(line.qty) || 0;
  const t = Number(tables) || 1;
  return per * qty * t;
}

/** Pieces of this line across every table. */
export function lineQty(line: BomLine, tables = 1): number {
  return (Number(line.qty) || 0) * (Number(tables) || 1);
}

export type BomTotals = {
  /** Steel weight in kg across every table. */
  weightKg: number;
  /** Steel weight in MT - the unit the order book and the invoicing already use. */
  weightMt: number;
  /** Every piece, hardware included: what a challan counts in "Nos". */
  pieces: number;
  /** Installed DC capacity, from modules × watts. */
  kwp: number;
  /** How many kg of steel one kWp takes. The number that catches a wrong sheet. */
  kgPerKwp: number | null;
};

/**
 * The four summary figures the sheet puts in its own box.
 *
 * `modules` and `moduleWp` come from the configuration, because capacity is a
 * property of the array rather than of the steel.
 */
export function bomTotals(
  lines: BomLine[],
  opts: { tables?: number; modules?: number; moduleWp?: number } = {},
): BomTotals {
  const tables = Number(opts.tables) || 1;
  let weightKg = 0;
  let pieces = 0;
  for (const line of lines || []) {
    weightKg += lineWeight(line, tables);
    pieces += lineQty(line, tables);
  }
  const modules = Number(opts.modules) || 0;
  const wp = Number(opts.moduleWp) || 0;
  const kwp = (modules * wp) / 1000;
  const round = (n: number, p: number) => Math.round(n * 10 ** p) / 10 ** p;
  return {
    weightKg: round(weightKg, 2),
    weightMt: round(weightKg / 1000, 3),
    pieces: round(pieces, 0),
    kwp: round(kwp, 2),
    kgPerKwp: kwp > 0 ? round(weightKg / kwp, 1) : null,
  };
}

/**
 * What the sheet is worth, in the order the shop quotes it.
 *
 * The rate is per kg (JRP: ₹128/kg) or per kWp (ECG: ₹6,500/kW) - both are in
 * use on the same day, so both are carried and the caller states which one it
 * priced by. OH&P and GST sit on top, in that order, because that is the order
 * the sheet and the OC both apply them.
 */
export type BomQuote = {
  basis: 'kg' | 'kwp';
  rate: number;
  basic: number;
  ohpPct: number;
  ohp: number;
  taxable: number;
  gstPct: number;
  gst: number;
  total: number;
  /** Effective rate per kWp, so a kg-priced and a kWp-priced quote can be compared. */
  perKwp: number | null;
};

export function bomQuote(
  totals: BomTotals,
  opts: { basis?: 'kg' | 'kwp'; rate?: number; ohpPct?: number; gstPct?: number } = {},
): BomQuote {
  const basis = opts.basis === 'kwp' ? 'kwp' : 'kg';
  const rate = Math.max(0, Number(opts.rate) || 0);
  const ohpPct = Math.max(0, Number(opts.ohpPct) || 0);
  const gstPct = Math.max(0, Number(opts.gstPct) || 0);
  const round = (n: number) => Math.round(n * 100) / 100;
  const basic = basis === 'kwp' ? rate * totals.kwp : rate * totals.weightKg;
  const ohp = basic * (ohpPct / 100);
  const taxable = basic + ohp;
  const gst = taxable * (gstPct / 100);
  return {
    basis,
    rate,
    basic: round(basic),
    ohpPct,
    ohp: round(ohp),
    taxable: round(taxable),
    gstPct,
    gst: round(gst),
    total: round(taxable + gst),
    perKwp: totals.kwp > 0 ? round(taxable / totals.kwp) : null,
  };
}

/**
 * Read the BOM off a pasted sheet.
 *
 * The design floor already has this sheet in Excel, and typing 14 rows into a
 * form is how a feature gets abandoned. So the sheet is pasted as it is - tab,
 * comma, semicolon or pipe separated, the same tolerance the lorry-sheet import
 * already has - and each row is answered individually: a row that cannot be read
 * comes back with the reason instead of being guessed at.
 *
 * The column order is the sheet's own:
 *   ITEM NO, PART CODE, COMPONENT DESCRIPTION, PROFILE/SECTION, FINISH,
 *   LENGTH (M), UNIT WT. (KG/M), WT./PC, ACTUAL WEIGHT, QTY, NO.OF TABLE,
 *   TOTAL QTY, TOTAL WEIGHT
 *
 * Only the columns that carry meaning are read; the three the sheet computes
 * (WT./PC, ACTUAL WEIGHT, TOTAL QTY, TOTAL WEIGHT) are recomputed here rather
 * than trusted, because a pasted sheet is where last month's formula survives
 * beside this month's number.
 */
export type BomParseRow = {
  ok: true;
  line: BomLine;
  /** The weight the sheet claimed, when it claimed one - a mismatch is worth showing. */
  claimedKg: number | null;
} | {
  ok: false;
  raw: string;
  reason: string;
};

const num = (v: unknown): number | null => {
  // An empty cell is not a zero. `Number('')` is 0, which would make a blank
  // quantity read as "no pieces" and a blank weight read as a weightless part -
  // both of which silently change a total instead of reporting a bad row.
  if (v === null || v === undefined) return null;
  const t = String(v).replace(/[,\s₹]/g, '').trim();
  if (!t || t === '-' || t === '—') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

function splitRow(raw: string): string[] {
  const sep = raw.includes('\t') ? '\t'
    : raw.includes('|') ? '|'
      : raw.includes(';') ? ';'
        : ',';
  // A quoted field holding the separator is not worth a CSV parser: this sheet
  // has no quoted fields, and a parser here would be one more thing to be wrong.
  return raw.split(sep).map((c) => c.trim());
}

export function parseBomSheet(text: string): BomParseRow[] {
  const out: BomParseRow[] = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    // Trimmed only to decide whether the line is blank. Trimming the line itself
    // before splitting eats the trailing empty cells, and then a row whose QTY is
    // blank looks like a short row that ends at its weight - which is how a part
    // with no count gets read as one piece.
    const text = raw.trim();
    if (!text) continue;
    // A header row is the sheet's own headings, not a part. Both the sheet's
    // first cell ("ITEM NO", "Sr. No") and its middle ("COMPONENT DESCRIPTION")
    // give it away, whichever way the columns were rearranged.
    if (/^(ITEM\s*NO|SR\.?\s*NO|#)/i.test(text) || /COMPONENT DESCRIPTION/i.test(text)) continue;
    const cells = splitRow(raw);
    if (cells.length < 3) {
      out.push({ ok: false, raw: text, reason: 'Needs at least a number, a component and a quantity' });
      continue;
    }
    const itemNo = String(cells[0] || '').trim();
    const component = String(cells[2] || '').trim();
    if (!component) {
      out.push({ ok: false, raw: text, reason: 'No component name' });
      continue;
    }
    // The quantity is the first whole number after the finish column. The sheet
    // has two quantity columns (per table, then total), so the first one wins.
    const length = num(cells[5]);
    const unitWt = num(cells[6]);
    // ACTUAL WEIGHT is the column the sheet's own TOTAL is built from, so it is
    // the authoritative per-piece weight; WT./PC sits beside it and is read only
    // as a fallback for a sheet that omits the actual.
    const pcWt = num(cells[8]) ?? num(cells[7]);
    const claimed = num(cells[13]);
    // The sheet carries two quantity columns (QTY per table, then TOTAL QTY),
    // and QTY is the one that means anything before the sheet is computed. A
    // row typed by hand can be shorter than the header, so the last cell is read
    // only when the row ends before the first quantity column - never as a
    // fallback past an *empty* QTY cell, because an empty quantity is the row
    // saying it does not know its own count.
    const qty = num(cells[9]) ?? num(cells[10])
      ?? (cells.length <= 9 ? num(cells[cells.length - 1]) : null);
    if (qty === null || qty <= 0) {
      out.push({ ok: false, raw: text, reason: 'No quantity' });
      continue;
    }
    const line: BomLine = {
      item_no: itemNo || String(out.length + 1),
      part_code: cells[1] || null,
      component,
      section: cells[3] || null,
      finish: (cells[4] || 'HDG').toUpperCase(),
      length_m: length,
      unit_wt: unitWt,
      pc_wt: pcWt,
      qty,
      sort: out.length,
    };
    out.push({ ok: true, line, claimedKg: claimed });
  }
  return out;
}
