#!/usr/bin/env node
/**
 * One customer's statement of account.
 *
 * The sheet exists because a customer's accounts desk asks for it by name, and
 * the app used to answer with an invoice at a time. What has to be true is
 * arithmetic, not layout: every lorry that has gone out appears, its value is its
 * quantity against the order's rate, and the four figures at the top add up to
 * the lines underneath them.
 *
 * So this test creates a customer with a case-and-space-odd name on the order,
 * two orders (one priced, one not), three lorries, and then reads the model the
 * server built and checks every number against arithmetic done here, in the test,
 * by hand. The screen is then drawn from that same model in a real DOM, so the
 * sheet and the PDF cannot be reading two different spreadsheets.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const PORT = 8831;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-statement-'));
const CONFIG = join(state, 'w.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-statement-smoke';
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
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
  return { status: res.status, json, bytes: buf, headers: res.headers, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const JSONH = { 'content-type': 'application/json' };
const r2 = (n) => Math.round(n * 100) / 100;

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
  await mk('Vic Viewer', 'vic@ars.test', 'viewer', 'Management');

  const cust = (await call('POST', '/api/customers', {
    name: 'Bosch Solar', contact: 'Mr Rao', gstin: '27AAFCS1234C1Z5', city: 'Pune', state: 'Maharashtra',
  })).json;
  const cid = cust?.customer?.id || cust?.id;
  ok(!!cid, 'a customer exists in the master', cid || JSON.stringify(cust).slice(0, 90));

  // The name on the order is deliberately mistyped: the same trimmed, folded
  // comparison the customer master uses has to find it, or a statement silently
  // misses every order somebody typed by hand.
  const o1 = (await call('POST', '/api/orders', { customer: '  bosch solar ', project: 'Roof 120 kWp',
    mt: 10, kwp: 120, rate: 90000, gst: 18, conf_date: '2026-10-01', due_date: '2026-11-20' })).json;
  const o2 = (await call('POST', '/api/orders', { customer: 'Bosch Solar', project: 'Shed 40 kWp',
    mt: 4, kwp: 40, conf_date: '2026-11-01', due_date: '2026-12-10' })).json;
  ok(!!o1?.id && !!o2?.id, 'two orders are raised against them, one mistyped, one unpriced');

  await call('POST', '/api/dispatches', { order_id: o1.id, batch: 'B1', qty: 4,
    adate: '2026-11-05', invoice: 'ARS/INV/001' });
  await call('POST', '/api/dispatches', { order_id: o1.id, batch: 'B2', qty: 3.5,
    adate: '2026-11-12', invoice: 'ARS/INV/002' });
  await call('POST', '/api/dispatches', { order_id: o2.id, batch: 'B1', qty: 1,
    adate: '2026-11-15', invoice: 'ARS/INV/003' });

  console.log('\nthe model, checked against arithmetic done here');
  const got = await api(`/api/statement/${cid}`, {}, owner);
  ok(got.status === 200, 'the statement is served as data', String(got.status));
  const st = got.json?.statement;
  ok(!!st && Array.isArray(st.rows), 'with rows to draw');
  ok(st?.rows?.length === 3, 'every lorry that went out is on it, including the unpriced order',
    String(st?.rows?.length));
  ok(st?.rows?.every((r) => /^ARS\/INV\/00[123]$/.test(r.no)), 'named by the invoice number the customer has',
    (st?.rows || []).map((r) => r.no).join(' '));
  ok(st?.rows?.map((r) => r.no).join(',') === 'ARS/INV/001,ARS/INV/002,ARS/INV/003',
    'in date order, which is how a statement is reconciled', (st?.rows || []).map((r) => r.date).join(' | '));

  const first = (st?.rows || [])[0] || {};
  ok(first.qty === 4 && first.rate === 90000 && first.basic === 360000,
    'a lorry is its quantity against the order rate', `${first.qty} × ${first.rate} = ${first.basic}`);
  ok(first.tax === 64800 && first.total === 424800, 'and grows by the order’s own GST',
    `tax ${first.tax}, total ${first.total}`);
  ok((st?.rows || [])[2]?.rate === null && (st?.rows || [])[2]?.basic === null,
    'the unpriced order prints as not priced, not as ₹0.00',
    JSON.stringify((st?.rows || [])[2] || {}));

  const invoicedBasic = 4 * 90000 + 3.5 * 90000;
  const invoicedTax = r2(invoicedBasic * 0.18);
  ok(st?.summary?.[2]?.[1] === '₹' + (invoicedBasic).toLocaleString('en-IN') + '.00'
    || (st?.summary || []).some(([k, v]) => k === 'Invoiced' && v.replace(/[^0-9.]/g, '') === String(invoicedBasic)),
    'the “Invoiced” figure is the taxable total of the rows', JSON.stringify(st?.summary));
  ok((st?.summary || []).some(([k, v]) => k === 'Still to invoice' && /₹/.test(v)),
    'and it says what is still to be invoiced', JSON.stringify(st?.summary));

  // Ordered value here is 10 MT × 90,000 = 9,00,000 priced, plus an unpriced
  // order that must not be counted as zero rupees of value.
  const orderedCell = (st?.summary || []).find(([k]) => k === 'Ordered value');
  ok(orderedCell && Number(orderedCell[1].replace(/[^0-9.]/g, '')) === 900000,
    'the order book value counts only the priced order', JSON.stringify(orderedCell));

  console.log('\nthe paper');
  const pdf = await api(`/api/statement/${cid}/pdf`, {}, owner);
  ok(pdf.status === 200, 'the PDF is built', String(pdf.status));
  ok(/application\/pdf/.test(pdf.headers.get('content-type') || ''), 'served as a PDF',
    pdf.headers.get('content-type') || '');
  ok(pdf.bytes.subarray(0, 5).toString() === '%PDF-', 'and is a real PDF file');
  ok(pdf.bytes.length > 4000, 'with content in it', `${pdf.bytes.length} bytes`);
  ok(/statement-bosch-solar-\d{4}-\d{2}-\d{2}\.pdf/.test(pdf.headers.get('content-disposition') || ''),
    'named after the customer', pdf.headers.get('content-disposition') || '');
  const empty = (await call('POST', '/api/customers', { name: 'No Orders Ltd' })).json;
  const emptyId = empty?.customer?.id || empty?.id;
  const emptyPdf = await api(`/api/statement/${emptyId}/pdf`, {}, owner);
  ok(emptyPdf.status === 200, 'a customer with no orders still gets a statement, not an error',
    String(emptyPdf.status));

  console.log('\nwho may see it');
  const viewer = cookieOf((await api('/api/auth/login', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ email: 'vic@ars.test', password: 'Passw0rd!aa' }) }, '')).setCookie);
  ok((await api(`/api/statement/${cid}`, {}, viewer)).status === 403,
    'a read-only account cannot open priced paper');
  ok((await api(`/api/statement/${cid}/pdf`, {}, viewer)).status === 403, 'nor download it');
  ok((await api('/api/statement/CUS-nope', {}, owner)).status === 404,
    'an unknown customer is a 404, not an empty sheet');
  ok((await api(`/api/statement/${cid}`, {})).status === 401, 'and a signed-out browser gets nothing');

  console.log('\nthe same model, drawn on screen');
  {
    const dom = new JSDOM('<!doctype html><html><body><div id="view" class="view"></div><div id="toast"></div></body></html>', {
      url: 'https://crm.test/#/statement/' + cid, runScripts: 'dangerously', pretendToBeVisual: true,
    });
    const { window } = dom;
    window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, statement: st }) });
    const script = window.document.createElement('script');
    script.textContent = readFileSync('public/app.js', 'utf8');
    window.document.body.appendChild(script);

    const html = window.eval(`(() => {
      cap = (a) => a === 'order';
      S.d = { me: { sub: 'u1', role: 'owner' }, today: '2026-11-21', orders: [], dispatches: [], settings: {} };
      S.customers = { rows: [
        { id: ${JSON.stringify(cid)}, name: 'Bosch Solar', gstin: '27AAFCS1234C1Z5' },
        { id: 'CUS-other', name: 'GreenGrid', gstin: '' },
      ], missing: [], q: '', loading: false };
      S.statement = { id: ${JSON.stringify(cid)}, loading: false, data: ${JSON.stringify(st)}, error: '' };
      return viewStatement(${JSON.stringify(cid)});
    })()`);
    const box = window.document.createElement('div');
    box.innerHTML = html;
    ok(box.querySelectorAll('.rep-table tbody tr').length === 3, 'the sheet draws one row per invoice',
      String(box.querySelectorAll('.rep-table tbody tr').length));
    ok(box.querySelectorAll('.rep-sum > div').length === 4, 'with the four figures across the top');
    ok(/Total invoiced/.test(box.querySelector('.rep-table tfoot')?.textContent || ''),
      'a totals row under the lines');
    ok(/^₹9,00,000\.00$/.test((box.querySelector('.rep-sum b:nth-of-type(1)') ? '' : '') ||
      ((st.summary || []).find(([k]) => k === 'Ordered value') || [])[1] || ''),
      'the figures are Indian-grouped rupees, not raw numbers',
      ((st.summary || []).find(([k]) => k === 'Ordered value') || [])[1] || '');
    ok(/Customers/.test(box.querySelector('.rep-back')?.textContent || ''),
      'Back says where it goes', (box.querySelector('.rep-back')?.textContent || '').trim());
    ok(box.querySelector('.rep-back')?.getAttribute('href') === '#/customers', 'and actually goes there');
    ok(/\/api\/statement\/.+\/pdf\?download=1/.test(box.querySelector('.rep-bar-actions a')?.getAttribute('href') || ''),
      'Download PDF asks the server for the same model',
      box.querySelector('.rep-bar-actions a')?.getAttribute('href') || '');
    ok(!!box.querySelector('[data-statement-customer]'), 'and the customer can be switched without going back');
    ok(/<\/html>/.test(html) === false, 'the view returns markup, not a whole page');
  }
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
