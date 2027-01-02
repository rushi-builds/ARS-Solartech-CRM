/**
 * Plugin keys and the assistant's destructive acts, against a real Worker.
 *
 * What this proves:
 *   1. A key saved in Settings, Connections, Plugins switches the assistant
 *      on, and the secret itself never comes back: not in the keys answer
 *      (last four only), not in the snapshot every tab boots from.
 *   2. Only a person with Connections rights can manage keys.
 *   3. delete_order without confirm:true is parked (needs_confirm + a
 *      preview naming the order), deletes nothing, and deletes only when
 *      the caller carries the confirmation.
 *   4. import_orders creates the complete orders and reports the rest.
 *   5. clear_photo removes the caller's own picture.
 *
 * No provider key is set in the environment: everything AI below must
 * come from the saved keys, the way the office will run it.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

console.log('\nthe plugin page as shipped');
{
  const app = readFileSync('public/app.js', 'utf8');
  const css = readFileSync('public/styles.css', 'utf8');
  const schema = readFileSync('schema.sql', 'utf8');
  const ops = readFileSync('src/routes-ops.ts', 'utf8');
  ok(/CREATE TABLE IF NOT EXISTS ai_keys/.test(schema), 'ai_keys table is in the schema');
  ok(app.includes('Add a plugin') && app.includes('never shown again'), 'the Atlas cards carry their copy');
  ok(/"openai":\s*\[\s*"[0-9A-F]{6}"/.test(app) && /"github":\s*\[\s*"[0-9A-F]{6}"/.test(app), 'real brand icons ride along');
  ok(/\.plug-zone/.test(css) && /\.plug-state\.on/.test(css), 'the light plugin island is styled');
  ok(/delete_order, delete_user, delete_enquiry - need confirm:true/.test(ops), 'the prompt teaches the confirm rule');
  ok(/params\.confirm = true/.test(readFileSync('public/app-parts/13-reports-docs.js', 'utf8')), 'and the confirm button carries it to the server');
}

/* ── a worker with no keys in its environment ─────────────────────── */
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-keys-smoke-'));
const CONFIG = join(state, 'wrangler.keys.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-keys-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = {};
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
  { cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let wlog = '';
worker.stdout.on('data', (d) => { wlog += d; });
worker.stderr.on('data', (d) => { wlog += d; });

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
const day = (k) => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }) });
  const cookie = cookieOf(setup.setCookie);
  const JSONH = { 'content-type': 'application/json' };
  const post = (p, b, ck = cookie) => api(p, { method: 'POST', headers: JSONH, body: JSON.stringify(b) }, ck);

  const boot0 = await api('/api/bootstrap', {}, cookie);
  const meSub = boot0.json?.me?.sub;
  ok(!!meSub, 'the owner is signed in', boot0.text.slice(0, 120));

  await post('/api/users', { name: 'Sales Person', role: 'editor', dept: 'Sales', email: 'sales@x.com', password: 'Passw0rd!aa', confirm: 'OwnerPass123!' });
  const edCookie = cookieOf((await post('/api/auth/login', { email: 'sales@x.com', password: 'Passw0rd!aa' }, '')).setCookie);

  console.log('\nkeys: saved in the page, switched on in the chat, never echoed');
  let r = await api('/api/ai/keys', {}, cookie);
  ok(r.status === 200 && Array.isArray(r.json?.keys) && r.json.keys.length === 0, 'no keys saved yet', r.text.slice(0, 120));
  r = await api('/api/ai/keys', {}, edCookie);
  ok(r.status === 403, 'a person without Connections rights cannot read the keys', String(r.status));
  r = await post('/api/ai/chat', { message: 'hi' });
  ok(r.json?.error === 'ai_not_configured', 'the assistant is off until a key exists', r.text.slice(0, 100));

  const KEY = 'sk-saved-1234abcd';
  r = await post('/api/ai/keys', { slug: 'openai', key: KEY, model: 'saved-model', label: '' });
  ok(r.status === 200, 'saving the key works', r.text.slice(0, 140));
  const saved = (r.json?.keys || []).find((k) => k.slug === 'openai');
  ok(!!saved && saved.connected === true && saved.last4 === 'abcd' && saved.model === 'saved-model',
    'the card flips to Connected with last4 and model', JSON.stringify(saved));
  ok(!r.text.includes(KEY), 'the saved secret is never in the answer');

  const boot1 = await api('/api/bootstrap', {}, cookie);
  ok(boot1.json?.meta?.aiConfigured === true, 'the snapshot knows the assistant is on', String(boot1.json?.meta?.aiConfigured));
  ok(!boot1.text.includes(KEY), 'and the key itself never rides the snapshot');

  r = await post('/api/ai/chat', { message: 'hi' });
  ok(r.json?.error !== 'ai_not_configured', 'a saved key switches the assistant on', r.text.slice(0, 120));

  r = await post('/api/ai/keys', { slug: 'openai', key: 'sk-other-9999wxyz' });
  ok((r.json?.keys || []).find((k) => k.slug === 'openai')?.last4 === 'wxyz', 'saving again rotates the key');

  r = await api('/api/ai/keys/openai', { method: 'DELETE' }, cookie);
  ok(!(r.json?.keys || []).some((k) => k.slug === 'openai'), 'removing takes the connection down');
  r = await post('/api/ai/chat', { message: 'hi' });
  ok(r.json?.error === 'ai_not_configured', 'and the assistant is off again');

  r = await post('/api/ai/keys', { slug: 'nope-service', key: 'longenoughkey' });
  ok(r.status === 400, 'an unknown service is refused', String(r.status));
  r = await post('/api/ai/keys', { slug: 'github', key: 'short' });
  ok(r.status === 400, 'a stub of a key is refused', String(r.status));

  console.log('\nthe destructive acts ask twice, the import reports honestly');
  const mkOrder = { customer: 'Smoke Solar', project: 'Keys smoke', structure_type: 'Ground mount', mt: 4, conf_date: day(1), due_date: day(30) };
  r = await post('/api/orders', mkOrder);
  const oid = r.json?.order?.id || r.json?.id;
  ok(!!oid, 'an order exists to delete', r.text.slice(0, 140));

  const act = (a, params) => post('/api/ai/act', { act: a, params, desc: 'smoke' });
  r = await act('delete_order', { id: oid });
  ok(r.json?.ok === false && r.json?.needs_confirm === true, 'delete without confirm is parked by the server', r.text.slice(0, 180));
  ok(String(r.json?.preview || '').includes(String(oid)), 'the preview names the order', String(r.json?.preview || ''));

  let boot = await api('/api/bootstrap', {}, cookie);
  ok((boot.json?.orders || []).some((o) => o.id === oid), 'and nothing was deleted yet');

  r = await act('delete_order', { id: oid, confirm: true });
  ok(r.json?.ok === true, 'with confirm it deletes', r.text.slice(0, 140));
  boot = await api('/api/bootstrap', {}, cookie);
  ok(!(boot.json?.orders || []).some((o) => o.id === oid), 'and the order is gone');

  r = await act('import_orders', { orders: [{ ...mkOrder, customer: 'Import One' }, { customer: 'Half There' }] });
  ok(r.json?.ok === true && Array.isArray(r.json?.created) && r.json.created.length === 1,
    'import creates the complete one', r.text.slice(0, 200));
  ok(Array.isArray(r.json?.failed) && r.json.failed.length === 1, 'and reports the incomplete one instead of guessing');

  console.log('\nthe profile picture, removed by a sentence');
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await api('/api/me', { method: 'PATCH', headers: JSONH, body: JSON.stringify({ photo: PNG }) }, cookie);
  ok(r.status === 200, 'a photo can be set the normal way', r.text.slice(0, 120));
  let av = await fetch(BASE + '/avatar/' + meSub, { headers: { cookie } });
  ok(av.status === 200, 'the avatar serves it', String(av.status));
  r = await act('clear_photo', {});
  ok(r.json?.ok === true, 'the assistant clears the caller own photo', r.text.slice(0, 140));
  av = await fetch(BASE + '/avatar/' + meSub, { headers: { cookie } });
  ok(av.status === 404, 'and the avatar is gone', String(av.status));
} catch (e) {
  console.log('  FAIL smoke crashed - ' + (e?.stack || e));
  console.log(wlog.slice(-2000));
  fails.push('crash');
}

stop();
console.log(`\n${n} checks, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
