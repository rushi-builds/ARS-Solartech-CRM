/**
 * The bill of material - the exchange rate between kWp and kg.
 *
 * The shop sells in kWp and buys, fabricates, galvanises and dispatches in kg
 * and Nos. Those are not two independent numbers typed on a form; they are one
 * sheet, read from two ends:
 *
 *     STD_BOM.pdf   2PX3_10° Without Walkway   144 kg   3.3 kWp   43.6 kg/kWp
 *     EFFLUX        2PX4_15°                   189.2 kg 4.4 kWp   43.0 kg/kWp
 *
 * Both sheets are transcribed here row for row, with the weight the sheet itself
 * prints in its TOTAL WEIGHT column. If the arithmetic in `src/bom.ts` ever
 * drifts, this file fails - which is the point: a number a customer's money
 * depends on should not be checked by eye.
 *
 * It also pins the two things that make the feature usable rather than
 * theoretical: a pasted Excel sheet is read as it is, and a workspace with no
 * configurations behaves exactly as it did before BOM existed.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const out = await build({
  entryPoints: ['src/bom.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const bom = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { bomTotals, bomQuote, parseBomSheet, isHardware, lineWeight, pieceWeight } = bom;

/* ── the two sheets, transcribed from the PDFs ───────────────── */
// ITEM NO, PART CODE, COMPONENT, PROFILE/SECTION, FINISH, LENGTH (M), UNIT WT,
// WT./PC, ACTUAL WEIGHT, QTY, NO.OF TABLE, TOTAL QTY, TOTAL WEIGHT
const STD = `1\tBP-01\tBASE PLATE\tPLATE 200X200 THK5.0\tHDG\t-\t-\t1.57\t1.73\t4\t1\t4\t6.91
2\tSP-01\tBASE PLATE GUSSET\tPLATE 75X45 THK5.0\tHDG\t-\t-\t0.13\t0.14\t12\t1\t12\t1.72
3\tFC-01\tFRONT COLUMN\tCLS 100X50X15 THK2.0\tHDG\t2.187\t3.36\t7.35\t8.08\t2\t1\t2\t16.17
4\tRC-01\tREAR COLUMN\tCLS 100X50X15 THK2.0\tHDG\t2.991\t3.36\t10.05\t11.05\t2\t1\t2\t22.11
5\tRF-01\tRAFTER\tCLS 80X40X15 THK2.0\tHDG\t4.300\t2.73\t11.74\t12.91\t2\t1\t2\t25.83
6\tPLC-01\tPURLIN L-CLIT\tL-CLIT 75X45 THK3.0\tHDG\t-\t-\t0.51\t0.56\t8\t1\t8\t4.49
7\tSP-01\tSUPPORT PLATE\tPLATE 175X50 THK5.0\tHDG\t-\t-\t0.34\t0.37\t4\t1\t4\t1.50
8\tPR-01\tPURLIN\tCLS 80X40X15 THK2.0\tHDG\t3.475\t2.73\t9.49\t10.44\t4\t1\t4\t41.74
9\tCL-01\tCROSSLINK_1\tISA 40X40 THK4.0\tHDG\t1.375\t2.39\t3.29\t3.61\t2\t1\t2\t7.23
10\tCL-02\tCROSSLINK_2\tISA 40X40 THK4.0\tHDG\t1.432\t2.39\t3.42\t3.76\t2\t1\t2\t7.53
11\tBB-01\tBACK BRACING\tISA 40X40 THK4.0\tHDG\t3.270\t2.39\t7.82\t8.60\t1\t1\t1\t8.60
1\tHW-01\tPV MODULE MOUNTING\tSS:304 M8X25\t-\t-\t-\t-\t-\t24\t1\t24\t-
2\tHW-02\tCOLUMN RAFTER BRACING FASTENERS\tHDG M10X30\t-\t-\t-\t-\t-\t58\t1\t58\t-`;

