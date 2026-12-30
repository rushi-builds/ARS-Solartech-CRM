#!/usr/bin/env node
/**
 * The challan, the Teams webhook, and the two guards around them.
 *
 * Three things came out of a review of a stale branch, and each one is small
 * enough to be worth exactly what it costs:
 *
 *  1. **A Teams webhook is not a bare JSON endpoint.** It wants a MessageCard,
 *     and a 400 from it is a page of HTML nobody reads. Every other gateway
 *     keeps the plain contract.
 *  2. **A delivery challan says what it is.** `DELIVERY CHALLAN / PACKING LIST`,
 *     the order it travels against, and one free line the office typed - not an
 *     apology about a missing rate.
 *  3. **A tax invoice stays a tax invoice.** The same stale branch had replaced
 *     the priced table (HSN / Rate / GST / Amount) with the challan's four
 *     columns, which would have sent customers an invoice with no tax on it.
 *     Column three below holds that line.
 *
 * A GSTIN is printed on a tax invoice, so a malformed one is dropped at the
 * door (master already does this in `cleanFields` - this pins it); a missing
 * font falls back to the standard faces instead of failing the download; and a
 * missing secret is said once, in the log, with the line that fixes it.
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

const docpdf = readFileSync('src/docpdf.ts', 'utf8');
const docs = readFileSync('src/docs.ts', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-docs.ts', 'utf8') + readFileSync('src/routes-comms.ts', 'utf8');
const mailSend = readFileSync('src/mail-send.ts', 'utf8');
const appjs = readFileSync('public/app.js', 'utf8');
const live = readFileSync('src/live.ts', 'utf8');
const notify = readFileSync('src/notify.ts', 'utf8');
const workerAll = worker + notify;

/* ── the webhook has two shapes, and picks between them ─────────────────── */
console.log('\nthe webhook');
ok(/'@type': 'MessageCard'/.test(workerAll), 'a Teams webhook gets a MessageCard');
ok(/const isTeams = /.test(workerAll) && /webhook\\.office\\.com/.test(workerAll), 'and is recognised by its host');
ok(/channel: n\.channel,\r?\n\s+to: n\.target,/.test(workerAll), 'every other gateway keeps the plain contract');
ok(/if \(!webhookUrl\) throw new Error\('Webhook URL is not set'\)/.test(workerAll), 'with no URL the send fails loudly');

/* ── the challan's own words, once each ─────────────────────────────────── */
console.log('\nthe challan');
ok(/DELIVERY CHALLAN \/ PACKING LIST/.test(docs), 'the sheet calls itself a delivery challan and packing list');
// Whitelist, label, model: three, and never a fourth - the branch this came
// from had the field twice in each list, so the editor drew it twice.
const remarkUses = (docs.match(/'challanRemark'/g) || []).length;
ok(remarkUses === 3, 'the remark is one field: whitelist, label, model',
  `${remarkUses} mentions`);
ok((docs.match(/key: 'challanRemark'/g) || []).length === 1, 'the editor offers it once');
ok(/challanRemark: t\('challanRemark'\) \|\| ''/.test(docs), 'and it travels in the model');
ok(/challanRemark\?: string/.test(docpdf) && /const remark = String\(m\.challanRemark \|\| ''\)\.trim\(\)/.test(docpdf),
  'the PDF prints it under the load');
ok(!/This load travels without a value/.test(docpdf), 'and the apology about a missing rate is gone');
ok(/const remarkAt = remarkLines\.map/.test(docpdf)
  && /remarkAt\[remarkAt\.length - 1\]/.test(docpdf)
  && /top - remarkAt\[i\]/.test(docpdf),
  'the box is sized from the lowest line it holds');
ok(/add the rate on order|Add the rate on order/i.test(docpdf) === false, 'nor is it rewritten on the sheet');

/* ── two people, one sheet ──────────────────────────────────────────────── */
console.log('\ntwo people, one sheet');
ok(/error: 'stale_doc'/.test(worker) && /String\(current\.updated_at\) > baseAt/.test(worker),
  'a save built on an older copy is refused, not written over');
ok(/const baseAt = body && typeof body.baseAt === 'string'/.test(worker), 'and the base is optional, so old callers still work');
ok(/baseAt\s*\}\s*\)/.test(appjs) || /\{ fields, numbers, baseAt \}/.test(appjs), 'the editor sends the version it was drawn from');
ok(/stale_doc' \|\| e\.status === 409\)\) loadDocs\(true\)/.test(appjs), 'and reloads the other person\'s version instead of retyping');
ok(/doc: S\.docEdit && S\.docEdit\.kind && S\.docEdit\.id/.test(appjs), 'the pencil says which sheet this tab has open');
ok(/sub !== me && \(p\.doc === raw \|\| p\.doc === key\)/.test(appjs), 'and the warning is for that sheet only');
ok(/doc: typeof msg\.doc === 'string'/.test(String(live)), 'the presence channel carries it');

