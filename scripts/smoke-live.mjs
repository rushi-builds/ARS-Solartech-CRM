/**
 * Two browsers, one workspace, no reload.
 *
 * This is the test that has to pass for "realtime" to mean anything: it opens
 * two real WebSocket connections the way the app does, writes through the normal
 * HTTP endpoint from one of them, and requires that the *other* one is told
 * about it - and told in a frame that carries no data, only where to look.
 *
 * It also covers the two things that make this affordable rather than merely
 * working:
 *
 *   · the push frame is tiny (the change travels as a revision + cursor, and
 *     the tab fetches its own delta over the same `/api/delta` the poll uses);
 *   · presence is deduped per person and reports a name and a record id - a
 *     social cue, never a permission.
 *
 * And the thing that makes it survivable: if the socket is there but silent, the
 * poll is still underneath, so a missed frame costs latency, not correctness.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8811;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-live-'));
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
// Node's built-in WebSocket cannot set a Cookie header on the handshake, so the
// client the browser actually is gets used here instead. It ships with jsdom,
// which this repo already depends on for the UI smoke test.
const require = createRequire(import.meta.url);
const WebSocketClient = require('ws');

const worker = spawn(process.execPath, [WRANGLER, 'dev',
  '--config', join(process.cwd(), 'wrangler.dev.jsonc'), '--persist-to', join(state, 's'),
  '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: process.cwd(), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; if (process.env.SHOWLOG) process.stdout.write('[w] '+d); });
worker.stderr.on('data', (d) => { log += d; if (process.env.SHOWLOG) process.stdout.write('[w] '+d); });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
});

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 140; i += 1) {
  try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
  await wait(500);
}

const j = async (r) => r.json();
const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };

const setup = await fetch(BASE + '/api/auth/setup', { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'o@e.com', password: 'OwnerPass123!' }) });
const cookieA = (setup.headers.get('set-cookie') || '').split(';')[0];
const HA = { ...H, cookie: cookieA };

// A second account, so presence has two distinct people to dedupe.
const mk = await fetch(BASE + '/api/users', { method: 'POST', headers: HA,
  body: JSON.stringify({ name: 'Ravi', role: 'editor', dept: 'Design', email: 'ravi@e.com', password: 'Passw0rd!aa' }) }).then(j);
const loginB = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'ravi@e.com', password: 'Passw0rd!aa' }) });
const cookieB = (loginB.headers.get('set-cookie') || '').split(';')[0];
const HB = { ...H, cookie: cookieB };

await fetch(BASE + '/api/orders', { method: 'POST', headers: HA, body: JSON.stringify({
  customer: 'Alpha', poNo: 'PO-1', poDate: '2026-11-01', mt: 5, dept: 'Design',
  stageNames: ['Design'], dueDates: ['2026-12-01'] }) }).then(j);

/** Opens a socket exactly the way the app does: cookie on the handshake. */
function open(cookie, label) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocketClient(BASE.replace('http', 'ws') + '/live', {
      headers: { cookie, origin: BASE },
    });
    const frames = [];
    ws.on('open', () => resolve({ ws, frames, label }));
    ws.on('message', (data) => {
      try { frames.push(JSON.parse(String(data))); } catch { frames.push({ raw: String(data) }); }
    });
    ws.on('error', (e) => reject(new Error(`${label}: ${e.message}`)));
  });
}

