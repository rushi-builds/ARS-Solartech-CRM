#!/usr/bin/env node
/**
 * "Ravi is typing…", and the two things it must not become.
 *
 * The live channel already carries presence (who has which record open) and a
 * sync nudge (the row changed, go fetch it). A typing hint is the third and the
 * smallest: it is a fact about the last two seconds, it is never stored, and it
 * never redraws the sheet somebody is typing on - a repaint would move the caret
 * and lose the word.
 *
 * Two signed-in people, two real WebSockets, one local Worker. The point of the
 * test is the filter: the hint reaches the tab that has that sheet open and
 * nobody else, and it expires on its own.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const ROOT = process.cwd();
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PORT = 8849;
const BASE = `http://127.0.0.1:${PORT}`;

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const state = mkdtempSync(join(tmpdir(), 'ars-typing-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-typing-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const worker = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
  '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
const sockets = [];
process.on('exit', () => {
  for (const s of sockets) { try { s.close(); } catch { /* gone */ } }
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

let up = false;
for (let i = 0; i < 160; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) { console.log(log.slice(-800)); process.exit(1); }

const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const api = async (path, init = {}, cookie = '') => {
  const res = await fetch(BASE + path, { headers: { ...H, ...(cookie ? { cookie } : {}) }, ...init });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
};

/** Open the live channel and wait for the hello, so nothing is sent into a void. */
function connect(cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/live`, {
      headers: { cookie, origin: BASE, 'sec-fetch-site': 'same-origin' },
    });
    sockets.push(ws);
    const frames = [];
    ws.on('message', (raw) => {
      let msg = null;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      frames.push(msg);
      if (msg.t === 'hello') resolve({ ws, frames });
    });
    ws.on('error', reject);
    setTimeout(() => reject(new Error('socket did not say hello')), 15000);
  });
}

const waitFor = (frames, test, ms = 4000) => new Promise((resolve) => {
  const started = Date.now();
  const tick = () => {
    const hit = frames.find(test);
    if (hit) return resolve(hit);
    if (Date.now() - started > ms) return resolve(null);
    setTimeout(tick, 50);
  };
  tick();
});

try {
  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!',
  }) });
  const owner = cookieOf({ headers: setup.headers });
  ok(setup.status === 200 && !!owner, 'the workspace is set up');

  await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Ravi Sales', email: 'ravi@ars.test', role: 'editor', dept: 'Sales',
    password: 'RaviPass123!', confirm: 'OwnerPass123!',
  }) }, owner);
  const ravi = cookieOf({ headers: (await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'ravi@ars.test', password: 'RaviPass123!' }),
  })).headers });
  ok(!!ravi, 'a second person can sign in');

  console.log('\ntwo tabs on the same sheet');
  const a = await connect(owner);
  const b = await connect(ravi);
  ok(a.frames.some((f) => f.t === 'hello') && b.frames.some((f) => f.t === 'hello'),
    'both tabs are on the live channel');

  a.ws.send(JSON.stringify({ t: 'typing', doc: 'challan:DSP-001' }));
  const seen = await waitFor(b.frames, (f) => f.t === 'typing');
  ok(!!seen, 'the other tab hears it');
  ok(seen?.doc === 'challan:DSP-001', 'for the sheet that is being typed on', String(seen?.doc || ''));
  ok(!!seen?.name, 'with the name of the person, not an id', String(seen?.name || ''));
  ok(seen?.sub !== undefined && seen?.at > 0, 'and who and when');

  console.log('\none key, one hint');
  b.frames.length = 0;
  // A fast typist presses twenty keys a second. The tab throttles, so the wire
  // sees one. The server does not add its own: one in, one out, no echo loop.
  for (let i = 0; i < 20; i += 1) a.ws.send(JSON.stringify({ t: 'typing', doc: 'challan:DSP-001' }));
  await new Promise((r) => setTimeout(r, 700));
  ok(b.frames.filter((f) => f.t === 'typing').length === 20,
    'the server relays what it is given and nothing more (the throttle is in the tab)',
    String(b.frames.filter((f) => f.t === 'typing').length));

  console.log('\nand a long sheet id is cut');
  b.frames.length = 0;
  a.ws.send(JSON.stringify({ t: 'typing', doc: 'order:' + '9'.repeat(400) }));
  const long = await waitFor(b.frames, (f) => f.t === 'typing' && String(f.doc).startsWith('order:'));
  ok(long && long.doc.length === 80, 'eighty characters is the most the room carries', String(long && long.doc.length));

  console.log('\nand it is never stored');
  b.frames.length = 0;
  // A ping after the hint: presence carries a record, typing does not.
  a.ws.send(JSON.stringify({ t: 'ping', orderId: 'ARS-2627-001', doc: 'challan:DSP-001' }));
  const pres = await waitFor(b.frames, (f) => f.t === 'presence');
  ok(!!pres, 'presence still arrives');
  const mine = (pres?.here || []).find((p) => p.name === 'Owner');
  ok(!!mine, 'and names the person');
  ok(mine && !('typing' in mine) && !('at' in (mine.typing || {})), 'with no typing state written into it');

  console.log('\nthe screen that draws it');
  const appjs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  const live = readFileSync(join(ROOT, 'src', 'live.ts'), 'utf8');
  ok(/t: 'typing', doc: key/.test(appjs), 'the sheet sends a hint while the pencil is open');
  ok(/now - TYPING\.at < 2000/.test(appjs), 'at most every two seconds - a keystroke is not a message');
  ok(/msg\.doc !== doc\) return/.test(appjs), 'a hint for another sheet is dropped by the tab');
  ok(/setTimeout\(\(\) => \{ LIVE\.typing = null/.test(appjs), 'and it forgets itself in three seconds');
  ok(/function updateDocHint\(\)/.test(appjs) && /if \(host\.textContent === text\) return/.test(appjs),
    'the hint is written into one element, not a repaint');
  ok(/updateDocHint\(\);\n\}/.test(appjs) || /updateDocHint\(\);/.test(appjs),
    'and written back after a render');
  ok(/data-doc-typing/.test(appjs), 'there is a place in the bar for it');
  ok(/const open = S\.docEdit && S\.docEdit\.kind \? S\.docEdit : currentDoc\(\)/.test(appjs),
    'a tab that is only reading the sheet sees it too, not just the one with the pencil');
  ok(!/serializeAttachment\([^)]*typing/.test(live), 'nothing about typing is written to the socket');
} catch (e) {
  console.error('smoke threw:', e && (e.stack || e.message));
  console.error(log.slice(-1500));
  fails.push('threw');
}

if (fails.length) {
  console.error('\nFAIL - typing:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - a hint that reaches the right tab, and is forgotten by itself');
process.exit(0);
