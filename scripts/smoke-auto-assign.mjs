#!/usr/bin/env node
/**
 * Who gets the work: one switch, and the system chooses.
 *
 * The old card asked the shop to write four answers per step. This one asks a
 * single question - on or off - and the app answers "who" by looking at the work
 * already on every desk: the tonnage of the orders whose open steps are theirs,
 * then the number of open steps, then the name.
 *
 * Three things are worth proving and are proved here:
 *
 *  1. The pick is real. A Worker is started, two designers are created with
 *     nothing on their desks, two orders are raised, and the second one goes to
 *     the designer holding less steel - not to a coin toss and not to the first
 *     name every time.
 *  2. Off means off. With the switch off, the step waits in the pool and nobody
 *     is put on it.
 *  3. A person outranks a rule. An order raised with a designer named at intake
 *     stays that designer's, however much lighter somebody else is.
 *
 * The scoring itself (ties, the ceiling) is a pure function, tested directly.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';

const ROOT = process.cwd();
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PORT = 8861;
const BASE = `http://127.0.0.1:${PORT}`;

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* ── 1. the scoring, as a function ─────────────────────────────────────── */
const out = join(mkdtempSync(join(tmpdir(), 'ars-plan-')), 'plan.mjs');
await esbuild.build({
  entryPoints: ['src/plan.ts'], bundle: true, format: 'esm', platform: 'node',
  outfile: out, logLevel: 'silent',
});
const plan = await import('file://' + out);
const { pickForFloor, AUTO_ASSIGN_CAP, ASSIGN_STAGES } = plan;

console.log('\nthe score: steps, then steel, then the name');
{
  const rows = [
    { sub: 'a', name: 'Asha', open: 1, mt: 12 },
    { sub: 'b', name: 'Bala', open: 3, mt: 4 },
    { sub: 'c', name: 'Chetan', open: 0, mt: 30 },
  ];
  ok(pickForFloor(rows)?.sub === 'c', 'the fewest open steps wins, however heavy its work',
    JSON.stringify(pickForFloor(rows)));
  ok(pickForFloor([{ sub: 'a', name: 'Asha', open: 2, mt: 4 }, { sub: 'b', name: 'Bala', open: 1, mt: 4 }])?.sub === 'b',
    'equal steel: the fewer open steps wins');
  ok(pickForFloor([{ sub: 'b', name: 'Bala', open: 1, mt: 0 }, { sub: 'a', name: 'Asha', open: 1, mt: 0 }])?.sub === 'a',
    'equal everything: the name, so the answer does not flicker');
  ok(pickForFloor([
    { sub: 'a', name: 'Asha', open: 1, mt: 4, last: 2000 },
    { sub: 'b', name: 'Bala', open: 1, mt: 4, last: 1000 },
  ])?.sub === 'b', 'equal steps and steel: whoever was handed work least recently wins, not the name');
  ok(pickForFloor([
    { sub: 'a', name: 'Asha', open: 0, mt: 0, last: 5000 },
    { sub: 'b', name: 'Bala', open: 0, mt: 0 },
  ])?.sub === 'b', 'never handed work beats the most recent hand-over');
  const full = [
    { sub: 'a', name: 'Asha', open: AUTO_ASSIGN_CAP, mt: 1 },
    { sub: 'b', name: 'Bala', open: AUTO_ASSIGN_CAP + 3, mt: 0 },
  ];
  ok(pickForFloor(full) === null, `a floor at ${AUTO_ASSIGN_CAP} open steps gets nobody - the step waits in the pool`);
  const edge = [
    { sub: 'a', name: 'Asha', open: AUTO_ASSIGN_CAP, mt: 0 },
    { sub: 'b', name: 'Bala', open: AUTO_ASSIGN_CAP - 1, mt: 99 },
  ];
  ok(pickForFloor(edge)?.sub === 'b', 'the last free desk is still offered, however heavy its work');
  ok(ASSIGN_STAGES.join(',') === 'des,mat,ps,pf,dsp', 'the five day-job steps are the ones a rule may touch');
  ok(!ASSIGN_STAGES.includes('apr') && !ASSIGN_STAGES.includes('qc'),
    'approval and QC are never handed out by a rule');
}