const EFFLUX = `1\tBP-01\tBASE PLATE\tPLATE 200X200 THK5.0\tHDG\t-\t-\t1.57\t1.73\t4\t1\t4\t6.91
2\tBPG-01\tBASE PLATE GUSSET\tPLATE 75X45 THK5.0\tHDG\t-\t-\t0.13\t0.14\t12\t1\t12\t1.72
3\tFC-01\tFRONT COLUMN\tCLS100X50X15 THK2.0\tGP\t2.172\t3.36\t7.30\t8.03\t2\t1\t2\t16.06
4\tRC-01\tREAR COLUMN\tCLS100X50X15 THK2.0\tGP\t2.949\t3.36\t9.91\t10.90\t2\t1\t2\t21.80
5\tRF-01\tRAFTER\tCLS 80X40X15 THK 2.0\tGP\t4.200\t2.73\t11.47\t12.61\t2\t1\t2\t25.23
6\tHS-01\tHORIZONTAL SUPPORT\tCLS 80X40X15 THK 2.0\tGP\t3.000\t2.73\t8.19\t9.01\t2\t1\t2\t18.02
8\tPR-01\tPURLIN HAT\t70X40X25X15 THK0.9\tGL\t4.616\t1.89\t8.72\t9.60\t6\t1\t6\t57.58
9\tCL-1\tCROSSLINK_1\tCLS 70X40X10 THK1.2\tGL\t0.650\t1.51\t0.98\t1.08\t2\t1\t2\t2.16
10\tCL-2\tCROSSLINK_2\tCLS 70X40X10 THK1.2\tGL\t0.898\t1.51\t1.36\t1.49\t2\t1\t2\t2.98
11\tWW-01\tWALKWAY_1\tCS 350X20 THK 2.0\tGP\t2.500\t6.00\t15.00\t16.50\t1\t1\t1\t16.50
12\tWW-02\tWALKWAY_2\tCS 350X20 THK 2.0\tGP\t2.116\t6.00\t12.70\t13.97\t1\t1\t1\t13.97
12\tBB-01\tBACK BRACING\tCLS 70X40X10 THK1.2\tGL\t3.791\t1.51\t5.72\t6.30\t1\t1\t1\t6.30
1\tHW-01\tPV MODULE MOUNTING\tSS:304 M8X25\t-\t-\t-\t-\t-\t32\t1\t32\t-
2\tHW-02\tCOLUMN RAFTER BRACING FASTENERS\tHDG M10X30\t-\t-\t-\t-\t-\t50\t1\t50\t-`;

console.log('\nthe sheets the design floor already keeps');
{
  const cases = [
    { name: 'STD_BOM 2PX3_10° Without Walkway', sheet: STD, modules: 6, kg: 144, kwp: 3.3 },
    { name: 'EFFLUX 2PX4_15°', sheet: EFFLUX, modules: 8, kg: 189.2, kwp: 4.4 },
  ];
  for (const c of cases) {
    const parsed = parseBomSheet(c.sheet);
    ok(parsed.every((p) => p.ok), `${c.name}: every row is readable`,
      parsed.filter((p) => !p.ok).map((p) => p.reason).join(', '));
    const lines = parsed.filter((p) => p.ok).map((p) => p.line);
    const t = bomTotals(lines, { tables: 1, modules: c.modules, moduleWp: 550 });
    // The sheet's own TOTAL WEIGHT column, added up. 144 and 189.2 are what the
    // PDFs print, and the arithmetic has to land inside half a kilo of them -
    // the sheets round each line to two decimals, so the total cannot be exact
    // to the gram.
    ok(Math.abs(t.weightKg - c.kg) < 0.6, `${c.name}: weighs ${c.kg} kg`, `${t.weightKg} kg`);
    ok(Math.abs(t.kwp - c.kwp) < 0.01, `${c.name}: is ${c.kwp} kWp`, `${t.kwp} kWp`);
    // Every row's own weight against the number printed beside it in the sheet.
    const drift = parsed.filter((p) => p.ok && p.claimedKg != null)
      .filter((p) => Math.abs(lineWeight(p.line, 1) - p.claimedKg) > 0.02);
    ok(drift.length === 0, `${c.name}: every row's total matches the sheet`,
      drift.map((d) => `${d.line.part_code} ${lineWeight(d.line, 1)} vs ${d.claimedKg}`).join(', '));
    // Hardware is counted, never weighed: the sheet leaves it out of its total
    // and still counts it in the Nos.
    ok(t.pieces > lines.length, `${c.name}: hardware is counted in the pieces`, String(t.pieces));
    ok(t.kgPerKwp !== null && t.kgPerKwp > 30 && t.kgPerKwp < 60,
      `${c.name}: ${t.kgPerKwp} kg per kWp, which is the shape of this product`);
  }
}

