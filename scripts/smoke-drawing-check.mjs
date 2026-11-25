/**
 * The drawing check, run on a real CAD export.
 *
 * `scripts/fixtures/drawing-2page.pdf` is an actual ARS sheet: page 1 is the
 * isometric with the bill of material, page 2 is the side/top views with
 * dimensions. It carries five real defects, which is the point — a checker that
 * passes this file is a checker that passes anything:
 *
 *   1. DRAWING NO. is blank on both sheets
 *   2. SHEET NO. says "00 OF 00"
 *   3. the title block says R1 while the revision table has reached R3
 *   4. sheet 1 says LEAKPROOF, sheet 2 says LEAKPOOF
 *   5. page 2 has no FRONT VIEW
 *
 * It also has two warnings worth keeping: SCALE N.T.S. and four identical
 * PURLIN lines in the BOM.
 *
 * The text is read the same way the browser reads it — pdf.js, lazily — so this
 * test fails if either the reading or the judging breaks.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const out = await build({
  entryPoints: ['src/drawing.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const { checkDrawing, checkAttachment, sheetSize } = await import(
  'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
);

/** Exactly what app.js does in the browser. */
async function readDrawing(path) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(readFileSync(path));
  const doc = await pdfjs.getDocument({
    data, useWorkerFetch: false, isEvalSupported: false, disableFontFace: true, useSystemFonts: false,
  }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const v = pg.view;
    const tc = await pg.getTextContent();
    pages.push({
      w: v[2] - v[0],
      h: v[3] - v[1],
      items: (tc.items || [])
        .filter((it) => it.str && it.str.trim())
        .map((it) => ({
          x: Math.round(it.transform[4] * 10) / 10,
          y: Math.round(it.transform[5] * 10) / 10,
          t: it.str.trim(),
        })),
    });
  }
  return pages;
}

const pages = await readDrawing('scripts/fixtures/drawing-2page.pdf');
const rep = checkDrawing(pages, { weightKg: 1240, grade: 'E250' });
const byId = Object.fromEntries(rep.checks.map((c) => [c.id, c]));
const has = (id, level) => !!byId[id] && byId[id].level === level;

console.log('the sheet is read, not guessed');
ok(pages.length === 2, 'the fixture has 2 pages', String(pages.length));
ok(pages.every((p) => p.items.length > 50), 'every page has its text',
  pages.map((p) => p.items.length).join(' + '));
ok(sheetSize(pages[0].w, pages[0].h) === 'A1', 'page is A1', sheetSize(pages[0].w, pages[0].h));

console.log('\nthe five real defects in this drawing are caught');
ok(has('drawing_no', 'fail'), 'blank DRAWING NO. is a failure');
ok(has('sheet_no', 'fail'), '"00 OF 00" is a failure', byId.sheet_no && byId.sheet_no.title);
ok(has('rev', 'fail'), 'title-block rev behind the revision table is a failure',
  byId.rev && byId.rev.title);
ok(/R3/.test(byId.rev?.title || ''), 'and it names the revision that is ahead');
ok(has('title_match', 'fail'), 'a title that differs between sheets is a failure');
ok(/LEAKPROOF/.test(byId.title_match?.detail || '') && /LEAKPOOF/.test(byId.title_match?.detail || ''),
  'both spellings are shown so the typo is obvious');
ok(has('views', 'fail') && /FRONT/.test(byId.views?.title || ''), 'the missing FRONT VIEW is a failure');

console.log('\nand the things that are fine are not flagged');
ok(has('text_layer', 'pass'), 'the text layer is recognised');
ok(has('pages', 'pass'), 'two sheets is what the SOP asks for');
ok(has('sheet_size', 'pass'), 'the real page size matches the title block');
ok(has('bom', 'pass'), 'the BOM table is found');
ok(has('dims', 'pass'), 'dimensions are counted on the views page');
ok(has('weight', 'pass'), '1240 kg over 381 pieces is believable');
ok(has('grade', 'pass'), 'E250 is a known grade');

console.log('\nread out of the title block and the BOM');
const m = rep.meta;
ok(m.drawingNo === null, 'the blank drawing number stays blank', String(m.drawingNo));
ok(m.rev === 'R1', 'revision is read', String(m.rev));
ok(m.title === 'LEAKPROOF', 'title is read', String(m.title));
ok(m.client === 'Abhay tiwari', 'client name is read without the grid letters or sign-off initials', String(m.client));
ok(m.sheetNo === '00 OF 00', 'sheet number is read', String(m.sheetNo));
ok(m.scale === 'N.T.S.', 'scale is read', String(m.scale));
ok(m.date === '30/04/2026', 'date is read', String(m.date));
ok(m.bom.length === 18, 'all 18 BOM lines are parsed', String(m.bom.length));
ok(m.bom[0].no === 1 && /BASE PLATE/.test(m.bom[0].desc) && m.bom[0].qty === 15,
  'the first line survives the header row it shares a line with', JSON.stringify(m.bom[0]));
ok(m.bom[17].no === 18 && m.bom[17].qty === 130, 'the last line is there too', JSON.stringify(m.bom[17]));
ok(m.pieces === 381, 'quantities add up', String(m.pieces));
ok(Math.abs((m.perPieceKg || 0) - 3.25) < 0.01, 'kg per piece is computed', String(m.perPieceKg));
ok(m.views.includes('SIDE') && m.views.includes('TOP'), 'the views that exist are named', m.views.join(', '));
ok(m.dims >= 6, 'at least six dimensions come off the views page', String(m.dims));

console.log('\nwarnings are warnings, not failures');
ok(has('scale', 'warn'), 'SCALE N.T.S. is a warning');
ok(has('bom_dupes', 'warn'), 'the four identical PURLIN lines are a warning');
ok(/8, 9, 10, 11/.test(byId.bom_dupes?.detail || ''), 'and the warning names the four items',
  byId.bom_dupes && byId.bom_dupes.detail);

console.log('\nwhat the designer types is judged too');
const absurd = checkDrawing(pages, { weightKg: 900000, grade: 'E250' });
ok(absurd.checks.some((c) => c.id === 'weight' && c.level === 'fail'), 'an absurd weight fails');
const noGrade = checkDrawing(pages, { weightKg: 1240, grade: null });
ok(noGrade.checks.some((c) => c.id === 'grade' && c.level === 'fail'), 'a missing grade fails');
const oddGrade = checkDrawing(pages, { weightKg: 1240, grade: 'Unobtainium' });
ok(oddGrade.checks.some((c) => c.id === 'grade' && c.level === 'warn'), 'an unknown grade only warns');

console.log('\nand a file the machine cannot read is handed to the human, not failed');
const scanned = checkDrawing([{ w: 595, h: 842, items: [] }], { weightKg: 5, grade: 'MS' });
ok(scanned.checks.some((c) => c.id === 'text_layer' && c.level === 'warn'), 'no text layer is a warning');
ok(scanned.fails === 0, 'a scan is not a defect in the drawing', String(scanned.fails));
ok(/human check/i.test(scanned.checks.find((c) => c.id === 'text_layer')?.detail || ''),
  'and it says the human check carries it');

const notADrawing = checkAttachment({ weightKg: 12, grade: 'MS' });
ok(notADrawing.fails === 0, 'a PO is not failed for having no BOM');
ok(notADrawing.checks.some((c) => c.id === 'kind'), 'it says only the weight and grade were judged');
ok(checkAttachment({ weightKg: null, grade: null }).fails === 2, 'but the two numbers are still required');

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
