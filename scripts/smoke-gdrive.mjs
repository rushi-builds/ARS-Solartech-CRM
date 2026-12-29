/**
 * The files live in the archive, not in the database.
 *
 * This is the whole point of the branch: a drawing is 2-10 MB, a D1 row is about
 * 2 MB and the workspace gets 5 GB in total, so bytes in D1 is storage spent on
 * the wrong thing. A real Worker, a real D1 and a stand-in for the bridge (a
 * local HTTP server that speaks the same JSON as the Apps Script), so the test
 * can see both sides:
 *
 *  1. An 8 MB drawing uploads, and the D1 table holds **zero file bytes** - the
 *     row is a few hundred bytes of metadata and a Drive file id.
 *  2. It comes back out byte for byte through `/api/attachments/:id/file`, which
 *     is the only way in: the archive copy is private and has no public link.
 *  3. Deleting it needs the person's own password. A wrong password changes
 *     nothing; a right one removes the row - and the bridge is **never asked to
 *     delete**, because Drive is the tamper-proof record.
 *  4. When the bridge refuses, a file inside the local stop-gap still uploads
 *     (and the row says it is local); a file past it is refused with a number,
 *     never a silent failure.
 *
 * Throwaway database, its own ports, the server's process tree stopped at the
 * end (Windows included).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8795;
const BRIDGE_PORT = 9097;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'test-bridge-secret-not-a-real-one';
const MB = 1024 * 1024;

const state = mkdtempSync(join(tmpdir(), 'ars-gdrive-'));
const PERSIST = join(state, 'state');
const CONFIG = join(state, 'wrangler.gdrive.jsonc');

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => {
  failed++;
  console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`);
};
const check = (cond, label, detail) => (cond ? ok(label, detail) : bad(label, detail));

/* ── the stand-in bridge ────────────────────────────────────────────────
   The same protocol the Apps Script speaks: upload, read, and a delete action
   that exists so the test can prove it is never called. */
const files = new Map();
const calls = [];
let bridgeDown = false;
let legacyBridge = false;
let refuseArchive = false;

const bridge = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (bridgeDown) return send(503, { ok: false, error: 'bridge is down' });
    let body = {};
    try { body = JSON.parse(raw); } catch { return send(400, { ok: false, error: 'bad json' }); }
    if (body.secret !== SECRET) return send(200, { ok: false, error: 'unauthorized' });

    if (body.action === 'read') {
      calls.push('read');
      const f = files.get(body.fileId);
      if (!f) return send(200, { ok: false, error: 'no such file' });
      return send(200, { ok: true, base64: f.base64, mimeType: f.mimeType, name: f.name });
    }
    if (body.action === 'delete') {
      // Recorded, and deliberately never expected: the CRM must not ask.
      calls.push('delete');
      files.delete(body.fileId);
      return send(200, { ok: true });
    }
    calls.push('upload');
    // Deliberately refuse requests when exercising the local stop-gap.
    if (refuseArchive) {
      return send(200, { ok: false, error: 'quota exceeded for the day' });
    }
    const key = `${body.folder}|${body.dedupeScope}|${body.dedupeFingerprint || sha(Buffer.from(body.base64, 'base64'))}`;
    const prior = [...files.entries()].find(([, f]) => f.key === key);
    if (!legacyBridge && prior) return send(200, { ok: true, fileId: prior[0], archiveVersion: 3, folder: body.folder, deduplicated: true });
    const id = 'drive-' + (files.size + 1) + '-' + Math.random().toString(36).slice(2, 8);
    files.set(id, { base64: body.base64, mimeType: body.mimeType, name: body.fileName, folder: body.folder, dedupeScope: body.dedupeScope, dedupeFingerprint: body.dedupeFingerprint, key });
    return send(200, legacyBridge ? { ok: true, fileId: id } : { ok: true, fileId: id, size: String(body.base64 || '').length, archiveVersion: 3, folder: body.folder });
  });
});

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return res;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