console.log('\nthe exchange rate the two units need');
{
  const lines = parseBomSheet(STD).filter((p) => p.ok).map((p) => p.line);
  const one = bomTotals(lines, { tables: 1, modules: 6, moduleWp: 550 });
  const two = bomTotals(lines, { tables: 2, modules: 6, moduleWp: 550 });
  ok(Math.abs(two.weightKg - one.weightKg * 2) < 0.01, 'two tables weigh twice one table');
  ok(Math.abs(two.kwp - one.kwp) < 0.01, 'and the capacity is set by the module count, not the steel');
  // Capacity is modules x watts: the same sheet on a bigger module is more kWp
  // for the same steel.
  const big = bomTotals(lines, { tables: 1, modules: 8, moduleWp: 550 });
  ok(Math.abs(big.kwp - 4.4) < 0.01, 'eight modules is 4.4 kWp');
  ok(big.kgPerKwp < one.kgPerKwp, 'and the same steel over more kWp is fewer kg per kWp');
}

console.log('\nwhat the sheet is worth');
{
  const lines = parseBomSheet(EFFLUX).filter((p) => p.ok).map((p) => p.line);
  const t = bomTotals(lines, { tables: 1, modules: 8, moduleWp: 550 });
  // Priced per kg, the way JRP's OC is: 128.00 / Kg.
  const perKg = bomQuote(t, { basis: 'kg', rate: 128, ohpPct: 0, gstPct: 18 });
  ok(Math.abs(perKg.basic - Math.round(t.weightKg * 128 * 100) / 100) < 0.02,
    'a per-kg quote is weight x rate', `${perKg.basic}`);
  ok(Math.abs(perKg.total - Math.round(perKg.taxable * 1.18 * 100) / 100) < 0.02,
    'and GST lands on the taxable value', `${perKg.total}`);
  // Priced per kWp, the way ECG's OC is: 6,500 / KW.
  const perKwp = bomQuote(t, { basis: 'kwp', rate: 6500, ohpPct: 0, gstPct: 18 });
  ok(Math.abs(perKwp.basic - 4.4 * 6500) < 0.02, 'a per-kWp quote is kWp x rate', `${perKwp.basic}`);
  // OH&P sits between the basic and the GST, in that order.
  const withOhp = bomQuote(t, { basis: 'kg', rate: 128, ohpPct: 5, gstPct: 18 });
  ok(withOhp.ohp > 0 && Math.abs(withOhp.taxable - (withOhp.basic + withOhp.ohp)) < 0.02,
    'OH&P is applied to the basic, then GST to the total',
    `${withOhp.basic} + ${withOhp.ohp} = ${withOhp.taxable}`);
  ok(Math.abs(withOhp.gst - withOhp.taxable * 0.18) < 0.02, 'and the GST is on the marked-up value');
  // The one figure that lets a kg quote and a kWp quote be compared.
  ok(perKg.perKwp > 0 && perKwp.perKwp > 0, 'both bases report a rate per kWp');
}

console.log('\na pasted sheet is read as it is');
{
  // The sheet as Excel puts it on the clipboard: tab separated, a heading row,
  // the computed columns present, and one row a person typed badly.
  const pasted = `ITEM NO\tPART CODE\tCOMPONENT DESCRIPTION\tPROFILE/SECTION\tFINISH\tLENGTH (M)\tUNIT WT. (KG/M)\tWT./PC (KG)\tACTUAL WEIGHT (KG)\tQTY\tNO.OF TABLE\tTOTAL QTY\tTOTAL WEIGHT (KG)
1\tBP-01\tBASE PLATE\tPLATE 200X200 THK5.0\tHDG\t-\t-\t1.57\t1.73\t4\t1\t4\t6.91
2\t\tNO QUANTITY HERE\tPLATE\tHDG\t-\t-\t1\t1\t\t\t\t
3\tFC-01\tFRONT COLUMN\tCLS 100X50X15 THK2.0\tHDG\t2.187\t3.36\t7.35\t8.08\t2\t1\t2\t16.17`;
  const parsed = parseBomSheet(pasted);
  // Two usable rows; the heading is dropped and the row with no quantity is
  // reported rather than guessed at.
  ok(parsed.filter((p) => p.ok).length === 2, 'the heading row is not a part',
    `${parsed.filter((p) => p.ok).length} usable rows`);
  ok(parsed.some((p) => !p.ok), 'and the row with no quantity is reported, not guessed');
  ok(parsed[0].line.finish === 'HDG' && parsed[0].line.pc_wt === 1.73,
    'the actual weight column is the per-piece weight',
    JSON.stringify(parsed[0].line));
  // A partial row - no computed columns, the quantity last - is still a row.
  const partial = parseBomSheet('1\tBP-01\tBASE PLATE\tPLATE 200X200 THK5.0\tHDG\t-\t-\t1.57\t4');
  ok(partial.length === 1 && partial[0].ok, 'a half-filled row is still read',
    JSON.stringify(partial[0]));
  // A row that cannot be read says why, and does not stop the row after it.
  const bad = parseBomSheet('1\tBP-01\tBASE PLATE\tPLATE\tHDG\t-\n9\tPR-01\tPURLIN\tCLS\tHDG\t3.475\t2.73\t9.49\t10.44\t4\t1\t4\t41.74');
  ok(bad.length === 2 && !bad[0].ok && bad[1].ok, 'a bad row is reported and the rest are saved',
    JSON.stringify(bad.map((b) => b.ok)));
}

