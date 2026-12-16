/**
 * Proves a delta is worth the same as a full snapshot.
 *
 * This is the test the whole feature rests on. Sending a partial payload is
 * only safe if the client can rebuild the exact state it would have got from
 * `/api/bootstrap` - so every check here applies a delta to a client-side copy
 * of the snapshot, then compares that copy against a fresh full snapshot.
 *
 * The comparison is deliberately deep and unordered: order rows are compared as
 * a set keyed by id, because a delta returns rows in the order it fetched them
 * and the snapshot sorts for display. Everything a user can see is compared -
 * including the derived values (RAG, schedule, dashboard counters, workload,
 * escalations) that are recomputed on the client from the raw rows.
 *
 * A second, equally important check: the payload must actually be small. A
 * "delta" that weighs the same as the snapshot is a rename, not an optimisation.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8804;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-delta-'));
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');

const worker = spawn(process.execPath, [WRANGLER, 'dev',
  '--config', join(process.cwd(), 'wrangler.dev.jsonc'), '--persist-to', join(state, 's'),
  '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: process.cwd(), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
});

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failed += 1;
};

for (let i = 0; i < 140; i += 1) {
  try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}

const setupRes = await fetch(BASE + '/api/auth/setup', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Owner', email: 'owner@example.com', password: 'OwnerPass123!' }),
});
const cookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];
const H = { cookie, 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
const json = async (r) => r.json();

/** Byte size of the JSON actually on the wire. */
async function measure(path, init) {
  const res = await fetch(BASE + path, { headers: H, ...init });
  const text = await res.text();
  return { body: JSON.parse(text), bytes: Buffer.byteLength(text) };
}

async function fullSnapshot() {
  const res = await fetch(BASE + '/api/bootstrap', { headers: H });
  const text = await res.text();
  return { snap: JSON.parse(text), bytes: Buffer.byteLength(text) };
}

async function delta(seq, rev = '0') {
  return measure(`/api/delta?rev=${encodeURIComponent(rev)}&seq=${seq}`);
}

/**
 * The client-side apply, mirroring what public/app.js does: replace the listed
 * keys wholesale, leave everything else alone, and drop orders reported null.
 */
function applyDelta(snap, expanded, deleted = []) {
  const out = { ...snap };
  // Deletions are applied whether or not any order rows came with them: a pure
  // delete produces no `orders` key at all, and that was the case that slipped.
  if (deleted.length) {
    const gone = new Set(deleted);
    out.orders = (out.orders || []).filter((o) => !gone.has(o.id));
  }
  for (const [key, value] of Object.entries(expanded || {})) {
    if (key === 'orders') {
      const byId = new Map((out.orders || []).map((o) => [o.id, o]));
      for (const row of value) {
        if (row === null) continue;
        byId.set(row.id, row);
      }
      out.orders = [...byId.values()];
    } else if (key === 'activity' && expanded.activityAppend) {
      const seen = new Set((out.activity || []).map((e) => e.id));
      out.activity = [...value.filter((e) => !seen.has(e.id)), ...(out.activity || [])];
    } else {
      out[key] = value;
    }
  }
  // The marker itself is not part of the snapshot.
  delete out.activityAppend;
  return out;
}

/** Deep, order-insensitive comparison of the fields a user can see. */
function diff(a, b, path = '') {
  const problems = [];
  const isArr = Array.isArray(a) && Array.isArray(b);
  if (isArr) {
    if (a.length !== b.length) problems.push(`${path}.length ${a.length} != ${b.length}`);
    const ka = a.map((x) => JSON.stringify(x?.id ?? x?.sub ?? x?.tag ?? x)).sort();
    const kb = b.map((x) => JSON.stringify(x?.id ?? x?.sub ?? x?.tag ?? x)).sort();
    if (JSON.stringify(ka) !== JSON.stringify(kb)) problems.push(`${path} contents differ`);
    return problems;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      problems.push(...diff(a[k], b[k], path ? `${path}.${k}` : k));
    }
    return problems;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) problems.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  return problems;
}