/* ── 2. the real Worker ────────────────────────────────────────────────── */
const state = mkdtempSync(join(tmpdir(), 'ars-auto-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-auto-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const worker = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
  '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

let up = false;
for (let i = 0; i < 160; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) { console.log(log.slice(-800)); process.exit(1); }

const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const api = async (path, init = {}, cookie = '') => {
  const res = await fetch(BASE + path, { headers: { ...H, ...(cookie ? { cookie } : {}) }, ...init });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
};
const boot = async (cookie) => (await api('/api/bootstrap', {}, cookie)).json;

try {
  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!',
  }) });
  const owner = cookieOf({ headers: setup.headers });
  ok(!!owner, 'the workspace has an owner');

  for (const [name, email, dept] of [
    ['Neha', 'neha@ars.test', 'Design'],
    ['Ravi', 'ravi@ars.test', 'Design'],
    ['Sagar', 'sagar@ars.test', 'Purchase'],
    ['Vikas', 'vikas@ars.test', 'Production'],
    ['Pooja', 'pooja@ars.test', 'QA / QC'],
    ['Dan', 'dan@ars.test', 'Dispatch'],
  ]) {
    const made = await api('/api/users', { method: 'POST', body: JSON.stringify({
      name, email, role: 'editor', dept, password: 'PersonPass123!', confirm: 'PersonPass123!',
    }) }, owner);
    ok(made.status === 200, `${name} works on the ${dept} floor`, String(made.status));
  }

  const subOf = async (name) => (await boot(owner)).users.find((u) => u.name === name)?.sub;
  const NEHA = await subOf('Neha');
  const RAVI = await subOf('Ravi');
  const VIKAS = await subOf('Vikas');
  const DAN = await subOf('Dan');
  ok(!!NEHA && !!RAVI, 'the two designers are real accounts');
  ok(!!VIKAS && !!DAN, 'the Production and Dispatch desks are real accounts');

  const setAuto = (on) => api('/api/settings', { method: 'PUT', body: JSON.stringify({ autoAssign: on }) }, owner);
  const makeOrder = async (customer, mt, extra = {}) => {
    const res = await api('/api/orders', {
      method: 'POST', body: JSON.stringify({ customer, mt, conf_date: '2026-11-05', ...extra }),
    }, owner);
    return { res, id: res.json?.id };
  };
  const desOf = async (id) => {
    const b = await boot(owner);
    const o = (b.orders || []).find((x) => x.id === id);
    return o && o.asg && o.asg.des ? o.asg.des.sub : null;
  };

  /* ── off means off ─────────────────────────────────────────────────── */
  console.log('\nbefore the switch is on');
  const off = await makeOrder('Pool Co', 4);
  ok(off.res.status === 200 && !!off.id, 'an order arrives', String(off.res.status));
  ok((await desOf(off.id)) === null, 'and its design waits in the pool, nobody is put on it');

  /* ── the switch, and a real pick ───────────────────────────────────── */
  console.log('\nthe switch on');
  const turnOn = await setAuto(true);
  ok(turnOn.status === 200, 'the switch saves', String(turnOn.status));
  ok((await boot(owner)).settings.autoAssign === true, 'and reads back on');

  const first = await makeOrder('Heavy Steel', 20);
  ok((await desOf(first.id)) === NEHA, 'the first order goes to the first name, both desks empty',
    await desOf(first.id));

  const second = await makeOrder('Small Job', 2);
  const secondPick = await desOf(second.id);
  ok(secondPick === RAVI, 'the next one skips the desk already holding 20 MT', String(secondPick));

  const third = await makeOrder('Another Small', 1);
  const thirdPick = await desOf(third.id);
  ok(thirdPick === RAVI, 'and keeps skipping the heavy desk until the light one catches up',
    `${thirdPick} (Neha 20 MT, Ravi 3 MT)`);

  /* ── a named designer outranks the switch ──────────────────────────── */
  console.log('\na person outranks the switch');
  // `designers` is a list of account subs - the ones the intake screen picked.
  const named = await makeOrder('Named Job', 1, { designers: [NEHA] });
  ok((await desOf(named.id)) === NEHA, 'an order raised with a designer on it stays that designer\'s',
    await desOf(named.id));

  // A person can work Design without it being their primary floor. The automatic
  // chooser must use the same whole-department eligibility rule as the picker.
  const multiMade = await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Zara Design TL', email: 'zara@ars.test', role: 'manager', dept: 'Management',
    depts: ['Management', 'Design'], password: 'PersonPass123!', confirm: 'PersonPass123!',
  }) }, owner);
  ok(multiMade.status === 200, 'an active Management + Design member exists', String(multiMade.status));
  const ZARA = await subOf('Zara Design TL');
  const multiOrder = await makeOrder('Multi-floor Design', 1);
  ok(!!ZARA && (await desOf(multiOrder.id)) === ZARA,
    'auto-assignment includes an active Manager / Design TL whose secondary department is Design', `${await desOf(multiOrder.id)} / ${ZARA}`);

  /* ── the traffic is on the other floors too ────────────────────────── */
  console.log('\nthe other floors get the same answer');
  const b = await boot(owner);
  const tick = (id, stage) => api('/api/orders/' + encodeURIComponent(id) + '/stages/' + stage, {
    method: 'POST', body: JSON.stringify({ date: '2026-11-06' }),
  }, owner);
  const designDone = await tick(first.id, 'des');
  ok(designDone.status === 200, 'the Design step is ticked', String(designDone.status));
  // Approval is next, and approval is deliberately not a rule's business: the
  // TL has to look at the drawing.
  const approved = await tick(first.id, 'apr');
  ok(approved.status === 200, 'and the drawing is approved by the TL', String(approved.status));
  const afterDesign = await boot(owner);
  const live = (afterDesign.orders || []).find((o) => o.id === first.id) || {};
  const matWho = live.asg && live.asg.mat ? live.asg.mat.sub : null;
  ok(!!matWho, 'Material is live now, and has a name on it', String(matWho));
  ok(matWho && (afterDesign.users || []).find((u) => u.sub === matWho)?.name === 'Sagar',
    'and it went to the Purchase floor, not to a designer', String(matWho));

  // The same rule, floor by floor, all the way down the order: Production
  // start and completion, QC stays a pool, then Dispatch.
  const asgOf = async (id, stage) => {
    const bb = await boot(owner);
    const oo = (bb.orders || []).find((x) => x.id === id);
    return oo && oo.asg && oo.asg[stage] ? oo.asg[stage].sub : null;
  };
  ok((await tick(first.id, 'mat')).status === 200, 'Material is ticked');
  ok((await asgOf(first.id, 'ps')) === VIKAS, 'Production start goes to the Production floor by the same rule',
    String(await asgOf(first.id, 'ps')));
  ok((await tick(first.id, 'ps')).status === 200, 'Production start is ticked');
  ok((await asgOf(first.id, 'pf')) === VIKAS, 'Production completion stays on the Production floor',
    String(await asgOf(first.id, 'pf')));
  ok((await tick(first.id, 'pf')).status === 200, 'Production completion is ticked');
  ok((await asgOf(first.id, 'qc')) === null, 'QC is a pool: the rule puts nobody on it');
  ok((await tick(first.id, 'qc')).status === 200, 'QC is ticked');
  ok((await asgOf(first.id, 'dsp')) === DAN, 'Dispatch goes to the Dispatch floor by the same rule',
    String(await asgOf(first.id, 'dsp')));

  /* ── rotation: level desks take turns, one name does not take all ─── */
  console.log('\nlevel desks rotate');
  for (const [name, email] of [['Aaa Rot', 'aaa.rot@ars.test'], ['Zzz Rot', 'zzz.rot@ars.test']]) {
    const made = await api('/api/users', { method: 'POST', body: JSON.stringify({
      name, email, role: 'editor', dept: 'Design', password: 'PersonPass123!', confirm: 'PersonPass123!',
    }) }, owner);
    ok(made.status === 200, `${name} joins the Design floor`, String(made.status));
  }
  const AAA = await subOf('Aaa Rot');
  const ZZZ = await subOf('Zzz Rot');
  const rot1 = await makeOrder('Rotation One', 5);
  ok((await desOf(rot1.id)) === AAA, 'the first rotation order goes to Aaa (level desks, name breaks it)',
    String(await desOf(rot1.id)));
  ok((await tick(rot1.id, 'des')).status === 200, 'and Aaa finishes it');
  const rot2 = await makeOrder('Rotation Two', 5);
  ok((await desOf(rot2.id)) === ZZZ, 'level again after finishing: Zzz is next, not Aaa twice by name',
    String(await desOf(rot2.id)));
  ok((await tick(rot2.id, 'des')).status === 200, 'and Zzz finishes it');
  const rot3 = await makeOrder('Rotation Three', 5);
  ok((await desOf(rot3.id)) === AAA, 'then the turn comes back to Aaa',
    String(await desOf(rot3.id)));
  void b;

  /* ── off again ─────────────────────────────────────────────────────── */
  console.log('\nthe switch off again');
  await setAuto(false);
  const offAgain = await makeOrder('After Off', 3);
  ok((await desOf(offAgain.id)) === null, 'a step raised with the switch off is nobody\'s until somebody takes it');

  /* ── a workspace that had the old per-step rule keeps working ─────── */
  console.log('\na workspace saved under the old table');
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ assign: { des: { mode: 'busy', sub: null } } }) }, owner);
  ok((await boot(owner)).settings.autoAssign === true,
    'a step set to "least busy" in the old record reads as the switch being on - not as nothing');
  await setAuto(false);
  ok((await boot(owner)).settings.autoAssign === false, 'and switching it off after that is remembered');

  /* ── 3. the card ───────────────────────────────────────────────────── */
  console.log('\nthe card in Settings -> Team');
  const appJs = readFileSync('public/app.js', 'utf8');
  ok(!/data-act="save-assign"/.test(appJs), 'the old Save rules button is gone');
  ok(!/data-assign="/.test(appJs), 'and the per-step selects with it');
  ok(!/ASSIGN_MODES/.test(appJs), 'and the four answers');

  const stagesMeta = [
    { key: 'des', label: 'Design & BOM', dept: 'Design' },
    { key: 'mat', label: 'Material procurement', dept: 'Purchase' },
    { key: 'ps', label: 'Production start', dept: 'Production' },
    { key: 'pf', label: 'Production completion', dept: 'Production' },
    { key: 'dsp', label: 'Dispatch', dept: 'Dispatch' },
  ];
  const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
    url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const { window } = dom;
  const d = window.document;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  const puts = [];
  const snapshot = {
    me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: true },
    today: '2026-11-25', revision: '1', seq: 1,
    settings: {
      dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
      access: {}, accessPeople: {}, accessCustom: [], accessDept: {}, accessGrants: {},
      notify: { email: false, digest: false, urgent: false, leadership: [], tz: 'Asia/Kolkata', digestAt: '09:00' },
      company: { name: 'ARS' }, stageSla: {}, assign: {}, autoAssign: false,
    },
    users: [
      { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: true },
      { sub: 'd1', name: 'Neha', role: 'editor', dept: 'Design', email: 'neha@ars.test', active: true },
      { sub: 'd2', name: 'Ravi', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: true },
      { sub: 'b1', name: 'Sagar', role: 'editor', dept: 'Purchase', email: 'sagar@ars.test', active: true },
      { sub: 'o2', name: 'Amol', role: 'owner', dept: 'Purchase', email: 'amol@ars.test', active: true },
    ],
    deptPeople: [], orders: [
      { id: 'o1', customer: 'Heavy Steel', mt: 20, status: 'open', a: {}, asg: { des: { sub: 'd1', name: 'Neha' } }, live: { rag: 'AMBER' } },
      { id: 'o2', customer: 'Small Job', mt: 2, status: 'open', a: {}, asg: {}, live: { rag: 'GREEN' } },
    ],
    stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
    dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
    accessRequests: [], stakeholders: [], workload: [], escalations: [], tags: [], unreadAlerts: 0,
    meta: { stages: stagesMeta, depts: ['Design', 'Purchase', 'Production', 'Dispatch'], roles: ['owner'], channels: {} },
    capabilities: { settings: true, users: true, order: true },
  };
  window.fetch = async (p, opts = {}) => {
    const url = String(p);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('/api/bootstrap')) return json(JSON.parse(JSON.stringify(snapshot)));
    if (opts.method === 'PUT' && url.includes('/api/settings')) {
      let body = null;
      try { body = JSON.parse(opts.body || '{}'); } catch { /* recorded as null */ }
      puts.push(body);
      return json({ ok: true, warnings: [], settings: { ...snapshot.settings, ...body } });
    }
    return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
  };
  const script = d.createElement('script');
  script.textContent = appJs;
  d.body.appendChild(script);
  await new Promise((r) => setTimeout(r, 400));
  window.eval("S.settingsTab = 'team'; render();");
  await new Promise((r) => setTimeout(r, 200));

  const card = () => d.querySelector('[data-assign-card]');
  ok(!!card(), 'the card is on the Team tab');
  ok(/Auto-assign work/.test(card()?.textContent || ''), 'it asks one question', 'Auto-assign work');
  const sw = d.querySelector('[data-auto-assign]');
  ok(!!sw && sw.type === 'checkbox', 'with a switch, not a table');
  ok(sw && sw.checked === false, 'and it starts off');
  ok(!d.querySelector('[data-assign]'), 'no per-step selects anywhere on the page');

  const floors = [...d.querySelectorAll('.auto-floor-h')].map((x) => x.textContent.trim());
  ok(floors.join(',') === 'Design,Purchase,Production,Dispatch', 'it lists the floors that auto-assign can serve',
    floors.join(','));

  const design = [...d.querySelectorAll('.auto-floor')].find((f) => /Design/.test(f.textContent));
  const designText = design ? design.textContent.replace(/\s+/g, ' ').trim() : '';
  ok(/Neha 1 step · 20 MT/.test(designText), 'and the work already on each desk, by steps then steel', designText);
  ok(/Ravi 0 steps/.test(designText), 'including the desk with nothing on it');
  ok(design && design.querySelector('.auto-who.next')?.textContent.trim().startsWith('Ravi'),
    'the next step is already marked against the desk with the fewest steps');
  const purchase = [...d.querySelectorAll('.auto-floor')].find((f) => /Purchase/.test(f.textContent));
  const purchaseText = purchase ? purchase.textContent.replace(/\s+/g, ' ').trim() : '';
  ok(/Amol 0 steps/.test(purchaseText), 'and an Owner given Purchase stands on the Purchase floor', purchaseText);
  ok(purchase && purchase.querySelector('.auto-who.next')?.textContent.trim().startsWith('Amol'),
    'the next Purchase step is marked against the Owner desk');

  if (sw) {
    sw.checked = true;
    sw.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 250));
  }
  ok(puts.length === 1 && puts[0]?.autoAssign === true, 'switching it on saves {autoAssign: true} on its own',
    JSON.stringify(puts[0]));
  ok((d.querySelector('[data-auto-assign]') || {}).checked === true, 'and the switch stays on after the repaint');

  window.close();
} catch (e) {
  console.log('  FAIL threw: ' + (e && e.stack ? e.stack : e));
  fails.push('threw');
}

if (fails.length) {
  console.error(`\nFAIL - auto-assign: ${fails.join('; ')}`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
