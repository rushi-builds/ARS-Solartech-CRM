/**
 * "Forgot your password?" - the whole route out of the sign-in screen.
 *
 * There was no way back into an account without an admin: the message under the
 * form said "ask them to reset it", and that was the entire policy. This drives
 * the two dialogs with the real app code and reads what actually reaches the
 * Worker, because a form that looks right and posts nothing is the usual shape
 * of this bug.
 *
 * Also covered: the one honest dead end. If the workspace has no mailbox, the
 * server says so, and the screen must say "ask an admin" instead of leaving
 * somebody waiting for a code that will never arrive.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A signed-out browser, with the two auth endpoints under our control. */
async function buildGate(forgotReply) {
  const sent = [];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (method !== 'GET') sent.push({ url, body });
    if (url.includes('/api/auth/forgot')) {
      return { ok: true, status: 200, json: async () => forgotReply };
    }
    if (url.includes('/api/auth/reset')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, email: body?.email }) };
    }
    // Signed out: the first bootstrap is what shows the gate.
    return { ok: false, status: 401, json: async () => ({ error: 'signin_required', message: 'Sign in required' }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  await wait(150);
  return { window, sent };
}

const q = (w, sel) => w.document.querySelector(sel);
const gateText = (w) => (q(w, '#gate') || {}).textContent || '';
const toasts = (w) => (q(w, '#toasts') || {}).textContent || '';

console.log('the sign-in screen offers a way back in');
{
  const { window } = await buildGate({ ok: true, mail: 'sent' });
  ok(!!q(window, '#forgotLink'), 'there is a "Forgot your password?" link');
  ok(/forgot/i.test(q(window, '#forgotLink').textContent), 'worded as a question a person asks',
    q(window, '#forgotLink').textContent);

  q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  const form = q(window, '#modalForm');
  ok(!!form, 'clicking it opens a dialog');
  ok(/Forgot your password\?/.test(form?.textContent || ''), 'titled clearly');
  ok(!!form?.querySelector('[name="email"]'), 'it asks for the email address');
  ok(/ten minutes/i.test(form?.textContent || ''), 'and says how long the code lasts');
}

console.log('\nthe code is requested, then used');
{
  const { window, sent } = await buildGate({ ok: true, mail: 'sent' });
  q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  let form = q(window, '#modalForm');
  form.querySelector('[name="email"]').value = 'ravi@ars.test';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);

  const ask = sent.find((r) => r.url.includes('/api/auth/forgot'));
  ok(!!ask, 'it posts to /api/auth/forgot');
  ok(ask?.body?.email === 'ravi@ars.test', 'with the address typed', JSON.stringify(ask?.body));

  form = q(window, '#modalForm');
  ok(!!form, 'the second dialog opens by itself');
  ok(/Enter your code/.test(form?.textContent || ''), 'asking for the code', form?.title);
  ok(!!form?.querySelector('[name="code"]'), 'there is a code field');
  ok(!!form?.querySelector('[name="next"]'), 'a new password field');
  ok(!!form?.querySelector('[name="confirm"]'), 'and a confirmation');
  ok(/signed out/i.test(form?.textContent || ''), 'and it says what happens to other devices');

  form.querySelector('[name="code"]').value = '123 456';   // people paste it with a space
  form.querySelector('[name="next"]').value = 'NewPass1234';
  form.querySelector('[name="confirm"]').value = 'NewPass1234';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(250);

  const done = sent.find((r) => r.url.includes('/api/auth/reset'));
  ok(!!done, 'it posts to /api/auth/reset');
  ok(done?.body?.code === '123456', 'with the digits only', JSON.stringify(done?.body));
  ok(done?.body?.email === 'ravi@ars.test', 'and the address, so the server knows whose code');
  ok(done?.body?.next === 'NewPass1234', 'and the new password');
  ok(/Password changed/.test(toasts(window)), 'and it says the password changed', toasts(window));
  ok(q(window, '#loginForm [name="email"]')?.value === 'ravi@ars.test',
    'the sign-in form is filled in, ready for the new password');
  ok(!window.document.querySelector('#modalForm'), 'and the dialog is closed');
}

console.log('\na mismatched confirmation never reaches the server');
{
  const { window, sent } = await buildGate({ ok: true, mail: 'sent' });
  q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  let form = q(window, '#modalForm');
  form.querySelector('[name="email"]').value = 'ravi@ars.test';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  form = q(window, '#modalForm');
  form.querySelector('[name="code"]').value = '123456';
  form.querySelector('[name="next"]').value = 'NewPass1234';
  form.querySelector('[name="confirm"]').value = 'NewPass9999';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  ok(!sent.some((r) => r.url.includes('/api/auth/reset')), 'nothing is sent');
  ok(/do not match/.test(toasts(window)), 'and the reason is shown');
}

console.log('\nwithout a mailbox the screen says so, instead of waiting forever');
{
  const { window } = await buildGate({ ok: true, mail: 'off' });
  q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  const form = q(window, '#modalForm');
  form.querySelector('[name="email"]').value = 'ravi@ars.test';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  ok(/ask an admin/i.test(toasts(window)), 'the message points at an admin', toasts(window));
  ok(!window.document.querySelector('#modalForm'), 'no code dialog opens for a code that cannot arrive');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
