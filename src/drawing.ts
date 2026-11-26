/**
 * The drawing check.
 *
 * A CAD export is not a picture: every title-block field, every BOM line and
 * every dimension is text with coordinates, so the sheet can be read and
 * compared with what a controlled drawing must have. The browser does the
 * reading (pdf.js, lazily, only when a PDF is attached) and this module does the
 * judging, on the server, so the report cannot be edited before it is stored.
 *
 * Nothing here is clever about engineering: it cannot say whether 40 mm should
 * have been 45. What it can say is whether the drawing is *controllable* —
 * number, revision, sheet count, title agreeing between sheets, a BOM that adds
 * up, the views that were promised, dimensions on the views, and a weight that
 * is physically believable.
 */

export type TextItem = { x: number; y: number; t: string };
export type PageText = { w: number; h: number; items: TextItem[] };

export type Check = {
  id: string;
  level: 'pass' | 'warn' | 'fail';
  title: string;
  detail?: string;
};

export type BomRow = { no: number; desc: string; qty: number };

export type DrawingMeta = {
  pages: number;
  sheet: string;
  drawingNo: string | null;
  rev: string | null;
  title: string | null;
  client: string | null;
  sheetNo: string | null;
  scale: string | null;
  date: string | null;
  bom: BomRow[];
  pieces: number;
  views: string[];
  dims: number;
  perPieceKg: number | null;
};

export type DrawingReport = {
  checks: Check[];
  fails: number;
  warns: number;
  passes: number;
  meta: DrawingMeta;
};

const norm = (s: string) => String(s || '').replace(/\s+/g, ' ').trim();
const upper = (s: string) => norm(s).toUpperCase();

/** ISO sheet sizes in mm (portrait), with the tolerance a CAD export deserves. */
const SHEETS: Array<[string, number, number]> = [
  ['A0', 841, 1189],
  ['A1', 594, 841],
  ['A2', 420, 594],
  ['A3', 297, 420],
  ['A4', 210, 297],
];

export function sheetSize(wPt: number, hPt: number): string {
  const w = (wPt / 72) * 25.4;
  const h = (hPt / 72) * 25.4;
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  for (const [name, sw, sl] of SHEETS) {
    if (Math.abs(short - sw) <= 6 && Math.abs(long - sl) <= 6) return name;
  }
  return `${Math.round(w)}x${Math.round(h)}mm`;
}

/**
 * Group items into printed lines.
 *
 * The export hands text over in drawing order, not reading order: the balloon
 * numbers over the isometric sit between two BOM rows. Anything that reasons
 * about a line has to rebuild the line first, by y (top to bottom), then x.
 */
type Line = { y: number; items: TextItem[]; text: string };

function linesOf(page: PageText): Line[] {
  const sorted = [...page.items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= 4) last.items.push(it);
    else lines.push({ y: it.y, items: [it], text: '' });
  }
  for (const l of lines) l.text = norm(l.items.sort((a, b) => a.x - b.x).map((i) => i.t).join(' '));
  return lines;
}

/**
 * The title block is the bottom-right corner — the ISO place for it, and where
 * this shop's template puts it. Reading the whole bottom band instead pulled the
 * general notes (bottom-left) and the BOM tail into the fields: "CLIENT NAME"
 * came back with the grid letters and the owner stamp attached.
 */
const inTitleBlock = (it: TextItem, page: PageText) =>
  it.y < page.h * 0.2 && it.x > page.w * 0.55;

const LABELS = [
  'DRAWING NO.', 'SHEET NO.', 'REV. NO.', 'SCALE', 'SHEET SIZE', 'DRAWING TITLE',
  'PROJECT NAME', 'CLIENT NAME', 'LOCATION', 'DATE',
  // Not fields we read, but they end one: the sign-off row sits beside CLIENT.
  'CHECK', 'APPROVED', 'DRAWN', 'SIGNATURE', 'DESCRIPTION(REVISION)',
];

/** `LABEL : value ...` up to the next label, which may be on the next line. */
function field(text: string, label: string): string | null {
  const t = norm(text);
  const i = t.indexOf(label);
  if (i < 0) return null;
  let rest = t.slice(i + label.length);
  rest = rest.replace(/^\s*:?-?\s*/, '');
  const stops = LABELS.filter((l) => l !== label)
    .map((l) => rest.indexOf(l))
    .filter((n) => n >= 0)
    .sort((a, b) => a - b);
  if (stops.length) rest = rest.slice(0, stops[0]);
  // A title block never holds a one-character value; those are grid refs (A-H,
  // 1-6) that the export writes inside the same band.
  const v = rest.split(/\s+/).filter((w) => w.length > 1).join(' ')
    .replace(/[|:]+$/, '').trim();
  return v || null;
}

