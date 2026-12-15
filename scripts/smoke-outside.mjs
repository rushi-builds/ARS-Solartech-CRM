/**
 * The work that leaves the gate.
 *
 * Galvanising and powder coating happen in somebody else's shed, and until now
 * the only record of them was a challan in a drawer. What this pins:
 *
 *  1. The four bases. kg, kWp and pieces are all in use on the same day by the
 *     same vendor for two different customers, so the basis is a property of the
 *     job and the rate multiplies whichever quantity that basis counts.
 *
 *  2. No overhead. A quotation is money coming in, where the shop adds its
 *     margin before tax. This is money going out at the vendor's rate, and
 *     applying the shop's margin to a cost would invent a cost that does not
 *     exist.
 *
 *  3. The missing weight. 400 kg out and 380 kg back is the reason the record
 *     exists at all: either wastage to ask about or a scale that drifted, and
 *     both must be seen before the bill is paid rather than after. It must be
 *     visible without being billed twice - the bill is on the steel that came
 *     back, the loss is reported beside it.
 *
 *  4. "Not weighed" is not "no weight". A job priced by kg with nothing on the
 *     scale has no total yet, and printing 0.00 would be a lie a customer's
 *     accounts desk would read as a free job.
 *
 *  5. Where the job is, read from the numbers rather than from the last button
 *     pressed.
 */
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const out = await build({
  entryPoints: ['src/outside.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const o = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const near = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;

console.log('\nthe bases');
ok(o.OUTSIDE_BASES.length === 3, 'three bases: kg, kWp, pieces');
ok(o.OUTSIDE_BASES.map((b) => b.key).join(',') === 'kg,kwp,nos', 'named the way the shop names them');
ok(o.outsideUnit('kg') === 'kg' && o.outsideUnit('kwp') === 'kWp' && o.outsideUnit('nos') === 'Nos',
  'each basis has its own unit for a column heading');
ok(o.outsideUnit('nonsense') === 'kg', 'an unknown basis falls back to kg rather than crashing');

// Galvanising a 3,200 kg lot at 22/kg.
const galvanised = o.outsideCost({ basis: 'kg', rate: 22, sentKg: 3200, backKg: 3176, gstPct: 18 });
ok(near(galvanised.qty, 3176), 'kg job bills on the weight that came back', `got ${galvanised.qty}`);
ok(near(galvanised.basic, 3176 * 22), 'rate x weight, before tax', `got ${galvanised.basic}`);
ok(near(galvanised.basic, 69872), '3,176 kg at 22 is 69,872');
ok(near(galvanised.gst, 12576.96), 'GST is 18% of that, at the vendor rate');
ok(near(galvanised.total, 82448.96), 'and the bill is 82,448.96');
ok(galvanised.priced === true, 'a weighed job is priced');

// The same order priced by capacity.
const byKwp = o.outsideCost({ basis: 'kwp', rate: 1450, kwp: 44.4, gstPct: 18 });
ok(near(byKwp.qty, 44.4), 'kWp job bills on installed capacity');
ok(near(byKwp.basic, 64380), '44.4 kWp at 1,450 is 64,380');
ok(near(byKwp.total, 75968.4), 'and 75,968.40 with GST');

// Per piece, which is how a machinist bills.
const byNos = o.outsideCost({ basis: 'nos', rate: 35, sentNos: 480, backNos: 477, gstPct: 18 });
ok(near(byNos.qty, 477), 'piece job bills on the pieces that came back');
ok(near(byNos.basic, 16695), '477 pieces at 35 is 16,695');

console.log('\nno overhead, unlike a quotation');
const asQuote = { ohpPct: 5 };
ok(near(galvanised.basic + galvanised.gst, galvanised.total), 'the total is basic plus tax and nothing else');
ok(!('ohp' in galvanised), 'there is no overhead field to apply to a cost', JSON.stringify(Object.keys(galvanised)));
ok(galvanised.total < galvanised.basic * (1 + galvanised.gstPct / 100) + asQuote.ohpPct,
  'and nothing is added for the shop margin going out');

console.log('\nnot weighed is not zero');
const unweighed = o.outsideCost({ basis: 'kg', rate: 22, sentKg: null, backKg: null });
ok(unweighed.qty === null, 'a job with nothing on the scale has no quantity');
ok(unweighed.priced === false, 'and is not priced');
ok(unweighed.basic === 0, 'the basic comes to nothing');
ok(o.outsideQtyLabel({ basis: 'kg', rate: 22 }) === 'not weighed', 'and says so rather than showing a number');
ok(o.outsideQtyLabel({ basis: 'kwp', rate: 1 }) === 'capacity not set', 'a kWp job says capacity is not set');
ok(o.outsideQtyLabel({ basis: 'nos', rate: 1 }) === 'pieces not counted', 'a piece job says the pieces are not counted');
ok(o.outsideQtyLabel({ basis: 'kg', rate: 1, sentKg: 100 }) === 'weight sent', 'before it comes back, the sent weight is named');
ok(o.outsideQtyLabel({ basis: 'kg', rate: 1, sentKg: 100, backKg: 98 }) === 'weight back', 'afterwards, the returned weight is');

console.log('\nthe missing weight');
const normal = o.outsideShrink({ basis: 'kg', sentKg: 3200, backKg: 3176 });
ok(near(normal.lostKg, 24), '24 kg stayed behind');
ok(near(normal.lostPct, 0.75), 'which is 0.75%');
ok(normal.tone === 'ok', 'a fraction of a percent is normal for a hot dip bath');
ok(normal.verdict.includes('Normal'), 'and the record says so instead of alarming anybody');

const watch = o.outsideShrink({ basis: 'kg', sentKg: 1000, backKg: 980 });
ok(near(watch.lostPct, 2), '2% is a word with the vendor');
ok(watch.tone === 'watch', 'toned for watching, not for arguing');

const bad = o.outsideShrink({ basis: 'kg', sentKg: 1000, backKg: 950 });
ok(near(bad.lostPct, 5), '5% is a question before paying');
ok(bad.tone === 'bad', 'toned as bad');

const awful = o.outsideShrink({ basis: 'kg', sentKg: 1000, backKg: 880 });
ok(near(awful.lostPct, 12), '12% is a held bill');
ok(awful.verdict.includes('Hold the bill'), 'and the sentence tells somebody what to do about it',
  awful.verdict);

const heavier = o.outsideShrink({ basis: 'kg', sentKg: 1000, backKg: 1012 });
ok(heavier.lostKg < 0, 'steel that came back heavier is a negative loss');
ok(heavier.tone === 'heavy', 'which is named separately: zinc on a thin part, or a scale that drifted');
ok(heavier.verdict.includes('heavier'), 'and said plainly rather than hidden', heavier.verdict);

ok(o.outsideShrink({ basis: 'kg', sentKg: 1000 }).lostKg === null, 'half a weigh-in is no answer at all');
ok(o.outsideShrink({ basis: 'kg' }).tone === 'none', 'and has no tone to colour');

console.log('\npieces that did not come back');
ok(near(o.outsideMissingPieces({ basis: 'nos', sentNos: 480, backNos: 477 }), 3), '3 pieces short');
ok(o.outsideMissingPieces({ basis: 'nos', sentNos: 480 }) === null, 'nothing to compare means no answer');
ok(o.outsideMissingPieces({ basis: 'nos', sentNos: 400, backNos: 400 }) === 0, 'and none short is zero, not null');

console.log('\nwhere the job is, from the numbers');
ok(o.outsideState({ basis: 'kg', rate: 22 }) === 'draft', 'nothing weighed: still being written');
ok(o.outsideState({ basis: 'kg', rate: 22, sentKg: 3200 }) === 'out', 'gone out and not back: with the vendor');
ok(o.outsideState({ basis: 'kg', rate: 22, sentKg: 3200, backKg: 3176 }) === 'back', 'back, with no bill: waiting on the vendor');
ok(o.outsideState({ basis: 'kg', rate: 22, sentKg: 3200, backKg: 3176, billNo: 'GW/889' }) === 'billed',
  'back with a bill number: billed');
ok(o.outsideState({ basis: 'kg', rate: 22, sentKg: 3200, backKg: 3176, billNo: 'GW/889', status: 'closed' }) === 'closed',
  'and closed once somebody says so');

// The stored status and the numbers disagree when a challan was entered without
// pressing the button. The numbers win.
ok(o.outsideState({ basis: 'kg', rate: 22, sentKg: 3200, status: 'draft' }) === 'out',
  'a status of draft with 3,200 kg gone out is wrong, and the numbers win');

ok(o.outsideNext('draft').key === 'out', 'from draft the next thing is sending it out');
ok(o.outsideNext('out').key === 'back', 'from out the next thing is recording what came back');
ok(o.outsideNext('billed').key === 'closed', 'from billed the next thing is marking paid');
ok(o.outsideNext('closed') === null, 'a closed job has nothing left to press');

console.log('\nthe bank of jobs against one order');
const ledger = o.outsideLedger([
  { no: 'ARS/JW/001', basis: 'kg', rate: 22, sentKg: 1600, backKg: 1588, billNo: 'GW/1' },
  { no: 'ARS/JW/002', basis: 'kg', rate: 22, sentKg: 1600, backKg: 1588 },
  { no: 'ARS/JW/003', basis: 'kg', rate: 22, sentKg: 800 },
]);
ok(ledger.jobs === 3, 'three jobs on the order');
ok(near(ledger.sentKg, 4000), '4,000 kg has gone out in total');
ok(near(ledger.backKg, 3176), '3,176 kg has come back');
ok(near(ledger.outKg, 824), 'so 824 kg is still out with a vendor');
ok(ledger.away.length === 1 && ledger.away[0] === 'ARS/JW/003', 'and exactly one job is away, named so somebody can chase it',
  JSON.stringify(ledger.away));

console.log('\nan order cannot galvanise more steel than it has');
ok(o.outsideOverSent(4000, 3200) === true, '4,000 kg out against a 3,200 kg order is caught');
ok(o.outsideOverSent(3200, 3200) === false, 'exactly the order weight is fine');
ok(o.outsideOverSent(3210, 3200) === false, 'a tenth of a percent over is rounding in a pasted sheet, not an error');
ok(o.outsideOverSent(0, 3200) === false, 'nothing sent is not an error');
ok(o.outsideOverSent(4000, 0) === false, 'and an order with no weight cannot be over it');

console.log('\nthe number');
ok(o.outsideNo(1) === 'ARS/JW/001', 'first job work number');
ok(o.outsideNo(42) === 'ARS/JW/042', 'and it pads to three');
ok(o.outsideNo(0) === 'ARS/JW/001', 'a zero sequence is the first one, not the zeroth');
ok(o.nextOutsideSeq([]) === 1, 'the first job is number one');
ok(o.nextOutsideSeq([{ no: 'ARS/JW/001' }, { no: 'ARS/JW/007' }]) === 8,
  'the next number follows the highest, not the count - a deleted job must not hand its number on');
ok(o.nextOutsideSeq([{ no: 'ARS/JW/012' }, { no: 'ARS/JW/003' }]) === 13, 'order does not matter');
ok(o.nextOutsideSeq([{ no: null }]) === 1, 'a row with no number yet does not confuse it');

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
