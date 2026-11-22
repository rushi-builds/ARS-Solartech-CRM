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
console.log('ok — the page boots and shows the sign-in screen');
// The app keeps a sync timer alive; stop the process rather than waiting on it.
process.exit(0);
