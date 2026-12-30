/* ── any file in, clean rows out ─────────────────────────────────
 * An order book reaches this office as whatever the buyer's machine had: an
 * Excel sheet, a PDF of that sheet somebody printed for a director, a Word
 * table typed by a clerk, a CSV from the ERP, or a sheet forwarded as text.
 * "Save it as CSV first" is asking the customer's staff to do our work, on a
 * phone, at 9pm. So the browser reads the file itself and sends the server only
 * clean rows, in the columns this book already understands.
 *
 * Excel and Word are zip containers with XML inside, so they need a zip reader
 * and a DOM, no library. A PDF that was printed from a sheet has text in it,
 * positioned cell by cell, so it can be put back into rows and columns. A scan
 * or a photograph has no text at all - that needs OCR, which guesses digits and
 * is exactly what an order book cannot afford - so those come back with a plain
 * message and the paste box, never a silent wrong import.
 */

class ImportError extends Error {}

const IMPORT_ACCEPT = '.xlsx,.xlsm,.xls,.csv,.tsv,.txt,.docx,.doc,.pdf';

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/* Bytes out of a DecompressionStream, without fetch or Response: jsdom has
   neither, and the smokes run this file. */
async function pumpStream(stream) {
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function inflateBytes(bytes, format) {
  const ds = new DecompressionStream(format);
  const done = pumpStream(ds.readable);
  const writer = ds.writable.getWriter();
  const fed = (async () => {
    await writer.write(bytes);
    await writer.close();
  })();
  const [, out] = await Promise.all([fed, done]);
  return out;
}

/* Zip entries say "deflate" and mean raw deflate; PDF says "FlateDecode" and
   means zlib. Both arrive here, so try the wrapped one and fall back. */
async function inflateAny(bytes) {
  try {
    return await inflateBytes(bytes, 'deflate');
  } catch {
    return await inflateBytes(bytes, 'deflate-raw');
  }
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/* One char per byte, so a string index is a byte offset. Chunked because
   String.fromCharCode has an argument limit. */
function latin1(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return out;
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return latin1(bytes);
  }
}

async function readZip(bytes) {
  let eocd = -1;
  const floor = Math.max(0, bytes.length - 66000);
  for (let i = bytes.length - 22; i >= floor; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportError('This file is a zip, but not one this reader can open.');
  const count = u16(bytes, eocd + 10);
  let at = u32(bytes, eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, at) !== 0x02014b50) break;
    const method = u16(bytes, at + 10);
    const compSize = u32(bytes, at + 20);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const localAt = u32(bytes, at + 42);
    const name = decodeUtf8(bytes.subarray(at + 46, at + 46 + nameLen));
    entries.set(name, { method, compSize, localAt });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function zipBytes(bytes, zip, name) {
  const entry = zip.get(name);
  if (!entry) return null;
  const nameLen = u16(bytes, entry.localAt + 26);
  const extraLen = u16(bytes, entry.localAt + 28);
  const start = entry.localAt + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateBytes(raw, 'deflate-raw');
  throw new ImportError(`This file uses a compression this reader does not know (method ${entry.method}).`);
}

async function zipText(bytes, zip, name) {
  const raw = await zipBytes(bytes, zip, name);
  return raw ? decodeUtf8(raw) : null;
}

function xmlDoc(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const bad = doc.getElementsByTagName('parsererror');
  if (bad && bad.length) throw new ImportError('This file looks Office-made but its XML is damaged. Open it and save it again.');
  return doc;
}

const tagged = (root, tag) => Array.from(root.getElementsByTagName(tag));

/* ── Excel ───────────────────────────────────────────────────────
 * A workbook is: a list of sheets, a table of shared strings, a table of cell
 * styles (which is the only way to know that 45678 means 2025-01-15), and one
 * XML file per sheet holding cells by reference.
 */

function excelDay(serial) {
  const whole = Math.floor(Number(serial));
  if (!Number.isFinite(whole)) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86400000);
  return d.toISOString().slice(0, 10);
}

function xlsxDateStyles(stylesXml) {
  const dates = new Set(['14', '15', '16', '17', '18', '19', '20', '21', '22', '27', '30', '36', '45', '46', '47', '50', '57']);
  const custom = new Map();
  const dateFormats = new Set();
  if (!stylesXml) return dateFormats;
  const dom = xmlDoc(stylesXml);
  for (const n of tagged(dom, 'numFmt')) {
    custom.set(n.getAttribute('numFmtId'), n.getAttribute('formatCode') || '');
  }
  const looksLikeDate = (id) => {
    if (dates.has(String(id))) return true;
    const code = custom.get(String(id));
    if (!code) return false;
    // Strip quoted text and colour/condition blocks, then look for a day, month
    // or year token. A format with only h/m/s is a time, not a date.
    const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
    return /[ymd]/i.test(bare) && !/^[hms:\s]+$/i.test(bare);
  };
  const xfs = tagged(dom, 'cellXfs')[0];
  if (xfs) {
    tagged(xfs, 'xf').forEach((xf, i) => {
      if (looksLikeDate(xf.getAttribute('numFmtId'))) dateFormats.add(String(i));
    });
  }
  return dateFormats;
}

function columnIndex(ref) {
  const m = /^([A-Z]+)/.exec(String(ref || ''));
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function tidyGrid(grid) {
  const rows = [];
  for (const row of grid) {
    const cells = [];
    let last = -1;
    row.forEach((v, i) => {
      const text = String(v ?? '').replace(/\s+/g, ' ').trim();
      cells[i] = text;
      if (text) last = i;
    });
    const out = [];
    for (let i = 0; i <= last; i++) out.push(cells[i] || '');
    rows.push(out);
  }
  // Drop fully empty rows, and rows that only carry a page number.
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

async function tableFromXlsx(bytes) {
  const zip = await readZip(bytes);
  const workbook = await zipText(bytes, zip, 'xl/workbook.xml');
  if (!workbook) throw new ImportError('This looks like an Excel file, but the workbook part is missing. Save it again as .xlsx.');
  const relsText = (await zipText(bytes, zip, 'xl/_rels/workbook.xml.rels')) || '';
  const targets = new Map();
  for (const rel of tagged(xmlDoc(relsText), 'Relationship')) {
    const id = rel.getAttribute('Id');
    let target = rel.getAttribute('Target') || '';
    if (target.startsWith('/')) target = target.slice(1);
    else target = 'xl/' + target.replace(/^\.\//, '');
    targets.set(id, target);
  }
  const shared = [];
  const sst = await zipText(bytes, zip, 'xl/sharedStrings.xml');
  if (sst) {
    for (const si of tagged(xmlDoc(sst), 'si')) {
      shared.push(tagged(si, 't').map((t) => t.textContent).join(''));
    }
  }
  const dateStyles = xlsxDateStyles(await zipText(bytes, zip, 'xl/styles.xml'));
  const sheets = tagged(xmlDoc(workbook), 'sheet');
  const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  let lastReason = '';
  for (const sheet of sheets) {
    const rid = sheet.getAttribute('r:id') || sheet.getAttributeNS(REL_NS, 'id');
    const path = targets.get(rid);
    if (!path) continue;
    const xml = await zipText(bytes, zip, path);
    if (!xml) continue;
    const dom = xmlDoc(xml);
    const grid = [];
    for (const row of tagged(dom, 'row')) {
      const cells = [];
      for (const c of tagged(row, 'c')) {
        const at = columnIndex(c.getAttribute('r'));
        const kind = c.getAttribute('t') || 'n';
        const value = tagged(c, 'v')[0];
        const inline = tagged(c, 'is')[0];
        let text = '';
        if (kind === 'inlineStr' && inline) text = tagged(inline, 't').map((t) => t.textContent).join('');
        else if (kind === 's' && value) text = shared[Number(value.textContent)] || '';
        else if (kind === 'str' || kind === 'e') text = value ? value.textContent : '';
        else if (kind === 'b' && value) text = value.textContent === '1' ? 'yes' : 'no';
        else if (value) {
          const raw = value.textContent;
          const num = Number(raw);
          if (Number.isFinite(num) && dateStyles.has(String(c.getAttribute('s')))) text = excelDay(num);
          else text = raw;
        }
        cells[at >= 0 ? at : cells.length] = text;
      }
      grid.push(cells);
    }
    const tidy = tidyGrid(grid);
    if (tidy.length >= 2) {
      return { grid: tidy, kind: `Excel sheet${sheet.getAttribute('name') ? ` "${sheet.getAttribute('name')}"` : ''}` };
    }
    lastReason = `Sheet "${sheet.getAttribute('name') || path}" had less than two rows.`;
  }
  throw new ImportError(lastReason || 'No sheet in this workbook had rows to import.');
}

/* ── Word ────────────────────────────────────────────────────────
 * A .docx table is the common shape of a typed order list. If the document has
 * no table, its paragraphs are read as lines and split on tabs, pipes or runs
 * of spaces, which is how a clerk separates columns when there is no table.
 */

function docxCellText(tc) {
  const paras = tagged(tc, 'w:p');
  if (!paras.length) return tagged(tc, 'w:t').map((t) => t.textContent).join('').trim();
  return paras
    .map((p) => {
      let text = '';
      const walk = (node) => {
        for (const kid of Array.from(node.childNodes)) {
          if (kid.nodeType === 3) text += kid.nodeValue;
          else if (kid.nodeName === 'w:t') text += kid.textContent;
          else if (kid.nodeName === 'w:tab') text += ' ';
          else if (kid.nodeName === 'w:br') text += ' ';
          else if (kid.childNodes && kid.childNodes.length && !/^w:(t|tab|br)$/.test(kid.nodeName)) walk(kid);
        }
      };
      walk(p);
      return text.trim();
    })
    .filter(Boolean)
    .join(' ');
}

async function tableFromDocx(bytes) {
  const zip = await readZip(bytes);
  const xml = await zipText(bytes, zip, 'word/document.xml');
  if (!xml) throw new ImportError('This looks like a Word file, but its document part is missing. Save it again as .docx.');
  const dom = xmlDoc(xml);
  let best = [];
  for (const tbl of tagged(dom, 'w:tbl')) {
    const grid = [];
    for (const tr of tagged(tbl, 'w:tr')) {
      const row = [];
      for (const tc of tagged(tr, 'w:tc')) {
        const span = Number((tagged(tc, 'w:gridSpan')[0] || { getAttribute: () => '1' }).getAttribute('w:val') || 1);
        const merged = tagged(tc, 'w:vMerge')[0];
        const text = merged && (merged.getAttribute('w:val') || 'continue') === 'continue' ? '' : docxCellText(tc);
        row.push(text);
        for (let s = 1; s < span; s++) row.push('');
      }
      grid.push(row);
    }
    const tidy = tidyGrid(grid);
    if (tidy.length > best.length) best = tidy;
  }
  if (best.length >= 2 && best.some((r) => r.length >= 2)) {
    return { grid: best, kind: 'Word table' };
  }
  const lines = tagged(dom, 'w:p')
    .map((p) => {
      const text = docxCellText(p);
      return text;
    })
    .filter(Boolean);
  const grid = tidyGrid(lines.map((line) => splitLoose(line)));
  if (grid.length < 2) throw new ImportError('No table and no readable lines found in this Word file.');
  return { grid, kind: 'Word paragraphs' };
}

/* A line of loose text, cut where the author left a gap wide enough to mean a
   new column. */
function splitLoose(line) {
  const text = String(line || '');
  if (text.includes('\t')) return text.split('\t').map((c) => c.trim());
  if (text.includes('|')) return text.split('|').map((c) => c.trim());
  if (/\s{2,}/.test(text)) return text.split(/\s{2,}/).map((c) => c.trim());
  return [text.trim()];
}

/* ── PDF ─────────────────────────────────────────────────────────
 * Reading a PDF is not reading a document, it is replaying a drawing program:
 * "put this string at this spot, in this font". So the work is to keep the spot
 * and throw the drawing away. Runs that share a baseline are a row; runs that
 * share a left edge down the page are a column.
 *
 * Two things need care. Text is stored in the font's own encoding, so a font's
 * ToUnicode map has to be honoured or every letter comes out as a box. And
 * streams are usually compressed, so each one is inflated first.
 */

/* How wide each code is, straight from the font's own /W table.
 *
 * This is the difference between reading and guessing: a PDF that draws letter
 * by letter gives the position of every glyph, and the font says how far the
 * pen should have moved. Where the pen moved further than the glyph is wide,
 * that gap is a space - measured, not inferred from the letters around it.
 */
function pdfWidths(dict) {
  const at = dict.search(/\/W\s*\[/);
  if (at < 0) return null;
  let i = dict.indexOf('[', at) + 1;
  let depth = 1;
  const from = i;
  while (i < dict.length && depth > 0) {
    const c = dict[i];
    if (c === '[') depth++;
    else if (c === ']') depth--;
    i++;
  }
  const body = dict.slice(from, Math.max(from, i - 1));
  const widths = new Map();
  const rest = body.replace(/(\d+)\s*\[([^\]]*)\]/g, (whole, startCode, nums) => {
    const first = Number(startCode);
    nums.trim().split(/\s+/).filter(Boolean).forEach((n, idx) => {
      const value = Number(n);
      if (Number.isFinite(value)) widths.set(first + idx, value);
    });
    return ' ';
  });
  for (const range of rest.matchAll(/(\d+)\s+(\d+)\s+([\d.]+)/g)) {
    const first = Number(range[1]);
    const last = Math.min(Number(range[2]), first + 4096);
    const value = Number(range[3]);
    for (let code = first; code <= last; code++) widths.set(code, value);
  }
  return widths.size ? widths : null;
}

/* Type 3 and other simple fonts keep a plain /Widths array instead, measured in
   glyph space, so the font's own /FontMatrix says how big one glyph unit is. */
function pdfSimpleWidths(dict, objs) {
  const first = /\/FirstChar\s+(\d+)/.exec(dict);
  if (!first) return null;
  let body = '';
  const inline = /\/Widths\s*\[([\s\S]*?)\]/.exec(dict);
  if (inline) body = inline[1];
  else {
    const ref = /\/Widths\s+(\d+)\s+\d+\s+R/.exec(dict);
    const obj = ref && objs.get(Number(ref[1]));
    if (!obj) return null;
    const text = obj.data ? latin1(obj.data) : obj.dict;
    const arr = /\[([\s\S]*?)\]/.exec(text);
    if (!arr) return null;
    body = arr[1];
  }
  const matrix = /\/FontMatrix\s*\[([\s\S]*?)\]/.exec(dict);
  const scale = matrix ? Number(matrix[1].trim().split(/\s+/)[0]) || 0.001 : 0.001;
  const widths = new Map();
  body.trim().split(/\s+/).filter(Boolean).forEach((n, i) => {
    const value = Number(n);
    if (Number.isFinite(value)) widths.set(Number(first[1]) + i, value * scale * 1000);
  });
  return widths.size ? widths : null;
}

function pdfFontMap(dict, objs) {
  const cmap = (() => {
    const ref = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dict);
    const obj = ref && objs.get(Number(ref[1]));
    return obj && obj.data ? parseCMap(latin1(obj.data)) : { map: new Map(), wide: false };
  })();
  const desc = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(dict);
  const inner = desc && objs.get(Number(desc[1])) ? objs.get(Number(desc[1])).dict : dict;
  cmap.widths = pdfWidths(inner) || pdfWidths(dict) || pdfSimpleWidths(dict, objs);
  const dw = /\/DW\s+([\d.]+)/.exec(inner) || /\/DW\s+([\d.]+)/.exec(dict);
  cmap.dw = dw ? Number(dw[1]) : 1000;
  return cmap;
}

/* The advance of one drawn string, in the same units as x and y. */
function pdfAdvance(bytes, font) {
  if (!font || !font.widths) return 0;
  const step = font.wide ? 2 : 1;
  let total = 0;
  for (let i = 0; i + step <= bytes.length; i += step) {
    const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    const width = font.widths.get(code);
    total += width === undefined ? font.dw || 1000 : width;
  }
  return total / 1000;
}

async function pdfObjectStreams(bytes) {
  const text = latin1(bytes);
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const num = Number(m[1]);
    const bodyAt = m.index + m[0].length;
    const end = text.indexOf('endobj', bodyAt);
    const body = text.slice(bodyAt, end < 0 ? text.length : end);
    const sm = /stream\r?\n/.exec(body);
    let dict = body;
    let data = null;
    if (sm) {
      dict = body.slice(0, sm.index);
      const start = bodyAt + sm.index + sm[0].length;
      let stop = text.indexOf('endstream', start);
      if (stop < 0) stop = text.length;
      while (stop > start && (bytes[stop - 1] === 0x0a || bytes[stop - 1] === 0x0d)) stop--;
        data = bytes.subarray(start, stop);
    }
    objs.set(num, { dict, data });
    if (end < 0) break;
    re.lastIndex = end;
  }
  // Inflate the streams that are compressed; the rest already hold plain bytes.
  for (const obj of objs.values()) {
    if (!obj.data) continue;
    if (/\/FlateDecode/.test(obj.dict)) {
      try {
        obj.data = await inflateAny(obj.data);
      } catch {
        obj.data = null;
      }
    }
  }
  // Since PDF 1.5 a writer may pack ordinary objects - page dictionaries among
  // them - inside a stream of its own. A reader that only looks at "N 0 obj"
  // sees a document with no pages at all, so those are unpacked here.
  for (const obj of Array.from(objs.values())) {
    if (!obj.data || !/\/Type\s*\/ObjStm/.test(obj.dict)) continue;
    const count = Number((/\/N\s+(\d+)/.exec(obj.dict) || [])[1] || 0);
    const first = Number((/\/First\s+(\d+)/.exec(obj.dict) || [])[1] || 0);
    if (!count) continue;
    const body = latin1(obj.data);
    const header = body.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < count; i++) {
      const num = header[i * 2];
      const start = header[i * 2 + 1];
      if (!Number.isFinite(num) || !Number.isFinite(start)) continue;
      const next = i + 1 < count ? header[(i + 1) * 2 + 1] : body.length - first;
      objs.set(num, { dict: body.slice(first + start, first + (Number.isFinite(next) ? next : body.length - first)), data: null });
    }
  }
  return { objs, text };
}

function parseCMap(str) {
  const map = new Map();
  let wide = null;
  const space = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(str);
  if (space) {
    const hex = space[1].match(/<([0-9a-fA-F]+)>/);
    if (hex) wide = hex[1].length > 2;
  }
  const hexToText = (h) => {
    const clean = h.length % 4 ? h.padStart(Math.ceil(h.length / 4) * 4, '0') : h;
    let out = '';
    for (let i = 0; i < clean.length; i += 4) out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    return out;
  };
  for (const block of str.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (p[1].length > 2) wide = true;
      map.set(parseInt(p[1], 16), hexToText(p[2]));
    }
  }
  for (const block of str.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([\s\S]*?)\])/g;
    for (const p of block[1].matchAll(re)) {
      if (p[1].length > 2) wide = true;
      const lo = parseInt(p[1], 16);
      const hi = Math.min(parseInt(p[2], 16), lo + 4096);
      if (p[3]) {
        const base = parseInt(p[3], 16);
        for (let code = lo; code <= hi; code++) map.set(code, String.fromCharCode(base + (code - lo)));
      } else {
        const items = (p[4].match(/<([0-9a-fA-F]+)>/g) || []).map((h) => h.slice(1, -1));
        items.forEach((h, i) => map.set(lo + i, hexToText(h)));
      }
    }
  }
  return { map, wide: wide === true };
}

