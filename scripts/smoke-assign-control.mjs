/**
 * Assign control: the override tick on the Orders page of Access Control.
 *
 * The floor ticks (`assign_purchase` and friends) let a team lead move work
 * inside one department. Assign control sits above them: whoever holds it may
 * assign on any step from the tracker, whatever department the step belongs
 * to. The picker still offers only the step's own department, whoever picks.
 *
 * Proven against a real Worker and a real D1:
 *
 *  1. Without the tick, a Purchase TL with `assign_purchase` assigns inside
 *     Purchase fine, but a Design name on Material is refused (`wrong_dept`),
 *     and Design itself answers 403 - the floor rules are untouched.
 *  2. With the tick granted per person, the same TL puts the Design name on
 *     Material and a Purchase name on Design: both 200, both visible on the
 *     order. The tick arrives in her capability map.
 *  3. A second TL with only the floor tick is still refused cross-department
 *     after the grant - the override is per person, not a blanket loosening.
 *  4. The tracker side ships with it: `stageAssignRight` honours the tick on
 *     every step, while the picker list stays the step's own department.
 *  5. The sales hand-over is stamped with the order's sales owner, not the
 *     typist, and "With whom" names the current holder - the people on the
 *     step, or the pool holding an unclaimed one.
 *
 * Throwaway database, its own port, and the process tree stopped at the end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8851;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-assign-control');

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => {
  failed++;
  console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`);
};
const check = (cond, label, detail) => (cond ? ok(label, detail) : bad(label, detail));

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return res;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/** Windows keeps a handle on a workerd directory for a moment after the kill. */
function cleanDir(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      return;
    } catch {
      spawnSync(NODE, ['-e', 'setTimeout(() => {}, 300)'], { stdio: 'ignore' });
    }
  }
}