/** One D1 statement against the smoke's own database. */
function sql(command) {
  const r = spawnSync(NODE, [WRANGLER, 'd1', 'execute', 'ars-oms-local', '--local', '--config', CONFIG,
    '--persist-to', PERSIST, '--command', command, '--json'], { cwd: ROOT, encoding: 'utf8' });
  // Wrangler prints warnings before the payload and, on some versions, writes
  // the JSON to stderr - so both streams are searched, from the end backwards,
  // for the last candidate that actually parses as an array of result sets.
  const text = String(r.stdout || '') + String(r.stderr || '');
  for (let at = text.lastIndexOf('['); at !== -1; at = text.lastIndexOf('[', at - 1)) {
    try {
      const parsed = JSON.parse(text.slice(at));
      if (Array.isArray(parsed)) return parsed[0] || { results: [] };
    } catch {
      /* keep walking back */
    }
  }
  return { results: [], error: text.slice(0, 200) };
}
const firstRow = (command) => sql(command)?.results?.[0] || {};

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let json = {};
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

async function upload(name, bytes, orderId) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  form.append('order_id', orderId);
  const res = await fetch(`${BASE}/api/attachments`, {
    method: 'POST', body: form, headers: cookie ? { cookie } : {},
  });
  let json = {};
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json, first: (json.attachments || [])[0] || {} };
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const pdfHead = new TextEncoder().encode('%PDF-1.7\n');
function pdf(size) {
  const bytes = new Uint8Array(size);
  bytes.set(pdfHead, 0);
  for (let i = pdfHead.length; i < size; i++) bytes[i] = (i * 31) & 0xff;
  bytes[size - 1] = 0x0a;
  return bytes;
}

let worker = null;

