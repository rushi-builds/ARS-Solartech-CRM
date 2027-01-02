#!/usr/bin/env node
/** Drives the enquiry form and the follow-up card in a DOM: what a person sees,
 * what is stopped, and exactly what is sent. */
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
Object.assign(boot.capabilities, { lead: true, lfup: true, lwon: true });
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/sales', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);

// ── a small stand-in for the desk: it keeps rows, and records what it was sent ──
const STAGE = [['new', 'New', true], ['contacted', 'Under discussion', true], ['quoted', 'Quotation sent', true], ['won', 'Won', false], ['lost', 'Lost', false], ['closed', 'Closed', false]]
  .map(([key, label, open]) => ({ key, label, open }));
const lead = (o) => ({ rev: 1, stage: 'new', open: true, value_calc: 0, value_source: 'none', touches: 0, chase: 'undated', ...o });
let rows = [lead({ id: 'L1', no: 'LD-001', prospect: 'Existing Co', phone: '9820011111', whatsapp: '9820011111', city: 'Pune', owner_name: 'Amol', owner_sub: 'u1', kwp: 100, enquiry_on: '2026-11-01' })];
let sent = []; let parseCalls = 0; let refuse = null;
const answer = (b, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(b), json: async () => b });
window.fetch = async (p, options = {}) => {
  const url = String(p); const post = options.method === 'POST';
  const body = post && options.body ? JSON.parse(options.body) : null;
  if (url.includes('/api/bootstrap')) return answer(boot);
  if (url.includes('/api/leads/parse')) { parseCalls += 1; return window.__parse ? window.__parse(body) : answer({ error: 'ai_not_configured', message: 'The assistant is not switched on.' }, 400); }
  if (url.includes('/follow')) {
    sent.push({ url, body });
    if (refuse) { const r = refuse; refuse = null; return r; }
    return answer({ ok: true });
  }
  if (/\/api\/leads$/.test(url) && post) {
    sent.push({ url, body });
    if (refuse) { const r = refuse; refuse = null; return r; }
    if (body.id) { rows = rows.map((r) => (r.id === body.id ? { ...r, ...body, rev: r.rev + 1 } : r)); return answer({ ok: true, id: body.id }); }
    const id = 'N' + rows.length;
    rows = [lead({ ...body, id, no: `LD-00${rows.length + 1}` }), ...rows];
    return answer({ ok: true, id, no: rows[0].no });
  }
  const one = /\/api\/leads\/([^/?]+)$/.exec(url);
  if (one) return answer({ lead: rows.find((r) => r.id === one[1]), touches: [{ id: 't1', kind: 'new', note: 'Enquiry recorded', at: '2026-11-01T05:00:00Z', by_name: 'Amol' }] });
  if (url.includes('/api/leads')) {
    return answer({ leads: rows, stages: STAGE, sources: [{ key: 'indiamart', label: 'IndiaMART', pick: true }, { key: 'website', label: 'Website', pick: true }, { key: 'phone', label: 'Phone call', pick: true }, { key: 'other', label: 'Other', pick: true }],
      lostReasons: [{ key: 'price', label: 'Rate too high' }, { key: 'other', label: 'Other' }], closeReasons: [{ key: 'wrong', label: 'Wrong number' }], reps: [], targets: {} });
  }
  if (url.includes('/api/delta')) return answer({ revision: '5', seq: 5, changes: {} });
  return answer({ ok: true });
};
const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
const wait = (ms = 100) => new Promise((r) => setTimeout(r, ms));
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const click = (el) => el && el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const act = (name, more = '') => d.querySelector(`#enquiry-portal [data-act="${name}"]${more}`);
const field = (n) => d.querySelector(`#enquiry-portal [data-lead-field="${n}"]`);
const type = (n, v) => { const el = field(n); el.value = v; fire(el, 'input'); if (el.tagName === 'SELECT') fire(el, 'change'); };
const text = (sel) => (d.querySelector(sel) ? d.querySelector(sel).textContent.replace(/\s+/g, ' ').trim() : '');
const holder = (n) => d.querySelector(`#enquiry-portal [data-f="${n}"]`);
const say = () => text('#eqMsg');
const openForm = async () => { click(d.querySelector('[data-act="lead-new"]')); await wait(); };
const shut = async (yes = true) => { window.confirm = () => yes; click(d.querySelector('#enquiry-portal .eq-x')); await wait(60); };

await wait(400);
window.eval("if (S.d && S.d.security) S.d.security.needs_two_step = false; S.view = 'sales'; S.dash = {...S.dash, tab:'desk'}; render(); loadSales(true);");
await wait(250);