const jars = new Map();
function api(who) {
  return async (method, path, body) => {
    const cookie = jars.get(who) || '';
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    if (setCookie.length) jars.set(who, setCookie.map((c) => c.split(';')[0]).join('; '));
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* empty body */
    }
    return { status: res.status, json };
  };
}
const signIn = (who, email, password) => api(who)('POST', '/api/auth/login', { email, password });
const state = async (who = 'owner') => (await api(who)('GET', '/api/bootstrap')).json;
const orderFrom = (snap, id) => (snap.orders || []).find((o) => o.id === id) || {};
const teamOn = (order, stage) => (((order.asg || {})[stage] || {}).all || []).map((p) => p.name || p.sub);
const assign = (who, orderId, stage, subs) =>
  api(who)('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${encodeURIComponent(stage)}/assign`, { subs });

/** Grant per-person ticks the way the Access screen saves them: the whole settings object, round-tripped. */
async function grantPeople(entries) {
  const snap = await state();
  const settings = { ...snap.settings, accessPeople: { ...(snap.settings.accessPeople || {}), ...entries } };
  const res = await api('admin')('PUT', '/api/settings', settings);
  check(res.status === 200, 'the admin saves the access matrix', `HTTP ${res.status} ${String(res.json.message || '').slice(0, 60)}`);
}

let server = null;
try {
  cleanDir(PERSIST);
  server = spawn(
    NODE,
    [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST],
    { cwd: ROOT, stdio: 'ignore', detached: !WIN },
  );
  await waitForServer();

  const owner = api('owner');
  const setup = await owner('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

  const mk = (email, name, dept, role = 'editor') => owner('POST', '/api/users', {
    email, password: 'TestPass123!', name, role, dept,
    // Promoting an account to Admin/Owner asks the caller to re-type their
    // own password (confirmPromotion); the owner here typed it at setup.
    ...(role === 'admin' || role === 'owner' ? { confirm: 'TestPass123!' } : {}),
  });
  const tinaMade = await mk('tina@test.local', 'Tina', 'Purchase');
  const prakashMade = await mk('prakash@test.local', 'Prakash', 'Purchase');
  const nehaMade = await mk('neha@test.local', 'Neha', 'Design');
  const sagarMade = await mk('sagar@test.local', 'Sagar', 'Purchase');
  // Access control belongs to the Admin login by design (canEditAccess):
  // the owner follows the stored matrix like everybody else.
  const adminMade = await mk('admin@test.local', 'Admin', 'Management', 'admin');
  check(adminMade.status === 200, 'an Admin login exists to save the matrix', `HTTP ${adminMade.status}`);
  check((await signIn('admin', 'admin@test.local', 'TestPass123!')).status === 200, 'the Admin signs in');
  check(tinaMade.status === 200 && prakashMade.status === 200 && nehaMade.status === 200 && sagarMade.status === 200,
    'two Purchase TLs, a designer and a purchase hand exist', `${tinaMade.status}/${prakashMade.status}/${nehaMade.status}/${sagarMade.status}`);

  const people = (await state()).users || [];
  const sub = (email) => people.find((u) => u.email === email)?.sub || '';
  const tinaSub = sub('tina@test.local');
  const prakashSub = sub('prakash@test.local');
  const nehaSub = sub('neha@test.local');
  const sagarSub = sub('sagar@test.local');
  check(Boolean(tinaSub && prakashSub && nehaSub && sagarSub), 'their ids are known',
    `${tinaSub.slice(0, 4)}/${prakashSub.slice(0, 4)}/${nehaSub.slice(0, 4)}/${sagarSub.slice(0, 4)}`);

  const created = await owner('POST', '/api/orders', {
    customer: 'Override Co',
    conf_date: '2026-12-01',
    mt: 3,
    design_ready: 'no',
    designers: [nehaSub],
  });
  const orderId = created.json.id;
  check(created.status === 200 && Boolean(orderId), 'the order exists', orderId || `HTTP ${created.status}`);

  // Both TLs start with the Purchase floor tick only - no override anywhere.
  await grantPeople({
    [tinaSub]: ['assign_purchase', 'page_orders', 'page_purchase'],
    [prakashSub]: ['assign_purchase', 'page_orders', 'page_purchase'],
  });
  check((await signIn('tina', 'tina@test.local', 'TestPass123!')).status === 200, 'Tina signs in');
  check((await signIn('prakash', 'prakash@test.local', 'TestPass123!')).status === 200, 'Prakash signs in');
  check(!(await state('tina')).capabilities?.assign_control, 'and Tina does not hold Assign control yet');

  console.log('before the override: the floor rule is the whole rule');
  const inside = await assign('tina', orderId, 'mat', [sagarSub]);
  check(inside.status === 200, 'Tina puts Sagar (Purchase) on Material', `HTTP ${inside.status}`);
  const crossMat = await assign('tina', orderId, 'mat', [nehaSub]);
  check(crossMat.status === 400 && crossMat.json.error === 'wrong_dept',
    'but a Design name on Material is refused', `HTTP ${crossMat.status} ${crossMat.json.error || ''}`);
  const crossDes = await assign('tina', orderId, 'des', [sagarSub]);
  check(crossDes.status === 403, 'and Design itself is shut to her', `HTTP ${crossDes.status}`);

  console.log('grant Assign control to Tina alone');
  await grantPeople({ [tinaSub]: ['assign_purchase', 'page_orders', 'page_purchase', 'assign_control'] });
  const tinaCaps = (await state('tina')).capabilities || {};
  check(tinaCaps.assign_control === true, 'her capability map now carries the tick');

  const overrideMat = await assign('tina', orderId, 'mat', [nehaSub]);
  check(overrideMat.status === 200, 'she puts Neha (Design) on Material anyway', `HTTP ${overrideMat.status} ${String(overrideMat.json.message || '').slice(0, 60)}`);
  check(teamOn(orderFrom(await state(), orderId), 'mat').includes('Neha'), 'and Neha is on the Material step', teamOn(orderFrom(await state(), orderId), 'mat').join(', '));

  const overrideDes = await assign('tina', orderId, 'des', [sagarSub]);
  check(overrideDes.status === 200, 'she puts Sagar (Purchase) on Design too', `HTTP ${overrideDes.status} ${String(overrideDes.json.message || '').slice(0, 60)}`);
  const desTeam = teamOn(orderFrom(await state(), orderId), 'des');
  check(desTeam.includes('Sagar'), 'and Sagar sits on the Design step beside the intake designer', desTeam.join(', '));
  const headAfter = orderFrom(await state(), orderId).live?.head || '';
  check(/Sagar/.test(headAfter), 'and With whom now names the person on the current step', headAfter);

  console.log('the other TL is unchanged: the override is per person');
  const prakashCross = await assign('prakash', orderId, 'mat', [nehaSub]);
  check(prakashCross.status === 400 && prakashCross.json.error === 'wrong_dept',
    'Prakash is still refused the cross-floor name', `HTTP ${prakashCross.status} ${prakashCross.json.error || ''}`);
  const prakashInside = await assign('prakash', orderId, 'mat', [sagarSub]);
  check(prakashInside.status === 200, 'while his own floor still works', `HTTP ${prakashInside.status}`);

  console.log('the sales step carries the sales owner, whoever typed it in');
  const salesMade = await owner('POST', '/api/orders', {
    customer: 'Sales Stamp Co', conf_date: '2026-12-01', mt: 2, design_ready: 'no', sales_owner: 'Tina',
  });
  const salesOrder = orderFrom(await state(), salesMade.json.id);
  check(salesOrder?.verif?.sal?.name === 'Tina', 'Sales is credited to Tina though the owner raised the order', JSON.stringify(salesOrder?.verif?.sal || null));
  check(salesOrder?.verif?.sal?.sub === tinaSub, 'and the credit is her account, not the typist\u2019s', JSON.stringify(salesOrder?.verif?.sal || null));
  check(salesOrder?.live?.head === 'Design team', 'and With whom names the pool holding the unclaimed design step', salesOrder?.live?.head);
  const aprMade = await owner('POST', '/api/orders', {
    customer: 'Approval Pool Co', conf_date: '2026-12-01', mt: 2, design_ready: 'no', designers: [nehaSub],
  });
  const desDone = await owner('POST', `/api/orders/${encodeURIComponent(aprMade.json.id)}/stages/des`, { date: '2026-12-10' });
  check(desDone.status === 200, 'the drawing is finished and goes to approval', `HTTP ${desDone.status} ${String(desDone.json.message || '').slice(0, 60)}`);
  const aprOrder = orderFrom(await state(), aprMade.json.id);
  check(aprOrder.live?.head === 'Design TL', 'and Drawing Approval names the TL pool while it waits', aprOrder.live?.head);
  const aprAssign = await assign('owner', aprMade.json.id, 'apr', [nehaSub]);
  check(aprAssign.status === 200, 'a name can still be put on Drawing Approval itself', `HTTP ${aprAssign.status}`);
  const aprOrder2 = orderFrom(await state(), aprMade.json.id);
  check(aprOrder2.live?.head === 'Design TL', 'and With whom still reads the TL pool, not the name put on it', aprOrder2.live?.head);

  console.log('the tracker ships with the tick');
  const appJs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  check(appJs.includes("if (cap('assign_control')) return true;"), 'stageAssignRight honours the override on every step');
  check(!appJs.includes("? (S.d.users || []).filter"), 'the picker list does not widen to the whole office for its holder');
  check(appJs.includes('const list = team;'), 'and the picker is fed the step department team');
  check(appJs.includes("stagePickHtml(o, m, stageTeam(m), asg, 'Assign to')"), 'and the order tracker draws that picker in Assigned To');
  check(appJs.includes("['assign_control', 'Assign control']"), 'the Access screen labels the tick');
  const planSrc = readFileSync(join(ROOT, 'src', 'plan.ts'), 'utf8');
  check(planSrc.includes("'assign_control'") && planSrc.includes("'hold', 'assign_control', 'approve'"),
    'the tick is drawn under Orders in Access Control');
} catch (e) {
  bad('smoke crashed', e.stack || String(e));
} finally {
  stopTree(server);
  cleanDir(PERSIST);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
