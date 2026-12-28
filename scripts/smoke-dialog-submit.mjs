/**
 * The three dialogs that read their own fields on submit.
 *
 * The modal hands a submit `(data, form)`: `data` is the FormData object, not
 * the card. Three dialogs - paste the BOM sheet, the payment terms, entering an
 * order from a quotation - were written as if the first argument were the card,
 * so pressing Save threw `body.querySelector is not a function` and the person
 * got a red FAILED toast with nothing saved. A field with a `name` arrives in
 * `data`; these three read fields that have none (a paste box, percentage
 * boxes, a checkbox inside a warning), so they have to ask the form.
 *
 * This runs the real app.js in a real DOM, presses the real Save on each of the
 * three, and reads the request bodies the screen actually sent.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const bootstrap = {
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true },
  today: '2026-11-23', revision: '10',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [], holidays: [],
    access: { owner: ['approve', 'delete', 'order', 'sal', 'hold', 'des', 'apr', 'das', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp', 'send', 'settings', 'users', 'ovr'] },
    notify: { email: false, digest: false, urgent: false, leadership: ['owner'], tz: 'Asia/Kolkata', digestAt: '09:00' },
  },
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true }],
  orders: [{
    id: 'o1', created_by: 'u1', customer: 'Aarti Solar', project: 'Rooftop 40 kW', mt: 12, rate: 100000, status: 'open',
    value: 1200000, created: '2026-11-01', due: '2026-12-01', pay_advance: 10, pay_before_dispatch: 50,
    pay_after_delivery: 40, stage_state: {}, design: null,
    live: { rag: {}, late: {}, counts: {} }, asg: {}, a: {},
  }],
  stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [] },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: [], roles: ['owner'], channels: {} },
  capabilities: {
    order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true, qc: true,
    dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true,
    hold: true, send: true, das: true,
  },
};

const calls = [];

function buildPage() {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    let body = null;
    try { body = opts.body ? JSON.parse(opts.body) : null; } catch { body = opts.body; }
    calls.push({ url, method: (opts.method || 'GET').toUpperCase(), body });
    // No session: the page paints the gate, so nothing here depends on a whole
    // snapshot being drawn. The dialogs are opened by name below, on a state
    // this file sets, and the only thing under test is what Save sends.
    if (url.includes('/api/bootstrap')) {
      return { ok: false, status: 401, json: async () => ({ error: 'signin_required', needsSetup: false }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, revision: '11', orderId: 'o9', lines: [], totals: null }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return window;
}

/** Press the dialog's own Save button, the way a person does. */
async function save(window) {
  const form = window.document.querySelector('#modalForm');
  const btn = form && form.querySelector('button[type=submit]');
  if (!btn) return false;
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(80);
  return true;
}

const errToasts = (d) => [...d.querySelectorAll('#toasts .toast, #toasts [class*="toast"]')]
  .map((t) => t.textContent.trim())
  .filter((t) => /FAILED|querySelector|not a function/i.test(t));

const lastCall = (match) => [...calls].reverse().find((c) => c.url.includes(match));

