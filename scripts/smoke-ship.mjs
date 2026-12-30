/**
 * What left on the lorry, and what came back signed.
 *
 * Two gaps this covers, both found on real paper rather than on a screen:
 *
 *  1. A dispatch was one number - 4.2 MT. The challan a customer actually signs
 *     is a list: "Column 100x50x15x3mm, L-1600 - 25 Nos, L-2130 - 2 Nos". They
 *     sign for pieces. A tonnage cannot say which pieces are still with you.
 *
 *  2. The app stopped at "the lorry left". The only question asked after that -
 *     did it arrive, and who signed - had nowhere to live.
 *
 * The fixture is Challan 433/434 from the real dispatch: 360 Nos on the first
 * challan and 156 on the continuation, 516 combined.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const mod = async (entry) => {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const ship = await mod('src/ship.ts');
const { shipBalance, shipComplete, shipKey, shipLabel, shipPieces, deliveryState } = ship;

/* ── the order's sheet, and two lorries ──────────────────────── */
// One table of 2PX4_15°, as the BOM carries it.
const SHEET = [
  { part_code: 'FC-01', component: 'FRONT COLUMN', section: 'CLS 100X50X15 THK2.0', length_m: 2.172, qty: 2 },
  { part_code: 'RC-01', component: 'REAR COLUMN', section: 'CLS 100X50X15 THK2.0', length_m: 2.949, qty: 2 },
  { part_code: 'RF-01', component: 'RAFTER', section: 'CLS 80X40X15 THK2.0', length_m: 4.200, qty: 2 },
  { part_code: 'PR-01', component: 'PURLIN HAT', section: '70X40X25X15 THK0.9', length_m: 4.616, qty: 6 },
];
// Lorry 1: the columns. Lorry 2: the rafters and only half the purlins.
const LORRY1 = [
  { part_code: 'FC-01', component: 'FRONT COLUMN', length_m: 2.172, qty: 2, unit: 'Nos' },
  { part_code: 'RC-01', component: 'REAR COLUMN', length_m: 2.949, qty: 2, unit: 'Nos' },
];
const LORRY2 = [
  { part_code: 'RF-01', component: 'RAFTER', length_m: 4.200, qty: 2, unit: 'Nos' },
  { part_code: 'PR-01', component: 'PURLIN HAT', length_m: 4.616, qty: 3, unit: 'Nos' },
];

console.log('\nwhat is still in the yard');
{
  const one = shipBalance(SHEET, LORRY1);
  ok(one.length === 4, 'every part on the sheet is a row, sent or not', String(one.length));
  const fc = one.find((r) => r.key === 'FC-01');
  ok(fc.ordered === 2 && fc.dispatched === 2 && fc.balance === 0, 'a part fully sent has no balance',
    JSON.stringify(fc));
  const pr = one.find((r) => r.key === 'PR-01');
  ok(pr.ordered === 6 && pr.dispatched === 0 && pr.balance === 6, 'a part never sent is all balance',
    JSON.stringify(pr));
  ok(!shipComplete(one), 'the order is not complete while anything is in the yard');

  const two = shipBalance(SHEET, [...LORRY1, ...LORRY2]);
  const pr2 = two.find((r) => r.key === 'PR-01');
  ok(pr2.dispatched === 3 && pr2.balance === 3, 'two lorries add up, and the balance is what is left',
    JSON.stringify(pr2));
  ok(!shipComplete(two), 'half the purlins is not a complete order');

  // The last lorry closes it.
  const all = [...LORRY1, ...LORRY2, { part_code: 'PR-01', component: 'PURLIN HAT', qty: 3, unit: 'Nos' }];
  const done = shipBalance(SHEET, all);
  ok(shipComplete(done), 'the order is complete only when every part has gone');
  ok(done.every((r) => r.balance === 0), 'and no row is left over');
}