// ── one button, in one place ──
for (const tab of ['board', 'pipeline', 'members', 'desk']) {
  window.eval(`S.dash = {...S.dash, tab:${JSON.stringify(tab)}}; render();`);
  const n = d.querySelectorAll('[data-act="lead-new"]').length;
  ok(n === (tab === 'desk' ? 1 : 0), `${tab} has ${tab === 'desk' ? 'the one' : 'no'} New Enquiry button`, `found ${n}`);
}
await openForm();
const dialog = d.querySelector('.enquiry-dialog[role="dialog"]');
ok(!!dialog && d.querySelector('#enquiry-portal').parentElement === d.body, 'it opens a dialog, mounted outside the animated page');
ok(['prospect', 'phone', 'source', 'city', 'segment', 'structure_type', 'coating', 'kwp', 'qty', 'unit', 'rate_kw', 'rate_kg', 'enquiry_on'].every(field), 'the approved boxes are there');
ok(!field('owner_sub') && !field('stage') && !field('follow_up_on') && !field('contact'), 'no Assigned to, stage, next call or second name box');
ok([...field('source').options].map((o) => o.text).slice(1, 3).join() === 'IndiaMART,Website' && field('source').value === '', 'IndiaMART then Website, and none is chosen for them');
ok(['HDG', 'Galvanised', 'Pre-galvanised'].every((c) => [...field('coating').options].some((o) => o.value === c)), 'the three coatings are three choices');
ok(field('enquiry_on').value.length === 10, 'the date is already today');
type('prospect', 'Unfinished');
dialog.scrollTop = 120; window.eval('render()');
ok(field('prospect').value === 'Unfinished' && d.querySelector('.enquiry-dialog') === dialog && dialog.scrollTop === 120, 'a repaint keeps the text, the dialog and the scroll');
await shut(false);
ok(!!d.querySelector('#enquiry-portal') && field('prospect').value === 'Unfinished', 'closing asks first, and No keeps what was typed');
await shut(true);
ok(!d.querySelector('#enquiry-portal'), 'and Yes closes it');
await openForm();
d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(60);
ok(!d.querySelector('#enquiry-portal'), 'Esc closes an empty form');
await openForm();
click(d.querySelector('[data-act="dash-tab"][data-tab="pipeline"]')); await wait(60);
ok(!d.querySelector('#enquiry-portal'), 'leaving the tab takes the form with it');
window.eval("S.lead = eqNone(); S.dash = {...S.dash, tab:'desk'}; render();");

// ── all boxes are needed, and one of each pair is enough ──
await openForm();
click(act('lead-create')); await wait(60);
ok(!sent.length && /9 boxes left/.test(say()), 'an empty form is not saved, and says how many are left', say());
ok(holder('prospect').classList.contains('miss') && holder('prospect').classList.contains('blink'), 'the empty boxes turn red and blink');
type('prospect', 'Test customer');
ok(holder('prospect').classList.contains('ok') && !holder('prospect').classList.contains('miss'), 'a filled one turns green');
type('phone', '+91 98200 1111'); click(act('lead-create')); await wait(60);
ok(!sent.length && holder('phone').classList.contains('miss'), 'a short phone number is stopped');
type('phone', '+91 98200 33333');
ok(field('phone').value === '9820033333', '+91 and spaces go as they are typed');
type('city', 'Pune'); type('segment', 'EPC contractor'); type('coating', 'HDG');
type('structure_type', '__other'); await wait(30);
ok(field('structure_type').tagName === 'INPUT', 'Other turns the list into a typing box');
type('structure_type', 'Tracker');
type('source', 'other'); await wait(30);
type('campaign', 'Google');
type('qty', '6.5'); type('unit', '1000');
ok(holder('kwp') === null || !holder('kwp').classList.contains('miss'), 'with the material filled, the kW box is not red');
type('rate_kg', '80');
ok(text('#eqScoreNum') === '100', 'the ring reads 100', text('#eqScoreNum'));
ok(/5\.20 L/.test(text('#eqSide')), 'and the value is weight times rate', text('#eqSide').slice(0, 80));
click(act('lead-create')); click(act('lead-create')); await wait(300);
const made = sent[0] && sent[0].body;
ok(sent.length === 1, 'two quick presses save once', `sent ${sent.length}`);
ok(made && made.prospect === 'Test customer' && made.phone === '9820033333' && made.whatsapp === '9820033333', 'name and phone are sent, and WhatsApp is the same number');
ok(made && made.mt === 6.5 && made.rate_kg === 80 && made.kwp === null && made.rate_kw === null, 'weight and rate go as numbers, empty ones as empty');
ok(made && made.structure_type === 'Tracker' && made.source === 'other' && made.campaign === 'Google' && made.priority === 'Medium', 'typed choices, source and priority are sent');
ok(made && made.client_key && made.enquiry_on && !('owner_sub' in made) && !('stage' in made), 'with the key that stops a double, and no owner or stage');