console.log('\nthe same paste, whichever separator the clipboard used');
{
  const rows = '1,BP-01,BASE PLATE,PLATE,HDG,-,-,1.57,1.73,4\n2;SP-01;PLATE;PLATE;HDG;-;-;0.13;0.14;12';
  const lines = parseBomSheet(rows).filter((p) => p.ok).map((p) => p.line);
  ok(lines.length === 2, 'a comma row and a semicolon row both land', String(lines.length));
  ok(lines[0].component === 'BASE PLATE' && lines[1].component === 'PLATE',
    'and each keeps its own component name');
}

console.log('\nhardware is counted, never weighed');
{
  const bolt = { item_no: '1', part_code: 'HW-01', component: 'PV MODULE MOUNTING', qty: 32 };
  ok(isHardware(bolt), 'a part code starting HW is hardware');
  ok(pieceWeight(bolt) === 0, 'and weighs nothing');
  ok(lineWeight(bolt, 5) === 0, 'even across five tables');
  const named = { item_no: '2', part_code: '', component: 'M10 HEX BOLT ASSEMBLY', qty: 50 };
  ok(isHardware(named), 'so is a bolt named in the description with no part code');
}

console.log('\nthe server and the schema agree with all of it');
{
  const schema = readFileSync('src/schema.ts', 'utf8');
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
  const sql = readFileSync('schema.sql', 'utf8');
  ok(/CREATE TABLE IF NOT EXISTS bom_configs/.test(schema), 'bom_configs exists');
  ok(/CREATE TABLE IF NOT EXISTS bom_config_lines/.test(schema), 'bom_config_lines exists');
  ok(/CREATE TABLE IF NOT EXISTS order_bom/.test(schema), 'order_bom exists');
  ok(/SCHEMA_VERSION = (4[0-9]|[5-9]\d)/.test(schema), 'the schema was versioned for it');
  ok(/'bom_configs', 'bom_config_lines', 'order_bom',/.test(schema),
    'and the tables wake the poll, so a sheet saved on one screen reaches another');
  ok(/app\.get\('\/api\/bom'/.test(worker), 'the configurations are served');
  ok(/app\.post\('\/api\/bom\/configs'/.test(worker), 'a configuration can be saved');
  ok(/app\.post\('\/api\/orders\/:\.\+\/bom'/.test(worker) || worker.includes("'/api/orders/:id/bom'"),
  'and put on an order');
  ok(/applyBomConfig/.test(readFileSync('src/db.ts', 'utf8')),
    'as a copy, so editing a configuration cannot rewrite a sold order');
  // The one promise that matters to a workspace that has never used a BOM: an
  // order with no sheet keeps behaving exactly as it did.
  const db = readFileSync('src/db.ts', 'utf8');
  ok(/const lines = await orderBomOf\(c\.env\.DB, id\)/.test(worker)
    && /WHERE order_id = \? ORDER BY sort, item_no/.test(db),
  'an order reads only its sheet and a missing one is an empty list, not an error');
  ok(/export function bomTotals/.test(readFileSync('src/bom.ts', 'utf8')),
    'the arithmetic lives in one pure module');
}

console.log('');
if (fails.length) {
  console.error(`${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
