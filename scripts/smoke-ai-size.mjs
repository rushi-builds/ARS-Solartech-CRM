#!/usr/bin/env node
/** The chat was refused with "Request too large ... Limit 8000, Requested 11520",
 * and the refusal was printed in the chat box. A question must fit, must still
 * carry the rows it is about, and a refusal must read like a sentence. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

let bad = 0;
const ok = (x, label, detail = '') => { console.log(`  ${x ? 'ok  ' : 'FAIL'} ${label}${x || !detail ? '' : `  ${detail}`}`); if (!x) bad++; };
const tmp = mkdtempSync(join(tmpdir(), 'ai-size-'));
await build({ entryPoints: ['src/ai-context.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: join(tmp, 'c.mjs'), logLevel: 'silent' });
const { chatContext, roughTokens } = await import(pathToFileURL(join(tmp, 'c.mjs')).href);

const STAGES = ['Design', 'Drawing approval', 'Materials', 'Production done', 'QC', 'Dispatch ready'];
const people = Array.from({ length: 40 }, (_, i) => ({ sub: `8f14e45f-ceea-467f-a83c-0000000000${10 + i}`, name: i === 39 ? 'Person7 Patil' : `Person${i} ${i === 7 ? 'Patil' : 'Kale'}`, dept: 'Design', stages: ['des'] }));
const orders = Array.from({ length: 300 }, (_, i) => ({
  id: `ARS-2627-${String(i + 1).padStart(3, '0')}`, customer: i === 250 ? 'Greenfield Infra' : `Customer ${i} Solar Pvt Ltd`, project: `Rooftop phase ${i}`,
  status: i % 10 === 9 ? 'closed' : 'open', due_date: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`, approval: 'Pending', mt: 12.5,
  live: { rag: 'RED', stage: STAGES[i % 6], dept: 'Design', forecastDispatch: '2027-01-05', daysOverdue: i % 7 === 0 ? i % 40 : 0, ragLabel: 'On track' },
  asg: { des: { sub: people[i % 40].sub, name: people[i % 40].name } } }));
const facts = { today: '2026-12-23', day: 'Wednesday', clock: '11:00', me: { name: 'Owner', role: 'owner', depts: [], can: ['order', 'des'] }, kpis: { active: 270, overdue: 38 }, orders, people,
  workload: people.map((p, i) => ({ ...p, open: i, late: 1, done: 2 })), escalations: orders.slice(0, 60).map((o) => ({ id: o.id, customer: o.customer, stage: 'Design', assignee: 'X', days: 3, level: 'Critical' })),
  activity: Array.from({ length: 40 }, (_, i) => ({ day: '2026-12-22', time: '10:00', who: people[i].name, action: 'update', what: `Design marked done on order ${i}`, on: `ARS-2627-${i}` })), fullTrail: true };
const ctx = (q, n = 7000) => chatContext(facts, q, n);

for (const q of ['kitne orders late hai', 'kal kisne kya kiya', 'assign 101 to Person7', 'x']) ok(ctx(q).length <= 7000 && ctx(q, 1500).length <= 1500, `stays inside its room: ${q}`, String(ctx(q).length));
ok(/open orders by stage \(whole book\): .*Design 50 /.test(ctx('design me kitne order hai')), 'counts cover all 300 orders, not the rows shown', ctx('design').split('\n')[4]);
ok(/orders \(\d+ of 300\)/.test(ctx('orders')), 'and a cut list says it is cut');
const row = (q) => ctx(q).split('\norders (')[1].split('\n')[1];
ok(row('order 287 kaha hai').startsWith('ARS-2627-287 '), 'an order asked for by its number is first, even near the end of the book');
ok(row('ARS-2627-044 ka status').startsWith('ARS-2627-044 '), 'or by its full id');
ok(row('greenfield ka kaam kidhar tak aaya').includes('Greenfield Infra'), 'or by the customer');
ok(/late/.test(row('konse order late hai')), 'with nothing named, the late ones lead');
ok(/\nactivity \(/.test(ctx('kal kisne kya kiya')) && ctx('kal kisne kya kiya').indexOf('\nactivity (') < ctx('kal kisne kya kiya').indexOf('\norders ('), '"who did what" brings the trail first');
ok(/\npeople \(/.test(ctx('order 12 Person5 ko assign karo')) && /Person5 Kale \|/.test(ctx('order 12 Person5 ko assign karo')), 'an assignment brings the person it names');
ok((ctx('assign to Person5', 20000).match(/\[8f14e45f/g) || []).length === 2, 'an id is spent only on the two people who share a name');
const twins = { ...facts, people: [...people, { ...people[3], sub: 'second-id' }] };
ok(/Person3 Kale \[second-id\]/.test(chatContext(twins, 'assign to Person3', 7000)), 'two people of one name are told apart by id');

const lf = { total: 2, open: 2, won: 0, lost: 0, winRate: null, stages: [{ label: 'New', n: 2 }], overdue: 1, dueToday: 0, noDate: 0, hot: 1, newThisMonth: 2, wonThisMonth: 0, lostThisMonth: 0, pipeline: { value: 12500000, mt: 20, kwp: 500 }, wonValue: 0, rows: [{ no: 'LD-1', prospect: 'Sunrise EPC', stage: 'New', open: true, priority: 'High', kwp: 500, mt: 20, value: 12500000, next: '2020-01-01', overdue: true }] };
ok(/enquiries: not visible to this account/.test(chatContext({ ...facts, leads: null }, 'how many enquiries', 7000)), 'an account without Sales access is told so, not left to guess');
ok(!/enquiries/.test(chatContext(facts, 'how many enquiries', 7000)), 'and a caller that sends no enquiry data adds no enquiry text');
ok(/open pipeline=Rs 1\.25 Cr \(20 MT, 500 kWp\)/.test(chatContext({ ...facts, leads: lf }, 'pipeline', 7000)), 'the pipeline is stated in lakh and crore, in plain letters');
ok(/Person3 Kale \[second-id\]/.test(chatContext(twins, 'assign to Person3', 7000)), 'two people of one name are told apart by id');

// ---- the route, with a provider that enforces the limit
let sent = []; let force = [];
const provider = createServer((req, res) => { let b = ''; req.on('data', (x) => b += x); req.on('end', () => {
  const body = JSON.parse(b); sent.push(body);
  const need = roughTokens(body.messages.map((m) => m.content).join('')) + body.max_tokens;
  const f = force.shift(); const status = f ? f.status : need > 8000 ? 413 : 200;
  res.writeHead(status, { 'content-type': 'application/json', ...(f?.after ? { 'retry-after': String(f.after) } : {}) });
  res.end(status === 200 ? JSON.stringify({ choices: [{ message: { content: f?.text ?? 'Two orders are late.' } }] }) : JSON.stringify({ error: { message: 'Request too large in organization `org_secret`' } })); }); });
await new Promise((r) => provider.listen(8894, '127.0.0.1', r));
const base = 'http://127.0.0.1:8893';
const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', 'wrangler.dev.jsonc', '--persist-to', join(tmp, 'state'), '--port', '8893', '--ip', '127.0.0.1',
  '--var', 'OPENAI_API_KEY:test', '--var', 'AI_BASE_URL:http://127.0.0.1:8894/v1', '--var', 'AI_MODEL:big', '--var', 'AI_FALLBACK_MODEL:small', '--var', 'AI_MODEL_FAST:small'], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = ''; worker.stdout.on('data', (b) => logs += b); worker.stderr.on('data', (b) => logs += b);
const cleanup = () => { try { worker.kill('SIGTERM'); } catch {} try { provider.close(); } catch {} try { rmSync(tmp, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
try {
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) { try { ready = (await fetch(base + '/healthz')).ok; } catch {} if (!ready) await new Promise((r) => setTimeout(r, 500)); }
  if (!ready) throw new Error('Local Worker did not start: ' + logs.slice(-1000));
  const setup = await fetch(base + '/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Owner', email: 'owner@example.com', password: 'OwnerPass123!' }) });
  const headers = { cookie: (setup.headers.get('set-cookie') || '').split(';')[0], 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' };
  for (let i = 0; i < 60; i++) await fetch(base + '/api/orders', { method: 'POST', headers, body: JSON.stringify({ customer: `Long Customer Name ${i} Private Limited`, project: `Warehouse rooftop phase ${i}`, mt: 5, po_date: '2026-11-01', due_date: '2026-12-01' }) });
  const chat = async (message, history = []) => { sent = []; const r = await fetch(base + '/api/ai/chat', { method: 'POST', headers, body: JSON.stringify({ message, history }) }); return { status: r.status, body: await r.json() }; };

  let r = await chat('kitne orders late hai');
  ok(r.status === 200 && sent.length === 1, 'an ordinary question fits the first time', JSON.stringify(r.body));
  const first = sent[0].messages[0].content;
  r = await chat('एक लंबा सवाल '.repeat(280), Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'पुराना जवाब '.repeat(160) })));
  ok(r.status === 200 && sent.length === 1, 'so does a very long Hindi one after a long talk', `${sent.length} tries, ${r.status}`);
  ok(sent[0].messages[0].content === first && !/\d{2}:\d{2}|2026/.test(first), 'the instructions are identical every time, so the provider can cache them');
  r = await chat('hello, kitne order late hai aaj');
  ok(sent[0].messages.length > 2, 'a question that starts with hello still gets the data');
  force = [{ status: 413 }, { status: 200 }]; r = await chat('kitne orders late hai');
  ok(r.status === 200 && JSON.stringify(sent[1]).length < JSON.stringify(sent[0]).length, 'refused for size, it asks again with less');
  force = [{ status: 429, after: 40 }, { status: 429, after: 12 }]; r = await chat('kitne orders late hai');
  ok(r.status === 503 && r.body.message === 'The assistant is busy. Ask again in 12 seconds.', 'a full minute says how long to wait', r.body.message);
  force = [{ status: 413 }, { status: 500 }]; r = await chat('kitne orders late hai');
  ok(r.status === 502 && !/org_|413|500|\{/.test(r.body.message), 'the provider\'s raw error never reaches the chat box', r.body.message);
  force = [{ status: 200, text: '' }]; r = await chat('kitne orders late hai');
  ok(r.status === 502 && /Ask once more/.test(r.body.message), 'an empty answer is not shown as silence');

  // ---- enquiries: the assistant is told about them, counted the way the Sales page counts them
  const lead = async (b) => (await fetch(base + '/api/leads', { method: 'POST', headers, body: JSON.stringify(b) })).json();
  await lead({ prospect: 'Sunrise EPC Pvt Ltd', phone: '9820011111', kwp: 500, mt: 20, priority: 'High', structure_type: 'Ground mount', follow_up_on: '2020-01-01' });
  await lead({ prospect: 'Meera Dealers', phone: '9820022222', kwp: 50, follow_up_on: '2099-01-01' });
  await lead({ prospect: 'Quiet Co' });
  const told = async (q) => { await chat(q); return sent[0].messages.map((m) => m.content).join('\n'); };
  let seen = await told('how many enquiries are there?');
  ok(/enquiries \(whole book\): total=3, open=3, won=0, lost=0/.test(seen), 'the assistant is told how many enquiries there are', (seen.match(/enquiries \(whole book\): total[^\n]*/) || ['none'])[0]);
  ok(/follow-ups overdue=1/.test(seen) && /no date=1/.test(seen) && /high priority open=1/.test(seen), 'with the overdue, the undated and the high-priority ones counted', (seen.match(/enquiries \(whole book\): total[^\n]*/) || ['none'])[0]);
  ok(/\nenquiries \(3 of 3\)/.test(seen), 'and the rows, because the question is about them');
  seen = await told('sunrise ka enquiry kya hai');
  ok(/\nenquiries \(\d+ of 3\)[^\n]*\n[^\n]*Sunrise EPC/.test(seen), 'an enquiry asked for by its company comes first');
  ok(!/9820011111|9820022222/.test(seen), 'no phone number is handed to the model');
  seen = await told('kitne orders late hai');
  ok(/enquiries \(whole book\): total=3/.test(seen) && !/\nenquiries \(\d+ of/.test(seen), 'the totals ride along on any question, the rows only when asked');

  // ---- the assistant does Sales work through the same routes the Sales page uses
  const act = async (a, params) => { const r = await fetch(base + '/api/ai/act', { method: 'POST', headers, body: JSON.stringify({ act: a, desc: a, params }) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const said = (r) => String(r.body.message || r.body.error || '');   // the act route answers an error in `error`
  const rowsNow = async () => { const j = await (await fetch(base + '/api/leads', { headers })).json(); return j.leads || j.rows || []; };
  let a1 = await act('create_enquiry', { prospect: 'Shree Solar EPC' });
  ok(a1.status >= 400 && /phone/.test(said(a1)), 'an enquiry with no phone is refused, and the answer says what is missing', said(a1));
  a1 = await act('create_enquiry', { phone: '9820044444' });
  ok(a1.status >= 400 && /company or customer name/.test(said(a1)), 'and so is one with no name', said(a1));
  a1 = await act('create_enquiry', { prospect: 'Shree Solar EPC', no_phone: true, city: 'Pune' });
  ok(a1.status === 200 && a1.body.ok, 'someone who says there is no phone can add it without one', JSON.stringify(a1.body));
  a1 = await act('create_enquiry', { prospect: 'Shree Solar Dealers', phone: '+91 98200 44444', city: 'Pune', kwp: 250, structure_type: 'Ground mount' });
  ok(a1.status === 200 && /^LD-/.test(String(a1.body.id)), 'with a phone it is added through the Sales route', JSON.stringify(a1.body));
  let row = (await rowsNow()).find((x) => x.prospect === 'Shree Solar Dealers');
  ok(row && String(row.phone) === '9820044444' && Number(row.kwp) === 250, 'and the phone is stored as ten digits', JSON.stringify(row || {}).slice(0, 200));
  a1 = await act('follow_up_enquiry', { ref: 'Shree Solar Dealers', note: 'Called, wants a quote', next_on: '2099-01-05' });
  row = (await rowsNow()).find((x) => x.prospect === 'Shree Solar Dealers');
  ok(a1.status === 200 && String(row.follow_up_on).slice(0, 10) === '2099-01-05', 'a call is logged with the next call date', JSON.stringify(a1.body));
  a1 = await act('update_enquiry', { ref: row.no, priority: 'High' });
  row = (await rowsNow()).find((x) => x.prospect === 'Shree Solar Dealers');
  ok(a1.status === 200 && /high/i.test(String(row.priority)), 'a field is changed by its LD number', JSON.stringify(a1.body));
  a1 = await act('move_enquiry', { ref: 'Shree Solar Dealers', to: 'contacted' });
  row = (await rowsNow()).find((x) => x.prospect === 'Shree Solar Dealers');
  ok(a1.status === 200 && row.stage === 'contacted', 'it moves to the next stage', JSON.stringify(a1.body));
  a1 = await act('move_enquiry', { ref: 'Shree Solar Dealers', to: 'lost' });
  ok(a1.status >= 400, 'a lost enquiry without a reason is refused by the same rule the screen has', said(a1));
  a1 = await act('follow_up_enquiry', { ref: 'Shree Solar', note: 'x' });
  ok(a1.status >= 400 && /More than one enquiry/.test(said(a1)), 'two enquiries with the same name is a question, not a guess', said(a1));
  a1 = await act('move_enquiry', { ref: 'Nobody Ltd', to: 'contacted' });
  ok(a1.status >= 400 && /No enquiry matches/.test(said(a1)), 'an unknown company is said to be unknown', said(a1));
  seen = await told('aaj kisne kitne enquiry add kiye');
  ok(/added today: [^\n]*enquiries 5 \(/.test(seen), 'who added how many enquiries today is in what the assistant sees', (seen.match(/added today[^\n]*/) || ['none'])[0]);
  ok(/\nadded \(\d+ of \d+\)/.test(seen), 'with the fortnight as a list when the question is about who added');

  // ---- the assistant enters an order through the Orders route, and asks for what is missing
  const orderIds = async () => (((await (await fetch(base + '/api/bootstrap', { headers })).json()).orders) || []).map((x) => x.id);
  let o1 = await act('create_order', { customer: 'Test Structures Pvt Ltd' });
  ok(o1.status >= 400 && /structure type/.test(said(o1)) && /size/.test(said(o1)) && /due date/.test(said(o1)), 'an order with only a customer is refused, and the answer lists everything missing at once', said(o1));
  o1 = await act('create_order', { structure_type: 'Ground mount', kwp: 500, due_date: '2099-03-01' });
  ok(o1.status >= 400 && /the customer/.test(said(o1)), 'and so is one with no customer', said(o1));
  o1 = await act('create_order', { customer: 'Test Structures Pvt Ltd', project: 'Solapur park', structure_type: 'Ground mount', kwp: 500, mt: 20, due_date: 'tomorrow' });
  ok(o1.status >= 400 && /due date/.test(said(o1)), 'a due date that is not a date is not accepted', said(o1));
  o1 = await act('create_order', { customer: 'Test Structures Pvt Ltd', project: 'Solapur park', structure_type: 'Ground mount', kwp: 500, mt: 20, due_date: '2099-03-01' });
  const idOx = o1.body.id;
  ok(o1.status === 200 && o1.body.ok && idOx && (await orderIds()).includes(idOx), 'with everything it is entered through the Orders route', JSON.stringify(o1.body));
  o1 = await act('create_order', { customer: 'Quick Co', incomplete_ok: true });
  ok(o1.status === 200 && o1.body.ok, 'someone who says add it anyway can enter it with what there is', JSON.stringify(o1.body));
  o1 = await act('create_order', { id: idOx, customer: 'Test Structures Pvt Ltd', structure_type: 'RCC', mt: 4, due_date: '2099-03-01' });
  ok(o1.status >= 400 && /already exists/.test(said(o1)), 'an order number that is taken is refused', said(o1));
  o1 = await act('create_order', { customer: 'Ghost Co', structure_type: 'RCC', mt: 4, due_date: '2099-03-01', design_ready: 'yes' });
  ok(o1.status >= 400 && /designer/i.test(said(o1)), 'the Orders route own rule applies: design marked done needs a designer named', said(o1));
} catch (e) { console.error('  FAIL', e.stack || e); bad++; }
console.log(bad ? `\n${bad} failed` : '\nall checks passed');
cleanup(); process.exit(bad ? 1 : 0);
