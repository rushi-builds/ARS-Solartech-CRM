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
      leadership: ['owner', 'store keeper'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: 'enquiry.arssolartech@gmail.com', testRecipient: 't@b.c',
      mailLimit: 3, digestDays: [false, true, true, true, true, true, true],
    },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi Deshmukh', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u3', name: 'Priya Nair', role: 'editor', dept: 'Design', email: 'priya@ars.test', active: 1 },
    { sub: 'u4', name: 'Amit Shah', role: 'editor', dept: 'Sales', email: 'amit@ars.test', active: 1 },
    { sub: 'u5', name: 'Gone Person', role: 'editor', dept: 'Design', email: 'gone@ars.test', active: 0 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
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
const puts = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  if (url.includes('bootstrap')) {
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrap)) };
  }
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    try { puts.push(JSON.parse(opts.body || '{}')); } catch { puts.push(null); }
  }
  return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
};
const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);

await new Promise((r) => setTimeout(r, 300));
const d = window.document;
const q = (sel) => d.querySelector(sel);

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

console.log('\nthe card icon is drawn, not an empty box');
// `icon('send')` used to have no entry, and the fallback was an empty <svg>,
// which rendered as a blank square in the header.
const badge = d.querySelector('.mail-ico svg');
ok(!!badge, 'the badge has an svg');
ok(!!badge && badge.innerHTML.trim().length > 0, 'and the svg has a shape in it',
  badge ? badge.innerHTML.slice(0, 40) : 'missing');
// Not just "non-empty": the fallback is a visible question-mark box, which is
// better than nothing but still the wrong icon. The badge must draw the paper
// plane, so the check is on the shape itself.
ok(!!badge && badge.innerHTML.includes('M21.5 3.5'), 'and it is the paper plane, not the fallback',
  badge ? badge.innerHTML.slice(0, 30) : 'missing');
const allIcons = [...d.querySelectorAll('.mail-card svg')];
ok(allIcons.every((s) => s.innerHTML.trim().length > 0), 'no icon on the card is empty');

console.log('\ncustom digest roles');
ok(!!q('[data-act="mail-role-add"]'), 'a Custom… chip is offered');
ok(!!q('[data-custom-role-row]'), 'and its input row exists');
ok(q('[data-custom-role-row]')?.hasAttribute('hidden'), 'the row starts hidden');

// add one end to end, the way an operator would
q('[data-act="mail-role-add"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(!q('[data-custom-role-row]')?.hasAttribute('hidden'), 'clicking Custom… reveals the input');
q('[data-custom-role-input]').value = 'Store Keeper';
q('[data-act="mail-role-save"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const made = q('[data-lead-toggle="store keeper"]');
ok(!!made, 'the role becomes a chip');
ok(!!made && made.classList.contains('on'), 'and it is selected');
ok(!!made && made.classList.contains('is-custom'), 'and it is marked as custom');
ok(q('[data-custom-role-row]')?.hasAttribute('hidden'), 'and the input closes');

// a role saved on another machine must show up here without re-saving
ok(!!q('[data-lead-toggle="owner"]'), 'built-in roles are still listed');

console.log('\nwho gets the briefing is a per-person list');
ok(!!q('[data-mail-person]'), 'the roster is rendered');
const people = [...d.querySelectorAll('[data-mail-person]')];
ok(people.length === 4, 'one row per active person with an address (inactive excluded)', String(people.length));
ok(!q('[data-mail-person="u5"]'), 'an inactive account is not listed');
ok(people.some((el) => el.getAttribute('data-mail-person') === 'u2'), 'a designer is listed');

console.log('\nswitching one person off is possible without touching the others');
const ravi = q('[data-mail-person="u2"]');
ok(ravi && ravi.checked, 'Ravi starts on, because he was never muted');
ravi.checked = false;
ok(q('[data-mail-person="u3"]').checked === true, 'turning Ravi off leaves Priya on');

console.log('\na department can be switched in one go');
q('[data-act="mail-dept-none"][data-dept="Design"]')
  .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(!q('[data-mail-person="u2"]').checked && !q('[data-mail-person="u3"]').checked,
  'Design: both off');
ok(q('[data-mail-person="u4"]').checked === true, 'Sales untouched');
q('[data-act="mail-dept-all"][data-dept="Design"]')
  .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(q('[data-mail-person="u2"]').checked && q('[data-mail-person="u3"]').checked,
  'and back on again');

console.log('\nwhat Save sends');
// leave Ravi muted on purpose
q('[data-mail-person="u2"]').checked = false;

console.log('\nand a custom role survives Save');
const saveBtn = q('[data-act="mail-save"]');
if (saveBtn) saveBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 250));
const sentNotify = (puts[puts.length - 1] || {}).notify || {};
ok(Array.isArray(sentNotify.leadership) && sentNotify.leadership.includes('store keeper'),
  'the custom role is in the settings payload', JSON.stringify(sentNotify.leadership));
ok(JSON.stringify(sentNotify.mailMute) === JSON.stringify(['u2']),
  'only the switched-off person is in mailMute', JSON.stringify(sentNotify.mailMute));
ok(sentNotify.digestOnlyWithWork === true, 'and the quiet-morning option saves as on');

console.log('\nsave does not blank fields its card does not own');
const saveSrc = appJs.slice(appJs.indexOf("'save-alerts': async"), appJs.indexOf("'preview-digest'"));
ok(/\.\.\.base/.test(saveSrc), 'the delivery card starts from the saved settings');
for (const key of ['digestAt', 'fromName', 'fromEmail', 'testRecipient', 'tz']) {
  ok(!new RegExp(`^\\s*${key}: val\\(`, 'm').test(saveSrc), `${key} is not written from a missing input`);
}

// The role, in the role's own name. Owner was drawn as "Admin" for a while, on
// the reasoning that one word next to a name is enough; it read as a lie the
// moment an admin compared their chip with their account row. Every screen asks
// roleLabel, so one table decides what all of them say.
console.log('\nrole labels say the real role, Owner included');
ok(!/Owner · Admin/.test(appJs), 'the "Owner · Admin" label is gone');
ok(/owner: 'Owner', admin: 'Admin'/.test(appJs), 'owner reads Owner and admin still reads Admin');
const chip = q('[data-mail-person="u1"]');
const chipRole = chip ? chip.closest('.mail-person').querySelector('.mail-person-role') : null;
ok(chipRole && /Owner/i.test(chipRole.textContent), 'a person chip shows Owner for the owner');
ok(!chipRole || !/Admin/.test(chipRole.textContent), 'and never Admin');
// The picker offers the four an admin hands out. Owner is not one of them: the
// first account already is one, and full control should not be one dropdown
// click away. An account that *is* the owner still reads Owner.
ok(/const list = \['admin', 'manager', 'editor', 'viewer'\];/.test(appJs),
  'the role picker offers Admin, Manager, Editor and Viewer');
ok(!/const list = \['owner', 'admin'/.test(appJs), 'and does not offer Owner as a choice');
ok(/current === 'owner' \? \['owner', \.\.\.presets\] : presets\.slice\(\)/.test(appJs),
  'while an existing owner still reads Owner');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
window.close();
process.exit(fail.length ? 1 : 0);
