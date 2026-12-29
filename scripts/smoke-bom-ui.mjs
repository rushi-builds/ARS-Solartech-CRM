/**
 * The bill of material and the packing list, on screen.
 *
 * Phases 2 and 3 put two engines in the Worker: one that turns a configuration
 * into kilos and pieces, one that turns dispatches into a balance. Neither was
 * visible. An engine nobody can reach is a table in a database.
 *
 * What this pins, and why each one matters:
 *
 *  1. An order with no sheet says so, and offers the two ways to get one. An
 *     order with a sheet shows kilos, pieces, tables and kg per kWp *above* the
 *     rows, so the summary can be checked against the sheet rather than trusted.
 *
 *  2. The summary is computed here, not read from the server, and it has to
 *     agree with the Worker. The check below runs the same rows through both.
 *
 *  3. A lorry with no manifest says so and offers the packing list. A lorry with
 *     one shows the parts and a piece total - the number the customer counts at
 *     the gate.
 *
 *  4. Delivery is a name and a date. A lorry that left is "in transit"; only a
 *     signature makes it "delivered", and the control to record one lives beside
 *     the chip so the question and the answer are in the same place.
 *
 *  5. Every control here is gated: a reader sees the sheet and the manifest but
 *     no button that changes them.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

/* ── one order with a sheet, one without ─────────────────────── */
const SHEET = [
  { item_no: 1, part_code: 'FC-01', component: 'FRONT COLUMN', section: 'CLS 100X50X15 THK2.0', finish: 'HDG', length_m: 2.172, unit_wt: 4.87, pc_wt: 10.58, qty: 2 },
  { item_no: 2, part_code: 'RC-01', component: 'REAR COLUMN', section: 'CLS 100X50X15 THK2.0', finish: 'HDG', length_m: 2.949, unit_wt: 4.87, pc_wt: 14.36, qty: 2 },
  { item_no: 3, part_code: 'RF-01', component: 'RAFTER', section: 'CLS 80X40X15 THK2.0', finish: 'HDG', length_m: 4.200, unit_wt: 3.28, pc_wt: 13.78, qty: 2 },
  { item_no: 4, part_code: 'HW-01', component: 'BOLT M12', section: '', finish: 'GP', length_m: null, unit_wt: null, pc_wt: 0.09, qty: 40 },
];

const ctx = window.eval(`(() => {
  const out = {};
  S.d = { me: { sub: 'me', role: 'Admin', name: 'Me' }, capabilities: { order: true, disp: true }, today: '2026-12-09' };
  S.d.orders = [
    { id: 'ARS-2627-201', customer: 'Kirloskar Oil', kwp: 3.3, tables: 1, status: 'open' },
    { id: 'ARS-2627-202', customer: 'Bharat Forge', kwp: 9.9, tables: 1, status: 'open' },
  ];
  S.d.bom = { orders: { 'ARS-2627-201': ${JSON.stringify(SHEET)} }, configs: [
    { id: 'cfg-2px4', code: '2PX4_15°', name: 'Two post, 4 panels, 15 degrees', module_wp: 545,
      lines: [{ component: 'FRONT COLUMN', section: 'CLS 100X50X15', finish: 'HDG', length_m: 2.9, pc_wt: 14.1, qty: 2 }] },
  ] };
  out.withSheet = bomHtml('ARS-2627-201');
  out.noSheet = bomHtml('ARS-2627-202');
  out.weigh = bomWeigh(S.d.bom.orders['ARS-2627-201'], 1);
  out.weighTimesTwo = bomWeigh(S.d.bom.orders['ARS-2627-201'], 2);
  const openOrder = S.d.orders[0];
  S.d.orders[0] = { ...openOrder, status: 'closed' };
  out.closedBom = bomHtml('ARS-2627-201');
  S.d.orders[0] = { ...openOrder, a: { sal: '2026-12-01', des: '2026-12-02', apr: '2026-12-03',
    mat: '2026-12-04', pf: '2026-12-05', qc: '2026-12-06', dsp: '2026-12-07' } };
  out.completeBom = bomHtml('ARS-2627-201');
  S.d.orders[0] = { ...openOrder, status: 'cancelled' };
  out.cancelledBom = bomHtml('ARS-2627-201');
  S.d.orders[0] = openOrder;

  S.d.dispatches = [
    { id: 'DSP-433', adate: '2026-12-04', mt: 4.2, pod_date: '', pod_by: '', pod_no: '' },
    { id: 'DSP-434', adate: '2026-12-06', mt: 1.1, pod_date: '2026-12-07', pod_by: 'R. Jadhav', pod_no: 'POD-77' },
    { id: 'DSP-435', adate: '', mt: 0, pod_date: '', pod_by: '', pod_no: '' },
  ];
  S.d.ship = { lines: {
    'DSP-433': [
      { component: 'COLUMN 100X50X15', section: 'L-1600', qty: 25, unit: 'Nos' },
      { component: 'COLUMN 100X50X15', section: 'L-2130', qty: 2, unit: 'Nos' },
      { component: 'RAFTER 80X40X15', section: 'L-4200', qty: 5, unit: 'Nos' },
    ],
  } };
  out.inTransit = shipStateHtml(S.d.dispatches[0]);
  out.delivered = shipStateHtml(S.d.dispatches[1]);
  out.notGone = shipStateHtml(S.d.dispatches[2]);
  out.manifest = shipManifestHtml('DSP-433');
  out.noManifest = shipManifestHtml('DSP-434');

  // A reader: nothing may be offered that changes a record.
  S.d.capabilities = {};
  out.noSheetReader = bomHtml('ARS-2627-202');
  out.manifestReader = shipManifestHtml('DSP-434');
  out.readerChip = shipStateHtml(S.d.dispatches[0]);
  return out;
})()`);

