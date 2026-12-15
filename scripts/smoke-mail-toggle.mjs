#!/usr/bin/env node
/**
 * The mail switches must save when they are clicked.
 *
 * "Skip people who have nothing to read" is the switch that decides whether a
 * person with nothing assigned hears from the CRM at all. It looked like it did
 * nothing: clicking it changed a checkbox, showed no message, and the next reload
 * put it back. It was not broken in the Worker - a PUT with
 * `digestOnlyWithWork: false` has always saved - it was never *sent*: only the
 * small Save button in the corner of the card sent anything, and a switch with no
 * feedback is indistinguishable from a switch that does not work.
 *
 * Two halves, because the failure lived between them:
 *   1. the card: clicking the switch must send a PUT that carries the new value,
 *      say so on screen, and hold that value across the re-render;
 *   2. the Worker: that value must survive a reload.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

/* ── 1. the card ──────────────────────────────────────────────────────── */
console.log('clicking a mail switch sends the change');

const appJs = readFileSync('public/app.js', 'utf8');
const bootstrap = {
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1, accessControl: true },
  today: '2026-11-25', revision: '1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: {}, accessPeople: {}, accessCustom: [],
    notify: {
      email: true, whatsapp: false, webhook: '', escalate: 2,
      digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', urgent: true,
      leadership: ['owner'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, true, true, true, true, true, true], mailMute: [],
      digestOnlyWithWork: true,
    },
  },
  users: [
    { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 },
    { sub: 'u2', name: 'Ravi', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
  ],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Design'], roles: ['owner'], channels: { email: true } },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
const puts = [];
// The stored record, as the Worker would hold it. A card posts only the keys it
// owns now, so the mock answers like the server does: the whole record, with the
// sent keys laid over it. Answering with the posted body alone made a one-key
// save look like a settings wipe.
let stored = JSON.parse(JSON.stringify(bootstrap.settings));
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/api/bootstrap')) return json({ ...JSON.parse(JSON.stringify(bootstrap)), settings: JSON.parse(JSON.stringify(stored)) });
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    let body = null;
    try { body = JSON.parse(opts.body || '{}'); } catch { /* recorded as null */ }
    puts.push(body);
    stored = { ...stored, ...(body || {}) };
    return json({ ok: true, warnings: [], settings: JSON.parse(JSON.stringify(stored)), note: 'delta', revision: '2', seq: 1, changes: {} });
  }
  return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
};
const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 350));

const toggle = () => d.querySelector('[data-notify="digestOnlyWithWork"]');
ok(!!toggle(), 'the skip switch is on the card');
ok(toggle()?.checked === true, 'and starts on, as stored');

// Turn it off, exactly as a click does.
toggle().checked = false;
toggle().dispatchEvent(new window.Event('change', { bubbles: true }));
await new Promise((r) => setTimeout(r, 120));

ok(puts.length === 1, 'one click sends one save', `${puts.length}`);
ok(puts[0]?.notify?.digestOnlyWithWork === false, 'and the save carries the new value',
  JSON.stringify(puts[0]?.notify?.digestOnlyWithWork));
ok(/Everyone gets the briefing/.test(d.body.textContent || ''), 'the screen says what changed');
ok(toggle()?.checked === false, 'the switch stays off after the card re-renders');

// And back on.
toggle().checked = true;
toggle().dispatchEvent(new window.Event('change', { bubbles: true }));
await new Promise((r) => setTimeout(r, 120));
ok(puts.length === 2 && puts[1]?.notify?.digestOnlyWithWork === true, 'turning it back on saves that too');
ok(/Only people with something to read/.test(d.body.textContent || ''), 'and says so');

// The other switches behave the same way; a switch that only some of them save
// is the same bug for whoever clicks the exception. The three under the master
// are tried while it is on - that is the only time they are theirs to switch.
for (const key of ['digest', 'urgent']) {
  const el = d.querySelector(`[data-notify="${key}"]`);
  if (!el) { ok(false, `${key} switch exists`); continue; }
  const was = el.checked;
  el.checked = !was;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  const last = puts[puts.length - 1];
  ok(last?.notify?.[key] === !was, `${key} saves on click`, JSON.stringify(last?.notify?.[key]));
}
{
  const el = d.querySelector('[data-notify="email"]');
  ok(!el.disabled, 'the master is there to be clicked');
}

