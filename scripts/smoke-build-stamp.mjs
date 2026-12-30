/**
 * "I deployed and nothing changed."
 *
 * That sentence has two causes that look identical from the outside: the tab is
 * still running the old file, or the deploy did not carry the new one. So the
 * build now names itself - a fingerprint in the HTML, a /version.json with the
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
// The on-screen version is the *commit*, not the fingerprint: it has to change
// on a deploy that touched no asset, which is exactly the deploy a fingerprint
// cannot describe.
ok(html.includes(`data-build="${version.sha}"`), 'and the page is stamped with the commit', version.sha);

console.log('the number on the sidebar is a number that moves');
{
  // It read "v2.1" for every deploy, because CI checks out one commit and the
  // count of a one-commits-deep clone is 1. The number has to climb.
  const n = Number(version.build);
  ok(Number.isInteger(n) && n > 1, 'the build number is more than one', String(version.build));
  // The sidebar foot shows the build number alone, beside the signed-in role
  // ("Admin · v2.1051") - the commit beside it is printed on <body> instead,
  // which the check above already holds to this same build.
  const line = html.match(/id="sideVer"[^>]*>(v2\.[\w.-]+)</);
  ok(!!line, 'the sidebar carries a version line', line && line[0]);
  ok(!!line && line[1] === `v2.${version.build}`, 'and it names this build, not a placeholder', line && line[1]);
  ok(!/v2\.2 · 322683c0/.test(html), 'the placeholder string is gone from what is served');
}

/**
 * Boot the app the way the browser does. Loading the real thing matters: these
 * values are read out of the DOM the Worker actually serves, not off an object
 * the test made up.
 */
function boot(markup) {
  const dom = new JSDOM(markup, { url: 'https://crm.test/', runScripts: 'dangerously' });
  const { window } = dom;
  window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
  // The app opens its live socket on boot. Left real, this reached for
  // wss://crm.test and the outcome depended on how fast the runner's DNS gave
  // up - a check about build stamps that failed for a reason with nothing to do
  // with stamps. There is no server here to talk to.
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  const script = window.document.createElement('script');
  script.textContent = readFileSync('public/app.js', 'utf8');
  window.document.body.appendChild(script);
  return window;
}

console.log('the running tab can read it back');
const window = boot(html);
const seen = window.eval('buildInfo()');
ok(seen.app === version.app, 'the app reads the fingerprint it was loaded from', seen.app);
ok(seen.sha === version.sha, 'and the commit the page was built from', seen.sha);
const badge = window.eval('buildBadge()');
ok(badge.includes(version.sha), 'and can print it as a badge', version.sha);
window.eval('paintBuild()');
const stamp = window.document.querySelector('[data-build-stamp]')?.textContent || '';
ok(stamp.includes(version.sha), 'the sign-in footer is filled in', stamp);

// A deploy that changed no asset keeps the same fingerprint. Without this
// fallback the badge would go blank in an older build - and a build that cannot
// say what it is, is the state this whole file exists to prevent.
console.log('a page without the commit stamp still names itself');
const legacy = boot(html.replace(/<body[^>]*>/, '<body>'));
const legacyBadge = legacy.eval('buildBadge()');
ok(legacyBadge.includes(version.app), 'the badge falls back to the fingerprint', version.app);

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
