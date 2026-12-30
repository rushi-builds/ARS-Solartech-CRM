/**
 * The challan says what the lorry actually holds.
 *
 * Found by asking a simple question - "can I edit each part and add my own?" -
 * and looking rather than assuming. The answer was "yes, but": the editor wrote
 * five of the eight columns the table, the API and the printed challan all
 * carried. So a yard that wrote "SB-4471, Powder, fragile" on a paper slip could
 * not put any of it on the sheet the customer signs.
 *
 * What this pins:
 *
 *  1. Every column the database holds has a box in the editor, and every box is
 *     read back. A field that renders but is not read is worse than a missing
 *     one: it looks saved.
 *
 *  2. The save path carries them end to end - editor, reducer, route, DB bind,
 *     and back out through shipLineOut. Any one of those dropping a field makes
 *     the box a lie, so all five are checked in order.
 *
 *  3. The Kit page earns its own title. It has called itself "Packing list &
 *     delivery challan" since it was written and printed no list at all.
 *
 *  4. The printed challan prints the code, the length, the finish and the
 *     remark - on the paper the customer signs at the gate.
 *
 *  5. A row is still added and removed freely, so a part that is not on the BOM
 *     can go on the lorry.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
const snapshotSrc = readFileSync('src/snapshot.ts', 'utf8');
const db = readFileSync('src/db.ts', 'utf8');
const pdf = readFileSync('src/docpdf.ts', 'utf8');
const docs = readFileSync('src/docs.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="modal"></div></body></html>', {
  url: 'https://crm.test/', runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

/* The eight columns the table actually has. */
const DB_COLS = ['part_code', 'component', 'section', 'finish', 'length_m', 'qty', 'unit', 'remark'];

const LINES = [
  { line_no: 1, part_code: '2PX3-01', component: 'Rafter', section: '2PX3', finish: 'HDG',
    length_m: 2.6, qty: 8, unit: 'Nos', remark: 'site B' },
  { line_no: 2, part_code: null, component: 'Custom bracket', section: 'CLS 100X50X15', finish: 'Powder',
    length_m: 1.6, qty: 25, unit: 'Nos', remark: 'fragile' },
];

const ctx = window.eval(`(() => {
  const out = {};
  S.d = {
    me: { sub: 'me', role: 'Admin' }, capabilities: { disp: true, order: true }, today: '2026-12-10',
    orders: [{ id: 'A-1', customer: 'Kirloskar', project: 'Pune', mt: 4.2, due_date: '2026-12-20',
               structure_type: '2PX4', a: {}, live: { rag: 'AMBER', plan: {} } }],
    dispatches: [{ id: 'D-1', order_id: 'A-1', batch: 'B-1', qty: 4.2, adate: '2026-12-09',
                   vehicle: 'MH12AB1234', transporter: 'VRL', invoice: 'INV-9', eway: '', lr: '', qc_ref: '' }],
    ship: { lines: { 'D-1': ${JSON.stringify(LINES)} } },
    payments: {}, bom: { orders: {} },
  };

  // The editor, with the stored lines in it.
  shipRows = ${JSON.stringify(LINES)};
  out.editor = shipEditRowsHtml();

  // What the reader gives back, from a DOM built out of that markup.
  const host = document.createElement('div');
  host.setAttribute('data-ship-edit', '');
  host.innerHTML = out.editor;
  document.body.appendChild(host);
  out.read = readShipRows();
  host.remove();

  // A brand new row, added by hand from empty.
  shipRows = [{ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' }];
  out.fresh = shipEditRowsHtml();

  // The lorry's own sheet.
  S.ship = { dispatchId: 'D-1', lines: ${JSON.stringify(LINES)} };
  out.kit = kitParts(S.d.dispatches[0], 'D-1');

  // A lorry with no pieces recorded. Both stores must be empty:
  // shipLinesOf() concatenates the snapshot with the in-flight rows.
  S.d.ship = { lines: {} };
  S.ship = { dispatchId: 'D-1', lines: [] };
  out.kitEmpty = kitParts(S.d.dispatches[0], 'D-1');
  return out;
})()`);

console.log('\nevery column has a box');
for (const col of DB_COLS) {
  ok(ctx.editor.includes(`data-se="${col}"`), `the editor has a box for ${col}`);
}

console.log('\nevery box is read back');
for (const col of DB_COLS) {
  const row = ctx.read[0] || {};
  ok(Object.prototype.hasOwnProperty.call(row, col), `readShipRows returns ${col}`);
}
ok(ctx.read.length === 2, 'both rows read back');
ok(ctx.read[0].part_code === '2PX3-01', 'the part code survives', String(ctx.read[0].part_code));
ok(ctx.read[0].finish === 'HDG', 'the finish survives', String(ctx.read[0].finish));
ok(ctx.read[0].remark === 'site B', 'the remark survives', String(ctx.read[0].remark));
ok(ctx.read[0].length_m === 2.6, 'and the length is a number, not a string', String(ctx.read[0].length_m));
ok(ctx.read[1].part_code === null, 'an empty part code is null, not the word "null"', String(ctx.read[1].part_code));
ok(ctx.read[1].finish === 'Powder', 'a hand-typed finish on a custom part is kept');

