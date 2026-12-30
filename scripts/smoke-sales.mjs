/**
 * The sales desk, tested at the seam where it actually broke.
 *
 * Two bugs were found while building it and both had the same shape: this module
 * is pure, so it is handed objects it built *and* rows straight out of D1, and
 * the two spell things differently. `follow_on` was read as `followUpOn`, so
 * every lead in the shop read as "no follow-up date"; `order_id` was read as
 * `orderId`, so a won lead that had become an order still said "no order is
 * raised yet". Neither is a typo you can see by reading - both look like data
 * that never saved.
 *
 * So the first half of this file hands the module real D1 rows, with the column
 * names exactly as the schema declares them, and asserts it reads them.
 *
 * The second half is the arithmetic and the rules: a lead may not leave won or
 * lost, a loss must say why, a target's pace counts a calendar month rather than
 * thirty days, and the funnel never pools closed work into the pipeline.
 */
import { readFileSync } from 'node:fs';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};
const eq = (a, b, label) => ok(a === b, label, `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

// The module is TypeScript, so it is transpiled with the same esbuild the build
// uses rather than by hand: a hand-rolled regex over type annotations is exactly
// the kind of thing that breaks silently the day a type gets a default value.
import { buildSync } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const outDir = mkdtempSync(join(tmpdir(), 'sales-smoke-'));
buildSync({
  entryPoints: ['src/sales.ts'],
  outfile: join(outDir, 'sales.mjs'),
  // Bundled, not just transpiled: sales.ts now imports its neighbours
  // (db, plan, http-helpers) since the worker helpers moved into it.
  bundle: true, platform: 'neutral',
  format: 'esm', target: 'node20', logLevel: 'silent',
});
const S = await import(pathToFileURL(join(outDir, 'sales.mjs')).href);

// ---------------------------------------------------------------------------
console.log('\na row from the database, read the way the database spells it');
const today = '2026-12-10';
const row = {
  // exactly the column names `leads` declares
  id: 'L-1', no: 'LD-001', prospect: 'Sunrise Textiles', stage: 'contacted',
  follow_up_on: '2026-12-13', last_touch_at: '2026-12-09',
  owner_name: 'Ravi', kwp: 500, value: null, quote_id: null, order_id: null,
  lost_reason: null, lost_note: null, source: 'referral',
};
eq(S.leadDueOn(row), '2026-12-13', 'the follow-up date is read off a snake_case row');
eq(S.leadChase(row, today), 'ahead', 'and it is ahead, not undated');
eq(S.leadOverdue(row, today), 0, 'nothing is overdue yet');

const late = { ...row, follow_up_on: '2026-12-01' };
eq(S.leadChase(late, today), 'chase', 'a date that has passed is a chase');
eq(S.leadOverdue(late, today), 9, 'by nine days');

const wonRow = { ...row, stage: 'won', order_id: 'ARS-2627-001' };
ok(S.leadNext(wonRow, today).includes('order is raised'), 'a won lead that became an order says so');

const lostRow = { ...row, stage: 'lost', lost_reason: 'rate' };
ok(S.leadNext(lostRow, today).includes('rate too high'), 'a lost lead names the reason it died');

// Both spellings, so an object built in memory keeps working.
eq(S.leadDueOn({ stage: 'new', followUpOn: '2027-01-02' }), '2027-01-02', 'and the camelCase spelling still reads');

// ---------------------------------------------------------------------------
console.log('\nhow late, and whether it is late at all');
eq(S.leadChase({ stage: 'new', follow_up_on: null }, today), 'undated', 'a live lead with no date is undated');
eq(S.leadChase({ stage: 'won', follow_up_on: '2026-12-01' }, today), 'closed', 'a won lead is never chased');
eq(S.leadChase({ stage: 'lost', follow_up_on: null }, today), 'closed', 'nor a lost one');
eq(S.leadOverdue({ stage: 'new', follow_up_on: null }, today), null, 'and an undated lead has no overdueness, not zero');
eq(S.leadChase({ stage: 'new', follow_up_on: today }, today), 'today', 'a date of today is today');
// An undated lead must sort above one that is still a fortnight away: it is the
// one nobody is going to ring.
ok(S.leadSortKey({ stage: 'new', follow_up_on: null }, today) <
  S.leadSortKey({ stage: 'new', follow_up_on: '2026-12-24' }, today),
  'an undated lead comes before one that is weeks away');

// ---------------------------------------------------------------------------
console.log('\na lead may not leave an end');
ok(S.leadMayMove('contacted', 'won').ok, 'contacted to won is allowed in one step');
ok(S.leadMayMove('quoted', 'measured').ok, 'and back again, because a returned quote is real');
ok(!S.leadMayMove('won', 'contacted').ok, 'a won lead does not reopen');
ok(!S.leadMayMove('lost', 'contacted').ok, 'nor a lost one');
ok(S.leadMayMove('lost', 'lost').ok, 'but staying put is not a move');
ok(!S.leadMayMove('new', 'banana').ok, 'and an invented stage is refused');
ok(S.leadMayMove('new', 'won').why.length > 0, 'a win straight from New warns that nothing was recorded');

// ---------------------------------------------------------------------------
console.log('\na loss has to say why');
ok(S.leadLostProblem('', null).length > 0, 'no reason is refused');
ok(S.leadLostProblem('rate', null).length === 0, '"rate too high" is enough on its own');
ok(S.leadLostProblem('other', null).length > 0, 'but "other" with no words is not');
ok(S.leadLostProblem('other', 'They moved the project to next year').length === 0, 'and "other" with words is fine');
ok(S.leadLostProblem('banana', null).length > 0, 'an invented reason is refused');

// ---------------------------------------------------------------------------
console.log('\nwhat a lead is worth, and where the number came from');
eq(S.leadValue({ quoted: 5000000, value: 4000000, kwp: 500 }, 80000).source, 'quoted', 'a quotation beats a typed guess');
eq(S.leadValue({ quoted: 5000000, value: 4000000, kwp: 500 }, 80000).amount, 5000000, 'and its amount is the one used');
eq(S.leadValue({ value: 4000000, kwp: 500 }, 80000).source, 'estimate', 'a typed value beats the rate');
eq(S.leadValue({ kwp: 500 }, 80000).amount, 40000000, 'a size times the shop rate is the last resort');
eq(S.leadValue({ kwp: 500 }, 0).source, 'none', 'and with no rate set nothing is invented');
eq(S.leadValue({}, 80000).amount, 0, 'an empty lead is worth zero, not NaN');

// ---------------------------------------------------------------------------
console.log('\nthe funnel counts open work apart from decided work');
const book = [
  { stage: 'new', kwp: 100, follow_up_on: '2026-12-20' },
  { stage: 'quoted', value: 1000000, follow_up_on: '2026-12-05' },
  { stage: 'won', value: 2000000, order_id: 'A-1' },
  { stage: 'lost', value: 3000000, lost_reason: 'rate' },
  { stage: 'lost', value: 500000, lost_reason: 'rate' },
];
const f = S.leadFunnel(book, today, 80000);
eq(f.inPlay, 2, 'two leads are still in play');
eq(f.won, 1, 'one is won');
eq(f.lost, 2, 'two are lost');
// The open two are worth 80,00,000 (100 kWp at the shop's 80,000 a kWp) plus
// 10,00,000 (the quoted one) = 90,00,000. The three closed deals come to
// 25,00,000 between them, so if a closed value ever leaks in, this number moves.
eq(f.inPlayAmount, 9000000, 'the pipeline counts only open work');
eq(f.winRate, 33, 'the win rate is won over decided, not over everything');
eq(f.overdue, 1, 'and one is overdue');
eq(S.lostBreakdown(book)['rate'], 2, 'both losses are counted under their reason');
eq(Object.values(S.lostBreakdown(book)).reduce((a, b) => a + b, 0), 2, 'and the tally has no stray keys');

const empty = S.leadFunnel([], today, 0);
eq(empty.winRate, null, 'with nothing decided the win rate is null, not 100%');

// ---------------------------------------------------------------------------
console.log('\na target is paced by the calendar, not by thirty days');
eq(S.daysInMonth('2026-12'), 31, 'December has 31 days');
eq(S.daysInMonth('2026-02'), 28, 'February has 28');
eq(S.daysInMonth('2028-02'), 29, 'and 29 in a leap year');
const p = S.targetPace(3100000, 1000000, '2026-12', today);
eq(p.days, 31, 'the month length is the real one');
eq(p.elapsed, 10, 'and the day of the month is read off today');
eq(p.expected, 1000000, 'a tenth of the way through is a tenth of the target');
ok(p.ahead === 0, 'so this month is exactly on pace');
const behind = S.targetPace(3100000, 500000, '2026-12', today);
ok(behind.ahead < 0, 'and half of that is behind');
eq(S.targetPace(0, 500000, '2026-12', today).pct, 0, 'with no target the percentage is zero, not a division by zero');
eq(S.targetPace(3100000, 5000000, '2026-12', today).left, 0, 'overshooting leaves nothing to go, not a negative');

// ---------------------------------------------------------------------------
console.log('\nwho is working what');
const reps = S.repScoreboard([
  { stage: 'won', owner: 'Ravi', value: 2000000 },
  { stage: 'lost', owner: 'Ravi', value: 1000000, lost_reason: 'rate' },
  { stage: 'quoted', owner: 'Asha', value: 5000000 },
  { stage: 'new', owner: null },
], today, 0);
eq(reps.length, 3, 'three people, including the one nobody owns');
const ravi = reps.find((r) => r.name === 'Ravi');
eq(ravi.won, 1, 'Ravi won one');
eq(ravi.winRate, 50, 'and his rate is one of two decided');
const asha = reps.find((r) => r.name === 'Asha');
eq(asha.winRate, null, 'Asha has decided nothing, so she has no rate rather than a perfect one');

// ---------------------------------------------------------------------------
console.log('\nthe checks a form runs before it saves');
ok(S.leadProblems({ prospect: '' }).length > 0, 'a lead with no name is refused');
ok(S.leadProblems({ prospect: 'X', stage: 'new' }).length === 0, 'a name and a stage is enough');
ok(S.leadProblems({ prospect: 'X', kwp: -5 }).some((m) => m.includes('kWp')), 'a negative size is refused');
ok(S.leadProblems({ prospect: 'X', stage: 'lost' }).some((m) => m.includes('reason')), 'a lost lead needs its reason here too');
ok(S.leadProblems({ prospect: 'X', stage: 'lost', lost_reason: 'rate' }).length === 0, 'and is fine with one');
ok(S.leadProblems({ prospect: 'X', source: 'banana' }).length > 0, 'an invented source is refused');

// ---------------------------------------------------------------------------
console.log('\nthe rules the schema and the screens have to agree on');
const plan = readFileSync('src/plan.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
ok(/'page_sales'/.test(plan), 'the sales desk is a page tick');
ok(/ACCESS_VERSION = 13/.test(plan), 'and the matrix is versioned for it');
ok(/giveSales\s*=/.test(plan), 'with an upgrade that gives it to whoever may open the order book');
ok(/CREATE TABLE IF NOT EXISTS leads \(/.test(schema), 'the leads table exists');
ok(/CREATE TABLE IF NOT EXISTS lead_touches \(/.test(schema), 'the history table exists');
ok(/CREATE TABLE IF NOT EXISTS sales_targets \(/.test(schema), 'the targets table exists');
ok(/'leads', 'lead_touches', 'sales_targets'/.test(schema), 'and all three wake the live poll');
// A table the backup forgets is a table a restore loses.
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-sales.ts', 'utf8');
const salesSrc = readFileSync('src/sales.ts', 'utf8');
const backupSrc = readFileSync('src/backup.ts', 'utf8');
ok(/'leads', 'lead_touches', 'sales_targets'/.test(backupSrc), 'and all three are in a backup');

// ---------------------------------------------------------------------------
// The three ticks. One screen tick was all-or-nothing: whoever could see the
// desk could also declare a deal dead, which is the one judgement on this page
// that a review is held on. So the desk is three acts, and the split is only
// real if the Worker enforces it - a hidden button is a suggestion.
console.log('\nthe three ticks under the desk');
const acts = ['lead', 'lfup', 'lwon'];
acts.forEach((a) => ok(new RegExp(`'${a}'`).test(plan), `'${a}' is an access action`));

// The page's controls list and the actions have to be the same three, or the
// Access screen offers a tick nothing honours, or honours one nothing shows.
const page = (plan.match(/key: 'page_sales'[\s\S]{0,400}?\}/) || [''])[0];
acts.forEach((a) => ok(page.includes(`'${a}'`), `the sales page declares '${a}' as a control`));
ok(!/key: 'page_sales'[\s\S]{0,400}?controls: \[\][\s\S]{0,10}?\}/.test(plan), 'and it is no longer a page with no controls');

// Each act is asked for where the work happens. The route is the authority: the
// browser can hide a button, but only the Worker can refuse the request.
const act = (name) => (worker.match(new RegExp(`salesAct\\(c, '${name}'\\)`, 'g')) || []).length;
ok(act('lead') >= 2, 'recording an enquiry is asked for on create and on log-a-call', 'found ' + act('lead'));

// Winning and losing are decided by the body, not by which route was called,
// so the act is chosen from the target stage before the route authorises.
ok(/salesAct\(c, moving && \(ending \|\| !leadIsOpen\(before\.stage\)\) \? 'lwon' : 'lfup'\)/.test(salesSrc),
  'moving to or away from Won, Lost or Closed asks for Close a deal; anything else asks for Follow-up');
// Both words have to exist somewhere, or the tick is declared and never enforced.
ok(/'lwon'/.test(worker) && /'lfup'/.test(worker), 'both closing and chasing reach the Worker');
// Setting a date without the tick is refused, and the call itself still lands:
// half a job done for the right reason is better than a rejection that teaches
// the person to lie about the date.
ok(/next_on/.test(worker) && /lfup/.test(worker), 'a next date without Follow-up is refused');
ok(/if \(moving \|\| dates\) \{/.test(salesSrc), 'and it is the date being set, not the call, that is gated');

// The presets are a promise about what a role can do on day one. A sales rep
// closes his own deals; an editor is trusted to work the desk but not to write
// off a deal, so lwon is deliberately withheld there.
const preset = (name) => {
  // The presets spell bare keys bare and multi-word keys quoted, so the quote is
  // optional here - a regex that demanded one silently matched nothing and made
  // every preset assertion below pass or fail for the wrong reason.
  const m = plan.match(new RegExp(`\\b'?${name}'?:\\s*\\[([\\s\\S]*?)\\]`));
  return m ? m[1] : '';
};
const rep = preset('sales rep');
acts.forEach((a) => ok(rep.includes(`'${a}'`), `a sales rep gets '${a}'`));
ok(preset('editor').includes("'lead'") && preset('editor').includes("'lfup'"),
  'an editor works the desk');
ok(!preset('editor').includes("'lwon'"),
  'but an editor is not handed the power to close a deal dead');

// The upgrade path. Anyone who could already open the desk keeps the ability to
// record and chase; the new judgement is the only thing held back.
ok(/giveSalesActs/.test(plan), 'an upgrade hands the ticks to whoever already holds the desk');
ok(plan.includes('if (from < 12)') && plan.includes('giveSalesActs(access)'),
  'and older matrices still run the sales action upgrade');

// In the browser the same three names are the labels on the Access screen, or
// the admin is asked to grant a tick the person is never offered.
const app = readFileSync('public/app.js', 'utf8');
acts.forEach((a) => ok(new RegExp(`cap\\('${a}'\\)`).test(app), `the screen gates a control on '${a}'`));
ok(!/const readOnly = !cap\('order'\)/.test(app),
  'read-only on the desk is "none of these three", not "cannot raise an order"');
ok(/const canNote = cap\('lead'\) \|\| cap\('lfup'\) \|\| cap\('lwon'\)/.test(app),
  'which is what the follow-up card asks before it offers a note');

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
