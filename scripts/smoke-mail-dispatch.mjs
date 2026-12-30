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
const mailSend = readFileSync('src/mail-send.ts', 'utf8');
const workerAll = worker + mailSend + readFileSync('src/cron.ts', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

console.log('the card renders every control, and every control has a setting');
// The card itself, not every function written between it and the page: the
// save bar lives on the tab, and that rule is only true if the slice ends where
// the card does.
const dispatchAt = appJs.indexOf('function mailDispatchCard');
const cardSrc = appJs.slice(dispatchAt, appJs.indexOf('\nfunction ', dispatchAt + 10));
for (const [needle, label] of [
  ['data-notify="email"', 'master switch'],
  ['data-notify="digestAt"', 'dispatch time'],
  ['data-notify="mailLimit"', 'daily mail limit'],
  ['data-digest-day=', 'dispatch days'],
  ['data-notify="digest"', 'briefing toggle'],
  ['data-notify="urgent"', 'alert toggle'],
  ['data-act="mail-preview"', 'preview button'],
  ['data-act="mail-test"', 'send test button'],
  ['data-act="mail-logs"', 'logs link'],
  ['data-act="mail-day"', 'day pills'],
] .map(([n]) => [n, n])) {
  ok(cardSrc.includes(needle), label);
}

// One save per tab: the button lives on the tab's save bar, not inside the card,
// and there is exactly one of it. It used to be on the card and on the delivery
// card below it, which is two ways to write the same object.
ok((appJs.match(/data-act="mail-save"/g) || []).length === 1, 'one save button for the whole tab',
  String((appJs.match(/data-act="mail-save"/g) || []).length));
// The save bar moved inside the folded Administration section: the tab opens on
// the person's own choice, and one save still writes the whole workspace mail.
ok(!cardSrc.includes('data-act="mail-save"')
  && /class="set-savebar"[\s\S]{0,600}data-act="mail-save"/.test(appJs),
  'and it sits on the tab, in the save bar the Planning tab also uses');
ok(!appJs.includes('save-alerts'), 'the delivery card\'s own Save is gone');

console.log('\nevery setting the card writes is read by the Worker');
for (const key of ['mailLimit', 'digestDays', 'alertFromEmail', 'digestAt', 'digest', 'urgent', 'email']) {
  const settingsAll = worker + readFileSync('src/settings.ts', 'utf8');
  ok(settingsAll.includes(`notify.${key}`) || settingsAll.includes(`notify?.${key}`), `${key} is enforced server-side`);
}

console.log('\nsenders and the reply path');
ok(/fromEmail: 'noreply@arssolartech\.co\.in'/.test(readFileSync('src/plan.ts', 'utf8')),
  'briefing defaults to the noreply mailbox');
ok(/alertFromEmail: 'alerts@arssolartech\.co\.in'/.test(readFileSync('src/plan.ts', 'utf8')),
  'alerts default to the alerts mailbox');
ok(/DEFAULT_REPLY_TO = 'enquiry\.arssolartech@gmail\.com'/.test(workerAll),
  'there is a reply address even if nothing is configured');
// The reply path is per stream now: the row's own Reply-to, then the one in
// Settings, then the Worker secret, then the built-in address.
ok(/addr\(route\.replyTo\) \|\| addr\(settings\.notify\.replyTo\) \|\| addr\(env\.REPLY_TO\) \|\| DEFAULT_REPLY_TO/.test(workerAll),
  'and the stream beats Settings beats the secret beats the default');
ok(/reply_to: replyTo,/.test(workerAll), 'every send carries it');

console.log('\nthe limits are real');
ok(/if \(!opts\.bypassLimit && kind === 'alert' && settings\.notify\.mailLimit > 0/.test(workerAll),
  'the daily ceiling applies to alerts');
ok(/kind === 'alert' && settings\.notify\.mailLimit > 0/.test(mailSend)
  && !/kind === 'digest' && settings\.notify\.mailLimit/.test(mailSend),
  'and the briefing itself is never held by the ceiling, only alerts are');
ok(/if \(!settings\.notify\.email\) return fail\('email channel is off'\)/.test(workerAll),
  'the master switch stops every send');
// The weekday grid and a declared holiday are one decision now, owned by
// `digestOffReason` so the Settings copy and the send cannot disagree.
ok(/if \(!opts\.force && dayOff\)/.test(workerAll) && /digestOffReason\(settings, today\)/.test(workerAll),
  'a day switched off - Sunday, or a declared holiday - skips the briefing');

console.log('\nevery attempt is recorded');
ok(/CREATE TABLE IF NOT EXISTS dispatch_logs/.test(readFileSync('src/schema.ts', 'utf8')),
  'dispatch_logs exists');
ok(/CREATE TABLE IF NOT EXISTS mail_counters/.test(readFileSync('src/schema.ts', 'utf8')),
  'mail_counters exists');
ok(/await logDispatch\(db, \{\s*kind, to: mail\.to, from: sender\.email, replyTo,/.test(workerAll),
  'a successful send is logged');
ok(/status: 'failed', error,/.test(workerAll), 'a failed send is logged too');

console.log('\nthe card looks like the design');
for (const [sel, label] of [
  ['.mail-card', 'card container'],
  ['.pill-status.on', 'active pill'],
  ['.pill-status.off', 'paused pill'],
  ['.day-pill', 'day pills'],
  ['.switch-track', 'toggle switch'],
  ['.mail-foot', 'footer bar'],
  ['.mail-route', 'the address table'],
]) {
  ok(css.includes(sel), label);
}

// The addresses are configuration, not something to read every morning: they
// live in a collapsed drawer of their own, one row per purpose, so the card is
// still four switches and a schedule on the surface. There is exactly one place
// to type each address - the drawer, not a second panel above it.
ok(!/\.addr-grid \{/.test(css) && !/class="addr-grid"/.test(appJs),
  'the old address panel is gone, not hidden');
{
  const routesBlock = appJs.slice(appJs.indexOf('class="mail-routes"'), appJs.indexOf('data-act="mail-logs"'));
  ok(/class="mail-routes"/.test(routesBlock), 'the addresses are one table in their own drawer');
  // One row is rendered by one function, and every stream goes through it, so a
  // stream cannot exist without both fields.
  ok(/data-route="\$\{esc\(key\)\}\.from"/.test(appJs) && /data-route="\$\{esc\(key\)\}\.replyTo"/.test(appJs),
    'each row renders its own From and Reply-to');
  for (const stream of ['briefing', 'alert', 'admin', 'accounts']) {
    ok(appJs.includes(`routeRow('${stream}'`), `${stream} is one of the four streams`);
  }
  ok((appJs.match(/class="mail-routes"/g) || []).length === 1, 'exactly one table, not one per stream');
}
ok((appJs.match(/class="mail-addr-note"/g) || []).length === 0, 'the old one-line footnote is gone');
// Two rules, one of them the narrow-screen layout: a row is a grid, and a phone
// gets two columns instead of three.
ok((css.match(/^\.mail-route \{/gm) || []).length === 1, 'one rule for a row, not two');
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

// The three event kinds and the assistant switch have to be on the card, wired
// to the same save path as every other switch. A setting that only exists in the
// Worker is a setting nobody can turn off.
console.log('\nevent mail and the assistant are switches on the same card');
for (const key of ['adminInstant', 'salesMail', 'turnMail']) {
  ok(appJs.includes(`data-notify="${key}"`), `${key} has a switch`);
}
ok(appJs.includes('data-notify="aiWording"'), 'the assistant wording switch is on the card too');
ok(/const MAIL_TOGGLES = \[[^\]]*'adminInstant'[^\]]*'salesMail'[^\]]*'turnMail'[^\]]*'aiWording'/s.test(appJs),
  'and all four save themselves on click, like every other switch');
ok(/adminInstant: chk\('adminInstant', true\)/.test(appJs) && /aiWording: chk\('aiWording', true\)/.test(appJs),
  'a card opened before this build does not save them off by omission');
ok(appJs.includes('data-act="notice-suggest"') && /'notice-suggest': async/.test(appJs),
  'the notices drawer can ask for suggestions, and the button is wired');
ok(/function openNoticeIdeas\(ideas\)/.test(appJs) && /data-act="notice-idea"/.test(appJs),
  'the suggestions are a choice, not a save');
ok(appJs.includes('data-act="mail-events-run"') && /'mail-events-run': async/.test(appJs),
  'and an operator can run the event sweep by hand');
ok(appJs.includes('data-act="mail-broadcast"') && /'mail-broadcast': async/.test(appJs),
  'the admin can write to the team from the same card');
ok(/data-bc-dept/.test(appJs) && /data-bc-message/.test(appJs), 'with an audience and a message box');
ok(/Send to everyone\?|Send to \$\{dept\}\?/.test(appJs), 'and a confirmation that says who will get it');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
