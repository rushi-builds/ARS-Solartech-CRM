/**
 * The paper the customer receives, drawn as a real PDF.
 *
 * The screen and the PDF come from the same facts - quantity, the order's rate,
 * the order's GST percent, the customer's state - so the two can never disagree
 * about a rupee. What differs is the medium: a browser print is whatever the
 * user's dialog does with CSS, while a PDF attached to a mail has to be a file
 * this Worker produced, byte for byte, with no browser in the loop. That is what
 * this module is for.
 *
 * Everything is laid out in points on A4 (595.28 × 841.89) with 36pt margins, so
 * it also prints correctly at 100% on a desk printer. Text is drawn with Roboto,
 * embedded as a subset: the rupee sign is part of the document, not an image of
 * one, and a customer can select and copy the amount they are being asked to pay.
 *
 * The fonts are shipped in public/fonts and read through the assets binding at
 * request time (cached in memory afterwards), which keeps the Worker bundle free
 * of half a megabyte of binary that changes once a year.
 */
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { amountInWords, inr, num, splitTax } from './money';

export const A4 = { w: 595.28, h: 841.89 };
const M = 36;

const INK = rgb(0.09, 0.11, 0.14);
const GREY = rgb(0.42, 0.45, 0.5);
const LIGHT = rgb(0.62, 0.65, 0.7);
const LINE = rgb(0.85, 0.87, 0.9);
const SOFT = rgb(0.965, 0.972, 0.98);
const ACCENT = rgb(0.96, 0.65, 0.14);
const WHITE = rgb(1, 1, 1);

export type FontBytes = { regular: Uint8Array; medium: Uint8Array; bold: Uint8Array };

export type Party = { name: string; lines: string[]; gstin?: string | null };

export type InvoiceModel = {
  kind: 'invoice' | 'challan';
  /** What the sheet calls itself: TAX INVOICE, PROFORMA INVOICE, DELIVERY CHALLAN. */
  title: string;
  docNo: string;
  date: string;
  orderId: string;
  batch: string;
  firm: Party & { gstin: string };
  buyer: Party & { gstin: string };
  ship: Party | null;
  placeOfSupply: string;
  item: { name: string; note: string; hsn: string; unit: string };
  qty: number;
  priced: boolean;
  rate: number | null;
  gst: number | null;
  basic: number | null;
  tax: number | null;
  total: number | null;
  split: 'intra' | 'inter' | 'single';
  refs: Array<[string, string]>;
  bank: Array<[string, string]>;
  terms: string;
  declaration: string;
  notes: string;
  signatory: string;
  /** One free line for the challan, printed under the load. */
  challanRemark?: string;
  /**
   * What the lorry is actually carrying, item by item.
   *
   * A challan used to be one line of prose and a tonnage. A customer signs for
   * pieces: "Column 100x50x15x3mm, L-1600 - 25 Nos". When this is present the
   * item table becomes that list; when it is absent (an old dispatch, or a shop
   * that has not started using lines) the single summary line prints exactly as
   * it always did.
   */
  manifest?: Array<{
    component: string;
    /** The part number the BOM and the yard both use. */
    part_code?: string | null;
    section?: string | null;
    /** HDG, Powder, Mild steel - what came back from the bath. */
    finish?: string | null;
    length_m?: number | null;
    qty: number;
    unit?: string | null;
    remark?: string | null;
  }>;
  /** Proof of delivery, printed on the challan when it is known. */
  pod?: { no?: string | null; date?: string | null; by?: string | null } | null;
  stamp: string;
};

export type OrderModel = {
  kind: 'order';
  /** The customer's copy: what was sold and what will arrive, not the office's
   *  stage plan, departments or remarks. */
  customer?: boolean;
  title: string;
  docNo: string;
  date: string;
  orderId: string;
  firm: Party & { gstin: string };
  buyer: Party & { gstin: string };
  particulars: Array<[string, string]>;
  stages: Array<[string, string, string, string, string]>;
  lorries: Array<[string, string, string, string, string, string]>;
  notes: string;
  terms: string;
  stamp: string;
};

/**
 * One customer, every invoice raised against them, and what is still owed.
 *
 * A statement is the one piece of paper a customer's accounts department asks
 * for by name, and the app could not answer it: the invoices existed one lorry
 * at a time and the totals lived in somebody's spreadsheet. Rows are invoices
 * (a lorry's value is its quantity against the order's rate) so the same
 * arithmetic that prints the invoice prints the statement.
 */
export type StatementRow = {
  no: string;
  date: string;
  order: string;
  project: string;
  qty: number;
  rate: number | null;
  basic: number | null;
  tax: number | null;
  total: number | null;
};

export type StatementModel = {
  kind: 'statement';
  title: string;
  docNo: string;
  date: string;
  firm: Party & { gstin: string };
  buyer: Party & { gstin: string };
  rows: StatementRow[];
  /** Four figures across the top: orders, ordered value, invoiced, balance. */
  summary: Array<[string, string]>;
  note: string;
  terms: string;
  stamp: string;
};

/**
 * A quotation: what was offered, line by line, and until when.
 *
 * The one part of this paper that has no equivalent on an invoice is the
 * validity. An offer with no expiry is a price a customer can hold the shop to
 * forever, so it is printed in the same box as the total rather than buried in
 * the terms.
 */
export type QuoteModel = {
  kind: 'quote';
  title: string;
  docNo: string;
  date: string;
  firm: Party & { gstin: string };
  buyer: Party & { gstin: string };
  /** What the sheet is about: capacity, structure, sites. Rendered as a line. */
  particulars: Array<[string, string]>;
  lines: Array<{ description: string; hsn: string; qty: string; unit: string; rate: string; amount: string }>;
  /** The four figures under the table: basic, overhead, taxable, tax, total. */
  totals: Array<[string, string, boolean?]>;
  /** "Valid until 31 Dec 26" - printed on the paper because a promise needs one. */
  validity: string;
  notes: string;
  terms: string;
  signatory: string;
  stamp: string;
};

export type AnyModel = InvoiceModel | OrderModel | StatementModel | QuoteModel;

type Ctx = {
  doc: PDFDocument;
  font: PDFFont;
  medium: PDFFont;
  bold: PDFFont;
  page: PDFPage;
  y: number;
  pageNo: number;
};

