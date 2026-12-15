/**
 * When the briefing actually arrives, and what it says to somebody the app has
 * no department for.
 *
 * Two bugs, both reported from a real inbox:
 *
 *  1. "9:00 set hai par mail 9:30 pe aata hai". The cron was hourly on UTC, so
 *     every tick landed on :30 in India and the earliest tick that satisfied
 *     "local hour >= 9" was 09:30. The fix is a five-minute cron and a due test
 *     on minutes, within a half-hour window so one missing tick does not cost a
 *     person the day.
 *
 *  2. "· your department" with nothing after the dot, and "Nothing open in ."
 *     under it. A user row with no department qualified for neither the
 *     department board nor the company board, so the mail printed an empty
 *     heading over an empty table. No department now means the whole plant.
 *
 * Both are pure functions, so this runs them directly rather than through a
 * Worker: exact minutes are checked against a fixed clock, not against how fast
 * the machine happens to be.
 */
import { build } from 'esbuild';

async function load(entry, exported) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
  });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  return mod[exported];
}

const digestIsDue = await load('src/plan.ts', 'digestIsDue');
const digestOffReason = await load('src/plan.ts', 'digestOffReason');
const buildDigest = await load('src/mail.ts', 'buildDigest');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); fails.push(label); }
};

/* ── 1. the minute that is set is the minute it arrives ───────────────── */

const at = (iso, digestAt = '09:00') => {
  const settings = { notify: { digestAt, tz: 'Asia/Kolkata' } };
  const r = digestIsDue(settings, new Date(iso));
  return { ...r, label: `${String(r.hour).padStart(2, '0')}:${String(r.minute).padStart(2, '0')} IST` };
};

console.log('\na 09:00 setting sends at 09:00 in Kolkata, not at the next UTC tick');
// 03:30 UTC is 09:00 IST - the exact minute somebody typed in Settings.
ok(at('2026-11-24T03:30:00Z').due === true, '09:00 is due', at('2026-11-24T03:30:00Z').label);
ok(at('2026-11-24T03:29:00Z').due === false, '08:59 is not', at('2026-11-24T03:29:00Z').label);
ok(at('2026-11-24T03:34:00Z').due === true, '09:04 still is - a cron may tick late');
ok(at('2026-11-24T04:30:00Z').due === false, '10:30 is not (the old hourly grid)', at('2026-11-24T04:30:00Z').label);

console.log('\nthe window is half an hour, so one missed tick is survivable');
ok(at('2026-11-24T03:59:00Z').due === true, '09:29 is inside the window');
ok(at('2026-11-24T04:00:00Z').due === false, '09:30 is not: it is somebody else’s minute');

console.log('\nany minute in the picker is reachable');
ok(at('2026-11-24T03:50:00Z', '09:20').due === true, '09:20 sends at 09:20');
ok(at('2026-11-24T03:49:00Z', '09:20').due === false, 'and 09:19 does not');
ok(at('2026-11-24T03:35:00Z', '13:00').due === false, 'a 13:00 setting is quiet in the morning');
ok(at('2026-11-24T07:30:00Z', '13:00').due === true, 'and speaks at 13:00');

console.log('\na blank or broken setting means 09:00, never midnight');
// Number('') is 0 - the old slice-based parse sent the whole plant mail at
// 00:00 the moment somebody cleared the field.
ok(at('2026-11-24T03:30:00Z', '').due === true, 'blank falls back to 09:00');
ok(at('2026-11-23T18:30:00Z', '').due === false, 'so midnight is quiet', at('2026-11-23T18:30:00Z', '').label);
ok(at('2026-11-24T03:30:00Z', '9:00').due === true, '"9:00" and "09:00" are the same morning');
ok(at('2026-11-24T03:30:00Z', 'nonsense').due === true, 'and nonsense is 09:00 too');

/* ── 1b. the admin report's minute, and the line for the day ────────────── */