/* The master switch is the section, not one more row in it.
 *
 * "System Paused" sitting above three lit switches is a lie an operator reads at
 * a glance, and the old card told it. One click on the master must carry the
 * three kinds with it in a single save - four separate writes could land
 * half-applied - and the switches on screen must agree with the pill. */
{
  const master = () => d.querySelector('[data-notify="email"]');
  const kids = () => ['digest', 'urgent', 'digestOnlyWithWork']
    .map((k) => d.querySelector(`[data-notify="${k}"]`));
  const pill = () => (d.querySelector('[data-mail-status]')?.textContent || '').trim();

  // Children are the master's while it is off: shown off, and not switchable.
  master().checked = false;
  master().dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 160));
  const off = puts[puts.length - 1];
  ok(puts.length > 0 && off?.notify?.email === false, 'the master saves itself off');
  ok(['digest', 'urgent', 'digestOnlyWithWork'].every((k) => off?.notify?.[k] === false),
    'and takes every kind off in the same save, not a second one',
    JSON.stringify(['digest', 'urgent', 'digestOnlyWithWork'].map((k) => off?.notify?.[k])));
  const before = puts.length;
  ok(kids().every((el) => el && el.checked === false),
    'the switches on screen are off too, not just the stored value',
    kids().map((el) => el && el.checked).join(','));
  ok(/Paused/.test(pill()), 'and the status pill says the system is paused', pill());
  ok(kids().every((el) => el && el.disabled), 'while the master is off its three switches are disabled, not live controls');
  ok(/nothing is sent/i.test(d.body.textContent || ''), 'the screen says what that means');

  // The people list is part of the section too: paused means every row is off
  // and unclickable, and the same save mutes the roster - so nothing below the
  // master is lit while it says "System Paused".
  {
    const rows = [...d.querySelectorAll('[data-mail-person]')];
    ok(rows.length > 0, 'the people list is on the card', String(rows.length));
    ok(rows.every((el) => el.checked === false), 'every person switch reads off with the master',
      rows.map((el) => el.checked).join(','));
    ok(rows.every((el) => el.disabled), 'and none of them can be switched while it is paused');
    ok((off?.notify?.mailMute || []).length === 2, 'the save mutes the whole roster',
      JSON.stringify(off?.notify?.mailMute));
  }

  master().checked = true;
  master().dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 160));
  const on = puts[puts.length - 1];
  ok(puts.length === before + 1, 'switching it back on is one save again', String(puts.length - before));
  {
    const rows = [...d.querySelectorAll('[data-mail-person]')];
    ok(rows.every((el) => el.checked === true), 'and hands every person their switch back on',
      rows.map((el) => el.checked).join(','));
    ok(rows.every((el) => !el.disabled), 'live controls again');
    ok((on?.notify?.mailMute || []).length === 0, 'with the roster un-muted in the same save',
      JSON.stringify(on?.notify?.mailMute));
  }
  ok(['digest', 'urgent', 'digestOnlyWithWork'].every((k) => on?.notify?.[k] === true),
    'and brings every kind back with it');
  ok(kids().every((el) => el && el.checked === true), 'the switches come back on too',
    kids().map((el) => el && el.checked).join(','));
  ok(/Active/.test(pill()), 'and the pill says active', pill());

  // Turning the last kind off means nothing will ever be sent - the master has
  // to admit that rather than glowing over an empty section. The admin report is
  // a kind too: as long as it is lit, mail really is still going out.
  // Every kind on the card. The three event kinds joined the list, so the loop
  // has to switch them off too - otherwise "the last kind off" is not the last.
  for (const k of ['digest', 'urgent', 'digestOnlyWithWork', 'adminReport', 'adminInstant', 'salesMail', 'turnMail']) {
    const el = d.querySelector(`[data-notify="${k}"]`);
    el.checked = false;
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
  }
  const last = puts[puts.length - 1];
  ok(last?.notify?.email === false, 'the last kind switched off switches the master off with it');
  ok(d.querySelector('[data-notify="email"]').checked === false, 'and the master shows it');
  ok(/Paused/.test((d.querySelector('[data-mail-status]')?.textContent || '')), 'and the pill agrees');

  // Leave the workspace as it was, so the Worker half below starts from on.
  master().checked = true;
  master().dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 160));
}

// A person, not a master switch: the same silent no-save applied to the list.
{
  const person = d.querySelector('[data-mail-person="u2"]');
  ok(!!person, 'each person has their own switch');
  if (person) {
    const before = puts.length;
    person.checked = false;
    person.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    const last = puts[puts.length - 1];
    ok(puts.length === before + 1, 'switching one person off saves immediately', `${puts.length - before} save(s)`);
    ok(Array.isArray(last?.notify?.mailMute) && last.notify.mailMute.includes('u2'),
      'and their sub is in the muted list', JSON.stringify(last?.notify?.mailMute));
    ok(/get no mail/.test(d.body.textContent || ''), 'and the screen says so');
  }
}

/* ── 2. the Worker ────────────────────────────────────────────────────── */
console.log('\nand the Worker keeps it');
const PORT = 8816;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-toggle-'));
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const cfgPath = join(state, 'wrangler.toggle.jsonc');
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
// The config lives in a temp folder, so every path inside it must be absolute.
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', cfgPath,
  '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: process.cwd(), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (x) => { log += x; });
worker.stderr.on('data', (x) => { log += x; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

let up = false;
for (let i = 0; i < 120; i += 1) {
  try { if ((await fetch(BASE + '/healthz')).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (up) {
  const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const setup = await fetch(BASE + '/api/auth/setup', { method: 'POST', headers: H,
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
  const boot = await (await fetch(BASE + '/api/bootstrap', { headers: { cookie } })).json();
  ok(boot.settings.notify.digestOnlyWithWork === true, 'it starts on, by default');

  const put = async (on) => fetch(BASE + '/api/settings', { method: 'PUT', headers: { ...H, cookie },
    body: JSON.stringify({ ...boot.settings, notify: { ...boot.settings.notify, digestOnlyWithWork: on } }) });
  await put(false);
  const off = await (await fetch(BASE + '/api/bootstrap', { headers: { cookie } })).json();
  ok(off.settings.notify.digestOnlyWithWork === false, 'off survives a reload');
  await put(true);
  const on = await (await fetch(BASE + '/api/bootstrap', { headers: { cookie } })).json();
  ok(on.settings.notify.digestOnlyWithWork === true, 'and on survives a reload');
}

if (!up) console.log(log.slice(-400));
if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