const CP1252 = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

function pdfDecode(bytes, font) {
  // Array.from, not bytes.map: a Uint8Array's map hands back a Uint8Array, and
  // joining one gives numbers instead of letters.
  const latin = (raw) => Array.from(raw, (b) => String.fromCharCode(CP1252[b] || b)).join('');
  if (!font) return latin(bytes);
  if (font.map.size) {
    let out = '';
    const step = font.wide ? 2 : 1;
    for (let i = 0; i < bytes.length; i += step) {
      const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] | 0 : bytes[i];
      const mapped = font.map.get(code);
      out += mapped !== undefined ? mapped : step === 2 ? '' : String.fromCharCode(CP1252[code] || code);
    }
    return out;
  }
  return latin(bytes);
}

function pdfLiteral(str, at) {
  // at points just past the opening bracket
  const bytes = [];
  let i = at;
  while (i < str.length) {
    const c = str[i];
    if (c === '\\') {
      const n = str[i + 1];
      if (n === 'n') { bytes.push(10); i += 2; }
      else if (n === 'r') { bytes.push(13); i += 2; }
      else if (n === 't') { bytes.push(9); i += 2; }
      else if (n === 'b') { bytes.push(8); i += 2; }
      else if (n === 'f') { bytes.push(12); i += 2; }
      else if (n >= '0' && n <= '7') {
        const oct = str.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
        bytes.push(parseInt(oct, 8));
        i += 1 + oct.length;
      } else { bytes.push(n.charCodeAt(0)); i += 2; }
    } else if (c === '(') {
      // nested brackets are legal
      let depth = 1;
      let j = i + 1;
      const inner = [];
      while (j < str.length && depth > 0) {
        if (str[j] === '\\') { inner.push(str.charCodeAt(j), str.charCodeAt(j + 1)); j += 2; continue; }
        if (str[j] === '(') depth++;
        if (str[j] === ')') { depth--; if (!depth) break; }
        inner.push(str.charCodeAt(j));
        j++;
      }
      bytes.push(...inner);
      i = j + 1;
    } else if (c === ')') {
      return { bytes: Uint8Array.from(bytes), end: i + 1 };
    } else {
      bytes.push(str.charCodeAt(i));
      i++;
    }
  }
  return { bytes: Uint8Array.from(bytes), end: i };
}

function pdfHex(str, at) {
  const close = str.indexOf('>', at);
  const hex = str.slice(at, close < 0 ? str.length : close).replace(/[^0-9a-fA-F]/g, '');
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { bytes, end: close < 0 ? str.length : close + 1 };
}

function pdfPageFonts(dict, objs) {
  const fonts = new Map();
  let res = dict;
  const resRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(dict);
  if (resRef) {
    const obj = objs.get(Number(resRef[1]));
    if (obj) res = obj.dict;
  }
  const fontDict = /\/Font\s*<<([\s\S]*?)>>/.exec(res) || /\/Font\s+(\d+)\s+\d+\s+R/.exec(res);
  let body = '';
  if (fontDict && fontDict[1] !== undefined) body = fontDict[1];
  else if (fontDict) {
    const obj = objs.get(Number(fontDict[1]));
    if (obj) body = obj.dict;
  }
  // PDF names may hold almost anything but a delimiter, and generators do use
  // them: "C2_0" is a font name, and an underscore left out of this class meant
  // a whole document was read with no font at all, so its text came out shifted.
  for (const m of body.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const fontObj = objs.get(Number(m[2]));
    if (!fontObj) continue;
    fonts.set(m[1], pdfFontMap(fontObj.dict, objs));
  }
  return fonts;
}

/* A content stream is a small stack language, so it is read as one: tokens in,
   operands on a stack, and the operators that move the pen are the only ones
   that matter here. */
function pdfTokens(str) {
  const out = [];
  let i = 0;
  while (i < str.length) {
    const c = str[i];
    if (c === '%') {
      const nl = str.indexOf('\n', i);
      i = nl < 0 ? str.length : nl + 1;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(') {
      const got = pdfLiteral(str, i + 1);
      out.push({ t: 'str', bytes: got.bytes });
      i = got.end;
      continue;
    }
    if (c === '<' && str[i + 1] === '<') {
      out.push({ t: 'op', v: '<<' });
      i += 2;
      continue;
    }
    if (c === '<') {
      const got = pdfHex(str, i + 1);
      out.push({ t: 'str', bytes: got.bytes });
      i = got.end;
      continue;
    }
    if (c === '>' && str[i + 1] === '>') {
      out.push({ t: 'op', v: '>>' });
      i += 2;
      continue;
    }
    if (c === '[' || c === ']') {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '/') {
      const m = /^\/([^\s/<>[\]()%{}]*)/.exec(str.slice(i, i + 200));
      out.push({ t: 'name', v: m ? m[1] : '' });
      i += m ? m[0].length : 1;
      continue;
    }
    if (/[-+.\d]/.test(c)) {
      const m = /^[-+]?\d*\.?\d*/.exec(str.slice(i, i + 40));
      if (m && /[\d.]/.test(m[0]) && m[0] !== '.' && m[0] !== '-' && m[0] !== '+') {
        out.push({ t: 'num', v: Number(m[0]) });
        i += m[0].length;
        continue;
      }
    }
    const m = /^[A-Za-z'"*]+/.exec(str.slice(i, i + 40));
    if (m) {
      out.push({ t: 'op', v: m[0] });
      i += m[0].length;
      continue;
    }
    i++;
  }
  return out;
}

/* A page holds no text itself: it names one stream, or an array of them, that
   hold the drawing commands. */
function pdfPageStreams(page, objs) {
  const found = [];
  const one = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(page.dict);
  const many = /\/Contents\s*\[([^\]]*)\]/.exec(page.dict);
  if (one) found.push(Number(one[1]));
  if (many) for (const m of many[1].matchAll(/(\d+)\s+\d+\s+R/g)) found.push(Number(m[1]));
  const streams = [];
  for (const num of found) {
    const obj = objs.get(num);
    if (obj && obj.data) streams.push(obj.data);
  }
  return streams;
}

/* A text position in the space the page is actually drawn in: the text matrix
   point put through the page's transform, with the font size scaled the same
   way so the gap thresholds still mean something. */
function pdfSpot(x, y, size, ctm, text, wide) {
  const px = x * ctm[0] + y * ctm[2] + ctm[4];
  const py = x * ctm[1] + y * ctm[3] + ctm[5];
  const sx = Math.hypot(ctm[0], ctm[1]) || 1;
  const sy = Math.hypot(ctm[2], ctm[3]) || 1;
  const scale = Math.min(sx, sy);
  return { x: px, y: py, size: Math.abs(size) * scale, text, adv: wide ? Math.abs(size) * scale * wide : 0 };
}

function pdfRuns(objs, pageOnly = null) {
  const pages = [];
  for (const obj of objs.values()) {
    if (/\/Type\s*\/Page\b/.test(obj.dict)) pages.push(obj);
  }
  const runs = [];
  for (const page of pages) {
    if (pageOnly && page !== pageOnly) continue;
    const fonts = pdfPageFonts(page.dict, objs);
    const streams = pdfPageStreams(page, objs);
    for (const stream of streams) {
    const tokens = pdfTokens(latin1(stream));
    let x = 0;
    let y = 0;
    let size = 12;
    let lead = 0;
    let font = null;
    let stack = [];
    let arr = null;
    // The page's own transform. Many generators draw a page upside down - a
    // flip of "-0.24" in d - so without this every row comes out in reverse
    // order, and the totals of a sheet read before its heading.
    let ctm = [1, 0, 0, 1, 0, 0];
    let saved = [];
    for (const tok of tokens) {
      if (tok.t !== 'op') {
        if (arr) arr.push(tok);
        else stack.push(tok);
        continue;
      }
      const v = tok.v;
      if (v === '[') {
        arr = [];
        continue;
      }
      if (v === ']') {
        stack.push({ t: 'arr', items: arr || [] });
        arr = null;
        continue;
      }
      if (v === '<<' || v === '>>' || v === 'BI' || v === 'ID' || v === 'EI') {
        stack = [];
        continue;
      }
      if (v === 'BT') {
        x = 0;
        y = 0;
        stack = [];
        continue;
      }
      if (v === 'q') {
        saved.push(ctm.slice());
        stack = [];
        continue;
      }
      if (v === 'Q') {
        ctm = saved.pop() || [1, 0, 0, 1, 0, 0];
        stack = [];
        continue;
      }
      if (v === 'cm') {
        const nums = stack.filter((t) => t.t === 'num').slice(-6);
        if (nums.length === 6) {
          const m = nums.map((t) => t.v);
          ctm = [
            ctm[0] * m[0] + ctm[2] * m[1],
            ctm[1] * m[0] + ctm[3] * m[1],
            ctm[0] * m[2] + ctm[2] * m[3],
            ctm[1] * m[2] + ctm[3] * m[3],
            ctm[0] * m[4] + ctm[2] * m[5] + ctm[4],
            ctm[1] * m[4] + ctm[3] * m[5] + ctm[5],
          ];
        }
        stack = [];
        continue;
      }
      if (v === 'Tf') {
        const name = stack[stack.length - 2];
        const sizeTok = stack[stack.length - 1];
        if (name && name.t === 'name') font = fonts.get(name.v) || null;
        if (sizeTok && sizeTok.t === 'num') size = sizeTok.v || size;
        stack = [];
        continue;
      }
      if (v === 'TL') {
        const t = stack[stack.length - 1];
        if (t && t.t === 'num') lead = t.v;
        stack = [];
        continue;
      }
      if (v === 'Td' || v === 'TD') {
        const tx = stack[stack.length - 2];
        const ty = stack[stack.length - 1];
        if (tx && ty && tx.t === 'num' && ty.t === 'num') {
          x += tx.v;
          y += ty.v;
          if (v === 'TD') lead = -ty.v;
        }
        stack = [];
        continue;
      }
      if (v === 'Tm') {
        const nums = stack.filter((t) => t.t === 'num');
        if (nums.length >= 6) {
          x = nums[4].v;
          y = nums[5].v;
        }
        stack = [];
        continue;
      }
      if (v === 'T*') {
        y -= lead || size * 1.2;
        stack = [];
        continue;
      }
      if (v === 'Tj' || v === "'" || v === '"') {
        if (v === "'" || v === '"') y -= lead || size * 1.2;
        const last = stack.filter((t) => t.t === 'str').pop();
        if (last) {
          const raw = pdfDecode(last.bytes, font).replace(/\s+/g, ' ');
          // A space is often its own string, drawn to move the pen on. Dropping
          // it with the trim is what welded "SOLAR SOLUTIONS" into one word.
          if (raw.trim()) runs.push(pdfSpot(x, y, size, ctm, raw.trim() + (/\s$/.test(raw) ? ' ' : ''), pdfAdvance(last.bytes, font)));
          else if (raw) runs.push(pdfSpot(x, y, size, ctm, ' '));
        }
        stack = [];
        continue;
      }
      if (v === 'TJ') {
        const arrTok = stack.filter((t) => t.t === 'arr').pop();
        if (arrTok) {
          let text = '';
          for (const item of arrTok.items) {
            if (item.t === 'str') text += pdfDecode(item.bytes, font);
            else if (item.t === 'num' && item.v < -180) text += ' ';
          }
          if (text.trim()) {
            let advance = 0;
            for (const item of arrTok.items) {
              if (item.t === 'str') advance += pdfAdvance(item.bytes, font);
            }
            runs.push(pdfSpot(x, y, size, ctm, text, advance));
          }
          else if (text) runs.push(pdfSpot(x, y, size, ctm, ' '));
        }
        stack = [];
        continue;
      }
      stack = [];
    }
    }
  }
  // Some generators stamp every glyph twice, a hair apart, which turned "Order"
  // into "OO rrddeer". Exact repeats are dropped; nothing is lost, because the
  // same glyph in the same place is the same glyph.
  const seen = new Set();
  return runs.filter((run) => {
    const key = `${Math.round(run.x * 10)}|${Math.round(run.y * 10)}|${run.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* Runs back into a grid: rows by baseline, columns by the left edge runs line
   up on down the page. This is the part that makes a printed sheet readable
   again instead of one long soup of words. */
function gridFromRuns(runs) {
  if (!runs.length) return [];
  const lines = [];
  for (const run of runs) {
    // Two texts two points apart are two lines, not one. At 0.32 of the font
    // size a line of terms and the line item it sat next to were welded
    // together glyph by glyph, which read as "2 S o Jularris Md ioc tdiou nle".
    const line = lines.find((l) => Math.abs(l.y - run.y) <= Math.max(1, run.size * 0.18));
    if (line) line.runs.push(run);
    else lines.push({ y: run.y, runs: [run] });
  }
  lines.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const line of lines) {
    line.runs.sort((a, b) => a.x - b.x);
    const cells = [];
    const starts = [];
    // A writer that draws each glyph as its own run (very common) gives us the
    // position of every letter, so a word gap can be measured instead of
    // guessed: the median step is the width of a letter, and a space is the one
    // step that is clearly wider. Without this, "Power" arrives as "Pow er"
    // and "Solar" as "Solar" glued to the word before it.
    let letterStep = 0;
    if (line.runs.length > 3 && line.runs.filter((r) => r.text.length <= 2).length > line.runs.length * 0.7) {
      const steps = [];
      for (let i = 1; i < line.runs.length; i++) {
        const step = line.runs[i].x - line.runs[i - 1].x;
        if (step > 0) steps.push(step);
      }
      steps.sort((a, b) => a - b);
      if (steps.length) letterStep = steps[Math.floor(steps.length / 2)];
    }
    let prev = null;
    let spaceAsked = false;
    for (const run of line.runs) {
      if (!run.text.trim()) {
        // A space the writer drew on purpose. It used to be appended and then
        // trimmed straight off again, which is what glued "SOLAR AND" into
        // "SOLARAND" and "SOLAR SOLUTIONS" into "SOLARSOLUTIONS".
        spaceAsked = true;
        continue;
      }
      // How far the pen actually travelled past the last glyph. When the font's
      // own widths are known this is a measurement; it is what tells "Bram" and
      // "hashakti" apart from "Bram hashakti" without a dictionary.
      const measured = prev && prev.adv > 0 ? run.x - (prev.x + prev.adv) : null;
      const rough = prev ? run.x - (prev.x + prev.text.length * prev.size * 0.5) : Infinity;
      // Two texts drawn on top of each other - a generated PDF sometimes stamps
      // one over the other - cannot be read as one word: interleaving their
      // letters gives "TotGalS (TaIfNte: r2 7taBxX)G". They start a new cell
      // instead, so both stay readable.
      const stacked = measured !== null && measured < -1.2;
      // A word further than about one glyph from the last one is a new cell; a
      // word that follows closely is the same cell, wrapped by the exporter.
      if (prev && rough < run.size * 0.9 && !stacked) {
        const step = run.x - prev.x;
        let spaced;
        if (spaceAsked) spaced = true;
        else if (measured !== null) spaced = measured > Math.max(0.5, run.size * 0.11);
        else if (letterStep) spaced = step > letterStep * 1.55;
        else spaced = rough > run.size * 0.14;
        // With no widths to measure by, the letters themselves are the last
        // signal: lower case then upper case is two words however tight the gap.
        if (!spaced && measured === null && /[a-z]$/.test(prev.text) && /^[A-Z]/.test(run.text)) spaced = true;
        const cellText = cells[cells.length - 1];
        cells[cells.length - 1] = spaced || /\s$/.test(prev.text)
          ? `${cellText.trimEnd()} ${run.text}`.trim()
          : `${cellText}${run.text}`;
      } else {
        cells.push(run.text);
        starts.push(Math.round(run.x));
      }
      spaceAsked = false;
      prev = run;
    }
    rows.push({ y: line.y, cells, starts });
  }
  return rows;
}

function pdfGrid(runs) {
  const rows = gridFromRuns(runs);
  if (!rows.length) return [];
  // Column edges: every distinct left edge, clustered so a two-point jitter does
  // not become two columns.
  const edges = [];
  for (const row of rows) {
    for (const x of row.starts) {
      const near = edges.find((e) => Math.abs(e - x) <= 14);
      if (!near) edges.push(x);
    }
  }
  edges.sort((a, b) => a - b);
  const grid = [];
  for (const row of rows) {
    const cells = [];
    // Re-cut the row against the global edges, so a cell that is missing in one
    // row does not shift the row to the left.
    let cursor = 0;
    for (let e = 0; e < edges.length; e++) {
      const from = edges[e];
      const to = e + 1 < edges.length ? edges[e + 1] : Infinity;
      const chunk = [];
      while (cursor < row.starts.length && row.starts[cursor] >= from && row.starts[cursor] < to) {
        chunk.push(row.cells[cursor]);
        cursor++;
      }
      cells.push(chunk.join(' '));
    }
    grid.push(cells);
  }
  return tidyGrid(grid);
}

async function tableFromPdf(bytes) {
  const { objs } = await pdfObjectStreams(bytes);
  // Coordinates repeat on every page. Keep pages separate or text from page 2
  // is laid on top of page 1, corrupting labels, references and names.
  const pages = [...objs.values()].filter((obj) => /\/Type\s*\/Page\b/.test(obj.dict));
  const grid = pages.flatMap((page) => pdfGrid(pdfRuns(objs, page)));
  const letters = grid.join(' ').replace(/\s/g, '').length;
  if (letters < 8) {
    throw new ImportError('This PDF has no text in it, so it is a scan or a photo. Those need OCR, which reads digits wrong. Send the Excel or CSV, or paste the rows.');
  }
  if (grid.length < 2) throw new ImportError('Only one line of text came out of this PDF, so there is no table to read. Send the sheet as Excel or CSV.');
  return { grid, kind: 'PDF' };
}

/* ── text: CSV, TSV, or plain lines ─────────────────────────────── */

function delimiterFor(text) {
  const sample = text.slice(0, 4000);
  const count = (ch) => (sample.match(new RegExp(`\\${ch}`, 'g')) || []).length;
  const tabs = count('\t');
  const commas = count(',');
  const semis = count(';');
  const pipes = count('|');
  if (tabs && tabs >= commas) return '\t';
  if (pipes > commas && pipes > semis) return '|';
  if (semis > commas) return ';';
  return ',';
}

async function tableFromText(bytes) {
  const text = decodeUtf8(bytes).replace(/^\uFEFF/, '');
  const control = (text.match(/[\u0000-\u0008\u000e-\u001f]/g) || []).length;
  if (control > text.length * 0.02) {
    throw new ImportError('This file is not text this reader can read. Send the Excel, PDF or Word file itself.');
  }
  const delim = delimiterFor(text);
  let grid = parseCsv(text, delim);
  if (grid.length < 2) {
    grid = tidyGrid(text.split(/\r?\n/).map((line) => splitLoose(line)));
  }
  if (grid.length < 2) throw new ImportError('Only one line found in this file.');
  const kind = delim === '\t' ? 'tab-separated text' : delim === ';' ? 'semicolon-separated text' : delim === '|' ? 'pipe-separated text' : 'CSV';
  return { grid: tidyGrid(grid), kind };
}

/* One entry point: name and bytes in, a grid of cells out. */
/* A picture has no text in it. Said plainly, because "this file is not text
   this reader can read" is true and useless when the file is a photograph. */
function imageKind(bytes) {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'JPEG photo';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'PNG image';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'GIF image';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bitmap image';
  if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) return 'TIFF scan';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'WebP image';
  const brand = latin1(b.subarray(4, 12));
  if (brand.startsWith('ftyphei') || brand.startsWith('ftypmif') || brand.startsWith('ftypavi')) return 'HEIC photo';
  return '';
}

async function readTable(name, bytes) {
  const ext = (String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const picture = imageKind(bytes);
  if (picture) {
    throw new ImportError(`${picture}: there is no text in a picture to read. That needs OCR, which misreads digits. Send the Excel, PDF or Word file, or paste the rows.`);
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const isPdf = latin1(bytes.subarray(0, 5)) === '%PDF-';
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isPdf) return tableFromPdf(bytes);
  if (isZip) {
    const zip = await readZip(bytes);
    if (zip.has('xl/workbook.xml')) return tableFromXlsx(bytes);
    if (zip.has('word/document.xml')) return tableFromDocx(bytes);
    if (ext === 'xlsx' || ext === 'xlsm') return tableFromXlsx(bytes);
    if (ext === 'docx') return tableFromDocx(bytes);
    throw new ImportError('This zip holds no sheet this reader understands. Send the Excel, PDF or Word file.');
  }
  if (isOle) {
    throw new ImportError(
      ext === 'xls'
        ? 'This is an old .xls workbook. Open it in Excel and Save As .xlsx, then drop it here.'
        : 'This is an old .doc file. Open it in Word and Save As .docx, then drop it here.');
  }
  if (ext === 'pdf') return tableFromPdf(bytes);
  return tableFromText(bytes);
}

/* ── a grid of cells into this book's columns ────────────────────
 * Every format ends up here. The header row is found by looking for the row
 * that names the most columns we know, not by trusting the first row: a printed
 * sheet has a title above the header, and a Word table has a blank line first.
 */

function mapHeaderRow(row, aliases) {
  const cells = row.map((c) => norm(c));
  const idx = {};
  for (const [field, list] of Object.entries(aliases)) {
    const allowed = (c) => !(field === 'mt' && /^(unit|uom|qtyunit|quantityunit|weightunit)$/.test(c))
      && !(field === 'rate' && !/^(ratepermt|ratemt|pricepermt)$/.test(c));
    let at = cells.findIndex((c) => c && allowed(c) && list.includes(c));
    if (at < 0) {
      at = cells.findIndex((c) => allowed(c) && c.length >= 4 && list.some((a) => a.length >= 4 && c.includes(a)));
    }
    if (at >= 0) idx[field] = at;
  }
  return idx;
}

function findHeaderRow(grid, aliases, mustHave = 2) {
  let best = { at: -1, idx: {}, score: 0 };
  const upto = Math.min(grid.length, 25);
  for (let i = 0; i < upto; i++) {
    const idx = mapHeaderRow(grid[i], aliases);
    const score = Object.keys(idx).length;
    if (score > best.score) best = { at: i, idx, score };
  }
  if (best.score < mustHave) return { at: -1, idx: {}, score: best.score };
  return best;
}

const looksLikeTotal = (row) => {
  const first = String(row[0] || '').trim().toLowerCase();
  return /^(total|grand total|sum|sub ?total)\b/.test(first);
};

/* A row is a header only if it names a customer and at least one thing about
   the job itself. Somebody's terms and conditions say "Confirmation" and
   "Delivery" too, and matching those turned a page of fine print into six
   phantom orders. */
const headerLooksLikeOrders = (idx) => idx.customer !== undefined
  && (idx.project !== undefined || idx.kwp !== undefined || idx.mt !== undefined);

/** "Yes / Done / Ready / 1" is a ready drawing; anything else is not decided. */
function designReadyValue(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(yes|y|done|ready|available|1|true|haan|ha)$/.test(s)) return 'yes';
  if (/^(no|n|not|pending|tbd|0|false|nahi|nahin)$/.test(s)) return 'no';
  return '';
}

function parsedWeightUnit(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[.\s_-]+/g, '');
  if (/^(kg|kgs|kilogram|kilograms)$/.test(s)) return 'kg';
  if (/^(mt|mton|metricton|metrictons|metrictonne|metrictonnes|ton|tons|tonne|tonnes|t)$/.test(s)) return 'MT';
  return '';
}

// Keep the number and its source unit until review; `mt` is already normalized
// for the rest of the importer. Unknown/conflicting units must be chosen, not guessed.
function importWeight(raw, column, unitCell) {
  const text = String(raw || '').trim();
  if (!text) return { input: '', unit: 'MT', mt: null };
  const match = /^\s*([+-]?(?:[\d,]+(?:\.\d*)?|\.\d+))\s*([A-Za-z .-]*)\s*$/.exec(text);
  if (!match) return { input: text, unit: '', mt: null };
  const header = String(column || '').toLowerCase();
  const headerUnit = /(?:\bkg\b|\bkgs\b|kilograms?|(?:qty|quantity|weight)\s*\(?\s*kgs?\s*\)?)/.test(header) ? 'kg'
    : /(?:\bmt\b|tonnes?|tons?)/.test(header) ? 'MT' : '';
  const suffix = String(match[2] || '').trim();
  const unitText = String(unitCell || '').trim();
  const listed = [headerUnit, suffix ? parsedWeightUnit(suffix) : '', unitText ? parsedWeightUnit(unitText) : ''].filter(Boolean);
  const bad = (suffix && !parsedWeightUnit(suffix)) || (unitText && !parsedWeightUnit(unitText)) || new Set(listed).size > 1;
  const unit = bad ? '' : (listed[0] || 'MT');
  const input = match[1].replace(/,/g, '');
  return { input, unit, mt: orderQtyMt(input, unit) };
}

function ordersFromGrid(grid) {
  const found = findHeaderRow(grid, COLUMN_ALIASES, 2);
  if (found.at >= 0 && !headerLooksLikeOrders(found.idx)) {
    return { rows: [], header: { ...found, at: -1 }, grid, reason: 'no-orders' };
  }
  if (found.at < 0) {
    const seen = (grid[0] || []).filter(Boolean).slice(0, 8).join(', ');
    throw new ImportError(
      `Could not find a header row. I need columns like Customer, Project, kWp, MT, PO Date, Due Date. This file's first row says: ${seen || '(nothing)'}.`);
  }
  const idx = found.idx;
  const get = (row, field) => (idx[field] === undefined ? '' : String(row[idx[field]] ?? '').trim());
  const rows = [];
  for (const row of grid.slice(found.at + 1)) {
    if (!row.some((c) => String(c).trim())) continue;
    if (looksLikeTotal(row)) continue;
    // A multi-page sheet may repeat its column headings on every page.
    if (headerLooksLikeOrders(mapHeaderRow(row, COLUMN_ALIASES))) continue;
    const customer = get(row, 'customer');
    if (!customer) continue;
    // Fine print wraps into the first column of a printed page. A customer name
    // is short; a paragraph that happens to start in that column is not one.
    if (customer.length > 70 || /[:;]$/.test(customer)) continue;
    const num = (field) => {
      const raw = get(row, field);
      if (!raw) return null;
      const n = Number(raw.replace(/[^0-9.]/g, ''));
      return Number.isFinite(n) ? n : null;
    };
    const rawStructure = get(row, 'structure_type');
    const weight = importWeight(get(row, 'mt'), grid[found.at][idx.mt], get(row, 'quantity_unit'));
    rows.push({
      customer,
      project: get(row, 'project'),
      structure_type: structureType(rawStructure) || rawStructure,
      kwp: num('kwp'),
      mt: weight.mt,
      grand_total: num('grand_total'),
      rate: num('rate'),
      gst: num('gst'),
      ref: get(row, 'ref'),
      _quantityInput: weight.input,
      _quantityUnit: weight.unit,
      po_date: parseDate(get(row, 'po_date')),
      conf_date: parseDate(get(row, 'conf_date')),
      due_date: parseDate(get(row, 'due_date')),
      priority: get(row, 'priority') || 'Medium',
      sales_owner: get(row, 'sales_owner'),
      o_des: num('o_des'),
      o_pro: num('o_pro'),
      o_prd: num('o_prd'),
      remarks: get(row, 'remarks'),
      design_ready: designReadyValue(get(row, 'design_ready')),
      designers: get(row, 'designers'),
    });
  }
  return { rows, header: found, grid };
}

function dispatchesFromGrid(grid) {
  const found = findHeaderRow(grid, DISPATCH_ALIASES, 2);
  if (found.at < 0) {
    const seen = (grid[0] || []).filter(Boolean).slice(0, 8).join(', ');
    throw new ImportError(
      `Could not find a header row. I need columns like Order, Invoice, Qty. This file's first row says: ${seen || '(nothing)'}.`);
  }
  const idx = found.idx;
  const get = (row, field) => (idx[field] === undefined ? '' : String(row[idx[field]] ?? '').trim());
  const rows = [];
  for (const row of grid.slice(found.at + 1)) {
    if (!row.some((c) => String(c).trim())) continue;
    if (looksLikeTotal(row)) continue;
    const orderId = get(row, 'order_id').toUpperCase();
    const qtyRaw = get(row, 'qty');
    if (!orderId && !qtyRaw) continue;
    rows.push({
      order_id: orderId,
      invoice: get(row, 'invoice'),
      qty: qtyRaw ? Number(qtyRaw.replace(/[^0-9.]/g, '')) : null,
      batch: get(row, 'batch'),
      pdate: parseDate(get(row, 'pdate')),
      adate: parseDate(get(row, 'adate')),
      vehicle: get(row, 'vehicle'),
      transporter: get(row, 'transporter'),
      eway: get(row, 'eway'),
      lr: get(row, 'lr'),
      remarks: get(row, 'remarks'),
    });
  }
  return { rows, header: found, grid };
}

/* ── the drop box, the ring, and the preview ─────────────────────
 * Nothing is imported until the person has seen what was read. The ring is the
 * honest part: reading a 30-row PDF of a printed sheet takes a moment, and a
 * button that just sits there looks broken.
 */

function importBoxHtml(id) {
  return `
    <div class="imp-box" id="${id}Box" role="button" tabindex="0" aria-label="Choose a file to import">
      <span class="imp-ico">${icon('upload')}</span>
      <strong>Drop a file here, or click to choose</strong>
      <small>Excel .xlsx, Word .docx, PDF, CSV or plain text - read on your own machine</small>
      <input type="file" id="${id}File" accept="${IMPORT_ACCEPT}" hidden />
    </div>
    <div class="imp-scan" id="${id}Scan" hidden>
      <div class="imp-scan-top">
        <span class="imp-ring" aria-hidden="true"></span>
        <span class="imp-scan-file" id="${id}ScanFile"></span>
      </div>
      <span class="imp-bar"><i id="${id}Bar"></i></span>
      <p class="imp-step" id="${id}Step"></p>
    </div>
    <div class="imp-done" id="${id}Done" hidden></div>`;
}

/* The order import is a three-step dialog: scan, review, done. The dispatch
 * import keeps the simpler box above - its rows have no missing-parameter
 * questions, and two different shapes for one job would be a lie. */
function orderImportBoxHtml(id) {
  return `
    <div class="imp-wizard" id="${id}Wizard">
      <div class="imp-pane imp-pane-scan" id="${id}PaneScan">
        <div class="imp-box imp-upload" id="${id}Box" role="button" tabindex="0" aria-label="Choose a file to import">
          <span class="imp-ico">${icon('upload')}</span>
          <strong>Upload PDF, Excel, or Word file</strong>
          <small>Drag &amp; drop here or click to browse (.pdf, .xlsx, .docx)</small>
          <span class="imp-formats"><i>PDF</i><i>XLSX</i><i>DOCX</i><i>CSV</i></span>
          <input type="file" id="${id}File" accept="${IMPORT_ACCEPT}" hidden />
        </div>
        <div class="imp-scan imp-scan-stage" id="${id}Scan" hidden>
          <div class="imp-dial-wrap">
            <svg class="imp-dial" viewBox="0 0 128 128" role="img" aria-label="Document match">
              <circle class="imp-dial-track" cx="64" cy="64" r="54"></circle>
              <circle class="imp-dial-arc" id="${id}Arc" cx="64" cy="64" r="54"
                stroke-dasharray="339.3" stroke-dashoffset="339.3"></circle>
            </svg>
            <div class="imp-dial-txt"><b id="${id}Pct">0%</b><span>Matched</span></div>
          </div>
          <p class="imp-dial-count" id="${id}Count">Reading the document...</p>
          <div class="imp-scan-top">
            <span class="imp-ring" aria-hidden="true"></span>
            <span class="imp-scan-file" id="${id}ScanFile"></span>
          </div>
          <div class="imp-chips-head" id="${id}ChipsHead" hidden>
            <span>Parameters extracted</span><b id="${id}ChipsLeft"></b>
          </div>
          <div class="imp-chips" id="${id}Chips"></div>
          <span class="imp-bar"><i id="${id}Bar"></i></span>
          <p class="imp-step" id="${id}Step"></p>
        </div>
        <div class="imp-done" id="${id}Done" hidden></div>
      </div>
      <div class="imp-success" id="${id}Success" hidden></div>
    </div>`;
}

function wireImportBox(id, onFile) {
  const box = $('#' + id + 'Box');
  const input = $('#' + id + 'File');
  if (!box || !input) return;
  box.addEventListener('click', () => input.click());
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  for (const ev of ['dragenter', 'dragover']) {
    box.addEventListener(ev, (e) => {
      e.preventDefault();
      box.classList.add('over');
    });
  }
  for (const ev of ['dragleave', 'dragend']) box.addEventListener(ev, () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) onFile(file);
  });
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (file) onFile(file);
  });
  // A file dropped a few pixels outside the dashed box was the browser's, not
  // ours: it navigated away to the PDF and the dialog was gone. Inside the
  // dialog, every drop belongs to the box.
  const panel = box.closest('.modal') || box.closest('#modal');
  if (!panel) return;
  const take = (e) => {
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) onFile(file);
  };
  panel.addEventListener('dragover', (e) => {
    e.preventDefault();
    box.classList.add('over');
  });
  panel.addEventListener('dragleave', () => box.classList.remove('over'));
  panel.addEventListener('drop', (e) => {
    box.classList.remove('over');
    take(e);
  });
}