/* ── the tax invoice is untouched ───────────────────────────────────────── */
console.log('\nthe tax invoice');
for (const col of ["label: 'HSN / SAC'", "label: 'Rate'", "label: 'GST'", "label: 'Amount'", "label: 'Description of supply'"]) {
  ok(docpdf.includes(col), `a priced invoice still has ${col.replace("label: ", '').replace(/'/g, '')}`);
}
ok(/m\.priced\s*\n?\s*\?/.test(docpdf) || /const cols: Col\[\] = m\.priced/.test(docpdf),
  'and the priced and unpriced tables are still two different tables');

/* ── fonts and configuration do not take the day down ───────────────────── */
console.log('\nwhen something is missing');
ok(/StandardFonts\.Helvetica/.test(docpdf) && /falling back to the standard faces/.test(docpdf),
  'a broken font falls back to the standard faces');
// A missing secret is not announced by an isolate-wide flag - that is the
// request-state hazard smoke:request-state forbids (request A writes it,
// request B reads it). It is said where the send fails, in the outbox row the
// shop actually reads, together with the command that ends it.
const hintUses = ((worker + notify).match(/secretHint\('/g) || []).length;
ok(hintUses >= 4, 'a missing secret names the command that sets it', `${hintUses} call sites`);
ok(/const secretHint = \(\.\.\.keys: string\[\]\): string =>/.test(mailSend), 'and it is a pure string, not remembered state');
ok(!/let configChecked/.test(worker), 'nothing is cached between requests');
for (const key of ['RESEND_API_KEY', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID']) {
  ok(workerAll.includes(`secretHint('${key}'`) || workerAll.includes(`, '${key}'`), `and ${key} is named in it`);
}
ok(docs.includes('wrangler secret put RESEND_API_KEY'), 'the document send says it too');

/* ── and on a real Worker: the model, the remark and the GSTIN ──────────── */
const PORT = 8841;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-challan-'));
const CONFIG = join(state, 'w.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-challan-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
const proc = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => { log += d; });
proc.stderr.on('data', (d) => { log += d; });
const stop = () => {
  try { proc.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  return { status: res.status, text, setCookie: res.headers.get('set-cookie') || '',
    json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
const cookieOf = (s) => (s || '').split(';')[0];

try {
  for (let i = 0; i < 200; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const owner = cookieOf(setup.setCookie);
  const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) }, owner);
  const put = (p, b) => api(p, { method: 'PUT', body: JSON.stringify(b) }, owner);
  const get = (p) => api(p, {}, owner);

  const order = await post('/api/orders', {
    customer: 'Challan Customer', mt: 6, kwp: 60,
    conf_date: '2026-11-20', due_date: '2026-12-20',
    // No rate: this order travels as a challan, not an invoice.
  });
  const id = order.json?.id;
  const dispatch = await post('/api/dispatches', { order_id: id, batch: 'B1', qty: 3, pdate: '2026-11-21' });
  const dispatchId = dispatch.json?.id;
  ok(!!(id && dispatchId), 'an unpriced load on its way out', `${id} / ${dispatchId}`);

  console.log('\non the paper, from the same model the PDF draws');
  const doc = await get(`/api/docs/challan/${dispatchId}`);
  ok(doc.status === 200, 'the challan model is served', `HTTP ${doc.status}`);
  ok(doc.json?.title === 'DELIVERY CHALLAN / PACKING LIST', 'it calls itself a packing list', String(doc.json?.title));

  const typed = await put(`/api/docs/challan/${dispatchId}/edits`, {
    fields: { challanRemark: 'Gate 2 delivery, crane included' },
  });
  ok(typed.status === 200, 'the remark is saved', `HTTP ${typed.status} ${typed.text.slice(0, 120)}`);
  const after = await get(`/api/docs/challan/${dispatchId}`);
  ok(/Gate 2 delivery, crane included/.test(JSON.stringify(after.json || {})),
    'and the sheet carries it', String(after.json?.model?.challanRemark || after.json?.fields?.challanRemark || ''));

  console.log('\na GSTIN is checked at the door');
  // `cleanFields` drops a GSTIN that is not one, and normalises a real one. The
  // save still succeeds - the other lines in the same request are kept - but the
  // typo never reaches the paper, which is the point: a challan is a document a
  // customer's accountant reads.
  const bad = await put(`/api/docs/challan/${dispatchId}/edits`, {
    fields: { 'buyer.gstin': '27ABC', challanRemark: 'Gate 2 delivery, crane included' },
  });
  ok(bad.status === 200 && !bad.json?.fields?.['buyer.gstin'], 'a malformed one is dropped, not printed',
    `HTTP ${bad.status} fields=${JSON.stringify(bad.json?.fields || {})}`);
  ok(!!bad.json?.fields?.challanRemark, 'and the good line beside it is kept', JSON.stringify(bad.json?.fields || {}));
  const good = await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { 'buyer.gstin': '27abcde1234f1z5' } });
  ok(good.json?.fields?.['buyer.gstin'] === '27ABCDE1234F1Z5', 'a real one is kept, in capitals',
    `HTTP ${good.status} ${JSON.stringify(good.json?.fields || {})}`);
  const cleared = await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { 'buyer.gstin': '' } });
  ok(cleared.status === 200, 'and an unregistered buyer can have none', `HTTP ${cleared.status}`);

  // A long remark wraps to two lines; the box is sized from the lowest line, so
  // it still renders and nothing is drawn past the edge.
  const longRemark = 'Gate 2 delivery at the site store, crane included, unloading by the customer, weighbridge slip to be returned to the office with the LR copy on the same day.';
  const long = await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { challanRemark: longRemark } });
  ok(long.status === 200 && !!long.json?.fields?.challanRemark, 'a long remark is kept', `HTTP ${long.status}`);
  const longPdf = await get(`/api/docs/challan/${dispatchId}/pdf`);
  ok(longPdf.status === 200 && longPdf.text.includes('%PDF'), 'and the sheet still renders with it', `HTTP ${longPdf.status}`);
  await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { challanRemark: 'Gate 2 delivery, crane included' } });

  console.log('\ntwo people, one sheet');
  // A fresh write is the version both people would have opened.
  const seed = await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { notes: 'Loaded by Ravi' } });
  ok(seed.status === 200, 'the sheet is written once', `HTTP ${seed.status}`);
  const base = seed.json && seed.json.updated_at;
  const first = await put(`/api/docs/challan/${dispatchId}/edits`, {
    fields: { notes: 'Loaded by Ravi' }, baseAt: base,
  });
  ok(first.status === 200, 'a save built on the current copy goes through', `HTTP ${first.status} ${first.json?.message || ''}`);
  const second = await put(`/api/docs/challan/${dispatchId}/edits`, {
    fields: { notes: 'Typed by Amit' }, baseAt: base,
  });
  ok(second.status === 409 && second.json?.error === 'stale_doc', 'a save built on the older copy is refused',
    `HTTP ${second.status} ${second.json?.message || ''}`);
  ok(!!second.json?.by || !!second.json?.at, 'and it names whose version is on the paper',
    `${second.json?.by || '-'} ${second.json?.at || ''}`);
  const after409 = await get(`/api/docs/challan/${dispatchId}`);
  ok(!/Typed by Amit/.test(JSON.stringify(after409.json || {})), 'nothing of the refused save was written');
  ok(/Loaded by Ravi/.test(JSON.stringify(after409.json || {})), 'the first save is still the one on the sheet');
  const legacy = await put(`/api/docs/challan/${dispatchId}/edits`, { fields: { notes: 'No base at all' } });
  ok(legacy.status === 200, 'a caller that sends no base keeps last-writer-wins', `HTTP ${legacy.status}`);

  console.log('\nand the PDF is still built');
  const pdf = await get(`/api/docs/challan/${dispatchId}/pdf`);
  ok(pdf.status === 200, 'the challan renders', `HTTP ${pdf.status}`);
  const bytes = Buffer.from(pdf.text, 'binary').slice(0, 5).toString();
  ok(pdf.text.includes('%PDF') || bytes === '%PDF-', 'as a real PDF document');
  // Set CHALLAN_PDF=path to keep a copy - handy when the box (or the remark
  // under it) is being laid out by eye.
  if (process.env.CHALLAN_PDF) writeFileSync(process.env.CHALLAN_PDF, Buffer.from(pdf.text, 'binary'));
} catch (e) {
  console.error('smoke threw:', e && e.message);
  console.error(log.slice(-1200));
  fails.push('smoke threw');
}

if (fails.length) {
  console.error('\nFAIL - challan and webhook:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - a challan says what it is, an invoice stays an invoice, and a Teams webhook gets its card');
process.exit(0);
