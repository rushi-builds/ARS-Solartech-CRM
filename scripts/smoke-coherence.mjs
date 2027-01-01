#!/usr/bin/env node
/**
 * One person, three surfaces, one answer.
 *
 * The promise this file exists to test is not "the code runs" but "the screen,
 * the server and the mail agree". Those are three different places to keep the
 * same fact, and every permission bug this app has had was one of them telling a
 * different story:
 *
 *   · a tick in Access control that the Worker never reads (it saves, it shows,
 *     nothing changes);
 *   · a button the browser offers that the server refuses, or worse, a control
 *     the server would accept that the screen never shows;
 *   · a decision that only lands after a reload, so the person watching the
 *     screen believes the save did nothing.
 *
 * So every check below is a comparison, never an assertion about one side:
 * `caps[action]` (what the screen draws) is compared with the status the same
 * account gets from the endpoint that does the work, for six accounts that
 * between them cover every role and the departments that matter.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-coherence-'));
const CONFIG = join(state, 'wrangler.coherence.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-coherence-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = {};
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
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const JSONH = { 'content-type': 'application/json' };
const day = (k) => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const owner = cookieOf(setup.setCookie);
  const post = (p, b, ck = owner) => api(p, { method: 'POST', headers: JSONH, body: JSON.stringify(b) }, ck);
  const put = (p, b, ck = owner) => api(p, { method: 'PUT', headers: JSONH, body: JSON.stringify(b) }, ck);
  const patch = (p, b, ck = owner) => api(p, { method: 'PATCH', headers: JSONH, body: JSON.stringify(b) }, ck);

  const mkUser = async (name, email, role, dept) => (await post('/api/users', {
    name, role, dept, email, password: 'Passw0rd!aa',
    // The owner's own password, because an admin is a promotion.
    confirm: 'OwnerPass123!',
  })).json?.user;

  const people = {
    admin: await mkUser('Rita Admin', 'rita@ars.test', 'admin', 'Management'),
    sales: await mkUser('Sam Sales', 'sam@ars.test', 'editor', 'Sales'),
    design: await mkUser('Dina Design', 'dina@ars.test', 'editor', 'Design'),
    qc: await mkUser('Quinn QC', 'quinn@ars.test', 'editor', 'QA / QC'),
    viewer: await mkUser('Vic Viewer', 'vic@ars.test', 'viewer', 'Management'),
    manager: await mkUser('Mohan Manager', 'mohan@ars.test', 'manager', 'Management'),
  };
  ok(Object.values(people).every((p) => p && p.sub), 'six accounts were created, one per role in play',
    Object.entries(people).map(([k, v]) => `${k}:${!!v?.sub}`).join(' '));

  const signIn = async (email) => cookieOf((await post('/api/auth/login',
    { email, password: 'Passw0rd!aa' }, '')).setCookie);
  const jar = {};
  for (const [k, p] of Object.entries(people)) jar[k] = await signIn(p.email);
  jar.owner = owner;
  ok(Object.values(jar).every(Boolean), 'each of them can sign in');

  // An order to hang the stage, approve and delete probes on.
  const made = await post('/api/orders', { customer: 'Coherence Solar', mt: 3, kwp: 60,
    conf_date: day(10), due_date: day(40), sales_owner: 'Sam Sales' });
  ok(made.status === 200 && !!made.json?.id, 'the owner raised an order to work on', made.text.slice(0, 120));
  const orderId = made.json?.id || 'ARS-1';
  const spare = await post('/api/orders', { customer: 'Spare Solar', mt: 1, kwp: 10,
    conf_date: day(9), due_date: day(30), sales_owner: 'Sam Sales' });
  const spareId = spare.json?.id || 'ARS-2';

  const capsOf = async (ck) => ((await api('/api/bootstrap', {}, ck)).json?.capabilities) || {};

  /**
   * What the screen promises, next to what the server does.
   *
   * Each probe is written to fail *after* the permission check - an empty body,
   * a missing field - so a 403 means "the guard said no" and any other status
   * means "the guard said yes and the handler got as far as reading the body".
   * The settings probe sends the settings that are already stored, so a check
   * cannot quietly rewrite them.
   */
  const current = (await api('/api/bootstrap', {}, owner)).json.settings;
  const PROBES = [
    ['order', (ck) => post('/api/orders', {}, ck)],
    ['users', (ck) => post('/api/users', {}, ck)],
    ['settings', (ck) => put('/api/settings', current, ck)],
    ['delete', (ck) => api(`/api/orders/${spareId}`, { method: 'DELETE', headers: JSONH, body: '{}' }, ck)],
    ['approve', (ck) => post(`/api/orders/${orderId}/approval`, {}, ck)],
    // A stage tick promises the stage action, not the separate right to join its
    // assignee list. Claim also requires active department membership (and
    // excludes Owner/Admin accounts), so probe the write endpoint here instead.
    ['des', (ck) => post(`/api/orders/${orderId}/stages/des`, { date: day(1) }, ck)],
    ['sal', (ck) => post(`/api/orders/${orderId}/stages/sal`, { date: day(1) }, ck)],
  ];

  console.log('\nwhat the screen offers is what the server allows - for every role');
  for (const [name, ck] of Object.entries(jar)) {
    const caps = await capsOf(ck);
    const wrong = [];
    for (const [action, call] of PROBES) {
      const res = await call(ck);
      // Final approval has one extra door the cap alone does not describe:
      // the sales owner of the order may sign off their own order without the
      // approve tick (the screen shows that person the button for that order).
      // The probe order is Sam Sales' own, so for the sales account the server
      // rightly lets this probe past the guard.
      const allowed = caps[action] === true || (action === 'approve' && ck === jar.sales);
      const refused = res.status === 403;
      if (allowed === refused) wrong.push(`${action}: screen ${allowed ? 'yes' : 'no'} / server ${res.status}`);
    }
    ok(wrong.length === 0, `${name} - seven actions, one answer`, wrong.join('; '));
  }

  console.log('\na read-only account reads - notes and tags are writes');
  {
    // The three routes that carry a note or a tag had no check at all, so a
    // Viewer's browser could write into a live order even though the buttons
    // that would do it were hidden. "Viewer" is the role that promises the
    // person claims no work, so the server has to hold that line itself.
    const viewer = jar.viewer;
    const canRead = await api(`/api/orders/${orderId}/notes`, {}, viewer);
    ok(canRead.status === 200 && Array.isArray(canRead.json?.notes),
      'a viewer can still read the conversation on an order', String(canRead.status));

    const wroteNote = await post(`/api/orders/${orderId}/notes`, { body: 'Viewer was here' }, viewer);
    ok(wroteNote.status === 403, 'but the server refuses their note, not just the missing button',
      `${wroteNote.status} ${wroteNote.text.slice(0, 90)}`);

    const wroteTag = await put(`/api/orders/${orderId}/tags`, { tags: ['rush'] }, viewer);
    ok(wroteTag.status === 403, 'and their tag', `${wroteTag.status} ${wroteTag.text.slice(0, 90)}`);

    const salesTag = await put(`/api/orders/${orderId}/tags`, { tags: ['rush'] }, jar.sales);
    ok(salesTag.status === 200 && (salesTag.json?.tags || []).includes('rush'),
      'a Sales editor tags the order they work',
      `${salesTag.status} ${JSON.stringify(salesTag.json?.tags)}`);

    // The QC inspector holds `qc` and not `order` - order entry is Sales' - and
    // recording the verdict is their whole job. So the rule is "works here at
    // all", not "may raise an order".
    const qcNote = await post(`/api/orders/${orderId}/notes`,
      { body: 'Joint welded, gauge reading 42', verdict: 'pass' }, jar.qc);
    ok(qcNote.status === 200 && !!qcNote.json?.id, 'the QC inspector records a verdict without order entry',
      `${qcNote.status} ${qcNote.text.slice(0, 90)}`);

    const noteId = qcNote.json?.id;
    const salesDel = await api(`/api/orders/${orderId}/notes/${noteId}`,
      { method: 'DELETE', headers: JSONH, body: '{}' }, jar.sales);
    ok(salesDel.status === 403, "somebody else's entry stays theirs: only the author or an admin removes it",
      String(salesDel.status));
    const adminDel = await api(`/api/orders/${orderId}/notes/${noteId}`,
      { method: 'DELETE', headers: JSONH, body: '{}' }, jar.admin);
    ok(adminDel.status === 200, 'and an admin can', `${adminDel.status} ${adminDel.text.slice(0, 90)}`);
  }

  console.log('\nthe same person on the next request, not after a reload');
  {
    const before = await capsOf(jar.sales);
    ok(before.order === true, 'a Sales editor may raise an order to begin with');
    const settings = (await api('/api/bootstrap', {}, owner)).json.settings;
    const theirSub = people.sales.sub;
    // Access control is the Admin login's now, so the matrix is edited from the
    // admin's tab - but it is the same tab, and the effect is what is being read.
    const saved = await put('/api/settings', {
      ...settings,
      accessPeople: { ...(settings.accessPeople || {}), [theirSub]: [] },
    }, jar.admin);
    ok(saved.status === 200, 'the admin takes every power off that one account', saved.text.slice(0, 120));
    const after = await capsOf(jar.sales);
    ok(after.order === false, 'their own tab says so on its next request, with no sign-out');
    const tryOrder = await post('/api/orders', { customer: 'Should Not Exist' }, jar.sales);
    ok(tryOrder.status === 403, 'and the server refuses the order they could still see a moment ago',
      String(tryOrder.status));

    const back = await put('/api/settings', {
      ...settings, accessPeople: settings.accessPeople || {},
    }, jar.admin);
    ok(back.status === 200, 'putting them back is one save');
    ok((await capsOf(jar.sales)).order === true, 'and the power is theirs again with no reload');
  }

  console.log('\na change reaches the tabs that are not looking at it');
  {
    const boot = await api('/api/bootstrap', {}, jar.qc);
    const rev = boot.json?.revision;
    const seq = boot.json?.seq;
    const qcSub = people.qc.sub;
    const settings = (await api('/api/bootstrap', {}, owner)).json.settings;
    // Nothing has changed yet: the poll must say so and cost nothing.
    const quiet = await api(`/api/delta?rev=${encodeURIComponent(rev)}&seq=${seq}`, {}, jar.qc);
    ok(quiet.json?.note === 'delta' && Object.keys(quiet.json?.changes || {}).length === 0,
      'a poll with nothing to report is empty', JSON.stringify(quiet.json?.changes));

    const saved = await put('/api/settings', {
      ...settings,
      accessPeople: { ...(settings.accessPeople || {}), [qcSub]: ['des'] },
    }, jar.admin);
    ok(saved.status === 200, 'the admin gives the QC reviewer one extra power', saved.text.slice(0, 120));
    const moved = await api(`/api/delta?rev=${encodeURIComponent(rev)}&seq=${seq}`, {}, jar.qc);
    ok(moved.json?.note === 'delta' && Object.keys(moved.json?.changes || {}).length > 0,
      'the next poll on their tab carries the change, without a reload', JSON.stringify(moved.json?.changes));
    ok((moved.json?.expanded?.capabilities || {}).des === true,
      'and the change is the permission itself, not a note about it',
      JSON.stringify(moved.json?.expanded?.capabilities || {}));
  }

  console.log('\nediting who may do what: the screen rule and the server rule are the same rule');
  {
    // The Access control card is drawn for a department super admin, or for an
    // account that may hand out access - and the server must accept the matrix
    // from exactly those accounts. One of these two used to be narrower than the
    // other, which is how a Save can look applied and be dropped.
    const app = readFileSync('public/app.js', 'utf8');
    const workerSrc = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
    const dbSrc = readFileSync('src/db.ts', 'utf8');
    // Access control is the Admin login's - not an owner's by role, not a
    // department's by name. An owner only sees it once an admin ticks Users for
    // them in the matrix itself.
    ok(/const canAccess = canEditAccess\(S\.d && S\.d\.me\);/.test(app),
      'the card follows the server\'s answer, not the role',
      (app.match(/const canAccess = [^;]+;/) || [''])[0]);
    ok(!/canAccess\s*=\s*(cap\('users'\)|isDeptSuper)/.test(app),
      'and neither the admin power nor a department name opens it by itself');
    ok(/if \(String\(u\.role \|\| ''\) === 'admin'\) return true;/.test(dbSrc),
      'the Worker keeps the keys with the Admin role',
      (dbSrc.match(/export function canEditAccess[\s\S]{0,320}/) || [''])[0].split('\n')[2] || '');
    ok(/const mayEditMatrix = canEditAccess\(/.test(workerSrc),
      'and the matrix save asks the same question',
      (workerSrc.match(/const mayEditMatrix = [^;]+;/) || [''])[0]);

    const settings = (await api('/api/bootstrap', {}, owner)).json.settings;
    // A real change, not an empty list over an absent one: absent and empty both
    // mean "no personal override", so only a list with a power in it proves the
    // save was accepted rather than quietly dropped.
    const asAdmin = await put('/api/settings', { ...settings,
      accessPeople: { ...(settings.accessPeople || {}), [people.design.sub]: ['des', 'apr'] },
    }, jar.admin);
    ok(asAdmin.status === 200, 'an admin who is not in the Super Admin department can change the matrix',
      asAdmin.text.slice(0, 140));
    const asEditor = await put('/api/settings', { ...settings,
      accessPeople: { ...(settings.accessPeople || {}), [people.design.sub]: ['order', 'users'] },
    }, jar.design);
    ok(asEditor.status === 403, 'a designer cannot, even with the settings tick', String(asEditor.status));
    // The keys are the Admin login's. An Owner is not one, and gets no exception.
    const ownerSub = (await api('/api/bootstrap', {}, owner)).json.me.sub;
    const asOwner = await put('/api/settings', { ...settings,
      accessPeople: { ...(settings.accessPeople || {}), [people.viewer.sub]: ['order'] },
    }, owner);
    ok(asOwner.status === 403, 'an owner without the grant cannot change the matrix either',
      `${asOwner.status} ${asOwner.text.slice(0, 90)}`);
    // And the one way an owner may have it: the admin ticks Users for that person.
    const withOwner = await api('/api/bootstrap', {}, owner);
    const grant = await put('/api/settings', {
      ...withOwner.json.settings,
      accessPeople: { ...(withOwner.json.settings.accessPeople || {}), [ownerSub]: ['users'] },
    }, jar.admin);
    ok(grant.status === 200, 'the admin can give it to that owner', grant.text.slice(0, 90));
    const afterGrant = await api('/api/bootstrap', {}, owner);
    ok(afterGrant.json?.me?.accessControl === true, 'and their own tab says they have it now',
      String(afterGrant.json?.me?.accessControl));
    const asOwnerNow = await put('/api/settings', {
      ...afterGrant.json.settings,
      accessPeople: { ...(afterGrant.json.settings.accessPeople || {}), [people.viewer.sub]: ['order'] },
    }, owner);
    ok(asOwnerNow.status === 200, 'so the screen works for them, and only from then on',
      String(asOwnerNow.status));
    // Put it back, so the rest of this file sees the shop as it found it.
    const tidy = await api('/api/bootstrap', {}, owner);
    const { [ownerSub]: _kept, ...restPeople } = tidy.json.settings.accessPeople || {};
    await put('/api/settings', { ...tidy.json.settings, accessPeople: restPeople }, jar.admin);
  }

  console.log('\nmail reads the setting at the moment it sends, not at boot');
  {
    const settings = (await api('/api/bootstrap', {}, owner)).json.settings;
    // The mail server is the Admin login's now, so the tab - and this save - is theirs.
    await put('/api/settings', { ...settings, notify: { ...(settings.notify || {}), salesMail: false } }, jar.admin);
    const off = (await post('/api/mail/events/run', {})).json;
    ok(off?.sales === 0, 'with the new-order mail switched off the sweep sends none', String(off?.sales));
    await post('/api/orders', { customer: 'After The Switch', mt: 1, conf_date: day(8), due_date: day(30),
      sales_owner: 'Sam Sales' });
    const stillOff = (await post('/api/mail/events/run', {})).json;
    ok(stillOff?.sales === 0, 'and a brand-new order does not sneak past it', String(stillOff?.sales));
  }

  console.log('\nhanding out the keys asks for a password - and the server is the one asking');
  {
    const ownerPw = 'OwnerPass123!';
    const before = (await api('/api/users', {}, owner)).status;

    // No password: the promotion does not happen, and the account is not made.
    const noPw = await post('/api/users', { name: 'No Pass', email: 'nopass@ars.test',
      password: 'Passw0rd!aa', role: 'admin', dept: 'Management' });
    ok(noPw.status === 400 && noPw.json?.error === 'password_required',
      'creating an Admin without a password is refused', `${noPw.status} ${noPw.json?.error}`);
    const notMade = (await api('/api/bootstrap', {}, owner)).json.users
      .some((u) => u.email === 'nopass@ars.test');
    ok(notMade === false, 'and no account was left behind by the refusal');

    const wrong = await post('/api/users', { name: 'Wrong Pass', email: 'wrongpass@ars.test',
      password: 'Passw0rd!aa', role: 'admin', dept: 'Management', confirm: 'not-my-password' });
    ok(wrong.status === 403 && wrong.json?.error === 'bad_password',
      'a wrong password is refused', `${wrong.status} ${wrong.json?.error}`);

    // An editor is not a promotion: no password, no friction.
    const plain = await post('/api/users', { name: 'Plain Editor', email: 'plain@ars.test',
      password: 'Passw0rd!aa', role: 'editor', dept: 'Design' });
    ok(plain.status === 200, 'an ordinary editor needs no password', String(plain.status));
    const plainSub = plain.json?.user?.sub;

    // Moving somebody into the keys later is the same question.
    const promoteNoPw = await patch(`/api/users/${people.design.sub}`, { role: 'admin' }, owner);
    ok(promoteNoPw.status === 400, 'promoting an editor to Admin without a password is refused',
      String(promoteNoPw.status));
    const promoted = await patch(`/api/users/${people.design.sub}`, { role: 'admin', confirm: ownerPw }, owner);
    ok(promoted.status === 200 && promoted.json?.user?.role === 'admin',
      'with the owner\'s own password it goes through', String(promoted.status));

    // A demotion asks nothing: taking a power away is not the risk.
    const demote = await patch(`/api/users/${people.design.sub}`, { role: 'editor' }, owner);
    ok(demote.status === 200 && demote.json?.user?.role === 'editor',
      'demoting them again needs no password', String(demote.status));

    // The super-admin tick is a grant too, and so is the department name.
    const tickNoPw = await patch(`/api/users/${plainSub}`, { dept_admin: 1 }, owner);
    ok(tickNoPw.status === 400, 'the department super admin tick asks for a password', String(tickNoPw.status));
    const ticked = await patch(`/api/users/${plainSub}`, { dept_admin: 1, confirm: ownerPw }, owner);
    ok(ticked.status === 200 && !!ticked.json?.user?.dept_admin, 'and takes it once the password is right',
      String(ticked.status));
    // A department named Super Admin opens the same page, so naming it is a
    // grant as well - for somebody who was not one already.
    const d2 = await post('/api/users', { name: 'Dept Only', email: 'deptonly@ars.test',
      password: 'Passw0rd!aa', role: 'editor', dept: 'Design' });
    const d2sub = d2.json?.user?.sub;
    const deptNoPw = await patch(`/api/users/${d2sub}`, { dept: 'Super Admin' }, owner);
    ok(deptNoPw.status === 400, 'naming a department Super Admin asks for a password too',
      String(deptNoPw.status));
    const deptPw = await patch(`/api/users/${d2sub}`, { dept: 'Super Admin', confirm: ownerPw }, owner);
    ok(deptPw.status === 200, 'and takes it with the password', String(deptPw.status));
    // ...but a department change on somebody who is already a super admin is not
    // a new grant, so it does not ask again.
    const again = await patch(`/api/users/${plainSub}`, { dept: 'Production' }, owner);
    ok(again.status === 200, 'an ordinary department change still needs no password', String(again.status));

    // What the browser no longer does: keep a password in a file everyone gets.
    const app = readFileSync('public/app.js', 'utf8');
    ok(!/ars-role-pw|Rushi@2004|getRoleGuardPassword/.test(app),
      'the old password-in-the-page gate is gone from the app');
    ok(/askPromotionPassword/.test(app) && /confirm: confirmPw/.test(app),
      'and the role change sends the password to the server instead');
  }

  console.log('\nsettings: every field that is typed is the field that comes back');
  {
    // A settings screen can lie in a quieter way than a permission can: the save
    // returns 200, the form keeps what you typed, and the value is simply not in
    // the row - so the next reader (an invoice, a mail, a planner) uses the old
    // one. This writes a distinctive value into every kind of field the cards
    // hold and reads them all back from a fresh bootstrap.
    const base = (await api('/api/bootstrap', {}, owner)).json.settings;
    const want = JSON.parse(JSON.stringify(base));
    want.dur = { des: 6, apr: 4, pro: 11, qc: 3, dsp: 3 };
    want.cap = 13;
    want.tight = 2;
    want.off = [0, 6];
    want.holidays = ['2026-12-25'];
    want.notify = { ...want.notify, email: true, whatsapp: false, digestAt: '07:45', tz: 'Asia/Kolkata',
      mailLimit: 4, escalate: 3, testRecipient: 'probe@ars.test', digestOnlyWithWork: false,
      aiWording: true, adminInstant: true, salesMail: true, turnMail: false, adminReport: true };
    want.company = { ...(want.company || {}), name: 'ARS Probe', gstin: '27ABCDE1234F1Z5',
      address: 'Plot 1', city: 'Pune', state: 'Maharashtra', pincode: '411001', phone: '020-1234',
      email: 'office@arsprobe.test', terms: 'Payment within 30 days',
      declaration: 'Goods once sold are not taken back',
      bank: { name: 'HDFC', account: '501000123456', ifsc: 'HDFC0000123', branch: 'Baner', upi: 'ars@hdfc' } };
    // Letterhead and senders are the admin's plumbing (see Settings: the owner's
    // one tab is Planning), so the round-trip is written from that tab.
    const saved = await put('/api/settings', want, jar.admin);
    ok(saved.status === 200 && (saved.json?.warnings || []).length === 0, 'the save is accepted with no warnings',
      JSON.stringify(saved.json?.warnings || []));
    const back = (await api('/api/bootstrap', {}, owner)).json.settings;
    const lost = [];
    const same = (path, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) lost.push(`${path}: wrote ${JSON.stringify(a)} read ${JSON.stringify(b)}`); };
    for (const k of ['dur', 'cap', 'tight', 'off', 'holidays']) same(k, want[k], back[k]);
    for (const k of ['email', 'digestAt', 'tz', 'mailLimit', 'escalate', 'testRecipient', 'digestOnlyWithWork',
      'aiWording', 'adminInstant', 'salesMail', 'turnMail', 'adminReport']) same('notify.' + k, want.notify[k], back.notify?.[k]);
    for (const k of ['name', 'gstin', 'address', 'city', 'state', 'pincode', 'phone', 'email', 'terms', 'declaration']) {
      same('company.' + k, want.company[k], back.company?.[k]);
    }
    for (const k of ['name', 'account', 'ifsc', 'branch', 'upi']) same('company.bank.' + k, want.company.bank[k], back.company?.bank?.[k]);
    ok(lost.length === 0, 'and every one of them comes back from a fresh read', lost.join('; '));

    // Saving exactly what is stored must change nothing: that is what makes a
    // card that posts the whole object safe.
    const again = (await put('/api/settings', back, owner)).json?.settings;
    const drift = [];
    const walk = (a, b, path) => {
      if (JSON.stringify(a) === JSON.stringify(b)) return;
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], path ? `${path}.${k}` : k);
        return;
      }
      drift.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
    };
    walk(back, again, '');
    ok(drift.length === 0, 'a save of what is already stored is not a change', drift.slice(0, 4).join('; '));
  }
} catch (e) {
  console.log('  FAIL the run threw: ' + (e && e.message ? e.message : e));
  fails.push('run threw');
  console.log(log.slice(-1500));
}

/* ── the house hyphen ────────────────────────────────────────────
   The long dashes are the tell of a machine-written line, and the shop asked
   for the short one everywhere it reads. So nothing a person can see carries
   one: the page, the styles, the mails and the Worker's own copy. */
console.log('\nnothing a person reads carries a long dash');
{
  const files = ['public/app.js', 'public/index.html', 'public/styles.css', 'src/mail.ts', 'src/worker.ts', 'src/docs.ts', 'src/docpdf.ts'];
  for (const f of files) {
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    const found = (text.match(/[\u2013\u2014\u2015]/g) || []).length;
    ok(found === 0, `${f} uses the short hyphen`, found ? `${found} long dash(es)` : '');
  }
}

console.log(`\n${n} checks, ${fails.length} failed`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exitCode = 1;
}
stop();
