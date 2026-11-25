/**
 * A save must not wait for the refresh.
 *
 * The bug: `apiWithDelta` awaited `/api/delta` outright, and that call has a 15s
 * ceiling. One slow read therefore made a save look like it had hung — no toast,
 * stale table — and people refreshed the page to find out whether it had worked.
 *
 * This boots the app with a delta that never answers in time and asserts:
 *   - the confirmation pop-up still appears, quickly;
 *   - the row a write returned is on the screen without waiting for that read;
 *   - the Users table has no "Dept super admin" button left in the actions;
 *   - "Change password" opens a panel whose eye reveals what was typed.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const appJs = readFileSync('public/app.js', 'utf8');
const me = { sub: 'u1', name: 'Rushikesh Dhumal', role: 'owner', dept: 'Super Admin', email: 'r@ars.test', active: 1 };
const ravi = { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 };
const bootstrap = {
  me, today: '2026-11-25', revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: ['order'], editor: ['des'], viewer: [] }, accessPeople: {},
    notify: {
      email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'ARS', fromEmail: '',
      alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, false, false, false, false, false, false],
    },
  },
  users: [me, ravi],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [],
  workload: { rows: [], unassigned: 0 }, escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Design'], roles: ['owner', 'editor', 'viewer'], channels: {} },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/users', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.confirm = () => true;

let deltaCalls = 0;
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  // The read that used to hold the whole save open. It never answers in time.
  if (url.includes('/api/delta')) {
    deltaCalls += 1;
    await sleep(8000);
    return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, changes: {}, expanded: {} }) };
  }
  if (opts.method === 'PATCH' && url.includes('/api/users/u2')) {
    const body = JSON.parse(opts.body || '{}');
    const updated = { ...ravi, ...(body.role ? { role: body.role } : {}) };
    // The server now returns the row it just wrote.
    return { ok: true, status: 200, json: async () => ({ ok: true, user: updated, revision: '9' }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, revision: '9' }) };
};

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await sleep(350);

const d = window.document;
const q = (sel) => d.querySelector(sel);
const qa = (sel) => [...d.querySelectorAll(sel)];

console.log('a slow refresh does not hold the save');
const roleSel = qa('[data-user-role]').find((s) => s.getAttribute('data-user-role') === 'u2');
ok(!!roleSel, 'the editor role select is on screen');
roleSel.value = 'manager';
const t0 = Date.now();
roleSel.dispatchEvent(new window.Event('change', { bubbles: true }));
let toastEl = null;
while (Date.now() - t0 < 4000) {
  toastEl = q('#toasts .toast');
  if (toastEl && /Role updated/.test(toastEl.textContent)) break;
  await sleep(50);
}
const waited = Date.now() - t0;
ok(!!toastEl && /Role updated/.test(toastEl.textContent), 'the confirmation appeared', `${waited}ms`);
ok(waited < 2000, 'and inside two seconds, with the read still hanging', `${waited}ms`);
ok(!!q('#toasts .toast .toast-mark'), 'the pop-up carries a mark, not just a sentence');
ok(deltaCalls > 0, 'the refresh did go out', `${deltaCalls} call(s)`);
ok(qa('[data-user-role]').find((s) => s.getAttribute('data-user-role') === 'u2')?.value === 'manager',
  'the table shows the new role without waiting for that read');

console.log('the row actions are what they should be');
ok(!q('[data-act="toggle-dept-admin"]'), 'no "Dept super admin" button in the actions');
ok(!!q('[data-act="reset-password"]'), 'the password button is still there');
ok(/Change password/.test(q('[data-act="reset-password"]')?.textContent || ''), 'and it reads "Change password"');

console.log('the password panel opens with a view eye');
q('[data-act="reset-password"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await sleep(60);
const modal = q('#modalForm');
ok(!!modal, 'the panel opened');
ok(/Change password/.test(modal?.querySelector('h3')?.textContent || ''), 'it is titled "Change password"');
const pw = modal?.querySelector('input[name="password"]');
ok(pw?.type === 'password', 'the field starts masked');
const eye = modal?.querySelector('.pw-eye');
ok(!!eye, 'the eye is beside the field');
eye.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await sleep(20);
ok(pw.type === 'text', 'clicking it reveals what was typed');
ok(/Hide password/.test(eye.getAttribute('title') || ''), 'and it says what the next click does');
eye.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await sleep(20);
ok(pw.type === 'password', 'clicking again hides it');
ok(/Save password/.test(modal.querySelector('button[type="submit"]')?.textContent || ''), 'the button says "Save password"');

// The booted app keeps timers alive, so the run ends itself.
if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