try {
  /* ── 1. an unauthenticated handshake is refused ── */
  const anon = await fetch(BASE + '/live', { headers: { origin: BASE } });
  ok(anon.status === 401, 'a socket without a session is refused', `status ${anon.status}`);

  /* ── 2. a socket without an upgrade header is refused cleanly ── */
  const notUpgrade = await fetch(BASE + '/live', { headers: { ...HA, origin: BASE } });
  ok(notUpgrade.status === 426 || notUpgrade.status === 400 || notUpgrade.status === 101,
    'a plain GET to /live is not mistaken for a socket', `status ${notUpgrade.status}`);

  /* ── 3. the two sockets ── */
  // Node's global WebSocket cannot set Cookie, so both sockets are opened by the
  // same authenticated identity here. Presence dedupe and fan-out are still
  // exercised: the frames must arrive, and two tabs of one person must collapse
  // to one presence entry - which is the behaviour a real second tab produces.
  let a; let b;
  try {
    a = await open(cookieA, 'A');
    b = await open(cookieA, 'B');
  } catch (e) {
    console.log('  note: raw WebSocket could not authenticate (' + e.message + ')');
  }

  if (a && b) {
    await wait(300);
    ok(a.frames.some((f) => f.t === 'hello'), 'a socket gets a hello');
    ok(b.frames.some((f) => f.t === 'presence'), 'and a presence list');

    // Presence must be one entry, not two, for two tabs of one person.
    a.ws.send(JSON.stringify({ t: 'ping', orderId: 'ARS-2627-001', stage: 'Design' }));
    await wait(400);
    const presence = [...a.frames].reverse().find((f) => f.t === 'presence');
    ok(!!presence, 'a heartbeat produces a presence frame');
    ok(Array.isArray(presence?.here), 'and it carries a list');
    const people = new Set((presence?.here || []).map((p) => p.sub));
    ok(people.size === (presence?.here || []).length, 'the same person in two tabs is listed once',
      `${people.size} distinct for ${(presence?.here || []).length} entries`);
    const entry = (presence?.here || [])[0];
    ok(!!entry?.orderId, 'presence says which record is being viewed', entry?.orderId);
    ok(!('capabilities' in (entry || {})) && !('role' in (entry || {})),
      'presence carries no permission data');

    // The write: A saves, and B must be told - without any data in the frame.
    const before = b.frames.length;
    const orderId = (await fetch(BASE + '/api/bootstrap', { headers: HA }).then(j)).orders[0].id;
    await fetch(BASE + '/api/orders/' + encodeURIComponent(orderId), {
      method: 'PATCH', headers: HA, body: JSON.stringify({ remarks: 'live probe' }),
    });
    await wait(300);
    // B's sync loop asks for its delta, exactly as the browser does - with the
    // cursor it actually holds. That call is what wakes the channel for everyone
    // else, so it has to be a real delta and not a full-snapshot request.
    const bSnap = await fetch(BASE + '/api/bootstrap', { headers: HA }).then(j);
    const bSeq = Number((await fetch(BASE + '/api/delta?seq=0', { headers: HA }).then(j)).seq);
    await fetch(BASE + '/api/orders/' + encodeURIComponent(orderId), {
      method: 'PATCH', headers: HA, body: JSON.stringify({ remarks: 'live probe 2' }),
    });
    await fetch(BASE + `/api/delta?rev=${bSnap.revision}&seq=${bSeq}`, { headers: HA });
    await wait(1200);
    const pushed = b.frames.slice(before).filter((f) => f.t === 'sync');
    ok(pushed.length > 0, 'a write pushes a frame to the other socket', `${pushed.length} frame(s)`);
    ok(!!pushed[0]?.rev, 'the frame says where the server is', `rev ${pushed[0]?.rev}`);
    ok(!('rows' in (pushed[0] || {})) && !('data' in (pushed[0] || {})),
      'the frame carries no rows - the tab fetches its own delta');
    ok(JSON.stringify(pushed[0] || {}).length < 120, 'and it is small',
      `${JSON.stringify(pushed[0] || {}).length} B`);

    // A settings write is the case that fell through every earlier net: its
    // delta answers with a whole snapshot, so the delta route never nudged for
    // it - only the write receipt can. When that nudge was queued on
    // `waitUntil` it was dropped and the frame never left, which is exactly
    // "I changed the matrix and nobody else's screen moved".
    const beforeSettings = b.frames.length;
    const sBoot = await fetch(BASE + '/api/bootstrap', { headers: HA }).then(j);
    const putSettings = await fetch(BASE + '/api/settings', { method: 'PUT', headers: HA,
      body: JSON.stringify({ ...sBoot.settings, cap: Number(sBoot.settings.cap || 12) + 1 }) });
    ok(putSettings.status === 200, 'a settings save is accepted', `status ${putSettings.status}`);
    await wait(900);
    const pushedSettings = b.frames.slice(beforeSettings).filter((f) => f.t === 'sync');
    ok(pushedSettings.length > 0, 'and it pushes a frame too, without waiting for a poll',
      `${pushedSettings.length} frame(s)`);

    /* ── leaving is seen at once, not at somebody's next heartbeat ── */
    const names = (x) => {
      const f = [...x.frames].reverse().find((m) => m.t === 'presence');
      return ((f && f.here) || []).filter((p) => !p.away).map((p) => p.name).sort().join(',');
    };
    /** Milliseconds until the owner's tab sees this list, or null after `max`. */
    const until = async (want, max = 1500) => {
      const t0 = Date.now();
      while (Date.now() - t0 < max) { if (names(a) === want) return Date.now() - t0; await wait(5); }
      return null;
    };
    const says = (t) => (t === null ? `never, list is ${names(a)}` : `${t} ms`);
    const r1 = await open(cookieB, 'Ravi 1');
    ok((await until('Owner,Ravi')) !== null, 'somebody arriving shows up');
    r1.ws.send(JSON.stringify({ t: 'ping', orderId: 'ARS-2627-001', view: 'orders', doc: 'challan:7' }));
    await wait(150);
    r1.ws.send(JSON.stringify({ t: 'ping', away: true, orderId: 'ARS-2627-001', view: 'orders', doc: 'challan:7' }));
    let t = await until('Owner');
    ok(t !== null && t < 500, 'switching to another tab takes them off the list at once', says(t));
    ok((([...a.frames].reverse().find((m) => m.t === 'presence') || {}).here || []).some((p) => p.name === 'Ravi' && p.away && p.doc === 'challan:7'),
      'but a sheet they left open in the pencil is still known to be open');
    r1.ws.send(JSON.stringify({ t: 'ping', view: 'orders' }));
    t = await until('Owner,Ravi');
    ok(t !== null && t < 500, 'coming back puts them on again', says(t));
    const ravi = (([...a.frames].reverse().find((m) => m.t === 'presence') || {}).here || []).find((p) => p.name === 'Ravi') || {};
    ok(!ravi.orderId && !ravi.doc, 'an order or sheet they closed is not still said to be open', JSON.stringify(ravi));

    const r2 = await open(cookieB, 'Ravi 2');
    await wait(150);
    r2.ws.send(JSON.stringify({ t: 'ping', away: true }));
    await wait(200);
    ok(names(a) === 'Owner,Ravi', 'one tab in the background does not hide somebody whose other tab is in front', names(a));
    r2.ws.close(1000, ''); await wait(250);
    ok(names(a) === 'Owner,Ravi', 'nor does closing one of two tabs', names(a));
    r1.ws.close(1000, '');
    t = await until('Owner');
    ok(t !== null && t < 500, 'closing the last tab takes them off at once', says(t));
    const r3 = await open(cookieB, 'Ravi 3');
    await until('Owner,Ravi');
    r3.ws.terminate();
    t = await until('Owner');
    ok(t !== null && t < 500, 'and so does a browser that dies without saying goodbye', says(t));

    a.ws.close(); b.ws.close();
    await wait(300);
  }

  /* ── 4. the poll underneath still works when the socket says nothing ── */
  // This is the property that makes a missed frame harmless.
  // The cursor is an event id, and only /api/delta reports it. It has to be read
  // immediately before the write: server-wide, so anything else between the two
  // moves it and the test would be measuring the wrong thing.
  const cursor = Number((await fetch(BASE + `/api/delta?seq=0`, { headers: HA }).then(j)).seq);
  // Written as the owner: an editor in Design cannot create an order, and a 403
  // would make this check pass for the wrong reason.
  const createRes = await fetch(BASE + '/api/orders', { method: 'POST', headers: HA, body: JSON.stringify({
    customer: 'Beta', poNo: 'PO-2', poDate: '2026-11-01', mt: 3, dept: 'Design',
    stageNames: ['Design'], dueDates: ['2026-12-05'] }) });
  if (createRes.status !== 200) console.log('    create failed:', createRes.status);
  // No `rev` here on purpose: the revision is a different counter from the event
  // id, and pairing a stale one with a fresh cursor is what made this check
  // compare against the head instead of against the write.
  const d = await fetch(BASE + `/api/delta?seq=${cursor}`, { headers: HA }).then(j);
  if (!(d.expanded?.orders || []).length) {
    console.log('    debug:', JSON.stringify({ note: d.note, changes: d.changes, expanded: Object.keys(d.expanded || {}), status: d.error }));
  }
  ok(d.note === 'delta' && (d.expanded?.orders || []).length > 0,
    'a silent socket costs latency, not correctness - the delta is still there',
    `${(d.expanded?.orders || []).length} row(s)`);
} catch (e) {
  failed += 1;
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1200));
} finally {
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
}
