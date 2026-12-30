/**
 * The payment card, and the three routes behind it.
 *
 * An order has carried a rate and a tonnage since it was priced, so it always
 * had a value; what it never said was when that value is payable. Phase 5 puts
 * the terms on the order and the money against them.
 *
 * What this pins:
 *
 *  1. The screen and the engine agree. The card's arithmetic is a mirror of
 *     `src/pay.ts`, and a mirror that drifts is worse than no mirror - so the
 *     same order is run through both and compared to the paisa.
 *
 *  2. An unpriced order is not a zero-rupee invoice. It says so and offers the
 *     way to price it.
 *
 *  3. An order with no terms is not chased. One with terms says which tranche to
 *     ask for, in a sentence - and a tranche the order has not physically
 *     reached is not chased yet.
 *
 *  4. Money that arrived is drawn against the tranche it settles, a half-paid
 *     tranche says what is left, and an overpayment is reported rather than
 *     swallowed.
 *
 *  5. The gate. Before-dispatch money is what holds a lorry; the advance counts
 *     towards the same gate; and the card warns rather than disabling anything,
 *     because the shop must always be able to send a lorry when a director says
 *     so on the phone.
 *
 *  6. A reader is offered no control that writes.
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
  entryPoints: ['src/pay.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const engine = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

/* ── the screen ──────────────────────────────────────────────── */
const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
const paySrc = readFileSync('src/pay.ts', 'utf8');
const snapshotSrc = readFileSync('src/snapshot.ts', 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/', runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

// 4.2 MT at 30,000 = 1,26,000 basic; 18% GST = 22,680; contract 1,48,680.
// Tranches at 10/50/40: 14,868 / 74,340 / 59,472.
const BASE = { id: 'ARS-2627-301', created_by: 'me', customer: 'Kirloskar Oil', mt: 4.2, rate: 30000, gst: 18, status: 'open' };

const ctx = window.eval(`(() => {
  const out = {};
  S.d = { me: { sub: 'me', role: 'Admin' }, capabilities: { order: true, disp: true }, today: '2026-12-09',
    orders: [], dispatches: [], payments: {} };
  const base = ${JSON.stringify(BASE)};

  const withOrder = (patch, pays, discs) => {
    S.d.orders = [{ ...base, ...patch }];
    S.d.payments = pays ? { [base.id]: pays } : {};
    S.d.dispatches = (discs || []).map((d) => ({ ...d, order_id: base.id }));
  };

  withOrder({}, [], []);
  out.unset = payHtml(base.id);
  out.unsetChip = payTermsButton(S.d.orders[0]);

  S.d.orders = [{ ...base, rate: null, gst: null }];
  S.d.payments = {};
  out.unpriced = payHtml(base.id);

  withOrder({ pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 }, [], []);
  out.terms = payHtml(base.id);
  out.stateTerms = payState(S.d.orders[0]);

  withOrder({ pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 },
    [{ id: 'P1', kind: 'advance', amount: 14868, paid_on: '2026-11-02', ref: 'NEFT/8891' },
     { id: 'P2', kind: 'before_dispatch', amount: 40000, paid_on: '2026-12-01', ref: 'NEFT/9012' }], []);
  out.half = payHtml(base.id);
  out.stateHalf = payState(S.d.orders[0]);

  // Delivered and settled.
  withOrder({ pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 },
    [{ id: 'P1', kind: 'advance', amount: 14868 },
     { id: 'P2', kind: 'before_dispatch', amount: 74340 },
     { id: 'P3', kind: 'after_delivery', amount: 59472 }],
    [{ id: 'D1', adate: '2026-12-04', pod_date: '2026-12-07' }]);
  out.paid = payHtml(base.id);
  out.statePaid = payState(S.d.orders[0]);

  // Overpaid by ten thousand.
  withOrder({ pay_advance: 100, pay_before_dispatch: 0, pay_after_delivery: 0 },
    [{ id: 'P1', kind: 'advance', amount: 158680 }], []);
  out.over = payHtml(base.id);

  // Terms that add to ninety: reported, not billed silently.
  withOrder({ pay_advance: 50, pay_before_dispatch: 40, pay_after_delivery: 0 }, [], []);
  out.short = payHtml(base.id);
  out.shortChip = payTermsButton(S.d.orders[0]);

  // Shipped, before-dispatch money not in: the lorry warning.
  withOrder({ pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 },
    [{ id: 'P1', kind: 'advance', amount: 14868 }],
    [{ id: 'D1', adate: '2026-12-04' }]);
  out.gated = payHtml(base.id);

  // A customer who paid most of it up front: nothing gates the lorry.
  withOrder({ pay_advance: 60, pay_before_dispatch: 0, pay_after_delivery: 40 },
    [{ id: 'P1', kind: 'advance', amount: 89208 }],
    [{ id: 'D1', adate: '2026-12-04' }]);
  out.frontLoaded = payHtml(base.id);

  // A reader.
  S.d.capabilities = {};
  withOrder({ pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 },
    [{ id: 'P1', kind: 'advance', amount: 14868 }], []);
  S.d.capabilities = {};
  out.reader = payHtml(base.id);
  out.readerChip = payTermsButton(S.d.orders[0]);
  return out;
})()`);

/* ── 1. the card and the engine agree ────────────────────────── */
// The engine is given the order's basic value, exactly as the Worker does.
const basic = 126000;
const plan = engine.payPlan({ advance: 10, before_dispatch: 50, after_delivery: 40 }, basic, 18, [
  { kind: 'advance', amount: 14868 }, { kind: 'before_dispatch', amount: 40000 },
]);
const shown = ctx.stateHalf;
ok(Math.abs(shown.contract - plan.contract) < 0.02, 'the card and the engine agree on the contract',
  `card ${shown.contract} vs engine ${plan.contract}`);
ok(Math.abs(shown.received - plan.received) < 0.02, 'and on what has come in', `${shown.received} vs ${plan.received}`);
ok(Math.abs(shown.remaining - plan.remaining) < 0.02, 'and on what is outstanding', `${shown.remaining} vs ${plan.remaining}`);
for (let i = 0; i < 3; i++) {
  ok(Math.abs((shown.milestones[i].amount || 0) - (plan.milestones[i].amount || 0)) < 0.02,
    `tranche ${i + 1} is the same figure on both sides`,
    `${shown.milestones[i].amount} vs ${plan.milestones[i].amount}`);
  ok(shown.milestones[i].state === plan.milestones[i].state,
    `and the same state (${plan.milestones[i].state})`, shown.milestones[i].state);
}
ok(shown.state === plan.state, 'and the same overall state', `${shown.state} vs ${plan.state}`);

// Rounding: the three tranches must add to the contract on screen too.
const sum = shown.milestones.reduce((s, m) => s + (m.amount || 0), 0);
ok(Math.abs(sum - shown.contract) < 0.05, 'the three tranches add to the contract on screen',
  `${sum} vs ${shown.contract}`);

/* ── 2. an unpriced order ────────────────────────────────────── */
ok(ctx.unpriced.includes('no rate yet'), 'an unpriced order says there is nothing to invoice');
ok(ctx.unpriced.includes('edit-order'), 'and offers the way to price it');
ok(!ctx.unpriced.includes('₹0'), 'and never prints a zero-rupee contract', ctx.unpriced.slice(0, 120));

/* ── 3. no terms, and terms ──────────────────────────────────── */
ok(ctx.unset.includes('Set terms') || ctx.unsetChip.includes('Set terms'), 'an order with no terms offers to set them');
ok(!ctx.unset.includes('pay-chase'), 'and is not chased for a payment nobody agreed to');
ok(ctx.terms.includes('Advance with the order') || ctx.terms.includes('Advance'), 'the card names the tranches');
ok(ctx.terms.includes('10%') && ctx.terms.includes('50%') && ctx.terms.includes('40%'), 'with their agreed shares');
ok(ctx.terms.includes('pay-chase'), 'and says which one to ask for');
ok(ctx.terms.includes('before steel is bought'), 'in words rather than a percentage');

/* ── 4. money against a tranche ──────────────────────────────── */
ok(ctx.half.includes('1,48,680'), 'the card shows the contract in Indian grouping', 'expected ₹1,48,680.00');
ok(ctx.half.includes('40,000'), 'and what has arrived');
ok(ctx.half.includes('93,812'), 'and what is outstanding');
ok(ctx.half.includes('NEFT/8891'), 'each payment keeps its reference');
ok(ctx.half.includes('34,340'), 'a half-paid tranche says exactly what is left');
ok(ctx.half.includes('paid') || ctx.half.includes('Pay'), 'and which tranches are settled');
ok(ctx.stateHalf.received === 54868, 'fifty-four thousand eight hundred and sixty-eight has come in', `got ${ctx.stateHalf.received}`);
ok(ctx.stateHalf.milestones[1].state === 'part', 'the second tranche is part paid');
ok(ctx.stateHalf.milestones[1].remaining === 34340, 'with thirty-four thousand three hundred and forty left', `got ${ctx.stateHalf.milestones[1].remaining}`);

ok(ctx.paid.includes('Paid in full'), 'a settled contract says so');
ok(ctx.paid.includes('nothing left to ask for'), 'and stops chasing');
ok(ctx.statePaid.state === 'paid', 'the state agrees');

ok(ctx.over.includes('Overpaid by'), 'an overpayment is named, not hidden');
ok(ctx.over.includes('10,000'), 'for the amount it was overpaid by');

// The chip is in the card header, so the report is read off the header helper.
ok(ctx.shortChip.includes('Adds to 90%'), 'terms that do not add to a hundred are reported', ctx.shortChip);
ok(ctx.shortChip.includes('pay-chip warn'), 'and the header wears it as a warning');

/* ── 5. the gate ─────────────────────────────────────────────── */
ok(ctx.gated.includes('pay-gate'), 'a lorry leaving without its pre-dispatch money is flagged');
ok(ctx.gated.includes('lorry can still go'), 'as a warning rather than a block');
ok(!/disabled/.test(ctx.gated), 'and never disables a control', String(ctx.gated).slice(Math.max(0, String(ctx.gated).indexOf('disabled') - 120), String(ctx.gated).indexOf('disabled') + 40));
ok(ctx.frontLoaded.includes('pay-gate') === false, 'a customer who paid up front sees no warning');

/* ── 6. a reader ─────────────────────────────────────────────── */
ok(!ctx.reader.includes('pay-terms'), 'a reader is offered no way to set terms');
ok(!ctx.reader.includes('pay-add'), 'and no way to record a payment');
ok(!ctx.reader.includes('pay-del'), 'and no way to remove one');
ok(ctx.reader.includes('Received') || ctx.reader.includes('Contract'), 'but still sees where the money stands');
ok(!ctx.readerChip.includes('pay-terms'), 'and the header offers no terms button');

/* ── 7. the routes ───────────────────────────────────────────── */
for (const route of [
  "app.get('/api/orders/:id/pay'",
  "app.put('/api/orders/:id/pay/terms'",
  "app.post('/api/orders/:id/payments'",
  "app.delete('/api/orders/:id/payments/:payId'",
]) ok(worker.includes(route), `the route ${route.split("'")[1]} exists`);

ok(worker.includes("guard(c, 'order')"), 'every write is gated on the order power');
ok((worker.match(/guard\(c, 'order'\)/g) || []).length >= 3, 'all three writes are gated',
  `${(worker.match(/guard\(c, 'order'\)/g) || []).length} guards`);
// The Worker must use the engine, not a second copy of the division.
ok(paySrc.includes('payPlan('), 'the Worker divides the contract with the engine');
ok(!/contract\s*=\s*[^;\n]*\/\s*100/.test(paySrc.split('function paymentView')[1]?.slice(0, 900) || ''),
  'and does no arithmetic of its own past basic value');
// An amount of zero is refused rather than stored as a payment.
ok(worker.includes('A payment has to be an amount above zero'), 'a zero-rupee payment is refused');
// Found live against the running Worker, not in a test: an amount against a
// mistyped order id was accepted, counted in nobody's contract, and impossible
// to find again. Money in the table that belongs to no order is worse than a
// refused click.
ok(worker.includes('SELECT 1 AS one FROM orders WHERE id = ?'), 'a payment against an order that does not exist is refused');
const postPay = worker.slice(worker.indexOf("app.post('/api/orders/:id/payments'"),
  worker.indexOf("app.delete('/api/orders/:id/payments/:payId'"));
const guardAt = postPay.indexOf("guard(c, 'order')");
const existsAt = postPay.indexOf('SELECT 1 AS one FROM orders');
const insertAt = postPay.indexOf('addPayment(');
ok(guardAt >= 0 && existsAt > guardAt && insertAt > existsAt,
  'and the order is checked before anything is written', `guard ${guardAt} · exists ${existsAt} · insert ${insertAt}`);

/* ── 8. what a deleted order must not leave behind ──────────── */
const dbSrc = readFileSync('src/db.ts', 'utf8');
const delOrder = dbSrc.slice(dbSrc.indexOf('export async function deleteOrder'), dbSrc.indexOf('export async function deleteOrder') + 2000);
ok(delOrder.includes('DELETE FROM payments WHERE order_id'), 'deleting an order deletes the money received against it');
ok(delOrder.includes('DELETE FROM order_bom WHERE order_id'), 'and the sheet');
ok(delOrder.includes('DELETE FROM dispatch_lines WHERE dispatch_id IN'), 'and the manifests on its lorries');
ok(delOrder.indexOf('DELETE FROM payments') < delOrder.indexOf('DELETE FROM orders WHERE id'),
  'before the order itself, so nothing is left pointing at a row that is gone');
// The snapshot only speaks for orders that are here.
ok(snapshotSrc.includes('for (const id of Object.keys(payments))'), 'the snapshot drops payments for orders that are not in the book');
ok(snapshotSrc.includes('if (!liveIds.has(String(id))) delete payments[id]'), 'by checking the order ids it just loaded');

/* ── 9. the styles ───────────────────────────────────────────── */
for (const cls of ['.pay-chip', '.pay-miles', '.pay-mile', '.pay-chase', '.pay-gate', '.pay-rows', '.terms-sum', '.pct-in']) {
  ok(styles.includes(cls), `${cls} has a rule`);
}
ok(!/var\(--soft\)|var\(--ink\)/.test(styles), 'no rule references a token the theme does not define');

console.log();
if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
console.log('all checks passed');
process.exit(0);
