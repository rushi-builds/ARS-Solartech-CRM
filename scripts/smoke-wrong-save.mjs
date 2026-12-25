/**
 * The three ways "it saved the wrong thing" could still happen.
 *
 *  1. A double-click on "Create order" posted twice, and the server owns the id,
 *     so two orders really were created.
 *  2. The date picked on a stage row was thrown away by the next repaint - the
 *     row always wrote "today" into the field - so a step finished on Friday was
 *     saved as today a few seconds later.
 *  3. Clearing that field and pressing "Mark done" sent an empty date, which the
 *     API reads as *reopen this step*: the work was undone by the button that
 *     was meant to record it.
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
const me = { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 };
const order = {
  id: 'KTM-1', customer: 'ACME', mt: 12, status: 'open', conf_date: '2026-11-20',
  a: { sal: '2026-11-20', des: '2026-11-24' },
  live: { stageNo: 4, rag: 'OPEN', countdown: { mat: 9 }, plan: { mat: '2026-12-03' } },
  asg: {}, verif: {}, tags: [],
};
const bootstrap = {
  me, today: '2026-11-25', revision: '1',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: [] }, accessPeople: {},
    notify: {
      email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'A', fromEmail: '',
      alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, false, false, false, false, false, false],
    },
  },
  users: [me],
  orders: [order], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [{ sub: 'u1', name: 'Owner', dept: 'Purchase' }], stakeholders: [],
  workload: { rows: [], unassigned: 0 }, escalations: [], activity: [], tags: [], unreadAlerts: 0,
  meta: {
    stages: [
      { key: 'sal', no: 0, actual: 'Sales handover', label: 'Order handed over', dept: 'Sales / Coordination' },
      { key: 'mat', no: 4, actual: 'Material received', label: 'Material procurement', dept: 'Purchase' },
    ],
    depts: ['Purchase', 'Sales / Coordination'], roles: ['owner'], channels: {},
  },
  capabilities: { order: true, mat: true, sal: true, settings: true, users: true, delete: true, approve: true,
    page_orders: true, page_purchase: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/orders', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
const posted = [];
let creates = 0;
let held = null;
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
  if (opts.method === 'POST' && url.includes('/api/orders/') && url.includes('/stages/')) {
    posted.push(JSON.parse(opts.body || '{}'));
    return { ok: true, status: 200, json: async () => ({ ok: true, revision: '2' }) };
  }
  if (opts.method === 'POST' && /\/api\/orders$/.test(url)) {
    creates += 1;
    // Hold the first create so a second click can land while it is in flight.
    if (!held) { held = {}; await sleep(300); }
    return { ok: true, status: 200, json: async () => ({ ok: true, id: 'KTM-9', revision: '2' }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, revision: '1' }) };
};

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await sleep(350);

const d = window.document;
const q = (sel) => d.querySelector(sel);
const qa = (sel) => [...d.querySelectorAll(sel)];

/* ── 1. one submit per click ─────────────────────────────────── */
console.log('a double click cannot create two orders');
const newOrderBtn = q('[data-act="new-order"]');
ok(!!newOrderBtn, 'the New order button is there');
newOrderBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await sleep(60);
const form = q('#modalForm');
ok(!!form, 'the order dialog opened');
const nameInput = form.querySelector('input[name="customer"]');
if (nameInput) nameInput.value = 'Double Click Ltd';
const mtInput = form.querySelector('input[name="mt"]');
if (mtInput) mtInput.value = '5';
const submit = form.querySelector('button[type="submit"]');
// Three presses while the first create is still in flight.
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
await sleep(900);
ok(creates === 1, 'three presses made exactly one order', `${creates} create call(s)`);
const toastText = q('#toasts')?.textContent || '';
ok(/created/i.test(toastText), 'the order was created', toastText.trim().slice(0, 40));
ok(submit.disabled === false || !submit.isConnected, 'the button was re-armed afterwards');

/* ── 2. the plan is printed, and it cannot be edited ────────── */
console.log('the planned day is printed and cannot be changed on the row');
window.location.hash = '#/orders';
await sleep(50);
const openBtn = q('[data-act="open-order"]') || q('[data-open]');
if (openBtn) openBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await sleep(150);
const planChip = qa('.stage-plan .date-chip');
ok(planChip.length > 0, 'the planned day is shown as a chip');
ok(qa('[data-stage-input]').length === 0, 'no stage row offers a date field');
ok(qa('.stage-plan input').length === 0, 'the planned day is not editable');
ok(qa('.stage-plan label, .stage-plan button').length === 0, 'the planned day is not clickable');

/* ── 3. mark done writes today, never an empty date ─────────── */
console.log('the Purchase desk marks done today, never with an empty date');
window.location.hash = '#/purchase';
await sleep(100);
const markBtn = qa('.desk-stage-actions [data-act="stage-set"]').find((b) => b.getAttribute('data-stage') === 'mat');
ok(!!markBtn, 'the Purchase desk has the mark-done button');
if (markBtn) {
  markBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(400);
  const last = posted[posted.length - 1];
  ok(!!last, 'the write went out');
  ok(!!last && last.date === '2026-11-25', 'it sent today, not an empty date', JSON.stringify(last));
}

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
