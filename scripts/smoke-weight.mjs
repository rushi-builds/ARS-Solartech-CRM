#!/usr/bin/env node
/**
 * What a page load costs.
 *
 * "Fast" is not a feeling in this app, it is a number: one snapshot, one delta
 * per change, and a reload that costs a delta rather than the workspace. This
 * file stands up a real Worker with a real-sized order book and measures it, so
 * a change that quietly doubles the payload fails here instead of being felt on
 * a 4G phone in a plant.
 *
 * Two rules it holds the code to:
 *
 *   · **A reload is not a re-download.** The snapshot is painted from
 *     sessionStorage however old it is (up to a day) and the tab then asks "what
 *     changed?" - never the full snapshot first. The five-minute rule meant a
 *     reload an hour later paid for every row to learn that two had moved.
 *   · **The wire carries only what the screen draws.** Two derived fields live in
 *     `live` for the server's own sentences (mail, the assistant) and the audit
 *     trail is the Activity screen's own business; none of them belongs in the
 *     payload every tab parses on every load.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const PORT = 8835;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-weight-'));
const CONFIG = join(state, 'w.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-weight-smoke';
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
  const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) }, owner);

  const N = 120;
  for (let i = 0; i < N; i += 1) {
    const o = await post('/api/orders', { customer: `Customer ${i % 25} Solar Pvt Ltd`,
      project: `Rooftop ${i} kWp structure`, mt: 5 + (i % 12), kwp: 100 + i, rate: 90000 + i, gst: 18,
      conf_date: '2026-10-01', due_date: '2026-11-30', sales_owner: 'Owner',
      remarks: 'Site access from the north gate, crane booked for the 14th.' });
    const id = o.json?.id;
    if (id && i % 2 === 0) {
      await post('/api/dispatches', { order_id: id, batch: 'B1', qty: 2, adate: '2026-11-05', invoice: `INV-${i}` });
    }
    if (id && i % 5 === 0) await post(`/api/orders/${id}/notes`, { body: 'Called the customer about the delay.' });
  }
  ok(true, `${N} orders, ${Math.floor(N / 2)} lorries and ${Math.floor(N / 5)} notes to measure against`);

  console.log('\none snapshot, and only what the screen draws');
  const boot = await api('/api/bootstrap', {}, owner);
  const snap = boot.json || {};
  ok(boot.status === 200 && (snap.orders || []).length === N, 'the snapshot carries every order',
    `${(snap.orders || []).length} of ${N}`);
  const perOrder = boot.bytes / Math.max(1, (snap.orders || []).length);
  // The ceiling moved with the stage team: every stage row now carries the whole
  // team assigned to it (`assigned_list`), which is a few hundred bytes per
  // order and the point of the feature - one row per person per stage is what
  // lets two or three people work a step. Still under 2 KB an order, and the
  // whole load is checked separately below.
  // The ceiling moved once more for the sales dashboard: every order now carries
  // `owner_sub`, the account that brought it, so the per-person charts do not
  // have to re-resolve a typed name on every read. That is one UUID per order -
  // about 40 bytes - and it is the difference between a chart that is right and
  // one that quietly credits the wrong person. Still under the 2 KB the comment
  // above promises, and the whole load is checked separately below.
  // A few bytes more for the With-whom pool label ("Design team", "Design TL",
  // "<dept> team") that replaced empty names on unclaimed steps: about a dozen
  // bytes an order to say who an unclaimed step is actually waiting on.
  ok(perOrder <= 1900, 'at a sane number of bytes per order',
    `${Math.round(perOrder)} B/order, ${(boot.bytes / 1024).toFixed(0)} KB total`);
  ok(boot.bytes <= 260 * 1024, 'and the whole load stays under 260 KB at this size',
    `${(boot.bytes / 1024).toFixed(0)} KB`);
  ok(boot.ms <= 3000, 'built in well under three seconds on one machine', `${boot.ms} ms`);

  const one = (snap.orders || [])[0] || {};
  const live = one.live || {};
  ok(!('stageDue' in live) && !('ragLabel' in live),
    'the two fields only the server’s own sentences use are not shipped', Object.keys(live).join(','));
  ok(!!live.stage && !!live.rag && !!live.plan, 'and everything the screen does read is still there');
  ok(Array.isArray(snap.activity) && snap.activity.length === 0,
    'the audit trail is not in the payload - the Activity screen fetches its own',
    `activity: ${(snap.activity || []).length} rows`);

  console.log('\na poll that has nothing to report costs nothing');
  const quiet = await api(`/api/delta?rev=${encodeURIComponent(snap.revision)}&seq=${snap.seq}`, {}, owner);
  ok(quiet.status === 200 && quiet.bytes < 2048, 'an empty delta is a couple of hundred bytes',
    `${quiet.bytes} B, ${quiet.ms} ms`);

  console.log('\none change, one row');
  const made = await post('/api/orders', { customer: 'Late Arrival Solar', mt: 2, kwp: 20,
    conf_date: '2026-11-01', due_date: '2026-12-01' });
  const moved = await api(`/api/delta?rev=${encodeURIComponent(snap.revision)}&seq=${snap.seq}`, {}, owner);
  ok(moved.status === 200 && moved.bytes < 24 * 1024, 'a single new order is tens of kilobytes at most, not a snapshot',
    `${moved.bytes} B`);
  const touched = JSON.stringify(moved.json?.expanded || {});
  ok(touched.includes(made.json?.id || 'never'),
    'and the payload names the order that moved, not the whole book',
    `key(s): ${Object.keys(moved.json?.expanded || {}).join(',')}`);

  console.log('\na reload paints what it already has, then asks what changed');
  {
    const app = readFileSync('public/app.js', 'utf8');
    // The cache key the app actually reads, so a version bump in app.js can
    // never leave this test seeding a key nobody looks at.
    const cacheKey = (/const CACHE_KEY = '([^']+)'/.exec(app) || [])[1];
    if (!cacheKey) throw new Error('public/app.js does not declare CACHE_KEY');
    const bootSrc = app.slice(app.indexOf('async function boot()'), app.indexOf('async function boot()') + 1600);
    ok(/paint|render\(\)/.test(bootSrc), 'boot paints from the cache it already holds');
    ok(/syncPull\(\)/.test(bootSrc) && !/CACHE_TTL/.test(app),
      'then pulls a delta - and the five-minute rule that skipped it is gone',
      (bootSrc.match(/CACHE_MAX_AGE[^\n]*/) || [''])[0]);

    const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
      url: 'https://crm.test/#/orders', runScripts: 'dangerously', pretendToBeVisual: true,
    });
    const { window } = dom;
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
    window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
    const snapFor = (name) => ({
      me: { sub: 'u1', name, role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 },
      today: '2026-11-21', revision: 'r-old', seq: 9,
      settings: { dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
        access: {}, accessPeople: {}, accessDept: {}, accessCustom: [], accessVersion: 2 },
      capabilities: { order: true }, orders: [], stages: [], dispatches: [], users: [], stakeholders: [],
      deptPeople: [], notifications: [], alerts: [], accessRequests: [], workload: [], escalations: [],
      dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
      activity: [], meta: { stages: [], depts: [], roles: [], channels: {} }, unreadAlerts: 0,
    });
    // Three hours old: under the old rule this asked for the whole snapshot.
    window.sessionStorage.setItem(cacheKey, JSON.stringify({
      at: Date.now() - 3 * 60 * 60_000, snap: snapFor('Cached Owner'), rev: 'r-old', seq: 9,
    }));
    const asked = [];
    window.fetch = async (url, opts = {}) => {
      asked.push(String(url));
      const body = String(url).includes('/api/delta')
        ? { note: 'delta', revision: 'r-new', seq: 10, changes: {}, expanded: {} }
        : snapFor('Fresh Owner');
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
    };
    const script = window.document.createElement('script');
    script.textContent = app;
    window.document.body.appendChild(script);
    await new Promise((r) => setTimeout(r, 250));
    const bootHits = asked.filter((u) => u.includes('/api/bootstrap')).length;
    const deltaHits = asked.filter((u) => u.includes('/api/delta')).length;
    ok(bootHits === 0, 'a three-hour-old tab does not download the workspace again',
      `bootstrap calls: ${bootHits}`);
    ok(deltaHits >= 1, 'it asks the one cheap question instead', `delta calls: ${deltaHits}`);
    ok(/Cached Owner/.test(window.document.body.textContent || ''),
      'and the screen was painted from the cache before any answer arrived');
    process.exitCode = fails.length ? 1 : 0;
    window.close();
  }
} catch (e) {
  console.log('  FAIL threw - ' + (e && (e.stack || e.message)));
  fails.push('threw');
  console.log(log.slice(-1200));
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