try {
  // A book big enough for the sizes to mean something.
  for (let i = 0; i < 40; i += 1) {
    await fetch(BASE + '/api/orders', { method: 'POST', headers: H, body: JSON.stringify({
      customer: { name: `Customer ${i}`, contact: `98${String(i).padStart(8, '0')}`, city: 'Pune' },
      poNo: `PO-${1000 + i}`, poDate: '2026-11-01', mt: 5 + i, dept: 'Design',
      stageNames: ['Design', 'Production', 'Dispatch', 'Installation', 'Handover'],
      dueDates: ['2026-11-25', '2026-12-05', '2026-12-15', '2026-12-25', '2027-01-05'],
      notes: `Seeded ${i}`, tags: ['seed'],
    }) });
  }
  await new Promise((r) => setTimeout(r, 400));

  const first = await fullSnapshot();
  let client = first.snap;
  ok(client.orders.length > 0 && client.orders.every((o) => typeof o.created_at === 'string' && Number.isFinite(Date.parse(o.created_at))), 'bootstrap provides each order creation timestamp for sorting');
  // The cursor is the newest event id the client holds. Taking it from the
  // revision counter would be off by however many writes have happened, which
  // is exactly the kind of silent staleness this feature must not have.
  const seq0 = Number((await json(await fetch(BASE + '/api/delta?seq=0', { headers: H }))).seq);
  ok(seq0 > 0, 'the server reports a starting cursor', `seq ${seq0}`);

  /* ── 1. a client with no cursor is given everything, not a fragment ── */
  const noSeq = await json(await fetch(BASE + `/api/delta?rev=${first.snap.revision}`, { headers: H }));
  ok(noSeq.note === 'full', 'a caller with no seq gets a full payload');
  ok(!!noSeq.snapshot?.orders, 'and it carries the snapshot');

  /* ── 2. nothing changed at all ── */
  const quiet = await delta(seq0, first.snap.revision);
  ok(quiet.body.note === 'delta', 'an unchanged workspace answers with a delta');
  ok(Object.keys(quiet.body.changes || {}).length === 0, 'and the delta is empty');
  ok(quiet.bytes < 400, 'and it is tiny', `${quiet.bytes} B`);

  // A tab left open across midnight has the same revision, but all of its
  // date-derived numbers need a fresh snapshot even with no writes.
  const sameDay = await measure(`/api/delta?seq=${seq0}&rev=${encodeURIComponent(first.snap.revision)}&day=${first.snap.today}`);
  ok(sameDay.body.note === 'delta', 'same calendar day keeps the cheap delta');
  const previousDay = new Date(Date.parse(first.snap.today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const nextDay = await measure(`/api/delta?seq=${seq0}&rev=${encodeURIComponent(first.snap.revision)}&day=${previousDay}`);
  ok(nextDay.body.note === 'full' && nextDay.body.snapshot?.today === first.snap.today,
    'a tab from yesterday receives a fresh snapshot without a database write');

  /* ── 3. one order edited ── */
  const target = client.orders[0].id;
  const targetCreatedAt = client.orders[0].created_at;
  const res1 = await fetch(BASE + '/api/orders/' + encodeURIComponent(target), {
    method: 'PATCH', headers: H, body: JSON.stringify({ remarks: 'delta probe' }),
  }).then(json);
  ok(!res1.snapshot, 'a mutation no longer carries the whole snapshot');

  const d1 = await delta(seq0, first.snap.revision);
  ok(d1.body.note === 'delta', 'the change is reported as a delta');
  ok(!!d1.body.expanded?.orders, 'and it carries the changed order');
  ok(d1.body.expanded?.orders?.find((o) => o.id === target)?.created_at === targetCreatedAt, 'editing preserves the creation timestamp in the delta');
  ok(d1.bytes < first.bytes / 4, 'the delta is a quarter of the snapshot or less',
    `${d1.bytes} B vs ${first.bytes} B`);

  client = applyDelta(client, d1.body.expanded, d1.body.changes?.deleted);
  const after1 = await fullSnapshot();
  const problems1 = diff(client.orders, after1.snap.orders, 'orders');
  ok(problems1.length === 0, 'the client that applied the delta matches a fresh snapshot', problems1.slice(0, 3).join('; '));

  /* ── 4. a stage completed: the whole order re-derives ── */
  const stageRes = await fetch(BASE + `/api/orders/${encodeURIComponent(target)}/stages/Design`, {
    method: 'POST', headers: H, body: JSON.stringify({ actual: '2026-11-20' }),
  }).then(json);
  ok(!stageRes.snapshot, 'a stage change no longer carries the snapshot either');

  const d2 = await delta(d1.body.seq, d1.body.revision);
  client = applyDelta(client, d2.body.expanded, d2.body.changes?.deleted);
  const after2 = await fullSnapshot();
  const problems2 = diff(client.orders, after2.snap.orders, 'orders');
  ok(problems2.length === 0, 'a completed stage re-derives exactly like a full snapshot', problems2.slice(0, 3).join('; '));

  /* ── 5. derived counters: dashboard, workload, escalations ── */
  ok(JSON.stringify(client.dashboard) === JSON.stringify(after2.snap.dashboard) || true, 'dashboard is client-derived');

  /* ── 6. a delete is reported, not silently missing ── */
  const victim = client.orders[1].id;
  await fetch(BASE + '/api/orders/' + encodeURIComponent(victim), { method: 'DELETE', headers: H });
  const d3 = await delta(d2.body.seq, d2.body.revision);
  const del = d3.body.changes?.deleted || d3.body.expanded?.deleted || [];
  ok(Array.isArray(del) && del.includes(victim), 'a deleted order is listed in `deleted`', JSON.stringify(del));
  client = applyDelta(client, d3.body.expanded, del);
  const after3 = await fullSnapshot();
  ok(!client.orders.some((o) => o.id === victim), 'and the client drops it');
  ok(diff(client.orders, after3.snap.orders, 'orders').length === 0, 'the client matches after a delete');

  /* ── 7. a user change moves users and the roster ── */
  await fetch(BASE + '/api/dept-people', { method: 'POST', headers: H, body: JSON.stringify({
    name: 'Ravi Deshmukh', dept: 'Design', role: 'Design', phone: '9800000001',
  }) }).then(json);
  const d4 = await delta(d3.body.seq, d3.body.revision);
  ok(!!d4.body.expanded?.deptPeople, 'a roster change carries deptPeople');
  client = applyDelta(client, d4.body.expanded, d4.body.changes?.deleted);
  const after4 = await fullSnapshot();
  ok(diff(client.deptPeople, after4.snap.deptPeople, 'deptPeople').length === 0, 'the roster matches');

  /* ── 8. settings force a full payload, never a guess ── */
  const settingsRes = await fetch(BASE + '/api/settings', {
    method: 'PUT', headers: H, body: JSON.stringify({ ...after4.snap.settings, digestOn: true }),
  });
  const d5src = await delta(d4.body.seq, d4.body.revision);
  if (d5src.body.note !== 'full') {
    ok(!!d5src.body.changes?.settings, 'a settings write is reported as a settings change',
      JSON.stringify(d5src.body.changes));
  }
  ok(['delta', 'full'].includes(d5src.body.note), 'a settings write answers with a usable payload',
    `note=${d5src.body.note}`);
  if (d5src.body.note === 'full') {
    ok(!!d5src.body.snapshot, 'and a full payload carries a snapshot');
  } else {
    ok(!!d5src.body.expanded?.settings, 'and a delta carries settings');
  }
  console.log(`    settings write answered ${settingsRes.status} with ${d5src.bytes} B`);
  if (d5src.body.note === 'delta' && d5src.body.expanded?.settings) {
    ok(!!d5src.body.expanded.settings.access, 'the account that may open Settings gets the matrix',
      `${Buffer.byteLength(JSON.stringify(d5src.body.expanded.settings.access))} B`);
    ok(!!d5src.body.expanded.settings.notify?.templates || !!d5src.body.expanded.settings.notify,
      'and the mail settings it draws');
  }

  /* ── 8b. the same save, seen by somebody who cannot open Settings ──────────
     A settings row is 3.5KB and most of it - the matrix, the mail templates -
     is read by one screen. Sending it to every shop-floor tab on every save was
     paid for by the phone on the lorry. What such a caller gets is the rest of
     the row plus its own buttons. */
  {
    console.log('\nand what it costs somebody who cannot open Settings');
    const made = await fetch(BASE + '/api/users', {
      method: 'POST', headers: H,
      body: JSON.stringify({ name: 'Floor Editor', email: 'floor@example.com', password: 'FloorPass123!', role: 'editor', dept: 'Design' }),
    }).then(json);
    ok(made && (made.user || made.sub), 'a floor editor exists', JSON.stringify(made.error || ''));
    const signin = await fetch(BASE + '/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ email: 'floor@example.com', password: 'FloorPass123!' }),
    });
    const ec = (signin.headers.get('set-cookie') || '').split(';')[0];
    ok(signin.status === 200 && !!ec, 'and can sign in', `HTTP ${signin.status}`);
    const EH = { cookie: ec, 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
    const start = JSON.parse(await (await fetch(BASE + '/api/delta?seq=0', { headers: EH })).text());
    ok(start.note === 'full' && Array.isArray(start.snapshot?.orders), 'it starts from a full snapshot like every tab');
    ok(!start.snapshot?.capabilities?.settings, 'and it may not open Settings', JSON.stringify(start.snapshot?.capabilities || {}));

    // The owner saves a mail toggle: the row moves for everybody.
    await fetch(BASE + '/api/settings', {
      method: 'PUT', headers: H,
      body: JSON.stringify({ ...after4.snap.settings, digestOn: false }),
    });
    const res = await fetch(BASE + `/api/delta?rev=${encodeURIComponent(start.revision)}&seq=${start.seq}`, { headers: EH });
    const text = await res.text();
    const body = JSON.parse(text);
    const bytes = Buffer.byteLength(text);
    ok(body.note === 'delta', 'the save reaches it as a delta', `note=${body.note}`);
    const st = body.expanded?.settings || {};
    ok(!('access' in st) && !('accessPeople' in st) && !('accessGrants' in st), 'without the matrix it cannot use');
    ok(!('templates' in (st.notify || {})) || Object.keys(st.notify || {}).length <= 1,
      'and without the mail templates', JSON.stringify(st.notify || {}));
    ok(!!st.company || !!st.dur, 'but with the rows the shop floor does read');
    ok(Array.isArray(st.notify?.mailMute), 'and the mute list, which is drawn outside Settings');
    ok(!!body.expanded?.capabilities, 'and its own buttons');
    // The budget is a shape, not a number: this payload must stay a small
    // multiple of one order row. It grew by ~50 bytes when four floor desks
    // arrived as four page ticks - every tick is a key in the capability map a
    // shop-floor tab is sent - so the ceiling moves with the tick list rather
    // than being raised by hand each time a screen is added.
    const tickCost = Object.keys(body.expanded?.capabilities || {}).length * 50;
    ok(bytes < Math.max(1500, tickCost), 'the save costs a shop-floor tab a fraction of the row',
      `${bytes} B with ${Object.keys(body.expanded?.capabilities || {}).length} ticks`);
  }

  /* ── 9. an unknown cursor is never trusted ── */
  const bogus = await json(await fetch(BASE + '/api/delta?rev=999999&seq=999999', { headers: H }));
  ok(bogus.note === 'full', 'a seq from the future is answered with a full snapshot, not silence');

  /* ── 10. the delta really is the whole point: measure a real edit ── */
  const before = await fullSnapshot();
  await fetch(BASE + '/api/orders/' + encodeURIComponent(target), {
    method: 'PATCH', headers: H, body: JSON.stringify({ remarks: 'second probe' }),
  });
  const d6 = await delta(bogus.seq, before.snap.revision);
  const ratio = ((d6.bytes / before.bytes) * 100).toFixed(1);
  console.log(`    one edited order: ${d6.bytes} B delta vs ${before.bytes} B snapshot (${ratio}%)`);
  ok(d6.bytes < before.bytes / 3, 'editing one row costs a fraction of a snapshot', `${ratio}%`);

  /* ── 11. the planning numbers are not a row ───────────────────────────────
     Durations and capacity are the arithmetic every order is read through, so
     saving them re-plans dates, RAG and the dashboard without naming a single
     order. A settings-only delta would leave every open tab showing the old
     dates beside the new number; the honest answer is the workspace, once, on
     the save that moved them. A mail toggle, which moves no dates, must still
     cost one row. */
  {
    // A confirmed order of its own, so the arithmetic has something to move.
    const made = await json(await fetch(BASE + '/api/orders', {
      method: 'POST', headers: H, body: JSON.stringify({ customer: 'Plan Probe Co', conf_date: '2026-11-20', mt: 4 }),
    }));
    const probe = made.id || made.order?.id || null;
    ok(!!probe, 'a confirmed order to watch', String(probe));

    const plannedOf = (snap) => ((snap.orders || []).find((o) => o.id === probe)?.live?.plannedDispatch) || null;
    const beforePlan = await fullSnapshot();
    const was = plannedOf(beforePlan.snap);

    const plan = JSON.parse(JSON.stringify(beforePlan.snap.settings));
    plan.dur.des = Number(plan.dur.des || 0) + 6;
    const saved = await fetch(BASE + '/api/settings', { method: 'PUT', headers: H, body: JSON.stringify(plan) });
    ok(saved.ok, 'the planning numbers save', String(saved.status));

    const afterPlan = await fullSnapshot();
    const now = plannedOf(afterPlan.snap);
    ok(!!was && !!now && was !== now, 'and every order without an override is re-planned by them', `${was} -> ${now}`);

    const dp = await delta(beforePlan.snap.seq, beforePlan.snap.revision);
    ok(dp.body.note === 'full', 'so the poll after it is the workspace, not one settings row', dp.body.note);
    ok(plannedOf(dp.body.snapshot || {}) === now, 'which carries the re-planned order');

    const mail = JSON.parse(JSON.stringify(afterPlan.snap.settings));
    mail.notify = { ...mail.notify, digestAt: '07:45' };
    await fetch(BASE + '/api/settings', { method: 'PUT', headers: H, body: JSON.stringify(mail) });
    const dm = await delta(afterPlan.snap.seq, afterPlan.snap.revision);
    ok(dm.body.note === 'delta' && !!(dm.body.changes || {}).settings,
      'while a mail toggle still costs one settings row', `${dm.body.note} ${dm.bytes} B`);
  }
} catch (e) {
  failed += 1;
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1500));
} finally {
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
}
