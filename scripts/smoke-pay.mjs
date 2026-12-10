/**
 * When the money comes in.
 *
 * An order has always carried a rate and a tonnage, so it had a value; it never
 * said when that value was payable. The shop runs on the answer - the advance
 * buys the steel, the second tranche lets the lorry out, the balance follows the
 * signature - and without it "has he paid?" was a bank statement and a guess.
 *
 * What this pins:
 *
 *  1. The arithmetic. A contract of 1,18,000 at 10/50/40 is 11,800 / 59,000 /
 *     47,200 and the last one absorbs the rounding, so the three add to the
 *     contract to the paisa. Money that does not add up is the one bug a finance
 *     screen cannot survive.
 *
 *  2. Tax. The terms are a share of what the customer actually pays, so GST is
 *     inside the contract, not bolted on afterwards.
 *
 *  3. The gate. "Before dispatch" money is what stops a lorry - and a customer
 *     who paid 60% up front has nothing left to pay before dispatch. The advance
 *     counts towards the same gate.
 *
 *  4. The chase. Three milestones in a table are decoration; one sentence naming
 *     the next payment is the feature.
 *
 *  5. Bad input. A term that is a typo (150), a blank, a negative, NaN: none of
 *     them may become a real invoice line. A contract that adds to 90% is
 *     reported as short rather than silently billing 90%.
 */