async function readIntoBox(id, file, build, opts = {}) {
  const box = $('#' + id + 'Box');
  const scan = $('#' + id + 'Scan');
  const ring = scan ? $('.imp-ring', scan) : null;
  const bar = $('#' + id + 'Bar');
  const name = $('#' + id + 'ScanFile');
  const step = $('#' + id + 'Step');
  const done = $('#' + id + 'Done');
  const pct = $('#' + id + 'Pct');
  const arc = $('#' + id + 'Arc');
  const count = $('#' + id + 'Count');
  const chips = $('#' + id + 'Chips');
  const head = $('#' + id + 'ChipsHead');
  const left = $('#' + id + 'ChipsLeft');
  const setDial = (percent) => {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    if (pct) pct.textContent = `${p}%`;
    if (arc) arc.style.strokeDashoffset = String(339.3 - (339.3 * p) / 100);
  };
  if (!step || !done) return null;
  const started = Date.now();
  // The bar is the file being read; the ring is the match. Keeping them apart is
  // what stops the ring from running ahead of the score and dropping back.
  const say = async (text, percent) => {
    step.className = 'imp-step';
    step.textContent = text;
    if (bar) bar.style.width = `${percent}%`;
    await nextFrame();
  };
  box.classList.add('busy');
  if (box.classList.contains('imp-upload')) box.hidden = true;
  if (scan) scan.hidden = false;
  if (ring) ring.hidden = false;
  if (name) name.textContent = file.name;
  if (bar) bar.style.width = '8%';
  if (count) count.textContent = 'Reading the document...';
  if (chips) chips.innerHTML = '';
  if (head) head.hidden = true;
  if (left) left.textContent = '';
  setDial(0);
  done.hidden = true;
  try {
    if (file.size > 25 * 1024 * 1024) throw new ImportError('That file is over 25 MB, which is not a sheet. Send the order sheet itself.');
    await say('Reading the file', 18);
    const bytes = new Uint8Array(await file.arrayBuffer());
    await say('Working out what kind of file this is', 34);
    const parsed = await readTable(file.name, bytes);
    await say('Finding the customer, the dates and the line items', 62);
    const built = build(parsed, file);
    await say('Checking the eleven fields an order needs', 92);
    if (built.match && built.match.checks && chips) {
      // Eleven points, one at a time, each one a field the reader looked for.
      await revealImportChecks(built.match, {
        setDial, chips, head, left, count, step,
      });
    } else if (built.match && count) {
      count.textContent = `${built.match.found} of ${built.match.total} fields found`;
    } else {
      setDial(100);
    }
    // A read that finishes in 30ms looks like nothing happened. Give the panel a
    // moment on screen so the person sees what was read and from where - and no
    // more than that, because the review is what they are waiting for.
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((r) => setTimeout(r, 400 - elapsed));
    if (bar) bar.style.width = '100%';
    done.innerHTML = built.html;
    if (opts.holdScan) {
      // The card does not walk off on its own: the eleven points are the thing
      // worth reading, and a panel that leaves in a second takes them with it.
      // It stays put, with a light Next that counts its own five seconds.
      done.hidden = true;
      if (scan) scan.hidden = false;
      if (step) step.textContent = `All ${built.match ? built.match.total : 11} fields checked`;
    } else {
      done.hidden = false;
      if (scan) scan.hidden = true;
    }
    return built;
  } catch (err) {
    const message = err instanceof ImportError ? err.message : 'That file could not be read. Send it as Excel, PDF, Word or CSV.';
    if (scan) scan.classList.add('bad');
    if (bar) bar.style.width = '100%';
    setDial(100);
    step.className = 'imp-step bad';
    step.innerHTML = `<span class="imp-bad">${esc(message)}</span>`;
    if (!(err instanceof ImportError)) console.warn('import read failed', err);
    return null;
  } finally {
    box.classList.remove('busy');
    if (ring) ring.hidden = true;
  }
}

/* ── what the file did not say, asked instead of guessed ─────────
 * An order confirmation is not an order sheet: it has a buyer block, an OC
 * number, a dispatch date and a line item table, and none of them are columns.
 * Guessing a kWp out of a document that also prints tax amounts is how a wrong
 * order gets into the book. So the reader takes what it is sure of, shows it,
 * and asks for the rest - with Skip allowed for anything the person does not
 * know yet.
 */

/* A PDF that draws every glyph on its own leaves a space after some capitals:
   "S ample solar" for "Sample solar". The pattern has to be applied until it
   stops changing, because one pass cannot see the second half of a word whose
   letters were each their own run. */
const tidyWords = (text) => {
  let out = String(text || '').replace(/\s+/g, ' ').replace(/([A-Za-z])&/g, '$1 &').trim();
  for (let i = 0; i < 4; i++) {
    const next = out.replace(/([A-Z])\s(?=[a-z])/g, '$1');
    if (next === out) break;
    out = next;
  }
  return out.trim();
};

/* A file name is a hint, not a fact: "ACME SOLAR SOLUTIONS" is a company
   whose name is written in capitals, so only words with no capital at all are
   tidied. Anything already cased is left exactly as the owner wrote it. */
