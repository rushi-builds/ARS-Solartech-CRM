/**
 * The files live in the archive, not in the database.
 *
 * A real Worker, a real D1 and a stand-in for the Google Drive bridge prove the
 * production rule: new file bytes go to Drive only. D1 stores metadata and a
 * Drive id. If the bridge refuses or is down, the upload is refused; there is no
 * D1/R2 binary fallback for new uploads.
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
const bad = (label, detail) => { failed++; console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`); };
const check = (cond, label, detail) => (cond ? ok(label, detail) : bad(label, detail));

const files = new Map();
const calls = [];
let bridgeDown = false;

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
      calls.push('delete');
      files.delete(body.fileId);
      return send(200, { ok: true });
    }
    calls.push('upload');
    if (String(body.fileName || '').startsWith('refuse-')) return send(200, { ok: false, error: 'quota exceeded for the day' });
    const id = 'drive-' + (files.size + 1) + '-' + Math.random().toString(36).slice(2, 8);
    files.set(id, { base64: body.base64, mimeType: body.mimeType, name: body.fileName, folder: body.folder });
    return send(200, { ok: true, fileId: id, size: String(body.base64 || '').length });
  });
});

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(`${BASE}/healthz`); if (res.status < 500) return res; } catch { /* not listening */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); return; }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

