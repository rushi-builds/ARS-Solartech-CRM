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
let savedBody; let parseCalls = 0;
window.fetch = async (p, options = {}) => {
  const url = String(p);
  const json = (b) => ({ ok: true, status: 200, json: async () => b });
  if (url.includes('/api/bootstrap')) return json(boot);
  if (url.includes('/api/leads/parse')) { parseCalls++; return window.__parse ? window.__parse() : { ok: false, status: 400, headers: { get: () => null }, text: async () => '', json: async () => ({ error: 'ai_not_configured', message: 'The assistant is not switched on.' }) }; }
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
  ok(['email', 'follow_up_on', 'follow_up_time', 'whatsapp', 'city', 'campaign', 'segment', 'priority', 'mt', 'structure_type', 'owner_sub', 'stage'].every((field) => d.querySelector(`[data-lead-field="${field}"]`)), 'the detailed enquiry fields are available');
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
for (const [name, value] of Object.entries({ prospect: 'Test customer', phone: '+91 98200 11111', whatsapp: '+91 98200 22222', email: 'test@example.com', city: 'Pune', campaign: 'Search', segment: 'Commercial', priority: 'Warm', mt: '6.5', structure_type: 'Ground mount', follow_up_on: '2027-01-12', follow_up_time: '11:30', source: 'phone' })) {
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
ok(savedBody?.mt === 6.5 && savedBody?.structure_type === 'Ground mount' && savedBody?.follow_up_time === '11:30', 'Save sends bill and follow-up time');

// ── redesign: smart paste, duplicate warning, validation, discard guard, Esc ──
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const field = (n) => d.querySelector(`[data-lead-field="${n}"]`);
window.eval("S.sales = {...S.sales, rows:[{id:'L1',no:'LD-1',prospect:'Existing Co',phone:'9820011111',stage:'new',owner_name:'Amol'}]}; S.lead={id:null,row:null,touches:[],loading:false,error:'',form:null}; S.dash={...S.dash,tab:'board'}; render();");
click(d.querySelector('.dash-new')); await wait();
const box = d.querySelector('#eqPaste');
box.value = 'Name: Ravi Patil\nPhone: +91 98200 33333\nCity: Baramati\nNeed 500 kWp ground mount structure, HDG, about 28 MT\nravi@example.com';
fire(box, 'paste'); await wait(60);
ok(field('prospect').value === 'Ravi Patil' && field('contact').value === 'Ravi Patil', 'smart paste fills the name');
ok(field('phone').value === '9820033333' && field('city').value === 'Baramati', 'smart paste fills phone (no +91) and city');
ok(field('kwp').value === '500' && field('mt').value === '28' && field('structure_type').value === 'Ground mount' && field('email').value === 'ravi@example.com', 'smart paste fills kWp, MT, structure and email');
ok(field('coating').value === 'HDG', 'smart paste reads HDG as the coating');
ok(field('whatsapp').value === '' && /Will use the phone number/.test(d.querySelector('#eq-slot-whatsapp').textContent), 'empty WhatsApp says it will use the phone');
field('phone').value = '+91 98200 11111'; fire(field('phone'), 'input');
ok(field('phone').value === '9820011111', 'typing or pasting +91 is stripped to ten digits');
ok(/Already on file/.test(d.querySelector('#eqDup').textContent), 'a number already on file is warned about');
window.eval("S.d.orders = [1,2,3].map((i) => ({ id: 'O' + i, kwp: 100, mt: 4, structure_type: 'Ground mount' }))");
field('mt').value = ''; fire(field('mt'), 'input');
ok(d.querySelector('[data-act="lead-est"]')?.dataset.mt === '20', 'a size with no tonnage offers MT from the shop own past orders');
window.eval("S.d.orders = []");   // stand-ins have no `live` block; the page behind must not see them
field('prospect').value = ''; fire(field('prospect'), 'input'); savedBody = null;
click(d.querySelector('[data-act="lead-create"]')); await wait(60);
ok(savedBody === null && field('prospect').getAttribute('aria-invalid') === 'true', 'saving without a name is stopped, next to the field');
field('prospect').value = 'Ravi'; fire(field('prospect'), 'input'); field('phone').value = '12345'; fire(field('phone'), 'input');
click(d.querySelector('[data-act="lead-create"]')); await wait(60);
ok(savedBody === null && /10-digit/.test(d.querySelector('#eq-slot-phone').textContent), 'a short phone number is stopped');
window.confirm = () => false; click(d.querySelector('.lead-back')); await wait(60);
ok(!!d.querySelector('#enquiry-portal'), 'closing a typed draft asks first, and Cancel keeps it');
window.confirm = () => true; click(d.querySelector('.lead-back')); await wait(60);
ok(!d.querySelector('#enquiry-portal'), 'and confirming closes it');
click(d.querySelector('.dash-new')); await wait();
d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(60);
ok(!d.querySelector('#enquiry-portal'), 'Esc closes a clean sheet');


// ── live brief, repeat customer, suggestions, assistant fill ──
const jsonOk = (b) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '', json: async () => b });
click(d.querySelector('.dash-new')); await wait();
ok(parseCalls === 0, 'a message the quick reader read in full costs no assistant question');
window.eval("S.sales.rate = 50000; S.d.orders = Array.from({ length: 9 }, (_, i) => ({ id: 'O' + i, customer: 'Sunrise EPC Pvt Ltd', kwp: 100 * (i + 1), mt: 4 * (i + 1), structure_type: 'Ground mount', po_date: '2026-11-1' + (i % 9) }))");
field('prospect').value = 'Sunrise EPC Private Limited'; fire(field('prospect'), 'input');
const brief = () => d.querySelector('#eqBriefBody').textContent;
ok(/Known customer/.test(brief()) && /9 orders/.test(brief()), 'a company in the order book is recognised however it is spelled');
ok(!!d.querySelector('[data-act="lead-suggest"][data-field="priority"][data-value="Hot"]'), 'a repeat customer gets a priority suggestion with its reason');
click(d.querySelector('[data-act="lead-suggest"][data-field="priority"]'));
ok(field('priority').value === 'Hot', 'tapping the suggestion sets it');
click(d.querySelector('[data-act="lead-suggest"][data-field="follow_up_on"]'));
ok(field('follow_up_on').value.length === 10, 'and the suggested call date');
field('kwp').value = '500'; fire(field('kwp'), 'input');
ok(/₹2\.50 Cr/.test(brief()) && /size × shop rate/.test(brief()), 'value is size times the shop rate, and says so');
ok(/from your last 9 orders/.test(brief()), 'steel is guessed from past orders, and says so');
field('phone').value = '9820099999'; fire(field('phone'), 'input');
field('city').value = 'Pune'; fire(field('city'), 'input');
click(d.querySelector('[data-act="lead-pick"][data-field="structure_type"][data-value="Ground mount"]'));
click(d.querySelector('[data-act="lead-pick"][data-field="segment"][data-value="EPC contractor"]'));
click(d.querySelector('[data-act="lead-pick"][data-field="coating"][data-value="HDG"]'));
ok(d.querySelector('#eqScoreNum').textContent === '100' && /Complete/.test(d.querySelector('#eqTier').textContent), 'a complete enquiry reads 100, Complete');
window.eval("S.d.orders = []");   // stand-ins have no `live` block; the page behind must not see them
window.confirm = () => true; click(d.querySelector('.lead-back')); await wait(60);
window.eval("S.sales.rate = 0");
click(d.querySelector('.dash-new')); await wait();
field('prospect').value = 'Typed Co'; fire(field('prospect'), 'input');
window.__parse = async () => jsonOk({ fields: { prospect: 'AI Co', city: 'Pune', contact: 'Amit', follow_up_days: '1', structure_type: 'Carport' }, source: 'ai' });
const box2 = d.querySelector('#eqPaste'); box2.value = 'bhai 100kw carport chahiye pune me kal call karna'; fire(box2, 'paste'); await wait(250);
ok(parseCalls === 1, 'one it could not read in full is passed to the assistant, once, without asking');
ok(field('prospect').value === 'Typed Co', 'the assistant never overwrites what the rep typed');
ok(field('city').value === 'Pune' && field('contact').value === 'Amit' && field('structure_type').value === 'Carport', 'it fills what the pattern reader could not');
ok(field('follow_up_on').value.length === 10, 'a "call tomorrow" in the message sets the call date');
window.__parse = async () => ({ ok: false, status: 502, headers: { get: () => null }, text: async () => '', json: async () => ({ error: 'ai_failed', message: 'down' }) });
d.querySelector('#eqPaste').value = 'mail a@b.co for 100 kw'; click(d.querySelector('[data-act="lead-parse"]')); await wait(60);
ok(!!d.querySelector('#enquiry-portal') && field('prospect').value === 'Typed Co', 'an assistant that is down leaves the sheet as it was');
ok(/Filled: email/.test(d.querySelector('#eqPasteMsg').textContent) && /unavailable/.test(d.querySelector('#eqPasteMsg').textContent), 'and still says what the quick reader filled', d.querySelector('#eqPasteMsg').textContent);
window.confirm = () => true; click(d.querySelector('.lead-back')); await wait(60);

