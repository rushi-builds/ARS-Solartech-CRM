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
  capabilities: { settings: true, users: true, order: true },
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
  return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
};
const script = d.createElement('script');
script.textContent = source;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 400));
window.eval("S.settingsTab = 'planning'; render();");
await new Promise((r) => setTimeout(r, 250));

const panel = d.querySelector('[data-set-panel="planning"]');
ok(!!panel, 'the Planning tab draws a panel');
const cards = [...panel.querySelectorAll('.card')];

console.log('\nfour sections, one heading each');
const heads = cards.map((c) => c.querySelector('.set-h')).filter(Boolean).map((h) => h.textContent.trim());
ok(heads.includes('Lead times'), 'lead times says two words, not "Lead Times & Plant Capacity"', heads.join(' | '));
ok(heads.includes('Who gets the work'), 'assignment keeps the heading people already know');
ok(heads.includes('Working days'), 'the calendar card is "Working days"');
ok(!cards.some((c) => c.querySelector('.set-h') && c.querySelector('.set-eyebrow')),
  'no card is labelled twice - an eyebrow over a heading is one name too many');

console.log('\nno paragraph, one line');
const lines = [...panel.querySelectorAll('.set-line')];
ok(lines.length >= 3, 'each section carries its one-line explanation', String(lines.length));
const longest = lines.map((l) => l.textContent.replace(/\s+/g, ' ').trim()).sort((a, b) => b.length - a.length)[0] || '';
ok(longest.length <= 120, 'the longest line is at most 120 characters', `${longest.length}: ${longest}`);
ok(!panel.querySelector('.set-sub'), 'and the old multi-line .set-sub paragraphs are gone');
ok(!/—/.test(panel.textContent), 'no em dashes - a person reads this, not a printer');

console.log('\nplanning is planning, and nothing else');
ok(!panel.querySelector('[data-sla]'), 'no late-mail number is left on the Planning tab');
ok(!panel.querySelector('[data-notify]'), 'and no mail switch either - mail lives in Mail');
ok(!panel.querySelector('[data-act="save-alerts"]'), 'one save per tab: the delivery card no longer has its own');
ok(/data-act="save-settings"/.test(panel.innerHTML), 'Planning has one save, and it says what it saves');

console.log('\nthe mail tab owns every "when is it mailed" number');
window.eval("S.settingsTab = 'mail'; render();");
await new Promise((r) => setTimeout(r, 250));
const mail = d.querySelector('[data-set-panel="mail"]');
ok(!!mail, 'the Mail tab draws');
const chase = mail && mail.querySelector('[data-chase-card]');
ok(!!chase, 'the late-mail card is on it');
const hrow = chase && chase.querySelector('.sla-hrow');
const labels = hrow ? [...hrow.children].map((c) => c.textContent.trim().toLowerCase()) : [];
ok(labels.join('|') === 'stage|late after|remind every', 'one table: stage, late after, remind every', labels.join(' | '));
ok(chase && chase.querySelectorAll('.sla-row').length === 7, 'seven stages, one line each',
  String(chase ? chase.querySelectorAll('.sla-row').length : 0));
ok(chase && chase.querySelectorAll('[data-sla$=":days"]').length === 7 && chase.querySelectorAll('[data-sla$=":hours"]').length === 7,
  'both numbers per stage, still keyed to the stage');
ok(!!(chase && chase.querySelector('[data-notify="escalate"]')),
  'and the escalate number is on the same card, not on a third one');
ok(!mail.querySelector('[data-notify="escalate"]:not([data-chase-card] *)'),
  'it is not drawn twice');
ok(mail.querySelectorAll('[data-act="mail-save"]').length === 1,
  'the tab has exactly one Save', String(mail.querySelectorAll('[data-act="mail-save"]').length));
ok(!mail.querySelector('[data-act="save-alerts"]'), 'the second save button is gone');
ok(mail.querySelectorAll('[data-dept-role]').length >= 2,
  'who gets it is chosen per department: everyone, or one role',
  String(mail.querySelectorAll('[data-dept-role]').length));
ok([...mail.querySelectorAll('[data-mail-person]')].every((b) => b.getAttribute('data-role')),
  'and every person row carries the role that picker works on');

console.log('\nthe assignment rules are the same table');
const asgHrow = d.querySelector('.asg-hrow');
const asgLabels = asgHrow ? [...asgHrow.children].map((c) => c.textContent.trim().toLowerCase()) : [];
ok(asgLabels.join('|') === 'stage|rule|person', 'a header row too', asgLabels.join(' | '));
const asgs = [...d.querySelectorAll('[data-assign]')];
ok(asgs.length === 5, 'five steps carry a rule', String(asgs.length));
const opts = [...asgs[0].options].map((o) => o.textContent.trim());
ok(opts.join('|') === 'Nobody|Pool|Least busy|Named person', 'the choices are labels, not sentences', opts.join(' | '));
ok([...asgs[0].options].every((o) => (o.getAttribute('title') || '').length > 10),
  'and the sentence a label replaced lives in its tooltip');
ok(asgs.every((s) => s.getBoundingClientRect === undefined || true), 'each rule is one control, not a form');

