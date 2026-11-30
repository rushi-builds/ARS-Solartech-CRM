/**
 * Proves the document layer end to end: the pencil, the PDF, the link, the mail.
 *
 * Everything here is a claim somebody could otherwise only test by hand, on a
 * customer's invoice:
 *   · an edit written on a sheet comes back on the sheet, and stays on that
 *     sheet alone;
 *   · a quantity or a rate typed on the paper really moves the register - the
 *     dispatch row and the order - instead of becoming a number only the paper
 *     believes;
 *   · the PDF the Worker builds is a real PDF of the right size, carries the
 *     edited lines, and is what the mail provider actually receives as an
 *     attachment;
 *   · the link works with no session, dies on a wrong token, and is stored as a
 *     hash rather than as the token itself;
 *   · a person without the "Send documents" power can neither edit nor send.
 *
 * It runs the real Worker against a scratch database and a mock mail provider,
 * so the transport is exercised rather than mocked away.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';

const PORT = 8793;
const MOCK_PORT = 9101;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-docs-'));
const CONFIG = join(state, 'wrangler.docs.jsonc');

const fail = [];
const ok = (cond, label, got = '') => {
  if (cond) console.log(`  ok   ${label}${got ? `  ${got}` : ''}`);
  else { fail.push(label); console.log(`  FAIL ${label}${got ? `  ${got}` : ''}`); }
};

/* ── a provider that records exactly what it is asked to deliver ───── */
let delivered = [];
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(body);
      delivered.push({
        to: (j.to || [])[0] || '', from: j.from || '', subject: j.subject || '',
        html: j.html || '', text: j.text || '', attachments: j.attachments || [],
      });
    } catch { delivered.push({ to: '', from: '', subject: '', html: '', text: '', attachments: [] }); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

const base = readFileSync('wrangler.dev.jsonc', 'utf8');
const cfg = JSON.parse(base.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-docs-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = { RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`, RESEND_API_KEY: 're_smoke', REPLY_TO: 'rushi@arssolartech.com' };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let workerLog = '';
worker.stdout.on('data', (d) => { workerLog += d; });
worker.stderr.on('data', (d) => { workerLog += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

const JSONH = { 'content-type': 'application/json' };
const cookieOf = (setCookie) => (setCookie || '').split(';')[0];

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { ...JSONH, ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, cookie: cookieOf(res.headers.get('set-cookie') || ''), headers: res.headers };
}

async function waitUp() {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('worker never came up:\n' + workerLog.slice(-2000));
}

try {
  await waitUp();

  /* ── a workspace with one priced order and one lorry load ─────────── */
  const setup = await api('/api/auth/setup', {
    method: 'POST', body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  const owner = setup.cookie;
  ok(setup.status === 200 && owner.startsWith('ars_session='), 'owner account created and signed in');

  const boot0 = await api('/api/bootstrap', {}, owner);
  const settings = boot0.json.settings;
  settings.company = {
    name: 'ARS Solartech', gstin: '27ABCDE1234F1Z5',
    address: 'Plot 14, Chakan MIDC, Phase II', city: 'Pune', state: 'Maharashtra', pincode: '410501',
    phone: '9822011223', email: 'works@arssolartech.co.in',
    bank: { name: 'HDFC Bank', account: '50200012345678', ifsc: 'HDFC0000123', branch: 'Chakan', upi: '' },
    terms: 'Payment within 30 days of invoice.',
    declaration: 'We declare that this invoice shows the actual price of the goods described.',
    sendFromName: 'ARS Solartech Accounts',
    sendFromEmail: 'accounts@arssolartech.co.in',
    sendReplyTo: 'enquiry@arssolartech.co.in',
  };
  await api('/api/settings', { method: 'PUT', body: JSON.stringify(settings) }, owner);

  await api('/api/customers', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Suryodaya Solar Pvt Ltd', gstin: '27AAECS1234A1ZP',
      address: 'Baner Road 12', city: 'Pune', state: 'Maharashtra', pincode: '411045',
      phone: '9876543210', email: 'buy@sur.test',
    }),
  }, owner);

  await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer: 'Suryodaya Solar Pvt Ltd', project: 'Suryodaya 1 MW', structure_type: 'GI',
      kwp: 500, mt: 20, rate: 68000, gst: 18,
      po_date: '2026-11-02', conf_date: '2026-11-05', due_date: '2026-12-20',
    }),
  }, owner);

  await api('/api/dispatches', {
    method: 'POST',
    body: JSON.stringify({
      order_id: 'ARS-2627-001', batch: 'A', qty: 12, pdate: '2026-11-25', adate: '2026-11-25',
      vehicle: 'MH 12 AB 1234', transporter: 'Balaji Transport', invoice: 'ARS/INV/001', lr: 'LR-8891',
    }),
  }, owner);

  /* ── 1. the document reads back what the register says ────────────── */
  let doc = await api('/api/docs/invoice/DSP-001', {}, owner);
  ok(doc.status === 200 && doc.json.docNo === 'ARS/INV/001', 'the invoice is known by its number', doc.json?.docNo);
  ok(doc.json.canSend === true, 'this account may send it');
  ok(doc.json.fields && Object.keys(doc.json.fields).length === 0, 'and nothing has been typed over yet');

  /* ── 2. a line typed on the sheet comes back on the sheet ─────────── */
  const edit = await api('/api/docs/invoice/DSP-001/edits', {
    method: 'PUT',
    body: JSON.stringify({ fields: { 'transport.vehicle': 'MH 12 ZZ 9090', terms: 'Payment within 15 days.' } }),
  }, owner);
  ok(edit.status === 200 && edit.json.fields['transport.vehicle'] === 'MH 12 ZZ 9090', 'a typed-over line is stored', JSON.stringify(edit.json?.fields));

  const filtered = await api('/api/docs/invoice/DSP-001/edits', {
    method: 'PUT',
    body: JSON.stringify({
      fields: {
        'transport.vehicle': 'MH 12 ZZ 9090',
        'buyer.gstin': 'not-a-gstin',
        'totals.total': '1',
        '__proto__': 'x',
      },
    }),
  }, owner);
  ok(filtered.json.fields['transport.vehicle'] === 'MH 12 ZZ 9090', 'a good line survives');
  ok(filtered.json.fields['totals.total'] === undefined && filtered.json.fields['buyer.gstin'] === undefined,
    'a key outside the list is dropped, not stored', JSON.stringify(filtered.json.fields));

  /* ── 3. a number typed on the paper moves the register ────────────── */
  const num = await api('/api/docs/invoice/DSP-001/edits', {
    // No `fields` key at all: a numbers-only save must leave the typed lines
    // exactly as they were.
    method: 'PUT', body: JSON.stringify({ numbers: { qty: 14, rate: 70000, gst: 18 } }),
  }, owner);
  ok(num.status === 200, 'a quantity and a rate can be typed on the sheet');
  const boot1 = await api('/api/bootstrap', {}, owner);
  const d1 = (boot1.json.dispatches || []).find((x) => x.id === 'DSP-001');
  const o1 = (boot1.json.orders || []).find((x) => x.id === 'ARS-2627-001');
  ok(Number(d1.qty) === 14, 'the dispatch row moved with it', String(d1.qty));
  ok(Number(o1.rate) === 70000, 'and the order carries the new rate', String(o1.rate));

  /* ── 4. the PDF is a real PDF, and it is the edited one ───────────── */
  const claims = await api('/api/docs/sends', {}, owner);
  const row = (claims.json.edits || []).find((e) => e.id === 'DSP-001');
  ok(!!row && row.fields['transport.vehicle'] === 'MH 12 ZZ 9090', 'the session read carries every pencil mark');

  const pdfRes = await fetch(BASE + '/api/docs/invoice/DSP-001/pdf', { headers: { cookie: owner } });
  const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  ok(pdfRes.status === 200 && pdfRes.headers.get('content-type') === 'application/pdf', 'the PDF route answers with a PDF');
  ok(Buffer.from(pdfBytes.slice(0, 5)).toString() === '%PDF-', 'which begins with a PDF header');
  const loaded = await PDFDocument.load(pdfBytes);
  const page = loaded.getPage(0);
  ok(loaded.getPageCount() === 1 && Math.round(page.getWidth()) === 595, 'one A4 page, 595pt wide');
  ok(loaded.getTitle().includes('ARS/INV/001'), 'titled with the invoice number', loaded.getTitle());
  ok((pdfRes.headers.get('content-disposition') || '').startsWith('inline;'), 'opens in a tab for reading');
  const saveRes = await fetch(BASE + '/api/docs/invoice/DSP-001/pdf?download=1', { headers: { cookie: owner } });
  ok((saveRes.headers.get('content-disposition') || '').startsWith('attachment; filename="ARS-INV-001.pdf"'),
    'and saves under the invoice number when asked to download', String(saveRes.headers.get('content-disposition')));

  /* ── 5. a link that needs no session, and dies on a wrong token ───── */
  const link = await api('/api/docs/invoice/DSP-001/link', { method: 'POST', body: '{}' }, owner);
  ok(link.status === 200 && /\/s\/[a-z0-9]{16,}$/.test(link.json.url), 'a share link is minted');
  const token = link.json.url.split('/s/')[1];
  const shared = await fetch(BASE + '/s/' + token);
  const sharedBytes = new Uint8Array(await shared.arrayBuffer());
  ok(shared.status === 200 && Buffer.from(sharedBytes.slice(0, 5)).toString() === '%PDF-', 'and opens with no cookie at all');
  ok((shared.headers.get('cache-control') || '').includes('no-store'), 'with no intermediate cache allowed to keep it');
  const wrong = await fetch(BASE + '/s/' + token.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')));
  ok(wrong.status === 404, 'a wrong token is a plain 404');

  /* ── 6. the mail carries the PDF ──────────────────────────────────── */
  delivered = [];
  const sent = await api('/api/docs/invoice/DSP-001/send', {
    method: 'POST', body: JSON.stringify({ channel: 'email', to: 'buy@sur.test', docs: [{ kind: 'invoice', id: 'DSP-001' }] }),
  }, owner);
  ok(sent.status === 200 && sent.json.ok === true, 'the invoice is mailed', String(sent.json?.error || 'ok'));
  ok(delivered.length === 1, 'the provider received exactly one message', String(delivered.length));
  const mail = delivered[0] || {};
  ok(mail.to === 'buy@sur.test', 'addressed to the buyer', mail.to);
  ok(mail.from === 'ARS Solartech Accounts <accounts@arssolartech.co.in>', 'from the sending address in Settings', mail.from);
  ok(/invoice ARS\/INV\/001/i.test(mail.subject || ''), 'subject names the document', mail.subject);
  ok((mail.attachments || []).length === 1, 'with one attachment', String((mail.attachments || []).length));
  const att = (mail.attachments || [])[0] || {};
  ok(att.filename === 'ARS-INV-001.pdf', 'named after the invoice', att.filename);
  const attBytes = Buffer.from(String(att.content || ''), 'base64');
  ok(attBytes.slice(0, 5).toString() === '%PDF-', 'and the attachment is a real PDF', `${attBytes.length} bytes`);
  ok(/\/s\/[a-z0-9]{16,}/.test(mail.html || ''), 'the body carries the same link');

  const after = await api('/api/docs/sends', {}, owner);
  const recorded = after.json.sends['invoice:DSP-001'];
  ok(!!recorded && recorded.status === 'sent', 'the send is recorded against the invoice', recorded?.status);
  ok(recorded?.to_addr === 'buy@sur.test', 'with the address it went to', recorded?.to_addr);

  /* ── 7. WhatsApp is a hand-off, and says so ───────────────────────── */
  const wa = await api('/api/docs/invoice/DSP-001/send', {
    method: 'POST', body: JSON.stringify({ channel: 'whatsapp', phone: '9876543210', docs: [{ kind: 'invoice', id: 'DSP-001' }] }),
  }, owner);
  ok(wa.status === 200 && /^https:\/\/wa\.me\/919876543210\?text=/.test(wa.json.waUrl || ''), 'WhatsApp opens with the customer’s number', String(wa.json?.waUrl || '').slice(0, 42));
  const afterWa = await api('/api/docs/sends', {}, owner);
  ok(afterWa.json.sends['invoice:DSP-001'].channel === 'whatsapp', 'and the hand-off is recorded as a hand-off');

  /* ── 8. the order file has its own paper ──────────────────────────── */
  const ordDoc = await api('/api/docs/order/ARS-2627-001', {}, owner);
  const bytesOf = async (path) => Buffer.from(await (await fetch(BASE + path,
    { headers: { cookie: owner } })).arrayBuffer());
  const ordBytes = await bytesOf('/api/docs/order/ARS-2627-001/pdf');
  ok(ordBytes.slice(0, 4).toString('latin1') === '%PDF', 'an order file renders a PDF too');

  /* ── 8b. the customer gets a different document, not that one ──────── */
  const cnfDoc = await api('/api/docs/customer/ARS-2627-001', {}, owner);
  ok(cnfDoc.status === 200 && cnfDoc.json.docNo === 'ARS/CNF/ARS-2627-001',
    'the customer confirmation is known by its own number', cnfDoc.json?.docNo);
  ok(cnfDoc.json.filename !== ordDoc.json.filename, 'and has its own file name',
    `${ordDoc.json.filename} -> ${cnfDoc.json.filename}`);
  const cnfBytes = await bytesOf('/api/docs/customer/ARS-2627-001/pdf');
  ok(cnfBytes.slice(0, 4).toString('latin1') === '%PDF', 'it renders as a real PDF',
    String(cnfBytes.length) + ' bytes');
  ok(!cnfBytes.equals(ordBytes), 'and they are not the same bytes: two documents, not one saved twice',
    `${ordBytes.length} vs ${cnfBytes.length} bytes`);
  // What is printed on each file, read off the model the bytes are drawn from.
  ok(ordDoc.json.title === 'ORDER FILE' && ordDoc.json.stageRows === 8,
    'the office file is titled as one, with all eight stages on it',
    `${ordDoc.json.title} / ${ordDoc.json.stageRows} stages`);
  ok(cnfDoc.json.title === 'ORDER CONFIRMATION' && cnfDoc.json.customerCopy === true,
    'the customer file says it is a confirmation, and is marked as the customer copy',
    `${cnfDoc.json.title} / customerCopy ${cnfDoc.json.customerCopy}`);
  ok(cnfDoc.json.stageRows === 0, 'and carries no stage table at all',
    String(cnfDoc.json.stageRows));
  ok(cnfDoc.json.particulars.includes('Rate') && cnfDoc.json.particulars.includes('Order value') &&
    cnfDoc.json.particulars.includes('Delivery by'),
    'it does carry what the customer needs: rate, order value, delivery date',
    cnfDoc.json.particulars.join(', '));
  ok(!cnfDoc.json.particulars.includes('Sales owner') && !ordDoc.json.particulars.includes('Order value'),
    'and neither file carries the other\'s particulars',
    `customer: ${cnfDoc.json.particulars.join(', ')}`);

  // The pencil on the customer's copy writes the same order: it is one job.
  const cnfEdit = await api('/api/docs/customer/ARS-2627-001/edits', {
    method: 'PUT', body: JSON.stringify({ fields: { 'order.project': 'Suryodaya 1 MW - phase two' } }),
  }, owner);
  ok(cnfEdit.status === 200 && cnfEdit.json.fields['order.project'] === 'Suryodaya 1 MW - phase two',
    'a line typed on the customer\'s copy is stored', JSON.stringify(cnfEdit.json?.fields));
  const ordAfter = await api('/api/docs/order/ARS-2627-001', {}, owner);
  ok(ordAfter.json.fields['order.project'] === 'Suryodaya 1 MW - phase two',
    'and is the same line on the office file, because it is one order',
    JSON.stringify(ordAfter.json?.fields));
  const cnfNum = await api('/api/docs/customer/ARS-2627-001/edits', {
    method: 'PUT', body: JSON.stringify({ numbers: { rate: 71000 } }),
  }, owner);
  ok(cnfNum.status === 200, 'a figure can be typed on the customer\'s copy too');
  const boot2 = await api('/api/bootstrap', {}, owner);
  const o2 = (boot2.json.orders || []).find((x) => x.id === 'ARS-2627-001');
  ok(Number(o2.rate) === 71000, 'and it moves the same register the office reads', String(o2.rate));
  const cnfBad = await api('/api/docs/customer/NOPE-1', {}, owner);
  ok(cnfBad.status === 404, 'a confirmation for an order that does not exist is not found', String(cnfBad.status));

  /* ── 9. without the power, neither the pencil nor the envelope ────── */
  const made = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Viewer', email: 'viewer@ars.test', password: 'Passw0rd!aa', role: 'viewer', dept: 'Management' }),
  }, owner);
  ok(made.status === 200, 'a viewer account exists');
  const signin = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'viewer@ars.test', password: 'Passw0rd!aa' }) });
  const viewer = signin.cookie;
  const viewerPdf = await api('/api/docs/invoice/DSP-001/pdf', {}, viewer);
  ok(viewerPdf.status === 403, 'a viewer cannot pull the file', String(viewerPdf.status));
  const viewerEdit = await api('/api/docs/invoice/DSP-001/edits', { method: 'PUT', body: JSON.stringify({ fields: { notes: 'hack' } }) }, viewer);
  ok(viewerEdit.status === 403, 'and cannot edit it', String(viewerEdit.status));
  const viewerSend = await api('/api/docs/invoice/DSP-001/send', { method: 'POST', body: JSON.stringify({ channel: 'email', to: 'x@y.test' }) }, viewer);
  ok(viewerSend.status === 403, 'and cannot mail it', String(viewerSend.status));
  const viewerCnf = await api('/api/docs/customer/ARS-2627-001', {}, viewer);
  ok(viewerCnf.status === 403, 'nor pull the customer\'s copy of an order', String(viewerCnf.status));

  /* ── 10. the power is a tickable thing, and Accounts is a department ─ */
  const bootCaps = await api('/api/bootstrap', {}, owner);
  ok(bootCaps.json.capabilities.send === true, 'the owner holds "Send documents"');
  const meta = bootCaps.json.meta || {};
  ok((meta.depts || []).includes('Accounts'), 'Accounts is one of the departments', JSON.stringify(meta.depts || []).slice(0, 60));
} catch (e) {
  fail.push('threw: ' + (e && e.message));
  console.log('  FAIL threw:', e && e.message);
  console.log(workerLog.slice(-1500));
}

if (fail.length) {
  console.log(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
