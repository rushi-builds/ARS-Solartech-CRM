/**
 * The two-part Design workflow, end to end, against a real Worker and a real D1.
 *
 * Part one is TDS & BOM: Sales starts it, the designer makes it, Sales verifies
 * it themselves, the customer checks it - pass, and only then the drawing (MF &
 * Design) may be marked done. Need-changes loops with a revision number and the
 * working days it will take, and those days move the plan. The designer Sales
 * named carries the order into part two - the same name stays on the Design row.
 *
 * Part two is late changes: a design change after Production has started is
 * recorded, Production is alerted, and Production decides (pause or continue).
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

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-tds-bom');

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
    ['sales', 'Sales', 'Sneha'],
    ['design1', 'Design', 'Neha'],
    ['design2', 'Design', 'Ravi'],
    ['tl', 'Design', 'Design TL'],
    ['production', 'Production', 'Vikas'],
    ['qc', 'QA / QC', 'Pooja'],
    ['purchase', 'Purchase', 'Sagar'],
  ];
  for (const [who, dept, name] of people) {
    const r = await owner('POST', '/api/users', {
      email: `${who}@test.local`, password: 'TestPass123!', name, role: 'editor', dept,
    });
    check(r.status === 200, `${dept} editor ${name} exists`, `HTTP ${r.status}`);
  }

  for (const who of ['sales', 'design1', 'design2', 'tl', 'production', 'qc', 'purchase']) {
    await signIn(who, `${who}@test.local`, 'TestPass123!');
  }

  const userSub = async (email) => (((await owner('GET', '/api/bootstrap')).json.users) || []).find((u) => u.email === email)?.sub;
  const orderNow = async (id) => ((await owner('GET', '/api/bootstrap')).json.orders || []).find((o) => o.id === id) || {};

  const design1 = await userSub('design1@test.local');
  const design2 = await userSub('design2@test.local');

  console.log('an order that never entered the flow is untouched by the gate');
  {
    const r = await owner('POST', '/api/orders', { customer: 'Legacy Co', conf_date: '2026-11-05', mt: 2 });
    check(r.status === 200, 'a plain order is taken', `HTTP ${r.status}`);
    const legacyId = r.json.id;
    const o = await orderNow(legacyId);
    check(!o.tds_state, 'it carries no TDS state', String(o.tds_state));
    const tick = await api('design1')('POST', `/api/orders/${encodeURIComponent(legacyId)}/stages/des`, { date: '2026-11-20' });
    check(tick.status === 200, 'Design may be marked done without any TDS ceremony', `HTTP ${tick.status}`);
  }

  let tdsId = null;
  console.log('Sales starts TDS & BOM and names the designer who carries both parts');
  {
    const r = await owner('POST', '/api/orders', { customer: 'Two Part Co', conf_date: '2026-11-05', mt: 4, design_ready: 'no' });
    check(r.status === 200, 'an order that needs a drawing', `HTTP ${r.status}`);
    tdsId = r.json.id;

    // TDS & BOM first, MF Design after it - also before Sales has opened it.
    const jump = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/des`, { date: '2026-11-20' });
    check(jump.status === 409 && jump.json.error === 'tds_pending', 'Design cannot be marked done before the TDS is even started', `${jump.status} ${jump.json.error}`);
    check(/has not been started/.test(String(jump.json.message || '')), 'and the refusal says why', String(jump.json.message || ''));
    const viaAi = await owner('POST', '/api/ai/act', { act: 'set_stage', params: { id: tdsId, stage: 'des', date: '2026-11-20' } });
    check(!(await orderNow(tdsId)).a?.des, 'nor through the AI assistant', `HTTP ${viaAi.status} ${JSON.stringify(viaAi.json).slice(0, 120)}`);

    const madeBy = await owner('POST', '/api/orders', { customer: 'Ready Made Co', conf_date: '2026-11-05', mt: 4, design_ready: 'yes', designers: [design1] });
    check(Boolean((await orderNow(madeBy.json.id)).a?.des), 'a drawing that was ready at intake needs no TDS', `HTTP ${madeBy.status}`);

    // A designer without Sales powers may not open the phase.
    const early = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/start`, { sub: design1 });
    check(early.status === 403, 'a designer cannot start the Sales phase', `HTTP ${early.status}`);

    const noSub = await owner('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/start`, {});
    check(noSub.status === 400, 'starting without a designer is refused', `HTTP ${noSub.status}`);

    const start = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/start`, { sub: design1 });
    check(start.status === 200, 'Sales starts it and names Neha', `HTTP ${start.status}`);
    const o = await orderNow(tdsId);
    check(o.tds_state === 'building', 'the order says the TDS & BOM is being made', String(o.tds_state));
    check(o.tds_revision === 1, 'at revision 1', String(o.tds_revision));
    check(o.tds_sub === design1, 'and Neha is the named designer', String(o.tds_sub));
    const team = ((o.asg || {}).des?.all || []).map((p) => p.sub);
    check(team.length === 1 && team[0] === design1, 'Neha is on the Design row before anything else can assign it', team.join(','));

    // Starting it twice is refused while it is in flight.
    const again = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/start`, { sub: design2 });
    check(again.status === 409 && again.json.error === 'tds_active', 'a second start is refused', `${again.status} ${again.json.error}`);

    // The drawing waits while the sheet is open.
    const blocked = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/des`, { date: '2026-11-20' });
    check(blocked.status === 409 && blocked.json.error === 'tds_pending', 'Design cannot be marked done while TDS is open', `${blocked.status} ${blocked.json.error}`);

    // The wrong designer cannot hand it over.
    const stranger = await api('design2')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/submit`, {});
    check(stranger.status === 403, 'another designer cannot submit it', `HTTP ${stranger.status}`);

    const submit = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/submit`, {});
    check(submit.status === 200, 'Neha hands the sheet to Sales', `HTTP ${submit.status}`);
    const o2 = await orderNow(tdsId);
    check(o2.tds_state === 'sales', 'and it sits with Sales to verify', String(o2.tds_state));
  }

  console.log('Sales verifies it themselves, then the customer checks it');
  {
    // The designer cannot push it past Sales.
    const push = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/verify`, {});
    check(push.status === 403, 'the designer cannot verify their own sheet', `HTTP ${push.status}`);
    // Nor can another floor.
    const prod = await api('production')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/verify`, {});
    check(prod.status === 403, 'Production has no say here either', `HTTP ${prod.status}`);
    // The customer's verdict cannot be recorded while the sheet still sits with
    // Sales - only once it has gone out and come back.
    const early = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/pass`, {});
    check(early.status === 409, 'the verdict cannot be recorded before the customer has it', `HTTP ${early.status}`);

    const verify = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/verify`, {});
    check(verify.status === 200, 'Sales checks it and sends it to the customer', `HTTP ${verify.status}`);
    const o = await orderNow(tdsId);
    check(o.tds_state === 'customer', 'the order says the customer has it', String(o.tds_state));

    // The drawing still waits: pass has not happened yet.
    const blocked = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/des`, { date: '2026-11-20' });
    check(blocked.status === 409 && blocked.json.error === 'tds_pending', 'Design is still gated while the customer has it', `${blocked.status} ${blocked.json.error}`);
  }

  console.log('the customer asks changes - the loop counts revisions and adds days');
  {
    const noNote = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/changes`, { note: '', days: 2 });
    check(noNote.status === 400, 'a change ask with no words is refused', `HTTP ${noNote.status}`);
    const badDays = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/changes`, { note: 'purlin count differs', days: -1 });
    check(badDays.status === 400 && badDays.json.error === 'bad_days', 'days outside 0-60 are refused', `${badDays.status} ${badDays.json.error}`);
    const noDays = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/changes`, { note: 'purlin count differs' });
    check(noDays.status === 400 && noDays.json.error === 'bad_days', 'no answer to "how many days" is refused too', `${noDays.status} ${noDays.json.error}`);

    const ask = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/changes`, {
      note: '6 purlins in the drawing, 7 in the quote - fix the BOM', days: 3,
    });
    check(ask.status === 200, 'Sales marks need-changes with 3 working days', `HTTP ${ask.status}`);
    const o = await orderNow(tdsId);
    check(o.tds_state === 'changes', 'the order says the sheet is being redone', String(o.tds_state));
    check(o.tds_revision === 2, 'revision 2 of the argument', String(o.tds_revision));
    check(o.tds_days === 3, 'and 3 working days are promised', String(o.tds_days));
    check(/purlins/.test(o.tds_note || ''), 'the note is kept for the designer', o.tds_note || '');

    // The plan moves on by those days - the whole system counts them.
    const planBefore = (o.live?.plan || {}).dsp;

    // The loop comes back round: redo, hand over, verify - and the customer
    // finds a second thing wrong. The days add across rounds.
    const submit = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/submit`, {});
    check(submit.status === 200, 'Neha redoes it and hands it back', `HTTP ${submit.status}`);
    const verify = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/verify`, {});
    check(verify.status === 200, 'Sales verifies the new revision', `HTTP ${verify.status}`);

    const ask2 = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/changes`, {
      note: 'mounting holes do not match the structure', days: 2,
    });
    check(ask2.status === 200, 'a second round of changes is accepted', `HTTP ${ask2.status}`);
    const o2 = await orderNow(tdsId);
    check(o2.tds_revision === 3, 'revision 3', String(o2.tds_revision));
    check(o2.tds_days === 5, 'and the days add: 3 + 2 = 5', String(o2.tds_days));
    const planAfter = (o2.live?.plan || {}).dsp;
    check(Boolean(planBefore) && Boolean(planAfter) && planAfter > planBefore,
      'and the planned dispatch date moved later by them', `${planBefore} -> ${planAfter}`);

    // Redo once more, and the customer passes.
    const submit2 = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/submit`, {});
    check(submit2.status === 200, 'Neha redoes it again', `HTTP ${submit2.status}`);
    const verify2 = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/verify`, {});
    check(verify2.status === 200, 'Sales verifies revision 3', `HTTP ${verify2.status}`);
    const pass = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/pass`, {});
    check(pass.status === 200, 'the customer passes it', `HTTP ${pass.status}`);
    const o3 = await orderNow(tdsId);
    check(o3.tds_state === 'passed', 'the phase is passed', String(o3.tds_state));
    check(o3.tds_revision === 3, 'at revision 3', String(o3.tds_revision));
    check(o3.tds_days === 5, 'with all 5 days still in the plan', String(o3.tds_days));

    // Started again after passing is refused.
    const again = await api('sales')('POST', `/api/orders/${encodeURIComponent(tdsId)}/tds/start`, { sub: design1 });
    check(again.status === 409 && again.json.error === 'tds_passed', 'the phase cannot be restarted once passed', `${again.status} ${again.json.error}`);
  }

  console.log('the same designer carries the order into MF & Design');
  {
    const tick = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/des`, { date: '2026-11-25' });
    check(tick.status === 200, 'with TDS passed the drawing may be marked done', `HTTP ${tick.status}`);
    const o = await orderNow(tdsId);
    check(Boolean(o.a?.des), 'Design & BOM has its date', String(o.a?.des));
    const team = ((o.asg || {}).des?.all || []).map((p) => p.sub);
    check(team.includes(design1), 'and Neha - the TDS designer - is still on it', team.join(','));
    check(o.apr?.apr?.state === 'pending', 'the drawing goes to approval', JSON.stringify(o.apr));

    // A finished Design cannot be used to start a TDS phase on another order.
    const r = await owner('POST', '/api/orders', { customer: 'Late Start Co', conf_date: '2026-11-06', mt: 2 });
    const lateId = r.json.id;
    await owner('POST', `/api/orders/${encodeURIComponent(lateId)}/stages/des`, { date: '2026-11-20' });
    const start = await api('sales')('POST', `/api/orders/${encodeURIComponent(lateId)}/tds/start`, { sub: design1 });
    check(start.status === 409 && start.json.error === 'design_done', 'TDS cannot start after the drawing is signed off', `${start.status} ${start.json.error}`);
  }

  console.log('the TL gives it to a designer, and that alone starts the TDS');
  {
    const r = await owner('POST', '/api/orders', { customer: 'TL Hands Out Co', conf_date: '2026-11-05', mt: 3, design_ready: 'no' });
    const id = r.json.id;
    const at = `/api/orders/${encodeURIComponent(id)}`;
    const teamOf = async () => (((await orderNow(id)).asg || {}).des?.all || []).map((p) => p.sub);
    const early = await owner('POST', `${at}/tds/submit`, {});
    check(early.status === 409 && early.json.error === 'tds_not_started', 'with nobody on it there is nothing to hand over', `${early.status} ${early.json.error}`);
    const give = await api('tl')('POST', `${at}/stages/des/assign`, { subs: [design1] });
    check(give.status === 200, 'the TL puts Neha on it', `HTTP ${give.status} ${give.json.message || ''}`);
    check((await teamOf()).join() === design1, 'and only Neha is on it, not the TL');
    const other = await api('design2')('POST', `${at}/tds/submit`, {});
    check(other.status === 403, 'another designer cannot hand it over', `HTTP ${other.status}`);
    const wait = await api('design1')('POST', `${at}/stages/des`, { date: '2026-11-20' });
    check(wait.status === 409 && wait.json.error === 'tds_pending', 'the drawing still waits for the sheet', `${wait.status}`);
    const sent = await api('design1')('POST', `${at}/tds/submit`, {});
    check(sent.status === 200, 'she marks the TDS done without Sales having to open it', `HTTP ${sent.status} ${sent.json.message || ''}`);
    const o = await orderNow(id);
    check(o.tds_state === 'sales' && o.tds_sub === design1 && o.tds_revision === 1, 'it lies with Sales, in her name', `${o.tds_state} ${o.tds_sub} ${o.tds_revision}`);
    await api('sales')('POST', `${at}/tds/verify`, {});
    const pass = await api('sales')('POST', `${at}/tds/pass`, {});
    check(pass.status === 200, 'Sales passes it on the customer\'s word', `HTTP ${pass.status}`);
    const tick = await owner('POST', `${at}/stages/des`, { date: '2026-11-22' });
    check(tick.status === 200, 'somebody above her ticks the drawing for her', `HTTP ${tick.status}`);
    check((await teamOf()).join() === design1, 'and is not left on the team beside her', (await teamOf()).join());
    const back = await api('tl')('POST', `${at}/stages/apr/changes`, { note: 'purlin spacing is wrong' });
    check(back.status === 200, 'the Design TL asks for changes', `HTTP ${back.status}`);
    const redo = await api('design1')('POST', `${at}/stages/des`, { date: '2026-11-24' });
    check(redo.status === 200, 'she redraws it - no second TDS', `HTTP ${redo.status}`);
    const yes = await api('tl')('POST', `${at}/stages/apr`, { date: '2026-11-25' });
    const end = await orderNow(id);
    check(yes.status === 200 && end.apr?.apr?.state === 'approved', 'and the TL approves: Design is finished', `HTTP ${yes.status}`);
    check((await teamOf()).join() === design1, 'with the designer\'s name on it, not the TL\'s');
  }

  console.log('a design change after Production has started is Production\'s decision');
  {
    // Walk this order to Production start: approval, material, production.
    const apr = await api('tl')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/apr`, { date: '2026-11-26' });
    check(apr.status === 200, 'the TL approves the drawing', `HTTP ${apr.status}`);
    const mat = await api('purchase')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/mat`, { date: '2026-11-27' });
    check(mat.status === 200, 'material is bought', `HTTP ${mat.status}`);
    const ps = await api('production')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/ps`, { date: '2026-11-28' });
    check(ps.status === 200, 'Production starts', `HTTP ${ps.status}`);

    // Before the change: no late-change record at all.
    const before = await orderNow(tdsId);
    check(!before.late_change, 'nothing is recorded while nothing changed', String(before.late_change));

    // The TL sends the approved drawing back - after the shed has started.
    const back = await api('tl')('POST', `/api/orders/${encodeURIComponent(tdsId)}/stages/apr/changes`, {
      note: 'customer wants a cable gutter added after production started',
    });
    check(back.status === 200, 'the TL sends Design back with a note', `HTTP ${back.status}`);
    const o = await orderNow(tdsId);
    let lc = null;
    try { lc = o.late_change ? JSON.parse(o.late_change) : null; } catch { /* not json */ }
    check(lc?.state === 'pending', 'the order records a late change awaiting Production', JSON.stringify(lc));
    check(lc?.stage === 'apr', 'raised from the approval step', String(lc?.stage));

    // Production hears it as an alert.
    const bell = (await api('production')('GET', '/api/bootstrap')).json.alerts || [];
    const lateAlerts = bell.filter((a) => a.order_id === tdsId && a.kind === 'late_change');
    check(lateAlerts.length >= 1, 'Production has the alert in the bell', `${lateAlerts.length} alert(s)`);

    // Only Production may answer.
    const stranger = await api('design1')('POST', `/api/orders/${encodeURIComponent(tdsId)}/late-change/decision`, { decision: 'accept' });
    check(stranger.status === 403, 'a designer cannot answer for Production', `HTTP ${stranger.status}`);
    const noChoice = await api('production')('POST', `/api/orders/${encodeURIComponent(tdsId)}/late-change/decision`, { decision: 'maybe' });
    check(noChoice.status === 400, 'a decision that is neither pause nor continue is refused', `HTTP ${noChoice.status}`);

    const accept = await api('production')('POST', `/api/orders/${encodeURIComponent(tdsId)}/late-change/decision`, {
      decision: 'accept', note: 'stopping the batch for the gutter',
    });
    check(accept.status === 200, 'Production decides to pause for the change', `HTTP ${accept.status}`);
    const o2 = await orderNow(tdsId);
    let lc2 = null;
    try { lc2 = o2.late_change ? JSON.parse(o2.late_change) : null; } catch { /* not json */ }
    check(lc2?.state === 'decided' && lc2?.decision === 'accept', 'and the answer is on the order', JSON.stringify(lc2));
    check(Boolean(lc2?.decided_by), 'with the name that gave it', String(lc2?.decided_by));

    const twice = await api('production')('POST', `/api/orders/${encodeURIComponent(tdsId)}/late-change/decision`, { decision: 'reject' });
    check(twice.status === 409 && twice.json.error === 'nothing_to_decide', 'the same question cannot be answered twice', `${twice.status} ${twice.json.error}`);
  }

  console.log('the profile card can read its own change history');
  {
    // A self profile edit writes the line the card reads.
    const edit = await api('design2')('PATCH', '/api/me', { phone: '9876543210' });
    check(edit.status === 200, 'Ravi edits his own phone number', `HTTP ${edit.status}`);
    const mine = await api('design2')('GET', `/api/users/${design2}/changes`);
    check(mine.status === 200, 'he may read his own changes', `HTTP ${mine.status}`);
    check((mine.json.changes || []).length >= 1, 'and the edit is there', `${(mine.json.changes || []).length} row(s)`);
    check((mine.json.changes || []).some((e) => /phone/i.test(e.detail || '')), 'with the field that changed',
      (mine.json.changes || []).map((e) => e.detail).join(' | ').slice(0, 160));

    // Somebody else's card is not open to an ordinary editor.
    const foreign = await api('design2')('GET', `/api/users/${design1}/changes`);
    check(foreign.status === 403, 'another editor cannot read Neha\'s', `HTTP ${foreign.status}`);
    // The owner may read anybody's.
    const asOwner = await owner('GET', `/api/users/${design1}/changes`);
    check(asOwner.status === 200, 'the owner can read anybody\'s', `HTTP ${asOwner.status}`);
  }
} catch (e) {
  failed += 1;
  console.error('  FAIL ' + (e && e.message ? e.message : String(e)));
} finally {
  if (server) stopTree(server);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
