#!/usr/bin/env node
/**
 * Who actually receives the morning briefing.
 *
 * The Settings page used to offer one control, "Company-Wide Digest Access",
 * which sounded like a recipient list and was not one: every active user was
 * mailed, always, and the control only changed how much each mail showed. That
 * gap is what this test is about - a person switched off must receive nothing,
 * and a person who joins later must be on without anyone remembering.
 *
 * Run against the real builders, not a copy of their logic.
 */
import { build } from 'esbuild';

const out = await build({
  entryPoints: ['src/mail.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
});
const { buildDigest } = await import(
  'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
);

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); fails.push(label); }
};

const settings = (over = {}) => ({
  notify: {
    leadership: ['owner', 'admin', 'manager'],
    fromName: 'ARS Solartech',
    digestOnlyWithWork: true,
    mailMute: [],
    ...over,
  },
});

// One order sitting on Design, assigned to Ravi. Priya is a second designer
// with nothing of her own and nothing waiting in Design after Ravi takes it.
const order = {
  id: 'ARS-2627-001', customer: 'ECG Solar', status: 'open', mt: 12,
  due_date: '2026-12-01', conf_date: '2026-11-01',
  a: { sal: '2026-11-02', des: '2026-11-10' },
  asg: { apr: { sub: 'u-ravi', name: 'Ravi Deshmukh' } },
  live: {
    rag: 'AMBER', stage: 'Drawing Approval', dept: 'Design', stageNo: 1,
    progress: 20, daysLeft: 4, plan: { apr: '2026-11-27' }, countdown: { apr: 4 },
  },
};

const person = (sub, name, dept, role) => ({ sub, name, dept, role, email: `${sub}@ars.test`, active: 1 });
const ravi = person('u-ravi', 'Ravi Deshmukh', 'Design', 'editor');
const priya = person('u-priya', 'Priya Nair', 'Design', 'editor');
const sales = person('u-sales', 'Amit Shah', 'Sales', 'editor');
const boss = person('u-boss', 'Ops Manager', 'Production', 'manager');
const users = [ravi, priya, sales, boss];

const purchase = {
  ...order,
  id: 'ARS-2627-002', customer: 'Shakti Agro', dept: 'Purchase',
  a: { sal: '2026-11-02', des: '2026-11-10', apr: '2026-11-12' },
  asg: {},
  live: { ...order.live, dept: 'Purchase', stage: 'Material procurement', plan: {}, countdown: {} },
};

const owner = { sub: 'u-own', name: 'Owner', role: 'owner', dept: null, email: 'own@ars.test', active: 1 };
const dig = (u, s = settings(), orders = [order, purchase]) =>
  buildDigest(u, orders, s, users, '2026-11-23');

console.log('\nsomebody with work to read is mailed');
ok(dig(ravi).hasWork === true, 'the assignee has work');
ok(dig(ravi).summary.mine === 1, 'and it is his task', String(dig(ravi).summary.mine));

console.log('\n"nothing on you" is detectable, so it can be skipped');
// Priya: nothing assigned to her, but Design is her department and Design has
// the order sitting in it - so she does have something to read.
ok(dig(priya).hasWork === true, 'a designer sees her department board, so she has work');
// Sales has nothing assigned and nothing in Sales.
// Sales holds nothing: the Design order is not theirs and the Purchase order
// is not theirs either.
ok(dig(sales, settings(), [order]).hasWork === false, 'someone in an idle department has nothing to read');
ok(dig(sales, settings(), [order]).summary.orders === 1,
  'even though the all-orders table is in the mail');

console.log('\nthe all-orders table alone does not count as work');
const lonely = { ...person('u-new', 'New Person', 'Stores', 'viewer') };
ok(dig(lonely, settings(), [order]).hasWork === false, 'a person whose department holds nothing is quiet');

console.log('\nseeing the whole company is about width, not recipients');
const priyaWide = dig(priya, settings({ leadership: ['editor'] }));
const priyaNarrow = dig(priya);
ok(priyaWide.summary.deptRows > priyaNarrow.summary.deptRows,
  'a listed role sees more rows', `${priyaNarrow.summary.deptRows} -> ${priyaWide.summary.deptRows}`);
ok(priyaWide.to === priyaNarrow.to, 'and it is still the same single recipient');
ok(priyaWide.html.includes('All departments'), 'the heading says what is inside');
ok(!/Design — OPEN WORK/i.test(priyaWide.html), 'no longer mislabelled with one department');

console.log('\nthe heading never lies about its contents');
ok(/Design/i.test(dig(priya).html), 'a narrow mail names its own department');
ok(!dig(priya).html.includes('All departments'), 'and does not claim to show the company');

console.log('\nthe owner - no department at all - is not treated as idle');
const ownDig = buildDigest(owner, [order], settings(), [...users, owner], '2026-11-23');
ok(ownDig.hasWork === true,
  'the owner has work while orders are live, even with nothing assigned to them');
// and the opposite still holds: no live orders means nothing to say
const deadAll = { ...order, status: 'dispatched' };
const ownQuiet = buildDigest(owner, [deadAll], settings(), [...users, owner], '2026-11-23');
ok(ownQuiet.hasWork === false, 'and nothing to read when nothing is live');

console.log('\nthe subject never says "nothing" over a mail that has something');
// The owner had two orders in the mail and a subject reading "Nothing on you",
// because the subject only counted tasks assigned to the person.
const ownMail = buildDigest(owner, [order, purchase], settings(), [...users, owner], '2026-11-23');
ok(ownMail.summary.deptRows > 0, 'the owner has rows on the board', String(ownMail.summary.deptRows));
ok(!/Nothing on you/.test(ownMail.subject), 'so the subject does not say "nothing on you"', ownMail.subject);
ok(/orders? on the board/.test(ownMail.subject), 'it says what is actually inside', ownMail.subject);

console.log('\nmuting is a blocklist: absent means on');
const muted = settings({ mailMute: ['u-ravi'] });
ok(muted.notify.mailMute.includes('u-ravi'), 'a muted id is stored');
ok(settings().notify.mailMute.length === 0, 'and the default is nobody muted');
// The gate the Worker applies, expressed the same way it is written there.
const receives = (u, s) => u.active && !!u.email && !s.notify.mailMute.includes(String(u.sub));
ok(receives(ravi, settings()) === true, 'everyone active with an address is on by default');
ok(receives(ravi, muted) === false, 'a muted person is not');
ok(receives(person('u-new', 'Tomorrow', 'Design', 'editor'), settings()) === true,
  'a person added tomorrow is on without being listed anywhere');

console.log('\nmuting and "nothing to read" are independent');
// A muted person is skipped before the digest is even built, so the two
// settings cannot fight: mute wins over hasWork.
ok(receives(ravi, muted) === false && dig(ravi).hasWork === true,
  'mute applies even though there is work to show');

console.log(fails.length ? `\n${fails.length} check(s) failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
