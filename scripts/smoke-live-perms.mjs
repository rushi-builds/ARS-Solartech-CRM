#!/usr/bin/env node
/**
 * A permission change reaches a tab nobody is looking at.
 *
 * Two holes, both closed here:
 *
 *   · `syncBusy()` includes `document.hidden`, so a delta that arrived while the
 *     tab was in the background was stashed and not applied. A tab you come back
 *     to could still show "+ New order" for a permission that had been taken
 *     away an hour earlier — and the screens that matter (access, users) would
 *     look untouched until something else repainted.
 *   · a delta held in `S.d.__pending` was only ever flushed by the next poll
 *     tick, so a tab that had just come back online could sit on a change it had
 *     already fetched and paid for.
 *
 * Who may do what is not a screen detail, so a payload that moves powers is
 * applied even when repainting is otherwise forbidden.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const snap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 },
  today: '2026-11-25', revision: 'r1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['order'] }, accessPeople: {}, accessDept: {}, accessCustom: [], accessVersion: 2,
    notify: { email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'ARS',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in', replyTo: '',
      testRecipient: '', mailLimit: 3, digestDays: [false, true, true, true, true, true, true],
      mailMute: [], digestOnlyWithWork: true },
  },
  capabilities: { order: true, settings: true, users: true, sal: true, des: true },
  users: [{ sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Sales', 'Design'], roles: ['owner', 'admin'], channels: {} },
};
const NEW_ORDER = { id: 'o9', customer: 'Late Order', status: 'open', due: '2026-12-01', qty: 5,
  live: { rag: 'GREEN', dept: 'Sales', stage: 'Sales handover', progress: 0 }, a: {} };

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});

let nextDelta = null;
window.fetch = async (p) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('bootstrap')) return json(JSON.parse(JSON.stringify(snap)));
  if (url.includes('/api/delta')) {
    const payload = nextDelta || { note: 'delta', revision: 'r2', seq: 2, changes: {}, expanded: {} };
    nextDelta = null;
    return json(payload);
  }
  return json({ note: 'delta', revision: 'r2', seq: 2, changes: {}, expanded: {} });
};

const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));

const ev = (code) => window.eval(code);
ok(ev('cap("order")') === true, 'the tab starts allowed to raise orders');

// Pretend nobody is looking at this tab.
Object.defineProperty(d, 'hidden', { value: true, configurable: true });
ok(d.hidden === true, 'the tab is hidden');

console.log('\na permission taken away while the tab is in the background');
nextDelta = { note: 'delta', revision: 'r2', seq: 2, changes: { settings: true },
  expanded: { capabilities: { ...snap.capabilities, order: false } } };
await ev('syncPull()');
await new Promise((r) => setTimeout(r, 120));
ok(ev('cap("order")') === false, 'is applied, not stashed for later');
ok(ev('!!S.d.__pending') === false, 'and nothing is left waiting');

console.log('\nordinary rows still wait for a free screen');
nextDelta = { note: 'delta', revision: 'r3', seq: 3, changes: { orders: ['o9'] }, expanded: { orders: [NEW_ORDER] } };
await ev('syncPull()');
await new Promise((r) => setTimeout(r, 120));
ok(ev('!!S.d.__pending') === true, 'a row change is held while the tab is hidden');
ok(ev('(S.d.orders||[]).length') === 0, 'and the state is untouched until someone looks');

console.log('\ncoming back applies what was already fetched');
await ev('syncRecover("test")');
await new Promise((r) => setTimeout(r, 150));
ok(ev('(S.d.orders||[]).length') === 1, 'the held delta is applied on recovery, before asking for another');
ok(ev('!!S.d.__pending') === false, 'and the queue is empty');

if (fail.length) { console.error(`\n${fail.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
