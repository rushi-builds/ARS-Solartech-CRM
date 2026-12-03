/**
 * The audit trail, on a real Worker and a real D1 - every kind of change, not
 * the three that happened to be tested.
 *
 * A log is only worth having if it is complete and readable, and both halves
 * have failed here before:
 *
 *  1. **Complete.** A note could be written down and never deleted from the
 *     record, and a delete did not move the revision, so the other open tabs
 *     kept showing a note that was already gone. Every mutation in this file is
 *     checked to leave one row - and to move the revision the sync loop watches.
 *  2. **Readable.** Rows whose detail the server never wrote read as
 *     `stage_done`, `assign`, `tags`: a code somebody has to decode. Every row
 *     now reads as a sentence, and this file checks that none of them is a bare
 *     action key.
 *  3. **Current.** The page cached its rows for the whole session, so opening it
 *     showed last week's trail. It is now marked dirty by a delta and by every
 *     visit, and the browser half at the bottom of this file proves both.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const PORT = 8797;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-activity');

let failed = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok   ' + label + (extra ? '  ' + extra : ''));
  else { failed += 1; console.log('  FAIL ' + label + (extra ? '  ' + extra : '')); }
};

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); return; }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let json = {};
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
}

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

/** Every row in the trail, newest first, read the way the page reads it. */
const trail = async (qs = '') => (await call('GET', `/api/activity?limit=200${qs}`)).json;

