/**
 * What the Access card saves has to still be there tomorrow.
 *
 * Three things went missing between the card and the database, and each of them
 * looked like a bug in the screen because that is where it showed up:
 *
 *   · the Workspace door - a tick the Worker dropped on every save, so it came
 *     back unticked;
 *   · the page an invented access was added on - dropped too, so every custom
 *     point fell back to Workspace;
 *   · nothing else, as it turned out: sign-in and the invented keys themselves
 *     were always stored, which is why they could be given and never found.
 *
 * This file asks a real Worker, through the same routes the card uses, and reads
 * the answer back through /api/bootstrap - the only proof that survives a
 * reload.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

const PORT = 8849;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-saved-'));
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));
const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'),
  'dev', '--config', join(state, 'w.jsonc'), '--persist-to', join(state, 's'),
  '--port', String(PORT), '--ip', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (x) => { log += x; });
worker.stderr.on('data', (x) => { log += x; });
const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
};

let up = false;
for (let i = 0; i < 120; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) {
  console.log(log.slice(-800));
  process.exit(1);
}

const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const oc = cookieOf(await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
  body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
    role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
  body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));
const ravi = (await (await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
  body: JSON.stringify({ name: 'Ravi', email: 'ravi@ars.test', password: 'EditorPass123!',
    role: 'editor', dept: 'Design' }) })).json()).user;

const boot = async (cookie = ac) => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie } })).json());
// The card's own save body: the whole record plus the five lists it edits.
const save = async (patch) => {
  const cur = (await boot()).settings;
  const body = { ...cur, ...patch };
  const res = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
    body: JSON.stringify(body) });
  return res.status;
};

console.log('\nan access invented on a page belongs to that page');
{
  const status = await save({
    accessCustom: [
      { key: 'store_entry', label: 'Store entry', page: 'page_purchase' },
      { key: 'login', label: 'Login' },
    ],
    accessPeople: { [ravi.sub]: ['page_orders', 'order', 'page_purchase', 'store_entry', 'login'] },
  });
  ok(status === 200, 'the save goes through', String(status));
  const after = await boot();
  const custom = after.settings.accessCustom || [];
  ok(custom.some((d) => d.key === 'store_entry' && d.page === 'page_purchase'),
    'and the page it was added on comes back with it', JSON.stringify(custom));
  ok(custom.some((d) => d.key === 'login' && !d.page), 'while an access added on Workspace has no page');
  const mine = after.settings.accessPeople[ravi.sub] || [];
  ok(mine.includes('store_entry') && mine.includes('login'),
    'both invented keys stay ticked for the person', JSON.stringify(mine));
  ok(after.capabilities.store_entry === true && after.capabilities.login === true,
    'and the Worker answers them in the capabilities map');
}

console.log('\na page key that is not a screen is never stored');
{
  // The card used to draw "Open Workspace"; the Worker dropped it on every save,
  // which is the tick that came back unticked. The card does not draw it now, and
  // an old tab that still sends it cannot put it back.
  const status = await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order', 'page_workspace'] } });
  ok(status === 200, 'a save carrying the old Workspace key is accepted', String(status));
  const mine = (await boot()).settings.accessPeople[ravi.sub] || [];
  ok(!mine.includes('page_workspace'), 'and the key is dropped, as it always was', JSON.stringify(mine));
  ok(mine.includes('page_orders'), 'the real pages around it are kept', JSON.stringify(mine));
}

console.log('\nsign-in is the door, and it is enforced');
{
  // Ticked, he gets in. Unticked, the door itself refuses him. The previous
  // section left him without the key on purpose, so it is given first.
  await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order', 'login'] } });
  const ticked = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'ravi@ars.test', password: 'EditorPass123!' }) }));
  ok(!!ticked, 'with Sign in ticked, he signs in');
  await save({ accessPeople: { [ravi.sub]: ['page_orders', 'order'] } });
  const refused = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'ravi@ars.test', password: 'EditorPass123!' }) });
  ok(refused.status === 401 || refused.status === 403,
    'untick it and the sign-in screen refuses him', String(refused.status));
  // And the door is not a trap: the admin who can give it always gets in.
  const adminAgain = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) });
  ok(adminAgain.status === 200, 'while the account that hands out access is never locked out', String(adminAgain.status));
}

console.log('\na department rule can carry an invented access too');
{
  await save({
    accessCustom: [{ key: 'store_entry', label: 'Store entry', page: 'page_purchase' }],
    accessDept: { Design: ['page_design', 'des', 'apr', 'store_entry'] },
    accessPeople: {},
  });
  const after = await boot();
  ok((after.settings.accessDept.Design || []).includes('store_entry'),
    'the floor keeps the invented key', JSON.stringify(after.settings.accessDept.Design));
}

stop();
console.log(`\n${fails ? fails + ' check(s) failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
