#!/usr/bin/env node
/** Regression test: the enquiry action opens the real form from each sales tab,
 * and the form sends the supported fields without inventing a lead source. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

const STAGES = [
  { key: 'des', label: 'Design', actual: 'Designer', dept: 'Design', no: 1 },
  { key: 'prd', label: 'Production', actual: 'Production', dept: 'Production', no: 2 },
  { key: 'dsp', label: 'Dispatch', actual: 'Dispatch', dept: 'Dispatch', no: 3 },
];
const me = { sub: 'u1', name: 'Amol Sonar', role: 'manager', dept: 'Design', email: 'amol@ars.test', active: 1 };

// Ten live orders: four on the Design desk (two of them on my name), four on
// Production, two waiting to go out.
const plan = [
  ['des', 'Amol Sonar', -5], ['des', 'Amol Sonar', -1], ['des', 'Ravi Deshmukh', 0], ['des', 'Priya', 2],
  ['prd', 'Saurabh', -2], ['prd', 'Saurabh', 1], ['prd', 'Kiran', 3], ['prd', 'Kiran', 4],
  ['dsp', 'Neha', -3], ['dsp', 'Neha', 5],
];
const done = (stage) => (stage === 'prd' ? { des: '2026-11-20' } : stage === 'dsp' ? { des: '2026-11-20', prd: '2026-11-22' } : {});
const orders = plan.map(([stage, who, daysLeft], i) => {
  const meta = STAGES.find((s) => s.key === stage);
  return {
    id: `ARS-2627-${100 + i}`, customer: `Customer ${i}`, mt: 2, status: 'open',
    due_date: '2026-12-20', priority: 'Normal',
    a: done(stage),
    asg: { [stage]: { name: who } },
    live: {
      rag: 'GREEN', stage: meta.label, dept: meta.dept, daysLeft, ragLabel: 'On track',
      balanceMt: 1, progress: 30, bufferDays: 3, daysOverdue: 0,
    },
  };
});

const boot = {
  me, today: '2026-11-27', revision: '5', seq: 5,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { manager: [] }, notify: { email: false, mailMute: [] },
  },
  users: [me], orders, stages: [], dispatches: [], notifications: [], alerts: [],
  accessRequests: [], deptPeople: [], workload: { rows: [], unassigned: 0 },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  meta: { depts: ['Design', 'Production', 'Dispatch'], stages: STAGES, channels: {} },
  capabilities: { settings: true, users: true, order: true },
};


boot.me.role = 'admin';
boot.capabilities.lead = true;
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/sales', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
let savedBody;
window.fetch = async (p, options = {}) => {
  const url = String(p);
  const json = (b) => ({ ok: true, status: 200, json: async () => b });
  if (url.includes('/api/bootstrap')) return json(boot);
  if (url.includes('/api/leads') && options.method === 'POST') { savedBody = JSON.parse(options.body); return json({ ok:true, no:'LD-test' }); }
  if (url.includes('/api/leads')) return json({ leads: [], stages: [], sources: [{key:'phone',label:'Phone'}], reps: [] });
  if (url.includes('/api/delta')) return json({ revision: '5', seq: 5, changes: {} });
  return json({ ok: true });
};
const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
const wait = (ms = 100) => new Promise((r) => setTimeout(r, ms));
await wait(400);
window.eval("S.twoStepSkip = true; S.view = 'sales'; S.sales = {...S.sales, fresh:true, loading:false, rows:[], sources:[{key:'phone',label:'Phone'}]};");
for (const tab of ['board', 'pipeline', 'members', 'desk']) {
  window.eval(`S.dash = {...S.dash, tab:${JSON.stringify(tab)}}; S.lead = {id:null,row:null,touches:[],loading:false,error:'',form:null}; render();`);
  const button = d.querySelector('.dash-new[data-act="lead-new"]');
  ok(!!button, `Enquiry button exists on ${tab}`);
  button?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait();
  ok(!!d.querySelector('[data-lead-field="prospect"]'), `click from ${tab} displays the form`);
  ok(window.eval("S.dash.tab") === 'desk', `click from ${tab} selects Enquiries`);
  ok(!!d.querySelector('.enquiry-dialog[role="dialog"]'), 'a visible enquiry dialog opens');
  ok(d.querySelector('#enquiry-portal')?.parentElement === d.body, 'the fixed overlay is mounted at the viewport, outside animated page containers');
  const prospect = d.querySelector('[data-lead-field="prospect"]');
  prospect.value = 'Unfinished enquiry';
  const dialog = d.querySelector('.enquiry-dialog');
  dialog.scrollTop = 120;
  window.eval('render()');
  ok(d.querySelector('[data-lead-field="prospect"]')?.value === 'Unfinished enquiry', 'repainting preserves typed details');
  ok(d.querySelector('.enquiry-dialog') === dialog && dialog.scrollTop === 120, 'repainting preserves the dialog and its scroll position');
  ok(['email', 'follow_up_on', 'follow_up_time', 'whatsapp', 'city', 'campaign', 'segment', 'priority', 'monthly_bill', 'owner_sub', 'stage'].every((field) => d.querySelector(`[data-lead-field="${field}"]`)), 'the detailed enquiry fields are available');
  ok(d.querySelector('[data-lead-field="source"]')?.value === '', 'source is not invented');
  d.querySelector('.lead-back')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait();
  ok(!d.querySelector('[data-lead-field="prospect"]') && !d.querySelector('#enquiry-portal'), 'Back removes the form and its overlay');
}
window.eval("S.dash = {...S.dash, tab:'board'}; render();");
d.querySelector('.dash-new').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait();
window.eval("S.dash = {...S.dash, tab:'pipeline'}; render();");
ok(!d.querySelector('#enquiry-portal'), 'leaving the Enquiries tab removes the full-screen overlay');
window.eval("S.dash = {...S.dash, tab:'board'}; render();");
d.querySelector('.dash-new').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait();
for (const [name, value] of Object.entries({ prospect: 'Test customer', phone: '+91 98200 11111', whatsapp: '+91 98200 22222', email: 'test@example.com', city: 'Pune', campaign: 'Search', segment: 'Commercial', priority: 'Warm', monthly_bill: '6500', follow_up_on: '2027-01-12', follow_up_time: '11:30', source: 'phone' })) {
  d.querySelector(`[data-lead-field="${name}"]`).value = value;
}
d.querySelector('[data-act="lead-create"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(250);
ok(savedBody?.prospect === 'Test customer', 'Save sends the customer');
ok(savedBody?.phone === '9820011111', 'Save sends ten phone digits');
ok(savedBody?.email === 'test@example.com' && savedBody?.follow_up_on === '2027-01-12', 'Save sends email and follow-up');
ok(savedBody?.source === 'phone', 'Save sends the chosen source');
ok(savedBody?.whatsapp === '9820022222' && savedBody?.city === 'Pune', 'Save sends WhatsApp and city');
ok(savedBody?.campaign === 'Search' && savedBody?.segment === 'Commercial' && savedBody?.priority === 'Warm', 'Save sends campaign, segment and priority');
ok(savedBody?.monthly_bill === 6500 && savedBody?.follow_up_time === '11:30', 'Save sends bill and follow-up time');
console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
dom.window.close();
process.exit(fails ? 1 : 0);
