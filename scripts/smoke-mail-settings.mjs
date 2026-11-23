/**
 * The Settings mail area must have exactly one control per setting.
 *
 * Two cards once rendered the same `data-notify` keys. `querySelector` returns
 * the first match, so the second copy was invisible to every handler: clicking
 * it changed nothing, and Save read the other one. That is the "I changed it and
 * it went back" bug, and it is invisible in a screenshot.
 *
 * It also asserts the other half of the same failure: a Save button must not
 * blank fields its own card does not show. The delivery card used to write
 * `digestAt`, `tz`, `fromName`, `fromEmail` and `testRecipient` from `undefined`
 * inputs, so saving WhatsApp settings wiped the sender identity.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const appJs = readFileSync('public/app.js', 'utf8');
const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

// The view is rendered by a template function; pulling it out and running it is
// the only way to see duplicates the user would actually get.
const bootstrap = {
  me: { sub: 'u1', name: 'R', role: 'owner', dept: 'Super Admin', email: 'a@b.c', active: true },
  today: '2026-11-23', revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'] },
    notify: {
      email: true, whatsapp: true, webhook: 'https://x.test/hook', escalate: 2,
      digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', urgent: true,
      leadership: ['owner'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: 'enquiry.arssolartech@gmail.com', testRecipient: 't@b.c',
      mailLimit: 3, digestDays: [false, true, true, true, true, true, true],
    },
  },
  users: [], orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Design'], roles: ['owner'], channels: { email: true } },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.fetch = async (p) =>
  String(p).includes('bootstrap')
    ? { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) }
    : { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);

await new Promise((r) => setTimeout(r, 300));
const d = window.document;

console.log('one control per setting');
const KEY = /data-notify="([A-Za-z]+)"/;
const seen = new Map();
for (const el of d.querySelectorAll('[data-notify]')) {
  const key = el.getAttribute('data-notify');
  if (!KEY.test(el.outerHTML)) continue;
  seen.set(key, (seen.get(key) || 0) + 1);
}
const dupes = [...seen.entries()].filter(([, n]) => n > 1);
ok(dupes.length === 0, 'no setting is rendered twice', dupes.map(([k, n]) => `${k}×${n}`).join(' '));

console.log('\nthe controls the design shows are present, once each');
for (const key of ['email', 'digest', 'urgent', 'digestAt', 'mailLimit', 'whatsapp']) {
  ok(seen.get(key) === 1, `${key} appears exactly once`, String(seen.get(key) ?? 0));
}

console.log('\nthe email identity lives in one place');
ok(!!d.querySelector('.mail-card'), 'the dispatch card is rendered');
ok(d.querySelectorAll('.mail-card [data-notify="email"]').length === 1,
  'and it owns the master switch');
// The legacy briefing card is gone; its controls moved into the dispatch card.
ok(!/Morning briefing<\/h3>/.test(d.querySelector('#view').innerHTML),
  'the duplicate briefing card is gone');

console.log('\nsave does not blank fields its card does not own');
const saveSrc = appJs.slice(appJs.indexOf("'save-alerts': async"), appJs.indexOf("'preview-digest'"));
ok(/\.\.\.base/.test(saveSrc), 'the delivery card starts from the saved settings');
for (const key of ['digestAt', 'fromName', 'fromEmail', 'testRecipient', 'tz']) {
  ok(!new RegExp(`^\\s*${key}: val\\(`, 'm').test(saveSrc), `${key} is not written from a missing input`);
}

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
window.close();
process.exit(fail.length ? 1 : 0);