console.log('\nthe sheet is the truth, but a lorry can carry more than it says');
{
  const extra = [...LORRY1, { part_code: 'HW-01', component: 'M8 BOLT ASSEMBLY', qty: 32, unit: 'Nos' }];
  const rows = shipBalance(SHEET, extra);
  ok(rows.length === 5, 'a part the sheet never named still appears', String(rows.length));
  const bolt = rows.find((r) => r.key === 'HW-01');
  ok(bolt && bolt.ordered === 0 && bolt.dispatched === 32 && bolt.balance === 0,
    'with nothing ordered and everything sent', JSON.stringify(bolt));
  // Over-sending must not produce a negative balance to be read as a credit.
  const over = shipBalance([{ part_code: 'RF-01', component: 'RAFTER', qty: 2 }],
    [{ part_code: 'RF-01', component: 'RAFTER', qty: 3 }]);
  ok(over[0].balance === 0, 'sending more than was ordered is a zero balance, never a negative one',
    String(over[0].balance));
}

console.log('\nthe same part, by code or by name and length');
{
  ok(shipKey({ part_code: 'FC-01', component: 'FRONT COLUMN', length_m: 2.172 }) === 'FC-01',
    'a part code is the identity when there is one');
  ok(shipKey({ component: 'Front  Column', length_m: 2.172 }) === shipKey({ component: 'front column', length_m: 2.172 }),
    'without a code, the name is compared case-blind and space-blind');
  ok(shipKey({ component: 'COLUMN', length_m: 1.6 }) !== shipKey({ component: 'COLUMN', length_m: 2.13 }),
    'and two different cut lengths are two different parts');
  // The challan's own wording: "Column 100x50x15x3mm, L - 1600".
  ok(/L 1600 mm/.test(shipLabel({ component: 'Column', length_m: 1.6 })),
    'a row reads as millimetres, the way the challan writes it', shipLabel({ component: 'Column', length_m: 1.6 }));
  ok(shipLabel({ component: 'Unistrut' }) === 'Unistrut', 'and a part with no length is just its name');
}

console.log('\nthe footer number the office adds up by hand');
{
  // Challan 433: 25+2+23+23+6+6 (columns) + 85+4+23+4+4+8 (bracing) + 8+46+31+31+31 (rafters)
  const c433 = [
    { qty: 25 }, { qty: 2 }, { qty: 23 }, { qty: 23 }, { qty: 6 }, { qty: 6 },
    { qty: 85 }, { qty: 4 }, { qty: 23 }, { qty: 4 }, { qty: 4 }, { qty: 8 },
    { qty: 8 }, { qty: 46 }, { qty: 31 }, { qty: 31 }, { qty: 31 },
  ];
  ok(shipPieces(c433) === 360, 'Challan 433 is 360 Nos', String(shipPieces(c433)));
  const c434 = [{ qty: 4 }, { qty: 8 }, { qty: 12 }, { qty: 6 }, { qty: 18 }, { qty: 48 },
    { qty: 12 }, { qty: 16 }, { qty: 8 }, { qty: 4 }, { qty: 20 }];
  ok(shipPieces(c434) === 156, 'Challan 434 is 156 Nos', String(shipPieces(c434)));
  ok(shipPieces(c433) + shipPieces(c434) === 516,
    'and the combined grand total is 516 Nos, as the sheet says');
  // A row in metres is not a piece and must not be added to a count of pieces.
  ok(shipPieces([{ qty: 360, unit: 'Nos' }, { qty: 40, unit: 'Mtr' }]) === 360,
    'a row measured in metres is not a piece');
}