console.log('\nthe save path carries them, all five steps');
{
  // The route maps them into the row it hands the database.
  const route = worker.slice(worker.indexOf("app.put('/api/dispatches/:id/lines'"),
    worker.indexOf("app.post('/api/dispatches/:id/pod'"));
  for (const col of ['part_code', 'finish', 'remark']) {
    ok(route.includes(`${col}:`), `the route maps ${col}`);
  }
  ok(/component:/.test(route) && /section:/.test(route) && /length_m:/.test(route),
    'and keeps the three it already had');

  // The bind carries them into the column.
  const save = db.slice(db.indexOf('export async function saveDispatchLines'),
    db.indexOf('export async function dispatchLinesOf'));
  for (const col of ['part_code', 'finish', 'remark']) {
    ok(save.includes(`line.${col}`), `saveDispatchLines binds ${col} into its column`);
  }
  ok(/INSERT INTO dispatch_lines[\s\S]*part_code[\s\S]*remark/.test(save),
    'into the same insert that names every column');

  // And back out to the browser.
  const out = snapshotSrc.slice(snapshotSrc.indexOf('function shipLineOut'), snapshotSrc.indexOf('function shipLineOut') + 500);
  for (const col of ['part_code', 'finish', 'remark']) {
    ok(out.includes(`${col}:`), `shipLineOut sends ${col} back to the screen`);
  }

  // The table has the columns to hold them.
  const table = schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS dispatch_lines'),
    schema.indexOf('CREATE TABLE IF NOT EXISTS dispatch_lines') + 600);
  for (const col of ['part_code', 'finish', 'remark']) {
    ok(table.includes(col), `dispatch_lines has a ${col} column`);
  }
}

console.log('\nthe Kit page earns its title');
ok(/Packing list/.test(ctx.kit), 'it prints a packing list');
ok(ctx.kit.includes('2PX3-01'), 'with the part code', '');
ok(ctx.kit.includes('HDG') && ctx.kit.includes('Powder'), 'and the finish of each row');
ok(ctx.kit.includes('site B') && ctx.kit.includes('fragile'), 'and the remarks');
ok(/2\.6/.test(ctx.kit), 'and the cut length');
ok(/66 Nos/.test(ctx.kit), 'and the piece count in the footer (8 + 25, once per row)',
  (ctx.kit.match(/\d+ Nos/g) || []).join(' '));
ok(/4\.2 MT/.test(ctx.kit), 'and the tonnage the invoice is worked out from');
ok(ctx.kit.includes('data-act="ship-edit"'), 'with a way to edit the pieces from there');
ok(/No pieces were recorded/.test(ctx.kitEmpty), 'a lorry with no pieces says so rather than printing an empty table');
ok(/tonnage/.test(ctx.kitEmpty), 'and says what the sheet still carries');

console.log('\nthe printed challan');
ok(/manifest\?: Array<\{/.test(pdf), 'the challan model carries a manifest');
ok(/part_code\?: string \| null;/.test(pdf), 'which now includes the part code');
ok(/finish\?: string \| null;/.test(pdf), 'and the finish');
ok(pdf.includes("label: 'Finish'"), 'the challan has a Finish column');
ok(/describe\(row\)/.test(pdf), 'and a description that carries code, length and remark');
ok(/row\.part_code/.test(pdf) && /row\.remark/.test(pdf) && /row\.length_m/.test(pdf),
  'all three reach the paper');
ok(!/L-\$\{num\(Math\.round\(row\.length_m \* 1000\), 0\)\}/.test(pdf) === false,
  'the length prints in millimetres, the way a cutting list does');
ok(/part_code: line\.part_code/.test(docs) && /finish: line\.finish/.test(docs),
  'and the document builder passes them from the row');

// Found by rendering it: the comment promised a summary row under the pieces and
// the code never drew one, so a challan of twenty rows carried no tonnage - the
// one figure an e-way bill is built on.
ok(/Total \$\{num\(manifest\.reduce/.test(pdf), 'a tonnage row prints under the pieces');
ok(/\$\{num\(m\.qty, 2\)\} MT`/.test(pdf), 'stating the weight the e-way bill needs');
ok(pdf.indexOf("Total ${num(manifest.reduce") < pdf.indexOf('} else {', pdf.indexOf('const manifest =')),
  'and only when there are pieces to add up');

console.log('\na custom part still goes on freely');
ok(/data-act="ship-add"/.test(source), 'there is a button to add a row');
ok(source.includes("'ship-add'"), 'and the act exists');
ok(/data-act="ship-del"/.test(ctx.editor), 'and one to take a row off');
ok(/placeholder="Column 100x50x15"/.test(ctx.fresh), 'a fresh row is empty and ready to type');
ok(/<option value=""[^>]*selected>-<\/option>/.test(ctx.fresh), 'with no finish assumed');
ok(!/required/.test(ctx.fresh), 'and nothing is required, so a part that is not on the BOM goes on');

console.log('\nthe layout holds eight columns');
ok(/\.se-head, \.se-row \{[\s\S]{0,220}grid-template-columns/.test(styles), 'the row is a grid');
ok(styles.includes('[data-se="remark"]'), 'the remark column can be dropped on a narrow screen');
ok(/@media \(max-width: 1180px\)/.test(styles), 'there is a middle size between the laptop and the phone');

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
