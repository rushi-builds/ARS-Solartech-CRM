#!/usr/bin/env node
/**
 * An enquiry never loses what somebody typed.
 *
 * Real Worker, real local D1, real accounts. Each check here is a bug that was
 * reproduced on the live code first: a note that wiped the call date, a stale form
 * that put Quoted back to New, two people saving at once, a number handed out twice.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8871, BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-enquiry-'));
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));
const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', join(state, 'w.jsonc'), '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
  { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; worker.stdout.on('data', (b) => { log += b; }); worker.stderr.on('data', (b) => { log += b; });
const cleanup = () => { try { worker.kill('SIGTERM'); } catch { /* gone */ } try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ } };
process.on('exit', cleanup);

let bad = 0;
const ok = (x, label, extra = '') => { console.log(`  ${x ? 'ok  ' : 'FAIL'} ${label}${!x && extra !== '' ? `  [${extra}]` : ''}`); if (!x) bad += 1; };

try {
  let up = false;
  for (let i = 0; i < 120 && !up; i += 1) { try { up = (await fetch(BASE + '/healthz')).ok; } catch { /* starting */ } if (!up) await new Promise((r) => setTimeout(r, 500)); }
  if (!up) throw new Error('local Worker did not start: ' + log.slice(-800));

  const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
  const call = async (cookie, method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { ...H, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const oc = cookieOf(await fetch(BASE + '/api/auth/setup', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
  const user = async (name, email, role) => (await call(oc, 'POST', '/api/users', { name, email, password: 'EditorPass123!', role, dept: 'Sales / Coordination', confirm: 'OwnerPass123!' })).body.user;
  const login = async (email) => cookieOf(await fetch(BASE + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email, password: 'EditorPass123!' }) }));
  await user('Rita Admin', 'rita@ars.test', 'admin');
  const ravi = await user('Ravi Rep', 'ravi@ars.test', 'editor');
  await user('Tina Caller', 'tina@ars.test', 'viewer');
  const ac = await login('rita@ars.test');
  const boot = (await call(ac, 'GET', '/api/bootstrap')).body;
  const access = boot.settings.access;
  await call(ac, 'PUT', '/api/settings', { ...boot.settings, access: { ...access, viewer: [...new Set([...(access.viewer || []), 'page_sales', 'lead'])] } });
  const tc = await login('tina@ars.test');       // may log enquiries and calls, nothing else
  const caps = (await call(tc, 'GET', '/api/bootstrap')).body.capabilities;
  ok(caps.lead && !caps.lfup && !caps.lwon, 'a caller account with only the Enquiry tick exists');

  const add = async (body = {}, as = oc) => (await call(as, 'POST', '/api/leads', { prospect: 'Shree Solar', phone: '9820011111', ...body })).body;
  const get = async (id) => (await call(oc, 'GET', '/api/leads/' + id)).body;
  const lead = async (id) => (await get(id)).lead;
  const list = async () => (await call(oc, 'GET', '/api/leads')).body.leads;
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

  console.log('\nthe follow-up date is not lost');
  {
    const a = await add({ follow_up_on: day(5) });
    await call(oc, 'POST', `/api/leads/${a.id}/touch`, { note: 'Asked for the drawing', next_on: '' });
    ok((await lead(a.id)).follow_up_on === day(5), 'a note with an empty date box keeps the old date', (await lead(a.id)).follow_up_on);
    const t = await call(tc, 'POST', `/api/leads/${a.id}/touch`, { note: 'Rang, no answer', next_on: '' });
    ok(t.status === 200 && (await lead(a.id)).follow_up_on === day(5), 'a caller without Follow-up can log a call and the date stays');
    ok((await call(tc, 'POST', `/api/leads/${a.id}/touch`, { note: 'x', clear_next: true })).status === 403, 'but cannot clear it');
    await call(oc, 'POST', `/api/leads/${a.id}/touch`, { note: 'On hold', clear_next: true });
    ok(!(await lead(a.id)).follow_up_on, 'clearing the date is its own act');
    const f = await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'contacted', next_on: day(2), next_time: '11:30', note: 'Will send size' });
    const now = await get(a.id);
    ok(f.status === 200 && now.lead.stage === 'contacted' && now.lead.follow_up_on === day(2) && now.lead.follow_up_time === '11:30', 'the follow-up card saves stage, date and time together', JSON.stringify(f.body));
    const last = now.touches[now.touches.length - 1] || {};
    ok(last.note === 'Will send size' && last.stage === 'contacted' && last.next_on === day(2), 'and writes one history line for all of it');
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { next_on: '2026-13-45' })).status === 400, 'a date that does not exist is refused');
  }

  console.log('\nthe edit form cannot do what its user may not');
  {
    const a = await add();
    const e = await call(tc, 'POST', '/api/leads', { id: a.id, prospect: 'Shree Solar', stage: 'won', follow_up_on: day(9), order_id: 'FAKE-1' });
    const l = await lead(a.id);
    ok(l.stage === 'new' && !l.follow_up_on && !l.order_id, 'the edit form cannot mark Won, move the date or link an order', `${e.status} ${l.stage} ${l.follow_up_on} ${l.order_id}`);
    ok((await call(oc, 'POST', '/api/leads', { id: 'L-nobody', prospect: 'Ghost' })).status === 404, 'saving an enquiry that does not exist is refused');
    ok(!(await list()).some((x) => x.prospect === 'Ghost'), 'and no record is made');
    ok((await call(tc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'won' })).status === 403, 'a caller cannot close a deal');
    ok((await call(tc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'contacted' })).status === 403, 'or move a stage');
    ok((await call(tc, 'POST', '/api/leads', { prospect: 'Dated', phone: '9820000001', follow_up_on: day(1) })).status === 403, 'or set a date while adding');
  }

  console.log('\ntwo people at once');
  {
    const a = await add();
    const seen = await lead(a.id);
    await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'quoted', rev: seen.rev });
    const late = await call(oc, 'POST', '/api/leads', { id: a.id, rev: seen.rev, city: 'Nashik' });
    ok(late.status === 409 && late.body.error === 'stale' && late.body.lead && late.body.lead.stage === 'quoted', 'an old form is told somebody changed it, and gets the new version', `${late.status} ${late.body.error}`);
    await call(oc, 'POST', '/api/leads', { id: a.id, prospect: 'Shree Solar', stage: 'new', city: 'Nashik' });
    ok((await lead(a.id)).stage === 'quoted', 'a stale form cannot put Quotation sent back to New', (await lead(a.id)).stage);
    let lost = 0;
    for (let i = 0; i < 10; i += 1) {
      const b = await add({ prospect: `Race ${i}`, phone: `98300000${10 + i}` });
      await Promise.all([
        call(oc, 'POST', `/api/leads/${b.id}/stage`, { stage: 'contacted' }),
        call(oc, 'POST', `/api/leads/${b.id}/touch`, { note: 'Call', next_on: day(3) }),
        call(oc, 'POST', '/api/leads', { id: b.id, prospect: `Race ${i}`, city: 'Pune' }),
      ]);
      const l = await get(b.id);
      if (l.lead.stage !== 'contacted' || l.lead.follow_up_on !== day(3) || l.lead.city !== 'Pune' || l.touches.length !== 4) lost += 1;
    }
    ok(lost === 0, 'a stage, a call and an edit in the same second all survive, ten times out of ten', `${lost} of 10 lost something`);
    const c = await add({ prospect: 'Rev check', phone: '9830000099' });
    const r0 = (await lead(c.id)).rev;
    const both = await Promise.all(['quoted', 'contacted'].map((stage) => call(oc, 'POST', `/api/leads/${c.id}/follow`, { stage, rev: r0 })));
    ok(both.map((x) => x.status).sort().join() === '200,409', 'two stage moves from the same screen: one wins, one is told', both.map((x) => x.status).join());
    ok((await get(c.id)).touches.length === 2, 'and the refused one leaves no history behind');
    const quiet = await lead(c.id);
    await call(tc, 'POST', `/api/leads/${c.id}/touch`, { note: 'Only a note' });
    ok((await call(oc, 'POST', '/api/leads', { id: c.id, rev: quiet.rev, city: 'Satara' })).status === 200, 'somebody else logging a call does not block an edit');
  }

  console.log('\nphone numbers');
  {
    ok((await call(oc, 'POST', '/api/leads', { prospect: 'Long', phone: '982001111122' })).status === 400, 'a 12-digit number is refused, not cut');
    const a = await add({ prospect: 'Phone', phone: '+91 98200-55555' });
    ok((await lead(a.id)).phone === '9820055555', '+91 and spaces are removed');
    ok((await call(oc, 'POST', '/api/leads', { id: a.id, phone: '98200555556' })).status === 400, 'the edit form refuses 11 digits too');
    ok((await call(oc, 'POST', '/api/leads', { id: a.id, phone: '9820055555', city: 'Pune' })).status === 200, 'an unchanged number never blocks an edit');
  }

  console.log('\nLD numbers and double saves');
  {
    const six = await Promise.all(Array.from({ length: 6 }, (_, i) => call(oc, 'POST', '/api/leads', { prospect: `Together ${i}`, phone: `984000000${i}` })));
    ok(six.every((x) => x.status === 200), 'six people saving together all succeed', six.map((x) => x.status).join());
    ok(new Set(six.map((x) => x.body.no)).size === 6, 'with six different numbers');
    const last = await add({ prospect: 'Delete me', phone: '9841111111' });
    await call(oc, 'DELETE', '/api/leads/' + last.id);
    const next = await add({ prospect: 'After delete', phone: '9841111112' });
    ok(next.no && next.no !== last.no, 'a deleted number is never given to another customer', `${last.no} then ${next.no}`);
    const key = 'form-123456';
    const twice = await Promise.all([1, 2, 3].map(() => call(oc, 'POST', '/api/leads', { prospect: 'Double Click', phone: '9842222222', client_key: key })));
    ok(twice.every((x) => x.status === 200) && (await list()).filter((l) => l.prospect === 'Double Click').length === 1, 'a double click or a retry makes one enquiry', twice.map((x) => x.status).join());
    ok(new Set(twice.map((x) => x.body.id)).size === 1, 'and each answer names the same one');
  }

  console.log('\nclosing, correcting and orders');
  {
    const a = await add({ prospect: 'Closer', phone: '9843333333' });
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'lost' })).status === 400, 'Lost without a reason is refused');
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'closed' })).status === 400, 'Closed without a reason is refused');
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'lost', reason: 'rate' })).status === 200, 'Lost with a reason is saved');
    ok((await call(oc, 'POST', '/api/leads', { id: a.id, city: 'Pune' })).status === 200, 'a Lost enquiry can still have its city corrected');
    ok((await lead(a.id)).lost_reason === 'rate', 'and keeps its reason');
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'contacted' })).status === 409, 'it does not reopen by accident');
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'contacted', correct: true })).status === 400, 'a correction needs a reason');
    const fix = await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'contacted', correct: true, note: 'Marked lost by mistake' });
    const after = await get(a.id);
    ok(fix.status === 200 && after.lead.stage === 'contacted' && !after.lead.closed_at && !after.lead.lost_reason, 'with one it reopens cleanly', JSON.stringify(fix.body));
    ok(after.touches.some((t) => t.kind === 'correct' && /mistake/.test(t.note || '')), 'and the history says it was a correction');
    await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'won' });
    const again = await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'won' });
    ok(again.status === 200 && (await get(a.id)).touches.filter((t) => t.stage === 'won').length === 1, 'pressing Won twice changes nothing the second time');
    const ordA = (await call(oc, 'POST', '/api/orders', { customer: 'Closer', mt: 1 })).body.id;
    const ordB = (await call(oc, 'POST', '/api/orders', { customer: 'Somebody Else Ltd', mt: 1 })).body.id;
    const other = await call(oc, 'POST', `/api/leads/${a.id}/convert`, { order_id: ordB });
    ok(other.status === 409 && other.body.error === 'other_customer', 'an order of another customer asks first', `${other.status} ${other.body.error}`);
    ok((await call(oc, 'POST', `/api/leads/${a.id}/convert`, { order_id: ordA })).status === 200, 'its own order links', ordA);
    ok((await call(oc, 'POST', `/api/leads/${a.id}/follow`, { stage: 'lost', reason: 'rate', correct: true, note: 'x' })).status === 409, 'an enquiry with an order cannot be un-won');
    const b = await add({ prospect: 'Closer', phone: '9843333334' });
    await call(oc, 'POST', `/api/leads/${b.id}/follow`, { stage: 'won' });
    ok((await call(oc, 'POST', `/api/leads/${b.id}/convert`, { order_id: ordA })).status === 409, 'one order cannot belong to two enquiries');
  }

  console.log('\nwho it belongs to');
  {
    const a = await add({ owner_sub: ravi.sub, phone: '9844444444' });
    ok((await lead(a.id)).owner_name === 'Ravi Rep', 'an enquiry carries its sales person');
    await call(oc, 'POST', '/api/leads', { id: a.id, prospect: 'Shree Solar', owner_sub: '' });
    const l = await lead(a.id);
    ok(!l.owner_sub && !l.owner_name, 'Unassigned clears the name as well as the account', `${l.owner_sub} ${l.owner_name}`);
    await call(oc, 'POST', '/api/leads', { id: a.id, owner_sub: ravi.sub });
    await call(ac, 'PATCH', `/api/users/${ravi.sub}`, { active: false });
    const e = await call(oc, 'POST', '/api/leads', { id: a.id, city: 'Thane' });
    ok(e.status === 200 && (await lead(a.id)).owner_sub === ravi.sub, 'an edit does not take the enquiry away from someone who has left', String(e.status));
  }

  console.log('\na customer who comes back');
  {
    const on = await call(oc, 'POST', '/api/sales/connections/website', { enabled: true, secret: 'hook-secret-123' });
    const arrive = async (body) => (await fetch(BASE + '/api/intake/website', { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-token': 'hook-secret-123' }, body: JSON.stringify(body) })).json();
    const first = await arrive({ name: 'Return Traders', phone: '9845555555', message: 'Need 100 kW' });
    ok(first.action === 'created', 'the website sends an enquiry', JSON.stringify(first) + on.status);
    ok((await arrive({ name: 'Return Traders', phone: '9845555555', message: 'Please call' })).action === 'updated', 'the same person again, while open, is the same enquiry');
    await call(oc, 'POST', `/api/leads/${first.id}/follow`, { stage: 'lost', reason: 'rate' });
    const back = await arrive({ name: 'Return Traders', phone: '9845555555', message: 'Now need 300 kW' });
    ok(back.action === 'created' && back.id !== first.id, 'after Lost, they get a new enquiry', JSON.stringify(back));
    const n = back.id ? await lead(back.id) : {};
    ok(n.stage === 'new' && n.prev_lead_id === first.id, 'which is open and points at the old one', `${n.stage} ${n.prev_lead_id}`);
    ok((await lead(first.id)).stage === 'lost', 'and the old record is left as it was');
    ok(n.source === 'website', 'and its lead source is Website', n.source);
    const dup = await Promise.all([1, 2, 3].map(() => arrive({ name: 'Webhook Retry', phone: '9846666666', id: 'web-77' })));
    ok((await list()).filter((l) => l.prospect === 'Webhook Retry').length === 1, 'the same message delivered three times is one enquiry', dup.map((d) => d.action).join());
  }

  console.log('\nthe quoted rate');
  {
    const a = await add({ phone: '9847777777', kwp: 500, mt: 28, rate_kg: 85, rate_kw: 4000, priority: 'High', enquiry_on: day(-2) });
    const l = await lead(a.id);
    ok(l.rate_kg === 85 && l.rate_kw === 4000 && l.priority === 'High' && l.enquiry_on === day(-2), 'rates, priority and enquiry date are kept');
    ok(l.value_calc === 85 * 28000 && l.value_source === 'rate', 'rate per kg wins when both are filled', `${l.value_calc} ${l.value_source}`);
    const b = await lead((await add({ phone: '9847777778', kwp: 500, rate_kw: 4000 })).id);
    ok(b.value_calc === 2000000, 'rate per kW is size times rate', b.value_calc);
    ok((await call(oc, 'POST', '/api/leads', { prospect: 'Neg', phone: '9847777779', rate_kg: -4 })).status === 400, 'a negative rate is refused');
  }
} catch (e) { console.error('  FAIL', e.stack || e, log.slice(-600)); bad += 1; }
console.log(bad ? `\n${bad} failed` : '\nall checks passed');
cleanup(); process.exit(bad ? 1 : 0);
