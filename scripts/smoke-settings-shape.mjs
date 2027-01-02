#!/usr/bin/env node
/**
 * The shape of Settings.
 *
 * A settings screen is read, not studied: a person opens it to change one number
 * and closes it. So the rule these checks hold is a copy rule, and it is the one
 * that broke: a section heading plus one line, a control per stage in a table,
 * and no paragraph anywhere. The old Planning tab was four lines of explanation
 * above seven identical "1 / 4" boxes, which is how a control stops being read.
 *
 * Checked in a real DOM, off the same bootstrap the assign-rules smoke uses, so
 * it fails when the markup drifts and not when a comment changes.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const source = readFileSync('public/app.js', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');
const html = readFileSync('public/index.html', 'utf8');

/* ── the page ─────────────────────────────────────────────────── */
const stages = [
  { key: 'des', label: 'Design & BOM', dept: 'Design' },
  { key: 'mat', label: 'Material procurement', dept: 'Purchase' },
  { key: 'ps', label: 'Production start', dept: 'Production' },
  { key: 'apr', label: 'Drawing approval', dept: 'Design' },
  { key: 'pf', label: 'Production finish', dept: 'Production' },
  { key: 'qc', label: 'QC inspection', dept: 'QA / QC' },
  { key: 'dsp', label: 'Packing & dispatch', dept: 'Dispatch' },
];
const bootstrap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1, accessControl: true },
  today: '2026-11-25', revision: '1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: {}, accessPeople: {}, accessCustom: [],
    company: { name: 'ARS', gstin: '', address: '', city: '', state: '', pincode: '', phone: '', email: '' },
    notify: {
      email: true, whatsapp: false, webhook: '', escalate: 2,
      digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', urgent: true,
      leadership: ['owner'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, true, true, true, true, true, true], mailMute: [],
      digestOnlyWithWork: true, aiWording: true, noticeAuto: false,
      notices: [], adminReport: true, salesMail: true, turnMail: true, adminInstant: true,
      routes: { briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' } },
    },
    stageSla: {}, assign: {},
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 },
    { sub: 'u2', name: 'Neha', role: 'editor', dept: 'Design', email: 'neha@ars.test', active: 1 },
    { sub: 'u3', name: 'Ravi', role: 'viewer', dept: 'Design', email: 'ravi@ars.test', active: 1 },
    { sub: 'u4', name: 'Sagar', role: 'manager', dept: 'Purchase', email: 'sagar@ars.test', active: 1 },
  ],
  deptPeople: [
    { id: 'p1', dept: 'Design', name: 'Neha', email: 'neha@ars.test', sub: 'd1', sort: 0 },
    { id: 'p2', dept: 'Design', name: 'Ravi', email: 'ravi@ars.test', sub: 'd2', sort: 1 },
    { id: 'p3', dept: 'Purchase', name: 'Sagar', email: 'sagar@ars.test', sub: 'b1', sort: 0 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], stakeholders: [], workload: [], escalations: [], tags: [], unreadAlerts: 0,
  meta: { stages, depts: ['Design', 'Purchase', 'Production', 'QA / QC', 'Dispatch'], roles: ['owner'], channels: { email: true } },
  // `conn` is the Settings page's second tick: Connections is the last tab, and
  // only the people ticked for it see it.
  capabilities: { settings: true, conn: true, users: true, order: true },
};

const dom = new JSDOM(html, { url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.fetch = async (p) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/api/bootstrap')) return json(JSON.parse(JSON.stringify(bootstrap)));
  if (url.includes('/api/activity')) return json({ activity: [] });
  if (url.includes('/api/account/2fa')) return json({ on: false, recovery_left: 0 });
  return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
};
const script = d.createElement('script');
script.textContent = source;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 400));
const open = async (id) => {
  window.eval(`S.settingsTab = '${id}'; render();`);
  await new Promise((r) => setTimeout(r, 200));
  return d.querySelector(`[data-set-panel="${id}"]`);
};
window.eval("S.settingsTab = 'planning'; render();");
await new Promise((r) => setTimeout(r, 250));

