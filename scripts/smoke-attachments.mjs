/**
 * Attachment-flow checks that do not require a second Drive bridge process.
 *
 * The full upload, round-trip, D1-zero-bytes, bridge-refusal and bridge-down
 * integration coverage lives in smoke-gdrive.mjs. This check keeps the UI and
 * routing promises around that flow, and proves an unconfigured archive refuses
 * an upload before the legacy local-storage route can accept file bytes.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;
const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-attachments');

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail = '') => { failed++; console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`); };
const check = (cond, label, detail = '') => (cond ? ok(label, detail) : bad(label, detail));

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(`${BASE}/healthz`); if (res.status < 500) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); return; }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

const clean = () => { try { rmSync(PERSIST, { recursive: true, force: true }); } catch { /* best effort */ } };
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

let server = null;
try {
  clean();
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT, stdio: 'ignore', detached: !WIN,
  });
  await waitForServer();

  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);
  const made = await call('POST', '/api/orders', { customer: 'Attach Co', conf_date: '2026-11-05', mt: 3 });
  const orderId = (made.json.orders || [])[0]?.id || made.json.id;
  check(Boolean(orderId), 'an order exists for the upload check', orderId || 'none');

  const before = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  const beforeCount = (before.json.attachments || []).length;
  const form = new FormData();
  form.append('file', new Blob([new TextEncoder().encode('%PDF-1.7\n%%EOF\n')], { type: 'application/pdf' }), 'drawing.pdf');
  form.append('order_id', orderId);
  const refused = await fetch(`${BASE}/api/attachments`, { method: 'POST', body: form, headers: { cookie } });
  let refusedJson = {};
  try { refusedJson = await refused.json(); } catch { /* empty */ }
  check(refused.status === 503, 'an unconfigured Drive archive refuses new file bytes',
    `${refused.status} ${String(refusedJson.message || refusedJson.error || '').slice(0, 80)}`);
  const after = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  check((after.json.attachments || []).length === beforeCount, 'the refusal creates no attachment metadata row');

  const ui = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  check(/\/file\?view=1"[^>]*target="_blank"/.test(ui), 'every file row offers View in a new tab');
  check(/href="\/api\/attachments\/\$\{esc\(f\.id\)\}\/file" download/.test(ui), 'Download remains available');
  check(/data-act="file-ok"[\s\S]{0,400}?>Verify</.test(ui), 'the review button says Verify');
  check(/title="Send it back with a reason">Send back</.test(ui), 'the counterpart says Send back');
  check(!/Fill weight & grade|Fix & re-check|weightKg|drawingNo/.test(ui), 'the retired weight and grade flow stays removed');
  check((ui.match(/function openCheckPanel\(/g) || []).length === 1, 'there is one checking panel, not two');
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 220));
} finally {
  stopTree(server);
  clean();
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
