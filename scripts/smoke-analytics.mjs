/**
 * The sales dashboard's arithmetic, tested where it can actually be wrong.
 *
 * The two bugs this desk already shipped were both a function reading a column it
 * had been handed in a spelling it did not expect, and neither could be seen on a
 * screen - the chart just drew a smaller number, plausibly. So this file does the
 * same thing to `analytics.ts`: it hands it rows exactly as D1 spells them, and
 * then tests the four places a dashboard is usually wrong in a way nobody
 * notices.
 *
 *  1. **Whose order it is.** A free-text `sales_owner` with two Nehas in the shop
 *     must not become one Neha's bar. The refusal is the feature.
 *  2. **What an order is worth.** `rate × mt` on the order, else the quote, else
 *     the lead - and the screen has to know which one it got.
 *  3. **When it counts.** The PO date, not the invoice date, or last month's
 *     figure moves every time a lorry is late.
 *  4. **That the shapes add up.** The pie is built from the same rows as the
 *     total, and the calendar's days sum to the month.
 */
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};
const eq = (a, b, label) => ok(a === b, label, `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

const outDir = mkdtempSync(join(tmpdir(), 'analytics-smoke-'));
// Bundled, not transpiled: the module imports one helper from `sales.ts`, and a
// bare file-to-file build leaves that import pointing at a file that is not
// there. The bundle is what the Worker actually loads, so this tests the same
// thing the shop runs.
buildSync({
  entryPoints: ['src/analytics.ts'],
  outfile: join(outDir, 'analytics.mjs'),
  bundle: true, format: 'esm', target: 'node20', logLevel: 'silent',
});
const A = await import('file://' + join(outDir, 'analytics.mjs'));

const TODAY = '2026-12-10';

// A row exactly as the Worker builds it from an order.
const deal = (o = {}) => ({
  id: 'ARS-2627-001', no: 'ARS-2627-001', customer: 'Sunrise Textiles',
  project: 'Shed 1', date: '2026-12-05', owner_sub: null, owner_name: null,
  kwp: 120, mt: 40, value: 850000, source: 'order', stage: 'ps', status: 'open',
  ...o,
});

// ---------------------------------------------------------------------------
console.log('\nevery order is accounted for without inventing an owner');
{
  const deals = Array.from({ length: 10 }, (_, i) => deal({
    id: `O${i}`, owner_sub: i < 6 ? 'sales' : i < 8 ? 'admin' : i === 8 ? 'retired' : null,
    owner_name: i === 9 ? 'Unknown name' : null,
  }));
  const owners = A.byOwner(deals, (sub) => ({ sales: 'Sales', admin: 'Admin', retired: 'Past member' })[sub] || 'Unknown');
  owners.push({ sub: 'idle', name: 'Idle admin', value: 0, tons: 0, kwp: 0, count: 0, colour: 0, share: 0 });
  const rows = A.salesTeamRows([{ sub: 'sales', name: 'Sales' }], [], owners);
  eq(rows.length, 3, 'direct orders and past owners appear even with no enquiries');
  eq(rows.find((r) => r.sub === 'admin').count, 2, 'non-sales owner is not dropped');
  eq(rows.find((r) => r.sub === 'retired').count, 1, 'historic owner is not dropped');
  const unassigned = owners.find((o) => o.sub === null);
  eq(unassigned.count, 1, 'unknown owner remains unassigned, not guessed');
  eq(rows.reduce((n, r) => n + r.count, 0) + unassigned.count, 10, 'members plus unassigned equal the order total');
  ok(!rows.some((r) => r.sub === 'idle'), 'an idle non-sales account is not invented');
}

console.log('\nthe period a chip asks for');
{
  const m = A.periodOf('month', TODAY);
  eq(m.from, '2026-12-01', 'this month starts on the 1st');
  eq(m.to, TODAY, 'and ends today, not at the end of a month that has not happened');
  const l = A.periodOf('last', TODAY);
  eq(l.from, '2026-11-01', 'last month starts on the 1st');
  eq(l.to, '2026-11-30', 'and runs to its real last day - November has no 31st');
  const feb = A.periodOf('last', '2026-03-15');
  eq(feb.to, '2026-02-28', 'February is 28 days, like the calendar says');
  // April to March is the shop's financial year, not January to December.
  eq(A.periodOf('fy', '2026-12-10').from, '2026-04-01', 'the FY starts in April');
  eq(A.periodOf('fy', '2026-02-10').from, '2025-04-01', 'and in February it is still last April');
  eq(A.periodOf('quarter', '2026-12-10').from, '2026-10-01', 'the quarter is Oct-Dec');
  eq(A.periodOf('quarter', '2026-05-02').from, '2026-04-01', 'and Apr-Jun in May');
  // Twelve whole months, not 365 days: a window that starts on the 11th cuts
  // the month at each end in half and draws a bar for a month it half counted.
  eq(A.periodOf('12m', TODAY).from, '2026-01-01', 'twelve months starts on the first of the month');
  eq(A.periodOf('12m', '2026-12-31').from, '2026-01-01', 'and is the same window at month end');
  eq(A.periodOf('all', TODAY).from, '', '"all" has no start');
  eq(A.periodOf('all', TODAY).to, '', 'all has no end either');
  eq(A.periodOf('6m', TODAY).from, '2026-07-01', 'six months include this month and five before');
  eq(A.periodOf('year', TODAY).from, '2026-01-01', 'this year starts on 1 January');
  const sample = [deal({date:'2026-12-05'}), deal({date:'2026-11-18'}), deal({date:'2027-01-01'}), deal({date:''})];
  eq(A.periodRows(sample, A.periodOf('all', TODAY)).length, 4, 'All contains older, future and undated orders');
  eq(A.periodRows(sample, A.periodOf('month', TODAY)).length, 1, 'the month still respects its dates');
  // A backwards custom range is a typo, not a window that contains nothing.
  const c = A.periodOf('custom', TODAY, { from: '2026-12-31', to: '2026-12-01' });
  eq(c.from, '2026-12-01', 'a backwards range is put back in order');
  eq(c.to, '2026-12-31', 'both ends kept');
  // Nonsense dates must not become a window.
  eq(A.periodOf('custom', TODAY, { from: '31/12/2026' }).from, '2026-12-01',
    'a date in the wrong format falls back to the month rather than making an empty window');
  eq(A.humanRange('2026-12-01', '2026-12-10'), '1 - 10 December 2026', 'a range reads like a person wrote it');
  eq(A.humanRange('2026-12-05', '2026-12-05'), '5 December 2026', 'one day is one date');
  eq(A.humanRange('2025-12-01', '2026-01-10'), '1 December 2025 - 10 January 2026', 'across years both are named');
}

console.log('\nthe window to compare with');
{
  const p = A.periodOf('custom', TODAY, { from: '2026-12-01', to: '2026-12-10' });
  const prev = A.previousPeriod(p);
  eq(prev.to, '2026-11-30', 'the previous window ends the day before this one began');
  eq(prev.from, '2026-11-21', 'and is the same length - ten days, not a whole month');
  // Same length matters: comparing ten days with thirty is how a good month
  // gets reported as a collapse.
  const days = (a, b) => (new Date(b) - new Date(a)) / 86400000 + 1;
  eq(days(prev.from, prev.to), 10, 'ten days against ten days');
  eq(A.previousPeriod(A.periodOf('all', TODAY)), null, 'nothing came before "all"');
}

// ---------------------------------------------------------------------------
console.log('\nwhat an order is worth, and where the number came from');
{
  eq(A.dealValue({ rate: 21000, mt: 40 }).value, 840000, 'rate times tonnage is the order value');
  eq(A.dealValue({ rate: 21000, mt: 40 }).source, 'order', 'and it is the order\'s own figure');
  // An unpriced order falls to the quote, then to the lead - never to a guess.
  eq(A.dealValue({ rate: 0, mt: 40, quoteTotal: 900000 }).source, 'quote', 'an unpriced order takes the quote');
  eq(A.dealValue({ rate: 0, mt: 40, quoteTotal: 900000 }).value, 900000, 'at the number the customer saw');
  eq(A.dealValue({ rate: null, mt: null, quoteTotal: 0, leadValue: 500000 }).source, 'lead',
    'then the enquiry\'s own estimate');
  eq(A.dealValue({}).source, 'none', 'and with nothing at all it says so instead of ₹0 being "priced"');
  eq(A.dealValue({}).value, 0, 'the value is zero, the source is what tells the screen it is not a real zero');
  eq(A.dealValue({ rate: -5, mt: 40 }).source, 'none', 'a negative rate is not a price');
  eq(A.dealValue({ rate: 21000, mt: 0 }).source, 'none', 'nor is an order with no tonnage');
}

// ---------------------------------------------------------------------------
console.log('\nwhose order it is - the part that must refuse to guess');
{
  const accounts = [
    { sub: 's-neha', name: 'Neha Shetty', email: 'neha@ars.test' },
    { sub: 's-ravi', name: 'Ravi Patil', email: 'ravi@ars.test' },
  ];
  const who = A.attributor(accounts);
  eq(who.subFor('Neha Shetty'), 's-neha', 'the exact name finds the account');
  eq(who.subFor('  neha shetty '), 's-neha', 'case and space do not make a second person');
  eq(who.subFor('NEHA SHETTY'), 's-neha', 'nor do capitals');
  // The address is a spelling people use: "neha@ars.test" is one account, and
  // the part before the '@' is how that person is written down short.
  eq(who.subFor('neha'), 's-neha', 'the work address\'s first half finds its owner');
  // But a name that is NOT an address's local part must still refuse.
  eq(who.subFor('Neha S'), null, 'an abbreviation nobody set up is not matched');
  eq(who.subFor('Neha Shetty ji'), null, 'nor is a name with extra words in it');
  eq(who.subFor('neha@ars.test'), 's-neha', 'and the whole address resolves too');
  eq(who.subFor('NEHA@ARS.TEST'), 's-neha', 'whatever case it was typed in');
  eq(who.subFor(''), null, 'nobody typed nothing');
  eq(who.nameFor('s-ravi'), 'Ravi Patil', 'an account id reads as the name');
  eq(who.nameFor('s-gone', 'Old Name'), 'Old Name', 'a departed account keeps the name on the order');
  eq(who.nameFor('s-gone'), '(unattributed)', 'and with no name at all it says so');

  // Two people who fold to one name: the answer is "ask", never "first one wins".
  const twins = A.attributor([
    { sub: 's-1', name: 'Neha' }, { sub: 's-2', name: 'neha' },
  ]);
  eq(twins.subFor('Neha'), null, 'two accounts called Neha refuse to resolve');
  // And a bare first name refuses when nobody's address starts with it either.
  const bare = A.attributor([
    { sub: 's-a', name: 'Sunil Jadhav', email: 'sj@ars.test' },
    { sub: 's-b', name: 'Suresh Jadhav', email: 'suresh@ars.test' },
  ]);
  eq(bare.subFor('Sunil'), null, 'a first name that is nobody\'s short form is not guessable');
  eq(A.foldName('Neha  Shetty.'), 'neha shetty', 'folding is what both sides compare on');

  // Who the screen has to offer to fix. The rule is "an order with no account
  // whose typed name does not resolve", and both halves matter: a departed
  // employee's name and a typo are the same problem to the person fixing it.
  const loose = who.unresolved.bind(who)([
    { owner_name: 'Suraj Chaudhari', owner_sub: null },   // nobody by that name
    { owner_name: 'Neha', owner_sub: null },              // resolves, via the address
    { owner_name: 'Ravi Patil', owner_sub: null },        // resolves, exactly
    { owner_name: null, owner_sub: null },                // nothing typed at all
    { owner_name: 'Somebody Else', owner_sub: 's-neha' }, // already attributed
  ]);
  ok(loose.includes('Suraj Chaudhari'), 'a name nobody answers to is listed for repair', JSON.stringify(loose));
  ok(!loose.includes('Somebody Else'), 'an order that already has an account is never listed');
  ok(!loose.includes('Ravi Patil'), 'a name that does resolve is not listed');
  ok(loose.includes('(no name)'), 'an order with no name at all is listed too');
}

// ---------------------------------------------------------------------------
console.log('\nthe totals, and the change against last period');
{
  const rows = [
    deal({ id: 'a', value: 100000, mt: 10, kwp: 30 }),
    deal({ id: 'b', value: 250000, mt: 20, kwp: 60 }),
  ];
  const t = A.totalsOf(rows);
  eq(t.value, 350000, 'value adds up');
  eq(t.tons, 30, 'tonnage adds up');
  eq(t.kwp, 90, 'capacity adds up');
  eq(t.count, 2, 'orders are counted');
  eq(A.totalsOf([]).value, 0, 'no rows is zero, not NaN');
  eq(A.measureTotal(t, 'value'), 350000, 'the big number and the chart share one measure');
  eq(A.measureTotal(t, 'orders'), 2, 'orders is the count');

  eq(A.deltaOf(120, 100).pct, 20, 'a fifth more is +20%');
  eq(A.deltaOf(80, 100).pct, -20, 'a fifth less is -20%');
  // The one that matters: no earlier work is not "0% change", it is a different
  // fact, and the screen must be able to say so.
  eq(A.deltaOf(500, 0).pct, null, 'nothing before is null, not a fake 0%');
  eq(A.deltaOf(500, 0).amount, 500, 'though the amount is still known');
  eq(A.deltaOf(0, 0).pct, null, 'and nothing at all is still null');
}

// ---------------------------------------------------------------------------
console.log('\nthe year of bars');
{
  const rows = [
    deal({ id: 'a', date: '2026-12-05', value: 100000 }),
    deal({ id: 'b', date: '2026-12-20', value: 50000 }),
    deal({ id: 'c', date: '2026-10-02', value: 200000 }),
  ];
  const buckets = A.monthBuckets(rows, '2026-01-01', '2026-12-31', TODAY);
  eq(buckets.length, 12, 'one bar per month, twelve of them');
  eq(buckets[11].value, 150000, 'December holds both of its orders');
  eq(buckets[9].value, 200000, 'October holds its own');
  eq(buckets[0].value, 0, 'a month with no orders is zero rather than missing');
  eq(buckets[11].label, 'Dec', 'the axis label is short enough to fit');
  eq(buckets[11].longLabel, 'December 2026', 'and the tooltip is not');
  // A future month is drawn as a ghost, not as a month of no work: those are
  // different facts and a bar chart that confuses them lies about a forecast.
  ok(!buckets[11].future, 'the current month is not future');
  eq(A.monthBuckets(rows, '2026-01-01', '2027-03-31', TODAY).filter((b) => b.future).length, 3,
    'three months after today are marked future');
  // A row outside the buckets is ignored rather than stretching the axis.
  const narrow = A.monthBuckets([deal({ date: '2025-01-01' })], '2026-01-01', '2026-03-31', TODAY);
  eq(narrow.length, 3, 'a short window is a short chart');
  eq(narrow.reduce((s, b) => s + b.value, 0), 0, 'and last year does not leak into it');
  eq(A.monthsBetween('2026-11-15', '2027-02-02').join(','), '2026-11,2026-12,2027-01,2027-02',
    'months cross the year boundary in order');
  // February clamping: the chart must not grow an extra month.
  eq(A.addMonthsTo('2026-08-31', -6), '2026-02-28', 'six months before a 31st clamps to a short month');
  eq(A.addMonthsTo('2026-12-10', -11), '2026-01-10', 'the twelve-month window is eleven months back');
}

// ---------------------------------------------------------------------------
console.log('\nthe calendar, laid out the way a person reads it');
{
  const rows = [
    deal({ id: 'a', date: '2026-12-05', value: 100000 }),
    deal({ id: 'b', date: '2026-12-05', value: 50000 }),
    deal({ id: 'c', date: '2026-12-31', value: 20000 }),
  ];
  const weeks = A.calendarWeeks('2026-12', rows);
  ok(weeks.length >= 5, 'a month is at least five rows of weeks', String(weeks.length));
  ok(weeks.every((w) => w.length === 7), 'every row is seven days');
  const flat = weeks.flat();
  eq(flat.filter((c) => c).length, 31, 'December has 31 days in the grid');
  // Monday first: 1 December 2026 is a Tuesday, so exactly one blank before it.
  eq(flat[0], null, 'the grid starts with a blank, not with the 1st');
  eq(flat[1].date, '2026-12-01', 'and the 1st is in the second cell');
  const fifth = flat.find((c) => c && c.date === '2026-12-05');
  eq(fifth.count, 2, 'a day with two orders counts two');
  eq(fifth.value, 150000, 'and adds both');
  eq(fifth.rows.length, 2, 'and carries the rows so the day can open itself');
  eq(flat.reduce((s, c) => s + (c ? c.count : 0), 0), 3, 'the days add up to the month');
  eq(A.calendarWeeks('nonsense', []).length, 0, 'a bad month is an empty calendar, not a crash');
  // February in a leap year, because that is the one that breaks.
  eq(A.calendarWeeks('2028-02', []).flat().filter((c) => c).length, 29, 'a leap February has 29 days');
  eq(A.calendarWeeks('2026-02', []).flat().filter((c) => c).length, 28, 'a normal one has 28');
}

// ---------------------------------------------------------------------------
console.log('\nwho brought it, and the colour they keep');
{
  const rows = [
    deal({ id: 'a', owner_sub: 's-neha', value: 400000, mt: 20 }),
    deal({ id: 'b', owner_sub: 's-neha', value: 100000, mt: 10 }),
    deal({ id: 'c', owner_sub: 's-ravi', value: 300000, mt: 40 }),
    deal({ id: 'd', owner_sub: null, value: 900000, mt: 5 }),
  ];
  const names = (sub) => ({ 's-neha': 'Neha', 's-ravi': 'Ravi' }[sub] || sub);
  const owners = A.byOwner(rows, names, 'value');
  // The unattributed row is the biggest bar here, and it stays where its money
  // puts it: hiding it at the bottom would bury the one question the chart asks.
  eq(owners[0].name, 'Not attributed', 'the biggest bar is first, even when it is the unknown one');
  eq(owners[1].name, 'Neha', 'then the biggest person');
  eq(owners[1].value, 500000, 'and her two orders are one person, not two rows');
  eq(owners[2].name, 'Ravi', 'then the smaller one');
  // The colour rule the shop asked for: follows the person, not the row.
  const nehaColour = owners.find((o) => o.name === 'Neha').colour;
  const again = A.byOwner(rows, names, 'value').find((o) => o.name === 'Neha').colour;
  eq(again, nehaColour, 'the same person keeps the same colour between two reads');
  eq(owners.find((o) => o.sub === null).colour, -1, 'unattributed is grey, never a member colour');
  eq(A.ownerInk({ colour: -1 }), 'var(--text-3)', 'and its ink says so');
  ok(/^#[0-9a-f]{6}$/i.test(A.ownerInk({ colour: 0 })), 'a member gets a real colour');

  // The sort follows the measure being shown - on tonnage, the biggest tonnage
  // wins, or the chart's tallest bar would not be the top row.
  const byTons = A.byOwner(rows, names, 'tons');
  eq(byTons[0].name, 'Ravi', 'on tonnage the heaviest is first');
  const byCount = A.byOwner(rows, names, 'orders');
  eq(byCount[0].name, 'Neha', 'on order count the busiest is first');

  // Colours wrap rather than clamp: an eleventh member must not become colour 9
  // by accident.
  eq(A.colourFor(10), A.colourFor(0), 'the palette repeats after ten');
  eq(A.colourFor(11), A.colourFor(1), 'and repeats in step');
  eq(A.OWNER_COLOURS.length, 10, 'ten colours, as promised');
  // None of them may be the app's meaning colours: amber means attention, green
  // means good, red means bad, and a salesperson is none of those.
  const banned = ['#f5a524', '#e8940f', '#3ad39c', '#0f9d69', '#d13b32', '#c2410c'];
  ok(A.OWNER_COLOURS.every((c) => !banned.includes(c.ink.toLowerCase())),
    'no member colour collides with the app\'s attention/good/bad colours');
}

// ---------------------------------------------------------------------------
console.log('\nwhere the business came from');
{
  const leads = [
    { source: 'referral' }, { source: 'referral' }, { source: 'walkin' },
    { source: '' }, { source: 'exhibition' },
  ];
  const src = A.bySource(leads, (k) => k.toUpperCase(), () => true);
  eq(src[0].key, 'referral', 'the commonest source leads the list');
  eq(src[0].count, 2, 'and counts its wins');
  eq(Math.round(src[0].share * 100), 40, 'the share is of the whole');
  ok(src.some((s) => s.key === '(none)' && s.label === 'Not recorded'),
    'an enquiry with no source is named, not dropped');
  eq(A.bySource(leads, (k) => k, () => false).length, 0, 'nothing won is an empty chart, not a flat one');
}

// ---------------------------------------------------------------------------
console.log('\nthe sparkline on a member card');
{
  const path = A.sparkPath([0, 5, 10], 100, 20);
  ok(path.startsWith('M'), 'a path starts at the first month');
  ok(path.split('L').length === 3, 'and has a point for each month');
  eq(A.sparkPath([], 100, 20), '', 'no months is no path');
  eq(A.sparkPath([0, 0], 100, 20), 'M0 20 L100 20', 'nothing sold draws along the floor');
  ok(A.sparkPath([10, 5], 100, 20).includes('M0 0'), 'the biggest month touches the top');
}

// ---------------------------------------------------------------------------
console.log('\nthe wiring: schema, save path, routes');
{
  const schema = readFileSync('src/schema.ts', 'utf8');
  const db = readFileSync('src/db.ts', 'utf8');
  const worker = readFileSync('src/worker.ts', 'utf8');

  ok(/ALTER TABLE orders ADD COLUMN owner_sub TEXT/.test(schema), 'the order carries the account, not just the name');
  ok(/ALTER TABLE leads ADD COLUMN from_sub TEXT/.test(schema), 'a lead remembers who referred it');
  ok(/idx_orders_owner/.test(schema), 'and the dashboard\'s grouping column is indexed');
  // The dashboard's own version was 40; connections moved it on. What matters
  // here is that the shape is versioned at all, not which number it reached.
  ok(/SCHEMA_VERSION = (4[1-9]|[5-9]\d)/.test(schema), 'the shape is versioned for it');
  ok(/backfillOrderOwners/.test(schema), 'old orders are given an owner, once');
  // The rule that makes the backfill safe: only a name that resolves to one
  // account is written. A second match must leave the order alone.
  ok(/list\.length === 1/.test(schema), 'and only where exactly one account answers to the name');
  ok(/owner_sub IS NULL AND TRIM/.test(schema), 'the backfill never overwrites an owner a person set');

  ok(/'sales_owner', 'owner_sub'/.test(db), 'the order save path writes the account');
  ok(/'from_sub'/.test(db), 'and the lead save path writes the referrer');

  ok(/app\.get\('\/api\/sales\/board'/.test(worker), 'the dashboard has its own route');
  ok(/app\.get\('\/api\/sales\/team'/.test(worker), 'so does the team list');
  ok(/resolveOrderOwner/.test(worker), 'a new order resolves its owner from the lead, then the picker, then the typist');
  ok(/body\.from_lead/.test(worker), 'the lead -> order chain is explicit, not inferred');
  ok(/salesTeam:/.test(worker), 'the snapshot carries who may be credited');
  ok(/ownerless:/.test(worker), 'and the orders nobody can be credited for');

  // The dashboard must not invent a fourth tick: it reads, and the desk's three
  // acts already cover everything it links to.
  const plan = readFileSync('src/plan.ts', 'utf8');
  ok(/'lead', 'lfup', 'lwon'/.test(plan), 'the desk still asks for its three acts');
  eq((plan.match(/label: 'Sales & CRM'/g) || []).length, 1, 'and there is still one sales page, not two');

  // The team is a department, not "everybody who can open the page". A bug that
  // shipped once: the owner and the design desk appeared on the sales scoreboard
  // with zero orders beside their names, because the list was filtered on the
  // access tick alone.
  ok(/export function onSalesTeam/.test(db), 'the sales team is the Sales department, and the rule lives in one place');
  ok(/departmentsOf\(u\)\.includes\('Sales'\)/.test(db), 'which is the department, folded, and nobody else');
  eq((worker.match(/onSalesTeam\(u\)/g) || []).length, 3,
    'all three places that ask use that one rule (board, picker, team route)');

  // The funnel has to answer "where did it stop", so a step carries the step
  // above it and the rate between them. Counts alone are the flattering version.
  ok(/funnelSteps/.test(worker), 'the board answers with the funnel');
  ok(/rate: i === 0 \? null/.test(worker), 'and each step carries its conversion rate');

  // A pipeline of Rs 0 because a setting was blank is a number nobody believes.
  ok(/bookedRate\.kwp > 0 \? Math\.round/.test(worker),
    'with no rate in settings, the order book sets it rather than zero');

  // Two tabs. "Who sold what" is read while looking at the month, so it belongs
  // on the dashboard; a third tab loses the month the moment you open it.
  const app = readFileSync('public/app.js', 'utf8');
  // Three tabs, and no more. The desk has three jobs; the enquiry list is the
  // whole book and opens from the head, so it is not a fourth tab that makes the
  // page look like a toolbar.
  ok(/key: 'board', label: 'Overview'/.test(app), 'the sales page opens on the overview');
  ok(/key: 'pipeline', label: 'Pipeline'/.test(app), 'the pipeline has its own tab, because a board needs width');
  ok(/key: 'members', label: 'Members'/.test(app), 'and Members is the third, which is the tab the shop asked for');
  // The enquiry list is the desk's main screen, so it is a tab. It used to hang
  // off "All enquiries" in the head, which is where a page puts a shortcut to
  // something else - and the one list a rep works all day read as a side door.
  ok(/key: 'desk', label: 'Enquiries'/.test(app), 'and Enquiries is a tab of its own, not a button in the corner');
  ok(!/class="dash-all"/.test(app), 'the head no longer carries a second way in');
  ok(/function dashMembersPage\(D\)/.test(app), 'and it is a page of its own, not the dashboard again');
  // The four tiles at the top of the desk, and the rule behind their captions.
  // The foot of a tile says what the number means, never what it is worth twice
  // and never what the rep failed to do - "nobody is going to ring them" was a
  // reproach dressed as a caption, and untrue: the customer may have been rung
  // that morning.
  for (const label of ['Open enquiries', 'Converted', 'Follow-ups due', 'Win rate']) {
    ok(app.includes(`kpiTile('${label}'`), `the desk has a "${label}" tile`);
  }
  ok(/!fn\.inPlay \? 'no open enquiries at present'/.test(app)
    && /fn\.inPlayAmount \? `\$\{inrShort\(fn\.inPlayAmount\)\} in open value` : 'value not quoted yet'/.test(app),
    'the open tile says what the value is, or says there is nothing open, or says nobody has priced it');
  ok(/no enquiries converted yet/.test(app), 'and a quiet month is described, not counted at zero again');
  ok(/nothing due today/.test(app), 'and the follow-up tile says what is true when nothing is due');
  ok(!/nobody is going to ring them/.test(app), 'the caption that told the rep off is gone');
  ok(!/'In play', fn\.inPlay/.test(app), 'and the poker table is not deciding names any more');
  ok(/\{ key: 'open', label: 'Open'/.test(app) && /label: 'All enquiries'/.test(app),
    'and the list says Open and All enquiries, the same words as the tiles');
  ok(!/'No date'/.test(app), 'and nothing is left asking "date of what"');
  ok(/fn\.decided \? `from \$\{fn\.decided\} closed enquir/.test(app),
    'the win rate says how many closed enquiries it was counted from');

  // The new-enquiry sheet: two rows of four, and the alignment is the layout's
  // job rather than the window's. It used to be one `auto-fit` grid, so the row
  // breaks fell wherever the viewport was wide and the second row sat lower than
  // the first - the boxes looked like they were drifting.
  ok(/function leadRow\(fields\)/.test(app), 'the sheet is laid out in rows');
  const sheetCss = readFileSync('public/styles.css', 'utf8');
  ok(/\.lead-row \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/.test(sheetCss),
    'four columns, named once, not auto-fit');
  ok(!/\.lead-edit \{\s*display: grid; gap: 12px; padding: 14px 16px 18px;/.test(sheetCss),
    'and the old auto-fit block that let the rows drift is gone');
  ok(/grid-template-rows: auto auto minmax\(15px, auto\)/.test(sheetCss),
    'every field reserves its hint line, so a field without one does not step up');

  // The phone box: +91 belongs to the field, not to the number.
  ok(/function leadPhoneField\(/.test(app), 'the phone is its own field, with the code on it');
  ok(/class="phone-code" aria-hidden="true">\+91</.test(app), 'and the code is drawn as +91');
  ok(/data-lead-field="\$\{esc\(name\)\}" type="tel" inputmode="numeric"/.test(app),
    'with a numeric keypad on a phone');
  ok(/\^91\(\?=\\d\{10\}\$\)/.test(app), 'and a pasted +91 is stripped before it is saved');

  // Every way out of the enquiry panel. The sheet had only a "Close" in the far
  // right corner, and choosing a tab left the panel on screen - so the tab did
  // nothing anybody could see and the shop reported being stuck on the form with
  // no way back to the list.
  ok((app.match(/lead-back/g) || []).length >= 3, 'a Back button sits on the sheet and on an open enquiry');
  ok(/class="eq-x lead-back" data-act="lead-close"/.test(app),
    'and the sheet has one close that asks before it drops a draft');
  ok(/Choosing a tab is leaving\s+\/\/ a tab is leaving the panel/.test(app.replace(/\n/g, '\n'))
    || (/An open enquiry is a panel over this page/.test(app)
      && /S\.lead = \{ id: null, row: null, touches: \[\], loading: false, error: '', form: null \};[\s\S]{0,40}render\(\);\n    \/\/ Enquiries is a request/.test(app)),
    'and a tab press puts the panel away, so the tab visibly does something');
  ok(/if \(S\.view !== 'sales'\) S\.lead = \{ id: null/.test(app),
    'and walking off to another screen in the sidebar closes it too');

  ok(/function dashMember\(D\)/.test(app), 'with a person opened into their file');
  ok(!/key: 'team', label: 'Team'/.test(app), 'and there is no Team tab to lose the month in');
  ok(/function dashPeople\(D\)/.test(app), 'the team is also a strip on the dashboard, one row each');
  ok(/\bsc-person-dot\b/.test(readFileSync('public/app.js', 'utf8')), 'a row is a dot, a name, a bar and a number');
  ok(/function dashFunnel\(fn\)/.test(app), 'the funnel is drawn on the pipeline page');
  ok(/function dashMonth\(D\)/.test(app), 'the month is drawn as a calendar');
  ok(!/function dashYear\(D\)/.test(app), 'and the year-long bar chart is gone: nobody opens a dashboard to ask about March');
  // The period is one choice, so it is one control. Seven chips across the top
  // spent the width of the page listing ways to look at the month.
  ok(/function dashControls\(D\)/.test(app) && /class="sc-select" data-act="dash-period-pick"/.test(app),
    'the period is a dropdown, not a row of chips');
  ok(!/class="sc-chip\$\{[^}]*dash-period/.test(app), 'and the chips are gone from the dashboard');
  ok(/document\.addEventListener\('change'/.test(app), 'which is wired to change, because a select does not click');
  // The enquiry list is where the work happens, so it has to be reachable from
  // the page that replaced its tab - and reachable means loaded, not a repaint
  // that shows an empty table.
  ok(/tab === 'desk' \? viewSales\(\)/.test(app), 'the list the head button opens is actually the list');
  ok(/D\.tab === 'desk' \? D\.tab : 'board'/.test(app), 'opening it is a valid place to be, not an unknown tab');
  ok(/'sales-open': \(\) => \{[\s\S]{0,260}loadSales\(\);/.test(app),
    'and opening it loads the enquiries rather than an empty table');
  ok(/data-act="lead-new"/.test(app) && /dash-new/.test(app), 'a new enquiry is one click from the overview');
  // Every icon the tiles name exists. Three were named and never drawn.
  const icons = (app.slice(app.indexOf('const ICONS = {'), app.indexOf('const icon =')));
  for (const name of ['layers', 'target', 'trend', 'check']) {
    ok(new RegExp('\\n  ' + name + ':').test(icons), 'the ' + name + ' icon is drawn, not an empty box');
  }
  ok(/data-act="dash-apply"/.test(app) && /id="dashFrom"/.test(app),
    'and custom dates still have their own two fields');
  ok(/\.sc-picker \{[^}]*border-radius/.test(readFileSync('public/styles.css', 'utf8')),
    'the picker is a control, drawn on the page rather than floating');
  // The month and the year are chosen inside the calendar, so the row above the
  // page is gone: the control belongs to the thing it changes.
  ok(/data-act="dash-cal-month"/.test(app) && /data-act="dash-cal-year"/.test(app),
    'the month and the year are chosen on the calendar itself');
  ok(/calendars:/.test(worker), 'and the board sends a year of month grids, so stepping back does not reload');
  ok(/lastBookedDay/.test(app), 'a month opens on a day that has something on it');
  ok(/\.sc-month \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(readFileSync('public/styles.css', 'utf8')),
    'the month and the day share the row, on the page\'s one split');
  ok(/\.sc-cal-day \{[^}]*height: 34px/.test(readFileSync('public/styles.css', 'utf8')),
    'and a day is a comfortable square, the size the reference asks for');

  // The Design question, on the import card. It was on the form only, so a
  // sheet of orders arrived with nobody's name on Design and every drawing sat
  // in the pool - the ghost the shop kept reporting.
  ok(/function importDesignCard\(\)/.test(app), 'the import asks whether the design is already done');
  ok(/name="imp_design_ready" value="yes"/.test(app), 'with Yes as a real answer, not a note');
  ok(/function stampDesign\(rows, answer, people\)/.test(app),
    'and the answer is written on every row before the batch is posted');
  ok(/askFieldsHtml\(guess, missing, 'table'\) \+ missingPrices \+ importedValuesHtml\(importQuantitiesHtml/.test(app) && /param.key === 'sales_owner'.*importDesignCard/.test(app), 'the design question sits just after sales owner in the review');
  ok(/\.imp-design \{[^}]*border-radius/.test(readFileSync('public/styles.css', 'utf8')),
    'the card is drawn, not a bare select in a row of fields');

  // The server side of that answer: an imported "no" has to be real Design work,
  // and the people whose department it is have to hear about it.
  ok(/waiting\.push\(\{ id, customer \}\)[\s\S]{0,400}tellDesignFloor/.test(worker)
    || /tellDesignFloor\(c, waiting, u\)/.test(worker),
    'the Design floor is told once for the whole batch');
  ok(/const inDept = String\(p\.dept \|\| ''\) === 'Design'/.test(worker),
    'and a designer in the Design department is told even without a per-person capability');
  ok(/SELECT actual_date FROM order_stages WHERE order_id = \? AND stage = 'des'[\s\S]{0,200}assignStage\(db, id, 'des'/.test(worker),
    'an order that opens always has its Design row, so the step is work and not a ghost');

  // The pipeline is the part of a CRM that is actually worked. It has to be on
  // the board, not behind a tab, and a card has to say what to do next.
  ok(/function dashPipeline\(D\)/.test(app), 'the pipeline board is drawn on the dashboard');
  ok(/function dashForecast\(D\)/.test(app), 'and so is what the period will close at');
  ok(/nextActionFor/.test(worker), 'every card carries its next action from the server');
  ok(/stageOdds/.test(worker), 'the forecast is weighted by rates, not by a constant');
  ok(/stageDwell/.test(worker), 'and the board knows how long a stage usually takes here');

  // One person's file, and the two lists that explain the month.
  ok(/function dashQuality\(D\)/.test(app), 'the dashboard says why deals were lost and which channel pays');
  ok(/const file = \(d\.members \|\| \[\]\)\.find/.test(app), 'a member sheet is keyed on the account, not the name');
  ok(/sc-file-stage/.test(app), 'and a rep with enquiries and no order still gets a file worth opening');
  ok(/members: memberFiles/.test(worker), 'the board answers with each person\'s own funnel');
  ok(/sourceQuality:/.test(worker), 'and with what each channel actually converted');
  ok(/losses:/.test(worker), 'and with what the losses were worth, by reason');
  // A person with enquiries but no order must still be clickable on the board.
  ok(/const ownerSeen = new Set/.test(worker), 'a rep with enquiries but no order still has a line to click');

  // The design rules are a file, and the screen is checked against them rather
  // than against a memory of what it looked like. The rules that are mechanical
  // are checked here; the rest are looked at.
  const css = readFileSync('public/styles.css', 'utf8');
  ok(/docs\/sales-design-system\.md/.test(readFileSync('docs/sales-design-system.md', 'utf8')) === false,
    'the rules file describes itself rather than pointing at itself');
  ok(/\.sc-page\s*\{/.test(css) && /\.sc-tile\s*\{/.test(css), 'the sales screen has its own stylesheet block');
  ok(/font-size: 31px/.test(css), 'a figure is 31px, the reference size');
  // The four tiles are coloured by role, and the colour is a token pair that
  // the theme swaps - a tile that is gold in the morning and grey in the dark
  // is worse than no colour at all.
  ok(['gold', 'blue', 'violet', 'green'].every((t) => new RegExp('\\.sc-tile\\.' + t + ' \\{').test(css)),
    'each of the four tiles has its own tone, declared as a class');
  ok(/--t-blue:[^;]+;[\s\S]*--t-violet:[^;]+;/.test(css) && /html\[data-theme="light"\][\s\S]*--t-blue:/.test(css),
    'and the tones are theme tokens, so they survive the light and dark switch');
  ok(/\.sc-tile::before[^{]*\{[^}]*background: var\(--tone/.test(css),
    'a tile announces its colour on its top edge, not only in its icon');
  ok(/\.sc-card-head h2 \{[^}]*font-size: 15px/.test(css), 'a card title is 15px');
  ok(!/\.sc-[a-z-]+[^{]*\{[^}]*font-size: (8|9|10)px/.test(css),
    'and nothing on this screen is set below 11px - small grey text is what made it unreadable');
  ok(!/preserveAspectRatio="none"/.test(app), 'the chart keeps its shape instead of stretching to the card');
  // The calendar is a real month, not a list of the busy days: every square
  // opens, and an empty one says so rather than sitting inert.
  ok(/function dashMonth\(D\)/.test(app), 'and it is drawn as a month of squares');
  ok(/data-act="dash-day"/.test(app) && !/data-act="dash-day"[^>]*disabled/.test(app),
    'and every day of it can be pressed, including the empty ones');
  ok(/'dash-day': \(el\) =>/.test(app) && /day: /.test(app), 'a day press is handled and remembered');
  ok(/\.sc-cal-day\.l4 \{[^}]*var\(--accent\)/.test(css), 'a busy day is filled, so the month reads as a shape');
  // The day sits beside the month, not under it: the calendar answers "which
  // day" in a glance, and what happened on it is the part that gets read.
  ok(/\.sc-month \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(readFileSync('public/styles.css', 'utf8')),
    'the month on the left and the day beside it');
  ok(/function dashDay\(d, date, month\)/.test(app) && /sc-day-row/.test(app), 'and the day lists what happened, row by row');

  // ---- the overview, as its own page: a chart, a ring, a calendar, a person
  // A trend chart with more than one bar per column: one colour per series, so
  // "booked" and "arrived" can be compared inside a single day.
  ok(/function dashTrend\(D\)/.test(app), 'the overview draws a trend chart');
  ok(/class="tr-bar won"/.test(app) && /class="tr-bar open"/.test(app),
    'with a bar for what was booked and a bar for what came in, side by side');
  ok(/data-act="dash-trend-bar"/.test(app), 'and every column is a day or a month that opens');
  ok(/\.tr-bar\.won \{[^}]*var\(--ok\)/.test(readFileSync('public/styles.css', 'utf8'))
    && /\.tr-bar\.open \{[^}]*var\(--t-blue\)/.test(readFileSync('public/styles.css', 'utf8')),
    'each series its own colour, so the three bars read apart');
  ok(/data-act="dash-period-pick"/.test(app) && /PERIOD_CHOICES/.test(app),
    'and the grain is chosen from a picker, not a row of chips');
  ok(/grain, bars:/.test(worker) && /segments: \(\(\) =>/.test(worker) && /const dayEvents:/.test(worker),
    'the board sends the trend, the ring and the day events in one call');

  // The ring: the month's money against its target, with the value in the
  // middle - the shape the reference shows.
  ok(/function dashRing\(D\)/.test(app), 'and a ring for the target');
  ok(/class="rg-arc/.test(app) && /class="rg-mid"/.test(app),
    'drawn as arcs with the covered percentage in the middle');
  ok(/\.rg-arc\.booked \{[^}]*var\(--ok\)/.test(readFileSync('public/styles.css', 'utf8')),
    'the booked arc is green, the pipeline blue and the gap the warm tint, so the ring is not one colour');
  ok(/segments:/.test(worker) && /covered/.test(worker),
    'the arcs are measured against the target, so a full ring is a met target');

  // The day beside the calendar is a timeline, with its own footer line.
  ok(/class="sc-tl-row/.test(app) && /class="sc-tl-time"/.test(app),
    'the day is a timeline with a time against each event');
  ok(/class="sc-day-foot"/.test(readFileSync('public/app.js', 'utf8')),
    'and the day card closes with its own line, like the reference');

  // The month's number is set on the screen that is held to it, by the people
  // who work it. It used to say an admin sets it in Settings, which sent a rep
  // to a page they cannot open to do their own job.
  ok(/data-act="dash-target"/.test(app), 'the ring carries its own Set target button');
  ok(/\[data-target-amount\]/.test(app) && /\[data-target-month\]/.test(app),
    'and it opens a sheet with the month and the amount, not a trip to Settings');
  ok(/\/api\/sales\/target/.test(app), 'saving it posts the target the desk reads');
  ok(!/An admin sets it in Settings/.test(app), 'and nothing tells a rep to ask an admin for their own number');
  ok(/caps\.lead \|\| caps\.page_sales/.test(worker),
    'the desk that works the page may set the shop target; a person\'s own stays with management');

  // The tab bar and the page under it were 12px apart with the tabs sitting on
  // the first card. They are two things, so they get room.
  ok(/\.dash-body \{[^}]*margin-top: 26px/.test(readFileSync('public/styles.css', 'utf8')),
    'the tabs and the cards under them have room between them');
  ok(/\.sc-tiles \{[^}]*gap: 18px/.test(readFileSync('public/styles.css', 'utf8')),
    'and the tiles are not touching each other');

  // A page of pairs only looks like a page if the seams line up. Every row was
  // breaking at a different percentage (62, 47, 50), so no two card edges met
  // down the page. One split, one gutter, row and column alike.
  ok(/\.sc-two \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(readFileSync('public/styles.css', 'utf8')),
    'every pair on the page breaks on the same line, so the card edges are vertical');
  ok(/\.sc-page \{[^}]*gap: 18px/.test(readFileSync('public/styles.css', 'utf8')),
    'and the rows are as far apart as the columns');

  // The strip under the day is the desk, not a department list. The owner of the
  // shop sits in Admin, so a strip built only from "dept = Sales" left him off
  // the page while his own file was still readable: two names on the morning
  // screen, three on the team list, and a person with four records that could
  // not be opened from where the day is read.
  ok(/salesTeamRows\(salesAccounts, memberFiles, owners\)/.test(worker),
    'the strip uses the same owner totals as the period');
  ok(/m\.open \|\| m\.won/.test(readFileSync('src/analytics.ts', 'utf8')),
    'an idle admin without an order or enquiry is not added');

  // ---- A card nobody can act on ----
  //
  // The board, the call list and the desk row all showed the owner as a UUID:
  // `owner_name` is written by whoever raised the enquiry, and an import writes
  // the sub there. Every one of those screens is read at a glance.
  ok(/const named = \(sub: unknown, raw: unknown\)/.test(worker),
    'the owner of an enquiry is resolved to a name before it is shown');
  ok(/isId = \/\^\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-/.test(worker),
    'and an id is never printed where a name belongs');
  // The screens read `owner_name`, which the server now resolves before it is
  // sent - so the fix is on the wire, not in each row. `owner_label` is what a
  // row falls back to when there is nobody at all.
  ok(/owner_name: named\(r\.owner_sub, r\.owner_name\)/.test(worker),
    'every enquiry leaves the server with a name in owner_name');
  ok(/owner_label/.test(worker), 'and with a label that says Unassigned when there is nobody');

  // ---- Dates as a person says them ----
  ok(/export function spokenDay/.test(readFileSync('src/sales.ts', 'utf8')),
    'a date is written the way a person says it, not as 2026-12-21');
  ok(/Chase on \$\{Number\(d\[3\]\)\} \$\{month\}/.test(readFileSync('src/analytics.ts', 'utf8')),
    'and the pipeline card says the same thing');

  // ---- Needs attention: the four questions, on the row ----
  //
  // "Sahyadri is late" is a fact somebody already knew. The questions asked out
  // loud are: which order, stuck at which step, whose name is on that step, and
  // how long has it been quiet. All four are already in the snapshot - the plan
  // says which step is current, `asg` says whose it is, and the audit trail says
  // when anybody last touched it - so the card can answer them without a click.
  ok(/lastActivityByOrder/.test(db) && /MAX\(e\.at\) FROM events/.test(db),
    'the audit trail says when each order last had anything happen to it');
  ok(/lastActivityByOrder\(db\)/.test(worker),
    'and the board reads it once for the whole book, not once per order');
  ok(/step: step\.label/.test(db) && /stepNo: step\.no/.test(db),
    'a late order names the step it is stuck on, not just the department');
  ok(/onStepName/.test(db), 'and the person whose name is on that step');
  ok(/unassigned: !\(onStep && onStep\.sub\)/.test(db),
    'a step with nobody on it is its own finding, not a blank');
  ok(/quietDays/.test(db) && /quietOlder/.test(db),
    'and how many days it has sat untouched');
  ok(/attentionSummary/.test(db) && /worstDays/.test(db),
    'the card head is what the list adds up to: late, slipping, quiet, tonnage');
  ok(/function attentionRow\(a\)/.test(app) && /data-act="open-order"/.test(app),
    'each row still opens the whole record');
  ok(/'attn-more'/.test(app), 'six rows by default, the rest on request');
  // `26 Dec 26` in a narrow column prints the day and the year as the same
  // number. The app-wide `fmt` keeps `07 Nov 26` - a tested convention - and the
  // narrow column gets its own.
  ok(/function fmtDay\(d\)/.test(app), 'a narrow column gets a date without the year');
  ok(/\$\{fmtDay\(a\.forecast\)\}/.test(app), 'and the attention row uses it');

  // ---- A feed that delivers to nobody ----
  //
  // The connections were already there: IndiaMART, website, WhatsApp, phone,
  // and a webhook that turns a delivery into an enquiry. What was missing is the
  // step after it. A lead created with `owner_sub = null` appears on every desk
  // and is rung by none - and nothing on the row said which machine it came from,
  // so "IndiaMART at 9am" and "a rep typed it after a walk-in" read the same.
  const intake = readFileSync('src/intake.ts', 'utf8');
  ok(/owner_sub/.test(worker) && /owner_name: defaultOwner/.test(worker),
    'a feed stamps its owner on what it delivers, so the enquiry is somebody\'s');
  ok(/data-conn-owner/.test(app), 'and the connection card says who that is');
  ok(/'conn-owner'/.test(app), 'with the choice saved on the pick, not on a Save button');
  // A <select> fires change, never click. Wiring it in the click delegate is the
  // bug that leaves a dropdown looking saved and saving nothing.
  ok(app.includes('const feedOwner = ev.target') && app.includes('[data-conn-owner]'),
    'and the dropdown is read in the change delegate, where a select actually fires');
  ok(/channel_label/.test(worker), 'an enquiry carries the machine it arrived from, in words');
  ok(/function channelLabel\(channel: string, source: string\)/.test(worker),
    'falling back to the shop\'s own source for one typed by hand');
  ok(/class="src-chip"/.test(app), 'and the desk row shows it, so a queue and a walk-in look different');
  ok(/CONNECTOR|CHANNELS/.test(intake) || /export const CHANNELS/.test(intake),
    'the vendor list stays in one file, not scattered through the routes');

  // A person, named, for the day the page opened.
  ok(/function dashStar\(D\)/.test(app) && /dayStar/.test(worker),
    'one person is named for the day, so the page congratulates somebody');
  ok(/const chosen = S\.dash\.day \|\| today;/.test(app), 'which opens on today, so the page is never a blank panel');
  // A person's file is a kundali, not a row of names: their numbers, what they
  // are carrying, what they have closed, and their last twelve months.
  ok(/function dashMember\(D\)/.test(app) && /sc-file-kpis/.test(app), 'a member opens into their own numbers');
  ok(/sc-file-stage/.test(app) && /What they are carrying/.test(app), 'with the stage their book is sitting in');
  ok(/sc-file-pill/.test(app) && /What they booked/.test(app), 'and what they actually booked, order by order');
  ok(/membersChart/.test(worker), 'the board sends each person their own last twelve months');
  ok(/\.sc-file-months/.test(css), 'which is drawn small inside their card');
  // The dashboard has to agree with itself: the chart switches to kWp on a
  // chip, so the tile above it must switch too, or the page shows two answers.
  ok(/const booked = measureOf\(t, measure\)/.test(app) && /measureText\(booked, measure\)/.test(app),
    'the booked tile follows the measure the chart is showing');
  ok(/measure === 'orders' \? 'Orders booked'/.test(app),
    'and it is named the same way the board names that measure');
  // A bar needs something to be a bar of. The pipeline is future work, not a
  // slice of this month's target, so it gets a number and no bar.
  ok(/of: 0, money: true, note: 'not part of the target'/.test(app),
    'the pipeline is not drawn as a fraction of a target it is not part of');


  // One accent, and the semantic three. A raw hex in a block means the tokens
  // were bypassed, which is how the last build ended up with six blues.
  // Later blocks include unrelated sign-in and reset styles. Stop at the first
  // non-sales section, and separately include the enquiry sheet and TDS queue.
  const salesCss = [
    css.slice(css.indexOf('New enquiry sheet'), css.indexOf('Sales & CRM - the screen')),
    css.slice(css.indexOf('Sales & CRM - the screen'), css.indexOf('Quantity is entered in either unit')),
    css.slice(css.indexOf('Sales > TDS Approvals:'), css.indexOf('The first reset step')),
  ].join('\n');
  ok(salesCss.length > 4000, 'and the screen block is one block, so it can be read against the rules');
  ok(!/#[0-9a-f]{3,6}\b/i.test(salesCss.replace(/--s-[a-z]+:[^;]+;/g, '')),
    'and the screen uses the tokens, not its own hex colours');
}

// ---------------------------------------------------------------------------
console.log('\nthe pipeline: who to work, and what it is worth');
{
  const leads = [
    { id: 'a', no: 'LD-1', prospect: 'Kaveri Agro', stage: 'quoted', kwp: 90,
      follow_up_on: '2026-12-01', created_at: '2026-12-01', owner_name: 'Neha' },
    { id: 'b', no: 'LD-2', prospect: 'Godrej', stage: 'measured', kwp: 150,
      follow_up_on: null, last_touch_at: '2026-11-20' },
    { id: 'c', no: 'LD-3', prospect: 'Already won', stage: 'won', kwp: 10 },
    { id: 'd', no: 'LD-4', prospect: 'Lost one', stage: 'lost', kwp: 10 },
  ];
  const cards = A.pipelineCards(leads, '2026-12-11', { valueOf: (l) => (Number(l.kwp) || 0) * 1000 });
  eq(cards.length, 2, 'only open enquiries are on the board');
  eq(cards[0].prospect, 'Godrej', 'the enquiry with no date is worked first');
  eq(cards[0].chase, 'undated', 'and it is flagged as undated');
  eq(cards[0].daysIdle, 21, 'idle is measured from the last touch, not from creation');
  ok(cards[0].idle, '21 days of silence is idle');
  eq(cards[1].daysIdle, 10, 'the quoted one is idle from its own last touch');
  ok(/No follow-up date/.test(A.nextActionFor(cards[0], null)), 'a card with no date says so, in words');
  ok(/Ring today/.test(A.nextActionFor(cards[1], null)), 'a passed date is the first thing said');
  ok(/nothing since/.test(A.nextActionFor({ ...cards[1], chase: 'ahead', overdue: 0 }, null)),
    'a quote that went quiet gets the quote line');

  // Odds: a shop with no wins yet must not forecast zero.
  const odds = A.stageOdds(
    [{ key: 'new', reached: 10 }, { key: 'contacted', reached: 8 }, { key: 'quoted', reached: 4 }, { key: 'won', reached: 0 }], 0);
  ok(odds.every((o) => o.rate > 0), 'no closed deals does not price the pipeline at nothing');
  ok(odds[0].rate < odds[2].rate, 'and a later stage is still worth more than an earlier one');
  ok(odds.filter((o) => o.key !== 'won').every((o) => o.assumed), 'thin evidence is labelled as assumed, not history');
  const good = A.stageOdds([{ key: 'quoted', reached: 40 }], 20);
  eq(Math.round(good[0].rate * 100), 50, 'with real history the rate is the shop\'s own');
  ok(!good[0].assumed, 'and it is presented as history');

  // Dwell: an average needs enough moves behind it.
  const threes = [
    { lead_id: 'a', at: '2026-01-01 10:00', kind: 'created', stage: 'new' },
    { lead_id: 'a', at: '2026-01-05 10:00', kind: 'stage', stage: 'contacted' },
    { lead_id: 'b', at: '2026-01-01 10:00', kind: 'created', stage: 'new' },
    { lead_id: 'b', at: '2026-01-04 10:00', kind: 'stage', stage: 'contacted' },
    { lead_id: 'c', at: '2026-01-01 10:00', kind: 'created', stage: 'new' },
    { lead_id: 'c', at: '2026-01-06 10:00', kind: 'stage', stage: 'contacted' },
  ];
  eq(A.stageDwell(threes)['new'], 4, 'the usual time in a stage is the average of its moves');
  eq(A.stageDwell(threes)['contacted'], undefined, 'a stage with no moves has no average');
  eq(A.stageDwell(threes.slice(0, 2))['new'], null, 'and one sample is not an average');
}

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