/**
 * Only the items *inside* the block are read, never the whole line: a general
 * note that happens to share a y with a dash in the revision table would
 * otherwise arrive attached to the drawing title.
 */
function titleText(page: PageText): string {
  return linesOf(page)
    .map((l) => l.items.filter((i) => inTitleBlock(i, page)).map((i) => i.t))
    .filter((parts) => parts.length)
    .map((parts) => norm(parts.join(' ')))
    .join(' ');
}

/**
 * The revision rows live in the revision table, left of the title fields: R0, R1…
 * read from there, so a radius dimension "R5" somewhere on the sheet cannot pass
 * itself off as revision 5.
 */
const inRevTable = (it: TextItem, page: PageText) =>
  it.y < page.h * 0.24 && it.x > page.w * 0.15 && it.x < page.w * 0.5;

function revHistory(revText: string): string[] {
  return [...revText.matchAll(/\bR(\d{1,2})\b/g)].map((m) => `R${m[1]}`);
}

const revRank = (r: string | null) => {
  const m = /^R(\d{1,2})$/i.exec(String(r || ''));
  return m ? Number(m[1]) : -1;
};

const SECTION = /THK|X\d|L-\d|SHS|CS\s|PLATE|CLAMP|BOLT|NUT|WASHER|CHANNEL|ANGLE|PIPE|FLAT|ROD/i;

/**
 * The BOM is a column, not a paragraph. Its rows sit between the header's left
 * edge and a few hundred points right of it, and the balloon numbers floating
 * over the isometric sit outside that window — reading the whole line instead
 * pulled item 1 into the header and lost it, and read balloons as quantities.
 */
function parseBom(page: PageText): { rows: BomRow[]; badQty: number[]; dupes: BomRow[][] } {
  const lines = linesOf(page);
  const head = lines.find((l) => /ITEM\s*NO/i.test(l.text) && /QTY/i.test(l.text));
  if (!head) return { rows: [], badQty: [], dupes: [] };
  const xs = head.items.map((i) => i.x);
  const x0 = Math.min(...xs) - 15;
  const x1 = Math.max(...xs) + 120;

  const parsed: BomRow[] = [];
  const badQty: number[] = [];
  for (const line of lines) {
    if (line.y >= head.y - 4) continue;          // the header and above
    if (line.y < page.h * 0.18) continue;        // the title block
    const inside = line.items.filter((i) => i.x >= x0 && i.x <= x1);
    if (!inside.length) continue;
    const text = norm(inside.sort((a, b) => a.x - b.x).map((i) => i.t).join(' '));
    const m = /^(\d{1,3})\s+(\S.*?)\s+(\d{1,4})$/.exec(text);
    if (!m) continue;
    const no = Number(m[1]);
    const desc = norm(m[2]);
    if (/ITEM|PART/i.test(desc)) continue;
    const qty = Number(m[3]);
    parsed.push({ no, desc, qty });
    if (!(qty > 0)) badQty.push(no);
  }
  const byDesc = new Map<string, BomRow[]>();
  for (const r of parsed) {
    const k = upper(r.desc);
    byDesc.set(k, [...(byDesc.get(k) || []), r]);
  }
  return { rows: parsed, badQty, dupes: [...byDesc.values()].filter((v) => v.length > 1) };
}

/** View labels: "TOP VIEW", "SIDE VIEW", "ISOMETRIC VIEW", "FRONT VIEW"… */
function viewsOf(items: TextItem[]): string[] {
  const found: string[] = [];
  const words = ['FRONT', 'SIDE', 'TOP', 'REAR', 'BOTTOM', 'ISOMETRIC', 'ISO', 'ELEVATION', 'PLAN'];
  for (const it of items) {
    const t = upper(it.t);
    for (const w of words) {
      if (new RegExp(`^${w}\\s*(VIEW)?$`).test(t) || new RegExp(`\\b${w}\\s+VIEW\\b`).test(t)) {
        if (!found.includes(w)) found.push(w);
      }
    }
  }
  return found;
}

/**
 * Dimensions: a bare number (or an angle) inside the drawing area. Anything with
 * a letter in it is a note — "IS 2062", "E7018" — and the title block is its own
 * box, so both are excluded rather than counted as dimensions.
 */