import { build } from 'esbuild';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const out = await build({
  entryPoints: ['src/pay.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const pay = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { payPlan, payTerm, payPct, payWhole, payChase, payBeforeDispatchCleared, payAmount, payPctLabel, PAY_DEFAULT } = pay;

/* ── 1. the arithmetic of a real order ───────────────────────── */
// 4.2 MT at 28,571.43/MT = 1,20,000 basic, 18% GST = 21,600, contract 1,41,600
const basic = 120000;
const gst = 18;
const plan = payPlan({ advance: 10, before_dispatch: 50, after_delivery: 40 }, basic, gst, []);
ok(plan.contract === 141600, 'the contract is the order value plus tax', `got ${plan.contract}`);
ok(plan.pct === 100 && plan.whole, 'three terms that add to a hundred are a whole contract');
ok(plan.state === 'due', 'and nothing has come in yet, so it is due');
const [adv, before, after] = plan.milestones;
ok(adv.amount === 14160, 'the advance is ten per cent of what the customer pays', `got ${adv.amount}`);
ok(before.amount === 70800, 'the pre-dispatch tranche is half', `got ${before.amount}`);
ok(after.amount === 56640, 'and the balance is the rest', `got ${after.amount}`);
ok(Math.abs(adv.amount + before.amount + after.amount - plan.contract) < 0.02, 'the three add to the contract');

/* rounding: a prime contract must still add up */
const odd = payPlan({ advance: 33.33, before_dispatch: 33.33, after_delivery: 33.34 }, 100001, 18, []);
ok(Math.abs(odd.milestones.reduce((s, m) => s + m.amount, 0) - odd.contract) < 0.05,
  'a contract that does not divide evenly still adds up to the paisa',
  `sum ${odd.milestones.reduce((s, m) => s + m.amount, 0)} vs ${odd.contract}`);

/* ── 2. tax is inside the contract ───────────────────────────── */
const noTax = payPlan({ advance: 100, before_dispatch: 0, after_delivery: 0 }, 100000, null, []);
ok(noTax.contract === 100000, 'no GST means the contract is the basic value');
ok(noTax.milestones[0].amount === 100000, 'and a hundred per cent advance is the whole contract');

/* ── 3. payments against milestones ──────────────────────────── */
const rows = [
  { kind: 'advance', amount: 14160, paid_on: '2026-11-02', ref: 'NEFT/8891' },
  { kind: 'before_dispatch', amount: 40000, paid_on: '2026-12-01' },
];
const half = payPlan({ advance: 10, before_dispatch: 50, after_delivery: 40 }, basic, gst, rows);
ok(half.received === 54160, 'money received is the sum of the rows', `got ${half.received}`);
ok(half.milestones[0].state === 'paid', 'the advance is settled');
ok(half.milestones[1].state === 'part', 'the pre-dispatch tranche is part paid');
ok(half.milestones[1].remaining === 30800, 'and says what is left of it', `got ${half.milestones[1].remaining}`);
ok(half.milestones[2].state === 'open', 'the balance is untouched');
ok(half.remaining === 87440, 'the order is owed the rest', `got ${half.remaining}`);
ok(half.state === 'part', 'so the order is part paid');

const settled = payPlan({ advance: 10, before_dispatch: 50, after_delivery: 40 }, basic, gst,
  [{ kind: 'advance', amount: 14160 }, { kind: 'before_dispatch', amount: 70800 }, { kind: 'after_delivery', amount: 56640 }]);
ok(settled.state === 'paid', 'a contract paid in full is settled');
ok(settled.remaining === 0, 'with nothing left');

const over = payPlan({ advance: 100, before_dispatch: 0, after_delivery: 0 }, 100000, null, [{ kind: 'advance', amount: 110000 }]);
ok(over.remaining === -10000, 'an overpayment is shown as a negative balance, not hidden', `got ${over.remaining}`);

/* money under an unknown label still counts - it arrived */
const stray = payPlan({ advance: 100, before_dispatch: 0, after_delivery: 0 }, 100000, null,
  [{ kind: 'misc', amount: 25000 }]);
ok(stray.received === 25000, 'a payment filed under no milestone still counts as received');
ok(stray.milestones[0].received === 0, 'but it does not settle a milestone it was not filed against');

/* ── 4. the gate ─────────────────────────────────────────────── */
ok(!payBeforeDispatchCleared(plan), 'nothing paid: the lorry is held');
ok(!payBeforeDispatchCleared(half), 'forty thousand of fifty-nine: still held');
const gatePaid = payPlan({ advance: 10, before_dispatch: 50, after_delivery: 40 }, basic, gst,
  [{ kind: 'advance', amount: 14160 }, { kind: 'before_dispatch', amount: 70800 }]);
ok(payBeforeDispatchCleared(gatePaid), 'advance and pre-dispatch both settled: the lorry is cleared');
// The advance counts towards the same gate.
const frontLoaded = payPlan({ advance: 60, before_dispatch: 0, after_delivery: 40 }, 100000, null,
  [{ kind: 'advance', amount: 60000 }]);
ok(payBeforeDispatchCleared(frontLoaded), 'a customer who paid 60% up front has nothing left to pay before dispatch');
ok(payBeforeDispatchCleared(payPlan({ advance: 0, before_dispatch: 0, after_delivery: 100 }, basic, gst, [])),
  'with no pre-dispatch tranche agreed, nothing gates the lorry');

/* ── 5. the chase ────────────────────────────────────────────── */
const chase = payChase(plan, {});
ok(chase && chase.kind === 'advance', 'an order with nothing in is chased for its advance');
ok(chase.amount === 14160, 'for the advance amount', `got ${chase && chase.amount}`);
const chaseHalf = payChase(half, { dispatched: true });
ok(chaseHalf.kind === 'before_dispatch', 'a half-paid tranche is the one chased next');
ok(chaseHalf.amount === 30800, 'for exactly what is left of it');
ok(payChase(settled, {}) === null, 'a settled order is chased for nothing');
ok(payChase(payPlan({}, null, null, []), {}) === null, 'an unpriced order is not chased');
// before dispatch is not chased before the order is ready to leave
const notReady = payPlan({ advance: 0, before_dispatch: 100, after_delivery: 0 }, basic, gst, []);
ok(payChase(notReady, { dispatched: false }) === null, 'pre-dispatch money is not chased before the order is ready to leave');
ok(payChase(notReady, { dispatched: true }) !== null, 'and is chased once it is');

/* ── 6. bad input ────────────────────────────────────────────── */
ok(payTerm({ advance: 150 }).advance === 100, 'a share above a hundred is capped, not invoiced');
ok(payTerm({ advance: -10 }).advance === 0, 'a negative share is nothing, not a credit');
ok(payTerm({ advance: 'sixty' }).advance === 0, 'a word is nothing');
ok(payTerm({ advance: '' }).advance === 0, 'a blank is nothing');
ok(payTerm({}).advance === 0, 'a missing term is nothing');
ok(payWhole(payTerm({ advance: 90 })) === false, 'ninety per cent is not a whole contract');
const short = payPlan({ advance: 50, before_dispatch: 40, after_delivery: 0 }, basic, gst, []);
ok(short.state === 'short', 'terms that do not add to a hundred are reported as short, not billed silently');
ok(short.pct === 90, 'and the card can say by how much');
ok(payPlan({}, null, null, []).state === 'unpriced', 'an order with no rate is unpriced, not zero');
ok(payPlan({}, 0, null, []).state === 'unset', 'a priced order with no terms has no terms yet');
ok(payAmount('advance', PAY_DEFAULT, null, null) === null, 'a milestone on an unpriced order has no amount');
ok(payPctLabel(10) === '10' && payPctLabel(12.5) === '12.5', 'a percentage is written the way a person writes it');

/* a missing basic is not a zero-rupee invoice */
ok(plan.milestones[0].amount !== null && noTax.contract === 100000, 'a priced order still bills');
ok(payPlan({ advance: 100 }, null, 18, []).milestones[0].amount === null, 'an unpriced milestone has no amount to print');

/* ── the default ─────────────────────────────────────────────── */
const d = payPct(PAY_DEFAULT);
ok(d === 100, 'the shop default is a whole contract', `got ${d}`);
ok(PAY_DEFAULT.advance === 10 && PAY_DEFAULT.before_dispatch === 50, 'ten with the order, half before dispatch');

/* ── 8. the writer ───────────────────────────────────────────────
 * The engine decides the arithmetic; this decides what actually reaches the
 * table. A payment of zero is not a record, a tranche the form cannot name is
 * not free text, and a delete must name its order - a payment filed against the
 * wrong order must not be removable from the right one.
 */
const dbOut = await build({
  entryPoints: ['src/db.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent', external: ['cloudflare:*'],
});
const dbmod = await import('data:text/javascript;base64,' + Buffer.from(dbOut.outputFiles[0].text).toString('base64'));

/** The four moves the payment writer makes, and nothing else. */
function fakeD1() {
  const calls = [];
  const st = (sql) => {
    const s = { sql, args: [], bind(...a) { s.args = a; return s; },
      async run() { calls.push({ sql, args: s.args }); return { meta: { changes: 1 } }; },
      async all() { return { results: [] }; }, async first() { return null; } };
    return s;
  };
  return { calls, prepare: (sql) => st(sql) };
}
const { readFileSync: readSql } = await import('node:fs');

const d1 = fakeD1();
const madeId = await dbmod.addPayment(d1, 'ARS-1', { kind: 'advance', amount: '14868.005', paid_on: '2026-11-02', ref: 'NEFT/8891' }, 'me');
ok(!!madeId, 'a payment with a real amount is stored');
const ins = d1.calls.find((c) => /INSERT INTO payments/.test(c.sql));
ok(!!ins, 'and the insert went out');
ok(ins.args[1] === 'ARS-1', 'against the right order');
ok(ins.args[2] === 'advance', 'under the tranche it settles');
ok(ins.args[3] === 14868.01, 'rounded to the paisa, not truncated', String(ins.args[3]));
ok(ins.args[4] === '2026-11-02', 'on the day it landed');
ok(ins.args[5] === 'NEFT/8891', 'with its reference');

for (const [label, amount] of [['zero', 0], ['blank', ''], ['a word', 'lots'], ['negative', -500]]) {
  ok((await dbmod.addPayment(fakeD1(), 'ARS-1', { amount }, 'me')) === null, `a ${label} amount is refused`);
}
const d2 = fakeD1();
await dbmod.addPayment(d2, 'ARS-1', { amount: 100 }, 'me');
ok(d2.calls[0].args[2] === 'advance', 'a payment with no tranche files under the advance');
const d3 = fakeD1();
await dbmod.addPayment(d3, 'ARS-1', { amount: 100, kind: 'silly' }, 'me');
ok(d3.calls[0].args[2] === 'advance', 'and an unknown tranche is not stored as free text');
const d4 = fakeD1();
await dbmod.addPayment(d4, 'ARS-1', { amount: 100 }, 'me');
ok(/^\d{4}-\d{2}-\d{2}$/.test(String(d4.calls[0].args[4])), 'a payment with no date is dated today', String(d4.calls[0].args[4]));

const d5 = fakeD1();
await dbmod.deletePayment(d5, 'ARS-1', 'PAY-9');
ok(/DELETE FROM payments WHERE id = \? AND order_id = \?/.test(d5.calls[0].sql),
  'a delete names both the payment and its order - no cross-order removal');
ok(d5.calls[0].args[0] === 'PAY-9' && d5.calls[0].args[1] === 'ARS-1', 'with both values bound');

const d6 = fakeD1();
await dbmod.saveOrder(d6, 'ARS-1', { pay_advance: 10, pay_before_dispatch: 50, pay_after_delivery: 40 }, 'me', true);
ok(/pay_advance/.test(d6.calls[0].sql) && /pay_before_dispatch/.test(d6.calls[0].sql), 'saveOrder carries the shares');
ok(d6.calls[0].args.includes(10) && d6.calls[0].args.includes(50) && d6.calls[0].args.includes(40), 'with their values');
const d7 = fakeD1();
await dbmod.saveOrder(d7, 'ARS-1', { pay_advance: 0 }, 'me', false);
ok(/pay_advance = \?/.test(d7.calls[0].sql) && d7.calls[0].args[0] === 0, 'a zero share is written as a real zero, not skipped');
const d8 = fakeD1();
await dbmod.saveOrder(d8, 'ARS-1', { pay_advance: 150 }, 'me', false);
ok(d8.calls[0].args[0] === 100, 'and a share above a hundred is capped', String(d8.calls[0].args[0]));

/* ── 9. the mirror ─────────────────────────────────────────────── */
const sqlText = readSql('schema.sql', 'utf8');
for (const col of ['pay_advance', 'pay_before_dispatch', 'pay_after_delivery']) {
  ok(sqlText.includes(`ADD COLUMN ${col}`), `schema.sql carries ${col}`);
}
ok(/CREATE TABLE IF NOT EXISTS payments/.test(sqlText), 'schema.sql carries the payments table');
ok(/CREATE INDEX IF NOT EXISTS idx_payments_order/.test(sqlText), 'and its index');

console.log();
if (fails.length) { console.log(`${fails.length} failed`); process.exit(1); }
console.log('all checks passed');
