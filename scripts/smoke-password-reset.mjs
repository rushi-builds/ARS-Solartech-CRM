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
  ok(/Reset password/.test(form?.textContent || '') && /STEP 1 \/ 2/.test(form?.textContent || ''), 'titled clearly with the step');
  ok(!!form?.querySelector('[name="email"]'), 'it asks for the email address');
  ok(/10 min/i.test(form?.textContent || ''), 'and says how long the code lasts');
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
  // The screen names the office, not a role: the person asking has no way to
  // know which login holds the keys, and the sentence used to send them to the
  // wrong desk.
  ok(/ask the office/i.test(toasts(window)), 'the message says who can reset it', toasts(window));
  ok(!window.document.querySelector('#modalForm'), 'no code dialog opens for a code that cannot arrive');
}


/* ── the shape the shop asked for ────────────────────────────────────────
   Two dialogs, drawn like the design: a key, the question, one field; then six
   boxes, the rule under the bar, and the sentence about sessions. The point of
   the checks below is not "it looks nice" - it is that every drawn control does
   something, and the digits that leave the browser are the digits that were
   typed. */
console.log('\nthe two dialogs carry the design, and every part of it works');
{
  const { window, sent } = await buildGate({ ok: true, mail: 'sent' });
  const d = window.document;
  const open = async () => {
    q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await wait(80);
    return q(window, '#modalForm');
  };

  let form = await open();
  ok(!!form?.classList.contains('auth-modal'), 'the dialog is the password dialog, not a generic form');
  ok(!!form?.querySelector('.auth-icon svg'), 'a key mark heads it');
  ok(!!form?.querySelector('.field-ico svg'), 'the email field has the envelope inside it');
  ok(/Email/i.test(form?.textContent || ''), 'the field is labelled Email');
  ok(/Users & roles/i.test(form?.textContent || ''), 'and the quiet note says where an admin resets it');
  const firstSubmit = form?.querySelector('button[type="submit"]');
  ok(/Send code/.test(firstSubmit?.textContent || ''), 'the button says what it sends',
    firstSubmit?.textContent);
  ok(!!firstSubmit?.querySelector('svg'), 'and carries the arrow');
  ok(!!form?.querySelector('.modal-x'), 'the corner closes it');
  ok(/Back to sign in/.test(form?.querySelector('.form-actions [data-modal-close]')?.textContent || ''), 'the back control returns from the dialog');

  form.querySelector('[name="email"]').value = 'ravi@ars.test';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  form = q(window, '#modalForm');
  const boxes = Array.from(form.querySelectorAll('[data-otp] input'));
  ok(boxes.length === 6, 'the code is six boxes, not one field', String(boxes.length));
  ok(boxes.every((b) => b.getAttribute('inputmode') === 'numeric'), 'each one asks a phone for a number pad');
  ok(/sent to/i.test(form.textContent) && /ravi@ars\.test/.test(form.textContent),
    'the code dialog names the address it went to');
  ok(/expires in 10 min/i.test(form.textContent), 'and how long it lives');

  // Typing one digit moves on; typing into the second box lands in the third.
  boxes[0].value = '1';
  boxes[0].dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(d.activeElement === boxes[1], 'one digit and the next box has the cursor');
  boxes[1].value = '2';
  boxes[1].dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(form.querySelector('input[name="code"]').value === '12', 'and the form is keeping the digits');
  ok(boxes[0].classList.contains('on'), 'a filled box is marked as filled');

  // Backspace on an empty box walks back and clears the one before it.
  const ev = new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
  boxes[2].dispatchEvent(ev);
  ok(d.activeElement === boxes[1] && boxes[1].value === '', 'Backspace steps back and clears');

  // A pasted code fills the row in one go.
  const paste = new window.Event('paste', { bubbles: true, cancelable: true });
  paste.clipboardData = { getData: () => '987 654' };
  boxes[0].dispatchEvent(paste);
  await wait(20);
  ok(boxes.map((b) => b.value).join('') === '987654', 'a pasted "987 654" fills all six, digits only',
    boxes.map((b) => b.value).join(''));
  ok(form.querySelector('input[name="code"]').value === '987654', 'and the form agrees');

  // The strength bar, its rule and its verdict.
  const meter = form.querySelector('[data-pw-bar="next"]');
  ok(!!meter && meter.querySelectorAll('i').length === 4, 'the bar has its four segments');
  ok(/At least 8 characters/.test(form.textContent), 'the rule is written under it');
  const next = form.querySelector('[name="next"]');
  // 16 characters and four character classes is what "Strong" means here; the
  // bar is read off the same function the app uses, not a number in the test.
  next.value = 'NewPass1234!abcd';
  next.dispatchEvent(new window.Event('input', { bubbles: true }));
  const lit = Array.from(meter.querySelectorAll('i')).filter((i) => i.classList.contains('on')).length;
  ok(lit === 4, 'a strong password lights all four', String(lit));
  ok(/Strong/.test(form.querySelector('[data-pw-word="next"]')?.textContent || ''),
    'and it says so on the right', form.querySelector('[data-pw-word="next"]')?.textContent);

  // The eye, on both fields.
  const eyes = Array.from(form.querySelectorAll('.pw-eye'));
  ok(eyes.length === 2, 'both password fields can be looked at', String(eyes.length));
  eyes[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  ok(next.type === 'text', 'the eye shows what is typed');
  eyes[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  ok(next.type === 'password', 'and puts it back');

  // The match line answers as you type, not only on submit.
  const confirm = form.querySelector('[name="confirm"]');
  confirm.value = 'NewPass9999';
  confirm.dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(/Passwords must match/.test(form.querySelector('[data-pw-match]')?.textContent || ''),
    'a mismatch is said under the second field');
  confirm.value = 'NewPass1234!abcd';
  confirm.dispatchEvent(new window.Event('input', { bubbles: true }));
  ok(/Passwords match/.test(form.querySelector('[data-pw-match]')?.textContent || ''),
    'and it turns green the moment they agree');
  ok(/signed out/i.test(form.textContent), 'the dialog still says what signing out costs');

  const before = sent.filter((r) => r.url.includes('/api/auth/reset')).length;
  next.value = 'short';
  next.dispatchEvent(new window.Event('input', { bubbles: true }));
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(150);
  ok(sent.filter((r) => r.url.includes('/api/auth/reset')).length === before,
    'a password under eight characters never reaches the server');
  ok(/at least 8/i.test(toasts(window)), 'and the reason is shown', toasts(window).slice(-60));
}

console.log('\nresend sends a second code, to the same address');
{
  const { window, sent } = await buildGate({ ok: true, mail: 'sent' });
  q(window, '#forgotLink').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  let form = q(window, '#modalForm');
  form.querySelector('[name="email"]').value = 'ravi@ars.test';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  form = q(window, '#modalForm');
  const boxes = Array.from(form.querySelectorAll('[data-otp] input'));
  boxes.forEach((b) => { b.value = '9'; });
  form.querySelector('input[name="code"]').value = '999999';
  const asks = sent.filter((r) => r.url.includes('/api/auth/forgot')).length;
  form.querySelector('[data-act="pw-resend"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  const again = sent.filter((r) => r.url.includes('/api/auth/forgot'));
  ok(again.length === asks + 1, 'the resend link asks for another code', `${asks} -> ${again.length}`);
  ok(again[again.length - 1]?.body?.email === 'ravi@ars.test', 'for the same address');
  ok(boxes.every((b) => b.value === '') && form.querySelector('input[name="code"]').value === '',
    'and the row is cleared, ready for the new code');
  ok(/on its way/i.test(toasts(window)), 'with a line saying it is coming', toasts(window).slice(-70));
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