function dimsOf(page: PageText): number {
  let n = 0;
  for (const it of page.items) {
    if (inTitleBlock(it, page)) continue;
    if (!/^(\d{2,6}(\.\d+)?|R?\d+(\.\d+)?°|Ø\d+(\.\d+)?)$/.test(it.t.trim())) continue;
    n += 1;
  }
  return n;
}

/**
 * The two numbers the customer never sends and the designer always knows.
 * `pieces` is 0 when the BOM could not be read, so the per-piece sanity check
 * simply does not run instead of dividing by nothing.
 */
function materialChecks(opts: { weightKg: number | null; grade: string | null }, pieces: number): Check[] {
  const out: Check[] = [];
  const add = (id: string, level: Check['level'], title: string, detail?: string) =>
    out.push({ id, level, title, detail });
  const weightKg = Number.isFinite(Number(opts.weightKg)) && Number(opts.weightKg) > 0 ? Number(opts.weightKg) : null;
  const perPieceKg = weightKg && pieces ? weightKg / pieces : null;

  if (!weightKg) {
    add('weight', 'fail', 'Weight (kg) not provided', 'Weight is required for material planning.');
  } else if (perPieceKg && (perPieceKg < 0.02 || perPieceKg > 400)) {
    add('weight', 'fail', `Weight looks incorrect — ${perPieceKg.toFixed(2)} kg per piece`,
      `${weightKg} kg ÷ ${pieces} pieces. Reconcile the BOM quantity with the weight.`);
  } else {
    add('weight', 'pass',
      perPieceKg ? `${weightKg} kg — ${perPieceKg.toFixed(2)} kg per piece (${pieces} pieces)` : `${weightKg} kg`);
  }

  if (!opts.grade) {
    add('grade', 'fail', 'Material grade not provided');
  } else if (GRADES.includes(upper(opts.grade))) {
    add('grade', 'pass', `Grade ${opts.grade}`);
  } else {
    add('grade', 'warn', `“${opts.grade}” is a new grade`, 'Add it to the material master and update the list.');
  }
  return out;
}

/** Wrap the checks up with their counts. */
function finish(checks: Check[], meta: DrawingMeta): DrawingReport {
  return {
    checks,
    fails: checks.filter((c) => c.level === 'fail').length,
    warns: checks.filter((c) => c.level === 'warn').length,
    passes: checks.filter((c) => c.level === 'pass').length,
    meta,
  };
}

/**
 * For a file that is not a drawing — a PO, a photo, a sheet. There is no title
 * block to read, so only the two numbers are judged.
 */
export function checkAttachment(opts: { weightKg: number | null; grade: string | null }): DrawingReport {
  const checks = materialChecks(opts, 0);
  checks.unshift({ id: 'kind', level: 'pass', title: 'This is not a drawing PDF — only weight and grade were checked' });
  return finish(checks, {
    pages: 1, sheet: '—', drawingNo: null, rev: null, title: null, client: null, sheetNo: null,
    scale: null, date: null, bom: [], pieces: 0, views: [], dims: 0, perPieceKg: null,
  });
}

const GRADES = [
  'E250', 'E350', 'E410', 'MS', 'IS 2062', 'SS304', 'SS316', 'SS202', 'GI', 'ALUMINIUM', 'AL', 'CU', 'HDG',
];

/**
 * Judge one uploaded drawing. `weightKg` and `grade` are what the designer
 * filled in after the upload — they are not in the PDF, and without them the
 * material cannot be planned at all.
 */
