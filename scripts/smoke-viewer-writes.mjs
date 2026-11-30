#!/usr/bin/env node
/**
 * One role, every door: a Viewer cannot write anywhere.
 *
 * The notes/tags hole was found by reading, which means it was found by luck.
 * This file stops relying on luck: it stands up a real Worker, creates one of
 * every thing a route can touch (order, dispatch, customer, note, attachment,
 * saved view) and then calls **every mutating route in the app** as the one
 * account that must be refused everywhere.
 *
 * It found the second hole on its first run: `POST /api/attachments` had no
 * permission check at all, so a read-only account could put a file on any order
 * or customer - and into the company's storage. The buttons were hidden; the
 * endpoint was open. That is the failure mode a permission screen cannot catch,
 * which is why the test is written against the server rather than the screen.
 *
 * The last group is the other half of the promise: the refusal must not spill
 * over into what a viewer legitimately does - reading, saving a private view,
 * liking a colleague, asking for more access.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const PORT = 8829;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-viewer-'));
const CONFIG = join(state, 'w.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-viewer-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const JSONH = { 'content-type': 'application/json' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const owner = cookieOf(setup.setCookie);
  const call = (m, p, b, ck = owner) => api(p, { method: m, headers: JSONH, body: JSON.stringify(b ?? {}) }, ck);
  const mk = async (name, email, role, dept) => (await call('POST', '/api/users',
    { name, role, dept, email, password: 'Passw0rd!aa', confirm: 'OwnerPass123!' })).json?.user;
  const vic = await mk('Vic Viewer', 'vic@ars.test', 'viewer', 'Management');
  await mk('Sam Sales', 'sam@ars.test', 'editor', 'Sales');
  const signIn = async (email) => cookieOf((await api('/api/auth/login', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ email, password: 'Passw0rd!aa' }) }, '')).setCookie);
  const viewer = await signIn('vic@ars.test');
  const sales = await signIn('sam@ars.test');
  ok(!!viewer && !!sales, 'the two accounts that matter can sign in');

  const order = (await call('POST', '/api/orders', { customer: 'Audit Solar', mt: 3, kwp: 50, rate: 90000, gst: 18,
    conf_date: '2026-11-01', due_date: '2026-12-01', sales_owner: 'Sam Sales' })).json;
  const oid = order?.id;
  const disp = (await call('POST', '/api/dispatches', { order_id: oid, batch: 'B1', qty: 1,
    adate: '2026-11-10', invoice: 'INV-1' })).json;
  const cust = (await call('POST', '/api/customers', { name: 'Audit Customer' })).json;
  const cid = cust?.customer?.id || cust?.id;
  const note = (await call('POST', `/api/orders/${oid}/notes`, { body: 'owner note' })).json;
  const nid = note?.id;
  const upload = async (ck) => {
    const fd = new FormData();
    fd.append('file', new Blob([PNG], { type: 'image/png' }), 'pixel.png');
    fd.append('order_id', oid);
    const res = await fetch(BASE + '/api/attachments', { method: 'POST', headers: { cookie: ck }, body: fd });
    const txt = await res.text();
    let json = null;
    try { json = JSON.parse(txt); } catch { /* not json */ }
    return { status: res.status, json, text: txt };
  };
  const firstUpload = await upload(owner);
  ok(firstUpload.status === 200, 'the owner can attach a file to begin with', String(firstUpload.status));
  const fid = firstUpload.json?.attachment?.id || firstUpload.json?.id;
  ok(!!fid, 'and the upload says which file it stored', fid || firstUpload.text.slice(0, 90));
  ok(!!oid && !!disp?.id && !!cid && !!nid && !!fid,
    'one of everything exists to point the probes at', { oid, disp: disp?.id, cid, nid, fid });

  console.log('\nevery mutating route, called by a Viewer');
  const probes = [
    ['POST /api/orders', 'POST', '/api/orders', {}],
    ['PATCH /api/orders/:id', 'PATCH', `/api/orders/${oid}`, { project: 'x' }],
    ['DELETE /api/orders/:id', 'DELETE', `/api/orders/${oid}`, {}],
    ['POST stages/:stage', 'POST', `/api/orders/${oid}/stages/des`, {}],
    ['POST stages/assign', 'POST', `/api/orders/${oid}/stages/des/assign`, { sub: vic?.sub }],
    ['POST approval', 'POST', `/api/orders/${oid}/approval`, { decision: 'approved' }],
    ['POST dept-people', 'POST', '/api/dept-people', { dept: 'Design', name: 'X' }],
    ['DELETE dept-people/:id', 'DELETE', '/api/dept-people/nope', {}],
    ['POST dispatches', 'POST', '/api/dispatches', { order_id: oid, qty: 1 }],
    ['POST dispatches/import', 'POST', '/api/dispatches/import', { rows: [] }],
    ['PATCH dispatches/:id', 'PATCH', `/api/dispatches/${disp?.id}`, { qty: 2 }],
    ['DELETE dispatches/:id', 'DELETE', `/api/dispatches/${disp?.id}`, {}],
    ['PUT settings', 'PUT', '/api/settings', { dur: { des: 1 } }],
    ['PUT stakeholders', 'PUT', '/api/stakeholders', { list: [] }],
    ['POST users', 'POST', '/api/users', {}],
    ['PATCH users/:sub', 'PATCH', `/api/users/${vic?.sub}`, { name: 'x' }],
    ['POST users/:sub/mail', 'POST', `/api/users/${vic?.sub}/mail`, {}],
    ['DELETE users/:sub', 'DELETE', `/api/users/${vic?.sub}`, {}],
    ['POST access-request decision', 'POST', '/api/access-requests/nope/decision', { decision: 'approve' }],
    ['POST import', 'POST', '/api/import', { rows: [] }],
    ['POST mail/broadcast', 'POST', '/api/mail/broadcast', {}],
    ['POST mail/events/run', 'POST', '/api/mail/events/run', {}],
    ['POST alerts/run', 'POST', '/api/alerts/run', {}],
    ['POST escalations/run', 'POST', '/api/escalations/run', {}],
    ['POST digest/run', 'POST', '/api/digest/run', {}],
    ['POST mail/test', 'POST', '/api/mail/test', {}],
    ['POST notifications/retry', 'POST', '/api/notifications/retry', {}],
    ['POST notifications/test', 'POST', '/api/notifications/test', {}],
    ['POST ai/act (create an order)', 'POST', '/api/ai/act', { act: 'create_order', params: {} }],
    ['POST ai/notices', 'POST', '/api/ai/notices', {}],
    ['POST attachments review', 'POST', `/api/attachments/${fid}/review`, { status: 'ok' }],
    ['DELETE attachments/:id', 'DELETE', `/api/attachments/${fid}`, {}],
    ['POST customers', 'POST', '/api/customers', { name: 'X' }],
    ['PATCH customers/:id', 'PATCH', `/api/customers/${cid}`, { name: 'Y' }],
    ['DELETE customers/:id', 'DELETE', `/api/customers/${cid}`, {}],
    ['POST customers/backfill', 'POST', '/api/customers/backfill', {}],
    ['POST order notes', 'POST', `/api/orders/${oid}/notes`, { body: 'x' }],
    ['DELETE an order note', 'DELETE', `/api/orders/${oid}/notes/${nid}`, {}],
    ['PUT order qc', 'PUT', `/api/orders/${oid}/qc`, { items: [] }],
    ['PUT order tags', 'PUT', `/api/orders/${oid}/tags`, { tags: ['x'] }],
    ['POST orders/bulk', 'POST', '/api/orders/bulk', { ids: [oid], action: 'status', value: 'closed' }],
    ['PUT docs edits', 'PUT', `/api/docs/order/${oid}/edits`, { fields: {} }],
    ['POST docs link', 'POST', `/api/docs/order/${oid}/link`, {}],
    ['POST docs send', 'POST', `/api/docs/order/${oid}/send`, {}],
  ];
  const open = [];
  for (const [label, m, p, b] of probes) {
    const r = await call(m, p, b, viewer);
    if (r.status !== 403) open.push(`${label} → ${r.status} ${r.text.slice(0, 60)}`);
  }
  ok(open.length === 0, `${probes.length} routes, one answer: 403`, open.join(' | '));

  // The upload is multipart and cannot go through `call`, so it is its own probe.
  const viewerUpload = await upload(viewer);
  ok(viewerUpload.status === 403, 'and a file upload is refused too, before a byte is stored',
    `${viewerUpload.status} ${viewerUpload.text.slice(0, 80)}`);

  console.log('\nwhat a viewer still does - the refusal must not spill over');
  const reader = [
    ['GET /api/bootstrap', 'GET', '/api/bootstrap', null],
    ['GET /api/orders/:id/notes', 'GET', `/api/orders/${oid}/notes`, null],
  ];
  for (const [label, m, p] of reader) {
    const r = await api(p, { method: m }, viewer);
    ok(r.status === 200, `${label} is still open to read`, String(r.status));
  }
  const fileGet = await fetch(BASE + `/api/attachments/${fid}/file`, { headers: { cookie: viewer } });
  ok(fileGet.status === 200, 'and a file on the order can be opened by them', String(fileGet.status));

  // The priced documents are the one deliberate exception: an invoice and an
  // order file carry the rate, so they sit behind `order`/`send` even though the
  // order itself is readable. This is a decision, not an oversight - the check is
  // here so nobody "fixes" it by accident.
  const doc = await api(`/api/docs/order/${oid}`, {}, viewer);
  ok(doc.status === 403, 'while a priced document stays closed to a read-only account', String(doc.status));

  const ownView = await call('POST', '/api/views', { name: 'My list', filters: {} }, viewer);
  ok(ownView.status === 200, 'a private saved view is theirs to make', String(ownView.status));
  const like = await call('POST', `/api/users/${vic?.sub}/likes`, {}, viewer);
  ok(like.status === 200, 'so is a like on a colleague', String(like.status));
  const ask = await call('POST', '/api/access-requests', { role: 'editor', dept: 'Sales', note: 'I need order entry' }, viewer);
  ok(ask.status === 200, 'and asking for more access, which is the only way out of the role', String(ask.status));

  console.log('\nthe same routes still work for the people who do the work');
  const salesTag = await call('PUT', `/api/orders/${oid}/tags`, { tags: ['rush'] }, sales);
  ok(salesTag.status === 200, 'Sales edits an order it works', String(salesTag.status));
  const salesUpload = await upload(sales);
  ok(salesUpload.status === 200, 'and can attach a drawing to it', String(salesUpload.status));
  const salesNote = await call('POST', `/api/orders/${oid}/notes`, { body: 'from Sales' }, sales);
  ok(salesNote.status === 200, 'and write on it', String(salesNote.status));
} catch (e) {
  console.log('  FAIL threw - ' + (e && (e.stack || e.message)));
  fails.push('threw');
  console.log(log.slice(-1200));
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