console.log('\nthe page is a person, then a subject');
{
  const page = d.querySelector('#view, main') || d.body;
  const me = d.querySelector('.set-me');
  const tabs = d.querySelector('.set-tabs');
  ok(!!me, 'the profile card is on top');
  ok(!!me && !!me.querySelector('.avatar'), 'with the picture');
  ok(!!me && /Owner/.test(me.textContent), 'the name and the real role');
  const buttons = me ? [...me.querySelectorAll('.me-actions .btn')].map((b) => b.textContent.trim()) : [];
  ok(buttons.slice(0, 3).join('|') === 'View profile|Edit profile|Change password',
    'three things a person does here, named as the button does', buttons.join(' | '));
  ok(!!me && !!me.querySelector('.sec-chip'), 'two-step is one chip, not a card of its own');
  ok(!!tabs && !!(me.compareDocumentPosition(tabs) & window.Node.DOCUMENT_POSITION_FOLLOWING),
    'and the tabs come after it');
}

console.log('\nfour subjects for everybody, three more for the office');
{
  const labels = [...d.querySelectorAll('.set-tab')].map((b) => b.textContent.trim());
  ok(labels.slice(0, 4).join('|') === 'Planning|Mail|Team|Activity',
    'Planning, Mail, Team, Activity - in the order a shop uses them', labels.join(' | '));
  // The workspace tools sit before Connections, and Connections is the last tab
  // of all - it is the one that writes webhook keys, so it goes at the end.
  ok(labels.join('|') === 'Planning|Mail|Team|Activity|Access|Documents|Data|Connections',
    'the workspace tools are before it, and Connections is last', labels.join(' | '));
  ok(d.querySelectorAll('.set-tab .h-eyebrow').length === 0, 'no eyebrow over a tab');
}