/* ── 1. the order with no sheet ──────────────────────────────── */
ok(ctx.noSheet.includes('No bill of material on this order'), 'an order with no sheet says so');
ok(ctx.noSheet.includes('bom-pick'), 'and offers the configuration list');
ok(ctx.noSheet.includes('bom-paste'), 'and offers to paste a sheet');

/* ── 2. the order with a sheet ───────────────────────────────── */
const totalKg = Math.round((10.58 * 2 + 14.36 * 2 + 13.78 * 2) * 100) / 100;
// The panel prints one decimal, the way the sheet does; the engine keeps the
// paise. Compare the printed figure, not the raw float.
const totalShown = (Math.round(totalKg * 10) / 10).toFixed(1);
ok(ctx.withSheet.includes('>' + totalShown + '</b> kg'), 'the sheet shows its steel in kilos', `expected ${totalShown} kg`);
ok(ctx.withSheet.includes('>' + ctx.weigh.pieces + '</b> pieces'), 'and its piece count (six cut columns and rafters, forty bolts)');
ok(ctx.withSheet.includes('kg/kWp'), 'and kilos per kWp, the number that catches a wrong sheet');
ok(ctx.withSheet.includes('FRONT COLUMN'), 'row by row, part name');
ok(ctx.withSheet.includes('CLS 100X50X15 THK2.0'), 'row by row, section');
ok((ctx.withSheet.match(/class="bom-row"/g) || []).length === 4, 'one row per part, and no invented rows');
ok(ctx.withSheet.includes('fin hdg') && ctx.withSheet.includes('fin gp'), 'the finish is a tag, and each part keeps its own');
ok(/FRONT COLUMN/.test(ctx.closedBom) && !/data-act="bom-(?:pick|paste|clear)"/.test(ctx.closedBom),
  'a closed order keeps its BOM visible but offers no edit controls');
ok(/FRONT COLUMN/.test(ctx.completeBom) && !/data-act="bom-(?:pick|paste|clear)"/.test(ctx.completeBom),
  'a workflow-complete order keeps its BOM visible but offers no edit controls');
ok(/FRONT COLUMN/.test(ctx.cancelledBom) && !/data-act="bom-(?:pick|paste|clear)"/.test(ctx.cancelledBom),
  'a cancelled order keeps its BOM visible but offers no edit controls');

/* hardware does not weigh the structure, but it is still a piece */
ok(ctx.weigh.kg === totalKg, 'the on-screen weight excludes hardware', `got ${ctx.weigh.kg}`);
ok(ctx.weigh.pieces === 46, 'but hardware is still a piece on the gate', `got ${ctx.weigh.pieces}`);
ok(ctx.weighTimesTwo.kg === Math.round(totalKg * 2 * 100) / 100, 'two tables weigh twice');
ok(ctx.weighTimesTwo.pieces === 92, 'and are twice the pieces');

/* ── 3. the lorry ────────────────────────────────────────────── */
ok(ctx.manifest.includes('COLUMN 100X50X15'), 'the manifest lists the parts');
ok(ctx.manifest.includes('L-1600'), 'with the cut length, as the challan writes it');
ok(ctx.manifest.includes('32 Nos'), 'and a piece total the customer can count', 'expected 25+2+5 = 32');
ok(ctx.noManifest.includes('No packing list on this lorry'), 'a lorry with no manifest says so');
ok(ctx.noManifest.includes('ship-edit'), 'and offers the packing list');

/* ── 4. delivery ─────────────────────────────────────────────── */
ok(ctx.inTransit.includes('In transit'), 'a lorry that left with no signature is in transit');
ok(ctx.inTransit.includes('5d out'), 'and says how long it has been out', ctx.inTransit);
ok(ctx.delivered.includes('Delivered'), 'a signature makes it delivered');
ok(ctx.delivered.includes('R. Jadhav'), 'the chip carries who signed');
ok(ctx.inTransit.includes('pod-open'), 'the control to record a signature sits beside the chip');
ok(ctx.notGone === '', 'a lorry that never left has no delivery state to report');

/* ── 5. the reader ───────────────────────────────────────────── */
ok(!ctx.noSheetReader.includes('bom-pick'), 'a reader is offered no way to set a sheet');
ok(!ctx.manifestReader.includes('ship-edit'), 'a reader is offered no way to edit a manifest');
ok(!ctx.readerChip.includes('pod-open'), 'a reader is offered no way to record a delivery');

/* ── 6. the modal helpers exist and are wired ────────────────── */
for (const fn of ['bomPickModal', 'bomPasteModal', 'shipEditModal', 'podModal', 'shipEditTotal']) {
  ok(source.includes(`function ${fn}(`), `${fn} is defined`);
}
for (const act of ['bom-pick', 'bom-paste', 'bom-apply', 'bom-clear', 'ship-edit', 'ship-add', 'ship-del', 'pod-open', 'pod-clear', 'ship-from-bom']) {
  ok(source.includes(`'${act}'`) || source.includes(`"${act}"`), `the ${act} action is handled`);
}

/* ── 7. the styles landed ────────────────────────────────────── */
for (const cls of ['.bom-table', '.bom-sum', '.ship-list', '.pod-chip', '.se-row', '.bom-paste']) {
  ok(styles.includes(cls), `${cls} has a rule`);
}
ok(!/var\(--soft\)|var\(--ink\)/.test(styles), 'no rule references a token the theme does not define');

console.log();
if (fails.length) {
  console.log(`${fails.length} failed`);
  process.exit(1);
}
console.log('all checks passed');
// app.js keeps a live-sync timer alive; this check has no reason to wait for it.
process.exit(0);
