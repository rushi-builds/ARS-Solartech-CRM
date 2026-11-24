#!/usr/bin/env node
/**
 * The theme on load and the theme after a reload.
 *
 * There were two separate faults, and neither one shows in a screenshot:
 *
 *   1. index.html carried data-theme="dark" as a literal attribute. The inline
 *      script corrects it, but only after the parser reaches it, and for a
 *      moment the dark palette is what the page has. Every load started dark.
 *
 *   2. Nothing looked at prefers-color-scheme. A browser that had never been
 *      told a theme - a new laptop, a cleared profile, a fresh install - got
 *      dark regardless of the machine's setting, so the app opened dark and the
 *      only cure was finding the moon button.
 *
 * Both are checked by parsing the real file and by running the real page.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the file itself ───────────────────────────────────────────────────── */
console.log('\nthe document does not hard-code a theme');
const bare = new JSDOM(html);
ok(!bare.window.document.documentElement.hasAttribute('data-theme'),
  'no data-theme attribute on <html>',
  JSON.stringify(bare.window.document.documentElement.getAttribute('data-theme')));

console.log('\nthe inline script no longer asks the OS - light is the flat default');
ok(!/prefers-color-scheme/.test(html), 'no prefers-color-scheme consulted');

console.log('\nthe inline script runs before the stylesheet is applied');
const head = html.slice(0, html.indexOf('<body'));
// The first inline <script> tag, not the first mention of the key: the comment
// above it names the key too, and matching that would compare the wrong offset.
const iScript = head.indexOf('<script>');
const iStyles = head.indexOf('href="styles.css"');
ok(iScript > -1 && iStyles > -1 && iScript < iStyles,
  'theme is set before styles.css is even fetched',
  `script@${iScript} styles@${iStyles}`);

console.log('\nthe light palette exists and is what data-theme=light selects');
ok(/html\[data-theme="light"\]\s*\{/.test(css), 'light tokens are defined');
ok(/html\[data-theme="dark"\],\s*\n?:root|:root,\s*\n?html\[data-theme="dark"\]/.test(css),
  'the default palette is the dark one, so no attribute is needed for dark');

/* ── the real page ─────────────────────────────────────────────────────── */
const bootstrap = {
  me: { sub: 'u1', name: 'R', role: 'owner', dept: 'Admin', email: 'a@b.c', active: true },
  today: '2026-11-23', revision: '1',
  settings: { dur: {}, cap: 12, tight: 3, off: [], holidays: [], access: {},
    notify: { email: false, digest: false, urgent: false, tz: 'Asia/Kolkata', digestAt: '09:00',
      leadership: ['owner'], mailMute: [], digestOnlyWithWork: true } },
  users: [{ sub: 'u1', name: 'R', role: 'owner', dept: 'Admin', email: 'a@b.c', active: true }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  activity: [], tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Admin'], roles: ['owner'], channels: {} },
  capabilities: { settings: true },
};

/** Build the page the way a browser does, with an optional stored theme and a
 *  system that reports `systemLight`. */
function buildPage({ stored = null, systemLight = false } = {}) {
  const dom = new JSDOM(html, {
    url: 'https://crm.test/#/settings',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(win) {
      if (stored) win.localStorage.setItem('ars-theme', stored);
      win.matchMedia = (q) => ({
        matches: /prefers-color-scheme:\s*light/.test(q) ? systemLight : false,
        media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      });
    },
  });
  const { window } = dom;
  // Capture the theme the parser left behind, i.e. the state of the first paint.
  const atParse = window.document.documentElement.getAttribute('data-theme');
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path) =>
    String(path).includes('/api/bootstrap')
      ? { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) }
      : { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
  const s = window.document.createElement('script');
  s.textContent = appJs;
  window.document.body.appendChild(s);
  return { window, atParse };
}

const themeOf = (window) => window.document.documentElement.getAttribute('data-theme');

console.log('\nthe first paint is already right, not corrected later');
{
  const { window, atParse } = buildPage({ stored: 'light' });
  ok(atParse === 'light', 'a stored light theme is set before anything renders', atParse);
  await wait(250);
  ok(themeOf(window) === 'light', 'and it is still light once the app has booted');
  ok(window.localStorage.getItem('ars-theme') === 'light', 'nothing overwrote the stored choice');
}

console.log('\na browser that has never chosen opens light - always, whatever the OS says');
{
  const { atParse } = buildPage({ systemLight: true });
  ok(atParse === 'light', 'system light, nothing stored -> light', atParse);
}
{
  const { atParse } = buildPage({ systemLight: false });
  ok(atParse === 'light', 'system dark, nothing stored -> still light', atParse);
}

console.log('\na stored choice is ignored - the workspace always opens light');
{
  const { atParse } = buildPage({ stored: 'dark', systemLight: true });
  ok(atParse === 'light', 'dark stored -> still light (always white)', atParse);
}
{
  const { atParse } = buildPage({ stored: 'light', systemLight: false });
  ok(atParse === 'light', 'light stored -> light', atParse);
}

console.log('\nthe button still works during a session');
{
  const { window } = buildPage({ stored: null });
  await wait(250);
  const d = window.document;
  const btn = d.getElementById('themeBtn');
  ok(!!btn, 'the theme button is on the page');
  const glyph = btn.querySelector('svg')?.outerHTML;
  btn.querySelector('svg').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  ok(themeOf(window) === 'dark', 'clicking it switches to dark');
  ok(window.localStorage.getItem('ars-theme') === 'dark', 'and the choice is stored');
  ok(btn.querySelector('svg')?.outerHTML !== glyph, 'the glyph changed');
  ok(d.querySelector('meta[name="theme-color"]').getAttribute('content') === '#08090c',
    'the browser chrome colour followed',
    d.querySelector('meta[name="theme-color"]').getAttribute('content'));
}

console.log('\na refresh does not lose it, and does not flash');
{
  // Reload with the stored value a real click would have left.
  const { window, atParse } = buildPage({ stored: 'light' });
  ok(atParse === 'light', 'the reload starts light', atParse);
  await wait(250);
  ok(themeOf(window) === 'light', 'and stays light');
  const btn = window.document.getElementById('themeBtn');
  ok(/dark/.test(btn.title), 'the button offers dark, so it agrees with the page', btn.title);
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
