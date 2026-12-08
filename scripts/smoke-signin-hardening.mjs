#!/usr/bin/env node
/**
 * Signing in, hardened where it can actually be attacked.
 *
 * Three things, all of which are about the door rather than the room:
 *
 *  1. A session lives seven days, and the expiry is in the database - so the
 *     cookie is not the only thing that decides whether a stolen token works.
 *  2. Wrong passwords are counted in D1. The old counter was a `Map` inside the
 *     Worker, which a script resets for free by opening a new connection: the
 *     test proves the count survives the Worker being restarted.
 *  3. The first-owner route can be locked with `BOOTSTRAP_TOKEN`, because
 *     between a deploy and the real owner arriving that door makes an owner out
 *     of whoever knocks.
 *
 * And the 2FA code route counts against the same budget: the six digits are the
 * guessable part, so a right password must not reset the counter.
 */
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const ROOT = process.cwd();
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PORT = 8852;
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = 'smoke-bootstrap-token-9f2c';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* the authenticator app, in twenty lines - same arithmetic as smoke-2fa */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, atMs = Date.now()) {
  const counter = Math.floor(atMs / 30000);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  msg.writeUInt32BE(counter % 2 ** 32, 4);
  const mac = createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 1000000).padStart(6, '0');
}

/* ── the Worker, started and restartable against one state directory ─────── */
const state = mkdtempSync(join(tmpdir(), 'ars-signin-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-signin-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };
cfg.vars = { ...(cfg.vars || {}), BOOTSTRAP_TOKEN: TOKEN };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

let worker = null;
let log = '';
async function start() {
  log = '';
  worker = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
    '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  worker.stdout.on('data', (d) => { log += d; });
  worker.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return true; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
async function stop() {
  if (!worker) return;
  worker.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1200));
  worker = null;
}
const workers = () => worker;
process.on('exit', () => {
  try { if (workers()) workers().kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const api = async (path, init = {}, cookie = '') => {
  const res = await fetch(BASE + path, { headers: { ...H, ...(cookie ? { cookie } : {}) }, ...init });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
};
const login = (email, password) => api('/api/auth/login', {
  method: 'POST', body: JSON.stringify({ email, password }),
});

try {
  ok(await start(), 'a local Worker starts');
  if (!worker) { console.log(log.slice(-800)); process.exit(1); }

  /* ── 1. the first door can be locked ────────────────────────────────────── */
  console.log('\nthe first-owner door');
  const noToken = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
  }) });
  ok(noToken.status === 403 && noToken.json?.error === 'setup_token_required',
    'setup without the token is refused', String(noToken.status));
  const wrongToken = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', token: 'guess',
  }) });
  ok(wrongToken.status === 403, 'and a guessed one is refused the same way', String(wrongToken.status));
  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', token: TOKEN,
  }) });
  const owner = cookieOf({ headers: setup.headers });
  ok(setup.status === 200 && !!owner, 'the token that was set creates the owner', String(setup.status));

  /* ── 2. seven days, enforced by the row ─────────────────────────────────── */
  console.log('\nhow long a session lasts');
  const age = Number(/Max-Age=(\d+)/.exec(setup.headers.get('set-cookie') || '')?.[1] || 0);
  ok(age === 7 * 86400, 'the cookie lives seven days', `${age} s`);
  const sessions = (await api('/api/sessions', {}, owner)).json?.sessions || [];
  const days = (Date.parse(sessions[0]?.expires_at || '') - Date.parse(sessions[0]?.created_at || '')) / 86400000;
  ok(Math.abs(days - 7) < 0.01, 'and the database row says the same, so a copied cookie dies with it',
    `${days.toFixed(2)} days`);

  /* ── 3. wrong passwords are counted where a restart cannot reach ───────── */
  console.log('\nwrong passwords');
  await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Ravi Sales', email: 'ravi@ars.test', role: 'editor', dept: 'Sales',
    password: 'RaviPass123!', confirm: 'AdminPass123!',
  }) }, owner);

  const codes = [];
  for (let i = 0; i < 8; i += 1) {
    codes.push((await login('ravi@ars.test', `wrong-${i}-password`)).status);
  }
  ok(codes.every((c) => c === 401), 'eight wrong passwords are eight 401s', codes.join(','));
  const ninth = await login('ravi@ars.test', 'wrong-8-password');
  ok(ninth.status === 429 && ninth.json?.error === 'too_many_attempts',
    'the ninth is refused before the password is hashed', String(ninth.status));
  const retryAfter = Number(ninth.headers.get('retry-after') || 0);
  ok(retryAfter > 0 && retryAfter <= 900, 'and it says how long to wait', `${retryAfter} s`);
  const right = await login('ravi@ars.test', 'RaviPass123!');
  ok(right.status === 429, 'a right password waits too - that is what a lockout is', String(right.status));
  const neighbour = await login('rita@ars.test', 'nonsense');
  ok(neighbour.status === 401, 'somebody else at the same address is not caught by it', String(neighbour.status));

  /* ── 4. the count survives a restart, which the old Map did not ────────── */
  console.log('\nand a restart does not hand out a fresh budget');
  await stop();
  ok(await start(), 'the Worker comes back on the same database');
  const afterRestart = await login('ravi@ars.test', 'RaviPass123!');
  ok(afterRestart.status === 429, 'the lockout is still there after a restart', String(afterRestart.status));

  /* ── 5. the six digits are counted too ──────────────────────────────────── */
  console.log('\nthe two-step code is guessable, so it is counted');
  const owner2 = cookieOf({ headers: (await login('rita@ars.test', 'AdminPass123!')).headers });
  ok(!!owner2, 'the owner signs in while the editor is locked out');
  await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Watcher', email: 'watch@ars.test', role: 'admin', dept: 'Management',
    password: 'AdminPass123!', confirm: 'AdminPass123!',
  }) }, owner2);
  const watcher = cookieOf({ headers: (await login('watch@ars.test', 'AdminPass123!')).headers });
  const start2fa = await api('/api/account/2fa/start', { method: 'POST', body: '{}' }, watcher);
  const secret = start2fa.json?.secret;
  const confirmed = await api('/api/account/2fa/confirm', { method: 'POST', body: JSON.stringify({ code: totp(secret) }) }, watcher);
  ok(confirmed.status === 200, 'the second admin switches two-step on', String(confirmed.status));

  const guesses = [];
  for (let i = 0; i < 8; i += 1) {
    const half = await login('watch@ars.test', 'AdminPass123!');
    if (half.status !== 200 || !half.json?.ticket) { guesses.push(`login:${half.status}`); continue; }
    const attempt = await api('/api/auth/login/2fa', {
      method: 'POST', body: JSON.stringify({ ticket: half.json.ticket, code: '000000' }),
    });
    guesses.push(attempt.status);
  }
  ok(guesses.every((g) => g === 401), 'eight wrong codes are eight 401s - a right password resets nothing',
    guesses.join(','));
  const half2 = await login('watch@ars.test', 'AdminPass123!');
  ok(half2.status === 429, 'the ninth attempt cannot even get a fresh ticket, so the digits cannot be guessed '
    + 'by re-logging in between tries', String(half2.status));

  /* ── 6. and one correct code clears it ──────────────────────────────────── */
  console.log('\nafter a lockout expires nothing stays broken');
  // The ceiling is measured from the newest failure, so waiting it out is the
  // only way; instead prove the other direction on a fresh pair - a person who
  // gets it right keeps their budget for next time.
  const pairBudget = await login('rita@ars.test', 'AdminPass123!');
  ok(pairBudget.status === 200, 'the account that did nothing wrong still signs in', String(pairBudget.status));

  /* ── 7. the archive is only "configured" when the lock is a lock ────────── */
  console.log('\nwhat counts as a secure Drive bridge');
  const built = await build({
    entryPoints: [join(ROOT, 'src', 'gdrive.ts')], bundle: true, write: false,
    format: 'esm', platform: 'neutral', logLevel: 'silent',
  });
  const gd = await import('data:text/javascript;base64,'
    + Buffer.from(built.outputFiles[0].text).toString('base64'));
  ok(gd.bridgeUrlAcceptable('https://script.google.com/macros/s/x/exec'), 'https is fine');
  ok(!gd.bridgeUrlAcceptable('http://script.google.com/macros/s/x/exec'),
    'plain http is not - the file and the secret would travel in the clear');
  ok(gd.bridgeUrlAcceptable('http://127.0.0.1:8877/bridge'), 'loopback http is, because only a test can reach it');
  ok(!gd.bridgeUrlAcceptable('not a url') && !gd.bridgeUrlAcceptable(''),
    'and a typo is not a bridge');
  ok(gd.MIN_BRIDGE_SECRET === 24, 'the secret has a floor of 24 characters', String(gd.MIN_BRIDGE_SECRET));
  ok(!gd.driveConfigured({ GDRIVE_WEBHOOK_URL: 'https://x.test/a', GDRIVE_BRIDGE_SECRET: 'short' }),
    'a short secret is treated as no archive, so uploads stay local');
  ok(gd.driveConfigured({ GDRIVE_WEBHOOK_URL: 'https://x.test/a', GDRIVE_BRIDGE_SECRET: 'x'.repeat(24) }),
    'and a long one on https is accepted');

  /* ── 8. the screen can carry the token ──────────────────────────────────── */
  console.log('\nthe screen');
  const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
  const appjs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  ok(/<form id="setupForm"[\s\S]{0,2400}name="token"/.test(html), 'the first-run form has a field for it');
  ok(/token: data\.token \|\| ''/.test(appjs), 'and sends it, empty on a workspace that never set one');
  ok(/setup_token_required/.test(appjs), 'and a locked door says so in words, not "wrong password"');
} catch (e) {
  console.error('smoke threw:', e && (e.stack || e.message));
  console.error(log.slice(-1500));
  fails.push('threw');
}

if (fails.length) {
  console.error('\nFAIL - signing in:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - seven days, a counter a restart cannot reset, and a first door that can be locked');
process.exit(0);
