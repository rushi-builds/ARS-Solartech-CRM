/**
 * Ticking a step hands the order on, and the next department hears about it.
 *
 * The bell used to learn about a stage only once it was late - which is the
 * moment it is too late to act. A handoff is the opposite fact: "Design is
 * next" the minute Sales handover is ticked, so the person who owns that step
 * starts the day knowing. Four rules, proven against a real Worker and a real
 * D1:
 *
 *  1. The next department's people get one alert, naming the order and the step.
 *  2. The person who ticked it does not alert themselves.
 *  3. A department whose step is not next hears nothing.
 *  4. Ticking the same step again does not stack a second alert on the same day,
 *     and the last step - with nothing after it - alerts nobody.
 *
 * Throwaway database, its own port, the server's process tree stopped at the end
 * (Windows included).
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8793;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-handoff');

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

/* One jar per person: `/api/notifications` is per-account, so the test has to be
   able to be three people at once. */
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

const signIn = async (who, email, password) => api(who)('POST', '/api/auth/login', { email, password });

/** A multipart upload, the way the browser sends one. */
async function uploadAs(who, name, bytes, orderId) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  form.append('order_id', orderId);
  const cookie = jars.get(who) || '';
  const res = await fetch(`${BASE}/api/attachments`, {
    method: 'POST', body: form, headers: cookie ? { cookie } : {},
  });
  let json = {};
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json, first: (json.attachments || [])[0] || {} };
}
const alertsFor = async (who) => (await api(who)('GET', '/api/notifications')).json.alerts || [];
const handoffs = (alerts) => alerts.filter((a) => a.kind === 'handoff');

/**
 * Windows keeps a handle on a just-killed server's .wrangler directory for a
 * moment, so the delete that runs before the next start sometimes fails with
 * EPERM. That is not a failing test, it is a busy file - retry it instead of
 * turning a green run red on one platform.
 */
const cleanPersist = () => {
  for (let i = 0; i < 6; i += 1) {
    try { rmSync(PERSIST, { recursive: true, force: true }); return; } catch { /* retry */ }
  }
};

let server = null;