console.log('\nPlanning: one row per step, every number in days');
const plan = d.querySelector('[data-set-panel="planning"]');
{
  const heads = [...(plan.querySelector('.ps-head') || plan).children].map((c) => c.textContent.trim());
  ok(heads.join('|') === 'Step|Days|Reminder', 'three questions, in order', heads.join(' | '));
  ok(plan.querySelectorAll('.ps-row').length === 8, 'sales handover and the seven steps, one line each',
    String(plan.querySelectorAll('.ps-row').length));
  ok(plan.querySelectorAll('[data-set^="dur_"]').length === 5, 'a lead time on every step that has one',
    String(plan.querySelectorAll('[data-set^="dur_"]').length));
  ok(!/Late after/.test(plan.textContent), 'no "late after" column: a step is late the day its date passes');
  ok(plan.querySelectorAll('[data-chase]').length === 8, 'one chase answer per step',
    String(plan.querySelectorAll('[data-chase]').length));
  const words = [...plan.querySelectorAll('[data-chase] option')].map((o) => o.textContent.trim());
  ok(words.slice(0, 5).join('|') === 'Auto|Never|Once a day|Twice a day|Custom',
    'five answers, said in words a person uses', [...new Set(words)].join(' | '));
  ok(!/[Hh]rs/.test(plan.textContent), 'and the page never says "hrs"');
  ok(plan.querySelectorAll('[data-notify="escalate"]').length === 1, 'the escalation day, once');
  ok(plan.querySelectorAll('[data-set^="dur_"]').length === 5, 'the five lead times are still here');
  ok(!!plan.querySelector('[data-set="cap"]') && !!plan.querySelector('[data-set="tight"]'),
    'capacity and the tight buffer too');
  ok(!!plan.querySelector('[data-off="0"]') && !!plan.querySelector('#holidayDate'),
    'the working week and holidays did not move');
  ok(!!plan.querySelector('[data-act="sync-holidays"]'), 'India + Maharashtra sync sits beside the holiday add');
  ok(/adjusts each order's buffer on its own/i.test(plan.textContent), 'and the buffer note says a holiday adjusts it by itself');
  ok(plan.querySelectorAll('[data-act="save-settings"]').length === 1, 'one save on the tab');
  ok(!/hrs/i.test(plan.textContent), 'the page never says "hrs"');
}

console.log('\nMail: three answers for a person, the rest folded away');
const mail = await open('mail');
{
  const mm = mail.querySelector('.mm-opts');
  const choices = mm ? [...mm.querySelectorAll('[data-mail-choice]')].map((x) => x.dataset.mailChoice) : [];
  ok(choices.join('|') === 'digest|all|off', 'how much mail I get is three answers, not a wall',
    choices.join(' | '));
  ok(/My mail/.test(mail.textContent) && /Mail log/.test(mail.textContent),
    'my mail, then my log - the two things a person opens this tab for');
  const door = mail.querySelector('details.set-door');
  ok(!!door, 'the workspace mail is one folded section');
  ok(!!door && !door.open, "closed, so the tab opens on the person's own choice");
  ok(!!door && /Administration/.test(door.querySelector('summary').textContent),
    'and it is named Administration, the real place');
  ok(!!door && !!door.querySelector('[data-act="mail-save"]'), 'the mail save lives inside it');
  ok(!door && 0 || !!door && door.querySelectorAll('[data-act="mail-save"]').length === 1,
    'one mail save, not one per card');
  ok(mail.querySelectorAll('input[type="checkbox"][data-mail-self]').length === 0,
    'and the old single switch is gone, replaced by the three answers');
}

console.log('\nTeam: a directory, not a form');
const team = await open('team');
{
  const directory = team.querySelector('.card');
  const fields = directory.querySelectorAll('input:not([type="hidden"]), select, textarea');
  ok(fields.length === 0, 'the directory itself has no box on it', String(fields.length));
  const depts = [...team.querySelectorAll('.team-dept')].map((x) => x.textContent.trim().replace(/\d+$/, ''));
  ok(depts.length >= 3, 'everybody is bucketed by department', depts.join(' | '));
  ok(team.querySelectorAll('.person-tile').length >= 4, 'one card per person',
    String(team.querySelectorAll('.person-tile').length));
  ok(!!team.querySelector('[data-act="add-user"]'), 'adding a person is one button, and only with the power');
  ok(!!team.querySelector('details.set-door'), 'the assignment rules are folded under Administration');
}

console.log('\nActivity: requests and my own changes');
const act = await open('activity');
{
  ok(act.querySelectorAll('input, select, textarea').length === 0, 'a read, not a form');
  ok(/My requests/.test(act.textContent) && /My changes/.test(act.textContent), 'two halves, two headings');
}

console.log('\nnothing says "admin" on a page a person reads');
{
  for (const id of ['planning', 'mail', 'team', 'activity', 'documents', 'data']) {
    const pane = await open(id);
    if (!pane) continue;
    // A role name in a picker and a department called "Super Admin" are data,
    // not copy. The sentence is what this rule is about.
    const clone = pane.cloneNode(true);
    clone.querySelectorAll('option, .team-dept, .badge').forEach((x) => x.remove());
    // "Administration" is a place in the app and is allowed. A department called
    // "Super Admin" is the shop's own data. What is not allowed is the word in a
    // sentence, which is what the page used to be made of.
    const text = clone.textContent.replace(/\s+/g, ' ').replace(/Super Admin/g, '');
    const hits = (text.match(/\bAdmin\b/g) || []).filter(Boolean);
    ok(hits.length === 0, `${id}: no "admin" in the copy`, JSON.stringify((text.match(/.{0,45}[Aa]dmin.{0,45}/g) || [])));
    ok(!/Admin holds this|ask an admin|an admin/i.test(text), `${id}: and no sentence explaining the lock`);
    ok(!/\u2014/.test(text), `${id}: no em dashes`);
    const long = [...pane.querySelectorAll('.set-line, .sub-line, .hint')]
      .map((el) => el.textContent.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 160);
    ok(long.length === 0, `${id}: no line over 160 characters`, long.slice(0, 1).map((x) => x.slice(0, 50)).join(''));
    ok(pane.querySelectorAll('.h-eyebrow, .set-eyebrow').length === 0, `${id}: no eyebrow over a heading`);
  }
}

console.log('\na lock, and nothing else, is what a read-only page shows');
{
  window.eval("S.d.capabilities = {}; S.d.me = { ...S.d.me, role: 'viewer', accessControl: false }; render();");
  await new Promise((r) => setTimeout(r, 220));
  const labels = [...d.querySelectorAll('.set-tab')].map((b) => b.textContent.trim());
  ok(labels.join('|') === 'Planning|Mail|Team|Activity',
    'a viewer gets the four subjects and no Connections tab, because nobody ticked it', labels.join(' | '));
  for (const id of ['planning', 'mail', 'team', 'activity']) {
    const pane = await open(id);
    // The search box is a filter over a list, not a setting: it stays live.
    const fields = [...pane.querySelectorAll('input, select, textarea')]
      .filter((f) => !f.hasAttribute('data-search-input'));
    ok(fields.every((f) => f.disabled || f.type === 'radio' || f.type === 'hidden'),
      `${id}: every field is disabled, and drawn as disabled`,
      String(fields.filter((f) => !f.disabled && f.type !== 'radio').length));
    ok(pane.querySelectorAll('[data-act="save-settings"],[data-act="mail-save"],[data-act="save-assign"]').length === 0,
      `${id}: and there is nothing to save`);
  }
  const locks = d.querySelectorAll('.lock-chip');
  ok(locks.length >= 1, 'the sections that are not theirs carry one lock', String(locks.length));
  ok(locks.length > 0 && !/holds|permission|not allowed/i.test(d.querySelector('.set-me').textContent + [...locks].map((l) => l.textContent).join(' ')),
    'and the lock says a place, not a complaint');
  ok([...locks].every((l) => l.dataset.act === 'locked'), 'pressing it answers with the same word');
}

console.log('\nthe default on screen is the default in the Worker');
{
  const appSrc = readFileSync('public/app.js', 'utf8');
  const planSrc = readFileSync('src/plan.ts', 'utf8');
  const server = (planSrc.match(/sal: \{ days: (\d+), mailEvery: (\d+), chase: '([a-z]+)' \}/) || []);
  ok(server[1] === '0' && server[2] === '24' && server[3] === 'auto',
    'a step with no saved rule is late from its date and chased by the app', server[0] || 'missing');
  const modes = (appSrc.match(/const CHASE_HOURS = \{([^}]*)\}/) || ['', ''])[1];
  ok(/auto: 24/.test(modes) && /never: 0/.test(modes) && /daily: 24/.test(modes) && /twice: 12/.test(modes),
    'and the page agrees with that answer, answer by answer', modes.trim());
}