async function main() {
  const window = buildPage();
  await wait(250);
  const d = window.document;
  window.eval(`S.d = ${JSON.stringify(bootstrap)}; S.view = 'orders';
    render = () => {}; startSync = () => {}; loadBom = () => {};`);

  console.log('\nthe card is not the first argument');
  ok(!/onSubmit: async \(body\)/.test(appJs),
    'no dialog reads its fields off the first submit argument', 'the first argument is the FormData object');

  console.log('\nnew order quantity in kg');
  ok(window.orderMt(1.2505) === '1.2505' && window.orderMt(0.0005) === '0.0005', 'order quantities retain kilogram precision on screen and papers');
  calls.length = 0;
  window.orderModal();
  const qty = d.querySelector('[name="mt"]');
  const unit = d.querySelector('[name="mt_unit"]');
  ok(unit && unit.value === 'MT', 'MT remains the default');
  d.querySelector('[name="customer"]').value = 'New Solar';
  qty.value = '1250.5'; unit.value = 'kg';
  unit.dispatchEvent(new window.Event('change', { bubbles: true }));
  ok(/1.2505 MT/.test(d.querySelector('[data-order-qty-hint]').textContent), 'conversion is visible');
  await save(window);
  const newOrderCall = lastCall('/api/orders');
  ok(newOrderCall && newOrderCall.body.mt === 1.2505 && !('mt_unit' in newOrderCall.body), 'kg is saved in MT only');
  window.eval('closeModal()');
  window.orderModal({ id: 'o1', created_by: 'u1', customer: 'Existing', mt: 12, design_ready: 'no' });
  ok(d.querySelector('[name="mt_unit"]').value === 'MT' && d.querySelector('[name="mt"]').value === '12', 'existing orders remain in MT');
  window.eval('closeModal()');

  /* ── 1. paste the BOM sheet ── */
  console.log('\npaste the sheet');
  calls.length = 0;
  window.eval(`bomPasteModal('o1')`);
  await wait(60);
  const box = d.querySelector('[data-bom-paste]');
  ok(!!box, 'the paste box is on screen');
  if (box) box.value = 'I1\tP-101\tPost\tC\tGI\t6\t1.2\t2.4\t4';
  const pasted = box ? box.value : '';
  await save(window);
  const pasteCall = lastCall('/bom/paste');
  ok(!!pasteCall && pasteCall.method === 'POST', 'Save posts the sheet');
  ok(pasteCall && pasteCall.body && pasteCall.body.sheet === pasted,
    'the text that was pasted is the text that was sent',
    pasteCall ? JSON.stringify(String(pasteCall.body.sheet).slice(0, 24)) : 'no call');
  ok(errToasts(d).length === 0, 'and nothing failed on the way', errToasts(d).join(' | '));
  window.eval('closeModal()');
  await wait(40);

  /* ── 2. the payment terms ── */
  console.log('\nhow the customer pays');
  calls.length = 0;
  window.eval(`payTermsModal('o1')`);
  await wait(60);
  const set = (k, v) => { const el = d.querySelector(`[data-terms="${k}"]`); if (el) el.value = String(v); };
  set('advance', 20); set('before_dispatch', 50); set('after_delivery', 30);
  await save(window);
  const termCall = lastCall('/pay/terms');
  ok(!!termCall && termCall.method === 'PUT', 'Save puts the terms');
  ok(termCall && termCall.body && termCall.body.terms && termCall.body.terms.advance === 20
    && termCall.body.terms.before_dispatch === 50 && termCall.body.terms.after_delivery === 30,
    'the numbers typed are the numbers sent',
    termCall ? JSON.stringify(termCall.body.terms) : 'no call');
  ok(errToasts(d).length === 0, 'and nothing failed on the way', errToasts(d).join(' | '));
  window.eval('closeModal()');
  await wait(40);

  /* ── 3. enter the order from a quotation whose PO disagrees ── */
  console.log('\nenter the order from the quotation');
  calls.length = 0;
  window.eval(`S.quotes = { rows: [{ id: 'q1', no: 'Q-7', customer: 'Aarti Solar', project: 'Rooftop 40 kW', mt: 12, total: 1200000, po_value: 1240000, status: 'po' }], fresh: true, loading: false, failed: false, error: '', q: '' }; S.qedit = { id: 'q1', quote: null, lines: [], totals: null, today: '', po: null, state: 'draft', next: null };`);
  window.eval(`quoteEnterModal('q1')`);
  await wait(60);
  const tick = d.querySelector('[data-qe-accept]');
  ok(!!tick, 'the PO-value warning offers its tick');
  if (tick) tick.checked = true;
  await save(window);
  const convCall = lastCall('/convert');
  ok(!!convCall && convCall.url.includes('/api/quotes/q1/convert'), 'Save enters the order', convCall ? convCall.url : 'no call');
  ok(convCall && convCall.body && convCall.body.accept_po_value === true,
    'and the tick on the warning travels with it',
    convCall ? JSON.stringify(convCall.body) : 'no call');
  ok(errToasts(d).length === 0, 'and nothing failed on the way', errToasts(d).join(' | '));

  window.close();
}

main()
  .then(() => {
    console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
    process.exit(fail.length ? 1 : 0);
  })
  .catch((e) => {
    console.log('  FAIL threw: ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