click(d.querySelector('.dash-new')); await wait();
let finishOld;
window.__parse = () => new Promise((resolve) => { finishOld = resolve; });
const oldBox = d.querySelector('#eqPaste'); oldBox.value = 'A customer message with sufficient length'; fire(oldBox, 'paste'); await wait(60);
oldBox.value = 'A newer customer message'; fire(oldBox, 'input');
finishOld(jsonOk({ fields: { contact: 'Stale contact' }, source: 'ai' })); await wait(100);
ok(field('contact').value !== 'Stale contact', 'a late assistant response cannot fill a newer message');
window.confirm = () => true; click(d.querySelector('.lead-back')); await wait(60);

// ── enquiry -> quotation draft ──
const qd = window.eval("leadToQuote({ id: 'L9', no: 'LD-9', prospect: 'Sunrise EPC', project: 'Solapur park', structure_type: 'Ground mount', coating: 'HDG', kwp: 2000, mt: 85, contact: 'Ravi', phone: '9820011111', city: 'Solapur' })");
ok(qd.quote.lead_id === 'L9' && qd.quote.customer === 'Sunrise EPC' && qd.quote.structure_type === 'Ground mount' && qd.quote.mt === 85, 'a quotation draft carries the enquiry, its customer, structure and tonnage');
ok(qd.lines[0].qty === 85 && qd.lines[0].unit === 'MT' && /HDG Ground mount solar mounting structure for 2000 kWp/.test(qd.lines[0].description), 'its first line is the structure, in MT');
ok(qd.lines[0].rate === '', 'and the price is left for a person to set');

console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
dom.window.close();
process.exit(fails ? 1 : 0);