console.log('\nPlanning calendar: the month at a glance');
{
  window.eval(`localStorage.setItem('arsHolMH', JSON.stringify({ day: '2026-11-25', items: [{ date: '2026-11-28', name: 'Test Holiday' }, { date: '2026-11-26', name: 'Second Holiday' }] })); S.d.settings.holidays = ['2026-11-28'];`);
  const calPane = await open('planning');
  const cal = calPane && calPane.querySelector('.hol-cal');
  ok(!!cal, 'the month grid sits in the holidays block');
  const addedCell = cal && cal.querySelector('[data-date="2026-11-28"]');
  ok(!!addedCell && /Test Holiday/.test(addedCell.textContent), 'an added holiday shows its name on its date',
    addedCell ? addedCell.textContent.trim().slice(0, 60) : 'missing');
  ok(!!addedCell && addedCell.classList.contains('is-hol'), 'and wears the holiday tint');
  const listedCell = cal && cal.querySelector('[data-date="2026-11-26"]');
  ok(!!listedCell && /Second Holiday/.test(listedCell.textContent) && !listedCell.classList.contains('is-hol'),
    'a listed holiday not yet added shows its name plain');
  ok(!!cal && !!cal.querySelector('.hol-cal-day.is-today[data-date="2026-11-25"]'), 'today wears the mark');
  ok(!!cal && !!cal.querySelector('#holPanchang'), 'and the panchang line waits under the grid');
  window.eval(`S.d.settings.holidays = []; localStorage.removeItem('arsHolMH');`);
}

if (fail.length) {
  console.error(`\nFAIL - settings shape: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nok - Settings is a profile card, four subjects, and a lock where it is not yours');
process.exit(0);
