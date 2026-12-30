/**
 * Sync is a nudge, not a poll - and this file keeps it that way.
 *
 * The whole point of the live channel is that a save reaches the other open
 * tabs in about one network round trip. Everything in the design exists to
 * protect that, and every one of those decisions is invisible in a screenshot:
 *
 *   · the Durable Object is woken by the write, not by the reader;
 *   · the frame says only "go fetch", and the tab applies the same delta a poll
 *     would, so a missed frame is repaired and never *causes* the speed;
 *   · a hidden tab sends nothing and polls nothing, so a laptop on a desk does
 *     not cost traffic all day;
 *   · the auth guard hashes the session token once per request, not three
 *     times, and never makes a save wait for the "last active" write.
 *
 * The last two are the kind of thing that creeps back: three SHA-256s of one
 * string looks harmless until it is on the path of every request the app makes,
 * and an awaited UPDATE looks harmless until it is inside every save.
 *
 * The live half measures the real thing against a real Worker and D1: a raw
 * WebSocket stands in for a second tab, a save is made, and the file records how
 * long the nudge and the delta each took. The bounds are generous on purpose -
 * this runs on shared CI machines - but they are far below the seven-second poll,
 * which is what makes the assertion mean something.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const PORT = 8806;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-fast-'));
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failed += 1;
};

/* ── 1. the decisions, where they live ─────────────────────────────── */
console.log('the write path spends nothing it does not have to');
{
  const worker = readFileSync('src/routes-identity.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8');
  const guard = worker.slice(worker.indexOf("app.use('/api/*', async (c, next) => {"),
    worker.indexOf("// Every state change must come from this site's own pages."));
  const hashes = guard.match(/sha256\(/g) || [];
  ok(hashes.length === 1, 'the session token is hashed once per request', `${hashes.length} sha256 call(s)`);
  ok(/const tokenHash = token \? await sha256\(token\)/.test(guard), 'and kept for every use in the request');
  ok(/waitUntil\(seen\)/.test(guard), '"last active" is queued, not awaited, on a save');
  ok(/else await seen;/.test(guard), 'with an awaited fallback where no context exists');

  const app = readFileSync('public/app.js', 'utf8');
  const frame = app.slice(app.indexOf("if (msg.t === 'sync')"), app.indexOf("} else if (msg.t === 'presence')"));
  ok(/syncPull\(\)/.test(frame), 'a sync frame pulls at once');
  ok(!/setTimeout/.test(frame), 'with no debounce in front of it');
  ok(/document\.hidden/.test(app.slice(app.indexOf('async function syncTick'), app.indexOf('async function syncTick') + 900)),
    'a hidden tab does not poll at all');
  ok(/pollMs: 7000/.test(app.replace(/\s+/g, ' ').replace(/,\s*/g, ', ')), 'the poll is a backstop, at 7s');

  // A hidden tab costs nothing and therefore learns nothing. The moment it is
  // looked at again is the one moment it can be an hour behind, so that is the
  // moment it pulls - not the next scheduled tick.
  const vis = app.slice(app.indexOf("document.addEventListener('visibilitychange'"),
    app.indexOf("document.addEventListener('visibilitychange'") + 700);
  ok(/syncTick\(\)/.test(vis), 'coming back to a hidden tab pulls immediately');
  ok(/document\.hidden\) return;/.test(vis), 'and going hidden costs nothing');
}

