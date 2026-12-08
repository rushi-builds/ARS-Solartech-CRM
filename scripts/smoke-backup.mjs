#!/usr/bin/env node
/**
 * The workspace in one file.
 *
 * "Export orders CSV" writes two tables out of thirty: it was a report, not a
 * backup, and a restore from it loses every note, stage date, invoice line and
 * customer record. So the test here is not "the route answers" - it is that the
 * bytes that come back are a real archive, that they contain the order that was
 * just created, and that they contain nothing that would hurt if the file were
 * copied to a pen drive: no password hash, no photograph.
 *
 * The reader below is store-only on purpose: it parses what the Worker wrote
 * (local headers, no compression) so a mistake in the hand-written ZIP format
 * shows up here rather than in somebody's file manager months later.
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

const PORT = 8823;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-backup-'));
const CONFIG = join(state, 'wrangler.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-backup-smoke';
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
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
  return { status: res.status, json, bytes: buf, headers: res.headers, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const JSONH = { 'content-type': 'application/json' };

/** Every entry of a store-only zip, by name. Deliberately dumb. */
function unzipStore(buf) {
  const out = {};
  let at = 0;
  while (at + 30 <= buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const crc = buf.readUInt32LE(at + 14);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extraLen = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const bodyAt = at + 30 + nameLen + extraLen;
    out[name] = { body: buf.subarray(bodyAt, bodyAt + size), crc };
    at = bodyAt + size;
  }
  return out;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const owner = cookieOf(setup.setCookie);
  const post = (p, b, ck = owner) => api(p, { method: 'POST', headers: JSONH, body: JSON.stringify(b) }, ck);

  const mkUser = async (name, email, role, dept) => (await post('/api/users', {
    name, role, dept, email, password: 'Passw0rd!aa', confirm: 'OwnerPass123!',
  })).json?.user;
  await mkUser('Vic Viewer', 'vic@ars.test', 'viewer', 'Management');

  // A backup is the audit trail in a box, and the trail is the Admin login's
  // screen now. The shop's owner is given it from Access control, by an admin.
  await mkUser('Rita Admin', 'rita@ars.test', 'admin', 'Management');
  const ownerSub = (await api('/api/bootstrap', {}, owner)).json.me.sub;
  const ac = cookieOf((await api('/api/auth/login', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ email: 'rita@ars.test', password: 'Passw0rd!aa' }) })).setCookie);
  const bootA = (await api('/api/bootstrap', {}, ac)).json;
  await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify({
    ...bootA.settings,
    accessPeople: { ...(bootA.settings.accessPeople || {}),
      [ownerSub]: [...new Set([...(bootA.settings.access.owner || []), 'page_activity'])] },
  }) }, ac);

  const order = await post('/api/orders', { customer: 'Backup Solar', mt: 4, kwp: 80, rate: 90000, gst: 18,
    conf_date: '2026-11-01', due_date: '2026-12-01', sales_owner: 'Owner' });
  ok(order.status === 200 && !!order.json?.id, 'there is an order to find again later', order.json?.id || '');

  console.log('\nwhat comes back is an archive, not a promise');
  const zip = await api('/api/backup', {}, owner);
  ok(zip.status === 200, 'the owner can take a backup', String(zip.status));
  ok(/application\/zip/.test(zip.headers.get('content-type') || ''),
    'it is served as a zip', zip.headers.get('content-type') || '');
  ok(/attachment; filename="ars-backup-\d{4}-\d{2}-\d{2}\.zip"/.test(zip.headers.get('content-disposition') || ''),
    'with today in the filename', zip.headers.get('content-disposition') || '');
  ok(zip.bytes[0] === 0x50 && zip.bytes[1] === 0x4b, 'and it starts with a real zip signature');

  const files = unzipStore(zip.bytes);
  const names = Object.keys(files);
  ok(names.includes('README.txt') && names.includes('data.json'),
    'it opens: a README and the data itself', names.join(' | '));
  ok(['orders.csv', 'customers.csv', 'dispatches.csv', 'activity.csv', 'users.csv'].every((n) => names.includes(n)),
    'and a CSV for each of the five lists somebody opens in Excel', names.join(' | '));
  ok(names.every((n) => crc32(files[n].body) === files[n].crc),
    'every entry passes its own checksum - the archive is not corrupt');

  console.log('\nthe rows are really in it');
  const data = JSON.parse(files['data.json'].body.toString('utf8'));
  ok(Object.keys(data.tables || {}).length >= 20,
    'every table is there, not just the order book', String(Object.keys(data.tables || {}).length));
  const found = (data.tables.orders || []).find((o) => o.id === order.json?.id);
  ok(!!found && found.customer === 'Backup Solar', 'the order created a moment ago is in it',
    found ? `${found.id} ${found.customer}` : 'missing');
  ok(found && Number(found.rate) === 90000 && Number(found.gst) === 18,
    'with its own price, because a restore needs the money too');
  ok(/Backup Solar/.test(files['orders.csv'].body.toString('utf8')),
    'and the CSV says the same thing');

  console.log('\nand nothing in it would hurt if it were copied');
  const users = data.tables.users || [];
  ok(users.length >= 2 && users.every((u) => !('pass_hash' in u)),
    'no password hash travels - a backup is a file that gets left in drawers');
  ok(users.every((u) => !('photo' in u)), 'and no profile photograph either');
  const raw = files['data.json'].body.toString('utf8');
  ok(!/pass_hash|pbkdf2|scrypt/i.test(raw), 'nor the word itself anywhere in the file');
  ok(/passwords \(accounts are given a new one/.test(files['README.txt'].body.toString('utf8')),
    'the README says plainly what is not in the box');
  ok(/attachments/.test(files['README.txt'].body.toString('utf8')),
    'and where the drawings and photos are instead');

  console.log('\nthe manifest, so the box can be checked');
  const viewer = cookieOf((await api('/api/auth/login', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ email: 'vic@ars.test', password: 'Passw0rd!aa' }) }, '')).setCookie);
  const asViewer = await api('/api/backup', {}, viewer);
  ok(asViewer.status === 403, 'a viewer cannot download the whole company', String(asViewer.status));
  const anon = await api('/api/backup', {});
  ok(anon.status === 401, 'and a signed-out browser gets nothing', String(anon.status));

  console.log('\nand the box can be held against the workspace');
  ok(names.includes('manifest.json'), 'the zip carries a manifest', names.join(' | '));
  const manifest = JSON.parse(files['manifest.json'].body.toString('utf8'));
  ok(manifest.app === 'ARS Solartech' && manifest.format === 1, 'it says what took it and in what shape');
  ok(typeof manifest.taken_at === 'string' && !!manifest.taken_by?.sub, 'and who took it, and when');
  ok(Number(manifest.schema_version) > 0, 'and the schema it was taken from', String(manifest.schema_version));
  ok(Number(manifest.tables?.orders) === (data.tables.orders || []).length,
    'its counts are the counts in data.json', `${manifest.tables?.orders} vs ${(data.tables.orders || []).length}`);
  ok(manifest.files.every((f) => /^[0-9a-f]{64}$/.test(String(f.sha256))),
    'every file in it has a sha256 a restore can hold against', `${manifest.files.length} files`);
  ok(manifest.files.every((f) => Number(f.bytes) === files[f.name]?.body.length),
    'and a byte count that matches the bytes actually in the archive');
  ok(!manifest.files.some((f) => f.name === 'manifest.json'),
    'the manifest does not pretend to hold its own hash');

  const verify = (m) => api('/api/backup/verify', { method: 'POST', headers: JSONH, body: JSON.stringify({ manifest: m }) }, owner);
  // Taken and checked back to back, because a workspace that has signed somebody
  // in since the backup is honestly different from it - that is the next check.
  const freshZip = await api('/api/backup', {}, owner);
  const freshFiles = unzipStore(freshZip.bytes);
  const freshManifest = JSON.parse(freshFiles['manifest.json'].body.toString('utf8'));
  const okCheck = await verify(freshManifest);
  ok(okCheck.status === 200 && okCheck.json?.ok === true, 'an untouched workspace matches its own backup',
    `HTTP ${okCheck.status} differ=${JSON.stringify(okCheck.json?.differ || [])}`);
  ok(Array.isArray(okCheck.json?.tables) && okCheck.json.tables.length >= 20,
    'and it says so table by table', String(okCheck.json?.tables?.length));
  ok(/Counts only/.test(okCheck.json?.note || ''), 'while saying plainly what it did not compare');

  // One more row after the backup was taken: the check must notice, and name it.
  await post('/api/orders', { customer: 'Added Later', mt: 2, kwp: 40 });
  const drifted = await verify(freshManifest);
  ok(drifted.status === 200 && drifted.json?.ok === false, 'a row added afterwards is caught',
    `ok=${drifted.json?.ok}`);
  ok((drifted.json?.differ || []).includes('orders'), 'and named', JSON.stringify(drifted.json?.differ));
  const ordersRow = (drifted.json?.tables || []).find((r) => r.table === 'orders') || {};
  ok(Number(ordersRow.live) === Number(ordersRow.backup) + 1, 'with both numbers, so nobody has to guess',
    `${ordersRow.backup} -> ${ordersRow.live}`);

  const junk = await post('/api/backup/verify', { manifest: { hello: 'world' } });
  ok(junk.status === 400 && junk.json?.error === 'bad_manifest', 'a file that is not a manifest is refused with a way out',
    junk.json?.message || '');
  const asViewerCheck = await api('/api/backup/verify', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ manifest }) }, viewer);
  ok(asViewerCheck.status === 403, 'and a viewer may not compare the whole company either', String(asViewerCheck.status));

  console.log('\nthe download is on the record');
  const act = await api('/api/activity?limit=50', {}, owner);
  const events = act.json?.activity || [];
  ok(events.some((e) => e.action === 'backup'), 'Activity says who took the backup, and when',
    events.slice(0, 2).map((e) => e.action).join(','));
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
