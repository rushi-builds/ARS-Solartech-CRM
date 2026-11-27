/**
 * Loads index.html the way a browser does and checks the app actually boots.
 *
 * This exists because a boot guard once checked for an element that index.html
 * never had: every unit test passed, the build was green, and production served
 * a blank page. The only thing that catches that class of bug is executing the
 * real page.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;

const errors = [];
window.addEventListener('error', (e) => errors.push(String(e.message || e)));
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);

// A signed-out visitor: the Worker answers the bootstrap with 401.
window.fetch = async (path) =>
  String(path).includes('/api/bootstrap')
    ? { ok: false, status: 401, json: async () => ({ error: 'unauthorized', needsSetup: false }) }
    : { ok: true, status: 200, json: async () => ({}) };

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 500));

const gate = window.document.getElementById('gate');
const loginForm = window.document.getElementById('loginForm');

const problems = [];
if (!gate) problems.push('#gate is missing from index.html');
else if (gate.hidden) problems.push('#gate stayed hidden: boot() never ran — blank page in production');
if (loginForm && loginForm.hidden) problems.push('the login form stayed hidden');
for (const e of errors) problems.push('page error: ' + e);

if (problems.length) {
  console.error('FAIL — the page does not boot:');
  for (const p of problems) console.error('  · ' + p);
  process.exit(1);
}
// Every icon the page asks for exists. A missing one draws the generic bubble
// instead — which is how the profile card's "edit" button shipped as a question
// mark nobody recognised as a pencil.
const iconsBlock = (appJs.match(/const ICONS = \{([\s\S]*?)\n\};/) || [])[1] || '';
const defined = new Set([...iconsBlock.matchAll(/^\s{2}([A-Za-z][\w]*):/gm)].map((m) => m[1]));
for (const m of appJs.matchAll(/ICONS\.([A-Za-z][\w]*)\s*=/g)) defined.add(m[1]);
const used = new Set([...appJs.matchAll(/icon\('([A-Za-z][\w]*)'\)/g)].map((m) => m[1]));
const missing = [...used].filter((name) => !defined.has(name));
if (missing.length) {
  console.error('FAIL — icons drawn without a glyph: ' + missing.join(', '));
  process.exit(1);
}
console.log(`ok — all ${used.size} icons the page asks for have a glyph`);

// The orders table folds into cards on a phone, and a folded table has no head:
// every cell has to name itself. A cell that forgets its label is a number with
// no unit — the kind of thing that only shows up on the device nobody tests on.
const rowFn = (appJs.match(/function orderRow\(o\) \{[\s\S]*?\n\}/) || [''])[0];
const cells = rowFn.split('<td').length - 1;
const labelled = (rowFn.match(/data-label="/g) || []).length;
if (!/class="rows-as-cards"/.test(appJs)) {
  console.error('FAIL — the orders table is not marked for the phone layout');
  process.exit(1);
}
if (cells !== labelled + 1) {
  console.error(`FAIL — ${cells - 1} cells but ${labelled} labels on the order row`);
  process.exit(1);
}
const css = readFileSync('public/styles.css', 'utf8');
for (const rule of ['@media (max-width: 760px)', 'table.rows-as-cards thead { display: none; }', 'content: attr(data-label);']) {
  if (!css.includes(rule)) {
    console.error('FAIL — the phone layout is missing: ' + rule);
    process.exit(1);
  }
}
console.log(`ok — ${cells - 1} order cells each name themselves when the table folds`);

console.log('ok — the page boots and shows the sign-in screen');
// The app keeps a sync timer alive; stop the process rather than waiting on it.
process.exit(0);