/* ── small drawing helpers ─────────────────────────────────── */

function widthOf(font: PDFFont, size: number, text: string): number {
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    // A character the subset font has no glyph for: measure the replacement so
    // one odd punctuation mark cannot take a whole invoice down.
    return font.widthOfTextAtSize(String(text).replace(/[^\x20-\x7E₹]/g, '?'), size);
  }
}

/**
 * Wrap to a pixel width, breaking on spaces, and hard-breaking a single word
 * that is wider than the column (an unbroken GSTIN does happen).
 */
function wrap(font: PDFFont, size: number, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of String(text || '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (widthOf(font, size, next) <= maxWidth) { line = next; continue; }
      if (line) out.push(line);
      line = '';
      if (widthOf(font, size, word) <= maxWidth) { line = word; continue; }
      // Hard break.
      let chunk = '';
      for (const ch of word) {
        if (widthOf(font, size, chunk + ch) > maxWidth) { out.push(chunk); chunk = ch; }
        else chunk += ch;
      }
      line = chunk;
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

function newPage(ctx: Ctx): void {
  ctx.page = ctx.doc.addPage([A4.w, A4.h]);
  ctx.pageNo += 1;
  ctx.y = A4.h - M;
}

/** Room for `need` points, else a new page. Returns false when it broke. */
function ensure(ctx: Ctx, need: number, footer: (page: PDFPage, n: number) => void): boolean {
  if (ctx.y - need >= M + 26) return false;
  footer(ctx.page, ctx.pageNo);
  newPage(ctx);
  return true;
}

function textAt(
  ctx: Ctx, s: string, x: number, y: number,
  opts: { size?: number; bold?: boolean; medium?: boolean; color?: ReturnType<typeof rgb>; align?: 'left' | 'right' | 'center'; width?: number; font?: PDFFont } = {},
): void {
  const size = opts.size ?? 8;
  const font = opts.font || (opts.bold ? ctx.bold : opts.medium ? ctx.medium : ctx.font);
  const str = String(s ?? '');
  if (!str) return;
  let xx = x;
  if (opts.align === 'right') xx = x + (opts.width || 0) - widthOf(font, size, str);
  else if (opts.align === 'center') xx = x + ((opts.width || 0) - widthOf(font, size, str)) / 2;
  try {
    ctx.page.drawText(str, { x: xx, y, size, font, color: opts.color || INK });
  } catch {
    /* a glyph the font cannot draw is skipped rather than fatal */
  }
}

function rule(ctx: Ctx, y: number, weight = 0.6, color = LINE, from = M, to = A4.w - M): void {
  ctx.page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness: weight, color });
}

function fillBox(ctx: Ctx, x: number, y: number, w: number, h: number, color = SOFT, stroke = LINE): void {
  ctx.page.drawRectangle({ x, y, width: w, height: h, color, borderColor: stroke, borderWidth: 0.6 });
}

/* ── the masthead, shared by every document ────────────────── */

function masthead(
  ctx: Ctx,
  model: { firm: Party & { gstin: string }; title: string; docNo: string },
  opts: { right: Array<[string, string]>; logo?: PDFImage },
): void {
  const top = A4.h - M;
  let leftY = top;
  let nameX = M;

  // The mark sits on paper without its black background: public/ars-logo-print.png
  // is the same drawing with the backdrop taken out, because an invoice is white.
  if (opts.logo) {
    const img = opts.logo;
    const h = 30;
    const w = (img.width / img.height) * h;
    ctx.page.drawImage(img, { x: M, y: top - h, width: w, height: h });
    nameX = M + w + 12;
    leftY = top - 6;
  }

  textAt(ctx, model.firm.name, nameX, leftY - 8, { size: 14, bold: true });
  leftY -= 19;

  // The firm block: only what Settings actually holds. A line nobody filled in
  // prints nothing at all rather than the word "undefined".
  const colW = 320;
  for (const line of model.firm.lines) {
    for (const part of wrap(ctx.font, 7.6, line, colW)) {
      textAt(ctx, part, nameX, leftY - 8, { size: 7.6, color: GREY });
      leftY -= 9.4;
    }
  }
  if (model.firm.gstin) {
    textAt(ctx, `GSTIN ${model.firm.gstin}`, nameX, leftY - 8, { size: 7.8, medium: true, color: INK });
    leftY -= 10;
  }

  // Right side: what the document is, its number, and the facts a buyer quotes
  // on the phone when chasing it.
  const rx = A4.w - M - 200;
  let ry = top - 10;
  textAt(ctx, model.title, rx, ry, { size: 12.5, bold: true, align: 'right', width: 200 });
  ry -= 15;
  textAt(ctx, model.docNo, rx, ry, { size: 9.5, medium: true, align: 'right', width: 200, color: GREY });
  ry -= 14;
  for (const [k, v] of opts.right) {
    textAt(ctx, k, rx, ry, { size: 7.4, color: LIGHT });
    textAt(ctx, v, rx, ry, { size: 8, align: 'right', width: 200 });
    ry -= 11;
  }

  const ruleY = Math.min(leftY - 8, ry - 2);
  rule(ctx, ruleY + 4, 1.6, ACCENT);
  rule(ctx, ruleY + 2.2, 0.6, LINE);
  ctx.y = ruleY - 12;
}

function partyBox(ctx: Ctx, x: number, yTop: number, w: number, label: string, party: Party & { gstin?: string }, h?: number): number {
  const pad = 7;
  const inner = w - pad * 2;
  const lines: string[] = [];
  for (const l of party.lines) lines.push(...wrap(ctx.font, 7.8, l, inner));
  const gst = party.gstin ? (party.gstin.startsWith('GSTIN') ? party.gstin : `GSTIN ${party.gstin}`) : '';
  const used = 12 + 13 + lines.length * 9.6 + (gst ? 10 : 0) + pad;
  const height = h || used;
  fillBox(ctx, x, yTop - height, w, height, WHITE, LINE);
  textAt(ctx, label.toUpperCase(), x + pad, yTop - 11, { size: 6.8, bold: true, color: LIGHT });
  textAt(ctx, party.name || '-', x + pad, yTop - 23, { size: 9.6, bold: true });
  let yy = yTop - 34;
  for (const l of lines) { textAt(ctx, l, x + pad, yy, { size: 7.8, color: GREY }); yy -= 9.6; }
  if (gst) textAt(ctx, gst, x + pad, yy + 0.6, { size: 7.8, medium: true, color: INK });
  return height;
}

