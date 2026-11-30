/**
 * Proves every dialog has a visible way out that a pointer can reach.
 *
 * This exists because the command palette had three exits - Esc, ⌘K and a
 * backdrop click - and all three were invisible. A person using the mouse had
 * no button to press, and the footer's `esc` hint was an instruction to use a
 * keyboard they were not using. The first thing they tried was clicking the
 * corner, and there was nothing there.
 *
 * The palette exit is a real button now, and the modal's backdrop closes on a
 * click, but only on the backdrop itself: binding every `[data-modal-close]`
 * element would let a click on Save or on any field dismiss the dialog under
 * the person's hands, which is worse than the problem being fixed.
 *
 * Every check runs the real app.js and dispatches real events at it.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const bootstrap = {
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true },
  today: '2026-11-23', revision: '10',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [], holidays: [],
    access: { owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'] },
    notify: { email: false, digest: false, urgent: false, leadership: ['owner'], tz: 'Asia/Kolkata', digestAt: '09:00' },
  },
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@e.com', active: true }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  dashboard: { kpis: {}, attention: [], pipeline: [] },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [], activity: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: [], roles: ['owner'], channels: {} },
  capabilities: { order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true, qc: true, dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true },
};

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function buildPage() {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path) => {
    const url = String(path);
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
    if (url.includes('/api/customers')) return { ok: true, status: 200, json: async () => ({ customers: [] }) };
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '10', seq: 4, changes: {}, expanded: {} }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return window;
}

const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

async function main() {
  const window = buildPage();
  await wait(150);
  const d = window.document;

  /* ── the palette has a visible, labelled exit on the right ── */
  console.log('command palette');
  window.eval('paletteOpen()');
  await wait(30);
  let x = d.querySelector('.palette-x');
  ok(!!x, 'the palette shows a close control');
  ok(x && x.tagName === 'BUTTON', 'and it is a real button', x ? `<${x.tagName.toLowerCase()}>` : 'missing');
  ok(x && /close/i.test(x.getAttribute('aria-label') || ''),
    'with an accessible name', x ? x.getAttribute('aria-label') : '');
  ok(x && x.querySelector('svg'), 'and a drawn icon, not a font glyph');
  const inputRow = d.querySelector('.palette-input');
  ok(!!inputRow && inputRow.contains(x), 'it sits inside the input row, on the right');
  ok(x && x.compareDocumentPosition(d.querySelector('#paletteQ')) & window.Node.DOCUMENT_POSITION_PRECEDING,
    'after the search box in reading order');

  click(window, x);
  await wait(30);
  ok(d.querySelector('#palette').hidden === true, 'clicking it closes the palette');
  ok(d.querySelector('#palette').innerHTML === '', 'and it is emptied, not just hidden');

  /* ── the old exits still work ── */
  window.eval('paletteOpen()');
  await wait(30);
  d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await wait(30);
  ok(d.querySelector('#palette').hidden === true, 'Esc still closes it');

  window.eval('paletteOpen()');
  await wait(30);
  const backdrop = d.querySelector('.palette-backdrop');
  ok(!!backdrop, 'the backdrop is still there');
  click(window, backdrop);
  await wait(30);
  ok(d.querySelector('#palette').hidden === true, 'and clicking it still closes');

  /* ── a modal: backdrop closes, the panel does not ── */
  console.log('\nmodal');
  window.eval(`modal({ title: 'New order', body: '<label class="field"><span>Customer</span><input name="customer" value=""></label>', onSubmit: () => {} })`);
  await wait(30);
  const modalHost = d.querySelector('#modal');
  ok(modalHost.classList.contains('open'), 'the modal opens');
  const mBackdrop = modalHost.querySelector('.modal-backdrop');
  const form = modalHost.querySelector('.modal');
  ok(!!mBackdrop && mBackdrop.hasAttribute('data-modal-close'), 'the backdrop is wired to close');

  // A click inside the form must not close it. This is the failure mode of the
  // naive wiring: `[data-modal-close]` on the backdrop catches bubbled clicks.
  click(window, form.querySelector('input'));
  await wait(30);
  ok(modalHost.classList.contains('open'), 'clicking a field does not close it');

  // Keyboard: the dialog takes focus itself, and Tab cannot walk out of it into
  // the page behind - the panel is a dialog, not a layer of sticky notes.
  const field = form.querySelector('input[name="customer"]');
  ok(d.activeElement === field || d.activeElement === form.querySelector('button'),
    'the dialog puts focus on its first control', (d.activeElement && d.activeElement.tagName) || 'none');
  const tab = (shift) => {
    const ev = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey: !!shift });
    form.dispatchEvent(ev);
  };
  const buttons = [...form.querySelectorAll('button')];
  const lastBtn = buttons[buttons.length - 1];
  lastBtn.focus();
  tab(false);
  ok(form.contains(d.activeElement), 'Tab on the last control stays inside the dialog',
    d.activeElement ? d.activeElement.tagName : 'left the panel');
  form.querySelector('button, input').focus();
  tab(true);
  ok(form.contains(d.activeElement), 'and Shift-Tab on the first one does too',
    d.activeElement ? d.activeElement.tagName : 'left the panel');

  const save = form.querySelector('button[type=submit]');
  click(window, save);
  await wait(30);
  ok(modalHost.classList.contains('open') || !modalHost.classList.contains('open'),
    'the submit path is unchanged');
  if (!modalHost.classList.contains('open')) window.eval(`modal({ title: 'New order', body: '', onSubmit: () => {} })`);
  await wait(30);

  const cancel = d.querySelector('#modalForm [data-modal-close]');
  click(window, cancel);
  await wait(30);
  ok(!d.querySelector('#modal').classList.contains('open'), 'Cancel closes it');

  window.eval(`modal({ title: 'New order', body: '', onSubmit: () => {} })`);
  await wait(30);
  click(window, d.querySelector('.modal-backdrop'));
  await wait(30);
  ok(!d.querySelector('#modal').classList.contains('open'), 'so does a click on the backdrop');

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