// ── the card opens by itself ──
ok(!!d.querySelector('.eq-fu') && /Test customer/.test(text('.eq-fu .eq-head')), 'the follow-up card opens after saving');
ok(d.querySelectorAll('.eq-stages button').length === 6, 'with the six stages');
ok(!d.querySelector('.eq-fu [data-card="reason"]'), 'and no Reason until it is Lost or Closed');
click(act('lead-day', '[data-days="1"]')); click(act('lead-stage', '[data-stage="contacted"]')); await wait(40);
const note = d.querySelector('.eq-fu [data-card="note"]'); note.value = 'Send drawing'; fire(note, 'input');
click(act('lead-follow')); await wait(250);
const f1 = sent[1] && sent[1].body;
ok(f1 && f1.stage === 'contacted' && f1.next_on.length === 10 && f1.note === 'Send drawing' && f1.rev === 1, 'stage, date and note are saved together', JSON.stringify(f1));
ok(!d.querySelector('#enquiry-portal'), 'and the card closes');

click(d.querySelector('.sales-row[data-id="L1"]') || [...d.querySelectorAll('.sales-row')].find((r) => /Existing Co/.test(r.textContent))); await wait(200);
ok(/Existing Co/.test(text('.eq-fu .eq-head')) && /History/.test(text('.eq-fu')), 'pressing an enquiry in the list opens its card and history');
click(act('lead-stage', '[data-stage="lost"]')); await wait(40);
click(act('lead-follow')); await wait(60);
ok(sent.length === 2 && /Choose a reason/.test(say()), 'Lost without a reason is stopped');
const why = d.querySelector('.eq-fu [data-card="reason"]'); why.value = 'other'; fire(why, 'change');
click(act('lead-follow')); await wait(60);
ok(sent.length === 2 && /reason in the note/.test(say()), 'and Other needs a note');
const n2 = d.querySelector('.eq-fu [data-card="note"]'); n2.value = 'Bought local'; fire(n2, 'input');
refuse = answer({ error: 'stale', message: 'Somebody else changed this enquiry.', lead: { ...rows.find((r) => r.id === 'L1'), rev: 5, city: 'Nashik' } }, 409);
click(act('lead-follow')); await wait(200);
ok(/Somebody else changed/.test(say()) && d.querySelector('.eq-fu [data-card="note"]').value === 'Bought local' && /Nashik/.test(text('.eq-fu .eq-head')), 'a stale save shows the newest version and keeps the note');
click(act('lead-follow')); await wait(200);
ok(sent.at(-1).body.rev === 5 && sent.at(-1).body.stage === 'lost' && sent.at(-1).body.reason === 'other', 'and saves on top of it the second time');

// ── editing sends only what changed ──
click([...d.querySelectorAll('.sales-row')].find((r) => /Existing Co/.test(r.textContent))); await wait(200);
click(act('lead-edit')); await wait(100);
ok(field('prospect').value === 'Existing Co', 'Edit details opens the same form, filled');
type('city', 'Satara'); click(act('lead-create')); await wait(300);
ok(JSON.stringify(Object.keys(sent.at(-1).body).sort()) === '["city","id","rev"]', 'an edit sends the changed box and nothing else', JSON.stringify(sent.at(-1).body));
ok(!!d.querySelector('.eq-fu'), 'and goes back to the card');
await shut();

// ── a number already on file ──
await openForm();
type('prospect', 'Second Co'); type('phone', '9820011111');
ok(/already on file/.test(text('#eqDup')) && /Existing Co/.test(text('#eqDup')), 'a number on file is said at once');
const before = sent.length;
window.confirm = () => false; click(act('lead-dup-open') || [...d.querySelectorAll('#eqDup button')][0]); await wait(100);
ok(field('prospect') && field('prospect').value === 'Second Co', 'Open it asks before the typed text goes');
type('city', 'Pune'); type('source', 'phone'); type('segment', 'EPC contractor'); type('structure_type', 'Ground mount'); type('coating', 'HDG'); type('kwp', '100'); type('rate_kw', '4000');
click(act('lead-create')); await wait(60);
ok(sent.length === before, 'and it is not saved until one is chosen', say());
click(act('lead-dup-new')); click(act('lead-create')); await wait(300);
ok(sent.length === before + 1, 'Continue as new saves it');
await shut();