/* ── tables ────────────────────────────────────────────────── */

type Col = { label: string; w: number; align?: 'left' | 'right'; bold?: boolean };

function tableHead(ctx: Ctx, cols: Col[], x0: number): void {
  const h = 17;
  ctx.page.drawRectangle({ x: x0, y: ctx.y - h, width: A4.w - 2 * M, height: h, color: SOFT });
  let x = x0;
  for (const c of cols) {
    textAt(ctx, c.label.toUpperCase(), c.align === 'right' ? x : x + 5, ctx.y - 11.6,
      { size: 6.9, bold: true, color: GREY, align: c.align, width: c.w - 10 });
    x += c.w;
  }
  ctx.y -= h;
  rule(ctx, ctx.y, 0.6, LINE);
}

function tableRow(
  ctx: Ctx,
  cols: Col[],
  cells: Array<{ text: string; sub?: string }>,
  x0: number,
  footer: (page: PDFPage, n: number) => void,
): void {
  const pad = 5;
  const widths = cols.map((c, i) => wrap(ctx.font, 8, cells[i].text || '', c.w - pad * 2).length);
  const subLines = cells.map((c, i) => (c.sub ? wrap(ctx.font, 7.2, c.sub, cols[i].w - pad * 2) : []));
  const lines = Math.max(1, ...widths);
  const subCount = Math.max(0, ...subLines.map((s) => s.length));
  const h = pad * 2 + lines * 10.4 + subCount * 9.2;

  if (ensure(ctx, h + 30, footer)) tableHead(ctx, cols, x0);

  let x = x0;
  cells.forEach((cell, i) => {
    const c = cols[i];
    const left = c.align === 'right' ? x : x + pad;
    const boxW = c.w - pad * 2;
    if (c.align === 'right') {
      textAt(ctx, cell.text, x + pad, ctx.y - 13, { size: 8, align: 'right', width: boxW, bold: c.bold });
    } else {
      const ls = wrap(ctx.font, 8, cell.text, boxW);
      ls.forEach((line, n) => textAt(ctx, line, left, ctx.y - 13 - n * 10.4, { size: 8, bold: c.bold }));
    }
    if (cell.sub) {
      subLines[i].forEach((line, n) => textAt(ctx, line, x + pad, ctx.y - 13 - lines * 10.4 - n * 9.2, { size: 7.2, color: GREY }));
    }
    x += c.w;
  });
  ctx.y -= h;
  rule(ctx, ctx.y, 0.4, LINE);
}

/* ── the invoice / challan ─────────────────────────────────── */