const { adminReportIsDue, noticeFor } = await (async () => {
  const out = await build({
    entryPoints: ['src/plan.ts'], bundle: true, write: false, format: 'esm',
    platform: 'neutral', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
})();

console.log('\nthe admin report has its own minute, and follows the briefing by default');
const adminAt = (iso, adminReportAt = '') => {
  const settings = { notify: { digestAt: '09:00', adminReportAt, tz: 'Asia/Kolkata' } };
  return adminReportIsDue(settings, new Date(iso)).due;
};
ok(adminAt('2026-11-24T03:30:00Z') === true, 'blank means the briefing minute (09:00)');
ok(adminAt('2026-11-24T03:30:00Z', '07:00') === false, 'a 07:00 report is not sent at 09:00');
ok(adminAt('2026-11-24T01:30:00Z', '07:00') === true, 'it is sent at 07:00');

console.log('\na notice rides the day it was written for, and the app line only Fridays');
const noticeSettings = (over = {}) => ({
  notify: {
    notices: [
      { id: 'n1', text: 'Stock count at 4pm', days: [1], on: true },
      { id: 'n2', text: 'Off line', days: [1, 2, 3, 4, 5, 6, 0], on: false },
    ],
    noticeAuto: false,
    ...over,
  },
});
ok(noticeFor(noticeSettings(), 1, '2026-11-23') === 'Stock count at 4pm', 'Monday gets the Monday line');
ok(noticeFor(noticeSettings(), 2, '2026-11-24') === '', 'Tuesday gets nothing');
ok(noticeFor(noticeSettings({ noticeAuto: true }), 2, '2026-11-24') === '', 'the app line stays quiet midweek');
ok(noticeFor(noticeSettings({ noticeAuto: true }), 5, '2026-11-27').length > 10, 'and speaks on a Friday');
ok(noticeFor(noticeSettings({ notices: [], noticeAuto: false }), 5, '2026-11-27') === '', 'off means off');
// the same day always picks the same line, so a retried tick cannot change it
ok(noticeFor(noticeSettings({ noticeAuto: true }), 5, '2026-11-27') === noticeFor(noticeSettings({ noticeAuto: true }), 5, '2026-11-27'),
  'and the same morning always reads the same');

/* ── 2. a person with no department gets the plant, not an empty heading ─ */

const settings = { notify: { leadership: ['owner', 'admin', 'manager'], fromName: 'ARS Solartech', digestOnlyWithWork: true, mailMute: [] } };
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
const users = [{ sub: 'u-ravi', name: 'Ravi Deshmukh', dept: 'Design', role: 'editor', email: 'ravi@ars.test', active: 1 }];
const person = (sub, name, dept, role) => ({ sub, name, dept, role, email: `${sub}@ars.test`, active: 1 });

const blank = person('u-blank', 'Rushikesh D', '', 'editor');
const mail = buildDigest(blank, [order], settings, [...users, blank], '2026-11-24');

console.log('\nsomebody with no department is mailed the plant, not an empty table');
ok(mail.html.includes('All departments'), 'the board is the whole plant');
ok(!/Nothing open in \./.test(mail.html), 'no "Nothing open in ."');
ok(!/· your department/.test(mail.html), 'and the header does not claim a department it does not have');
ok(/no department set - the whole plant/.test(mail.html), 'it says why it is showing everything');
ok(mail.summary.deptRows > 0, 'and the table has the order in it', String(mail.summary.deptRows));
ok(mail.hasWork === true, 'so the mail is not skipped as empty');
ok(!/Nothing on you/.test(mail.subject), 'the subject does not say "nothing on you" over rows', mail.subject);

console.log('\na person who does have a department is unaffected');
const design = person('u-priya', 'Priya Nair', 'Design', 'editor');
const designMail = buildDigest(design, [order], settings, [...users, design], '2026-11-24');
ok(/Design/.test(designMail.html) && !designMail.html.includes('All departments'), 'Design still gets Design');
ok(/your department/.test(designMail.html), 'with its own label');

console.log('\na Sunday and a declared holiday get no briefing');
{
  const base = { holidays: [], notify: { digestDays: [false, true, true, true, true, true, true], digestAt: '09:00' } };
  ok(digestOffReason(base, '2026-11-23') === '', 'a Monday is a briefing day', digestOffReason(base, '2026-11-23'));
  ok(/off on Sun/.test(digestOffReason(base, '2026-11-22')), 'a Sunday is off, by name');
  const hol = { ...base, holidays: ['2026-11-25'] };
  ok(/holiday/.test(digestOffReason(hol, '2026-11-25')),
    'and a declared holiday is off even though the weekday says open', digestOffReason(hol, '2026-11-25'));
  ok(digestOffReason(hol, '2026-11-26') === '', 'the day after is back on');
}

console.log(`\n${n} checks, ${fails.length} failed`);
if (fails.length) process.exit(1);