console.log('\ndid it arrive, and who signed');
{
  ok(deliveryState({ adate: '2026-12-01' }, '2026-12-03').state === 'in_transit',
    'a lorry that left with no signature is in transit');
  ok(/2 days out/.test(deliveryState({ adate: '2026-12-01' }, '2026-12-03').label),
    'and says how long it has been out', deliveryState({ adate: '2026-12-01' }, '2026-12-03').label);
  const got = deliveryState({ adate: '2026-12-01', pod_date: '2026-12-02', pod_by: 'R. Jadhav' }, '2026-12-03');
  ok(got.state === 'delivered' && got.tone === 'done', 'a signature makes it delivered');
  ok(/R\. Jadhav/.test(got.label), 'and names who signed', got.label);
  ok(got.days === 1, 'and counts the day it took', String(got.days));
  ok(deliveryState({ pdate: '2026-12-05' }, '2026-12-03').state === 'not_sent',
    'a planned load that has not left is not "in transit"');
  // A signature with no date on the dispatch still counts as delivered: the
  // customer's word is the fact, the date is the detail.
  ok(deliveryState({ adate: '2026-12-01', pod_by: 'Gate' }, '2026-12-03').state === 'in_transit',
    'a name with no date is not yet a delivery');
}

console.log('\nthe server, the document and the schema agree');
{
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
  const schema = readFileSync('src/schema.ts', 'utf8');
  const pdf = readFileSync('src/docpdf.ts', 'utf8');
  const docs = readFileSync('src/docs.ts', 'utf8');
  const sql = readFileSync('schema.sql', 'utf8');

  ok(/CREATE TABLE IF NOT EXISTS dispatch_lines/.test(schema), 'dispatch_lines exists');
  ok(/CREATE TABLE IF NOT EXISTS dispatch_lines/.test(sql), 'and in the local schema.sql');
  for (const col of ['pod_no', 'pod_date', 'pod_by', 'pod_note']) {
    ok(new RegExp(`ALTER TABLE dispatches ADD COLUMN ${col}`).test(schema), `dispatches gains ${col}`);
  }
  ok(/ALTER TABLE orders ADD COLUMN tables/.test(schema), 'and the order gains its table count');
  ok(/SCHEMA_VERSION = (4[0-9]|[5-9]\d)/.test(schema), 'the schema was versioned for it');
  ok(/'dispatch_lines',/.test(schema), 'a manifest wakes the poll');

  // Plain string checks: a route is a literal, and a regex written through a
  // heredoc is one more thing that can be silently escaped wrong.
  ok(worker.includes("app.put('/api/dispatches/:id/lines'"), 'a manifest can be saved');
  ok(worker.includes("app.post('/api/dispatches/:id/pod'"), 'a signature can be recorded');
  ok(worker.includes("app.get('/api/orders/:id/ship'"), 'and the balance is served');
  ok(/guard\(c, 'disp'\)/.test(worker.slice(worker.indexOf("app.put('/api/dispatches/:id/lines'"),
    worker.indexOf("app.get('/api/orders/:id/ship'"))),
    'both writes ask for the dispatch tick, not just a session');

  // The document: a manifest prints one row per part, and no manifest prints
  // exactly what it always printed.
  ok(/manifest\?:/.test(pdf), 'the challan model carries a manifest');
  ok(/const manifest = !m\.priced && Array\.isArray\(m\.manifest\)/.test(pdf),
    'and only a challan prints it - an invoice is a price, not a packing list');
  ok(/} else \{/.test(pdf.slice(pdf.indexOf('const manifest ='), pdf.indexOf('ctx.y -= 12;'))),
    'with a branch that keeps the old single line when there are no lines');
  ok(/dispatchLinesOf/.test(docs), 'the document reads the manifest it is about to print');
  ok(/pod:/.test(docs), 'and the signature travels onto the paper');

  // An order with no sheet and no lines must not throw anywhere.
  const empty = shipBalance([], []);
  ok(Array.isArray(empty) && empty.length === 0, 'an order with nothing at all is an empty balance');
  ok(!shipComplete(empty), 'and is not "complete" - there is nothing to be complete about');
}

console.log('');
if (fails.length) {
  console.error(`${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