export async function renderPdf(
  model: AnyModel,
  opts: { fonts: FontBytes; logo?: Uint8Array; footer: string; deterministic?: boolean },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (opts.deterministic) {
    // Only for the duplicate-comparison render, never for the user's PDF.
    doc.setCreationDate(new Date(0));
    doc.setModificationDate(new Date(0));
  }
  doc.registerFontkit(fontkit as any);
  doc.setTitle(`${model.title} ${model.docNo}`);
  doc.setAuthor(model.firm.name);
  doc.setSubject(model.kind === 'order'
    ? `${model.customer ? 'Order confirmation' : 'Order file'} ${model.orderId}`
    : model.kind === 'statement'
      ? `Statement of account for ${model.buyer.name}`
      : model.kind === 'quote'
        ? `Quotation ${model.docNo} for ${model.buyer.name}`
        : `${model.title} against order ${model.orderId}`);
  doc.setCreator('ARS CRM');
  doc.setProducer('ARS CRM');

  // A document must not die because a font file did. The letterhead's own faces
  // are tried first; if one is missing or corrupt (a truncated R2 object, a
  // renamed file) the sheet falls back to the standard PDF faces, which every
  // reader has - a plainer invoice beats a failed download.
  let regular, medium, bold;
  try {
    regular = await doc.embedFont(opts.fonts.regular, { subset: true });
    medium = await doc.embedFont(opts.fonts.medium, { subset: true });
    bold = await doc.embedFont(opts.fonts.bold, { subset: true });
  } catch (e) {
    console.error('PDF fonts unavailable, falling back to the standard faces', (e as Error)?.message);
    regular = await doc.embedFont(StandardFonts.Helvetica);
    medium = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const ctx: Ctx = {
    doc,
    font: regular,
    medium,
    bold,
    page: null as unknown as PDFPage,
    y: 0,
    pageNo: 0,
  };
  ctx.page = doc.addPage([A4.w, A4.h]);
  ctx.pageNo = 1;
  ctx.y = A4.h - M;

  const footer = (page: PDFPage, n: number) => {
    page.drawLine({ start: { x: M, y: M + 16 }, end: { x: A4.w - M, y: M + 16 }, thickness: 0.5, color: LINE });
    const stamp = opts.footer;
    try {
      page.drawText(stamp, { x: M, y: M + 6, size: 6.8, font: ctx.font, color: LIGHT });
      const right = `Page ${n}`;
      page.drawText(right, { x: A4.w - M - ctx.font.widthOfTextAtSize(right, 6.8), y: M + 6, size: 6.8, font: ctx.font, color: LIGHT });
    } catch { /* decorative only */ }
  };

  // The logo is embedded once and handed to the drawing as an image: pdf-lib's
  // embed is asynchronous, and a `drawImage` given a promise fails with a message
  // about NaN rather than about the await somebody forgot.
  let brand: PDFImage | undefined;
  if (opts.logo && opts.logo.length) {
    try { brand = await doc.embedPng(opts.logo); } catch { brand = undefined; }
  }

  if (model.kind === 'order') drawOrder(ctx, model, brand);
  else if (model.kind === 'statement') drawStatement(ctx, model, footer, brand);
  else if (model.kind === 'quote') drawQuote(ctx, model, brand);
  else drawInvoice(ctx, model, brand);

  footer(ctx.page, ctx.pageNo);
  return doc.save();
}

function drawInvoice(ctx: Ctx, m: InvoiceModel, logo?: PDFImage): void {
  masthead(ctx, m, {
    logo,
    right: [
      ['Date', m.date],
      ['Order', m.orderId],
      ...(m.batch ? [['Batch', m.batch] as [string, string]] : []),
      ...(m.placeOfSupply ? [['Place of supply', m.placeOfSupply] as [string, string]] : []),
    ],
  });

  // Parties: buyer on the left; consignee on the right when it is somebody
  // else, otherwise the order facts, so the space carries information rather
  // than a second copy of the same address.
  const top = ctx.y;
  const half = (A4.w - 2 * M - 12) / 2;
  // One address means one box across the page: a second box repeating the place
  // of supply the masthead already states is paper spent on nothing.
  const leftH = m.ship
    ? partyBox(ctx, M, top, half, 'Bill to', m.buyer)
    : partyBox(ctx, M, top, A4.w - 2 * M, 'Bill to', m.buyer);
  const rightH = m.ship ? partyBox(ctx, M + half + 12, top, half, 'Ship to', m.ship) : 0;
  ctx.y = top - Math.max(leftH, rightH) - 14;

  // Item table.
  const cols: Col[] = m.priced
    ? [
      { label: '#', w: 22 },
      { label: 'Description of supply', w: 205 },
      { label: 'HSN / SAC', w: 52 },
      { label: 'Qty (MT)', w: 50, align: 'right' },
      { label: 'Rate', w: 62, align: 'right' },
      { label: 'GST', w: 36, align: 'right' },
      { label: 'Amount', w: 96, align: 'right' },
    ]
    : [
      { label: '#', w: 22 },
      { label: 'Description of supply', w: 200 },
      { label: 'Finish', w: 58 },
      { label: 'Qty', w: 50, align: 'right' },
      { label: 'Dispatched on', w: 78, align: 'right' },
      { label: 'Vehicle', w: 82, align: 'right' },
    ];
  // Column widths were chosen for a 523pt content box; spread any slack into
  // the description so the table always reaches the right margin.
  const fixed = cols.reduce((s, c) => s + c.w, 0);
  cols[1].w += A4.w - 2 * M - fixed;

  const vehicle = m.refs.find(([k]) => /vehicle/i.test(k));
  tableHead(ctx, cols, M);
  // A challan that carries a manifest prints one row per part. This is the sheet
  // a customer signs at the gate, so it says what the lorry actually holds -
  // "Column 100x50x15x3mm, L-1600 - 25 Nos" - rather than a tonnage nobody can
  // count. The summary row below still prints, so the tonnage the invoice uses is
  // on the same page as the pieces it is made of.
  const manifest = !m.priced && Array.isArray(m.manifest) ? m.manifest : [];

  // A remark is a third line on the row and tableRow does not have one, so the
  // descriptions are pre-wrapped: the part, then its code, then a length and a
  // remark if there are any. Everything a shop writes on a paper slip about a
  // part belongs on the line the customer reads, not in a margin.
  const describe = (row: typeof manifest[number]): { text: string; sub?: string } => {
    const name = String(row.component || 'Part');
    const bits: string[] = [];
    if (row.part_code) bits.push(String(row.part_code));
    if (row.length_m) bits.push(`L-${num(Math.round(row.length_m * 1000), 0)}`);
    if (row.remark) bits.push(String(row.remark));
    const sub = [bits.join(' · ')].filter(Boolean).join(' ');
    return sub ? { text: name, sub } : { text: name };
  };

  if (manifest.length) {
    manifest.forEach((row, i) => {
      tableRow(ctx, cols, [
        { text: String(i + 1) },
        describe(row),
        { text: row.finish ? String(row.finish) : '-' },
        { text: `${num(row.qty, 0)} ${row.unit || 'Nos'}` },
        { text: m.date },
        { text: vehicle ? vehicle[1] : '-' },
      ], M, () => {});
    });
    // The comment above promised this row and the code did not draw it. A
    // challan that lists twenty pieces and never states the weight leaves the
    // e-way bill without the one figure it is built on - so the tonnage is
    // printed under the pieces it is made of, every time there are pieces.
    if (m.qty) {
      ctx.y -= 10;
      rule(ctx, ctx.y, 1.1, INK);
      ctx.y -= 8;
      textAt(ctx, `Total ${num(manifest.reduce((n, r) => n + (Number(r.qty) || 0), 0), 0)} Nos in ${manifest.length} line${manifest.length === 1 ? '' : 's'}`, M + 4, ctx.y, { size: 8, medium: true, color: GREY });
      textAt(ctx, `${num(m.qty, 2)} MT`, M, ctx.y, { size: 9, bold: true, align: 'right', width: A4.w - 2 * M });
      ctx.y -= 6;
    }
  } else {
    tableRow(ctx, cols, m.priced
      ? [
        { text: '1' },
        { text: m.item.name, sub: m.item.note },
        { text: m.item.hsn || '-' },
        { text: num(m.qty, 2) },
        { text: inr(m.rate) },
        { text: m.gst === null ? 'not set' : `${m.gst}%` },
        { text: inr(m.basic) },
      ]
      : [
        { text: '1' },
        { text: m.item.name, sub: m.item.note },
        // The summary row has no finish of its own: it is the tonnage line, and
        // the finish belongs to the pieces above it.
        { text: '-' },
        { text: `${num(m.qty, 2)} MT` },
        { text: m.date },
        { text: vehicle ? vehicle[1] : '-' },
      ], M, () => {});
  }
  ctx.y -= 12;

  // Totals, right-aligned under the amount column: the way every Indian invoice
  // has read since paper.
  const boxW = 232;
  const bx = A4.w - M - boxW;
  if (m.priced) {
    const line = (label: string, value: string, strong = false) => {
      textAt(ctx, label, bx, ctx.y - 12, { size: strong ? 9 : 8.2, bold: strong, color: strong ? INK : GREY });
      textAt(ctx, value, bx, ctx.y - 12, { size: strong ? 9.4 : 8.4, bold: strong, align: 'right', width: boxW });
      ctx.y -= strong ? 18 : 13;
    };
    rule(ctx, ctx.y + 4, 0.4, LINE, bx, A4.w - M);
    ctx.y -= 8;
    line('Taxable value', inr(m.basic));
    if (m.tax === null) {
      line('GST', 'percent not set on the order');
    } else if (m.split === 'intra') {
      const { cgst, sgst } = splitTax(m.tax);
      const half = m.gst === null ? 0 : m.gst / 2;
      line(`CGST @ ${num(half, 2).replace(/\.00$/, '')}%`, inr(cgst));
      line(`SGST @ ${num(half, 2).replace(/\.00$/, '')}%`, inr(sgst));
    } else if (m.split === 'inter') {
      line(`IGST @ ${m.gst}%`, inr(m.tax));
    } else {
      line(`GST @ ${m.gst}%`, inr(m.tax));
    }
    rule(ctx, ctx.y + 6, 0.6, LINE, bx, A4.w - M);
    ctx.y -= 4;
    line('Invoice total', inr(m.total), true);
  } else {
    // A challan has no value to total. Say what the sheet is - goods gone out,
    // the order and batch they travel against, no tax - and put the one free line
    // the office typed under it. An apology about a missing rate belongs on a
    // screen, not on paper that goes out with a lorry. The box grows with the
    // remark (one line or two, measured, never drawn past its own edge).
    const remark = String(m.challanRemark || '').trim();
    const remarkLines = remark ? wrap(ctx.font, 8, remark, A4.w - 2 * M - 16).slice(0, 2) : [];
    // Two fixed lines, then the typed ones. Their baseline offsets are the only
    // geometry there is, and the box is sized from the lowest of them - so a
    // remark can never be drawn past the edge of the box that holds it.
    const remarkAt = remarkLines.map((_, i) => 36 + i * 10);
    const boxH = Math.max(30, remarkAt.length ? remarkAt[remarkAt.length - 1] + 8 : 0);
    const top = ctx.y;
    fillBox(ctx, M, top - boxH, A4.w - 2 * M, boxH, SOFT, LINE);
    textAt(ctx, `Goods dispatched against order ${m.orderId}${m.batch ? ` / ${m.batch}` : ''} - not sold, so no value and no tax.`,
      M + 8, top - 13, { size: 8, color: GREY });
    textAt(ctx, 'To be read with the delivery challan / packing list above.',
      M + 8, top - 23, { size: 7.2, color: GREY });
    remarkLines.forEach((line, i) => textAt(ctx, line, M + 8, top - remarkAt[i], { size: 8, medium: true, color: INK }));
    ctx.y -= boxH + 12;
  }

  if (m.priced && m.total !== null) {
    textAt(ctx, 'Amount in words', M, ctx.y - 2, { size: 7.2, color: LIGHT });
    const words = wrap(ctx.font, 8, amountInWords(m.total), A4.w - 2 * M - 150);
    words.slice(0, 2).forEach((w, i) => {
      textAt(ctx, i === 0 ? w : w, M, ctx.y - 13 - i * 10, { size: 8.4, medium: true });
    });
    ctx.y -= 13 + Math.min(2, words.length) * 10 + 8;
  }

  // References: transport and the numbers a transporter quotes.
  if (m.refs.length) {
    const rows = Math.ceil(m.refs.length / 2);
    const cellH = 15;
    const boxH = rows * cellH + 22;
    if (ensure(ctx, boxH + 10, () => {})) { /* new page already has room */ }
    fillBox(ctx, M, ctx.y - boxH, A4.w - 2 * M, boxH, WHITE, LINE);
    textAt(ctx, 'TRANSPORT & REFERENCES', M + 8, ctx.y - 12, { size: 6.8, bold: true, color: LIGHT });
    const colW = (A4.w - 2 * M) / 2;
    m.refs.forEach(([k, v], i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = M + 8 + col * (colW - 4);
      const y = ctx.y - 27 - row * cellH;
      textAt(ctx, k, x, y, { size: 7.4, color: GREY });
      textAt(ctx, v || '-', x + 82, y, { size: 7.8 });
    });
    ctx.y -= boxH + 12;
  }

  // Bank, terms and the declaration - the three blocks an accounts department
  // puts under every invoice. They print only when somebody filled them in.
  const hasBank = m.bank.length > 0;
  if (hasBank || m.terms) {
    const w = hasBank && m.terms ? (A4.w - 2 * M - 12) / 2 : A4.w - 2 * M;
    const termLines = m.terms ? wrap(ctx.font, 7.4, m.terms, w - 16) : [];
    const bankLines = m.bank.length;
    const h = Math.max(bankLines * 10 + 22, termLines.length * 9.4 + 22);
    ensure(ctx, h + 10, () => {});
    if (hasBank) {
      fillBox(ctx, M, ctx.y - h, w, h, WHITE, LINE);
      textAt(ctx, 'BANK DETAILS', M + 8, ctx.y - 12, { size: 6.8, bold: true, color: LIGHT });
      m.bank.forEach(([k, v], i) => {
        textAt(ctx, k, M + 8, ctx.y - 25 - i * 10, { size: 7.4, color: GREY });
        textAt(ctx, v, M + 78, ctx.y - 25 - i * 10, { size: 7.8, medium: true });
      });
    }
    if (m.terms) {
      const tx = hasBank ? M + w + 12 : M;
      fillBox(ctx, tx, ctx.y - h, w, h, WHITE, LINE);
      textAt(ctx, 'TERMS & CONDITIONS', tx + 8, ctx.y - 12, { size: 6.8, bold: true, color: LIGHT });
      termLines.slice(0, 6).forEach((l, i) => textAt(ctx, l, tx + 8, ctx.y - 25 - i * 9.4, { size: 7.4, color: GREY }));
    }
    ctx.y -= h + 10;
  }

  if (m.declaration) {
    const lines = wrap(ctx.font, 7.2, m.declaration, A4.w - 2 * M - 16);
    const h = lines.length * 9 + 14;
    ensure(ctx, h + 10, () => {});
    textAt(ctx, 'DECLARATION', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    lines.slice(0, 3).forEach((l, i) => textAt(ctx, l, M, ctx.y - 19 - i * 9, { size: 7.2, color: GREY }));
    ctx.y -= h;
  }

  if (m.notes) {
    const lines = wrap(ctx.font, 7.6, m.notes, A4.w - 2 * M - 16);
    const h = lines.length * 9.4 + 14;
    ensure(ctx, h + 10, () => {});
    textAt(ctx, 'NOTES', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    lines.slice(0, 4).forEach((l, i) => textAt(ctx, l, M, ctx.y - 19 - i * 9.4, { size: 7.6 }));
    ctx.y -= h;
  }

  // Signatures sit at the foot of the page whatever else is on it, so the two
  // boxes always line up with each other.
  const sigH = 62;
  const sigY = Math.max(Math.min(ctx.y - sigH, M + 128), M + 30);
  const sigW = (A4.w - 2 * M - 12) / 2;
  textAt(ctx, 'Customer acknowledgement', M, sigY + 40, { size: 7.4, color: GREY });
  textAt(ctx, 'Name, signature & date', M, sigY + 4, { size: 7.2, color: LIGHT });
  rule(ctx, sigY + 18, 0.5, LINE, M, M + sigW);
  const rx = M + sigW + 12;
  textAt(ctx, `For ${m.firm.name}`, rx, sigY + 40, { size: 8.4, bold: true });
  textAt(ctx, m.signatory || 'Authorised signatory', rx, sigY + 4, { size: 7.4, color: GREY });
  rule(ctx, sigY + 18, 0.5, LINE, rx, rx + sigW);
  textAt(ctx, 'This is a computer generated document.', M, sigY - 8, { size: 6.6, color: LIGHT });
}

function drawOrder(ctx: Ctx, m: OrderModel, logo?: PDFImage): void {
  masthead(ctx, m, {
    logo,
    right: [['As on', m.date], ['Order', m.orderId]],
  });

  const top = ctx.y;
  const half = (A4.w - 2 * M - 12) / 2;
  const leftH = partyBox(ctx, M, top, half, 'Customer', m.buyer);
  const rightH = partyBox(ctx, M + half + 12, top, half, 'Issued by', { name: m.firm.name, lines: m.firm.lines, gstin: m.firm.gstin });
  ctx.y = top - Math.max(leftH, rightH) - 14;

  // Particulars: four label/value pairs across, wrapping down. A 4-column grid
  // of 12 facts is the densest honest shape for one screenful of context.
  const cols = 4;
  const cellW = (A4.w - 2 * M) / cols;
  const rows = Math.ceil(m.particulars.length / cols);
  const gridH = rows * 26 + 16;
  ensure(ctx, gridH + 10, () => {});
  fillBox(ctx, M, ctx.y - gridH, A4.w - 2 * M, gridH, WHITE, LINE);
  textAt(ctx, 'PARTICULARS', M + 8, ctx.y - 12, { size: 6.8, bold: true, color: LIGHT });
  m.particulars.forEach(([k, v], i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = M + 8 + col * cellW;
    const y = ctx.y - 30 - row * 26;
    textAt(ctx, k.toUpperCase(), x, y, { size: 6.4, color: LIGHT });
    textAt(ctx, v || '-', x, y - 10, { size: 8.4, medium: true });
  });
  ctx.y -= gridH + 14;

  // Stages - the office's instrument, so the customer's copy does not have one.
  if (!m.customer) {
  const stageCols: Col[] = [
    { label: 'Stage', w: 170 },
    { label: 'Department', w: 110 },
    { label: 'Planned', w: 90, align: 'right' },
    { label: 'Actual', w: 90, align: 'right' },
    { label: 'Against plan', w: 0, align: 'right' },
  ];
  stageCols[4].w = A4.w - 2 * M - stageCols.reduce((s, c, i) => s + (i === 4 ? 0 : c.w), 0);
  ensure(ctx, 60, () => {});
  textAt(ctx, 'STAGES', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
  ctx.y -= 14;
  tableHead(ctx, stageCols, M);
  for (const row of m.stages) {
    tableRow(ctx, stageCols, row.map((text) => ({ text })), M, () => {});
  }
  ctx.y -= 14;
  }

  if (m.lorries.length) {
    const colsL: Col[] = [
      { label: 'Dispatch', w: 88 },
      { label: 'Date', w: 76, align: 'right' },
      { label: 'Qty (MT)', w: 58, align: 'right' },
      { label: 'Vehicle', w: 104 },
      { label: 'Invoice', w: 100 },
      { label: 'Transporter', w: 0 },
    ];
    colsL[5].w = A4.w - 2 * M - colsL.reduce((s, c, i) => s + (i === 5 ? 0 : c.w), 0);
    ensure(ctx, 60, () => {});
    textAt(ctx, m.customer ? 'DELIVERIES' : 'LORRIES', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    ctx.y -= 14;
    tableHead(ctx, colsL, M);
    for (const row of m.lorries) tableRow(ctx, colsL, row.map((text) => ({ text })), M, () => {});
    ctx.y -= 14;
  }

  if (m.notes) {
    const lines = wrap(ctx.font, 7.8, m.notes, A4.w - 2 * M);
    ensure(ctx, lines.length * 10 + 20, () => {});
    textAt(ctx, 'NOTES', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    lines.slice(0, 6).forEach((l, i) => textAt(ctx, l, M, ctx.y - 19 - i * 10, { size: 7.8 }));
    ctx.y -= lines.length * 10 + 18;
  }

  const sigY = Math.max(Math.min(ctx.y - 60, M + 128), M + 30);
  const sigW = (A4.w - 2 * M - 24) / 3;
  const labels: Array<[string, string]> = [
    [`For ${m.firm.name}`, 'Authorised signatory'],
    ['Checked by', 'Name & date'],
    ['Customer acknowledgement', 'Name & date'],
  ];
  labels.forEach(([a, b], i) => {
    const x = M + i * (sigW + 12);
    textAt(ctx, a, x, sigY + 40, { size: 8.2, bold: true });
    textAt(ctx, b, x, sigY + 4, { size: 7.2, color: LIGHT });
    rule(ctx, sigY + 18, 0.5, LINE, x, x + sigW);
  });
}

/* ── the quotation ─────────────────────────────────────────── */

/**
 * The quote is the one document the customer shops around with, so it has to be
 * the clearest paper the shop sends: the lines, the money, and the date after
 * which the price is not real.
 *
 * Two deliberate choices. The validity sits in its own box beside the total,
 * because it is the second thing an accounts desk looks for after the number.
 * And the totals show overhead as its own row rather than folded into the rate -
 * a customer comparing two quotes deserves to see what the structure cost and
 * what the shop charged to supply it.
 */
function drawQuote(ctx: Ctx, m: QuoteModel, logo?: PDFImage): void {
  masthead(ctx, m, {
    logo,
    right: [['Date', m.date], ['Ref', m.docNo]],
  });

  const top = ctx.y;
  const half = (A4.w - 2 * M - 12) / 2;
  const leftH = partyBox(ctx, M, top, half, 'Quoted to', m.buyer);
  const rightH = partyBox(ctx, M + half + 12, top, half, 'From', { name: m.firm.name, lines: m.firm.lines, gstin: m.firm.gstin });
  ctx.y = top - Math.max(leftH, rightH) - 14;

  // What the offer is about, in one line of facts rather than a grid: a quote
  // has far less context than an order, and a grid of four would be mostly empty.
  if (m.particulars.length) {
    ensure(ctx, 34, () => {});
    fillBox(ctx, M, ctx.y - 26, A4.w - 2 * M, 26, WHITE, LINE);
    const cellW = (A4.w - 2 * M) / Math.max(1, m.particulars.length);
    m.particulars.forEach(([k, v], i) => {
      const x = M + 8 + i * cellW;
      textAt(ctx, k.toUpperCase(), x, ctx.y - 10, { size: 6.4, color: LIGHT });
      textAt(ctx, v || '-', x, ctx.y - 21, { size: 8.4, medium: true });
    });
    ctx.y -= 26 + 14;
  }

  // The offer itself.
  const cols: Col[] = [
    { label: '#', w: 24 },
    { label: 'Description', w: 0 },
    { label: 'HSN', w: 62 },
    { label: 'Qty', w: 46, align: 'right' },
    { label: 'Unit', w: 40 },
    { label: 'Rate', w: 76, align: 'right' },
    { label: 'Amount', w: 92, align: 'right' },
  ];
  cols[1].w = A4.w - 2 * M - cols.reduce((s, c, i) => s + (i === 1 ? 0 : c.w), 0);
  ensure(ctx, 40, () => {});
  tableHead(ctx, cols, M);
  m.lines.forEach((l, i) => {
    tableRow(ctx, cols, [
      { text: String(i + 1) },
      { text: l.description },
      { text: l.hsn || '-' },
      { text: l.qty },
      { text: l.unit || '-' },
      { text: l.rate },
      { text: l.amount },
    ], M, () => {});
  });
  ctx.y -= 10;

  // The money, right-aligned under the amount column, and the validity beside it
  // where it cannot be missed.
  const boxW = 232;
  const boxX = A4.w - M - boxW;
  const rows = m.totals.length;
  const boxH = rows * 15 + 14;
  ensure(ctx, Math.max(boxH, 52) + 24, () => {});
  const boxTop = ctx.y;
  fillBox(ctx, boxX, boxTop - boxH, boxW, boxH, SOFT, LINE);
  m.totals.forEach(([k, v, strong], i) => {
    const y = boxTop - 17 - i * 15;
    textAt(ctx, k, boxX + 8, y, { size: strong ? 8.4 : 7.8, bold: !!strong, color: strong ? INK : GREY });
    // `align: 'right'` adds the width to x, so the anchor is the left edge of the
    // money column and the width carries it to the box's right edge. Passing the
    // right edge as x as well drew every figure off the page - the labels printed
    // and the amounts did not, which is exactly what a totals box must not do.
    textAt(ctx, v, boxX + 8, y, { size: strong ? 9.4 : 8.2, bold: !!strong, align: 'right', width: boxW - 16 });
  });

  // The validity box, on the left, level with the money.
  if (m.validity) {
    const vW = A4.w - 2 * M - boxW - 12;
    const vH = 40;
    fillBox(ctx, M, boxTop - vH, vW, vH, WHITE, LINE);
    textAt(ctx, 'VALIDITY', M + 8, boxTop - 13, { size: 6.4, bold: true, color: LIGHT });
    const lines = wrap(ctx.bold, 9.6, m.validity, vW - 16);
    lines.slice(0, 2).forEach((l, i) => textAt(ctx, l, M + 8, boxTop - 26 - i * 11, { size: 9.6, bold: true }));
  }
  ctx.y = Math.min(boxTop - boxH, boxTop - 40) - 16;

  if (m.notes) {
    const lines = wrap(ctx.font, 7.8, m.notes, A4.w - 2 * M);
    ensure(ctx, lines.length * 10 + 20, () => {});
    textAt(ctx, 'NOTES', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    lines.slice(0, 6).forEach((l, i) => textAt(ctx, l, M, ctx.y - 19 - i * 10, { size: 7.8 }));
    ctx.y -= lines.length * 10 + 18;
  }

  if (m.terms) {
    const lines = wrap(ctx.font, 7.2, m.terms, A4.w - 2 * M);
    ensure(ctx, lines.length * 9 + 20, () => {});
    textAt(ctx, 'TERMS', M, ctx.y - 8, { size: 6.8, bold: true, color: LIGHT });
    lines.slice(0, 14).forEach((l, i) => textAt(ctx, l, M, ctx.y - 18 - i * 9, { size: 7.2, color: GREY }));
    ctx.y -= Math.min(14, lines.length) * 9 + 18;
  }

  // Two signatures, not three: a quotation is accepted by the customer, not
  // checked by a floor.
  const sigY = Math.max(Math.min(ctx.y - 54, M + 120), M + 28);
  const sigW = (A4.w - 2 * M - 24) / 2;
  const labels: Array<[string, string]> = [
    [`For ${m.firm.name}`, m.signatory || 'Authorised signatory'],
    ['Accepted by the customer', 'Name, signature & date'],
  ];
  labels.forEach(([a, b], i) => {
    const x = M + i * (sigW + 12);
    textAt(ctx, a, x, sigY + 40, { size: 8.2, bold: true });
    textAt(ctx, b, x, sigY + 4, { size: 7.2, color: LIGHT });
    rule(ctx, sigY + 18, 0.5, LINE, x, x + sigW);
  });
}

/* ── the statement of account ──────────────────────────────── */

/**
 * Invoices down the page, four figures across the top.
 *
 * The temptation on a statement is to print one row per order and call the
 * difference an outstanding amount. That is a report, not a statement: a
 * customer's accounts desk reconciles against *documents* - the invoice numbers
 * it already has - so the rows are invoices and the totals add up the same
 * numbers it will.
 */
function drawStatement(
  ctx: Ctx,
  m: StatementModel,
  footer: (page: PDFPage, n: number) => void,
  logo?: PDFImage,
): void {
  masthead(ctx, m, { logo, right: [['As on', m.date]] });

  const top = ctx.y;
  const half = (A4.w - 2 * M - 12) / 2;
  const leftH = partyBox(ctx, M, top, half, 'Statement for', m.buyer);
  const rightH = partyBox(ctx, M + half + 12, top, half, 'From', {
    name: m.firm.name, lines: m.firm.lines, gstin: m.firm.gstin,
  });
  ctx.y = top - Math.max(leftH, rightH) - 14;

  // The four figures. They are the reason somebody opens this file: how much is
  // ordered, how much has been invoiced, and what is left to invoice.
  const cells = m.summary;
  const cw = (A4.w - 2 * M) / Math.max(1, cells.length);
  const h = 42;
  ensure(ctx, h + 20, footer);
  fillBox(ctx, M, ctx.y - h, A4.w - 2 * M, h, WHITE, LINE);
  cells.forEach(([k, v], i) => {
    const x = M + 10 + i * cw;
    if (i > 0) ctx.page.drawLine({ start: { x: M + i * cw, y: ctx.y - h + 8 }, end: { x: M + i * cw, y: ctx.y - 8 }, thickness: 0.5, color: LINE });
    textAt(ctx, k.toUpperCase(), x, ctx.y - 14, { size: 6.4, bold: true, color: LIGHT });
    textAt(ctx, v, x, ctx.y - 30, { size: 11, medium: true });
  });
  ctx.y -= h + 14;

  const cols: Col[] = [
    { label: 'Invoice', w: 104 },
    { label: 'Date', w: 62 },
    { label: 'Order', w: 84 },
    { label: 'Qty (MT)', w: 54, align: 'right' },
    { label: 'Rate', w: 62, align: 'right' },
    { label: 'Taxable', w: 74, align: 'right' },
    { label: 'GST', w: 44, align: 'right' },
    { label: 'Total', w: 0, align: 'right' },
  ];
  cols[7].w = A4.w - 2 * M - cols.reduce((s, c, i) => s + (i === 7 ? 0 : c.w), 0);

  tableHead(ctx, cols, M);
  if (!m.rows.length) {
    ctx.y -= 22;
    textAt(ctx, 'No invoice has been raised against this customer yet.', M + 5, ctx.y, { size: 8, color: GREY });
    ctx.y -= 10;
  }
  for (const r of m.rows) {
    tableRow(ctx, cols, [
      { text: r.no, sub: r.project || undefined },
      { text: r.date },
      { text: r.order },
      { text: num(r.qty, 2) },
      { text: r.rate === null ? 'not priced' : inr(r.rate) },
      { text: inr(r.basic) },
      { text: r.total === null ? '-' : inr(r.tax) },
      { text: inr(r.total) },
    ], M, footer);
  }

  // The totals row, in the same columns the reader has been adding down.
  const sum = (k: 'qty' | 'basic' | 'tax' | 'total') => m.rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const totalRow = () => {
    const y = ctx.y;
    ctx.page.drawRectangle({ x: M, y: y - 20, width: A4.w - 2 * M, height: 20, color: SOFT });
    textAt(ctx, 'TOTAL INVOICED', M + 5, y - 13, { size: 7.2, bold: true });
    const xOf = (i: number) => M + cols.slice(0, i).reduce((s, c) => s + c.w, 0);
    const rightOf = (i: number, text: string) => textAt(ctx, text, xOf(i) + 4, y - 13,
      { size: 8, bold: true, align: 'right', width: cols[i].w - 10 });
    rightOf(3, num(sum('qty'), 2));
    rightOf(5, inr(sum('basic')));
    rightOf(6, inr(sum('tax')));
    rightOf(7, inr(sum('total')));
    ctx.y = y - 20;
    rule(ctx, ctx.y, 0.6, LINE);
  };
  if (ensure(ctx, 30, footer)) tableHead(ctx, cols, M);
  totalRow();

  if (m.note) {
    ctx.y -= 16;
    const lines = wrap(ctx.font, 7.8, m.note, A4.w - 2 * M);
    ensure(ctx, lines.length * 10 + 16, footer);
    lines.forEach((l, i) => textAt(ctx, l, M, ctx.y - i * 10, { size: 7.8, color: GREY }));
    ctx.y -= lines.length * 10 + 6;
  }

  if (m.terms) {
    ctx.y -= 14;
    const lines = wrap(ctx.font, 7.4, m.terms, A4.w - 2 * M);
    const show = lines.slice(0, 5);
    ensure(ctx, show.length * 9.6 + 18, footer);
    textAt(ctx, 'TERMS', M, ctx.y - 8, { size: 6.6, bold: true, color: LIGHT });
    show.forEach((l, i) => textAt(ctx, l, M, ctx.y - 19 - i * 9.6, { size: 7.4, color: GREY }));
    ctx.y -= show.length * 9.6 + 16;
  }

  const sigY = Math.max(Math.min(ctx.y - 54, M + 120), M + 26);
  const sigW = (A4.w - 2 * M - 24) / 2;
  [
    [`For ${m.firm.name}`, 'Authorised signatory'],
    ['Customer acknowledgement', 'Name & date'],
  ].forEach(([a, b], i) => {
    const x = M + i * (sigW + 24);
    textAt(ctx, a, x, sigY + 38, { size: 8.2, bold: true });
    textAt(ctx, b, x, sigY + 4, { size: 7.2, color: LIGHT });
    rule(ctx, sigY + 18, 0.5, LINE, x, x + sigW);
  });
}
