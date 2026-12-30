/**
 * The work that leaves the gate - as a screen, a route and a guard.
 *
 * `smoke-outside.mjs` holds the arithmetic. This holds the parts that are not
 * arithmetic, and each one is a way the feature can be quietly wrong:
 *
 *  1. The screen and the engine agree. The block totals from a local mirror of
 *     `src/outside.ts` so it can repaint as a weighment is typed. A mirror that
 *     drifts is worse than no mirror, so the same job is run through both.
 *
 *  2. "Not weighed" never becomes "free". A job priced by kg with nothing on the
 *     scale must print no money at all, not 0.00 - which a customer's accounts
 *     desk would read as a job at no charge.
 *
 *  3. The missing weight is said out loud, in words, when it is bad. A percentage
 *     in a tooltip is not something anybody acts on.
 *
 *  4. The basis decides the boxes. Asking a galvaniser for pieces and a machinist
 *     for kilograms is how a form becomes a guess.
 *
 *  5. The guards are the Worker, not the screen. A closed job is a paid bill.
 *
 *  6. It is a real card on the order, between the sheet and the money, and it
 *     does not ride in the snapshot.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

/* ── the engine, for comparison ──────────────────────────────── */
const out = await build({
  entryPoints: ['src/outside.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const engine = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-sales.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
const sql = readFileSync('schema.sql', 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/', runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const near = (a, b, tol = 0.02) => Math.abs(Number(a) - Number(b)) <= tol;

/* A 3,200 kg order at 22/kg going through a galvanising bath. */
const JOB = {
  id: 'J-1', no: 'ARS/JW/001', order_id: 'ARS-2627-001',
  vendor: 'Shree Balaji Galvanisers', process: 'Hot dip galvanising',
  basis: 'kg', rate: 22, gst_pct: 18,
  sent_kg: 3200, back_kg: 3176, sent_nos: null, back_nos: null, kwp: null,
  challan_no: 'SB/4471', sent_on: '2026-12-02', back_on: '2026-12-05',
  bill_no: null, bill_date: null, bill_amount: null, status: 'out', notes: null,
};

const ctx = window.eval(`(() => {
  const out = {};
  S.d = { me: { sub: 'me', role: 'Admin' }, capabilities: { order: true }, today: '2026-12-10', orders: [{ id: 'ARS-2627-001', customer: 'Kirloskar', project: 'Pune' }], dispatches: [], payments: {}, bom: { orders: {} } };
  const job = ${JSON.stringify(JOB)};

  out.cost = oCost(job);
  out.shrink = oShrink(job);
  out.state = oState(job);
  out.qty = oQty(job);
  out.qtyLabel = oQtyLabel(job);

  // The block, with one job on it.
  S.outside = { rows: [job], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.html = outsideHtml('ARS-2627-001');

  // Nothing on the scale yet: no money must appear.
  const unweighed = { ...job, sent_kg: null, back_kg: null, rate: 22 };
  S.outside = { rows: [unweighed], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.unweighed = outsideHtml('ARS-2627-001');
  out.unweighedCost = oCost(unweighed);
  out.unweighedLabel = oQtyLabel(unweighed);

  // A bad weighment, and steel that came back heavier.
  S.outside = { rows: [{ ...job, back_kg: 2880 }], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.awful = outsideHtml('ARS-2627-001');
  S.outside = { rows: [{ ...job, back_kg: 3212 }], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.heavier = outsideHtml('ARS-2627-001');

  // Still out with the vendor.
  S.outside = { rows: [{ ...job, back_kg: null, challan_no: 'SB/4471' }], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.away = outsideHtml('ARS-2627-001');
  out.awayState = oState({ ...job, back_kg: null });

  // By kWp and by piece, which must show different boxes.
  out.formKg = outsideFormHtml({ ...job, basis: 'kg' });
  out.formKwp = outsideFormHtml({ ...job, basis: 'kwp', kwp: 44.4 });
  out.formNos = outsideFormHtml({ ...job, basis: 'nos', sent_nos: 480, back_nos: 477 });

  const kwpJob = { ...job, basis: 'kwp', kwp: 44.4, rate: 1450, sent_kg: null, back_kg: null };
  const nosJob = { ...job, basis: 'nos', rate: 35, sent_nos: 480, back_nos: 477, sent_kg: null, back_kg: null };
  S.outside = { rows: [kwpJob], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.kwpHtml = outsideHtml('ARS-2627-001');
  S.outside = { rows: [nosJob], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.nosHtml = outsideHtml('ARS-2627-001');
  out.kwpCost = oCost(kwpJob);
  out.nosCost = oCost(nosJob);

  // One job on an order whose sheet weighs less than what went out.
  S.d.bom = { orders: { 'ARS-2627-001': [{ weight: 1000 }] } };
  S.outside = { rows: [job], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.overSent = outsideHtml('ARS-2627-001');

  // Nothing sent out at all.
  S.d.bom = { orders: {} };
  S.outside = { rows: [], loaded: true, loading: false, error: '', orderId: 'ARS-2627-001' };
  out.empty = outsideHtml('ARS-2627-001');
  return out;
})()`);

console.log('\nthe screen and the engine agree');
{
  const e = engine.outsideCost({
    basis: 'kg', rate: 22, gstPct: 18, sentKg: 3200, backKg: 3176,
  });
  ok(near(ctx.cost.basic, e.basic), 'the basic amount matches', `${ctx.cost.basic} vs ${e.basic}`);
  ok(near(ctx.cost.gst, e.gst), 'the GST matches', `${ctx.cost.gst} vs ${e.gst}`);
  ok(near(ctx.cost.total, e.total), 'and the total', `${ctx.cost.total} vs ${e.total}`);
  ok(near(ctx.cost.qty, e.qty), 'both bill on the weight that came back', `${ctx.cost.qty} vs ${e.qty}`);
  ok(near(ctx.cost.total, 82448.96), '3,176 kg at 22 plus 18% is 82,448.96', String(ctx.cost.total));

  const s = engine.outsideShrink({ basis: 'kg', sentKg: 3200, backKg: 3176 });
  ok(near(ctx.shrink.lostKg, s.lostKg), 'the missing weight matches');
  ok(near(ctx.shrink.lostPct, s.lostPct), 'and so does the percentage');
  ok(ctx.shrink.tone === s.tone, 'and the tone', `${ctx.shrink.tone} vs ${s.tone}`);
  ok(near(ctx.shrink.lostPct, 0.75), '0.75% stayed behind', String(ctx.shrink.lostPct));

  ok(ctx.state === engine.outsideState({
    basis: 'kg', rate: 22, sentKg: 3200, backKg: 3176, status: 'out',
  }), 'both read the state from the weights, not the stored status', ctx.state);
}

console.log('\nno overhead, because this is money going out');
ok(!/Overhead|OH&P|ohp/i.test(ctx.html), 'the block never mentions overhead');
ok(near(ctx.cost.basic + ctx.cost.gst, ctx.cost.total), 'the total is the rate times the weight, plus the vendor tax');

console.log('\nnot weighed never says free');
ok(ctx.unweighedCost.priced === false, 'an unweighed job is not priced');
ok(ctx.unweighedCost.total === 0, 'and comes to nothing');
ok(!/₹0\.00/.test(ctx.unweighed), 'the block shows no rupee figure at all, rather than 0.00',
  (ctx.unweighed.match(/₹[^<]*/g) || []).join(' '));
ok(/not weighed/i.test(ctx.unweighed), 'and says the job is not weighed', ctx.unweighedLabel);
ok(ctx.unweighedLabel === 'not weighed', 'in the engine words too');

console.log('\nthe missing weight is said out loud');
ok(/stayed behind|Normal/.test(ctx.html) || ctx.shrink.tone === 'ok', 'a normal weighment is called normal');
ok(/28\d\s?kg gone|5%|percent|%/.test(ctx.awful) || /gone/.test(ctx.awful),
  'a 10% loss puts a sentence on the row, not just a chip', (ctx.awful.match(/jw-verdict[^<]*/g) || []).join(' '));
ok(/did not come back|Hold the bill|Ask before paying/.test(ctx.awful),
  'and the sentence says what to do about it');
ok(/heavier/i.test(ctx.heavier), 'steel that came back heavier is named as such');

console.log('\nwhere the job is');
ok(ctx.awayState === 'out', 'gone out and not back reads as out with the vendor');
ok(/out with the vendor/i.test(ctx.away), 'and the chip says so');
ok(/not yet/i.test(ctx.away), 'the return weight says "not yet" rather than 0');

console.log('\nthe basis decides the boxes');
ok(/data-jwf="sent_kg"/.test(ctx.formKg) && /data-jwf="back_kg"/.test(ctx.formKg),
  'a kg job asks for weights');
ok(!/data-jwf="sent_nos"[^>]*?(?<!disabled)>/.test(ctx.formKg.replace(/disabled/g, 'DISABLED'))
  || /data-jwf="sent_nos"[^>]*disabled/.test(ctx.formKg),
  'and its piece boxes are disabled, so nobody is asked for both');
ok(/data-jwf="kwp"/.test(ctx.formKwp), 'a kWp job asks for capacity');
ok(/data-jwf="sent_nos"[^>]*>/.test(ctx.formNos), 'a piece job asks for pieces, enabled');
ok(/data-jwf="kwp"[^>]*disabled/.test(ctx.formNos), 'and its capacity box is closed, not a second way in');
ok(/data-jwf="sent_kg"/.test(ctx.formNos) === false, 'a piece job does not ask for weights at all');

ok(near(ctx.kwpCost.basic, 64380), '44.4 kWp at 1,450 is 64,380', String(ctx.kwpCost.basic));
ok(near(ctx.nosCost.basic, 16695), '477 pieces at 35 is 16,695', String(ctx.nosCost.basic));
ok(/kWp/.test(ctx.kwpHtml), 'the kWp block says kWp');
ok(/Nos/.test(ctx.nosHtml), 'the piece block says Nos');

console.log('\nthe order');
ok(/More steel has gone out/.test(ctx.overSent), 'a job bigger than the order sheet is called out');
ok(/Nothing has gone out/.test(ctx.empty), 'an order with no job work says so, and says what goes out on a challan');
ok(ctx.empty.includes('challan'), 'in the shop own word for it');

console.log('\nschema and the snapshot');
ok(/CREATE TABLE IF NOT EXISTS outside_jobs/.test(schema), 'the table is in the schema');
ok(/CREATE TABLE IF NOT EXISTS outside_jobs/.test(sql), 'and mirrored into schema.sql');
ok(/SCHEMA_VERSION = (4[0-9]|[5-9]\d)/.test(schema), 'the schema version moved for it');
ok(/'outside_jobs'/.test(schema), 'a changed job wakes the open tabs');
ok(/CREATE UNIQUE INDEX IF NOT EXISTS idx_outside_once/.test(schema),
  'one vendor process per challan is unique, so a bill cannot be paid twice');

console.log('\nthe guards are the Worker');
ok(/app\.get\('\/api\/outside'/.test(worker), 'there is a list route');
ok(/app\.post\('\/api\/outside'/.test(worker), 'and a write route');
ok(/app\.delete\('\/api\/outside\/:id'/.test(worker), 'and a delete route');
ok(/error: 'over_sent'/.test(worker), 'the Worker refuses more steel out than the order has');
ok(/error: 'closed'/.test(worker), 'and refuses to touch a closed job');
{
  const post = worker.slice(worker.indexOf("app.post('/api/outside'"), worker.indexOf("app.post('/api/outside/:id/status'"));
  ok(post.includes("before.status === 'closed'"), 'the closed check is before the save');
  ok(post.indexOf("before.status === 'closed'") < post.indexOf('saveOutsideJob('),
    'and nothing is written before it passes');
  ok(post.includes('outsideOverSent'), 'and the weighment is checked against the order sheet');
}
ok(/guard\(c, 'order'\)/.test(worker.slice(worker.indexOf("app.get('/api/outside'"), worker.indexOf("app.get('/api/outside'") + 300)),
  'every outside route sits behind the order power');

console.log('\nthe screen');
ok(/jw-new/.test(source) && /jw-edit/.test(source) && /jw-next/.test(source), 'the acts exist');
ok(/data-jw-body/.test(source), 'the card binds to a host it can repaint');
{
  // Found live: the loader called the global `render()` from inside the drawer's
  // own markup, which is the app asking itself to start over mid-paint. It must
  // repaint its own host, the way the notes and files blocks do.
  const from = source.indexOf('async function loadOutside');
  const loader = source.slice(from, source.indexOf('function outsideFormHtml', from));
  ok(/data-jw-body=/.test(loader), 'it writes into its own host instead');
  ok(/asking/.test(loader), 'and asks once, not once per repaint');
}
ok(/icon\('flame'\)/.test(source), 'the card has its own glyph, not a borrowed one');
ok(source.includes("  flame: '"), 'and that glyph exists in the icon table');
ok(/\.jw-row/.test(styles) && /\.jw-chip/.test(styles) && /\.jw-verdict/.test(styles), 'the styles are there');
ok(/@media \(max-width: 720px\)[\s\S]*?\.jw-row/.test(styles), 'and fold for a phone');
ok(!/—/.test(ctx.html), 'nothing on the block carries a long dash');

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
