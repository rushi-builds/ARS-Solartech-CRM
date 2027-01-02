/**
 * The account half of Settings: what a person can do for themselves.
 *
 * Until this existed, a password could only be changed by asking an admin to
 * reset it (the route was there; nothing called it), and a name could only be
 * changed by someone with the Users power. Settings itself was an admin page,
 * so an Editor who was given it saw the mail server, the backup button and the
 * planning inputs - disabled, but present.
 *
 * Two screens are rendered here with the same code the browser runs:
 *
 *   · a Viewer - their own account, their requests, the SOP, and nothing they
 *     cannot move;
 *   · the Owner - the same account card, with the workspace cards still there.
 *
 * It also drives both dialogs and reads the requests that reach the Worker, so a
 * field that is drawn but never sent cannot pass by looking right.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2,
    digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in',
    replyTo: '', leadership: ['owner', 'admin'],
  },
};

const base = {
  today: '2026-11-22',
  settings,
  users: [],
  roster: [],
  orders: [], stages: [], dispatches: [], notifications: [],
  meta: {
    channels: { email: true },
    depts: ['Design', 'Production', 'Purchase'],
    // The plan is drawn from the stages the workspace runs; a fixture without
    // them would test an empty table, which is not what a browser ever gets.
    stages: [
      { key: 'des', label: 'Design & BOM', dept: 'Design' },
      { key: 'apr', label: 'Drawing approval', dept: 'Design' },
      { key: 'mat', label: 'Material procurement', dept: 'Purchase' },
      { key: 'ps', label: 'Production start', dept: 'Production' },
      { key: 'pf', label: 'Production finish', dept: 'Production' },
      { key: 'qc', label: 'QC inspection', dept: 'Production' },
      { key: 'dsp', label: 'Packing & dispatch', dept: 'Purchase' },
    ],
  },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  accessRequests: [],
  deptPeople: [],
};

function bootstrapFor(me, capabilities, requests = []) {
  return { ...base, me, capabilities, users: [me], accessRequests: requests };
}

/** Boots public/app.js against a fixture and returns the window plus what it sent. */
async function buildPage(bootstrap) {
  const sent = [];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-11-22', changes: {} }) };
    }
    if (method !== 'GET') {
      sent.push({ method, url, body: opts.body ? JSON.parse(opts.body) : null });
      if (url.includes('/api/me')) {
        return {
          ok: true, status: 200,
          json: async () => ({ ok: true, user: { ...bootstrap.me, ...(opts.body ? JSON.parse(opts.body) : {}) }, revision: '10' }),
        };
      }
      if (url.includes('/api/auth/password')) return { ok: true, status: 200, json: async () => ({ ok: true, signedOut: 2 }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: '10' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, sent };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const VIEWER = { sub: 'u2', name: 'Ravi', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1 };
const OWNER = { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@ars.test', active: 1, accessControl: true };
const NOTHING = { order: false, settings: false, users: false, delete: false, approve: false };
const EVERYTHING = {
  order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true,
  qc: true, dsp: true, disp: true, ovr: true, users: true, settings: true, approve: true, delete: true,
};

console.log('a person with no workspace powers sees their own account');
{
  const { window, sent } = await buildPage(bootstrapFor(VIEWER, NOTHING, [
    { id: 'r1', sub: 'u2', status: 'pending', ask_role: 'Manager', ask_dept: 'Sales', created_at: '2026-11-20T09:00:00Z' },
  ]));
  await wait(150);
  window.location.hash = '#/settings';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);

  // #view, not body: the harness appends app.js as a <script> to the body, and
  // body.textContent would then contain the whole source file - which made every
  // "this card is gone" assertion pass or fail for the wrong reason.
  const text = window.document.querySelector('#view').textContent;
  const toasts = () => (window.document.querySelector('#toasts') || {}).textContent || '';
  const q = (sel) => window.document.querySelector(sel);

  ok(!!q('.me-card'), 'the account card is there');
  ok(!!q('[data-act="edit-profile"]'), 'with Edit profile');
  ok(!!q('[data-act="change-my-password"]'), 'with Change password');
  ok(!!q('.me-actions a[href="#/sessions"]'), 'and a way to their devices');
  ok(/The SOP/.test(text), 'the SOP is still readable');
  ok(/My requests/.test(text), 'and what they have asked for is on their own page');
  ok(/Waiting/.test(text), 'a pending request shows as waiting');

  // The plan is drawn, because a shop reads its own timings - but every field
  // is disabled and there is nothing to save. A hidden page teaches nothing.
  const durBox = q('[data-set="dur_des"]');
  ok(!!durBox && durBox.disabled, 'the planning numbers are drawn disabled, not hidden');
  ok(!!q('.lock-chip'), 'and the section carries one lock, and no sentence');
  ok(!/<h3 class="set-h" style="margin:0">Email<\/h3>/.test(text), 'no mail server card');
  ok(!/Backup & import/.test(text), 'no backup card');
  ok(!/WhatsApp, webhook/.test(text), 'no delivery card');
  ok(!q('[data-act="save-settings"]'), 'no save button for a page they cannot save');
  ok(/Your account, your password/.test(q('#pageSub').textContent), 'the subtitle describes their page', q('#pageSub').textContent);

  // The dialogs are the part that looks fine and does nothing when it is wrong.
  q('[data-act="edit-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  const form = q('#modalForm');
  ok(!!form, 'Edit profile opens a dialog');
  form.querySelector('[name="name"]').value = 'Ravi Kumar';
  form.querySelector('[name="phone"]').value = '+91 90000 00000';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(250);
  const profile = sent.find((r) => r.url.includes('/api/me'));
  ok(!!profile, 'saving sends PATCH /api/me');
  ok(profile && profile.body.name === 'Ravi Kumar' && profile.body.phone === '+91 90000 00000',
    'carrying the name and phone', JSON.stringify(profile && profile.body));
  ok(profile && !('role' in profile.body) && !('dept' in profile.body) && !('active' in profile.body),
    'and nothing an admin owns', JSON.stringify(profile && profile.body));
  ok(/Ravi Kumar/.test(q('#whoName').textContent), 'the header changes at once', q('#whoName').textContent);
  ok(/Profile saved/.test(toasts()), 'and it says so');

  q('[data-act="change-my-password"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  const pwForm = q('#modalForm');
  ok(!!pwForm, 'Change password opens a dialog');
  ok(!!pwForm.querySelector('[name="current"]'), 'with a current-password field');
  ok(!!pwForm.querySelector('[name="next"]'), 'a new password field');
  ok(!!pwForm.querySelector('[name="confirm"]'), 'and a confirmation');
  ok(pwForm.querySelectorAll('.pw-eye').length === 3, 'an eye on each of the three fields',
    String(pwForm.querySelectorAll('.pw-eye').length));
  // The card is drawn to the shop's sketch: four segments, the first red and the
  // rest green, "Forgot password?" alone on the first label, and no paragraph
  // above the fields explaining what the fields already say.
  const meter = pwForm.querySelector('.pw-meter');
  ok(pwForm.querySelectorAll('.pw-meter i').length === 4, 'a four-segment strength meter',
    String(pwForm.querySelectorAll('.pw-meter i').length));
  ok(!!meter && meter.getAttribute('data-tone-mode') === '1', 'the meter the sketch draws');
  const forgot = pwForm.querySelector('[data-act="reset-via-email"]');
  ok(!!forgot, 'and the way out: a forgotten password is reset by email');
  ok(!!forgot && forgot.textContent.trim() === 'Forgot password?', 'named exactly that on the label',
    forgot && forgot.textContent.trim());
  ok(!pwForm.querySelector('.modal-sub') && !pwForm.querySelector('.pw-note'),
    'with no paragraph over the fields and no note under them');
  ok(/Change password/.test((pwForm.querySelector('button[type="submit"]') || {}).textContent || ''),
    'and the button says Change password');
  pwForm.querySelector('[name="current"]').value = 'OldPass123';
  pwForm.querySelector('[name="next"]').value = 'NewPass1234';
  pwForm.querySelector('[name="confirm"]').value = 'NewPass1234';
  pwForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(250);
  const pw = sent.find((r) => r.url.includes('/api/auth/password'));
  ok(!!pw, 'saving sends the password change');
  ok(pw && pw.body.current === 'OldPass123' && pw.body.next === 'NewPass1234',
    'with the current and the new password', JSON.stringify(pw && pw.body));
  ok(/2 other devices signed out/.test(toasts()), 'and reports the devices it signed out');
}

console.log('\nforgotten: the code is mailed to the account, and the six boxes take it');
{
  const { window, sent } = await buildPage(bootstrapFor(VIEWER, NOTHING));
  await wait(150);
  window.location.hash = '#/settings';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(200);
  const doc = window.document;
  doc.querySelector('[data-act="change-my-password"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  doc.querySelector('[data-act="reset-via-email"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(250);
  const forgot = sent.find((r) => r.url.includes('/api/auth/forgot'));
  ok(!!forgot, 'the reset mail is asked for');
  ok(forgot && forgot.body.email === 'ravi@ars.test', 'for the address on this account', forgot && forgot.body.email);
  const otp = doc.querySelectorAll('#modalForm [data-otp] input');   // the gate has boxes of its own now; these are the card's
  ok(otp.length === 6, 'and the six-box code card opens on top of it', String(otp.length));
  ok(!doc.querySelector('#modalForm [name="current"]'), 'the old password is not asked for again');
}

console.log('\na mismatch in the confirmation never reaches the server');
{
  const { window, sent } = await buildPage(bootstrapFor(VIEWER, NOTHING));
  await wait(150);
  window.location.hash = '#/settings';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(200);
  window.document.querySelector('[data-act="change-my-password"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  const form = window.document.querySelector('#modalForm');
  form.querySelector('[name="current"]').value = 'OldPass123';
  form.querySelector('[name="next"]').value = 'NewPass1234';
  form.querySelector('[name="confirm"]').value = 'NewPass9999';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  ok(!sent.some((r) => r.url.includes('/api/auth/password')), 'nothing is sent');
  ok(/do not match/.test((window.document.querySelector('#toasts') || {}).textContent || ''), 'and the dialog says why');
}

console.log('\nthe owner keeps the workspace, and gains the account card');
{
  const { window } = await buildPage(bootstrapFor(OWNER, EVERYTHING));
  await wait(150);
  window.location.hash = '#/settings';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
  const q = (sel) => window.document.querySelector(sel);
  const text = window.document.querySelector('#view').textContent;
  ok(!!q('.me-card'), 'the account card is on the admin page too');
  ok(!!q('[data-set="dur_des"]'), 'planning is still editable');
  ok(/The morning briefing, the alerts, and who gets them/.test(text), 'the dispatch card is still there');
  ok(/Backup & import/.test(text), 'and the backup card');
  ok(!/Request more access/.test(text), 'an owner is not offered a request for more access');
}

/* ── the corner button ─────────────────────────────────────────────────── */
console.log('\nthe corner is the initials, and who you are is behind it');
{
  const { window } = await buildPage(bootstrapFor(OWNER, EVERYTHING));
  await wait(200);
  const q = (sel) => window.document.querySelector(sel);
  const chip = q('.account-chip');
  ok(!!chip, 'the topbar has the account button');
  ok(chip && !/Rushi|owner|Admin/i.test(chip.textContent), 'and it prints no name, role or department',
    chip && chip.textContent.trim());
  ok(chip && !q('.acct-txt') && !q('.account-chip .chev'), 'no name block, no chevron');
  ok(chip && /Rushi/.test(chip.getAttribute('aria-label') || ''), 'the name is still said out loud for a screen reader',
    chip && chip.getAttribute('aria-label'));

  // The menu: identity, the like count, and the three things you do for yourself.
  const likesCalls = [];
  const before = window.fetch;
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    if (url.includes('/likes')) {
      likesCalls.push(url);
      return { ok: true, status: 200, json: async () => ({ likes: 4, liked: false }) };
    }
    return before(path, opts);
  };
  chip.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  const menu = q('#accountMenu');
  ok(menu && !menu.hidden, 'clicking it opens the account menu');
  ok(/Rushi/.test(q('#whoName').textContent), 'with the name');
  ok(/Admin · Owner/.test(q('#acctDept').textContent), 'and department · role right under it in its own line',
    q('#acctDept').textContent);
  ok(/owner@ars.test/.test(q('#acctEmail').textContent), 'and the address');
  ok(likesCalls.some((u) => /\/api\/users\/u1\/likes/.test(u)), 'the like count is read when the menu opens');
  await wait(120);
  ok(/4 likes till date/.test(q('#acctLikes').textContent), 'and it says how many have come in', q('#acctLikes').textContent);
  const acts = [...menu.querySelectorAll('.pop-item')].map((b) => b.getAttribute('data-act') || b.getAttribute('href'));
  ok(acts.includes('my-profile'), 'Your profile is in the menu');
  // One way in, one editor. The card's pencil is where a profile is edited, so
  // the menu does not carry a second "Edit profile" that opens the same form.
  ok(!acts.includes('my-profile-edit'), 'and no second Edit profile beside it');
  ok(acts.includes('signout'), 'and signing out is still the last thing');

  // "Your profile" opens the card that already exists - the one with the heart
  // and the eye/pencil tools - rather than a second profile screen.
  q('[data-act="my-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  ok(!!q('#modalForm .prof2'), 'Your profile opens the person card');
  ok(!!q('#modalForm [data-act="like-person"]'), 'with the heart on it');
  ok(/Admin/.test(q('#modalForm').textContent) && /Owner/.test(q('#modalForm').textContent)
    || /Admin · Owner/.test(q('#modalForm').textContent), 'and department and role on the card');

  // The card's own pencil is the editor - the same form Users & roles opens,
  // with this account's values already in it.
  const pencil = q('#modalForm [data-act="edit-person"]');
  ok(!!pencil, 'the card carries a pencil', pencil ? pencil.getAttribute('title') : 'no pencil');
  if (pencil) {
    pencil.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await wait(200);
    const nameField = q('#modalForm input[name="name"]');
    ok(!!nameField, 'and it opens the edit form');
    ok(nameField && /Rushi/.test(nameField.value), 'with the name already in it',
      nameField ? nameField.value : 'no field');
    ok(!!q('#modalForm input[name="phone"]'), 'and the rest of the fields, not a smaller form');
  }
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
