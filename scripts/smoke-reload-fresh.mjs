#!/usr/bin/env node
/**
 * A reload must ask the server, even when the cached snapshot is fresh.
 *
 * `boot()` used to render the sessionStorage snapshot and stop for five minutes.
 * Pressing reload therefore showed exactly what the tab already knew: a
 * permission taken away a minute ago still worked, a tick an admin had just
 * changed still looked untouched - "save hua, phir bhi wapas aa gaya".
 *
 * The cache still paints first, so a reload looks instant; what changed is that
 * a delta always follows it. This test seeds a *fresh* cache (zero seconds old)
 * and asserts the screen still catches up with the server.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

// Read the key out of the app rather than repeating it. The last cache-version
// bump moved the app to a new key while this file still seeded the old one, so
// the test failed for a reason that had nothing to do with reloads.
const APP = readFileSync('public/app.js', 'utf8');
const CACHE_KEY = (/const CACHE_KEY = '([^']+)'/.exec(APP) || [])[1];
if (!CACHE_KEY) throw new Error('public/app.js does not declare CACHE_KEY');
const snap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 },
  today: '2026-11-25', revision: 'r1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['order', 'ovr', 'settings', 'users', 'delete', 'approve'] },
    accessVersion: 2,
    notify: { email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'ARS',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: '', testRecipient: '', mailLimit: 3, digestDays: [false, true, true, true, true, true, true],
      mailMute: [], digestOnlyWithWork: true },
  },
  // The stale half: this tab still thinks it may raise orders.
  capabilities: { order: true, ovr: true, settings: true, users: true, delete: true, approve: true, sal: true },
  users: [{ sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: [], roles: ['owner'], channels: {} },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), snap, rev: 'r1', seq: 1 }));

const calls = { delta: 0, bootstrap: 0 };
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/api/bootstrap')) { calls.bootstrap += 1; return json(JSON.parse(JSON.stringify(snap))); }
  if (url.includes('/api/delta')) {
    calls.delta += 1;
    // The server's truth: this account may no longer raise orders.
    return json({ note: 'delta', revision: 'r2', seq: 2, today: snap.today,
      changes: { settings: true },
      expanded: { capabilities: { ...snap.capabilities, order: false } } });
  }
  return json({ note: 'delta', revision: 'r2', seq: 2, changes: {}, expanded: {} });
};

const script = d.createElement('script');
script.textContent = APP;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 500));

const newOrder = d.querySelector('[data-act="new-order"]');
ok(!!newOrder, 'the board is on screen');
ok(calls.delta >= 1, 'a fresh cache still asks the server', `${calls.delta} delta call(s)`);
ok(calls.bootstrap === 0, 'and it is a delta, not the whole snapshot', `${calls.bootstrap} bootstrap call(s)`);
ok(newOrder && newOrder.disabled === true, 'so the permission that was taken away is really gone after a reload',
  newOrder ? `disabled=${newOrder.disabled}` : 'missing');

if (fail.length) { console.error(`\n${fail.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
