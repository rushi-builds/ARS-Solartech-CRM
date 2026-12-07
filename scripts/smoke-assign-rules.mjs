#!/usr/bin/env node
/**
 * Who gets the work.
 *
 * Five steps are somebody's day job and can carry a rule; approval and QC are a
 * pool and never do. Off is the default, because a plant that upgrades on a
 * Monday should not find its drawings handed out by a rule nobody wrote.
 *
 * Two halves. The first reads the three layers that have to agree - the defaults
 * in plan.ts, the sanitiser in the Worker (a typo must not become a mode) and the
 * card in Settings that writes them. The second drives the card itself in a real
 * DOM: five rows, four choices each, a person only when "named" means one, and a
 * save that carries all of it.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const source = readFileSync('public/app.js', 'utf8');
const plan = readFileSync('src/plan.ts', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');
const db = readFileSync('src/db.ts', 'utf8');
const styles = readFileSync('public/styles.css', 'utf8');

console.log('\nthe rule is one truth, in three layers');
{
  const steps = (plan.match(/export const ASSIGN_STAGES = \[([^\]]+)\]/) || [])[1] || '';
  const keys = steps.split(',').map((x) => x.trim().replace(/['"]/g, '')).filter(Boolean);
  ok(keys.join(',') === 'des,mat,ps,pf,dsp', 'the assignable steps are the five day jobs', keys.join(','));
  ok(!keys.includes('apr') && !keys.includes('qc'), 'approval and QC are not among them');
  ok(/mode: 'off' as AssignMode/.test(plan), 'the default rule is Off');
  ok(/assign: \{ \.\.\.DEFAULT_SETTINGS\.assign, \.\.\.\(parsed\.assign \|\| \{\}\) \}/.test(db),
    'a workspace saved before this existed reads back as Off');
  ok(/\['off', 'pool', 'busy', 'named'\]/.test(worker), 'the Worker accepts only the four modes');
  ok(/mode === 'named' \? \(str\(row\?\.sub, 60\) \|\| null\) : null/.test(worker),
    'and remembers a person only for "named"');
  ok(/if \(readAssignees\(row\)\.length\) return null;/.test(worker),
    'the rule never assigns over somebody who already accepted');
  ok(/p\.active && p\.sub && !\['owner', 'admin'\]\.includes/.test(worker),
    'least busy skips inactive accounts, owners and admins');
}

/* ── the card, in a page ──────────────────────────────────────── */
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

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
const puts = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/api/bootstrap')) return json(JSON.parse(JSON.stringify(bootstrap)));
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    let body = null;
    try { body = JSON.parse(opts.body || '{}'); } catch { /* recorded as null */ }
    puts.push(body);
    return json({ ok: true, warnings: [], settings: body });
  }
  return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
};
const script = d.createElement('script');
script.textContent = source;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 400));
window.eval("S.settingsTab = 'planning'; render();");
await new Promise((r) => setTimeout(r, 200));

const click = async (el) => {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
};
const change = async (el, value) => {
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 140));
};

console.log('\nthe card: one row per day job, and nothing else');
const rows = [...d.querySelectorAll('.asg-row')];
ok(rows.length === 5, 'five rows, one per assignable step', String(rows.length));
ok(rows.map((r) => r.querySelector('[data-assign]')?.dataset.assign).join(',') === 'des,mat,ps,pf,dsp',
  'Design, Material, Production start and finish, Dispatch',
  rows.map((r) => r.querySelector('[data-assign]')?.dataset.assign).join(','));
ok(!d.querySelector('[data-assign="apr"]') && !d.querySelector('[data-assign="qc"]'),
  'approval and QC are not on the card');
const modes = rows[0].querySelector('[data-assign]').options.length;
ok(modes === 4, 'four answers per row', String(modes));
ok(rows[0].querySelector('[data-assign]').value === 'off', 'and Off is what a workspace starts on');
ok(rows[0].querySelector('.asg-who')?.hidden === true, 'the person picker is out of the way until it means something');

console.log('\nnamed means one person');
{
  const sel = d.querySelector('[data-assign="des"]');
  await change(sel, 'named');
  const who = d.querySelector('[data-assign="des"]').closest('.asg-row').querySelector('.asg-who');
  ok(who && who.hidden === false, 'picking "A named person" asks who');
  const names = [...who.querySelectorAll('option')].map((o) => o.textContent.trim());
  ok(names.includes('Neha') && names.includes('Ravi'), 'with the Design floor in the list', names.join(' / '));
  ok(!names.includes('Sagar'), 'and nobody from another floor');
  await change(who.querySelector('[data-assign-sub]'), 'd2');
  ok(d.querySelector('[data-assign-sub="des"]').value === 'd2', 'the person is kept');
}

console.log('\nnamed with nobody picked is saved as least busy');
{
  // A second row left on "named" with no person: a rule that assigns to nobody
  // is not a rule, and the answer is the least busy desk, not silence.
  await change(d.querySelector('[data-assign="mat"]'), 'named');
  await click(d.querySelector('[data-act="save-settings"]'));
  ok(puts.length === 1, 'Save sends one request', String(puts.length));
  const sent = puts[0]?.assign || {};
  ok(sent.des?.mode === 'named' && sent.des?.sub === 'd2', 'the named rule travels with its person',
    JSON.stringify(sent.des));
  ok(sent.mat?.mode === 'busy' && !sent.mat?.sub, 'and a named rule with no person becomes least busy',
    JSON.stringify(sent.mat));
  ok(sent.ps?.mode === 'off' && sent.dsp?.mode === 'off', 'the rows left alone stay Off',
    JSON.stringify(sent.ps));
  ok(Object.keys(sent).sort().join(',') === 'des,dsp,mat,pf,ps', 'and no step outside the five is written',
    Object.keys(sent).sort().join(','));
  ok(!!d.querySelector('[data-assign-card]') && /Who gets the work/.test(d.querySelector('[data-assign-card]').textContent),
    'the card is still on the page after saving');
}

if (fail.length) {
  console.error(`\nFAIL - assign rules: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