try {
  cleanPersist();
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: !WIN,
  });
  await waitForServer();

  const owner = api('owner');
  const setup = await owner('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

  // Two departments, so "not your turn" can be proven as well as "your turn".
  const made = await owner('POST', '/api/users', {
    email: 'design@test.local', password: 'TestPass123!', name: 'Neha', role: 'editor', dept: 'Design',
  });
  check(made.status === 200, 'a Design editor exists', `HTTP ${made.status}`);
  const bought = await owner('POST', '/api/users', {
    email: 'purchase@test.local', password: 'TestPass123!', name: 'Sagar', role: 'editor', dept: 'Purchase',
  });
  check(bought.status === 200, 'and a Purchase editor', `HTTP ${bought.status}`);

  const order = await owner('POST', '/api/orders', { customer: 'Handoff Co', conf_date: '2026-11-05', mt: 3 });
  const orderId = (order.json.orders || [])[0]?.id || order.json.id;
  check(Boolean(orderId), 'an order to hand over', orderId || 'none');

  const tick = (stage, date = '2026-11-06') => owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}`, { date });

  console.log('Sales handover is ticked: Design is next, and Design is told');
  const sal = await tick('sal');
  check(sal.status === 200, 'the step is marked done', `HTTP ${sal.status}`);

  const designIn = await signIn('design', 'design@test.local', 'TestPass123!');
  check(designIn.status === 200, 'the Design editor can sign in', `HTTP ${designIn.status} ${JSON.stringify(designIn.json).slice(0, 80)}`);
  const designAlerts = handoffs(await alertsFor('design'));
  check(designAlerts.length === 1, 'the Design editor has exactly one handoff alert', String(designAlerts.length));
  const a = designAlerts[0] || {};
  check(/Design/.test(String(a.title || '')), 'it says the department is next', String(a.title || '').slice(0, 50));
  check(/Design done|Design & BOM/.test(String(a.title || '')), 'and which step', String(a.title || ''));
  check(String(a.body || '').includes(orderId), 'the body carries the order', String(a.body || '').slice(0, 70));
  check(/Amol/.test(String(a.body || '')), 'and says who finished the step before');
  check(a.order_id === orderId, 'the alert is on the order, so the bell can open it');
  check(a.stage === 'des', 'and on the step, not on the order as a whole', String(a.stage));

  const ownerHandoffs = handoffs(await alertsFor('owner'));
  check(ownerHandoffs.length === 0, 'the person who ticked it does not alert themselves', String(ownerHandoffs.length));

  await signIn('purchase', 'purchase@test.local', 'TestPass123!');
  check(handoffs(await alertsFor('purchase')).length === 0, 'and Purchase, whose turn it is not, hears nothing');

  // The files on this order were handed to Design too, and `can_review` is what
  // the Verify button reads. It used to answer "Sales" for every order - the
  // query behind it did not select the column that ties a stage row to its order
  // - so only an admin could ever verify a drawing.
  console.log('the next department - and only it - may verify the drawing');
  const up = await uploadAs('owner', 'layout.pdf', Buffer.from('%PDF-1.7\nhello\n'), orderId);
  check(up.status === 200, 'the owner attaches a drawing', `HTTP ${up.status}`);
  const mine = ((await api('design')('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`)).json.attachments || [])[0] || {};
  check(mine.can_review === true, 'Design may verify the file its step owns');
  check(mine.checker === 'Design', 'and the row names Design as the team to look', String(mine.checker));
  const theirs = ((await api('purchase')('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`)).json.attachments || [])[0] || {};
  check(theirs.can_review === false, 'Purchase may not - it is not their step yet');

  // A file sent back is news for the person who sent it, with the reason.
  const back = await api('design')('POST', `/api/attachments/${encodeURIComponent(up.first.id)}/review`, {
    verdict: 'rejected', note: 'Wrong revision',
  });
  check(back.status === 200, 'Design sends the file back', `HTTP ${back.status}`);
  const mineAlerts = (await alertsFor('owner')).filter((a) => a.kind === 'file_sent_back');
  check(mineAlerts.length === 1, 'the uploader is told', String(mineAlerts.length));
  check(/Wrong revision/.test(String(mineAlerts[0]?.body || '')), 'with the reason on it',
    String(mineAlerts[0]?.body || '').slice(0, 60));

  console.log('the next step is ticked: Purchase is now next');
  await tick('des', '2026-11-07');
  await tick('apr', '2026-11-08');
  const purchaseAlerts = handoffs(await alertsFor('purchase'));
  check(purchaseAlerts.length === 1, 'Purchase gets one alert', String(purchaseAlerts.length));
  check(/Purchase/.test(String(purchaseAlerts[0]?.title || '')), 'naming its step',
    String(purchaseAlerts[0]?.title || '').slice(0, 50));

  console.log('ticking the same step again is not a second announcement');
  await tick('apr', '2026-11-08');
  await tick('apr', '2026-11-09');
  const nowPurchase = ((await api('purchase')('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`)).json.attachments || [])[0] || {};
  check(nowPurchase.can_review === true, 'and the file is now Purchase’s to verify', String(nowPurchase.checker));
  const nowDesign = ((await api('design')('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`)).json.attachments || [])[0] || {};
  check(nowDesign.can_review === false, 'while Design no longer calls it');
  const again = handoffs(await alertsFor('purchase'));
  check(again.length === 1, 'the same day still has one alert for that order', String(again.length));

  console.log('the last step has nothing after it, so nobody is told');
  for (const s of ['mat', 'ps', 'pf', 'qc']) await tick(s, '2026-11-10');
  await signIn('dispatch', 'owner@test.local', 'TestPass123!');
  const before = handoffs(await alertsFor('owner')).length;
  await tick('dsp', '2026-11-11');
  const after = handoffs(await alertsFor('owner')).length;
  check(after === before, 'finishing the last step alerts nobody', `${before} → ${after}`);
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 200));
} finally {
  stopTree(server);
  cleanPersist();
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
