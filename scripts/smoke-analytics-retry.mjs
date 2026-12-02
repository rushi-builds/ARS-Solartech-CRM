#!/usr/bin/env node
/**
 * Analytics must not turn a failing server into a frozen tab.
 *
 * The tab paints itself from the snapshot. When there is no snapshot figure and
 * the separate read also fails, the page used to keep saying "Loading analytics"
 * and ask again on every repaint - a request per frame, which is the version of
 * "the app stopped clicking" nobody can see in a screenshot. Now one failure is
 * remembered, the tab says so plainly, and Try again is the way forward.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const me = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 };
const orders = [{ id: 'ARS-2627-001', customer: 'Sunrise Solar', mt: 12, status: 'open', created_at: '2026-11-20',
  a: { sal: '2026-11-20' }, asg: {}, verif: {}, tags: [], live: { stageNo: 4, stage: 'Production', rag: 'OPEN', countdown: { pro: 6 } } }];
/* No analytics in the snapshot, which is the only way the tab loads on its own. */
const boot = {
  me, today: '2026-12-02', revision: '7',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [], access: { owner: [] },
    notify: { email: true, digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', mailMute: [] },
  },
  users: [me], orders, stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis: { active: 1, red: 0, overdue: 0, green: 1, closed: 0, activeMt: 12 }, attention: [], pipeline: [], capacity: [], byStage: [] },
  workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Production'], stages: [{ key: 'pro', label: 'Production' }], channels: { email: true } },
  capabilities: { order: true, users: true, settings: true, delete: true },
};

const dom = new JSDOM(html, { url: 'https://crm.test/#/dashboard', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason && e.reason.message || e.reason)));
const frames = [];
window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} };
window.open = () => ({});
window.confirm = () => true;

let analyticsCalls = 0;
window.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(boot)) };
  if (u.includes('/api/analytics')) { analyticsCalls += 1; throw new Error('The server did not answer.'); }
  if (u.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '7', seq: 7, changes: {} }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(400);

console.log('a failing analytics read is asked for once, not once per repaint');
{
  window.location.hash = '#/analytics';
  window.routeFromHash();
  window.render();
  await wait(80);
  for (let i = 0; i < 30; i += 1) window.render();
  await wait(80);
  ok(analyticsCalls === 1, 'the server was asked exactly once', String(analyticsCalls));
  const view = d.querySelector('#view').textContent;
  ok(!/Loading analytics/.test(view), 'no endless loading line');
  ok(/could not be read/i.test(view), 'the tab says the read failed');
  ok(/The server did not answer/.test(view), 'and repeats what went wrong');
  ok(!!d.querySelector('[data-act="analytics-retry"]'), 'Try again is on the screen');
  ok(errors.length === 0, 'no script error reached the window', errors.join(' | '));
}

console.log('\nTry again asks on purpose');
{
  const btn = d.querySelector('[data-act="analytics-retry"]');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  ok(analyticsCalls === 2, 'the button made one fresh call', String(analyticsCalls));
  ok(analyticsCalls < 5, 'and did not start a storm', String(analyticsCalls));
}

console.log(fails.length ? `\n${fails.length} failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