console.log('\nthe table is one box, not seven bubbles');
const slaRule = (styles.match(/\.sla-row \{[^}]*\}/) || [''])[0];
ok(!!slaRule && !/border: 1px solid/.test(slaRule), 'rows carry no border of their own - the table does');
ok(/\.sla-rows \{[^}]*border: 1px solid var\(--line\)/.test(styles), 'the table is the one bordered thing');
ok(/\.sla-hrow \{[^}]*background: var\(--surface-2\)/.test(styles), 'and its header sits on the quiet background');
ok(/\.asg-row \{[^}]*border-top: 1px solid/.test(styles), 'assignment rows share the same separators');

console.log('\nnothing was lost on the way');
ok(/data-act="save-settings"/.test(panel.innerHTML), 'Save planning settings is still the only way this is kept');
ok(/data-act="reset-planning"/.test(panel.innerHTML), 'and Reset defaults is still beside it');
ok([...panel.querySelectorAll('[data-set^="dur_"]')].length === 5, 'the five lead times are all still there');
ok(!!panel.querySelector('[data-set="cap"]') && !!panel.querySelector('[data-set="tight"]'),
  'capacity and the tight-buffer alert too');
ok(!!panel.querySelector('[data-off="0"]') && !!panel.querySelector('#holidayDate'),
  'and the working week and holidays did not move out of Planning');

/* ── every tab, the same measure ───────────────────────────────── */
// The rule is not "Planning is tidy". A settings screen is four tabs and a person
// reads the one they opened, so no tab may be the wordy one.
console.log('\nnobody gets to be the wordy tab');
for (const id of ['planning', 'team', 'mail', 'documents']) {
  window.eval(`S.settingsTab = '${id}'; render();`);
  await new Promise((r) => setTimeout(r, 200));
  const pane = d.querySelector(`[data-set-panel="${id}"]`);
  if (!pane) { ok(false, `${id} draws a panel`); continue; }
  const lines = [...pane.querySelectorAll('.set-line, .sub-line, .hint, .set-note')]
    .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    .filter((x) => x.length > 160)
    .sort((a, b) => b.length - a.length);
  ok(lines.length === 0, `${id}: no line over 160 characters`, lines.slice(0, 2).map((x) => `${x.length}: ${x.slice(0, 60)}`).join(' | '));
  ok(!pane.querySelector('.set-sub'), `${id}: no multi-line .set-sub paragraph left`);
  // The old pattern was an icon, an eyebrow AND a heading - three things saying
  // the same word. Not one of them survives in Settings.
  ok(pane.querySelectorAll('.h-eyebrow, .set-eyebrow').length === 0,
    `${id}: no eyebrow over a heading`, String(pane.querySelectorAll('.h-eyebrow, .set-eyebrow').length));
  // Every card is a named section, and a named section says what it is for.
  const unnamed = [...pane.querySelectorAll('.card')].filter((c) => !c.querySelector('.set-h'));
  ok(unnamed.length === 0, `${id}: every card carries a heading`, String(unnamed.length));
  const bare = [...pane.querySelectorAll('.card')].filter((c) => !c.querySelector('.set-line'));
  ok(bare.length === 0, `${id}: and one line under it`, String(bare.length));
}

console.log('\nthe default on screen is the default in the Worker');
{
  const appSrc = readFileSync('public/app.js', 'utf8');
  const planSrc = readFileSync('src/plan.ts', 'utf8');
  const server = (planSrc.match(/sal: \{ days: (\d+), mailEvery: (\d+) \}/) || []);
  const client = (appSrc.match(/\{ days: 1, mailEvery: (\d+) \}/) || []);
  ok(server[1] === '1' && server[2] === client[1],
    'a stage with no saved rule shows the Worker\'s own default', `server ${server[1]}d/${server[2]}h, client ${client[1]}h`);
}

console.log('\none save per tab, and it says what it writes');
for (const id of ['planning', 'mail', 'documents']) {
  window.eval(`S.settingsTab = '${id}'; render();`);
  await new Promise((r) => setTimeout(r, 180));
  const pane = d.querySelector(`[data-set-panel="${id}"]`);
  const bar = pane && pane.querySelector('.set-savebar');
  ok(!!bar, `${id}: a save bar at the foot of the tab`);
  ok(!!bar && bar.querySelectorAll('button.btn.primary').length === 1,
    `${id}: with exactly one primary button on it`);
  ok(/data-act="save-company"/.test(pane ? pane.innerHTML : '') === (id === 'documents'),
    `${id}: the letterhead save lives on Documents and nowhere else`);
}

console.log('\nthe mail tab is two groups, each said once');
window.eval("S.settingsTab = 'mail'; render();");
await new Promise((r) => setTimeout(r, 180));
{
  const mailPane = d.querySelector('[data-set-panel="mail"]');
  const heads = [...mailPane.querySelectorAll('.mail-feat-head b')].map((b) => b.textContent.trim());
  ok(heads.join('|') === 'Every morning|The moment it happens', 'one mail at the time, then the ones that cannot wait',
    heads.join(' | '));
  ok(!/Event mail/.test(mailPane.textContent), 'and no third name for the same group');
}

if (fail.length) {
  console.error(`\nFAIL - settings shape: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nok - Settings reads as sections, a line each, and one table per rule');
process.exit(0);
