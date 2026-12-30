/**
 * The Login tick: who may sign in, and what the door says when it is shut.
 *
 * Access control can carry an invented control called "Login", and it is the
 * only one the server enforces by itself. Two things had to be true for it to be
 * usable, and neither was:
 *
 *   1. Adding it must not shut the plant out. It used to arrive ticked nowhere,
 *      so every role, department and person was turned away at the sign-in
 *      screen the moment an admin invented it. A control arrives ticked for
 *      everybody now, and denying somebody is an untick somebody made.
 *   2. A person turned away must be told so. A toast over a sign-in form reads
 *      as "wrong password"; the form steps aside for an Access denied card now.
 *
 * This asserts the rule (src/plan.ts `withAccessVersion` / `seedCustomAccess`,
 * src/db.ts `loginAllowed`) and the screen (index.html + app.js in a browser).
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

let bad = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

/* ── 1. the rule ─────────────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'ars-login-'));
const root = process.cwd().replace(/\\/g, '/');
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `
  export { loginAllowed, capabilities } from '${root}/src/db';
  export { DEFAULT_ACCESS, withAccessVersion, seedCustomAccess, ACCESS_VERSION } from '${root}/src/plan';
`);
const out = join(dir, 'entry.mjs');
await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
const { loginAllowed, capabilities, DEFAULT_ACCESS, withAccessVersion, seedCustomAccess, ACCESS_VERSION } =
  await import('file://' + out);
rmSync(dir, { recursive: true, force: true });

const A = DEFAULT_ACCESS;
const user = (role, dept, sub = 'u1') => ({ sub, email: null, name: null, dept, role, active: 1 });
const LOGIN = [{ key: 'login', label: 'Login' }];

console.log('a stored matrix written before Login existed brings every door up to date');
{
  const stored = {
    accessVersion: 4,
    access: {
      owner: ['order'], admin: ['order', 'users'], manager: ['order'], editor: ['order', 'des'], viewer: [],
    },
    accessDept: { Sales: ['order', 'sal'], Design: [] },
    accessPeople: { 'u7': ['des'] },
    accessCustom: LOGIN,
  };
  const up = withAccessVersion(stored);
  ok(up.accessVersion === ACCESS_VERSION, 'the row is stamped with the rules it now follows', String(up.accessVersion));
  ok(Object.values(A).length > 0, 'the presets are still the presets');
  ok(['owner', 'admin', 'manager', 'editor', 'viewer'].every((r) => up.access[r].includes('login')),
    'every role holds the new control');
  ok(up.accessDept.Sales.includes('login') && up.accessDept.Design.includes('login'),
    'so does every department rule, empty ones included');
  ok(up.accessPeople.u7.includes('login'), 'and every personal list');
  ok(up.access.editor.includes('des') && up.accessDept.Sales.includes('sal'),
    'nothing that was ticked before was taken away');
  ok(stored.access.editor.includes('login') === false, 'and the stored value is not mutated in place');
}

console.log('\na workspace with no invented controls is left exactly as it was');
{
  const stored = { accessVersion: 4, access: { editor: ['order', 'des'] }, accessDept: { Sales: ['order'] }, accessPeople: {}, accessCustom: [] };
  const up = withAccessVersion(stored);
  ok(up.accessVersion === ACCESS_VERSION, 'the row is stamped');
  ok(!up.access.editor.includes('login'), 'and no door is invented out of nothing');
  ok(!up.accessDept.Sales.includes('login'), 'the department rules are carried through untouched');
  ok(up.accessDept.Sales.includes('order') && up.accessDept.Sales.includes('quote_write'),
    'the old Order action is retained and quotation writing is migrated');
}

console.log('\nseeding a control that already exists does not invent lists');
{
  const seeded = seedCustomAccess(undefined, undefined, undefined, ['login']);
  ok(Object.keys(seeded.access).length === 0, 'no role lists are made up');
  ok(Object.keys(seeded.accessDept).length === 0, 'no department rules are made up');
  ok(Object.keys(seeded.accessPeople).length === 0, 'no personal lists are made up');
  const twice = seedCustomAccess({ editor: ['login'] }, {}, {}, ['login']);
  ok(twice.access.editor.filter((k) => k === 'login').length === 1, 'and a key that is already there is not doubled');
}

console.log('\nthe door itself');
{
  ok(loginAllowed(user('editor', 'Design'), A, {}, [], {}) === true, 'no Login control means no gate at all');
  ok(loginAllowed(user('editor', 'Design'), A, {}, LOGIN, {}) === false, 'a Login control nothing grants turns them away');
  const withLogin = { ...A, editor: [...A.editor, 'login'] };
  ok(loginAllowed(user('editor', 'Design'), withLogin, {}, LOGIN, {}) === true, 'a role tick lets them in');
  ok(loginAllowed(user('editor', 'Design'), withLogin, {}, LOGIN, { Design: ['des'] }) === false,
    'a department rule that has its own list and not Login keeps them out, whatever the role says');
  ok(loginAllowed(user('editor', 'Design'), withLogin, {}, LOGIN, { Design: ['des', 'login'] }) === true,
    'while the same rule with Login lets them in');
  ok(loginAllowed(user('editor', 'Sales'), withLogin, {}, LOGIN, { Design: ['des'] }) === true,
    'and a rule for another floor says nothing about this one');
  ok(loginAllowed(user('owner', null), A, {}, LOGIN, {}) === false, 'ordinary owner follows the login tick');
  ok(loginAllowed(user('admin', null), A, {}, LOGIN, {}) === true, 'nor is the Admin login');
  ok(loginAllowed({ ...user('editor', null), dept: 'Super Admin' }, A, {}, LOGIN, {}) === false,
    'a department name cannot bypass the login tick');
  ok(loginAllowed(user('editor', 'Design'), withLogin, {u1:['users']}, LOGIN, {}) === false, 'Users power is not a login bypass');
  ok(loginAllowed({...user('editor', 'Design'), depts:'["Design","Sales"]'}, withLogin, {}, LOGIN,
    {Design:[], Sales:[]}, {u1:{Sales:['login']}}) === true, 'granted department participates in login like other permissions');
  ok(loginAllowed(null, A, {}, LOGIN, {}) === false, 'a stranger is still a stranger');
  ok(capabilities(user('editor', 'Design'), withLogin, {}, ['login']).login === true,
    'and the screen is told the same answer');
}

/* ── 2. the screen ───────────────────────────────────────────── */
const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