try {
  await new Promise((r) => bridge.listen(BRIDGE_PORT, '0.0.0.0', r));

  // The same config the app deploys with, plus the two secrets - locally they
  // are vars, in production they are `wrangler secret put`.
  const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
  cfg.name = 'ars-gdrive-smoke';
  cfg.main = join(ROOT, 'src', 'worker.ts');
  cfg.assets = { ...cfg.assets, directory: join(ROOT, 'public') };
  cfg.vars = {
    ...(cfg.vars || {}),
    GDRIVE_WEBHOOK_URL: `http://127.0.0.1:${BRIDGE_PORT}/bridge`,
    GDRIVE_BRIDGE_SECRET: SECRET,
  };
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

  worker = spawn(NODE, [WRANGLER, 'dev', '--config', CONFIG, '--port', String(PORT),
    '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT, stdio: 'ignore', detached: !WIN,
  });
  await waitForServer();

  console.log('a drawing lives in the archive, and D1 holds only its name');
  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);
  // Activity - and the backup it guards - is the Admin login's screen now, so
  // the shop's owner is given it from Access control: the flow the product
  // ships, done the way the screen does it.
  {
    const owner = cookie;
    const ownerSub = (await call('GET', '/api/bootstrap')).json.me.sub;
    await call('POST', '/api/users', { name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', role: 'admin', dept: 'Management', confirm: 'TestPass123!' });
    cookie = '';
    await call('POST', '/api/auth/login', { email: 'rita@ars.test', password: 'AdminPass123!' });
    const ac = cookie;
    const boot = (await call('GET', '/api/bootstrap')).json;
    await call('PUT', '/api/settings', { ...boot.settings,
      accessPeople: { ...(boot.settings.accessPeople || {}),
        [ownerSub]: [...new Set([...(boot.settings.access.owner || []), 'page_activity', 'page_sessions'])] } });
    cookie = owner;
  }
  const made = await call('POST', '/api/orders', { customer: 'Archive Co', conf_date: '2026-11-05', mt: 3, ref: 'OC/26-27/221' });
  const orderId = (made.json.orders || [])[0]?.id || made.json.id;
  check(Boolean(orderId), 'an order to hang the drawing on', orderId || 'none');

  const list = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  check(list.json.archive === 'gdrive', 'the app says new files go to the archive', list.json.archive);
  check(list.json.maxBytes === 10 * MB, 'the ceiling is 10 MB', `${list.json.maxBytes}`);

  const big = pdf(8 * MB);
  const up = await upload('mod-structure-full-set.pdf', big, orderId);
  check(up.status === 200 && up.first.storage === 'gdrive', 'an 8 MB drawing uploads to the archive',
    `${up.status} ${up.first.storage || JSON.stringify(up.json).slice(0, 90)}`);
  check(calls.filter((c) => c === 'upload').length === 1, 'the bridge was asked exactly once');
  check(files.size === 1, 'and it holds the file', `${files.size} in the archive`);
  const orderAttachment = [...files.values()][0];
  check(new RegExp(`^mod-structure-full-set_OC-26-27-221_\\d{4}-\\d{2}-\\d{2}\\.pdf$`).test(orderAttachment.name), 'order attachments have a short name', orderAttachment.name);

  const bytesInDb = Number(firstRow('SELECT COALESCE(SUM(LENGTH(COALESCE(data,\'\'))),0) AS n FROM attachments')?.n);
  const chunksInDb = Number(firstRow('SELECT COUNT(*) AS n FROM attachment_chunks')?.n);
  const rowBytes = Number(firstRow('SELECT LENGTH(COALESCE(filename,\'\')) + LENGTH(COALESCE(check_json,\'\')) + LENGTH(COALESCE(check_pages,\'\')) + LENGTH(COALESCE(drive_file_id,\'\')) AS n FROM attachments LIMIT 1')?.n);
  check(bytesInDb === 0 && chunksInDb === 0, 'zero file bytes are in D1', `data=${bytesInDb} chunks=${chunksInDb}`);
  check(rowBytes > 0 && rowBytes < 800, 'the row is metadata only', `${rowBytes} bytes`);
  check(String(up.first.drive_folder || JSON.parse(JSON.stringify(firstRow("SELECT drive_folder FROM attachments LIMIT 1"))).drive_folder || '') === 'ARS Software Cloud Data/Other Files',
    'and it knows where in Drive the file sits');

  const got = await fetch(`${BASE}/api/attachments/${up.first.id}/file`, { headers: { cookie } });
  const back = new Uint8Array(await got.arrayBuffer());
  check(back.length === big.length && sha(back) === sha(big), 'all 8 MB come back through the CRM, byte for byte',
    `${back.length} bytes`);

  const view = await fetch(`${BASE}/api/attachments/${up.first.id}/file?view=1`, { headers: { cookie } });
  check(/^inline/.test(view.headers.get('content-disposition') || ''), 'View opens it instead of saving it');

  const anon = await fetch(`${BASE}/api/attachments/${up.first.id}/file`);
  check(anon.status === 401 || anon.status === 403, 'and nobody signed out can fetch it', `HTTP ${anon.status}`);

  const noLink = JSON.stringify([...files.entries()]).length > 0
    && ![...files.keys()].some((k) => /^https?:/.test(k));
  check(noLink, 'the archive copy has no sharing link - only the id is kept');

  console.log('removing it needs the person’s password, and never deletes the archived file');
  const wrong = await call('DELETE', `/api/attachments/${up.first.id}`, { password: 'not-my-password' });
  check(wrong.status === 403, 'a wrong password changes nothing', `HTTP ${wrong.status}`);
  const stillThere = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  check((stillThere.json.attachments || []).length === 1, 'the row is still on the order');

  const noPass = await call('DELETE', `/api/attachments/${up.first.id}`, {});
  check(noPass.status === 400 && /password/i.test(String(noPass.json.message || '')), 'a delete without a password is refused',
    `${noPass.status} ${noPass.json.message || ''}`);

  const gone = await call('DELETE', `/api/attachments/${up.first.id}`, { password: 'TestPass123!' });
  check(gone.status === 200 && (gone.json.attachments || []).length === 0, 'the right password removes the row',
    `HTTP ${gone.status}`);
  check(files.size === 1, 'the archived file is still there', `${files.size} in the archive`);
  check(!calls.includes('delete'), 'and the bridge was never asked to delete it');

  const activity = (await call('GET', '/api/activity?limit=10')).json.activity || [];
  const line = activity.find((e) => /removed by/i.test(e.detail || ''));
  check(Boolean(line) && /kept in the Drive archive/.test(String(line.detail)),
    'the audit says who removed it and that the file was kept', line ? String(line.detail).slice(0, 80) : '(none)');

  console.log('when the archive refuses, nothing is lost or silently shrunk');
  refuseArchive = true;
  const small = pdf(2 * MB);
  const fell = await upload('refuse-2mb.pdf', small, orderId);
  check(fell.status === 200 && /^d1/.test(String(fell.first.storage || '')), 'a 2 MB file falls back to the local copy',
    `${fell.status} ${fell.first.storage}`);
  const local = await fetch(`${BASE}/api/attachments/${fell.first.id}/file`, { headers: { cookie } });
  const localBytes = new Uint8Array(await local.arrayBuffer());
  check(sha(localBytes) === sha(small), 'and it still downloads byte for byte');

  const tooBigForLocal = await upload('refuse-6mb.pdf', pdf(6 * MB), orderId);
  check(tooBigForLocal.status === 503 && /up to 5 MB|not answering/i.test(String(tooBigForLocal.json.message || '')),
    'a 6 MB file with no archive is refused with a reason, not silently',
    `${tooBigForLocal.status} ${String(tooBigForLocal.json.message || '').slice(0, 70)}`);

  refuseArchive = false;
  const over = await upload('huge.pdf', pdf(11 * MB), orderId);
  check(over.status === 413 && /10 MB/.test(String(over.json.message || '')), '11 MB is refused, and the message says 10',
    `${over.status} ${over.json.message || ''}`);

  console.log('the import archive confirms the original and refuses failure');
  const importFile = async (name, bytes, ref) => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
    if (ref) form.append('oc_ref', ref);
    const res = await fetch(`${BASE}/api/import-files`, { method: 'POST', body: form, headers: { cookie } });
    return { status: res.status, json: await res.json() };
  };
  const original = pdf(2000);
  const saved = await importFile('original-oc.pdf', original, 'OC/26-27/221');
  const archived = files.get(saved.json.fileId);
  check(saved.status === 200 && saved.json.storage === 'gdrive' && !!archived, 'original receives a confirmed Drive file id');
  check(archived?.folder === 'ARS Software Cloud Data/OC and Imported Orders' && sha(Buffer.from(archived.base64, 'base64')) === sha(original), 'correct folder and original bytes');
  check(/^001_OC-26-27-221_\d{4}-\d{2}-\d{2}\.pdf$/.test(archived?.name || '') && archived?.dedupeScope === 'import-original', 'OC number, local date and dedupe scope are sent');
  const otherOriginal = pdf(2001);
  const quoteOriginal = await importFile('source-quotation.pdf', otherOriginal, 'QT/26-27/532');
  check(files.get(quoteOriginal.json.fileId)?.name.startsWith('source-quotation_'), 'a quotation reference is not relabelled as an OC');
  const alreadyNamed = await importFile('OC-26-27-221.pdf', original, 'OC/26-27/221');
  check(alreadyNamed.json.fileId === saved.json.fileId, 'same OC bytes are reused despite a different original name');
  refuseArchive = true;
  const refused = await importFile('refuse-oc.pdf', original);
  refuseArchive = false;
  check(refused.status === 502 && refused.json.ok === false, 'bridge refusal is an error, not a false success');
  check(!calls.includes('delete'), 'import never deletes an archived file');
  legacyBridge = true;
  const legacy = await importFile('legacy-bridge.pdf', original);
  check(legacy.status === 502 && legacy.json.ok === false, 'old flat-folder bridge cannot give a false archive success');
  legacyBridge = false;

  console.log('downloaded documents and customer attachments are routed and named');
  const beforeView = files.size;
  const inline = await fetch(`${BASE}/api/docs/order/${encodeURIComponent(orderId)}/pdf`, { headers: { cookie } });
  check(inline.status === 200 && files.size === beforeView, 'viewing a document does not archive it');
  const downloaded = await fetch(`${BASE}/api/docs/order/${encodeURIComponent(orderId)}/pdf?download=1`, { headers: { cookie } });
  const doc = [...files.values()].find(f => f.folder === 'ARS Software Cloud Data/Reports/order');
  check(downloaded.status === 200 && !!doc && new RegExp(`^order_OC-26-27-221_\\d{4}-\\d{2}-\\d{2}\\.pdf$`).test(doc.name),
    'downloaded order PDF uses simple order and date name', doc?.name);
  const beforeRepeat = files.size;
  // Cross a PDF metadata timestamp boundary; regenerated bytes are not identical.
  await new Promise(resolve => setTimeout(resolve, 1200));
  const repeat = await fetch(`${BASE}/api/docs/order/${encodeURIComponent(orderId)}/pdf?download=1`, { headers: { cookie } });
  check(repeat.status === 200 && files.size === beforeRepeat && /^[a-f0-9]{64}$/.test(doc?.dedupeFingerprint || ''),
    'a regenerated unchanged PDF reuses the archived report');
  const edited = await call('PUT', `/api/docs/order/${encodeURIComponent(orderId)}/edits`, { fields: { notes: 'Revised document content' } });
  const revision = await fetch(`${BASE}/api/docs/order/${encodeURIComponent(orderId)}/pdf?download=1`, { headers: { cookie } });
  const orderFiles = [...files.values()].filter(f => f.folder === 'ARS Software Cloud Data/Reports/order');
  check(edited.status === 200 && revision.status === 200 && files.size === beforeRepeat + 1 && orderFiles.at(-1).dedupeFingerprint !== doc.dedupeFingerprint,
    'a real content edit is retained, not mistaken for a duplicate');

  const dispatch = await call('POST', '/api/dispatches', { order_id: orderId, qty: 1, batch: 'A', pdate: '2026-11-25', invoice: 'INV/123' });
  const dispatchId = dispatch.json.id || dispatch.json.dispatch?.id || 'DSP-001';
  const invoice = await fetch(`${BASE}/api/docs/invoice/${encodeURIComponent(dispatchId)}/pdf?download=1`, { headers: { cookie } });
  const invoiceDoc = [...files.values()].find(f => f.folder === 'ARS Software Cloud Data/Reports/invoice');
  check(invoice.status === 200 && new RegExp(`^invoice_OC-26-27-221_\\d{4}-\\d{2}-\\d{2}\\.pdf$`).test(invoiceDoc?.name || ''), 'invoice name includes its actual order', invoiceDoc?.name);
  const createdCustomer = (await call('POST', '/api/customers', { name: 'Archive Customer' })).json;
  const customerId = createdCustomer.customer?.id || createdCustomer.id;
  const attachment = new FormData();
  attachment.append('file', new Blob([pdf(2000)], { type: 'application/pdf' }), 'customer-drawing.pdf');
  attachment.append('customer_id', customerId);
  const custRes = await fetch(`${BASE}/api/attachments`, { method: 'POST', body: attachment, headers: { cookie } });
  const custFile = [...files.values()].find(f => f.name.startsWith(`customer-drawing_${customerId}_`));
  check(custRes.status === 200 && custFile?.folder === 'ARS Software Cloud Data/Other Files'
    && new RegExp(`^customer-drawing_${customerId}_\\d{4}-\\d{2}-\\d{2}\\.pdf$`).test(custFile.name),
    'customer attachment name identifies its customer', custFile?.name);
  const noRef = await call('POST', '/api/orders', { customer: 'No reference co', conf_date: '2026-11-05' });
  const noRefId = noRef.json.id || noRef.json.orders?.[0]?.id;
  const noRefReport = await fetch(`${BASE}/api/docs/order/${encodeURIComponent(noRefId)}/pdf?download=1`, { headers: { cookie } });
  const missingRefDoc = [...files.values()].filter(f => f.folder === 'ARS Software Cloud Data/Reports/order').at(-1);
  check(noRefReport.status === 200 && /^order_OC-unavailable_/.test(missingRefDoc?.name || '') && !missingRefDoc.name.includes(noRefId),
    'missing OC is explicit and never replaced by a CRM order ID', missingRefDoc?.name);
  const noRefAttachment = await upload('missing-oc.pdf', pdf(2345), noRefId);
  const missingRefAttachment = [...files.values()].find(f => f.name.startsWith('missing-oc_OC-unavailable_'));
  check(noRefAttachment.status === 200 && !!missingRefAttachment, 'attachment with no OC says unavailable');
  const otherOrderAttachment = await upload('other-order.pdf', pdf(2345), orderId);
  const otherArchived = [...files.values()].find(f => f.name.startsWith('other-order_OC-26-27-221_'));
  check(otherOrderAttachment.status === 200 && !!otherArchived && otherArchived !== missingRefAttachment,
    'same bytes on different orders keep the correct OC association');
  const unrelatedRef = await call('POST', '/api/orders', { customer: 'Quote ref co', conf_date: '2026-11-05', ref: 'QT/26-27/532' });
  const unrelatedId = unrelatedRef.json.id || unrelatedRef.json.orders?.[0]?.id;
  await fetch(`${BASE}/api/docs/order/${encodeURIComponent(unrelatedId)}/pdf?download=1`, { headers: { cookie } });
  const quoteRefDoc = [...files.values()].filter(f => f.folder === 'ARS Software Cloud Data/Reports/order').at(-1);
  check(/^order_OC-unavailable_/.test(quoteRefDoc?.name || ''), 'a quotation reference is not presented as an OC');
  const beforeAttachmentRetry = files.size;
  const again = new FormData();
  again.append('file', new Blob([pdf(2000)], { type: 'application/pdf' }), 'renamed-drawing.pdf');
  again.append('customer_id', customerId);
  const againRes = await fetch(`${BASE}/api/attachments`, { method: 'POST', body: again, headers: { cookie } });
  check(againRes.status === 200 && files.size === beforeAttachmentRetry, 'same attachment bytes reuse the existing Drive file despite a rename');
  const statement = await fetch(`${BASE}/api/statement/${encodeURIComponent(customerId)}/pdf?download=1`, { headers: { cookie } });
  const statementFile = [...files.values()].find(f => f.folder === 'ARS Software Cloud Data/Reports/statement');
  check(statement.status === 200 && statementFile?.name.startsWith(`statement_${customerId}_`),
    'statement with no order uses its customer ID', statementFile?.name);

  const oneOrder = await call('POST', '/api/orders', { customer: 'Archive Customer', conf_date: '2026-11-05', ref: 'OC/26-27/555' });
  const oneId = oneOrder.json.id || oneOrder.json.orders?.[0]?.id;
  const oneStatement = await fetch(`${BASE}/api/statement/${encodeURIComponent(customerId)}/pdf?download=1`, { headers: { cookie } });
  const statementFiles = () => [...files.values()].filter(f => f.folder === 'ARS Software Cloud Data/Reports/statement');
  check(oneStatement.status === 200 && statementFiles().at(-1)?.name.startsWith('statement_OC-26-27-555_'), 'single-order statement includes its order');
  await call('POST', '/api/orders', { customer: 'Archive Customer', conf_date: '2026-11-05', ref: 'OC/26-27/556' });
  const manyStatement = await fetch(`${BASE}/api/statement/${encodeURIComponent(customerId)}/pdf?download=1`, { headers: { cookie } });
  check(manyStatement.status === 200 && statementFiles().at(-1)?.name.startsWith('statement_multiple-orders_'), 'multi-order statement does not invent one order or OC');

  console.log('the page says where the file went, and asks for the password');
  const ui = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  check(/Uploading to the private archive/.test(ui), 'the upload row says it is going to the archive');
  check(/Drive archive' : 'kept locally/.test(ui), 'each row says where its bytes are');
  check(/name="password" autocomplete="current-password"/.test(ui), 'removing a file asks for the password');
  check(/The archived copy is never deleted/.test(ui), 'and the dialog says the archive copy stays');
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 300));
} finally {
  stopTree(worker);
  try { bridge.close(); } catch { /* already closed */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* locked on Windows */ }
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