/* ── 2. the real thing ─────────────────────────────────────────────── */
const worker = spawn(process.execPath, [WRANGLER, 'dev',
  '--config', join(process.cwd(), 'wrangler.dev.jsonc'), '--persist-to', join(state, 's'),
  '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: process.cwd(), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch { /* already gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
});

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const H = { origin: BASE, 'content-type': 'application/json' };
  const setup = await fetch(BASE + '/api/auth/setup', {
    method: 'POST', headers: H,
    body: JSON.stringify({ name: 'Owner', email: 'fast@ars.test', password: 'OwnerPass123!' }),
  });
  const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
  const A = { ...H, cookie };
  ok(!!cookie, 'signed in');

  const made = await (await fetch(BASE + '/api/orders', {
    method: 'POST', headers: A,
    body: JSON.stringify({ customer: 'Fast Co', conf_date: '2026-11-20', mt: 5, due_date: '2027-01-10' }),
  })).json();
  const id = made.id || made.order?.id;
  ok(!!id, 'an order to edit', String(id));

  /* a raw socket, standing in for the second open tab */
  const frames = [];
  const key = randomBytes(16).toString('base64');
  const sock = net.connect(PORT, '127.0.0.1');
  let buf = Buffer.alloc(0);
  let open = false;
  sock.on('connect', () => {
    sock.write(`GET /live HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
      + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${BASE}\r\nCookie: ${cookie}\r\n\r\n`);
  });
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!open) {
      const i = buf.indexOf('\r\n\r\n');
      if (i < 0) return;
      open = true;
      buf = buf.slice(i + 4);
    }
    // Server → client frames are unmasked. Only text frames matter here.
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      }
      if (buf.length < offset + len) return;
      const text = buf.slice(offset, offset + len).toString();
      buf = buf.slice(offset + len);
      if (opcode !== 1) continue;
      try { frames.push({ at: Date.now(), msg: JSON.parse(text) }); } catch { /* not ours */ }
    }
  });
  for (let i = 0; i < 100 && !open; i += 1) await new Promise((r) => setTimeout(r, 100));
  ok(open, 'a second tab is listening on the live channel');

  const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const nudge = [];
  const delta = [];
  const saveMs = [];
  for (let i = 0; i < 5; i += 1) {
    const before = frames.length;
    const t0 = Date.now();
    const res = await fetch(BASE + '/api/orders/' + encodeURIComponent(id), {
      method: 'PATCH', headers: A, body: JSON.stringify({ remarks: 'fast probe ' + i }),
    });
    await res.text();
    const t1 = Date.now();
    saveMs.push(t1 - t0);

    let got = null;
    for (let w = 0; w < 400; w += 1) {
      got = frames.slice(before).find((f) => f.msg.t === 'sync');
      if (got) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    // Measured from the moment the save was *sent*, not from its response: the
    // fan-out rides alongside the response (`waitUntil`), so on a warm Worker the
    // other tab can hear about a write before the saver's own body is parsed.
    // That is the honest number for "how live is this".
    if (got) nudge.push(got.at - t0);

    const t2 = Date.now();
    await (await fetch(BASE + '/api/delta?rev=0&seq=1', { headers: A })).text();
    delta.push(Date.now() - t2);
  }

  console.log(`    save ${median(saveMs)}ms · other tab heard ${median(nudge)}ms after the write · delta ${median(delta)}ms`);
  ok(nudge.length === 5, 'every save woke the other tab', `${nudge.length}/5`);
  ok(median(nudge) < 2000, 'the nudge arrives in well under the poll interval - this is push, not polling',
    `${median(nudge)}ms vs ${7000}ms`);
  ok(median(nudge) <= median(saveMs) + 1000,
    'and it rides beside the response, not after it',
    `${median(nudge)}ms vs a ${median(saveMs)}ms save`);
  ok(median(delta) < 3000, 'and the delta it triggers is a fast read', `${median(delta)}ms`);
  ok(Math.max(...saveMs) < 5000, 'the save itself does not wait for the fan-out', `${Math.max(...saveMs)}ms max`);

  /* an idle poll must be cheap: nothing changed is 89 bytes, not a snapshot */
  const head = await (await fetch(BASE + '/api/bootstrap', { headers: A })).json();
  const idle = await (await fetch(
    BASE + `/api/delta?rev=${encodeURIComponent(head.revision)}&seq=${head.seq}`, { headers: A },
  )).text();
  ok(Buffer.byteLength(idle) < 500, 'a poll with nothing to say costs a few dozen bytes',
    `${Buffer.byteLength(idle)} B`);

  sock.destroy();
} catch (e) {
  failed += 1;
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1200));
} finally {
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
}
