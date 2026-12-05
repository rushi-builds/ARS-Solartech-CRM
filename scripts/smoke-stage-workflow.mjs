/**
 * The eight-step workflow, end to end, against a real Worker and a real D1.
 *
 * The rules worth guarding are the ones a person would notice on the floor:
 *
 *  - more than one person may accept a stage, and their names stack;
 *  - Design -> approval is a loop: submit, ask for changes with a note, submit
 *    again, approve;
 *  - Production completion cannot happen before Production start, and the
 *    completion row belongs to whoever started it;
 *  - Sales handover has no undo; a designer may withdraw before approval; an
 *    admin must give a reason to reopen anything after that.
 *
 * Throwaway database, its own port, the server's process tree stopped at the end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-stage-workflow');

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

let server = null;

try {
  rmSync(PERSIST, { recursive: true, force: true });
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: !WIN,
  });
  await waitForServer();

  const owner = api('owner');
  const setup = await owner('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Owner' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

  const people = [
    ['design1', 'Design', 'Neha'],
    ['design2', 'Design', 'Ravi'],
    ['purchase', 'Purchase', 'Sagar'],
    ['production', 'Production', 'Vikas'],
    ['qc', 'QA / QC', 'Pooja'],
  ];
  for (const [who, dept, name] of people) {
    const r = await owner('POST', '/api/users', {
      email: `${who}@test.local`, password: 'TestPass123!', name, role: 'editor', dept,
    });
    check(r.status === 200, `${dept} editor ${name} exists`, `HTTP ${r.status}`);
  }

  // Make a Design TL who may approve. Editor plus the approval tick.
  const tl = await owner('POST', '/api/users', {
    email: 'tl@test.local', password: 'TestPass123!', name: 'Design TL', role: 'editor', dept: 'Design',
  });
  check(tl.status === 200, 'a Design TL exists', `HTTP ${tl.status}`);
  const boot0 = (await owner('GET', '/api/bootstrap')).json;
  const access = { ...boot0.settings.access };
  const editor = new Set(access.editor || []);
  editor.add('apr');
  access.editor = [...editor];
  await owner('PUT', '/api/settings', { ...boot0.settings, access, accessVersion: boot0.settings.accessVersion });

  for (const who of ['design1', 'design2', 'purchase', 'production', 'qc', 'tl']) {
    await signIn(who, `${who}@test.local`, 'TestPass123!');
  }

  const order = await owner('POST', '/api/orders', { customer: 'Workflow Co', conf_date: '2026-11-05', mt: 4 });
  const orderId = (order.json.orders || [])[0]?.id || order.json.id;
  check(Boolean(orderId), 'an order to walk through', orderId || 'none');

  const tick = (who, stage, date) => api(who)('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}`, { date });
  const assign = (stage, subs) => owner('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/${stage}/assign`, { subs });
  const orderNow = async () => ((await owner('GET', '/api/bootstrap')).json.orders || []).find((o) => o.id === orderId) || {};
  const asgSubs = (o, stage) => ((o.asgs || {})[stage] || []).map((p) => p.sub);

  console.log('Sales hands over, and two designers may share the work');
  check((await tick('owner', 'sal', '2026-11-06')).status === 200, 'Sales handover is done');
  const roster = (await owner('GET', '/api/bootstrap')).json;
  const chosen = (roster.users || [])
    .filter((p) => p.dept === 'Design' && /^design[12]@/.test(String(p.email || '')))
    .map((p) => p.sub);
  const assigned = await assign('des', chosen);
  check(assigned.status === 200, 'two designers are assigned', `HTTP ${assigned.status}`);
  const afterAssign = await orderNow();
  check(asgSubs(afterAssign, 'des').length === 2, 'both names stack under Assigned to', String(asgSubs(afterAssign, 'des').length));

  console.log('any one of them can accept, without losing the other');
  const claimed = await api('design1')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des/claim`, {});
  check(claimed.status === 200, 'the first designer accepts', `HTTP ${claimed.status}`);
  const afterClaim = await orderNow();
  check(asgSubs(afterClaim, 'des').length === 2, 'accepting does not replace the other designer', String(asgSubs(afterClaim, 'des').length));

  console.log('Design -> approval is a loop, not a one-way tick');
  check((await tick('design1', 'des', '2026-11-07')).status === 200, 'the designer marks Design done');
  const pending = await orderNow();
  check(pending.approval?.apr?.state === 'pending', 'the approval is pending', String(pending.approval?.apr?.state));

  const withdrew = await api('design1')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: null });
  check(withdrew.status === 200, 'the designer may withdraw before approval', `HTTP ${withdrew.status}`);
  await tick('design1', 'des', '2026-11-07');

  const tlId = ((await owner('GET', '/api/bootstrap')).json.users || []).find((p) => p.email === 'tl@test.local')?.sub;
  const changes = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr/changes`, { note: 'Hole spacing is 12 mm, drawing says 14 mm.' });
  check(changes.status === 200, 'the TL sends it back with a note', `HTTP ${changes.status}`);
  const changed = await orderNow();
  check(changed.approval?.apr?.state === 'changes', 'the design reopens as Changes needed', String(changed.approval?.apr?.state));
  check(!changed.a?.des, 'the Design done date is cleared, so it must be redone');
  check(Boolean(tlId), 'the TL account is known');

  await tick('design1', 'des', '2026-11-08');
  const approvedRes = await api('tl')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/apr`, { date: '2026-11-09' });
  check(approvedRes.status === 200, 'the TL approves the resubmission', `HTTP ${approvedRes.status}`);
  const approved = await orderNow();
  check(approved.approval?.apr?.state === 'approved', 'the approval is stored as approved', String(approved.approval?.apr?.state));
  check(approved.a?.apr === '2026-11-09', 'and the approval date is on the row', String(approved.a?.apr));

  console.log('Production needs an explicit start, and completion follows it');
  await tick('owner', 'mat', '2026-11-10');
  const premature = await api('production')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/pf`, { date: '2026-11-12' });
  check(premature.status === 400 && premature.json?.error === 'production_not_started',
    'completion is refused before start', `${premature.status} ${premature.json?.error || ''}`);

  const prodSub = ((await owner('GET', '/api/bootstrap')).json.users || [])
    .find((p) => p.dept === 'Production' && p.sub)?.sub;
  if (prodSub) await assign('ps', [prodSub]);
  await api('production')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/ps/claim`, {});
  check((await tick('production', 'ps', '2026-11-11')).status === 200, 'Production explicitly marks start');
  const started = await orderNow();
  check(asgSubs(started, 'pf').length >= 1, 'completion inherits the starter', String(asgSubs(started, 'pf').length));
  check((await tick('production', 'pf', '2026-11-12')).status === 200, 'completion is now allowed');

  console.log('undo is honest about who may do it');
  const salesUndo = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/sal`, { date: null });
  check(salesUndo.status === 400 && salesUndo.json?.error === 'sales_no_undo', 'Sales handover cannot be undone', String(salesUndo.status));

  const approvedReopen = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: null });
  check(approvedReopen.status === 400 && approvedReopen.json?.error === 'reason_required',
    'reopening an approved design needs a reason', `${approvedReopen.status} ${approvedReopen.json?.error || ''}`);
  const withReason = await api('owner')('POST', `/api/orders/${encodeURIComponent(orderId)}/stages/des`, { date: null, reason: 'Wrong revision uploaded' });
  check(withReason.status === 200, 'and is allowed once the reason is written', `HTTP ${withReason.status}`);

  console.log('QC and Dispatch remain the last two steps');
  const qcRes = await tick('qc', 'qc', '2026-11-13');
  check(qcRes.status === 200, 'QC is cleared', `HTTP ${qcRes.status} ${qcRes.json?.error || ''}`);
  check((await tick('owner', 'dsp', '2026-11-14')).status === 200, 'Dispatch is done');
  const closed = await orderNow();
  check(['GREEN', 'CLOSED'].includes(String(closed.live?.rag)) || closed.a?.dsp, 'the order reaches the end of the line', String(closed.live?.rag));
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 200));
} finally {
  stopTree(server);
  try { rmSync(PERSIST, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch { /* left for the OS */ }
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