export function checkDrawing(
  pages: PageText[],
  opts: { weightKg: number | null; grade: string | null },
): DrawingReport {
  const checks: Check[] = [];
  const add = (id: string, level: Check['level'], title: string, detail?: string) =>
    checks.push({ id, level, title, detail });

  const pageCount = pages.length;
  const p1 = pages[0];
  const last = pages[pages.length - 1];
  const size = p1 ? sheetSize(p1.w, p1.h) : '—';
  const t1 = p1 ? titleText(p1) : '';
  const tLast = last && last !== p1 ? titleText(last) : '';

  const drawingNo = field(t1, 'DRAWING NO.');
  const rev = field(t1, 'REV. NO.');
  const title = field(t1, 'DRAWING TITLE');
  // The sign-off initials (SRB, ARS) sit in the same row as the client name, so
  // a trailing 2–4 letter all-caps token is dropped from it.
  const client = (field(t1, 'CLIENT NAME') || '').split(/\s+/).filter((w) => w.length > 1)
    .filter((w, i, all) => !(i > 0 && /^[A-Z]{2,4}$/.test(w))).join(' ') || null;
  const sheetNo = field(t1, 'SHEET NO.');
  const scale = field(t1, 'SCALE');
  // The DATE label itself can fall outside the corner box while its value sits
  // inside it, so a bare dd/mm/yyyy in the block counts too.
  const date = field(t1, 'DATE') || (/(\d{1,2}\/\d{1,2}\/\d{4})/.exec(t1) || [])[1] || null;
  const sizeClaim = field(t1, 'SHEET SIZE');

  const bom = p1 ? parseBom(p1) : { rows: [], badQty: [], dupes: [] };
  const pieces = bom.rows.reduce((n, r) => n + r.qty, 0);
  const views = last ? viewsOf(last.items) : [];
  const dims = last ? dimsOf(last) : 0;
  const weightKg = Number.isFinite(Number(opts.weightKg)) ? Number(opts.weightKg) : null;
  const perPieceKg = weightKg && pieces ? weightKg / pieces : null;

  /* ── the sheet itself ─────────────────────────────────────────── */
  if (!p1 || !p1.items.length) {
    // Nothing to read: a scan, a photo, or a browser that could not parse it.
    // That is not a defect in the drawing — it only means the machine cannot
    // check this one, so the human check carries it. Saying "fail" here would
    // block every scanned drawing and teach the team to ignore the red.
    add('text_layer', 'warn', 'The machine could not read this file',
      'This looks like a scanned or photographed PDF. Export from CAD to run the full check; a human check is required for now.');
    checks.push(...materialChecks(opts, 0));
    return finish(checks, { pages: pageCount, sheet: size, drawingNo: null, rev: null, title: null, client: null, sheetNo: null, scale: null, date: null, bom: [], pieces: 0, views: [], dims: 0, perPieceKg: null });
  }
  add('text_layer', 'pass', 'Text found — the drawing can be read by the machine');

  if (pageCount === 2) {
    add('pages', 'pass', '2 sheets — as the SOP requires');
  } else {
    add('pages', 'warn', `${pageCount} sheet(s) found, 2 expected`,
      pageCount === 1 ? 'The BOM page or the views page appears to be missing.' : 'Extra sheets — check whether the set is complete.');
  }

  if (sizeClaim) {
    const claimed = upper(sizeClaim).replace(/[^A0-4]/g, '');
    if (claimed && /^A[0-4]$/.test(claimed) && claimed !== size) {
      add('sheet_size', 'fail', 'Sheet size does not match the title block',
        `Title block says ${claimed}, but the page is actually ${size}.`);
    } else {
      add('sheet_size', 'pass', `Sheet size ${size} — matches the title block`);
    }
  } else {
    add('sheet_size', 'warn', 'SHEET SIZE is blank in the title block', `The page is ${size}.`);
  }

  /* ── title block ─────────────────────────────────────────────── */
  if (drawingNo) {
    add('drawing_no', 'pass', `Drawing no. ${drawingNo}`);
  } else {
    add('drawing_no', 'fail', 'DRAWING NO. is blank', 'A drawing cannot be tracked without a number.');
  }

  if (sheetNo) {
    const m = /^(\d{1,3})\s*OF\s*(\d{1,3})$/i.exec(norm(sheetNo));
    if (!m) {
      add('sheet_no', 'warn', `Could not read SHEET NO.: “${sheetNo}”`);
    } else if (Number(m[1]) === 0 || Number(m[2]) === 0) {
      add('sheet_no', 'fail', `SHEET NO. is “${sheetNo}”`, 'It should read 01 OF 02 … 02 OF 02.');
    } else if (Number(m[2]) !== pageCount) {
      add('sheet_no', 'warn', `SHEET NO. “${sheetNo}”, but the file has ${pageCount} sheet(s)`);
    } else {
      add('sheet_no', 'pass', `Sheet ${sheetNo}`);
    }
  } else {
    add('sheet_no', 'fail', 'SHEET NO. is blank');
  }

  // The revision history is its own little table, left of the title fields.
  const hist = revHistory(
    p1 ? linesOf(p1).filter((l) => l.items.some((i) => inRevTable(i, p1))).map((l) => l.text).join(' ') + ' ' + t1 : '',
  );
  const top = hist.reduce((m, r) => (revRank(r) > revRank(m) ? r : m), hist[0] || null);
  if (!rev) {
    add('rev', 'fail', 'REV. NO. is blank');
  } else if (top && revRank(rev) < revRank(top)) {
    add('rev', 'fail', `Title block shows ${rev}, but the revision history goes up to ${top}`,
      'The title block should show the latest revision.');
  } else {
    add('rev', 'pass', `Revision ${rev}`);
  }

  if (title && tLast) {
    const t2 = field(tLast, 'DRAWING TITLE');
    if (t2 && upper(t2) !== upper(title)) {
      add('title_match', 'fail', 'The two sheets have different titles', `Sheet 1: “${title}” · Sheet ${pageCount}: “${t2}”`);
    } else {
      add('title_match', 'pass', 'Both sheets have the same title');
    }
  }

  if (!client) add('client', 'warn', 'CLIENT NAME is blank');
  if (scale && /N\.?T\.?S/i.test(scale)) {
    add('scale', 'warn', 'SCALE is “N.T.S.”', 'A fabrication drawing should carry a scale.');
  }

  /* ── BOM ─────────────────────────────────────────────────────── */
  if (!bom.rows.length) {
    add('bom', 'fail', 'BOM table not found (page 1)',
      'The machine could not find an “ITEM NO. … QTY.” table — the BOM should be on page 1.');
  } else {
    add('bom', 'pass', `BOM found — ${bom.rows.length} line(s), ${pieces} pieces`);
    const nos = bom.rows.map((r) => r.no);
    const expected = Array.from({ length: nos.length }, (_, i) => i + 1);
    if (nos.join() !== expected.join()) {
      add('bom_seq', 'fail', 'BOM item numbers are not sequential', `Found: ${nos.join(', ')}`);
    }
    if (bom.badQty.length) {
      add('bom_qty', 'fail', 'Some lines have a quantity of 0 or blank', `Item ${bom.badQty.join(', ')}`);
    }
    const vague = bom.rows.filter((r) => /^[-\s]*$/.test(r.desc) || !/[A-Z0-9]/i.test(r.desc));
    const noSection = bom.rows.filter((r) => !/THK|X\d|L-\d|SHS|CS\s|PLATE|CLAMP|BOLT|NUT|WASHER|CHANNEL|ANGLE/i.test(r.desc));
    if (vague.length) {
      add('bom_desc', 'warn', 'Some lines have a blank description', `Item ${vague.map((r) => r.no).join(', ')}`);
    } else if (noSection.length) {
      add('bom_desc', 'warn', 'Some materials have no size/THK specified',
        `Item ${noSection.map((r) => `${r.no} (${r.desc})`).join(', ')} — purchasing needs the size.`);
    } else {
      add('bom_desc', 'pass', 'Every BOM line has a material size/THK');
    }
    const dupeRows = bom.dupes;
    if (dupeRows.length) {
      add('bom_dupes', 'warn', 'The same material appears across multiple lines',
        dupeRows.map((g) => `item ${g.map((r) => r.no).join(', ')} → ${g[0].desc} (total ${g.reduce((n, r) => n + r.qty, 0)})`).join(' · '));
    }
  }

  /* ── views & dimensions ──────────────────────────────────────── */
  if (views.length) {
    const need = ['FRONT', 'SIDE', 'TOP'].filter((v) => !views.includes(v));
    const iso = !views.includes('ISOMETRIC') && !views.includes('ISO');
    if (need.length) {
      add('views', 'fail', `View missing: ${need.map((v) => v + ' VIEW').join(', ')}`,
        `Found: ${views.join(', ')}`);
    } else if (iso) {
      add('views', 'warn', 'ISOMETRIC VIEW label not found', `Found: ${views.join(', ')}`);
    } else {
      add('views', 'pass', `Views: ${views.join(', ')}`);
    }
  } else if (pages.length > 1) {
    add('views', 'fail', 'No FRONT/SIDE/TOP VIEW label found on any page');
  }

  if (pages.length > 1) {
    if (dims >= 6) add('dims', 'pass', `${dims} dimensions on the views page`);
    else add('dims', 'warn', `Only ${dims} dimension(s) found on the views page`, 'The dimensions appear incomplete.');
  }

  const units = pages.some((p) => /dimensions?\s+are\s+in\s+mm/i.test(p.items.map((i) => i.t).join(' ')));
  if (!units) add('units', 'warn', '“All dimensions are in mm” note not found');

  const stds = [...new Set((pages[0]?.items.map((i) => i.t).join(' ') || '').match(/IS\s?\d{3,4}/g) || [])];
  if (!stds.length) add('standards', 'warn', 'No IS standard reference found in the general notes');

  /* ── what only the designer knows ────────────────────────────── */
  checks.push(...materialChecks(opts, pieces));

  return finish(checks, {
    pages: pageCount,
    sheet: size,
    drawingNo,
    rev,
    title,
    client,
    sheetNo,
    scale,
    date,
    bom: bom.rows,
    pieces,
    views,
    dims,
    perPieceKg,
  });
}