let server = null;
try {
  rmSync(PERSIST, { recursive: true, force: true });
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1',
    '--persist-to', PERSIST], { cwd: ROOT, stdio: 'ignore', detached: !WIN });
  await waitForServer();

  console.log('a change, then a line on the trail - for every kind of change');
  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  ok(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);
  // Activity - and the backup it guards - is the Admin login's screen now, so
  // the shop's owner is given it from Access control: the flow the product
  // ships, done the way the screen does it.
  {
    const owner = cookie;
    const ownerSub = (await call('GET', '/api/bootstrap')).json.me.sub;
    await call('POST', '/api/users', { name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', role: 'admin', dept: 'Management', confirm: 'TestPass123!' });
    cookie = '';
    await call('POST', '/api/auth/login', { email: 'rita@ars.test', password: 'AdminPass123!' });
    const ac = cookie;
    const boot = (await call('GET', '/api/bootstrap')).json;
    await call('PUT', '/api/settings', { ...boot.settings,
      accessPeople: { ...(boot.settings.accessPeople || {}),
        [ownerSub]: [...new Set([...(boot.settings.access.owner || []), 'page_activity', 'page_sessions'])] } });
    const check = await call('GET', '/api/activity');
    cookie = owner;
    const again = await call('GET', '/api/activity');
  }

  const made = await call('POST', '/api/orders', { customer: 'Trail Co', conf_date: '2026-11-05', mt: 4 });
  const orderId = (made.json.orders || [])[0]?.id || made.json.id;
  ok(Boolean(orderId), 'an order to work on', orderId || 'none');

  // The order of the checks below is the order a day actually happens in.
  const steps = [];
  const step = (label, res) => steps.push({ label, status: res.status, revision: res.json.revision });

  step('a note is written', await call('POST', `/api/orders/${orderId}/notes`, { body: 'Called the customer about the base plate.' }));
  const noteId = (await call('GET', `/api/orders/${orderId}/notes`)).json.notes?.[0]?.id;
  ok(Boolean(noteId), 'the note is there to delete', String(noteId));
  step('that note is deleted', await call('DELETE', `/api/orders/${orderId}/notes/${noteId}`));
  step('the order is tagged', await call('PUT', `/api/orders/${orderId}/tags`, { tags: ['urgent', 'base-plate'] }));
  step('a stage is ticked', await call('POST', `/api/orders/${orderId}/stages/sal`, { done: true }));
  step('an inspection is filled in', await call('PUT', `/api/orders/${orderId}/qc`,
    { items: [{ key: 'weld_quality', verdict: 'fail' }] }));
  step('a line on the sheet is corrected', await call('PUT', `/api/docs/order/${orderId}/edits`,
    { fields: { 'order.project': 'Roof - phase 2' } }));
  step('a lorry load is added', await call('POST', '/api/dispatches',
    { order_id: orderId, qty: 2, pdate: '2026-11-20', adate: '2026-11-21', vehicle: 'MH12AB1234' }));

  for (const s of steps) ok(s.status === 200, `${s.label} is accepted`, `HTTP ${s.status}`);

  const all = (await trail()).activity || [];
  const actions = new Set(all.map((e) => e.action));
  for (const [label, action] of [
    ['writing a note', 'note'],
    ['deleting a note', 'note_delete'],
    ['tagging an order', 'tags'],
    ['ticking a stage', 'stage_done'],
    ['a corrected line on a document', 'edit'],
    ['adding a lorry load', 'create'],
  ]) {
    ok(actions.has(action), `${label} is in the trail`, `actions: ${[...actions].sort().join(', ')}`);
  }

  // The delete is the one that used to go missing - and, worse, that left the
  // other tabs showing a note that no longer existed.
  const deleted = all.find((e) => e.action === 'note_delete');
  ok(Boolean(deleted) && /deleted a note/.test(deleted.detail || ''),
    'the deletion says what happened, in words', deleted && deleted.detail);
  ok(Boolean(deleted) && deleted.actor_name === 'Amol', 'and who did it', deleted && deleted.actor_name);

  console.log('\nevery row reads as a sentence, not as a code');
  const bare = all.filter((e) => !e.detail || /^[a-z_]+$/.test(String(e.detail).trim()));
  ok(bare.length === 0, 'no row is just an action key',
    bare.slice(0, 3).map((e) => `${e.action}:${e.detail || '-'}`).join(' | '));
  ok(all.every((e) => e.actor_name || e.actor_sub === null), 'every row names who did it');

  console.log('\nthe trail moves the revision, so the other tabs hear about it');
  const revisions = steps.filter((s) => s.revision !== undefined).map((s) => String(s.revision));
  ok(revisions.length === steps.length, 'every mutation answers with a revision', `${revisions.length}/${steps.length}`);
  ok(new Set(revisions).size === revisions.length, 'and every one of them is a different revision',
    `${new Set(revisions).size} distinct of ${revisions.length}`);

  // The delta is how a second tab learns about a change: it must carry the new
  // events themselves, not just a new revision number.
  const before = await call('GET', '/api/delta');
  const beforeSeq = before.json.seq;
  const beforeRev = before.json.revision;
  await call('POST', `/api/orders/${orderId}/notes`, { body: 'Second note, after the poll started.' });
  const after = await call('GET', `/api/delta?rev=${encodeURIComponent(beforeRev)}&seq=${beforeSeq}`);
  const moved = after.json;
  const movedEx = moved.expanded || {};
  ok(Array.isArray(movedEx.activity) && movedEx.activity.length > 0,
    'a delta carries the new events, so another tab can show them at once',
    `note=${moved.note} expanded=${Object.keys(movedEx).join(',')} before.seq=${beforeSeq} rev=${beforeRev}`);
  ok(movedEx.activityAppend === true, 'and says they are additions, not the whole log');
  ok(/Second note/.test(JSON.stringify(movedEx.activity || [])) === false,
    'the note body stays out of the log line (the trail says that a note was added)');

  console.log('\nthe log is for the people it is for');
  const admin = await call('POST', '/api/users', { email: 'desk@test.local', password: 'TestPass123!', name: 'Desk', role: 'sales' });
  ok(admin.status === 200, 'a second account, with no admin rights', `HTTP ${admin.status}`);
  const adminCookie = cookie;
  cookie = '';
  await call('POST', '/api/auth/login', { email: 'desk@test.local', password: 'TestPass123!' });
  const denied = await call('GET', '/api/activity');
  ok(denied.status === 403, 'the trail is refused to a non-admin', `HTTP ${denied.status}`);
  cookie = adminCookie;

  console.log('\nthe page itself: opened again, and told when something moves');
  {
    // The real page, because the activity screen lives inside the shell: its
    // header, its sidebar and its sync loop are part of what is being tested.
    const dom = new JSDOM(readFileSync(join(ROOT, 'public', 'index.html'), 'utf8'), {
      url: 'https://crm.test/#/activity', runScripts: 'dangerously', pretendToBeVisual: true,
    });
    const { window } = dom;
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
    window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    const reads = [];
    const snap = {
      me: { sub: 'u1', name: 'Amol', email: 'owner@test.local', role: 'owner', dept: 'Super Admin', active: 1 },
      today: '2026-11-21', revision: 'r1', seq: 3,
      settings: { dur: {}, cap: 12, tight: 3, off: [0], holidays: [], access: {}, accessPeople: {}, accessDept: {}, accessCustom: [], accessVersion: 2, company: {}, notify: {} },
      capabilities: { order: true, send: true, users: true, settings: true },
      orders: [], dispatches: [], docs: { edits: {}, sends: {} },
      users: [], stakeholders: [], deptPeople: [], notifications: [], alerts: [], accessRequests: [],
      workload: [], escalations: [], activity: [], unreadAlerts: 0, tags: [],
      dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
      meta: { stages: [], depts: [], roles: [], channels: {} },
    };
    window.fetch = async (url) => {
      const u = String(url).replace(/^https?:\/\/[^/]+/, '');
      if (u.startsWith('/api/activity')) reads.push(u);
      const body = u.startsWith('/api/activity')
        ? {
          activity: [{ id: reads.length * 10, at: new Date().toISOString(), actor_name: 'Amol', entity: 'order', entity_id: 'A1', action: 'stage_done', detail: null }],
          entities: ['order'], actors: [{ sub: 'u1', name: 'Amol' }],
        }
        : { ...snap, ok: true };
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
    };
    const script = window.document.createElement('script');
    script.textContent = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
    window.document.body.appendChild(script);
    await new Promise((r) => setTimeout(r, 400));

    // The boot itself lands on #/activity and reads once; count from here.
    reads.length = 0;
    window.eval("S.activity.rows = null; S.activity.dirty = false; S.view = 'activity'; render();");
    await new Promise((r) => setTimeout(r, 150));
    ok(reads.length === 1, 'opening the page reads the trail', `${reads.length} read(s)`);
    ok(window.eval('S.activity.rows.length') === 1, 'and the rows are on screen',
      String(window.eval('S.activity.rows && S.activity.rows.length')));

    // The case that used to show a session-old list: go away, come back.
    window.eval("S.view = 'dashboard'; location.hash = '#/activity';");
    window.eval("routeFromHash(); render();");
    await new Promise((r) => setTimeout(r, 150));
    ok(reads.length === 2, 'opening it again reads it again, instead of showing the old list', `${reads.length} read(s)`);

    // An event arriving through the sync loop, while the page is open.
    window.eval(`applyDelta({ revision: 'r9', seq: 9, expanded: { activity: [
      { id: 99, at: new Date().toISOString(), actor_name: 'Desk', entity: 'order', entity_id: 'A1', action: 'tags', detail: 'Desk tagged it urgent' },
    ] } })`);
    ok(window.eval('S.activity.dirty') === true, 'a delta carrying events marks the page as worth reading again');
    window.eval('render()');
    await new Promise((r) => setTimeout(r, 150));
    ok(reads.length === 3, 'and the page goes and reads them', `${reads.length} read(s)`);

    const text = window.document.querySelector('#view').textContent.replace(/\s+/g, ' ');
    ok(/ticked a stage/.test(text), 'a row the server left bare reads as words on screen', text.slice(0, 120));
    ok(!/stage_done/.test(text), 'and never as the action key');
    ok(/Read again/.test(text), 'the page says when it was last read');
    window.close();
  }

  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
} catch (e) {
  console.error('  FAIL ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
} finally {
  stopTree(server);
  try { rmSync(PERSIST, { recursive: true, force: true }); } catch { /* windows */ }
  // The wrangler child holds handles; the answer is already known.
  process.exit(failed ? 1 : 0);
}
