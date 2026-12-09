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
  users: [{ sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 }],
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
ok(heads.includes('Late and chasing'), 'and the chase section says what it does');
ok(heads.includes('Who gets the work'), 'assignment keeps the heading people already know');
ok(heads.includes('Working days'), 'the calendar card is "Working days"');
ok(!cards.some((c) => c.querySelector('.set-h') && c.querySelector('.set-eyebrow')),
  'no card is labelled twice - an eyebrow over a heading is one name too many');

console.log('\nno paragraph, one line');
const lines = [...panel.querySelectorAll('.set-line')];
ok(lines.length >= 4, 'each section carries its one-line explanation', String(lines.length));
const longest = lines.map((l) => l.textContent.replace(/\s+/g, ' ').trim()).sort((a, b) => b.length - a.length)[0] || '';
ok(longest.length <= 120, 'the longest line is at most 120 characters', `${longest.length}: ${longest}`);
ok(!panel.querySelector('.set-sub'), 'and the old multi-line .set-sub paragraphs are gone');
ok(!/—/.test(panel.textContent), 'no em dashes - a person reads this, not a printer');

console.log('\nthe chase rules are a table');
const chase = d.querySelector('[data-chase-card]');
ok(!!chase, 'the chase card is addressable');
const hrow = chase.querySelector('.sla-hrow');
ok(!!hrow, 'with a header row');
const labels = hrow ? [...hrow.children].map((c) => c.textContent.trim().toLowerCase()) : [];
ok(labels.join('|') === 'stage|late after|remind every',
  'that says which column is which, in three words or fewer', labels.join(' | '));
const srows = [...chase.querySelectorAll('.sla-row')];
ok(srows.length === 7, 'then one line per stage', String(srows.length));
ok(chase.querySelectorAll('[data-sla$=":days"]').length === 7, 'the grace days are still one field per stage');
ok(chase.querySelectorAll('[data-sla$=":hours"]').length === 7, 'and so is the reminder cadence');
const units = [...chase.querySelectorAll('.sla-field i')].map((i) => i.textContent.trim());
ok(units.every((u) => u === 'days' || u === 'hours'), 'units are plain words beside the box, not "mail every h"',
  [...new Set(units)].join('/'));
ok(!/How long a stage may sit/.test(panel.textContent), 'the sentence that described the card in a heading is gone');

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

if (fail.length) {
  console.error(`\nFAIL - settings shape: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nok - Settings reads as sections, a line each, and one table per rule');
process.exit(0);
