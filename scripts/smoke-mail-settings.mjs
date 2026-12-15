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
  me: { sub: 'u1', name: 'R', role: 'owner', dept: 'Super Admin', email: 'a@b.c', active: true, accessControl: true },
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

console.log('\nthe visibility block is gone, not hidden');
// It answered "whose mail shows the whole company", which is not a decision
// anybody makes twice - and it sat above the recipient list, so the card read
// as two overlapping answers to "who gets mail". The setting still works; it
// just has no switches.
ok(!q('[data-act="mail-role"]'), 'no role chips are offered');
ok(!q('[data-act="mail-role-add"]'), 'and no Custom… chip either');
ok(!q('[data-custom-role-row]'), 'the custom-role input row is gone with them');
ok(!/Whose mail shows the whole company/.test(d.querySelector('#view').innerHTML),
  'and the words on the card are gone too');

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

const saveBtn = q('[data-act="mail-save"]');
if (saveBtn) saveBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 250));
const sentNotify = (puts[puts.length - 1] || {}).notify || {};
// The list is not on the card any more, so Save must send back exactly what it
// found. Blanking it here would silently widen or narrow every briefing.
ok(Array.isArray(sentNotify.leadership)
  && JSON.stringify(sentNotify.leadership) === JSON.stringify(['owner', 'store keeper']),
  'Save keeps the stored visibility list exactly as it was', JSON.stringify(sentNotify.leadership));
ok(JSON.stringify(sentNotify.mailMute) === JSON.stringify(['u2']),
  'only the switched-off person is in mailMute', JSON.stringify(sentNotify.mailMute));
ok(sentNotify.digestOnlyWithWork === true, 'and the quiet-morning option saves as on');

console.log('\nsave does not blank fields its card does not own');
// The write is scoped to the keys the Mail tab owns. It used to post the whole
// settings object back, so a save here could put back a planning number the
// operator had changed a minute earlier - two cards, one value, last writer wins.
const saveSrc = appJs.slice(appJs.indexOf("'mail-save': async"), appJs.indexOf("'mail-test': async"));
// The chase numbers left this tab with the step timings, so a save here sends
// the mail object alone and the Worker keeps the SLA exactly as it was.
ok(/apiWithDelta\('\/api\/settings', 'PUT', \{ notify \}\)/.test(saveSrc) && !/stageSla/.test(saveSrc),
  'Save sends the mail settings, and nothing else');
const planSrc = appJs.slice(appJs.indexOf("'save-settings': async"), appJs.indexOf("'save-settings'") + 4000);
// The escalation day lives on Planning now (it is a chase number, not a mail
// switch), so the plan save carries exactly that one notify key - never the
// schedule, the switches or who gets it.
const planHead = planSrc.slice(0, planSrc.indexOf('const body'));
ok(/escalate/.test(planHead) && !/digest|digestAt|mailMute|adminReport|alertFromEmail/.test(planHead),
  'and the planning save carries the escalation day and no other mail field');
// Every mail write goes through the notify object. Spreading the whole settings
// object into one of them is what made two cards able to overwrite each other.
const mailWrites = ['saveMailPerson', 'saveNotifyExtra', 'mail-save']
  .map((name) => appJs.slice(appJs.indexOf(`${name.startsWith('save') ? 'function ' : "'"}${name}`),
    appJs.indexOf(`${name.startsWith('save') ? 'function ' : "'"}${name}`) + 1600));
ok(mailWrites.every((src) => !/PUT', \{ \.\.\.S\.d\.settings/.test(src)),
  'no mail save posts the whole settings object');
const fromDom = appJs.slice(appJs.indexOf('function mailNotifyFromDom'), appJs.indexOf('function mailNotifyFromDom') + 2400);
for (const key of ['fromName', 'fromEmail', 'testRecipient', 'tz']) {
  ok(!new RegExp(`^\\s*${key}: val\\(`, 'm').test(fromDom),
    `${key} is not written from an input this card does not have`);
}
// The chase is five answers now, and only Custom draws two numbers: the field
// is bounded, and the save clamps what the field says before it leaves.
ok(/data-sla="\$\{esc\(key\)\}:days"/.test(appJs) && /min="0" max="60"/.test(appJs)
  && /min="1" max="168"/.test(appJs),
  'the custom numbers are bounded on the field as well as in the save');
ok(/Math\.max\(0, Math\.min\(60, Math\.round\(Number\(dEl/.test(appJs)
  && /Math\.max\(1, Math\.min\(168, Math\.round\(Number\(hEl/.test(appJs),
  'and a number outside the range is clamped before the request leaves');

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
// A plant has three or four owners, so Owner is a choice like any other - what
// keeps it safe is the password the grant asks for, not hiding it from the list.
ok(/const list = \['owner', 'admin', 'manager', 'editor', 'viewer'\];/.test(appJs),
  'the role picker offers Owner, Admin, Manager, Editor and Viewer');
ok(/const presets = \['owner', 'admin', 'manager', 'editor', 'viewer'\];/.test(appJs),
  'and every row in the users table offers the same five');
ok(!/throw new Error\('That name is reserved'\)/.test(appJs),
  'typing Owner in the custom-role dialog is no longer a dead end');
ok(/role\.toLowerCase\(\) === 'owner'[\s\S]{0,320}askPromotionPassword\(/.test(appJs),
  'it takes the same password as the dropdown does');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
window.close();
process.exit(fail.length ? 1 : 0);
