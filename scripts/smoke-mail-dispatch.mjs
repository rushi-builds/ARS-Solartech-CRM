/**
 * The Email & AI Dispatch card, and the rules behind it.
 *
 * Two halves, because the failure modes are different:
 *
 *   UI  - the card renders every control the design has, and each control is
 *         bound to a setting that exists. A control with nothing behind it is
 *         the exact bug this whole project keeps fixing: a screen that looks
 *         finished and does nothing.
 *
 *   RULES - the Worker actually enforces what the card promises: the sender
 *         split, a Reply-To that is never empty, the daily ceiling, the
 *         weekday gate, and the master switch.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

console.log('the card renders every control, and every control has a setting');
const cardSrc = appJs.slice(appJs.indexOf('function mailDispatchCard'), appJs.indexOf('function viewSettings'));
for (const [needle, label] of [
  ['data-notify="email"', 'master switch'],
  ['data-notify="digestAt"', 'dispatch time'],
  ['data-notify="mailLimit"', 'daily mail limit'],
  ['data-digest-day=', 'dispatch days'],
  ['data-notify="digest"', 'briefing toggle'],
  ['data-notify="urgent"', 'alert toggle'],
  ['data-act="mail-preview"', 'preview button'],
  ['data-act="mail-test"', 'send test button'],
  ['data-act="mail-save"', 'save button'],
  ['data-act="mail-logs"', 'logs link'],
  ['data-act="mail-day"', 'day pills'],
] .map(([n]) => [n, n])) {
  ok(cardSrc.includes(needle), label);
}

console.log('\nevery setting the card writes is read by the Worker');
for (const key of ['mailLimit', 'digestDays', 'alertFromEmail', 'digestAt', 'digest', 'urgent', 'email']) {
  ok(worker.includes(`notify.${key}`) || worker.includes(`notify?.${key}`), `${key} is enforced server-side`);
}

console.log('\nsenders and the reply path');
ok(/fromEmail: 'noreply@arssolartech\.co\.in'/.test(readFileSync('src/plan.ts', 'utf8')),
  'briefing defaults to the noreply mailbox');
ok(/alertFromEmail: 'alerts@arssolartech\.co\.in'/.test(readFileSync('src/plan.ts', 'utf8')),
  'alerts default to the alerts mailbox');
ok(/DEFAULT_REPLY_TO = 'enquiry\.arssolartech@gmail\.com'/.test(worker),
  'there is a reply address even if nothing is configured');
ok(/return addr\(settings\.notify\.replyTo\) \|\| addr\(env\.REPLY_TO\) \|\| DEFAULT_REPLY_TO/.test(worker),
  'and Settings beats the secret beats the default');
ok(/reply_to: replyTo,/.test(worker), 'every send carries it');

console.log('\nthe limits are real');
ok(/if \(!opts\.bypassLimit && kind === 'alert' && settings\.notify\.mailLimit > 0/.test(worker),
  'the daily ceiling applies to alerts');
ok(/reserved/.test(worker), 'and always leaves a slot for the briefing');
ok(/if \(!settings\.notify\.email\) return fail\('email channel is off'\)/.test(worker),
  'the master switch stops every send');
ok(/if \(!opts\.force && !days\[weekday\]\)/.test(worker),
  'a day switched off skips the briefing');

console.log('\nevery attempt is recorded');
ok(/CREATE TABLE IF NOT EXISTS dispatch_logs/.test(readFileSync('src/schema.ts', 'utf8')),
  'dispatch_logs exists');
ok(/CREATE TABLE IF NOT EXISTS mail_counters/.test(readFileSync('src/schema.ts', 'utf8')),
  'mail_counters exists');
ok(/await logDispatch\(db, \{\s*kind, to: mail\.to, from: sender\.email, replyTo,/.test(worker),
  'a successful send is logged');
ok(/status: 'failed', error,/.test(worker), 'a failed send is logged too');

console.log('\nthe card looks like the design');
for (const [sel, label] of [
  ['.mail-card', 'card container'],
  ['.pill-status.on', 'active pill'],
  ['.pill-status.off', 'paused pill'],
  ['.day-pill', 'day pills'],
  ['.switch-track', 'toggle switch'],
  ['.mail-foot', 'footer bar'],
  ['.mail-addr-note', 'sending addresses'],
]) {
  ok(css.includes(sel), label);
}

// The addresses are fixed configuration. They used to take three panels — more
// room than the switches this card exists for — and now they are one small line
// at the end where a caption belongs.
ok(!/\.addr-grid \{/.test(css) && !/class="addr-grid"/.test(appJs),
  'the address panel is gone, not hidden');
ok(!/\.addr \{|\n\.addr-k \{|\n\.addr-v \{/.test(css), 'and so is its CSS');
{
  const tail = appJs.slice(appJs.indexOf('</details>'), appJs.indexOf('data-act="mail-logs"'));
  ok(/class="mail-addr-note"/.test(tail),
    'the addresses are the last thing before the footer');
  ok(/noreply@|fromAddr/.test(tail) && /replyAddr/.test(tail), 'still naming all three');
}
ok((css.match(/\.mail-addr-note \{/g) || []).length === 1, 'one rule for it, not two');
// The switch must be a real checkbox: a div that looks like a toggle cannot be
// reached with a keyboard and is not announced by a screen reader.
ok(/\.switch input \{ position: absolute; opacity: 0/.test(css) && /input:checked \+ \.switch-track/.test(css),
  'the toggle is a real checkbox, styled by sibling selector');

ok(/\.mail-head \.lead \{ display: flex/.test(css),
  'the header icon sits beside the title, not above it');
ok(/\.mail-head \.lead \{[^}]*align-items: center/.test(css),
  'and it is vertically centred with the title');

// The "6 of 6 on" badge is drawn from the checkboxes. If a click does not
// recompute it, the card counts people it will not mail - the operator reads a
// number that is wrong until they reload.
console.log('\nthe recipient count follows the switches, not the last render');
ok(/function refreshMailPeopleCount\(\)/.test(appJs), 'there is one place that recounts the list');
ok(/querySelector\('\[data-mute-count\]'\)/.test(appJs), 'and it writes the badge');
ok(/getAttribute\('data-mail-person'\)\) \{\s*refreshMailPeopleCount\(\);/.test(appJs),
  'a person switch recounts on change');
ok(/refreshMailPeopleCount\(\);\s*if \(touched\)/.test(appJs),
  'and "All on / All off" recounts too');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