const titleCase = (text) => tidyWords(text)
  .split(' ')
  .map((w) => (w.length > 2 && w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w))
  .join(' ');

const BUYER_ADDRESS_WORDS = /\b(?:road|rd\.?|street|lane|ln\.?|nagar|society|apartment|apt\.?|flat|plot|survey|gat\s*no|s\.?\s*no|industrial|floor|building|bldg|block|sector|phase|taluka|taq\.?|district|dist\.?|village|rasta|marg|chowk|colony|complex|near|opp\.?|behind|wing|mezzanine)\b/i;
const BUYER_ADDRESS_START = /\s+(?:gstin|place\s+of\s+supply|state\s+code|pin\s*code|india\s*-\s*\d)\b|\s+(?:main\s+road|road|rd\.?|street|lane|ln\.?|nagar|society|apartment|apt\.?|flat|plot|survey|gat\s*no|s\.?\s*no|industrial|floor|building|bldg|block|sector|phase|taluka|taq\.?|district|dist\.?|village|rasta|marg|chowk|colony|complex|near|opp\.?|behind|wing|mezzanine)\b/i;
const BUYER_COMPANY_SUFFIX = /\b(?:pvt\.?|private|limited|ltd\.?|llp|inc\.?|corp\.?|corporation)\b/i;
const BUYER_OTHER_FIELD = /^(?:order\b|po\b|p\.?\s*o\.?\b|ref(?:erence)?\b|gstin\b|gst\b|tax\b|state\b|address\b|supplier\b|seller\b|shipping\b|shipped\b|consignee\b|pin\b|phone\b|mobile\b|contact\b|email\b|e-mail\b|code\b|no\b|number\b)/i;
const BUYER_NOT_NAME = /^(?:#|delivery\b|dispatch\b|confirmation\b|oc\s+(?:date|number|no)\b|po\s+(?:date|number|no)\b|invoice\b|order\s+(?:confirmation|date|no|number)\b|taxable\b|total\s+(?:tax|amount|before)\b|grand\s*total\b|remarks?\b|terms?\b|hsn\b|sac\b|description\b|quantity\b|rate\b|date\b)/i;

function buyerFromGrid(grid) {
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  const label = /(?:name\s*(?:and|&)\s*address\s*of\s*)?buyer(?:['’]s)?(?:\s*(?:name|details))?\b|(?:proforma\s+)?invoice\s+to\b/i;
  const cleanBuyer = (text) => {
    const raw = String(text || '');
    const at = raw.search(BUYER_ADDRESS_START);
    const suffix = [...raw.matchAll(new RegExp(BUYER_COMPANY_SUFFIX.source, 'gi'))].pop();
    // Address words can also be part of a company name. Never truncate one.
    // Without a legal suffix to disambiguate the boundary, ask the reviewer.
    if (at >= 0 && !suffix) return '';
    const boundary = at >= 0 && suffix && suffix.index < at ? at : -1;
    const name = tidyWords((boundary >= 0 ? raw.slice(0, boundary) : raw).replace(/\s*[|,;:\-]\s*$/, ''));
    if (name.length < 3 || name.length > 60 || !/[a-z]/i.test(name)) return '';
    const words = name.split(/\s+/).filter(Boolean);
    return words.length <= 8 ? name : '';
  };
  for (let r = 0; r < clean.length; r++) {
    const row = clean[r];
    for (let c = 0; c < row.length; c++) {
      const raw = String(row[c] || '').trim();
      if (!raw) continue;
      const squashed = raw.replace(/\s+/g, '').toLowerCase();
      const match = label.exec(raw);
      if (!match && !/^(?:proforma)?invoice(to)$/.test(squashed)) continue;
      // A single merged cell can hold the label and the name together.
      if (match) {
        const trailing = raw.slice(match.index + match[0].length).replace(/^[\s:\-]+/, '');
        // "Buyer's Order No" is a different field, not the buyer's name.
        if (BUYER_OTHER_FIELD.test(trailing)) continue;
        const inline = cleanBuyer(trailing);
        if (inline) return inline;
      }
      // A labelled value can also occupy the next cell on the same row.
      const adjacent = String(row[c + 1] || '').trim();
      if (/^buyer(?:['’]s)?\s*(?:name|details)\s*[:\-]?$/i.test(raw) && adjacent && !BUYER_OTHER_FIELD.test(adjacent) && !BUYER_NOT_NAME.test(adjacent)) {
        const name = cleanBuyer(adjacent);
        if (name) return name;
      }
      const parts = [];
      for (let k = r + 1; k < Math.min(clean.length, r + 9); k++) {
        const cell = String((clean[k] || [])[c] || '').trim();
        if (!cell) continue;
        // The name is one or two short lines. The address starts with a plot
        // number, a survey number with a comma, a street/society word, or
        // keeps going; the tax block starts with GSTIN. Any of those ends it.
        if (/gstin|place of supply|state code|pin ?code|india\s*-\s*\d/i.test(cell)) break;
        if (BUYER_NOT_NAME.test(cell) || BUYER_OTHER_FIELD.test(cell)) break;
        if (/^\d/.test(cell)) break;
        if (/\d/.test(cell) && /[,/]/.test(cell)) break;
        // A company name can contain an address word ("Green Park Solar Pvt
        // Ltd"); the legal suffix marks it as the name, not an address.
        if (BUYER_ADDRESS_WORDS.test(cell) && !BUYER_COMPANY_SUFFIX.test(cell)) break;
        if (cell.split(/\s+/).filter(Boolean).length > 6) break;
        parts.push(cell);
        if (parts.join(' ').split(/\s+/).filter(Boolean).length >= 8) break;
      }
      const name = cleanBuyer(parts.join(' '));
      if (name) return name;
    }
  }
  return '';
}

function suggestOrder(grid, fileName) {
  // Every cell is cleaned of the stray spaces a glyph-by-glyph PDF leaves
  // behind ("S ample solar"), so labels can be found by their words.
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  const rowsText = clean.map((row) => row.filter(Boolean).join(' | '));
  const flat = rowsText.join(' \n ');
  const dateIn = (text) => {
    // Only a date immediately after the label (or in its adjacent cell) is
    // evidence. Searching the whole row can steal the next field's date.
    const m = /^\s*[:=]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})(?=$|\s|[,;])/.exec(text || '');
    return m ? parseDate(m[1]) : null;
  };
  const after = (label) => {
    const dates = [];
    for (const row of rowsText) {
      const match = label.exec(row);
      if (!match) continue;
      const parts = row.slice(match.index + match[0].length).split('|');
      const first = parts[0].trim();
      const value = !first || /^[:=]$/.test(first) ? (parts[1] || '') : first;
      const date = dateIn(value);
      if (date) dates.push(date);
    }
    // Contradictory labelled dates require a person to resolve them.
    return dates.length && dates.every((date) => date === dates[0]) ? dates[0] : null;
  };
  const out = {
    customer: buyerFromGrid(grid),
    project: '',
    structure_type: '',
    kwp: null,
    mt: null,
    // OC date, dispatch date and PO date are different dates. Only a date
    // printed under its own label is used; a missing date is asked for.
    po_date: after(/\bPO\s*Date\b/i) || after(/Purchase\s*Order\s*Date/i),
    conf_date: after(/(?:ERP\s*)?Confirmation\s*Date/i) || after(/Confirmed\s*(?:on|Date)/i),
    due_date: after(/Customer\s*Due\s*Date/i),
    priority: '',
    sales_owner: '',
    o_des: null,
    o_pro: null,
    o_prd: null,
    remarks: '',
    ref: '',
    taxable: null,
    rate: null,
    gst: null,
    grand_total: null,
    from: [],
  };
  // The vendor's own number: "OC /26-27/231" on the confirmation, sometimes as
  // its own cell under a label. It is taken as printed - one space around the
  // slash tidied up, nothing else - because the office quotes it back to the
  // customer and the plant writes it on the file.
  out.ref = readOcNumber(rowsText);
  // A filename date may be an invoice or quotation date, not a PO date.
  // The same fields a person would look for on the page, each read only where
  // the document names it. A missing value stays missing and is asked for later.
  // "Solar Modules Mounting Structure" is the long name an OC prints for MMS,
  // so the shared reader reduces it to the value the order book uses.
  out.structure_type = structureType(flat);
  const priorityRow = rowsText.find((r) => /\bpriority\b/i.test(r));
  if (priorityRow) {
    const hit = /\bpriority\b\s*[:\-]?\s*(low|medium|high|urgent|critical)\b/i.exec(priorityRow);
    if (hit) out.priority = titleCase(hit[1].toLowerCase());
  }
  const salesRow = rowsText.find((r) => /sales\s*(?:owner|person|executive|manager|representative|rep)\b/i.test(r));
  if (salesRow) {
    const hit = /sales\s*(?:owner|person|executive|manager|representative|rep)\b\s*[:\-]?\s*([A-Za-z][A-Za-z .'&-]{1,48})/i.exec(salesRow);
    if (hit) out.sales_owner = tidyWords(hit[1].replace(/\s*\|.*$/, '')).slice(0, 60);
  }
  // Only an explicitly labelled per-MT rate is eligible for the order rate.
  // A rate next to a kW quantity belongs to that document line instead.
  const explicitNumber = (label, max = 1e12, allowPercent = false) => {
    const values = [];
    for (const row of rowsText) {
      const hit = label.exec(row);
      if (!hit) continue;
      const chunks = row.slice(hit.index + hit[0].length).split('|');
      const first = chunks[0].trim();
      const value = !first || /^[:=]$/.test(first) ? (chunks[1] || '') : first;
      const amount = (allowPercent
        ? /^\s*[:=]?\s*(?:₹|rs\.?\s*)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s*%)?\s*$/i
        : /^\s*[:=]?\s*(?:₹|rs\.?\s*)?\s*([\d,]+(?:\.\d{1,2})?)\s*$/i).exec(value);
      if (!amount) continue;
      const n = numberFrom(amount[1]);
      if (n !== null && n >= 0 && n <= max) values.push(n);
    }
    return values.length && values.every((n) => n === values[0]) ? values[0] : null;
  };
  out.rate = explicitNumber(/\brate\s*(?:per\s*mt|\(\s*(?:₹|rs\.?)?\s*\/\s*mt\s*\)|\/\s*mt)/i);
  out.gst = explicitNumber(/\bgst\s*(?:rate|%)(?:\s*\(%\))?/i, 50, true)
    ?? explicitNumber(/\bgst\b(?=\s*[:=]?\s*\d[\d,.]*\s*%)/i, 50, true);
  out.document_taxable = explicitNumber(/\btotal\s*\(\s*before\s*tax\s*\)|\b(?:total\s*)?taxable\s*(?:amount|value)\b/i);
  out.document_tax = explicitNumber(/\btotal\s+tax\b/i);
  // Legacy preview only: never treat a generic total as a before-tax figure.
  out.taxable = out.document_taxable;
  // Only an explicitly labelled grand total on the same row is safe. Multiple
  // different totals are ambiguous (e.g. several documents); leave blank.
  out.grand_total = explicitNumber(/\bgrand\s*total\b/i);
  const daysFor = (word) => {
    const row = rowsText.find((r) => new RegExp(`${word}\\s*(?:days?)?`, 'i').test(r));
    if (!row) return null;
    const hit = new RegExp(`${word}\\s*(?:days?)?\\s*[:\\-]?\\s*(\\d{1,3})`, 'i').exec(row);
    if (hit) return Number(hit[1]);
    const any = /(\d{1,3})\s*(?:days?|d)\b/i.exec(row);
    return any ? Number(any[1]) : null;
  };
  out.o_des = daysFor('design');
  out.o_pro = daysFor('procurement');
  out.o_prd = daysFor('production');
  const remarkRow = rowsText.find((r) => /\bremarks?\b|\bnotes?\b/i.test(r));
  if (remarkRow) {
    const hit = /\b(?:remarks?|notes?)\b\s*[:\-]\s*(.{1,160})/i.exec(remarkRow);
    if (hit) out.remarks = tidyWords(hit[1].replace(/\s*\|.*$/, '')).slice(0, 160);
  }
  // Numbers, only where the document itself names the unit.
  const kwp = /(\d+(?:\.\d+)?)\s*k\s*w\s*p/i.exec(flat);
  if (kwp) out.kwp = Number(kwp[1]);
  const mt = /(\d+(?:\.\d+)?)\s*m\s*t\b/i.exec(flat);
  if (mt) out.mt = Number(mt[1]);
  // The first line item is the job in most OCs.
  const headAt = clean.findIndex((row) => row.some((c) => /description/i.test(String(c || ''))));
  if (headAt >= 0) {
    // A line item row is the first row under that header that carries numbers as
    // well as words: quantity, rate, amount. The fine print has words only.
    for (let r = headAt + 1; r < Math.min(clean.length, headAt + 8); r++) {
      const row = clean[r] || [];
      const numeric = row.filter((c) => /^[\d.,%\s]+$/.test(String(c || '')) && String(c || '').trim()).length;
      if (numeric < 2) continue;
      const cell = row
        .slice(1)
        .map((c) => String(c || '').trim())
        .find((c) => c.length > 6 && !/^[\d.,%]+$/.test(c) && /[a-z]/i.test(c));
      if (cell) out.project = cell.slice(0, 90);
      break;
    }
  }
  // A file named after the customer is the commonest hint there is - but only
  // when the document has something order-like in it. A TDS certificate called
  // "TDS_Sample Person" is not an order from that person, and pre-filling a
  // wrong customer is worse than pre-filling nothing.
  // A document signal is required before a filename can identify a hint. The
  // hint is never copied into the customer field that gets saved: the reviewer
  // is asked to type the buyer.
  const documentSignals = Boolean(out.po_date || out.conf_date || out.due_date || out.kwp || out.mt
    || out.project || out.ref || out.taxable);
  let fromName = '';
  if (documentSignals) {
    // Underscores are part of a file name but not of a word: "Example_OC_26-27"
    // must not leave "OC" behind as if it were the customer's name.
    const base = String(fileName || '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/order[\s_-]*confirmation/gi, ' ')
      .replace(/^(tds|invoice|receipt|challan|quotation|quote|grn|payment|statement|report|scan)\b[\s_-]*/i, ' ')
      .replace(/[_\s./-]+/g, ' ')
      .trim();
    const hint = base.split(/\s+/).filter((w) => w
      && !/^(?:oc|po|ocno|pono)$/i.test(w)
      && !/^\d+$/.test(w)).join(' ').trim();
    if (hint.length >= 3 && !/^(orders?|import|sheet|scan|document)$/i.test(hint)) fromName = titleCase(hint);
  }
  // A buyer printed on the page wins. A filename hint only marks that the
  // buyer is unverified so the review asks for it; it is never saved as the
  // customer name.
  if (fromName && !out.customer && !/^(?:proforma|sales|order)\b/i.test(fromName)) out._customerFromFilename = true;
  if (out.customer) out.from.push('customer');
  if (out.project) out.from.push('item');
  if (out.structure_type) out.from.push('structure');
  if (out.po_date) out.from.push('PO date');
  if (out.conf_date) out.from.push('confirmation date');
  if (out.due_date) out.from.push('customer due date');
  if (out.kwp) out.from.push('kWp');
  if (out.mt) out.from.push('MT');
  if (out.priority) out.from.push('priority');
  if (out.sales_owner) out.from.push('sales owner');
  if (out.o_des || out.o_pro || out.o_prd) out.from.push('delivery plan');
  if (out.remarks) out.from.push('remarks');
  if (out.taxable) out.from.push('taxable amount');
  return out;
}

/* The order fields the import reviews, and the names the office uses for
 * them. The template CSV has these columns; a document may have only some, and
 * the ones it has are shown back before anything is saved. */
const IMPORT_PARAMS = [
  { key: 'customer', label: 'Customer', type: 'text', hint: 'The name this order is filed under', ask: ['customer'] },
  { key: 'project', label: 'Project', type: 'text', hint: 'Site or job name', ask: ['project'] },
  { key: 'structure_type', label: 'Structure type', type: 'text', hint: 'MMS, RCC or rooftop', ask: ['structure_type'] },
  { key: 'capacity', label: 'Capacity & weight', type: 'capacity', ask: ['kwp', 'mt'] },
  { key: 'po_date', label: 'PO date', type: 'date', ask: ['po_date'] },
  { key: 'conf_date', label: 'Confirmation date', type: 'date', ask: ['conf_date'] },
  { key: 'due_date', label: 'Customer due date', type: 'date', hint: 'The date we promised the customer', ask: ['due_date'] },
  { key: 'priority', label: 'Priority', type: 'select', ask: ['priority'], options: ['Low', 'Medium', 'High', 'Urgent'] },
  { key: 'sales_owner', label: 'Sales owner', type: 'text', hint: 'e.g. Suraj Chaudhari', ask: ['sales_owner'] },
  { key: 'ref', label: 'OC / PO number', type: 'text', hint: 'As printed on the document', ask: ['ref'] },
  { key: 'rate', label: 'Rate ₹ per MT', type: 'number', hint: 'Only if known per MT', ask: ['rate'] },
  { key: 'gst', label: 'GST %', type: 'number', hint: 'Leave blank if unknown', ask: ['gst'] },
  { key: 'grand_total', label: 'Grand total ₹', type: 'number', hint: 'As printed on the document', ask: ['grand_total'] },
  { key: 'plan', label: 'Delivery plan', type: 'plan', ask: ['o_des', 'o_pro', 'o_prd'] },
  { key: 'remarks', label: 'Remarks', type: 'text', hint: 'Anything the team should know', ask: ['remarks'] },
];

const hasValue = (value) => value !== null && value !== undefined && String(value).trim() !== '';

/* Every field an order row carries. Used when a file's guess should fill the
 * gaps in its rows, and when a person's answers fill the gaps before saving. */
const ORDER_FILL_KEYS = ['customer', 'project', 'structure_type', 'kwp', 'mt', 'po_date',
  'conf_date', 'due_date', 'priority', 'sales_owner', 'o_des', 'o_pro', 'o_prd', 'remarks',
  'rate', 'gst', 'taxable', 'grand_total', 'ref'];

/* A parameter counts as found when the row holds it. Size is one idea: kWp for a
 * roof, MT for material - a document that gives either has answered it. */
function paramValue(row, param) {
  if (!row) return '';
  if (param.key === 'capacity') {
    // MT is the number the plant plans in, so MT is what answers this - and
    // only MT. A file that gave only kWp still asks, with the kWp already in
    // the box next to it. Before this, a 500 kWp line counted as "size found"
    // and the quantity arrived empty with no way to type it in.
    return hasValue(row.mt) ? `${row.mt} MT` : '';
  }
  if (param.key === 'plan') {
    const parts = [];
    if (hasValue(row.o_des)) parts.push(`Design ${row.o_des}d`);
    if (hasValue(row.o_pro)) parts.push(`Procurement ${row.o_pro}d`);
    if (hasValue(row.o_prd)) parts.push(`Production ${row.o_prd}d`);
    return parts.join(' · ');
  }
  const value = hasValue(row[param.key]) ? String(row[param.key]) : '';
  if (param.type === 'date' && value) return repDate(value);
  return value;
}

/* What the file gave us, out of the review fields. The percentage on the ring and the
 * badge in step two are the same number, so they can never disagree. */
function importScore(rows) {
  const first = rows && rows[0] ? rows[0] : {};
  const found = IMPORT_PARAMS.filter((param) => paramValue(first, param));
  return {
    found,
    missing: IMPORT_PARAMS.filter((param) => !paramValue(first, param)),
    percent: Math.round((found.length / IMPORT_PARAMS.length) * 100),
    total: IMPORT_PARAMS.length,
    // The fields, in the order the office reads an order. The scan walks this
    // list one at a time, so the ring climbs a point per field instead of
    // landing on the total in one jump.
    checks: IMPORT_PARAMS.map((param) => ({ label: param.label, found: found.includes(param) })),
  };
}

/* One parameter as the scan shows it: a tick on green when the file answered it,
 * an amber mark when it did not. Both stay on the screen - a list of only the
 * wins is a receipt, not a report, and the whole point of the scan is to say
 * what the file did not have before anyone saves it. */
function importChipHtml(label, found) {
  return `<span class="imp-chip ${found ? 'ok' : 'miss'}"><i>${found ? '&#10003;' : '!'}</i>${esc(label)}</span>`;
}

/* The walk itself. Each step is a real field the reader looked for: found fields
 * turn the ring by one field, missing ones are marked and leave it alone, so
 * the figure that ends up on screen is the figure the file earned - it never
 * walks backwards, which is what a reading bar that reached 88% and then fell
 * to 60% used to do.
 *
 * The whole walk is budgeted, not fixed: all points share a short time budget,
 * because the review is what the person is waiting for, not the animation. */
const IMPORT_REVEAL_BUDGET_MS = 1200;

async function revealImportChecks(match, ui) {
  const checks = (match && match.checks) || [];
  if (!checks.length) return;
  const total = match.total || checks.length;
  const step = Math.min(140, Math.floor(IMPORT_REVEAL_BUDGET_MS / checks.length));
  let found = 0;
  if (ui.head) ui.head.hidden = false;
  if (ui.chips) ui.chips.innerHTML = '';
  for (const check of checks) {
    if (check.found) found += 1;
    if (ui.chips) ui.chips.insertAdjacentHTML('beforeend', importChipHtml(check.label, check.found));
    if (ui.left) ui.left.textContent = `${found} of ${total}`;
    if (ui.count) ui.count.textContent = `${found} of ${total} fields found`;
    if (ui.step) ui.step.textContent = check.found ? `Found: ${check.label}` : `Not in this file: ${check.label}`;
    if (ui.setDial && found) ui.setDial((found / total) * 100);
    if (step) await new Promise((r) => setTimeout(r, step));
  }
  if (ui.setDial) ui.setDial(match.percent);
}

/* What is genuinely missing from the rows about to be imported. A parameter is
 * asked for only when every row is missing it; one row that has a value is
 * enough to answer it for the batch. */
function askWhich(rows) {
  const keys = IMPORT_PARAMS
    .filter((param) => (param.key === 'capacity'
      ? rows.every((row) => !hasValue(row.mt))
      : param.key === 'plan'
        ? rows.every((row) => ['o_des', 'o_pro', 'o_prd'].some((key) => !hasValue(row[key])))
        : rows.every((row) => !paramValue(row, param))))
    .map((param) => param.key);
  // The capacity card already asks for kWp when weight is missing. If weight is
  // present but capacity is absent, ask for kWp separately instead of hiding it.
  if (rows.length && rows.every((row) => hasValue(row.mt) && !hasValue(row.kwp))) keys.unshift('kwp');
  return keys;
}

function askInputHtml(key, type, value, hint) {
  const attrs = type === 'number' ? 'step="0.01" min="0" inputmode="decimal"' : '';
  return `<input name="ask_${key}" type="${type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}"
    value="${esc(value)}" ${attrs} placeholder="${hint ? esc(hint) : 'Leave empty to skip'}" />`;
}

/* The block that asks. Every field can be skipped; the note says so, so nobody
 * sits waiting for a value they do not have. */
function askFieldsHtml(suggest, which, mode) {
  const params = IMPORT_PARAMS.filter((param) => which.includes(param.key));
  if (which.includes('kwp')) params.unshift({ key: 'kwp', label: 'Capacity kWp', type: 'number', hint: 'Leave blank if unknown', ask: ['kwp'] });
  if (!params.length) return importDesignCard();
  const salesPos = IMPORT_PARAMS.findIndex((param) => param.key === 'sales_owner');
  let designPlaced = false;
  const rows = params.map((param) => {
    const value = paramValue(suggest, param);
    let body = '';
    if (param.type === 'capacity') {
      const showKwp = mode !== 'document' || !hasValue(suggest && suggest.kwp);
      // Suggested weights are stored in MT; convert the displayed number to kg
      // to match the default unit, without changing the actual weight on save.
      const mt = suggest && suggest.mt;
      const suggestedKg = hasValue(mt) && Number.isFinite(Number(mt)) ? Number((Number(mt) * 1000).toPrecision(15)) : '';
      body = `<div class="imp-capacity ${showKwp ? '' : 'weight-only'}" data-order-qty>
        ${showKwp ? `<label><span>kWp</span>${askInputHtml('kwp', 'number', (mode === 'document' ? '' : suggest && suggest.kwp), 'e.g. 500')}</label>` : ''}
        <label><span>Weight</span><input name="ask_mt" type="number" step="any" min="0" inputmode="decimal"
          value="${esc(suggestedKg)}" placeholder="e.g. 500" data-order-qty-value /></label>
        <label><span>Weight unit</span><span class="order-unit-picker"><select name="ask_mt_unit" aria-label="Weight unit" data-order-qty-unit>
          <option value="kg" selected>kg</option><option value="MT">MT / tonne</option>
        </select><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span></label>
      </div>`;
    } else if (param.type === 'plan') {
      // The boxes show what Settings is set to, greyed, so the person can see the
      // days this order will actually run on - and type a number only when this
      // order is different. Before, three empty boxes asked a question the
      // software already knew the answer to.
      const dur = (S.d && S.d.settings && S.d.settings.dur) || {};
      const cap = Number((S.d && S.d.settings && S.d.settings.cap) || 0);
      const mt = Number((suggest && suggest.mt) || 0);
      const autoPro = cap > 0 && mt > 0 ? Math.ceil(mt / cap) : null;
      const planBox = (name, label, value, fallback, hint) => mode === 'document' && hasValue(value) ? '' : `<label><span>${label}</span>
        <input name="ask_${name}" type="number" step="1" min="0" inputmode="numeric"
          value="${value === null || value === undefined ? '' : esc(value)}"
          placeholder="${fallback === null || fallback === undefined ? esc(hint) : esc(fallback)}" />
        <i class="imp-plan-note">${fallback === null || fallback === undefined ? '' : `Default: ${esc(fallback)} ${Number(fallback) === 1 ? 'day' : 'days'}`}</i></label>`;
      body = `<div class="imp-miss-three">
        ${planBox('o_des', 'Design', suggest && suggest.o_des, dur.des, 'Automatic')}
        ${planBox('o_pro', 'Procurement', suggest && suggest.o_pro, dur.pro, 'Automatic')}
        ${planBox('o_prd', 'Production', suggest && suggest.o_prd, autoPro, 'Automatic')}
      </div>`;
    } else if (param.type === 'select') {
      body = `<select name="ask_${param.ask[0]}">
        <option value="">Select priority...</option>
        ${param.options.map((opt) => `<option value="${opt}" ${value === opt ? 'selected' : ''}>${opt}</option>`).join('')}
      </select>`;
    } else if (param.key === 'sales_owner') {
      // The same names the order form offers - Sales first, management after,
      // and still free text for anyone whose account is not on the list yet.
      body = `<input name="ask_sales_owner" type="text" list="impOwnerList" autocomplete="off"
        value="${esc(value)}" placeholder="Start typing a name" />
        <datalist id="impOwnerList">${orderOwnerNames().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
    } else {
      body = askInputHtml(param.ask[0], param.type, value, param.hint);
    }
    const before = !designPlaced && IMPORT_PARAMS.indexOf(param) > salesPos ? (designPlaced = true, importDesignCard()) : '';
    const after = param.key === 'sales_owner' ? (designPlaced = true, importDesignCard()) : '';
    return `${before}<div class="imp-miss-row" data-param="${param.key}">
      <div class="imp-miss-head">
        <span>${esc(param.label)}${value ? ' <i class="imp-sug">from the file</i>' : ''}</span>
        <button type="button" class="imp-skip" data-imp-skip>Skip</button>
      </div>
      ${body}
    </div>${after}`;
  }).join('') + (designPlaced ? '' : importDesignCard());
  return `<div class="imp-panel warn">
    <p class="imp-panel-cap">${mode === 'manual'
      ? 'Order details - fill or skip'
      : `Missing parameters (${params.length}) - fill or skip`}</p>
    <div class="imp-ask-grid">${rows}</div>
  </div>`;
}

/* Reading one field off the form, as the type the order book stores. */
function readNumber(raw) {
  const text = String(raw ?? '').trim().replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

const IMPORT_NUMBER_KEYS = ['kwp', 'mt', 'o_des', 'o_pro', 'o_prd', 'rate', 'gst', 'grand_total'];
const IMPORT_DATE_KEYS = ['po_date', 'conf_date', 'due_date'];

function askValues(data, keys) {
  const out = {};
  for (const key of keys) {
    const raw = String(data['ask_' + key] ?? '').trim();
    if (!raw) continue;
    if (IMPORT_NUMBER_KEYS.includes(key)) out[key] = readNumber(raw);
    else if (IMPORT_DATE_KEYS.includes(key)) out[key] = parseDate(raw);
    else out[key] = tidyWords(raw);
  }
  return out;
}

function blankOrder(fill) {
  return {
    customer: fill.customer || '',
    project: fill.project || '',
    structure_type: fill.structure_type || '',
    kwp: fill.kwp === undefined ? null : fill.kwp,
    mt: fill.mt === undefined ? null : fill.mt,
    po_date: fill.po_date || null,
    conf_date: fill.conf_date || null,
    due_date: fill.due_date || null,
    priority: fill.priority || '',
    sales_owner: fill.sales_owner || '',
    o_des: fill.o_des === undefined ? null : fill.o_des,
    o_pro: fill.o_pro === undefined ? null : fill.o_pro,
    o_prd: fill.o_prd === undefined ? null : fill.o_prd,
    remarks: fill.remarks || '',
    // Operational rate and GST are separate from the document's own figures.
    rate: fill.rate === undefined ? null : fill.rate,
    gst: fill.gst === undefined ? null : fill.gst,
    taxable: fill.taxable === undefined ? null : fill.taxable,
    grand_total: fill.grand_total === undefined ? null : fill.grand_total,
    document_values: fill.document_values || null,
    // The vendor's OC / PO number, printed on the order confirmation.
    ref: fill.ref || '',
  };
}

/* ── reading an OC the way a person reads it ─────────────────────
 * An order confirmation is prose, not a table: a buyer block, an OC number, a
 * dispatch date, then line items that read "1 Solar Modules Mounting | 730890 |
 * 30.00KW | 6,800.00". The number that matters is the one with a unit stuck to
 * it: KW is capacity, Kg and MT are material. So the document is read for those
 * units, the quantities are added up, and only what is genuinely absent is
 * ever asked for.
 */

const QTY_UNITS = 'kwp|kw|mwp|mt|m ?ton(?:ne)?s?|ton(?:ne)?s?|kgs?|nos?|no\\.|pcs?|pieces?|units?|sets?';
const qtyPattern = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${QTY_UNITS})\\b`, 'i');

function numberFrom(text) {
  const clean = String(text || '').replace(/,/g, '');
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

/* Each line item in one pass: quantity, unit, and the words that name it. */
function itemLines(clean) {
  const lines = [];
  const rowText = clean.map((row) => row.filter(Boolean).join(' | '));
  const headerIndex = clean.findIndex((row) => /(?:quantity|qty)/i.test(row.join(' ')) && /\brate\b/i.test(row.join(' ')));
  const headerRow = clean[headerIndex] || [];
  const header = headerRow.join(' | ');
  const rateTable = Boolean(header);
  const taxKinds = [...header.matchAll(/\b(IGST|CGST|SGST)\b/gi)].map((m) => m[1].toUpperCase());
  // Do not borrow /kg from a different column such as Weight/kg.
  const rateHeader = headerRow.find((cell) => /\brate\b/i.test(cell)) || '';
  const headerRate = /\brate\b\s*(?:\(\s*)?(?:(?:₹|rs\.?)\s*)?(?:\/\s*|per\s+)([a-z]+(?:\s+(?:tons?|tonnes?))?)/i.exec(rateHeader);
  const headerRateUnit = headerRate ? (parsedWeightUnit(headerRate[1]) || null) : null;
  const matchedRows = new Set();
  for (let idx = 0; idx < clean.length; idx++) {
    const row = clean[idx];
    const joined = rowText[idx];
    if (!joined) continue;
    // A rate of "6,800.00" has no unit, so it cannot be mistaken for a quantity.
    const hit = qtyPattern.exec(joined);
    if (!hit) continue;
    const qty = numberFrom(hit[1]);
    if (qty === null) continue;
    matchedRows.add(idx);
    const rawUnit = hit[2].toLowerCase().replace(/[. ]/g, '');
    const weightUnit = parsedWeightUnit(rawUnit);
    const unit = weightUnit === 'MT' ? 'mt' : weightUnit === 'kg' ? 'kg' : /^no/.test(rawUnit) ? 'no' : rawUnit;
    let desc = '';
    let descCol = -1;
    for (let ci = 0; ci < row.length; ci++) {
      const text = String(row[ci] || '').trim();
      if (!text) continue;
      const quantityAt = qtyPattern.exec(text);
      if (quantityAt) {
        // PDF text can place description and quantity in a single cell.
        const prefix = text.slice(0, quantityAt.index).trim();
        if (/[A-Za-z]/.test(prefix) && !prefix.includes('₹')) desc = desc ? `${desc} ${prefix}` : prefix;
        break;                                       // the quantity ends the name
      }
      if (text.includes('\u20b9') || !/[A-Za-z]/.test(text)) continue; // money, HSN, tax
      if (descCol < 0) descCol = ci;
      desc = desc ? `${desc} ${text}` : text;
    }
    // A long item name wraps onto the next row before its "Item ID" line
    // ("Solar Modules Mounting" + "Structure"). Keep those title lines, and
    // stop at Item ID so drawing notes do not become part of the project name.
    if (descCol >= 0) {
      for (let k = idx + 1; k < Math.min(clean.length, idx + 5); k++) {
        const next = clean[k] || [];
        const nonEmpty = next.filter((c) => String(c || '').trim());
        if (!nonEmpty.length) continue;
        const cell = String(next[descCol] || '').trim();
        if (!cell) break;
        if (/^item\s*id\b/i.test(cell) || qtyPattern.test(rowText[k] || '')) break;
        if (nonEmpty.length > 1 || /\d/.test(cell) || cell.split(/\s+/).filter(Boolean).length > 4) break;
        desc = desc ? `${desc} ${cell}` : cell;
        if (desc.split(/\s+/).filter(Boolean).length >= 8) break;
      }
    }
    desc = desc.replace(/^\d+\s*/, '').replace(/\bItem\s*ID\s*:?\s*[A-Za-z0-9-]+/i, '').trim();
    const following = joined.slice(hit.index + hit[0].length);
    const rateMatch = /^\s*(?:\|\s*)?(?:₹|rs\.?\s*)\s*([\d,]+(?:\.\d{1,2})?)(?=$|\s|\||\/|per\b)/i.exec(following);
    const sourceRate = rateTable && rateMatch ? numberFrom(rateMatch[1]) : null;
    // A per-kg price may become a per-MT order rate only when the rate itself
    // says its unit: "₹125.00 /Kg" or "₹125.00 per kg", or a header that states
    // the rate column's unit. A kg quantity alone does not label the rate.
    let sourceRateUnit = null;
    if (sourceRate !== null) {
      const afterRate = following.slice(rateMatch[0].length);
      // An explicit unsupported or conflicting unit defeats the header too.
      const rateUnitMatch = /^\s*(?:\/\s*|per\s+)([a-z]+(?:\s+(?:tons?|tonnes?))?)/i.exec(afterRate);
      const lineUnit = rateUnitMatch ? (parsedWeightUnit(rateUnitMatch[1]) || null) : null;
      sourceRateUnit = rateUnitMatch
        ? (lineUnit && (!headerRate || headerRateUnit === lineUnit) ? lineUnit : null)
        : headerRateUnit;
    }
    const percentages = [...following.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
    const sourceTaxes = taxKinds.length && percentages.length === taxKinds.length && percentages.every((n) => Number.isFinite(n) && n >= 0 && n <= 100)
      ? taxKinds.map((kind, i) => `${kind} ${percentages[i]}%`).join(', ') : '';
    lines.push({ qty, unit, desc: tidyWords(desc).slice(0, 90), sourceRate, sourceRateUnit, sourceTaxes });
  }
  // A skipped item row makes aggregate GST/rate unsafe. Watch the quantity
  // column and money/tax-bearing rows, stopping at the totals/footer.
  let incomplete = false;
  if (headerIndex >= 0) {
    const quantityColumn = headerRow.findIndex((cell) => /(?:quantity|qty)/i.test(cell));
    for (let i = headerIndex + 1; i < clean.length; i++) {
      const row = clean[i], text = row.filter(Boolean).join(' | ');
      if (/^\s*(?:grand\s+total|total\b|taxable\s+(?:amount|value)|terms?\b|remarks?\b)/i.test(text)) break;
      if (matchedRows.has(i)) continue;
      const qtyCell = quantityColumn >= 0 ? String(row[quantityColumn] || '') : '';
      if ((/\d/.test(qtyCell) && !/^(?:rate|amount)\b/i.test(qtyCell)) ||
          (/\d/.test(text) && /(?:₹|\brs\.?\s*\d|\d\s*%)/i.test(text))) incomplete = true;
    }
  }
  lines.incomplete = incomplete;
  return lines;
}

/* The long name an order confirmation prints for a structure, reduced to the
 * short values the order book uses. Anything it does not recognise is left as
 * the person typed it. */
const STRUCTURE_FORMS = [
  [/\b(?:solar\s+)?(?:modules?\s+)?mounting\s+(?:structure|system)\b/i, 'MMS'],
  [/\bsolar\s+(?:modules?\s+)?mounting\b/i, 'MMS'],
  [/\bmodules?\s+mounting\b/i, 'MMS'],
  [/\bMMS\b/i, 'MMS'],
  [/\bRCC\b/i, 'RCC'],
  [/\bground\s*mount(?:ed)?\b/i, 'Ground mount'],
  [/\belevated\b/i, 'Elevated'],
  [/\brooftop\b/i, 'Rooftop'],
  [/\bcarport\b/i, 'Carport'],
  [/\bcanopy\b/i, 'Canopy'],
];

function structureType(text) {
  const hit = STRUCTURE_FORMS.find(([pattern]) => pattern.test(String(text || '')));
  return hit ? hit[1] : '';
}

/* What an OC actually says, with nothing invented: every value either came out
   of the document or is missing on purpose. */
/* The OC / PO number off a page, verbatim.
 *
 * "Order Confirmation | OC /26-27/221 | 2026-11-17" carries the number in the
 * middle cell; a labelled table carries it in the cell after "OC Number". Both
 * are read, and the prefix is kept, because "OC/26-27/221" is what a person
 * says and what the customer's file says.
 */
function readOcNumber(rows) {
  // Prefer an explicitly printed OC even when a customer PO appears earlier.
  for (const prefix of ['OC', 'PO']) for (const row of rows || []) {
    const cells = String(row || '').split(/[|,;]/).map((c) => c.trim()).filter(Boolean);
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const marker = new RegExp(`\\b${prefix}\\b\\s*(?:Number\\b|No\\b\\.?|#|(?=[/:\\-\\d]))`, 'i');
      if (!marker.test(cell)) continue; // e.g. OC Date is not an OC number
      const rest = cell.replace(new RegExp(`^.*?\\b${prefix}\\b\\s*(?:Number|No\\.?|#)?\\s*[:\\-]?\\s*`, 'i'), '');
      const pick = /\d[\d\/.\- ]{1,}/.test(rest) ? rest : (cells[i + 1] || '');
      const hit = /\d[\d\/.\- ]{1,}/.exec(pick);
      if (!hit) continue;
      const body = hit[0].trim().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
      if (body.replace(/[^\d]/g, '').length < 4) continue;
      return `${prefix}/${body}`.replace(/\/{2,}/g, '/');
    }
  }
  return '';
}

function lineGstTotal(line) {
  const parts = [...String(line && line.sourceTaxes || '').matchAll(/\b(IGST|CGST|SGST|UTGST)\s+(\d+(?:\.\d+)?)%/gi)]
    .map((m) => ({ kind: m[1].toUpperCase(), rate: Number(m[2]) }));
  if (!parts.length) return null;
  const totals = new Map();
  for (const part of parts) totals.set(part.kind, (totals.get(part.kind) || 0) + part.rate);
  if (totals.size === 1 && totals.has('IGST')) return totals.get('IGST');
  const cgst = totals.get('CGST');
  const sgst = totals.get('SGST') ?? totals.get('UTGST');
  if (totals.size === 2 && cgst !== undefined && sgst !== undefined) return Math.round((cgst + sgst) * 100) / 100;
  return null;
}

function orderRateFromLines(lines, explicit) {
  if (explicit !== null && explicit !== undefined && !lines.length) return explicit;
  const weights = lines.filter((line) => parsedWeightUnit(line.unit) === 'kg' || parsedWeightUnit(line.unit) === 'MT');
  if (!weights.length || weights.length !== lines.length) return null;
  const rates = weights.map((line) => {
    if (line.sourceRate === null || line.sourceRate === undefined) return null;
    // Convert only from a clearly printed rate unit; never from the quantity
    // unit alone. Without a printed rate unit the order rate stays blank.
    if (line.sourceRateUnit === 'kg') return line.sourceRate * 1000;
    if (line.sourceRateUnit === 'MT') return line.sourceRate;
    return null;
  });
  if (!rates.every((rate) => rate !== null && rate === rates[0])) return null;
  const inferred = Math.round(rates[0] * 100) / 100;
  return explicit === null || explicit === undefined || explicit === inferred ? inferred : null;
}

function extractDocumentOrder(grid, fileName) {
  const clean = grid.map((row) => row.map((c) => tidyWords(c)));
  const guess = suggestOrder(grid, fileName);
  const lines = itemLines(clean);
  let kwp = null;
  let mt = null;
  for (const line of lines) {
    if (/^(kwp|kw|mwp)$/.test(line.unit)) kwp = Math.round(((kwp || 0) + line.qty * (line.unit === 'mwp' ? 1000 : 1)) * 100) / 100;
    else if (line.unit === 'kg') mt = (mt || 0) + line.qty / 1000;
    else if (line.unit === 'mt') mt = (mt || 0) + line.qty;
    // Counts (No / Nos) and other non-size units are kept for tax checks but
    // never added to MT.
  }
  // A partial item list cannot safely supply an order-wide quantity either.
  if (lines.incomplete) { kwp = null; mt = null; }
  const descriptions = [...new Set(lines.map((l) => l.desc).filter(Boolean))];
  const project = descriptions.length
    ? `${descriptions[0]}${descriptions.length > 1 ? ` (+${descriptions.length - 1} more)` : ''}`
    : guess.project;
  // Never turn a document's total or per-kW price into a per-MT order rate.
  // A line converts to per MT only when the printed rate unit says kg or MT,
  // every line is a weight line at the same rate, and a per-kW line never does.
  const rate = lines.incomplete ? null : orderRateFromLines(lines, guess.rate);
  const lineGst = lines.map(lineGstTotal);
  const gst = lines.incomplete ? null : (guess.gst !== null && guess.gst !== undefined
    ? (lineGst.some((value) => value !== null && value !== guess.gst) ? null : guess.gst)
    : (lineGst.length && lineGst.every((value) => value !== null && value === lineGst[0]) ? lineGst[0] : null));
  const order = blankOrder({
    customer: guess.customer,
    project,
    structure_type: guess.structure_type,
    kwp: kwp === null ? undefined : kwp,
    mt: mt === null ? undefined : mt,
    po_date: guess.po_date,
    conf_date: guess.conf_date,
    due_date: guess.due_date,
    priority: guess.priority,
    sales_owner: guess.sales_owner,
    o_des: guess.o_des === null ? undefined : guess.o_des,
    o_pro: guess.o_pro === null ? undefined : guess.o_pro,
    o_prd: guess.o_prd === null ? undefined : guess.o_prd,
    ref: guess.ref || '',
    remarks: guess.remarks,
    rate: rate === null ? undefined : rate,
    gst: gst === null ? undefined : gst,
    taxable: guess.taxable,
    document_values: { taxable: guess.document_taxable, tax: guess.document_tax, lines: lines.map((l) => ({ description: l.desc, quantity: l.qty, unit: l.unit, rate: l.sourceRate, taxes: l.sourceTaxes })) },
    grand_total: guess.grand_total,
  });
  if (guess._customerFromFilename) order._customerFromFilename = true;
  const weightLines = lines.incomplete ? [] : lines.filter((line) => line.unit === 'kg' || line.unit === 'mt');
  if (weightLines.length === 1) {
    order._quantityInput = weightLines[0].qty;
    order._quantityUnit = weightLines[0].unit === 'kg' ? 'kg' : 'MT';
  }
  if (weightLines.length > 1) { order._quantityInput = mt; order._quantityUnit = 'MT'; }
  const filled = IMPORT_PARAMS.filter((param) => paramValue(order, param)).map((param) => param.key);
  return { order, guess, lines, filled, ref: guess.ref };
}

// Each source row gets its own control, so mixed-unit sheets are safe to review.
function importQuantitiesHtml(rows) {
  const entries = rows.map((row, i) => ({ row, i })).filter(({ row }) => row._quantityInput !== undefined && String(row._quantityInput).trim() !== '');
  if (!entries.length) return '';
  return `<section class="imp-quantities"><p class="imp-panel-cap">Review order quantities</p>
    <p class="sub-line">Check the number and unit for each order. Changing the unit interprets the number in that unit. 1 MT = 1,000 kg; rates stay per MT.</p>
    ${entries.map(({ row, i }) => `<div class="imp-quantity-row" data-import-quantity="${i}">
      <b>${esc(row.customer || row.project || `Order ${i + 1}`)}</b>
      ${orderQtyField(`imp_qty_${i}`, `imp_qty_unit_${i}`, row._quantityInput, row._quantityUnit)}
    </div>`).join('')}</section>`;
}

// Values detected from a document must remain editable before any write.
function importDocumentReviewHtml(row) {
  const fields = [
    ['customer', row._customerFromFilename ? 'Customer · suggested from filename, verify' : 'Customer', 'text'], ['project', 'Project / site', 'text'],
    ['structure_type', 'Structure type', 'text'], ['kwp', 'Capacity kWp', 'number'],
    ['po_date', 'PO date', 'date'], ['conf_date', 'Confirmation date', 'date'],
    ['due_date', 'Customer due date', 'date'], ['priority', 'Priority', 'text'],
    ['sales_owner', 'Sales owner', 'text'], ['remarks', 'Remarks', 'text'],
    ['o_des', 'Design days', 'number'], ['o_pro', 'Procurement days', 'number'],
    ['o_prd', 'Production days', 'number'],
  ].filter(([key]) => hasValue(row[key]));
  if (hasValue(row.ref)) fields.push(['ref', 'OC / PO number', 'text']);
  return `<section class="imp-quantities"><p class="imp-panel-cap">Review detected details</p>
    <p class="sub-line">Check these against the original document and correct any mistakes before importing.</p>
    <div class="form-grid">${fields.map(([key, label, type]) => `<label class="field"><span>${label}</span>
      <input data-import-document="${key}" type="${type}" ${type === 'number' ? 'step="any" min="0"' : ''} value="${esc(row[key] ?? '')}" /></label>`).join('')}</div></section>`;
}

// Values printed on the document are kept separately from billing rates.
function parseDocumentValues(value) {
  try {
    const doc = typeof value === 'string' ? JSON.parse(value) : value;
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  } catch { return {}; }
}

function documentValueLineHtml(line = {}) {
  const hint = (value) => hasValue(value) ? 'from file / saved' : 'not found';
  return `<div class="form-grid" data-document-line>
    <label class="field"><span>Item description · ${hint(line.description)}</span><input data-doc-description maxlength="120" value="${esc(line.description ?? '')}" /></label>
    <label class="field"><span>Quantity · ${hint(line.quantity)}</span><input data-doc-quantity type="number" min="0" step="any" value="${esc(line.quantity ?? '')}" /></label>
    <label class="field"><span>Quantity unit · ${hint(line.unit)}</span><input data-doc-unit maxlength="24" value="${esc(line.unit ?? '')}" placeholder="kW / MT / kg" /></label>
    <label class="field"><span>Document line rate ₹ · ${hint(line.rate)}</span><input data-doc-rate type="number" min="0" step="0.01" value="${esc(line.rate ?? '')}" /></label>
    <label class="field"><span>Tax rates on line · ${hint(line.taxes)}</span><input data-doc-taxes maxlength="80" value="${esc(line.taxes ?? '')}" placeholder="e.g. IGST 18%" /></label>
    <button type="button" class="btn ghost small" data-doc-remove>Remove line</button>
  </div>`;
}

function documentValuesEditorHtml(value) {
  const doc = parseDocumentValues(value);
  const lines = Array.isArray(doc.lines) && doc.lines.length ? doc.lines.slice(0, 50) : [{}];
  const hint = (v) => hasValue(v) ? 'from file / saved' : 'not found - enter if known';
  return `<section class="imp-quantities" data-document-values>
    <p class="imp-panel-cap">Values printed on the document</p>
    <p class="sub-line">Review each amount and unit against the PDF. These source figures are stored separately; they do not set the order rate, GST, invoices or Sales totals.</p>
    <div class="form-grid">
      <label class="field"><span>Taxable / before-tax total ₹ · ${hint(doc.taxable)}</span><input data-doc-taxable type="number" min="0" step="0.01" value="${esc(doc.taxable ?? '')}" /></label>
      <label class="field"><span>Total tax ₹ · ${hint(doc.tax)}</span><input data-doc-tax type="number" min="0" step="0.01" value="${esc(doc.tax ?? '')}" /></label>
    </div>
    <div data-document-lines>${lines.map(documentValueLineHtml).join('')}</div>
    <button type="button" class="btn ghost small" data-doc-add>Add document line</button>
  </section>`;
}

function readDocumentValues(editor) {
  const number = (input, label) => {
    const skipped = input?.closest('.imp-miss-row');
    if (skipped && (skipped.hidden || skipped.classList.contains('skipped'))) return null;
    const raw = String(input?.value || '').trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new Error(`Check ${label}`);
    return n;
  };
  const lineEls = [...editor.querySelectorAll('[data-document-line]')];
  if (lineEls.length > 50) throw new Error('Use up to 50 document lines');
  const lines = lineEls.map((line) => ({
    description: line.querySelector('[data-doc-description]').value.trim(),
    quantity: number(line.querySelector('[data-doc-quantity]'), 'document quantity'),
    unit: line.querySelector('[data-doc-unit]').value.trim(),
    rate: number(line.querySelector('[data-doc-rate]'), 'document line rate'),
    taxes: line.querySelector('[data-doc-taxes]').value.trim(),
  })).filter((line) => line.description || line.quantity !== null || line.unit || line.rate !== null || line.taxes);
  const taxable = number(editor.querySelector('[data-doc-taxable]'), 'document taxable amount');
  const tax = number(editor.querySelector('[data-doc-tax]'), 'document tax');
  return taxable === null && tax === null && !lines.length ? null : { taxable, tax, lines };
}

function documentValuesClick(event) {
  const add = event.target.closest('[data-doc-add]');
  const remove = event.target.closest('[data-doc-remove]');
  const editor = (add || remove)?.closest('[data-document-values]');
  if (!editor) return;
  if (add && editor.querySelectorAll('[data-document-line]').length < 50) {
    editor.querySelector('[data-document-lines]').insertAdjacentHTML('beforeend', documentValueLineHtml());
  }
  if (remove) remove.closest('[data-document-line]').remove();
}

function importGrandTotalsHtml(rows, document = false, mode = 'all') {
  const status = (v) => hasValue(v) ? 'from file' : 'not found - enter if known';
  const show = (v) => mode === 'all' || (mode === 'found' ? hasValue(v) : !hasValue(v));
  const entries = rows.map((row, i) => {
    const field = (label, key, value, type, extra = '') => {
      if (!show(value)) return '';
      const input = `<input data-import-${key}="${i}" type="${type}" ${extra} value="${esc(value ?? '')}" />`;
      if (mode === 'missing') return `<div class="imp-miss-row"><div class="imp-miss-head"><span>${label}</span><button type="button" class="imp-skip" data-imp-skip>Skip</button></div>${input}</div>`;
      return `<label class="field"><span>${label} · ${status(value)}</span>${input}</label>`;
    };
    const fields = [
      document ? '' : field('OC / PO number', 'ref', row.ref, 'text'),
      field('Rate ₹ per MT', 'rate', row.rate, 'number', 'min="0" step="0.01"'),
      field('GST %', 'gst', row.gst, 'number', 'min="0" max="50" step="0.01"'),
      field('Grand total ₹', 'grand-total', row.grand_total, 'number', 'min="0" step="0.01" inputmode="decimal" placeholder="Leave blank if unknown"'),
    ].filter(Boolean).join('');
    return fields ? `<div class="${mode === 'missing' ? 'imp-missing-prices' : 'form-grid'}"><b class="wide">${esc(row.customer || row.project || `Order ${i + 1}`)}</b>${fields}</div>` : '';
  }).filter(Boolean).join('');
  if (!entries) return '';
  return `<section class="imp-quantities"><p class="imp-panel-cap">${mode === 'missing' ? 'Missing price and reference' : 'Review price and reference'}</p>
    <p class="sub-line">The order rate per MT and GST are separate from document line rates; leave either blank if unknown.</p>${entries}</section>`;
}

// One editor wraps both groups so the same source values are saved once. Missing
// totals appear above; detected totals and line items remain editable below.
function importSourceTotalField(key, label, value) {
  return `<label class="field"><span>${label}</span><input data-doc-${key} type="number" min="0" step="0.01" value="${esc(value ?? '')}" placeholder="Leave blank if unknown" /></label>`;
}
function importSourceMissingHtml(value) {
  const doc = parseDocumentValues(value);
  const missing = (key, label) => `<div class="imp-miss-row" data-param="document_${key}"><div class="imp-miss-head"><span>${label}</span><button type="button" class="imp-skip" data-imp-skip>Skip</button></div><input aria-label="${label}" data-doc-${key} type="number" min="0" step="0.01" placeholder="Leave blank if unknown" /></div>`;
  const fields = [!hasValue(doc.taxable) ? missing('taxable', 'Taxable / before-tax total ₹') : '',
    !hasValue(doc.tax) ? missing('tax', 'Total tax ₹') : ''].filter(Boolean).join('');
  return fields ? `<section class="imp-source-missing"><h4>Document amounts not found</h4><p>Enter only if known; these remain separate from order pricing.</p><div class="imp-source-grid">${fields}</div></section>` : '';
}
function importSourceFoundHtml(value) {
  const doc = parseDocumentValues(value);
  const totals = [hasValue(doc.taxable) ? importSourceTotalField('taxable', 'Taxable / before-tax total ₹ · from file', doc.taxable) : '',
    hasValue(doc.tax) ? importSourceTotalField('tax', 'Total tax ₹ · from file', doc.tax) : ''].filter(Boolean).join('');
  const lines = Array.isArray(doc.lines) && doc.lines.length ? doc.lines.slice(0, 50) : [];
  return `<section class="imp-quantities imp-source-found"><p class="imp-panel-cap">Document amounts and line items</p>
    <p class="sub-line">Review against the PDF. These values do not set the order rate or GST.</p>
    ${totals ? `<div class="form-grid">${totals}</div>` : ''}
    <div data-document-lines>${lines.map(documentValueLineHtml).join('')}</div>
    <button type="button" class="btn ghost small" data-doc-add>Add document line</button>
  </section>`;
}
function importedValuesHtml(content, fileName, description = 'Review and edit the values found in the file.') {
  return `<details class="imp-imported"><summary><span class="imp-imported-icon" aria-hidden="true">✓</span><span class="imp-imported-title"><b>Imported values</b><small>${esc(description)}</small></span><span class="imp-imported-action" aria-hidden="true"><span class="imp-imported-show">View</span><span class="imp-imported-hide">Hide</span><span class="imp-imported-chevron"><svg viewBox="0 0 20 20" fill="none"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span></span></summary>
    <div class="imp-imported-body">${fileName ? `<p class="imp-imported-file">${esc(fileName)}</p>` : ''}${content}</div></details>`;
}

function detectedListHtml(row) {
  const rows = IMPORT_PARAMS.map((param) => {
    const value = paramValue(row, param);
    if (!value) return '';
    return `<div class="imp-auto-row"><span>${esc(param.label)}:</span><b>${esc(value)}</b></div>`;
  }).filter(Boolean);
  return `<div class="imp-panel ok">
    <p class="imp-panel-cap">Auto-detected from document (${rows.length})</p>
    <div class="imp-auto">${rows.join('')}</div>
  </div>`;
}

function previewHtml({ parsed, rows, mapped, fields, note, problems, detected = false, table = true, chips = true }) {
  const head = fields.map(([key, label]) => {
    const hit = mapped[key] !== undefined && mapped[key] !== null;
    return `<span class="${hit ? 'imp-chip' : 'imp-chip warn'}">${esc(label)}${hit ? '' : ' ?'}</span>`;
  }).join('');
  const show = rows.slice(0, 6);
  const tableHtml = `<div class="imp-scroll"><table class="imp-table">
      <thead><tr>${fields.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${show.map((r) => `<tr>${fields.map(([key]) => `<td>${esc(fmtCell(r[key]))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  // A single order is described by the green panel below it; the count line is
  // for a sheet with many rows, where "how many" is the first thing to know.
  const headHtml = rows.length > 1
    ? `<div class="imp-head">
      <b>${rows.length} orders ready</b>
      <span>${esc(parsed.kind)}${rows.length > show.length ? ` · first ${show.length} shown` : ''}</span>
    </div>`
    : '';
  return `
    ${headHtml}
    ${chips ? `<div class="imp-chips">${head}</div>` : ''}
    ${detected && rows.length === 1 ? detectedListHtml(rows[0]) : rows.length && table ? tableHtml : rows.length ? '' : '<p class="imp-bad">No row had a customer name in it.</p>'}
    ${note ? `<p class="sub-line">${esc(note)}</p>` : ''}
    ${problems && problems.length ? `<p class="imp-bad">${esc(problems.join(' '))}</p>` : ''}`;
}

function fmtCell(v) {
  if (v === null || v === undefined) return '';
  return String(v);
}

/**
 * The Design question, on the import card.
 *
 * The new-order form asks it already; the import did not, so a sheet of orders
 * arrived with nobody's name on Design and every drawing sat in the pool. The
 * answer is the same one, in the same words:
 *
 *   Yes -> who made it (their names go on Design, and the order opens finished)
 *   No  -> nobody is named, the order opens as work, and the Design floor is
 *          mailed the list - which is also what puts it in their own tab.
 */
function importDesignCard() {
  // The board may not have loaded when the review is drawn; a missing list is
  // an empty one, never a thrown error that costs the whole import.
  const team = stageTeam(stageMetaFor('des'));
  return `<div class="imp-design" id="ordImpDesign">
    <div class="imp-design-head">
      <span class="imp-design-ico">${icon('pen')}</span>
      <div>
        <b>Design already done?</b>
        <small>This decides whether the drawings land finished or as work.</small>
      </div>
    </div>
    <div class="imp-design-row">
      <label class="imp-design-opt">
        <input type="radio" name="imp_design_ready" value="no" checked />
        <span>No<em>A designer has to make it</em></span>
      </label>
      <label class="imp-design-opt">
        <input type="radio" name="imp_design_ready" value="yes" />
        <span>Yes<em>The drawing is ready</em></span>
      </label>
    </div>
    <div class="imp-design-who" id="ordImpDesignWho" hidden>
      ${team.length ? `<p class="imp-design-label">Who made it?</p>
        <div class="chip-picks">${team.map((p) => `
          <button type="button" class="chip-pick" data-act="imp-designer" data-sub="${esc(p.sub)}"
            aria-pressed="false"><span class="avatar xs">${esc(initials(p.name, p.email))}</span>${esc(p.name || p.email)}</button>`).join('')}</div>
        `
      : '<p class="imp-bad">Nobody is in the Design department yet, so no designer can be named. The orders will open in the pool.</p>'}
    </div>
    <p class="imp-design-note" id="ordImpDesignNote">Nobody will be named on Design. The orders open as work for the Design desk and they are mailed the list.</p>
  </div>`;
}

/**
 * The Design card listens once, on the document.
 *
 * The card is rebuilt on every import - a second file, a second review - and a
 * listener bound to the markup dies with it. One delegated pair of handlers
 * outlives every paint, and the radio needs `change` rather than the app's
 * click delegate because a `<select>` and a radio both fire `change` first.
 */
let importDesignWired = false;
function wireImportDesign() {
  if (importDesignWired) return;
  importDesignWired = true;
  const sync = () => {
    const card = document.getElementById('ordImpDesign');
    if (!card) return;
    const yes = (card.querySelector('input[name="imp_design_ready"]:checked') || {}).value === 'yes';
    const who = document.getElementById('ordImpDesignWho');
    const note = document.getElementById('ordImpDesignNote');
    if (who) who.hidden = !yes;
    if (note) {
      note.textContent = yes
        ? 'Their names go on Design, and each order opens finished and asks the TL for approval.'
        : 'Nobody will be named on Design. The orders open as work for the Design desk and they are mailed the list.';
    }
  };
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el && el.name === 'imp_design_ready') sync();
  });
  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest && ev.target.closest('[data-act="imp-designer"]');
    if (!btn) return;
    ev.preventDefault();
    const on = btn.classList.toggle('on');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }, true);
}

/**
 * Puts the card's answer on the rows, before they are posted.
 *
 * The server reads `design_ready` and `designers` per order - the same two
 * fields the sheet may carry. A sheet that names its own designers keeps them;
 * the card only fills what the file left blank, so importing a file that is
 * already right never overrules it.
 */
function stampDesign(rows, answer, people) {
  const ready = answer && answer.ready === 'yes' ? 'yes' : answer && answer.ready === 'no' ? 'no' : '';
  if (!ready) return rows;
  const subs = ready === 'yes' ? (answer.subs || []) : [];
  const names = subs
    .map((sub) => ((people || []).find((p) => p.sub === sub) || {}).name || '')
    .filter(Boolean);
  for (const row of rows) {
    if (!row.design_ready) row.design_ready = ready;
    if (ready === 'yes' && !row.designers && names.length) row.designers = names.join(', ');
  }
  return rows;
}

// A single original may contain several order rows. Only label it with an OC
// when every row identifies the same reference; never guess for mixed sheets.
function singleArchiveRef(rows) {
  const refs = (rows || []).map((r) => String(r.ref || '').trim());
  if (!refs.length || refs.some((ref) => !ref)) return '';
  return refs.every((ref) => ref === refs[0]) ? refs[0] : '';
}

function importModal() {
  wireImportDesign();
  let ready = null;
  const fields = [
    ['customer', 'Customer'], ['project', 'Project'], ['kwp', 'kWp'], ['mt', 'MT'],
    ['po_date', 'PO date'], ['due_date', 'Due date'],
  ];
  const body = `
    ${orderImportBoxHtml('ordImp')}
    <div class="imp-template" id="ordImpTemplate">
      <span>${icon('file')} Need the exact column format?</span>
      <a class="btn ghost small" href="#" id="tplLink">Download template</a>
    </div>`;

  let importFile = null;
  let archivedFile = null;

  const archiveImportFile = async (file, ocRef) => {
    importFile = file;
    // Use raw fetch for FormData; the Worker's /api/import-files expects multipart/form-data.
    const fd = new FormData();
    fd.append('file', file);
    if (ocRef) fd.append('oc_ref', ocRef);
    try {
      const res = await fetch('/api/import-files', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const data = await res.json();
      return { ...data, ok: res.ok && data.ok === true && data.storage === 'gdrive' && !!data.fileId, status: res.status };
    } catch (e) {
      // The caller keeps the import open until the archive is confirmed.
      return { ok: false, error: e?.message || String(e) };
    }
  };

  modal({
    // The shop's head: a tinted tile, the title, and the one line that says what
    // the dialog will not do - "new orders only" is a promise, so it is spelled.
    headHtml: `<div class="imp-head-row">
      <span class="imp-head-ico">${icon('docUp')}</span>
      <div>
        <h3>Import orders</h3>
        <p class="modal-sub">Adds new orders only - existing ones stay untouched</p>
      </div>
    </div>`,
    closeX: true,
    body,
    submit: 'Import orders',
    submitClass: 'primary',
    wide: true,
    className: 'imp-modal',
    footNote: `${icon('shield')}<span>Your file is encrypted, safe, and private to your team.</span>`,
    async onSubmit(data) {
      // While the scan card is holding, the green button in the footer is that
      // card's Next: it moves the dialog on, it does not import anything.
      if (phase === 'hold') {
        showReview();
        // Enter on a field reaches this path, and the dialog's submit wrapper
        // puts the button's old label back once we return. Undo that.
        setTimeout(() => {
          if (phase === 'ready' && submitBtn) submitBtn.textContent = 'Save & continue';
        }, 0);
        return;
      }
      const text = String(data.csv || '').trim();
      const form = $('#modalForm');
      if (ready && ready.requiresCapacityReview && !form.querySelector('[data-confirm-capacity]')?.checked) {
        throw new Error('Confirm that you checked the multiple capacity lines against the document.');
      }
      // Only the rows still on screen count: Skip removes a question, not a value.
      const answers = {};
      for (const input of $$('[name^="ask_"]', form)) {
        if (input.name === 'ask_mt_unit' || input.name === 'ask_mt') continue;
        const row = input.closest('.imp-miss-row');
        if (row && (row.hidden || row.classList.contains('skipped'))) continue;
        Object.assign(answers, askValues({ [input.name]: input.value }, [input.name.slice(4)]));
      }
      const manualQty = form.querySelector('[name="ask_mt"]');
      const manualRow = manualQty && manualQty.closest('.imp-miss-row');
      if (manualQty && !(manualRow && (manualRow.hidden || manualRow.classList.contains('skipped'))) && manualQty.value.trim()) {
        const unit = form.querySelector('[name="ask_mt_unit"]');
        const mt = orderQtyMt(manualQty.value, unit && unit.value);
        if (mt === null || mt <= 0) throw new Error('Enter a quantity greater than zero and select MT or kg');
        answers.mt = mt;
      }
      let rows = ready && ready.rows && ready.rows.length ? ready.rows.map((r) => ({ ...r })) : [];
      if (!rows.length && text) {
        try {
          rows = ordersFromGrid(parseCsv(text, delimiterFor(text))).rows.map((r) => ({ ...r }));
        } catch (err) {
          rows = [];
        }
      }
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const control = form.querySelector(`[data-import-quantity="${i}"]`);
        if (control) {
          const input = control.querySelector('[data-order-qty-value]');
          const unit = control.querySelector('[data-order-qty-unit]');
          const mt = orderQtyMt(input.value, unit.value);
          if (mt === null || mt <= 0) throw new Error(`Check quantity and unit for ${row.customer || `order ${i + 1}`}`);
          row.mt = mt;
        } else if (row._quantityInput !== undefined && String(row._quantityInput).trim() && row.mt === null) {
          throw new Error(`Check quantity and unit for ${row.customer || `order ${i + 1}`}`);
        }
        if (rows.length === 1) {
          for (const input of form.querySelectorAll('[data-import-document]')) {
            const key = input.dataset.importDocument;
            const raw = input.value.trim();
            if (['kwp', 'o_des', 'o_pro', 'o_prd'].includes(key)) {
              if (raw && (!Number.isFinite(Number(raw)) || Number(raw) < 0)) throw new Error('Check the numeric details');
              row[key] = raw ? Number(raw) : null;
            } else row[key] = raw || null;
          }
        }
        for (const key of ['rate', 'gst', 'ref']) {
          const input = form.querySelector(`[data-import-${key}="${i}"]`);
          if (!input || input.disabled) continue;
          const raw = input.value.trim();
          if (key === 'ref') row.ref = raw;
          else {
            const n = Number(raw);
            if (raw && (!Number.isFinite(n) || n < 0 || (key === 'gst' && n > 50))) throw new Error(`Check ${key === 'gst' ? 'GST percent' : 'rate per MT'}`);
            row[key] = raw ? n : null;
          }
        }
        const totalInput = form.querySelector(`[data-import-grand-total="${i}"]`);
        if (totalInput && !totalInput.disabled) {
          const raw = totalInput.value.trim();
          const value = Number(raw);
          if (raw && (!Number.isFinite(value) || value < 0)) throw new Error('Check the grand total');
          row.grand_total = raw ? value : null;
        }
        delete row._quantityInput;
        delete row._quantityUnit;
        delete row._customerFromFilename;
      }
      if (!rows.length) {
        if (!answers.customer) throw new Error('Type the customer name, drop a file with an order table, or paste rows');
        rows = [blankOrder(answers)];
      } else {
        // Whatever the file left empty, the answers fill - once, for every row.
        for (const row of rows) {
          for (const key of ORDER_FILL_KEYS) {
            if (!hasValue(row[key]) && answers[key] !== undefined) row[key] = answers[key];
          }
        }
      }
      for (const row of rows) {
        if (hasValue(row.gst) && (!Number.isFinite(Number(row.gst)) || Number(row.gst) < 0 || Number(row.gst) > 50)) throw new Error('GST must be between 0 and 50 percent');
        if (hasValue(row.rate) && (!Number.isFinite(Number(row.rate)) || Number(row.rate) < 0)) throw new Error('Check rate per MT');
      }
      const documentEditor = form.querySelector('[data-document-values]');
      if (documentEditor && rows.length === 1) rows[0].document_values = readDocumentValues(documentEditor);
      for (const row of rows) if (!hasValue(row.priority)) row.priority = 'Medium';
      // The Design answer, once, on every row: the server reads it per order,
      // the same way it reads the sheet's own design columns.
      const design = designAnswers();
      if (design.ready === 'yes' && !design.subs.length) {
        throw new Error('Design is marked done but nobody is ticked. Pick who made the drawing, or answer No.');
      }
      stampDesign(rows, design, (S.d || {}).deptPeople || []);
      const nameless = rows.filter((r) => !String(r.customer || '').trim()).length;
      if (nameless) throw new Error(`${nameless} row(s) have no customer name. Fill the customer field or drop a file that names one.`);
      if (rows.length > 500) throw new Error('Import up to 500 rows at a time');
      const beforeIds = new Set(((S.d && S.d.orders) || []).map((o) => o.id));

      // An order confirmation must not disappear after scanning. Save its
      // original before creating orders, and keep the form open if Drive fails.
      // Remember a successful copy across a retry so a failed order request does
      // not upload the same file twice in this dialog.
      if (importFile && !archivedFile) {
        const archiveRes = await archiveImportFile(importFile, singleArchiveRef(rows));
        if (!archiveRes.ok) {
          throw new Error(`Could not confirm the Drive copy; no orders were imported. Check the Drive folder before retrying. ${(archiveRes && (archiveRes.message || archiveRes.error)) || ''}`.trim());
        }
        archivedFile = archiveRes;
      }
      const res = await apiWithDelta('/api/import', 'POST', { rows });
      apply(res);
      render();
      const landed = `${res.created} order${res.created === 1 ? '' : 's'} added to the book${res.skipped.length ? `, ${res.skipped.length} skipped` : ''}`;
      toast(landed, res.created ? 'ok' : 'err', res.created ? 'Order imported successfully' : 'Nothing was imported');
      if (!res.created) return;
      const fresh = ((S.d && S.d.orders) || []).filter((o) => !beforeIds.has(o.id));
      showImportSuccess(rows, fresh, res);

      if (archivedFile) {
        toast('Original saved in the Drive archive.', 'ok', 'File saved');
      }
    },
  });

  const form = $('#modalForm');
  const actions = $('.form-actions', form);
  const submitBtn = actions ? actions.querySelector('button[type="submit"]') : null;
  const template = $('#ordImpTemplate');
  const recognised = $('#ordImpRecognised');
  const box = $('#ordImpBox');
  const scan = $('#ordImpScan');
  const done = $('#ordImpDone');
  const success = $('#ordImpSuccess');
  const pane = $('#ordImpPaneScan');
  const pct = $('#ordImpPct');
  const arc = $('#ordImpArc');
  const count = $('#ordImpCount');
  const chips = $('#ordImpChips');
  let reupload = null;

  const setDial = (percent) => {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    if (pct) pct.textContent = `${p}%`;
    if (arc) arc.style.strokeDashoffset = String(339.3 - (339.3 * p) / 100);
  };

  const resetToScan = () => {
    ready = null;
    clearNext();
    importFile = null; // clear stored file
    archivedFile = null;
    if (box) box.hidden = false;
    if (scan) {
      scan.hidden = true;
      scan.classList.remove('bad');
    }
    if (done) {
      done.hidden = true;
      done.innerHTML = '';
    }
    if (success) {
      success.hidden = true;
      success.innerHTML = '';
    }
    if (pane) pane.hidden = false;
    if (template) template.hidden = false;
    if (recognised) recognised.hidden = false;
    if (actions) actions.hidden = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Import orders';
    }
    if (reupload) reupload.hidden = true;
    scanNote('ready');
    if (count) count.textContent = 'Reading the document...';
    if (chips) chips.innerHTML = '';
    const chipsHead = $('#ordImpChipsHead');
    if (chipsHead) chipsHead.hidden = true;
    const stepLine = $('#ordImpStep');
    if (stepLine) stepLine.textContent = '';
    setDial(0);
  };

  if (form) form.addEventListener('invalid', (event) => {
    const details = event.target.closest('details');
    if (details) details.open = true;
  }, true);

  const setMissingSkipped = (row, skipped) => {
    row.hidden = skipped;
    row.classList.toggle('skipped', skipped);
    row.querySelectorAll('input, select, textarea').forEach((control) => { control.disabled = skipped; });
  };
  const wireSkip = () => {
    if (!done) return;
    done.addEventListener('click', (e) => {
      documentValuesClick(e);
      const skip = e.target.closest('[data-imp-skip]');
      if (skip) {
        const row = skip.closest('.imp-miss-row');
        if (row) {
          setMissingSkipped(row, true);
          skip.setAttribute('aria-pressed', 'true');
          updateSkipAll();
        }
        return;
      }
      const all = e.target.closest('[data-imp-skipall]');
      if (all) {
        const rows = [...done.querySelectorAll('.imp-miss-row')];
        const anyShown = rows.some((row) => !row.hidden);
        rows.forEach((row) => {
          setMissingSkipped(row, anyShown);
        });
        all.textContent = anyShown ? 'Fill missing again' : 'Skip all missing';
      }
    });
  };

  const updateSkipAll = () => {
    const all = done && done.querySelector('[data-imp-skipall]');
    if (!all) return;
    const rows = [...done.querySelectorAll('.imp-miss-row')];
    if (!rows.length) {
      all.hidden = true;
      return;
    }
    all.hidden = false;
    const anyShown = rows.some((row) => !row.hidden);
    all.textContent = anyShown ? 'Skip all missing' : 'Fill missing again';
  };

  wireSkip();
  if (done) done.addEventListener('input', updateSkipAll);

  let nextTimer = null;
  // idle -> scanning -> hold (the scan card is showing, the footer says Next)
  // -> ready (the review is up and the footer saves).
  let phase = 'idle';

  const clearNext = () => {
    if (nextTimer) clearInterval(nextTimer);
    nextTimer = null;
  };
  const countBadge = () => (submitBtn ? submitBtn.querySelector('.imp-btn-count') : null);

  /* Three states, and the footer button never lies about which one it is in. */
  const scanNote = (state) => {
    const sub = $('.modal-sub', form);
    if (sub) {
      sub.textContent = state === 'ready'
        ? 'Adds new orders only - existing ones stay untouched'
        : 'Analyzing file for required parameters';
    }
    phase = state;
    if (!submitBtn) return;
    submitBtn.disabled = state === 'scanning';
    submitBtn.classList.remove('accept');
    if (state === 'scanning') {
      submitBtn.innerHTML = '<span class="imp-ring imp-btnRing" aria-hidden="true"></span>Scanning document...';
    } else if (state !== 'hold') {
      // 'hold' is painted by armNext, which owns the count on the button.
      submitBtn.textContent = 'Import orders';
    }
  };

  /** What the Design card answers, read at the moment the orders are saved. */
  const designAnswers = () => {
    const card = document.getElementById('ordImpDesign');
    if (!card) return { ready: '', subs: [] };
    const yes = (card.querySelector('input[name="imp_design_ready"]:checked') || {}).value === 'yes';
    const subs = yes
      ? [...card.querySelectorAll('[data-act="imp-designer"].on')].map((b) => b.dataset.sub).filter(Boolean)
      : [];
    return { ready: yes ? 'yes' : 'no', subs };
  };

  const showReview = () => {
    // A dialog closed while the countdown ran must not keep a timer alive.
    if (!ready || !done || !done.isConnected) { clearNext(); return; }
    clearNext();
    if (done && ready.html) { done.innerHTML = ready.html; done.querySelectorAll('[data-order-qty]').forEach(paintOrderQty); }
    if (done) done.hidden = false;
    if (scan) scan.hidden = true;
    scanNote('ready');
    if (submitBtn) submitBtn.textContent = 'Save & continue';
    if (reupload) reupload.hidden = false;
    updateSkipAll();
  };

  /* The walk costs about a second and a half, so the person can move on at once.
   * If they would rather read the eleven points, the button takes them to the
   * review by itself after five seconds - the seconds sit on the button. */
  const armNext = (seconds = 5) => {
    if (!submitBtn) return;
    phase = 'hold';
    let left = seconds;
    submitBtn.disabled = false;
    submitBtn.classList.add('accept');
    submitBtn.innerHTML = `Next <i class="imp-btn-count" aria-hidden="true">${left}s</i>`;
    if (nextTimer) clearInterval(nextTimer);
    nextTimer = setInterval(() => {
      left -= 1;
      const badge = countBadge();
      if (badge) badge.textContent = left > 0 ? `${left}s` : 'now';
      if (left <= 0) showReview();
    }, 1000);
  };

  // The footer's Next is a submit button, so its click is taken here, before the
  // form posts anything. The form's own handler would put this button's old
  // label back after we had moved the dialog on.
  if (submitBtn) {
    submitBtn.addEventListener('click', (ev) => {
      if (phase !== 'hold') return;
      ev.preventDefault();
      showReview();
    }, true);
  }

  wireImportBox('ordImp', async (file) => {
    resetToScan();
    importFile = file; // retain the selected original for archiving on submit
    scanNote('scanning');
    if (template) template.hidden = true;
    if (recognised) recognised.hidden = true;
    const built = await readIntoBox('ordImp', file, (parsed) => {
      const guess = suggestOrder(parsed.grid, file.name);
      let rows = [];
      let header = { idx: {}, score: 0 };
      let reason = '';
      try {
        const got = ordersFromGrid(parsed.grid);
        rows = got.rows;
        header = got.header;
        if (!rows.length && got.reason === 'no-orders') {
          reason = 'the rows do not line up as an order table';
        }
      } catch {
        reason = 'no order table in it';
      }

      if (!rows.length) {
        // An order confirmation, an invoice, a letter: not a table, but it does
        // say what the order is. So it is read as a document - buyer, dates, and
        // the quantities that carry a unit - and only the gaps are asked about.
        const doc = extractDocumentOrder(parsed.grid, file.name);
        if (doc.filled.includes('customer') || doc.filled.length >= 3) {
          // A filename is only a hint, not proof of the buyer. Ask explicitly
          // rather than filing a new order under a guessed customer name.
          const customerUnverified = Boolean(doc.order._customerFromFilename);
          if (customerUnverified) doc.order.customer = '';
          const multipleCapacities = doc.lines.filter((l) => /^(kwp|kw|mwp)$/.test(l.unit)).length > 1;
          const score = importScore([doc.order]);
          const asks = askWhich([doc.order]);
          const source = parseDocumentValues(doc.order.document_values);
          const sourceMissingCount = Number(!hasValue(source.taxable)) + Number(!hasValue(source.tax));
          return {
            rows: [doc.order],
            document: true,
            requiresCapacityReview: multipleCapacities,
            match: {
              percent: score.percent,
              found: score.found.length,
              total: score.total,
              checks: score.checks,
            },
            html: `<div data-document-values>` + reviewHeadHtml(score, asks.length + sourceMissingCount) +
              (customerUnverified ? `<p class="imp-review-warning">Customer could not be verified in the document. Please enter the customer name below.</p>` : '') +
              (doc.lines.incomplete ? `<p class="imp-review-warning">Some item rows could not be read. Check every item and enter quantities, rate and GST from the original document.</p>` : '') +
              askFieldsHtml(doc.order, asks, 'document') + importSourceMissingHtml(doc.order.document_values) +
              (multipleCapacities ? `<label class="imp-capacity-confirm"><input type="checkbox" data-confirm-capacity /> <span>I checked whether the capacity lines are separate and will correct the kWp in Imported values if needed.</span></label>` : '') +
              importedValuesHtml(importDocumentReviewHtml(doc.order) + importQuantitiesHtml([doc.order]) +
                importGrandTotalsHtml([doc.order], true, 'found') + importSourceFoundHtml(doc.order.document_values), file.name,
                [hasValue(doc.order.kwp) ? `${doc.order.kwp} kWp` : '', `${doc.lines.length} line item${doc.lines.length === 1 ? '' : 's'}`, 'Check and edit detected values'].filter(Boolean).join(' · ')) + `</div>`,
          };
        }
        // Nothing at all came out of it: ask for the lot, with Skip allowed.
        const allAsks = askWhich([{}]);
        return {
          rows: [],
          manual: true,
          match: { percent: 0, found: 0, total: IMPORT_PARAMS.length, checks: importScore([]).checks },
          html: reviewHeadHtml(importScore([]), allAsks.length) +
            `${guess.ref ? `<div class="imp-head"><b>${esc(parsed.kind)}</b><span>${esc(guess.ref)}</span></div>` : ''}
            <p class="sub-line">${esc(parsed.kind)}</p>
            ${askFieldsHtml(guess, allAsks, 'manual')}
            ${importedValuesHtml(documentValuesEditorHtml(null), file.name, 'Add source document amounts if needed.')}`,
        };
      }

      const problems = [];
      if (header.score < 4) problems.push(`Only ${header.score} of the usual columns were named. Check the preview before importing.`);
      if (rows.length > 500) problems.push(`${rows.length} rows found; only 500 can be imported at a time.`);
      // What the whole file suggested - a structure named in the project, a date
      // in the filename - fills only the cells that are empty. Then the score
      // and the questions describe the rows that will actually be saved.
      for (const row of rows) {
        for (const key of ORDER_FILL_KEYS) {
          if (!['grand_total', 'rate', 'gst', 'ref', 'taxable'].includes(key) && !hasValue(row[key]) && hasValue(guess[key]) && !(key === 'mt' && row._quantityInput)) row[key] = guess[key];
        }
      }
      const missing = askWhich(rows).filter((key) => !['grand_total', 'rate', 'gst', 'ref'].includes(key));
      const score = importScore(rows);
      const missingPrices = importGrandTotalsHtml(rows, false, 'missing');
      return {
        rows,
        match: {
          percent: score.percent,
          found: score.found.length,
          total: score.total,
          checks: score.checks,
        },
        html: reviewHeadHtml(score, missing.length + (missingPrices ? 1 : 0)) + askFieldsHtml(guess, missing, 'table') + missingPrices + importedValuesHtml(importQuantitiesHtml(rows) + importGrandTotalsHtml(rows, false, 'found') + previewHtml({
          parsed,
          rows,
          mapped: header.idx,
          fields,
          detected: rows.length === 1,
          table: rows.length > 1,
          chips: false,
          note: `From ${file.name}. Preview shows original detected values; use Review order quantities above for the saved amount.`,
          problems,
        }), file.name, 'Review the rows and values found in your file.'),
      };
    }, { holdScan: true });
    if (built) {
      ready = built;
      if (actions && !reupload) {
        reupload = document.createElement('button');
        reupload.type = 'button';
        reupload.id = 'impReupload';
        reupload.className = 'btn ghost small imp-reupload';
        reupload.innerHTML = '&#8592; Re-upload file';
        reupload.addEventListener('click', resetToScan);
        actions.insertBefore(reupload, actions.firstChild);
      }
      // The scan card holds the screen. Next, or five seconds, takes it to the
      // review - whichever the person gets to first.
      scanNote('hold');
      armNext(5);
      return;
    }
    scanNote('ready');
  });

  function showImportSuccess(rows, fresh, res) {
    if (!success || !pane || !actions) return;
    const first = fresh[0] || rows[0] || {};
    const created = res.created || rows.length;
    const id = first.id || '';
    const capacity = hasValue(first.kwp) ? `${first.kwp} kWp` : hasValue(first.mt) ? `${first.mt} MT` : '';
    const fact = (label, value) => (hasValue(value)
      ? `<div class="imp-success-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');
    pane.hidden = true;
    actions.hidden = true;
    success.hidden = false;
    const more = created > 1 ? ` and ${created - 1} more order${created - 1 === 1 ? '' : 's'}` : '';
    success.innerHTML = `
      <div class="imp-success-in">
        <div class="imp-success-hero">
          <span class="imp-success-ico">${icon('check')}</span>
          <div>
            <h3>Order${created > 1 ? 's' : ''} imported successfully</h3>
            <p>${esc(first.customer || 'The order')}${capacity ? ` - ${esc(capacity)}` : ''}${more} ${created > 1 ? 'are' : 'is'} now in the order book.</p>
            ${id ? `<span class="imp-order-chip">${esc(id)}</span>` : ''}
          </div>
        </div>
        <div class="imp-success-card">
          ${fact('Customer', first.customer)}
          ${fact('Project', first.project)}
          ${fact('Capacity', capacity)}
          ${first.ref ? fact('OC number', first.ref) : ''}
          ${first.rate && first.mt ? fact('Value', inr(Math.round(Number(first.rate) * Number(first.mt)))) : ''}
          ${fact('Order ID', id)}
          ${fact('Date', first.po_date ? repDate(first.po_date) : '')}
        </div>
        <div class="imp-success-actions">
          <button type="button" class="btn ghost" data-imp-another>Import another order</button>
          ${id ? `<button type="button" class="btn primary" data-imp-view="${esc(id)}">View order ${icon('arrowRight')}</button>` : ''}
        </div>
      </div>`;
    success.querySelector('[data-imp-another]')?.addEventListener('click', resetToScan);
    success.querySelector('[data-imp-view]')?.addEventListener('click', (e) => {
      const orderId = e.currentTarget.getAttribute('data-imp-view');
      closeModal();
      openDrawer(orderId);
    });
  }

  const tpl = $('#tplLink');
  if (tpl) {
    tpl.addEventListener('click', (e) => {
      e.preventDefault();
      downloadCsv('ars-order-import-template.csv',
        'Customer,Project,Structure Type,kWp,MT,PO Date,Confirmation Date,Due Date,Priority,Sales Owner,Design days,Procurement days,Production days,Remarks\n' +
        'Example Solar Pvt Ltd,Rooftop 500kWp,MMS,500,12.5,2026-11-01,2026-11-05,2026-12-10,High,A. Sharma,,,,\n');
    });
  }
}

/* The badge above step two. The ring said the same number a moment ago; keeping
 * one function for both means they cannot drift apart. */
function reviewHeadHtml(score, missingCount) {
  // The strip at the top of the review: a dot, the score, the count, and the one
  // action that clears every question at once.
  return `<div class="imp-review-head">
    <span class="imp-review-dot" aria-hidden="true"></span>
    <b>${score.percent}% Extracted</b>
    <span class="imp-review-sub">- ${score.found.length} of ${score.total} fields found</span>
    ${missingCount ? '<button type="button" class="imp-skipall" data-imp-skipall>Skip all missing</button>' : ''}
  </div>`;
}

/* CSV parsing (also accepts Excel's "Save as CSV")
   Handles quoted fields, DD-MM-YYYY / DD/MM/YYYY and blank cells. */
function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delimiter) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* A real calendar day as YYYY-MM-DD, or null. An import with "2026-13-45" in
   the date column used to send it straight to the server; a bad date in one row
   then broke every screen. Validation belongs here as well as on the server. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function realDay(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1)) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = m === 2 && leap ? 29 : MONTH_DAYS[m - 1];
  if (d > max) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return realDay(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return realDay(y, m[2], m[1]);
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

const COLUMN_ALIASES = {
  customer: ['customer', 'customername', 'client', 'clientname', 'party'],
  project: ['project', 'projectname', 'site', 'sitename'],
  structure_type: ['structuretype', 'structure'],
  kwp: ['kwp', 'capacity', 'capacitykwp'],
  mt: ['mt', 'materialmt', 'qty', 'quantity', 'tonnage', 'qtykg', 'quantitykg', 'weightkg', 'weight', 'kg', 'kgs', 'tonnes', 'tons'],
  quantity_unit: ['unit', 'uom', 'qtyunit', 'quantityunit', 'weightunit'],
  po_date: ['podate', 'po', 'purchaseorderdate'],
  conf_date: ['confirmationdate', 'confdate', 'confirmed', 'erpconfirmationdate', 'confirmation'],
  due_date: ['duedate', 'deliverydate', 'requireddate', 'delivery'],
  priority: ['priority'],
  sales_owner: ['salesowner', 'sales', 'owner', 'salesperson'],
  o_des: ['designdays', 'designdaysoverride', 'designoverride'],
  o_pro: ['procurementdays', 'procurementdaysoverride', 'procurementoverride', 'prodays'],
  o_prd: ['productiondays', 'productiondaysoverride', 'productionoverride'],
  remarks: ['remarks', 'notes', 'comment', 'comments'],
  rate: ['ratepermt', 'ratemt', 'pricepermt'],
  gst: ['gst', 'gstpercent', 'gstpercentage', 'gstpct', 'gstrate'],
  grand_total: ['grandtotal', 'grandtotalamount'],
  ref: ['oc', 'ocno', 'ocnumber', 'pono', 'ponumber', 'orderno', 'ordernumber', 'vendorno', 'reference'],
  // The two questions the intake form asks, for the sheets that carry them.
  design_ready: ['designready', 'designreadymade', 'drawingready', 'designavailable', 'drawingdone'],
  designers: ['designer', 'designers', 'designername', 'designernames', 'designbyname'],
};

function parseOrderCsv(text) {
  return ordersFromGrid(parseCsv(text, delimiterFor(text))).rows;
}

/**
 * A dispatch row from the transporter's sheet.
 *
 * The office already keeps this file - an invoice per lorry, with the order it
 * belongs to. The aliases are the words that actually appear in those sheets,
 * not the names our columns happen to have.
 */
const DISPATCH_ALIASES = {
  order_id: ['orderid', 'order', 'orderno', 'ordernumber', 'orderref', 'sono', 'jobno'],
  invoice: ['invoice', 'invoiceno', 'invoicenumber', 'inv', 'billno', 'taxinvoice'],
  qty: ['qty', 'mt', 'quantity', 'weight', 'qtymt', 'tonnes', 'tons'],
  batch: ['batch', 'batchno', 'lot', 'lotno', 'bundle'],
  pdate: ['pdate', 'planned', 'planneddate', 'plandate', 'dispatchdate', 'loadingdate'],
  adate: ['adate', 'actual', 'actualdate', 'deliverydate', 'deliveredon', 'ddate'],
  vehicle: ['vehicle', 'vehicleno', 'vehiclenumber', 'truck', 'lorry', 'truckno'],
  transporter: ['transporter', 'transport', 'carrier', 'transportername', 'fleet'],
  eway: ['eway', 'ewaybill', 'ewb', 'ewaybillno', 'ewaybillnumber'],
  lr: ['lr', 'lrno', 'lrn', 'lorryreceipt', 'consignment'],
  remarks: ['remarks', 'remark', 'notes', 'note'],
};

function parseDispatchCsv(text) {
  return dispatchesFromGrid(parseCsv(text, delimiterFor(text))).rows;
}

/**
 * Import invoices into the dispatch log.
 *
 * The rows that could not be saved are shown, one per line, with the reason -
 * "Order X is not in the order book" is the difference between a rejection and
 * a mystery. Nothing is guessed and nothing is overwritten.
 */
function dispatchImportModal() {
  let ready = null;
  const fields = [
    ['order_id', 'Order'], ['invoice', 'Invoice'], ['qty', 'Qty'], ['vehicle', 'Vehicle'], ['pdate', 'Planned'],
  ];
  const body = `
    ${importBoxHtml('dspImp')}
    <details class="imp-more">
      <summary>Paste rows instead</summary>
      <label class="field"><span>Paste rows (first line = headers)</span>
        <textarea name="csv" style="min-height:140px" class="mono"
          placeholder="Order,Invoice,Qty,Batch,Planned Date,Actual Date,Vehicle,Transporter,E-way,LR"></textarea>
      </label>
    </details>
    <div class="inline" style="margin-top:10px">
      <a class="btn ghost small" href="#" id="dspTpl">Download column template</a>
    </div>
    <p class="sub-line" style="margin-top:8px">
      Needs an order id and a quantity; the invoice, dates, lorry and paperwork are optional and can be filled in later.
      Recognised columns: Order, Invoice, Qty / MT, Batch, Planned Date, Actual Date, Vehicle, Transporter, E-way, LR, Remarks.
      Rows are added to the log - nothing already recorded is changed.
    </p>`;

  modal({
    title: 'Import dispatches',
    sub: 'One row per lorry or invoice. New entries only.',
    body,
    submit: 'Import',
    wide: true,
    async onSubmit(data) {
      const text = String(data.csv || '').trim();
      let rows = ready && ready.rows;
      if ((!rows || !rows.length) && text) rows = dispatchesFromGrid(parseCsv(text, delimiterFor(text))).rows;
      if (!rows || !rows.length) throw new Error('Drop a file or paste rows first');
      if (rows.length > 500) throw new Error('Import up to 500 rows at a time');
      const res = await apiWithDelta('/api/dispatches/import', 'POST', { rows });
      apply(res);
      closeModal();
      render();
      const problems = res.problems || [];
      if (res.created) {
        toast(`${res.created} dispatch${res.created === 1 ? '' : 'es'} imported${problems.length ? ` · ${problems.length} row(s) need a look` : ''}`,
          problems.length ? 'warn' : 'ok');
      } else {
        toast(problems.length ? `${problems.length} row(s) could not be imported` : 'Nothing to import', 'err');
      }
      if (problems.length) {
        // The reasons are the useful part; say them once, on screen, rather
        // than in a console nobody opens.
        modal({
          title: 'Rows that need a look',
          sub: `${problems.length} of ${rows.length} rows were not imported. The rest are in the log.`,
          body: `<div class="dsp-problems">${problems.slice(0, 60).map((p) => `
            <div class="dsp-problem"><span class="mono">row ${esc(p.row)}</span>
              <b>${esc(p.text)}</b><span>${esc(p.reason)}</span></div>`).join('')}</div>`,
          submit: 'Close',
          onSubmit() { closeModal(); },
        });
      }
    },
  });

  wireImportBox('dspImp', async (file) => {
    ready = null;
    const built = await readIntoBox('dspImp', file, (parsed) => {
      const { rows, header } = dispatchesFromGrid(parsed.grid);
      const problems = [];
      if (header.score < 3) problems.push(`Only ${header.score} of the usual columns were named. Check the preview before importing.`);
      if (rows.length > 500) problems.push(`${rows.length} rows found; only 500 can be imported at a time.`);
      return {
        rows,
        html: previewHtml({
          parsed,
          rows,
          mapped: header.idx,
          fields,
          note: `Read from ${file.name}. Nothing is saved until you press Import.`,
          problems,
        }),
      };
    });
    if (built && built.rows && built.rows.length) ready = built;
  });

  const tpl = $('#dspTpl');
  if (tpl) {
    tpl.addEventListener('click', (e) => {
      e.preventDefault();
      downloadCsv('ars-dispatch-import-template.csv',
        'Order,Invoice,Qty,Batch,Planned Date,Actual Date,Vehicle,Transporter,E-way,LR,Remarks\n' +
        'ARS-2627-001,INV-1001,4.2,B-1,2026-11-25,2026-11-26,MH12AB1234,VRL,331122104488,LR-9,\n');
    });
  }
}

