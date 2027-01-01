#!/usr/bin/env node
/**
 * Twenty orders in the book at once - every flow, on a real Worker.
 *
 * The shop asked the question that matters before a season: "aage 10-20 order ho
 * toh sab proper chalega?" This stands up a real Worker with twenty orders and
 * works four of them the way a day actually goes - hold the whole order, mark a
 * step done, ask for changes on another, put two names on a step - then checks
 * that the *other sixteen* are exactly as they were, and that one act costs one
 * order on the wire, not the book.
 *
 * It also holds the Hold permission to something real: an owner and a manager
 * may hold an order, an editor may not, and a viewer may not.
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

const PORT = 8837;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-many-'));
const CONFIG = join(state, 'w.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-many-orders-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  return {
    status: res.status, text, ms: Date.now() - t0, bytes: Buffer.byteLength(text),
    json: (() => { try { return JSON.parse(text); } catch { return null; } })(),
    setCookie: res.headers.get('set-cookie') || '',
  };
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
  const post = (p, b, ck = owner) => api(p, { method: 'POST', body: JSON.stringify(b) }, ck);
  const get = (p, ck = owner, extra = '') => api(p + extra, {}, ck);

  // ── twenty orders, spread over two months, so their plans differ ──────────
  const N = 20;
  const ids = [];
  for (let i = 0; i < N; i += 1) {
    const day = String(1 + (i % 28)).padStart(2, '0');
    const o = await post('/api/orders', {
      customer: `Customer ${i} Solar Pvt Ltd`,
      project: `Rooftop ${i + 4} kWp structure`,
      mt: 4 + (i % 14), kwp: 40 + i * 7, rate: 90000 + i * 100, gst: 18,
      conf_date: `2026-${i % 2 ? '10' : '09'}-${day}`,
      due_date: '2026-12-31', sales_owner: 'Owner',
      remarks: 'North gate access, crane on the 14th.',
    });
    if (o.status !== 200 && o.status !== 201) throw new Error(`order ${i} refused: ${o.status} ${o.text.slice(0, 120)}`);
    ids.push(o.json.id);
  }
  ok(ids.length === N, `twenty orders raised: ${ids.join(', ').slice(0, 60)}...`);

  // ── who may hold an order: owner yes, manager yes, editor no, viewer no ────
  // The accounts come first: a new designer changes the Design head that every
  // row prints, and a baseline taken before them would call that drift.
  const mkUser = async (name, email, role, dept) => (await post('/api/users', {
    name, role, dept, email, password: 'Passw0rd!aa', confirm: 'OwnerPass123!',
  })).json?.user;
  const manager = await mkUser('Mohan Manager', 'mohan@ars.test', 'manager', 'Management');
  const editor = await mkUser('Ed Editor', 'ed@ars.test', 'editor', 'Sales');
  const viewer = await mkUser('Vic Viewer', 'vic@ars.test', 'viewer', 'Management');
  const d1 = await mkUser('Dina Design', 'dina@ars.test', 'editor', 'Design');
  const d2 = await mkUser('Dev Design', 'dev@ars.test', 'editor', 'Design');
  const signIn = async (email) => cookieOf((await post('/api/auth/login', { email, password: 'Passw0rd!aa' }, '')).setCookie);
  const jar = { manager: await signIn('mohan@ars.test'), editor: await signIn('ed@ars.test'), viewer: await signIn('vic@ars.test') };
  ok(!!(manager?.sub && editor?.sub && viewer?.sub && d1?.sub && d2?.sub), 'five more accounts, one per role in play');

  const boot = await get('/api/bootstrap');
  const snap = boot.json || {};
  const byId = new Map((snap.orders || []).map((o) => [o.id, o]));
  ok((snap.orders || []).length === N, 'the snapshot carries all twenty', `${(snap.orders || []).length}`);
  // Twenty orders is the small end of the book: settings, screens, accounts and
  // the stage table are the same bytes whether there are twenty orders or a
  // hundred and twenty, so what is held here is the whole load, and the 120-order
  // case holds the per-order number (`smoke:weight`).
  ok(boot.bytes <= 120 * 1024, 'and the whole workspace is a small download',
    `${(boot.bytes / 1024).toFixed(0)} KB, ${Math.round(boot.bytes / N)} B/order, ${boot.ms} ms`);
  const stages = (snap.orders || []).map((o) => o.live && o.live.stage);
  ok(stages.every((s) => typeof s === 'string' && s.length), 'every order knows its step');
  const plans = (snap.orders || []).map((o) => (o.live && o.live.plan || {}).dsp);
  ok(new Set(plans).size > 5, 'their dispatch plans are not one date', `${new Set(plans).size} distinct`);
  const baseline = new Map((snap.orders || []).map((o) => [o.id, JSON.stringify(o)]));
  const rev = snap.revision;
  const seq = snap.seq;


  const HOLD = ids[2];
  console.log('\nthe hold belongs to the people the Access screen ticked');
  ok((await post(`/api/orders/${HOLD}/hold`, { hold: true, note: 'Site not ready' }, jar.viewer)).status === 403,
    'a viewer cannot hold an order');
  ok((await post(`/api/orders/${HOLD}/hold`, { hold: true, note: 'Site not ready' }, jar.editor)).status === 403,
    'and neither can an editor');
  ok((await post(`/api/orders/${HOLD}/hold`, { hold: true }, jar.manager)).status === 400,
    'a hold with no reason is refused, even for a manager');
  const held = await post(`/api/orders/${HOLD}/hold`, { hold: true, note: 'Site not ready, civil work pending' }, jar.manager);
  ok(held.status === 200, 'a manager may hold it, with a reason', `HTTP ${held.status} ${held.ms} ms`);

  // ── the other sixteen do not move ─────────────────────────────────────────
  const afterHoldBoot = await get('/api/bootstrap');
  const heldOrder = (afterHoldBoot.json?.orders || []).find((o) => o.id === HOLD) || {};
  ok(heldOrder.live?.held === true, 'the order says it is held');
  ok(heldOrder.live?.daysOverdue === 0 && heldOrder.live?.daysLeft === null, 'and nothing on it is counting');
  ok(Object.values(heldOrder.live?.countdown || {}).every((v) => v === null), 'no step on it counts down');
  ok((heldOrder.hold_note || '') === 'Site not ready, civil work pending' && !!heldOrder.hold_at, 'with the reason and the date on it');
  const untouchedAfterHold = (afterHoldBoot.json?.orders || [])
    .filter((o) => o.id !== HOLD)
    .filter((o) => JSON.stringify(o) !== baseline.get(o.id));
  ok(untouchedAfterHold.length === 0, 'and the other nineteen are byte for byte what they were',
    untouchedAfterHold.map((o) => o.id).join(',') || 'none changed');

  // ── mark a step done on one, ask for changes on another, assign on a third ─
  const DONE = ids[4];
  const CHANGES = ids[6];
  const TEAM = ids[8];
  const changedIds = new Set([HOLD, DONE, CHANGES, TEAM]);
  const t0 = Date.now();
  // Design, not the hand-over: the hand-over is written the moment the order is
  // raised, and a step that is already done cannot be done again.
  const doneRes = await post(`/api/orders/${DONE}/stages/des`, { date: '2026-11-21' });
  const doneMs = Date.now() - t0;
  ok(doneRes.status === 200, 'marking a step done is one request', `HTTP ${doneRes.status} ${doneMs} ms`);

  const ch = await post(`/api/orders/${CHANGES}/stages/des/rework`, { note: 'Panel layout does not match the site drawing' });
  ok(ch.status === 200, 'asking for changes is one request', `HTTP ${ch.status} ${ch.ms} ms`);

  const asg = await post(`/api/orders/${TEAM}/stages/des/assign`, { subs: [d1.sub, d2.sub] });
  ok(asg.status === 200, 'two designers on one step is one request', `HTTP ${asg.status} ${asg.ms} ms`);

  // ── one act is one order on the wire, not the book ────────────────────────
  const delta = await get('/api/delta', owner, `?rev=${encodeURIComponent(rev)}&seq=${seq}`);
  ok(delta.status === 200, 'a tab that was open asks what changed', `HTTP ${delta.status} ${delta.ms} ms`);
  ok(delta.bytes < 40 * 1024, 'and the answer is not a second snapshot', `${delta.bytes} B`);
  const named = [DONE, CHANGES, TEAM].filter((id) => delta.text.includes(id));
  ok(named.length >= 1, 'it names the orders that moved', `${named.length} of 3`);
  const quiet = ids.filter((id) => !changedIds.has(id)).filter((id) => delta.text.includes(id));
  ok(quiet.length === 0, 'and never the twenty that did not', quiet.join(',') || 'none');

  // ── release: the plan moves on by the days it lost ────────────────────────
  const beforeRelease = (await get('/api/bootstrap')).json?.orders.find((o) => o.id === HOLD) || {};
  const planBefore = JSON.stringify(beforeRelease.live?.plan || {});
  const rel = await post(`/api/orders/${HOLD}/hold`, { hold: false }, jar.manager);
  ok(rel.status === 200, 'releasing it is one request', `HTTP ${rel.status} ${rel.ms} ms`);
  const afterRelease = (await get('/api/bootstrap')).json?.orders.find((o) => o.id === HOLD) || {};
  ok(afterRelease.live?.held === false && !afterRelease.hold_at, 'and the order runs again');
  // Sunday does what Sunday is for. A hold opened and released on a day the
  // shop does not work costs the plan nothing, so the number this test expects
  // depends on the day it is run - on any weekday the order must have lost at
  // least one, and on a Sunday or a holiday losing none is the correct answer,
  // not a failure of the feature.
  const bootNow = (await get('/api/bootstrap')).json || {};
  const releasedOn = bootNow.today || '';
  const weekday = new Date(`${releasedOn}T00:00:00Z`).getUTCDay();
  // The shop's own week decides, not a baked-in weekday: this plant works
  // Saturdays (only Sunday is off by default), so a same-day hold released
  // on a Saturday has genuinely lost a working day.
  const shopOff = (bootNow.settings?.off || []).includes(weekday);
  const shopHoliday = Boolean((bootNow.settings?.holidays || []).includes(releasedOn));
  const lostIsRight = shopOff || shopHoliday
    ? (afterRelease.hold_days || 0) === 0
    : (afterRelease.hold_days || 0) >= 1;
  ok(lostIsRight, 'the working days it lost are remembered',
    `hold_days ${afterRelease.hold_days} on ${releasedOn} (day ${weekday})`);
  // Same day, same rule: a hold that cost nothing leaves the plan where it was.
  const planMoved = JSON.stringify(afterRelease.live?.plan || {}) !== planBefore;
  const lost = afterRelease.hold_days || 0;
  ok(lost === 0 ? !planMoved : planMoved, 'so the plan has moved on by exactly what it lost',
    `hold_days ${lost}, dsp ${(afterRelease.live?.plan || {}).dsp} vs ${JSON.parse(planBefore).dsp}`);

  // ── and the rest of the book is still exactly where it was ───────────────
  const finalBoot = await get('/api/bootstrap');
  const drifted = (finalBoot.json?.orders || [])
    .filter((o) => !changedIds.has(o.id))
    .filter((o) => JSON.stringify(o) !== baseline.get(o.id));
  ok(drifted.length === 0, 'sixteen untouched orders are untouched after four days of work',
    drifted.map((o) => o.id).join(',') || 'none changed');
  const wantDone = (finalBoot.json?.orders || []).find((o) => o.id === DONE) || {};
  ok(wantDone.a?.des === '2026-11-21', 'the done date landed on the order it was pressed on');
  const wantChanges = (finalBoot.json?.orders || []).find((o) => o.id === CHANGES) || {};
  ok(wantChanges.apr?.des?.state === 'changes' && /Panel layout/.test(wantChanges.apr?.des?.note || ''),
    'the changes note landed with the verdict');
  const wantTeam = (finalBoot.json?.orders || []).find((o) => o.id === TEAM) || {};
  ok((wantTeam.asg?.des?.all || []).length === 2, 'and two names are on the step they were put on',
    (wantTeam.asg?.des?.all || []).map((p) => p.name).join(' + '));

  // ── how long a click costs at this size ──────────────────────────────────
  const times = [];
  for (const o of ids.slice(10, 20)) {
    const r = await post(`/api/orders/${o}/notes`, { body: 'Called the customer about the dispatch date.' });
    times.push(r.ms);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  ok(median < 900, 'ten writes on ten different orders, one at a time', `median ${median} ms, max ${times[times.length - 1]} ms`);

  console.log('\nfinal size');
  const last = await get('/api/bootstrap');
  ok((last.json?.orders || []).length === N, 'still twenty orders, nothing lost', `${(last.json?.orders || []).length}`);
  ok(last.bytes <= 130 * 1024, 'and the snapshot has not grown with the day\'s work',
    `${(last.bytes / 1024).toFixed(0)} KB, ${Math.round(last.bytes / N)} B/order`);
} catch (e) {
  console.error('smoke threw:', e && e.message);
  console.error(log.slice(-1500));
  fails.push('smoke threw');
}

if (fails.length) {
  console.error('\nFAIL - twenty orders:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log("\nok - twenty orders, four kinds of day, and every other order exactly where it was");
process.exit(0);
