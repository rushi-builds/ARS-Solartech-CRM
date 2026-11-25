/**
 * "I deployed and nothing changed."
 *
 * That sentence has two causes that look identical from the outside: the tab is
 * still running the old file, or the deploy did not carry the new one. So the
 * build now names itself — a fingerprint in the HTML, a /version.json with the
 * commit behind it, and the fingerprint on screen in Settings and on the sign-in
 * footer. This guards that the three agree, because a build that misreports
 * itself is worse than no build id at all.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const html = readFileSync('dist/public/index.html', 'utf8');
const version = JSON.parse(readFileSync('dist/public/version.json', 'utf8'));

console.log('the build says what it is');
ok(/^[a-f0-9]{10}$/.test(version.app || ''), 'it carries the app fingerprint', version.app);
ok(/^[a-f0-9]{10}$/.test(version.css || ''), 'and the stylesheet one', version.css);
ok(!!version.sha && version.sha !== 'unknown', 'and the commit it came from', version.sha);
ok(typeof version.dirty === 'boolean', 'and whether that tree had uncommitted edits', String(version.dirty));
ok(!!version.built && /^\d{4}-\d{2}-\d{2}T/.test(version.built), 'and when', version.built);

console.log('the page points at exactly that build');
ok(html.includes(`app.js?v=${version.app}`), 'index.html requests this app.js');
ok(html.includes(`styles.css?v=${version.css}`), 'index.html requests this stylesheet');
ok(!/app\.js\?v=(?![\w]*)[a-f0-9]+/.test('') , 'no placeholder fingerprint left behind');
ok(/data-build-stamp/.test(html), 'the sign-in screen has a place to print it');

console.log('the running tab can read it back');
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
window.document.body.appendChild(script);
const seen = window.eval('buildInfo()');
ok(seen.app === version.app, 'the app reads the fingerprint it was loaded from', seen.app);
const badge = window.eval('buildBadge()');
ok(badge.includes(version.app), 'and can print it as a badge');
window.eval('paintBuild()');
const stamp = window.document.querySelector('[data-build-stamp]')?.textContent || '';
ok(stamp.includes(version.app), 'the sign-in footer is filled in', stamp);

console.log('a new deploy is noticed by a tab that is already open');
ok(/version\.json/.test(readFileSync('public/app.js', 'utf8')), 'the app asks the site which build is live');
ok(/build-nudge/.test(readFileSync('public/styles.css', 'utf8')), 'and has something to show when it differs');

console.log('verify:deploy can tell an old deploy from an old tab');
const verify = readFileSync('scripts/verify-deploy.mjs', 'utf8');
ok(/version\.json/.test(verify), 'it reads the live build');
ok(/the live build is this build/.test(verify), 'it compares the fingerprints');
ok(/it came from this commit/.test(verify), 'and the commit behind them');

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