// ── auto-fill ──
await openForm();
const box = () => d.querySelector('#eqPaste');
const paste = async (v, ms = 80) => { box().value = v; fire(box(), 'input'); fire(box(), 'paste'); await wait(ms); };
parseCalls = 0;
await paste('Name: Ravi Patil\nPhone: +91 98200 44444\nCity: Baramati\nNeed 500 kWp ground mount structure, HDG, about 28 MT');
ok(field('prospect').value === 'Ravi Patil' && field('phone').value === '9820044444' && field('city').value === 'Baramati', 'pasting fills name, phone and city');
ok(field('kwp').value === '500' && field('qty').value === '28' && field('structure_type').value === 'Ground mount' && field('coating').value === 'HDG', 'size, weight, structure and coating');
ok(holder('source').classList.contains('miss') && holder('source').classList.contains('blink') && holder('city').classList.contains('ok'), 'what is left blinks red, what is filled is green');
ok(parseCalls === 0, 'a message read in full costs no assistant question');
await shut();

await openForm();
type('prospect', 'Typed Co');
window.__parse = async (b) => { window.__sent = b; return answer({ fields: { prospect: 'AI Co', city: 'Pune', structure_type: 'Carport' }, source: 'ai' }); };
await paste('bhai shed ke upar lagana hai, 100kw, kal call karna', 250);
ok(parseCalls === 1 && field('prospect').value === 'Typed Co', 'the assistant is asked once, and never overwrites what was typed');
ok(field('city').value === 'Pune' && field('structure_type').value === 'Carport', 'it fills what the quick reader could not');
window.__parse = async () => answer({ error: 'ai_failed', message: 'down' }, 502);
await paste('ek mail aaya hai, 200 kw ka kaam hai', 200);
ok(field('prospect').value === 'Typed Co' && field('kwp').value === '200' && field('city').value === '', 'another message replaces what the last one filled, and the assistant being down changes nothing');
ok(/filled/.test(text('#eqPasteMsg')), 'and it still says what was filled', text('#eqPasteMsg'));
let finish;
window.__parse = () => new Promise((r) => { finish = r; });
await paste('A customer message with sufficient length');
box().value = 'A newer customer message'; fire(box(), 'input');
finish(answer({ fields: { city: 'Stale city' }, source: 'ai' })); await wait(100);
ok(field('city').value !== 'Stale city', 'a late answer cannot fill a newer message');
await shut();

// ── enquiry -> quotation draft ──
const qd = window.eval("leadToQuote({ id: 'L9', no: 'LD-9', prospect: 'Sunrise EPC', project: 'Solapur park', structure_type: 'Ground mount', coating: 'HDG', kwp: 2000, mt: 85, contact: 'Ravi', phone: '9820011111', city: 'Solapur' })");
ok(qd.quote.lead_id === 'L9' && qd.quote.customer === 'Sunrise EPC' && qd.quote.structure_type === 'Ground mount' && qd.quote.mt === 85, 'a quotation draft carries the enquiry, its customer, structure and tonnage');
ok(qd.lines[0].qty === 85 && qd.lines[0].unit === 'MT' && /HDG Ground mount solar mounting structure for 2000 kWp/.test(qd.lines[0].description), 'its first line is the structure, in MT');
ok(qd.lines[0].rate === '', 'and the price is left for a person to set');

// ── the list ──
const tab = (k) => d.querySelector(`[data-act="sales-tab"][data-tab="${k}"]`);
rows = [
  lead({ id: 'a', no: 'LD-1', prospect: 'Late Co', chase: 'chase', overdue: 3, follow_up_on: '2026-11-24', owner_sub: 'u1', owner_name: 'Amol' }),
  lead({ id: 'b', no: 'LD-2', prospect: 'No date Co', phone: '9811122233', owner_sub: 'u2', owner_name: 'Amol' }),
  lead({ id: 'c', no: 'LD-3', prospect: 'Later Co', chase: 'ahead', follow_up_on: '2099-01-01', owner_sub: 'u1', owner_name: 'Amol' }),
];
window.eval('loadSales(true)'); await wait(200);
const count = (k) => Number((/\d+/.exec(tab(k).textContent) || [0])[0]);
ok(count('overdue') + count('today') + count('ahead') + count('undated') === count('open') && count('open') === 3, 'every open enquiry is in exactly one of the four day tabs', ['overdue', 'today', 'ahead', 'undated', 'open'].map(count).join('/'));
click(tab('open')); await wait(60);
const q = d.querySelector('#salesQ'); q.value = '98111 22233'; fire(q, 'input'); await wait(60);
ok(d.querySelectorAll('.sales-row').length === 1 && /No date Co/.test(text('.sales-row')), 'search finds a phone number however it is spaced');

console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
dom.window.close();
process.exit(fails ? 1 : 0);