console.log('\nsign-in field grid never leaks into application forms');
{
  const start = css.indexOf('/* Sign-in fields alone use');
  const end = css.indexOf('.gate-eye {', start);
  ok(start >= 0 && end > start, 'the sign-in-only field rules exist');
  const gateRules = css.slice(start, end);
  const baseField = css.match(/\.field\s*\{[^}]*\}/)?.[0] || '';
  const fragment = `<style>${baseField} ${gateRules}</style>
    <label class="field" id="phoneField"><span>Phone</span><span class="phone-box"><input type="tel"></span></label>
    <label class="field" id="passwordField"><span>Password</span><span class="pw-wrap"><input type="password"></span></label>
    <form class="gate-form"><label class="field" id="signInField"><span>Email</span><span class="gate-fld"><input></span></label></form>`;
  const dom = new JSDOM(fragment);
  for (const id of ['phoneField', 'passwordField']) {
    const field = dom.window.document.getElementById(id);
    const style = dom.window.getComputedStyle(field);
    const label = dom.window.getComputedStyle(field.querySelector('span'));
    const input = dom.window.getComputedStyle(field.querySelector('input'));
    // 'auto' is the initial value (no forced placement); older jsdom left it empty.
    ok(!style.gridTemplateColumns.includes('16px') && (!label.gridArea || label.gridArea === 'auto') && (!input.gridArea || input.gridArea === 'auto'),
      id + ' has no narrow login icon column or forced grid placement');
  }
  const gate = dom.window.document.getElementById('signInField');
  ok(dom.window.getComputedStyle(gate).gridTemplateColumns.includes('16px'), 'sign-in retains its icon column');
  ok(dom.window.getComputedStyle(gate.querySelector('input')).gridArea === '2 / 1 / 3 / 3', 'sign-in input keeps its intended placement');
  ok(/\.gate-form \.gate-fld input \{/.test(css) || /\.gate-fld input \{/.test(css), 'mobile sign-in field override remains present');
}

console.log('\nthe sign-in screen carries an Access denied card');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/' });
  const d = dom.window.document;
  const panel = d.getElementById('gateDenied');
  ok(!!panel, 'the card is in the page');
  ok(panel && panel.hidden, 'and starts out of the way');
  ok(/System Upgrade/.test(panel ? panel.textContent : ''), 'it says System Upgrade', panel ? panel.textContent.trim().slice(0, 80) : '');
  ok(/This workspace is temporarily unavailable due to ongoing system upgrades\.\s*Please check back shortly\./.test(panel.querySelector('.gate-denied-description')?.textContent || ''), 'the card has the requested upgrade wording');
  ok(panel.querySelector('.gate-upgrade-watermark')?.textContent === '503' && panel.querySelector('.gate-upgrade-watermark')?.getAttribute('aria-hidden') === 'true', 'the reference watermark is decorative');
  ok(!!panel.querySelector('.gate-denied-badge svg') && !!panel.querySelector('.gate-denied-badge + h1'), 'the upgrade icon and badge precede the heading');
  ok(/gate-brand-top\s*\{\s*transform:\s*translateY\(-45px\)/.test(css), 'the logo sits in the sky on desktop');
  ok(/gate-card:has\(\.gate-denied:not\(\[hidden\]\)\)\s*\{\s*min-height:\s*500px/.test(css), 'the denied card keeps the spacious desktop sign-in height');
  ok(panel.getAttribute('role') === 'status' && panel.getAttribute('aria-live') === 'polite', 'the access state is announced accessibly');
  ok(!!d.getElementById('gateDeniedBack'), 'with one way back to the form');
  ok(/Access controlled by administration/i.test(panel ? panel.textContent : ''), 'the help line says access is controlled by administration');
  ok(!!panel.querySelector('.gate-denied-main + .gate-upgrade-footer #gateDeniedWhy') && !!panel.querySelector('.gate-denied-main #gateDeniedBack'), 'the administration line comes beneath the buttons');
  ok(!!panel.querySelector('#gateRefreshStatus') && !!panel.querySelector('#gateRefreshResult'), 'refresh has an accessible status message');
  ok(!!panel.querySelector('.gate-upgrade-footer [data-build-stamp]'), 'the footer has the real build stamp');
  ok(/gate-card:has\(\.gate-denied:not\(\[hidden\]\)\)[\s\S]{0,300}\.gate-tagline/.test(css) && /gate-card:has\(\.gate-denied:not\(\[hidden\]\)\)[\s\S]{0,300}\.gate-feet/.test(css), 'overlaid text is hidden only for the denied card');
  ok(/gate-denied-sub/.test(panel ? panel.innerHTML : ''), 'which is set in the quiet style, not as the headline');
  // Nothing about the tick, the screen it lives on, or who decides: that is the
  // admin's business, and the person at the door only needs the four words.
  ok(!/Login is|tick Login|Access control\b|Settings/.test(panel ? panel.textContent : ''),
    'and nothing about how the door works', panel ? panel.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
  ok(!!d.getElementById('gateDeniedWhy'), 'the grey line has its own element');
}

const signIn = async (answer, statusAnswer = () => ({ ok: true, status: 200, json: async () => ({ everyoneSignIn: false }) })) => {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  const asked = [];
  window.fetch = async (path, opts) => {
    const p = String(path);
    asked.push(p);
    if (p.includes('/api/bootstrap')) {
      return { ok: false, status: 401, json: async () => ({ error: 'unauthorized', needsSetup: false }) };
    }
    if (p.includes('/api/auth/sign-in-status')) return statusAnswer();
    if (p.includes('/api/auth/login')) {
      const body = JSON.parse((opts && opts.body) || '{}');
      return answer(body);
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  await new Promise((r) => setTimeout(r, 500));
  const d = window.document;
  const form = d.getElementById('loginForm');
  form.querySelector('input[name=email]').value = 'ravi@ars.test';
  form.querySelector('input[name=password]').value = 'Ravi@123';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 300));
  return { window, d, asked, form };
};

console.log('\na 403 from the server puts the reason where the password used to be');
{
  const { d, asked } = await signIn(() => ({
    ok: false,
    status: 403,
    json: async () => ({
      error: 'login_access',
      message: 'Access denied. This account may not sign in - an admin has to tick Login for you in Settings → Access control.',
    }),
  }));
  ok(asked.some((p) => p.includes('/api/auth/login')), 'the form was actually submitted');
  const gate = d.getElementById('gate');
  ok(gate && !gate.hidden, 'the gate is on screen');
  ok(d.getElementById('loginForm').hidden, 'the sign-in form has stepped aside');
  ok(d.getElementById('setupForm').hidden, 'and so has the first-run form');
  const panel = d.getElementById('gateDenied');
  ok(panel && !panel.hidden, 'the Access denied card is up');
  const why = d.getElementById('gateDeniedWhy');
  ok(why && /Access controlled by administration\./.test(why.textContent), 'with the administration help line', why ? why.textContent : '');
  ok(!/Settings|tick|Access control\b/.test(d.getElementById('gateDenied').textContent),
    'and not the server\'s sentence about ticks and screens');
  ok(!d.getElementById('toasts').textContent.trim(), 'and no toast pretending it was a wrong password',
    d.getElementById('toasts').textContent.trim().slice(0, 40));
  // Back to the form, because the tick can be turned on a minute later.
  d.getElementById('gateDeniedBack').click();
  await new Promise((r) => setTimeout(r, 50));
  ok(d.getElementById('gateDenied').hidden, 'Back hides the card again');
  ok(!d.getElementById('loginForm').hidden, 'and the form is back');
}

console.log('\nrefresh reads Everyone status without signing the user in');
{
  const deniedReply = () => ({ ok: false, status: 403, json: async () => ({ error: 'login_access' }) });
  for (const mode of ['off', 'on', 'error']) {
    const response = () => mode === 'error' ? Promise.reject(new Error('offline')) :
      { ok: true, status: 200, json: async () => ({ everyoneSignIn: mode === 'on' }) };
    const { d, asked } = await signIn(deniedReply, response);
    d.getElementById('gateRefreshStatus').click();
    await new Promise((r) => setTimeout(r, 50));
    ok(asked.includes('/api/auth/sign-in-status'), mode + ' checks the public Everyone status');
    ok(d.getElementById('loginForm').hidden === (mode !== 'on'), mode + ' only opens sign-in when Everyone is ticked');
    if (mode === 'off') ok(/still paused/.test(d.getElementById('gateRefreshResult').textContent), 'off remains on the upgrade screen');
    if (mode === 'error') ok(/Could not check/.test(d.getElementById('gateRefreshResult').textContent), 'network errors are not treated as open');
  }
}

console.log('\na wrong password still reads as a wrong password');
{
  const { d } = await signIn(() => ({
    ok: false,
    status: 401,
    json: async () => ({ error: 'bad_password', message: 'Wrong email or password' }),
  }));
  ok(d.getElementById('gateDenied').hidden, 'the Access denied card stays away');
  ok(!d.getElementById('loginForm').hidden, 'the form stays where it was');
  ok(/Wrong email or password/.test(d.getElementById('toasts').textContent), 'and the toast says what happened',
    d.getElementById('toasts').textContent.trim().slice(0, 40));
}

console.log('\nthe Access screen says what the Login tick means');
{
  ok(/Sign in is the door/.test(appJs), 'the card explains it in the workspace\'s own words');
  ok(/arrives ticked for everybody/.test(appJs), 'including what a new control does');
  // The paragraph sits inside the same guard as the control it explains, so a
  // workspace without a Login tick never reads about one.
  const note = appJs.indexOf('Sign in is the door to the whole app.');
  ok(note > 0 && /customKeys\.has\('login'\)/.test(appJs.slice(note - 400, note)),
    'and the note is only drawn when the control exists');
}

/* ── 3. the Worker ───────────────────────────────────────────────
   The rule and the screen are only half of it: what matters is the door a real
   Worker puts in front of a real account. Adding "Login" must not lock anybody
   out, unticking it must turn that person away with the right answer AND close
   the session they already had, and ticking it back must let them in again. */
{
  const { spawn } = await import('node:child_process');
  const PORT = 8831;
  const BASE = `http://127.0.0.1:${PORT}`;
  const state = mkdtempSync(join(tmpdir(), 'ars-login-worker-'));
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
  process.on('exit', () => {
    try { worker.kill('SIGTERM'); } catch { /* gone */ }
    try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
  });
  let up = false;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('\na real Worker: adding Login lets everyone in, unticking one floor shuts it');
  ok(up, 'a local Worker starts');
  if (!up) { console.log(log.slice(-500)); process.exit(1); }
  const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
  const setup = await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) });
  const oc = cookieOf(setup);
  const made = await (await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name: 'Ravi Sales', email: 'ravi@ars.test', password: 'EditorPass123!', role: 'editor', dept: 'Sales' }) })).json();
  const ravi = made.user || made;
  const signIn = (email, password = 'EditorPass123!') => fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email, password }) });
  const initialStatus = await fetch(`${BASE}/api/auth/sign-in-status`);
  ok((await initialStatus.json()).everyoneSignIn === true && /no-store/.test(initialStatus.headers.get('cache-control') || ''), 'public status reports open without caching when no Login control exists');
  const first = await signIn('ravi@ars.test');
  ok(first.status === 200, 'a Sales editor signs in on a workspace with no Login control', String(first.status));
  const rc = cookieOf(first);
  const { createRequire } = await import('node:module');
  const WebSocket = createRequire(import.meta.url)('ws');
  const socket = new WebSocket(BASE.replace('http', 'ws') + '/live', { headers: { cookie: rc, origin: BASE } });
  const socketOpened = await new Promise((resolve) => { socket.once('open', () => resolve(true)); socket.once('error', () => resolve(false)); });
  let socketClosed = false, revokedFrame = false;
  socket.on('message', (data) => { try { if (JSON.parse(String(data)).t === 'access_revoked') revokedFrame = true; } catch {} });
  socket.on('close', () => { socketClosed = true; });
  ok(socketOpened, 'the signed-in editor opens a live connection');
  // Access control belongs to the Admin login: the first-run Owner makes one,
  // and that account is the one that invents the control - the same path a real
  // shop takes.
  const adminMade = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
      role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
  ok(adminMade.status === 200, 'the owner makes an Admin, who holds Access control', String(adminMade.status));
  const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));

  // Always patch the settings as they are now: a body carried over from before
  // an earlier save would post that save's older accessCustom and quietly delete
  // the control this file is testing.
  const readSettings = async () => (await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: ac } })).json()).settings;
  const putSettings = async (patch) => {
    const cur = await readSettings();
    return fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
      body: JSON.stringify({ ...cur, ...patch }) });
  };

  // A pre-existing floor grant must not lock the person out when Login is added.
  const grantBefore = await readSettings();
  const withGrant = await putSettings({accessGrants:{...(grantBefore.accessGrants || {}),[ravi.sub]:{Store:['mat']}}});
  ok(withGrant.status === 200, 'the editor already has a granted floor');
  // The admin invents "Login" in Access control.
  const added = await putSettings({ accessCustom: [{ key: 'login', label: 'Login' }] });
  ok(added.status === 200, 'the Admin adds a Login control', String(added.status));
  const after = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: ac } })).json();
  ok((after.settings.accessCustom || []).some((d) => d.key === 'login'), 'the control is stored');
  ok((after.settings.accessGrants?.[ravi.sub]?.Store || []).includes('login'), 'new login control is seeded for pre-existing floor grants');
  await putSettings({accessGrants:{}});
  ok(['owner', 'admin', 'manager', 'editor', 'viewer'].every((r) => (after.settings.access[r] || []).includes('login')),
    'and it arrives ticked for every role - adding it locks nobody out');
  ok((after.capabilities || {}).login === true, 'the screen is told the Admin has it');
  const still = await signIn('ravi@ars.test');
  ok(still.status === 200, 'and an unticked-nobody Sales editor can still sign in', String(still.status));

  // Untick Login for the Sales floor.
  const salesRule = (after.settings.accessDept.Sales || []).filter((k) => k !== 'login');
  const shut = await putSettings({ accessDept: { ...(after.settings.accessDept || {}), Sales: salesRule } });
  ok(shut.status === 200, 'the Sales floor loses the Login tick', String(shut.status));
  const pausedStatus = await fetch(`${BASE}/api/auth/sign-in-status`);
  ok((await pausedStatus.json()).everyoneSignIn === false, 'Everyone tick is off when a live floor is unticked');
  await new Promise((resolve) => setTimeout(resolve, 250));
  ok(socketClosed || socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED, 'revoking login closes existing live connections', `readyState=${socket.readyState}`);
  ok(revokedFrame, 'revoked browser receives an immediate sign-out message');
  const stale = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: rc } });
  ok(stale.status === 401, 'the session that account already had is closed on the spot', String(stale.status));
  const denied = await signIn('ravi@ars.test');
  const deniedBody = await denied.json();
  ok(denied.status === 403 && deniedBody.error === 'login_access', 'and the door answers 403 login_access',
    String(denied.status) + ' ' + (deniedBody.error || ''));
  ok(/^Access denied\.?$/.test(deniedBody.message || ''), 'with a short sentence, not an explanation', deniedBody.message || '');
  const me = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: oc } });
  ok(me.status === 200, 'while the owner keeps its own seat');

  // A personal Users tick does not exempt a person whose login is denied.
  const powerDenied = await putSettings({ accessPeople: { [ravi.sub]: ['users', 'page_dashboard'] } });
  ok(powerDenied.status === 200, 'a personal permissions list can be saved');
  const otherOwner = await (await fetch(`${BASE}/api/users`, { method:'POST', headers:{...H,cookie:ac},
    body:JSON.stringify({name:'Another Owner',email:'other-owner@ars.test',password:'EditorPass123!',role:'owner',dept:'Sales',confirm:'AdminPass123!'}) })).json();
  ok(!!otherOwner.user?.sub, 'another Owner account exists');
  const currentGate = await readSettings();
  const noOwnerLogin = {...currentGate.access,owner:(currentGate.access.owner || []).filter(x => x !== 'login')};
  await putSettings({access:noOwnerLogin,accessPeople:{...currentGate.accessPeople,[otherOwner.user.sub]:[]}});
  const deniedOwner = await signIn('other-owner@ars.test');
  ok(deniedOwner.status === 403, 'an ordinary Owner does not bypass a denied login');
  const powerLogin = await signIn('ravi@ars.test');
  ok(powerLogin.status === 403 && (await powerLogin.json()).error === 'login_access', 'Users power does not bypass a denied login');
  ok((await fetch(`${BASE}/api/bootstrap`, {headers:{cookie:ac}})).status === 200, 'the actual Admin retains recovery access');
  ok((await signIn('owner@ars.test', 'OwnerPass123!')).status === 200, 'the original bootstrap account retains recovery access');
  await putSettings({accessPeople:{}});

  // Ticked again: the same account walks back in.
  const back = await putSettings({ accessDept: { ...(after.settings.accessDept || {}), Sales: [...salesRule, 'login'] } });
  ok(back.status === 200, 'the tick goes back on', String(back.status));
  const openStatus = await fetch(`${BASE}/api/auth/sign-in-status`);
  ok((await openStatus.json()).everyoneSignIn === true, 'Everyone tick returns on when the floor is restored');
  const again = await signIn('ravi@ars.test');
  ok(again.status === 200, 'and the Sales editor signs in again', String(again.status));
  const personalDenied = await putSettings({ accessPeople: { [ravi.sub]: ['page_dashboard'] } });
  ok(personalDenied.status === 200, 'an individual sign-in can be turned off separately');
  const everyoneStillOn = await fetch(`${BASE}/api/auth/sign-in-status`);
  const publicData = await everyoneStillOn.json();
  ok(publicData.everyoneSignIn === true && Object.keys(publicData).length === 1, 'public status reveals only the Everyone tick, not the person');
  ok((await signIn('ravi@ars.test')).status === 403, 'a personal denial is still enforced at login when Everyone is on');
  ok((await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: ac } })).status === 200, 'admin recovery remains available');
}