function sql(command) {
  const r = spawnSync(NODE, [WRANGLER, 'd1', 'execute', 'ars-oms-local', '--local', '--config', CONFIG,
    '--persist-to', PERSIST, '--command', command, '--json'], { cwd: ROOT, encoding: 'utf8' });
  const text = String(r.stdout || '') + String(r.stderr || '');
  for (let at = text.lastIndexOf('['); at !== -1; at = text.lastIndexOf('[', at - 1)) {
    try { const parsed = JSON.parse(text.slice(at)); if (Array.isArray(parsed)) return parsed[0] || { results: [] }; } catch { /* keep walking */ }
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
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

async function upload(name, bytes, orderId) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  form.append('order_id', orderId);
  const res = await fetch(`${BASE}/api/attachments`, { method: 'POST', body: form, headers: cookie ? { cookie } : {} });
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

  const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
  cfg.name = 'ars-gdrive-smoke';
  cfg.main = join(ROOT, 'src', 'entry.ts');
  cfg.assets = { ...cfg.assets, directory: join(ROOT, 'public') };
  cfg.vars = {
    ...(cfg.vars || {}),
    GDRIVE_WEBHOOK_URL: `http://127.0.0.1:${BRIDGE_PORT}/bridge`,
    GDRIVE_BRIDGE_SECRET: SECRET,
  };
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

  worker = spawn(NODE, [WRANGLER, 'dev', '--config', CONFIG, '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT, stdio: 'ignore', detached: !WIN,
  });
  await waitForServer();

  console.log('a drawing lives in the archive, and D1 holds only its name');
  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);
  {
    const owner = cookie;
    const ownerSub = (await call('GET', '/api/bootstrap')).json.me.sub;
    await call('POST', '/api/users', { name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', role: 'admin', dept: 'Management', confirm: 'TestPass123!' });
    cookie = '';
    await call('POST', '/api/auth/login', { email: 'rita@ars.test', password: 'AdminPass123!' });
    const boot = (await call('GET', '/api/bootstrap')).json;
    await call('PUT', '/api/settings', { ...boot.settings,
      accessPeople: { ...(boot.settings.accessPeople || {}),
        [ownerSub]: [...new Set([...(boot.settings.access.owner || []), 'page_activity', 'page_sessions'])] } });
    cookie = owner;
  }
  const made = await call('POST', '/api/orders', { customer: 'Archive Co', conf_date: '2026-11-05', mt: 3 });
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

  const bytesInDb = Number(firstRow('SELECT COALESCE(SUM(LENGTH(COALESCE(data,\'\'))),0) AS n FROM attachments')?.n);
  const chunksInDb = Number(firstRow('SELECT COUNT(*) AS n FROM attachment_chunks')?.n);
  const rowBytes = Number(firstRow('SELECT LENGTH(COALESCE(filename,\'\')) + LENGTH(COALESCE(check_json,\'\')) + LENGTH(COALESCE(check_pages,\'\')) + LENGTH(COALESCE(drive_file_id,\'\')) AS n FROM attachments LIMIT 1')?.n);
  check(bytesInDb === 0 && chunksInDb === 0, 'zero file bytes are in D1', `data=${bytesInDb} chunks=${chunksInDb}`);
  check(rowBytes > 0 && rowBytes < 800, 'the row is metadata only', `${rowBytes} bytes`);
  check(String(up.first.drive_folder || JSON.parse(JSON.stringify(firstRow('SELECT drive_folder FROM attachments LIMIT 1'))).drive_folder || '') === `Orders/${orderId}`,
    'and it knows where in Drive the file sits');

  const got = await fetch(`${BASE}/api/attachments/${up.first.id}/file`, { headers: { cookie } });
  const back = new Uint8Array(await got.arrayBuffer());
  check(back.length === big.length && sha(back) === sha(big), 'all 8 MB come back through the CRM, byte for byte', `${back.length} bytes`);

  const view = await fetch(`${BASE}/api/attachments/${up.first.id}/file?view=1`, { headers: { cookie } });
  check(/^inline/.test(view.headers.get('content-disposition') || ''), 'View opens it instead of saving it');

  const anon = await fetch(`${BASE}/api/attachments/${up.first.id}/file`);
  check(anon.status === 401 || anon.status === 403, 'and nobody signed out can fetch it', `HTTP ${anon.status}`);

  const noLink = JSON.stringify([...files.entries()]).length > 0 && ![...files.keys()].some((k) => /^https?:/.test(k));
  check(noLink, 'the archive copy has no sharing link - only the id is kept');

  console.log('removing it needs the person’s password, and never deletes the archived file');
  const wrong = await call('DELETE', `/api/attachments/${up.first.id}`, { password: 'not-my-password' });
  check(wrong.status === 403, 'a wrong password changes nothing', `HTTP ${wrong.status}`);
  const stillThere = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  check((stillThere.json.attachments || []).length === 1, 'the row is still on the order');

  const noPass = await call('DELETE', `/api/attachments/${up.first.id}`, {});
  check(noPass.status === 400 && /password/i.test(String(noPass.json.message || '')), 'a delete without a password is refused', `${noPass.status} ${noPass.json.message || ''}`);

  const gone = await call('DELETE', `/api/attachments/${up.first.id}`, { password: 'TestPass123!' });
  check(gone.status === 200 && (gone.json.attachments || []).length === 0, 'the right password removes the row', `HTTP ${gone.status}`);
  check(files.size === 1, 'the archived file is still there', `${files.size} in the archive`);
  check(!calls.includes('delete'), 'and the bridge was never asked to delete it');

  const activity = (await call('GET', '/api/activity?limit=10')).json.activity || [];
  const line = activity.find((e) => /removed by/i.test(e.detail || ''));
  check(Boolean(line) && /kept in the Drive archive/.test(String(line.detail)), 'the audit says who removed it and that the file was kept', line ? String(line.detail).slice(0, 80) : '(none)');

  console.log('when the archive refuses, the upload is refused and D1 stays clean');
  const beforeRefuseRows = Number(firstRow('SELECT COUNT(*) AS n FROM attachments')?.n);
  const refused = await upload('refuse-2mb.pdf', pdf(2 * MB), orderId);
  const afterRefuseRows = Number(firstRow('SELECT COUNT(*) AS n FROM attachments')?.n);
  check(refused.status >= 500 && refused.status < 600, 'a refused bridge upload does not fall back to D1',
    `${refused.status} ${String(refused.json.message || refused.json.error || '').slice(0, 70)}`);
  check(afterRefuseRows === beforeRefuseRows, 'and no attachment row is created on refusal', `${beforeRefuseRows} -> ${afterRefuseRows}`);

  bridgeDown = true;
  const down = await upload('bridge-down.pdf', pdf(1024 * 1024), orderId);
  bridgeDown = false;
  check(down.status >= 500 && down.status < 600, 'a down bridge refuses the upload instead of storing bytes locally',
    `${down.status} ${String(down.json.message || down.json.error || '').slice(0, 70)}`);

  const over = await upload('huge.pdf', pdf(11 * MB), orderId);
  check(over.status === 413 && /10 MB/.test(String(over.json.message || '')), '11 MB is refused, and the message says 10', `${over.status} ${over.json.message || ''}`);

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