console.log('\nthe line under the sign-in button says who to ask');
{
  // It is the one thing a person reads when they cannot get in, so it has to be
  // one sentence, say who to go to, and not say the same thing twice.
  const dom = new JSDOM(html, { url: 'https://crm.test/' });
  const d = dom.window.document;
  const hint = d.getElementById('loginHint');
  const text = hint ? hint.textContent.replace(/\s+/g, ' ').trim() : '';
  ok(!hint.hidden && /^Accounts are managed by your administration\.$/.test(text),
    'it says who manages an account, in the words the design card uses', text);
  ok(!hint.querySelector('strong, b'), 'the administration line uses consistent weight');
  ok(!!hint.querySelector('svg.gate-note-ico'), 'and a shield beside it, not a bare paragraph');
  const login = d.getElementById('loginForm');
  ok(!/Continue to the operations workspace/i.test(login?.textContent || ''), 'the unnecessary sign-in subtitle stays removed');
  ok(!!login && !!login.querySelector('#forgotLink + button[type="submit"]'), 'password recovery appears before sign in');
  ok(!!login.querySelector('.gate-login-footer [data-build-stamp]'), 'the real build stamp sits beside the login note');
  ok(/#loginForm \.btn\.primary\.large\s*\{\s*margin:\s*7px 0 0/.test(css) && /#loginForm \.gate-rule\s*\{[^}]*margin:\s*37px 0 14px/.test(css), 'desktop sign-in action and footer have the requested breathing room');
  ok(!!d.querySelector('.gate-feet .gate-tagline'), 'the artwork caption sits at the foot of the image');
  ok(/gate-tagline::before\s*\{[^}]*width:\s*36px;\s*height:\s*2px/.test(css), 'the artwork caption uses a subtle divider instead of a dot');
  ok(/gate-card:has\(\.gate-denied:not\(\[hidden\]\)\) \.gate-panel::before/.test(css), 'the access card shares the corner decoration');
  ok(/rgba\(236, 156, 92, \.40\)/.test(css) && /rgba\(160, 135, 222, \.38\)/.test(css) && /radial-gradient\(ellipse at 75% 80%/.test(css), 'the corner has warm and lavender arcs with a soft glow');
  // The shield carries a person and a gear, drawn as one set of lines: three
  // shapes, no bitmapped icon, and nothing to load.
  const svg = hint.querySelector('svg.gate-note-ico');
  ok(svg.querySelectorAll('path, circle').length === 3 && !svg.querySelector('image'),
    'with a body, a head and the gear drawn beside them',
    svg.querySelectorAll('path, circle').length + ' shapes');

  ok(!/otherwise|ask an admin/i.test(text), 'and nothing second-guessing it in the same breath');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
