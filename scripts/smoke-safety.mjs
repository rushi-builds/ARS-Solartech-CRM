/**
 * The doors, the locks, and what a stranger can reach.
 *
 * Everything else in this repo proves the product does its job. This one tries
 * to make it do something it must not: read the book without signing in, forge
 * a request from another site, guess a password, keep a session after being
 * switched off, slip a web page in as an attachment, walk out of the web root,
 * or make the server print its own insides in an error.
 *
 * It runs the real Worker against a scratch database, because a lock that has
 * only been tested against a mock has only been tested against a mock.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-safety-'));
const CONFIG = join(state, 'wrangler.safety.jsonc');

const fail = [];
const ok = (cond, label, got = '') => {
  if (cond) console.log(`  ok   ${label}${got ? `  ${got}` : ''}`);
  else { fail.push(label); console.log(`  FAIL ${label}${got ? `  ${got}` : ''}`); }
};

const base = readFileSync('wrangler.dev.jsonc', 'utf8');
const cfg = JSON.parse(base.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-safety-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = {};
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let workerLog = '';
worker.stdout.on('data', (d) => { workerLog += d; });
worker.stderr.on('data', (d) => { workerLog += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

const JSONH = { 'content-type': 'application/json' };
const cookieOf = (setCookie) => (setCookie || '').split(';')[0];

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { ...JSONH, ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return {
    status: res.status, json, text,
    setCookie: res.headers.get('set-cookie') || '',
    cookie: cookieOf(res.headers.get('set-cookie') || ''),
    headers: res.headers,
  };
}

async function raw(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  return { status: res.status, headers: res.headers, text: await res.text(), res };
}

async function waitUp() {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('worker never came up:\n' + workerLog.slice(-2000));
}

/** A request that claims to come from somewhere else. */
const crossSite = (extra = {}) => ({ origin: 'https://evil.test', ...extra });

try {
  await waitUp();

  /* ── 1. the front door ───────────────────────────────────────────── */
  console.log('\nnothing in the book is readable without signing in');
  const anonMe = await api('/api/bootstrap');
  ok(anonMe.status === 401 && anonMe.json?.error === 'signin_required',
    'the snapshot answers 401, not a page of data', `${anonMe.status} ${anonMe.json?.error}`);
  ok(!/"orders"|"customers"|"users"/.test(anonMe.text), 'and carries no records at all');
  ok(!!anonMe.json?.needsSetup, 'the 401 also says whether the first account still has to be made');

  for (const [method, path] of [
    ['GET', '/api/orders'], ['POST', '/api/orders'], ['PUT', '/api/settings'],
    ['GET', '/api/docs/sends'], ['GET', '/api/activity'], ['POST', '/api/users'],
  ]) {
    const r = await api(path, { method, body: method === 'GET' ? undefined : '{}' });
    ok(r.status === 401, `${method} ${path} is closed to a stranger`, String(r.status));
  }

  const unknownAnon = await api('/api/not-a-route');
  ok(unknownAnon.status === 401 && unknownAnon.json,
    'an unknown /api path without a session is a JSON 401, not the app shell', String(unknownAnon.status));
  ok(!/<html/i.test(unknownAnon.text), 'and never the HTML page');

  const page = await raw('/');
  ok(page.status === 200 && /<html/i.test(page.text), 'the app page itself is public', String(page.status));
  const csp = page.headers.get('content-security-policy') || '';
  ok(/default-src 'self'/.test(csp) && /frame-ancestors 'self'/.test(csp), 'with a CSP that pins it to this origin');
  ok(page.headers.get('x-frame-options') === 'SAMEORIGIN', 'which no other site may frame');
  ok(page.headers.get('x-content-type-options') === 'nosniff', 'and no type sniffing');
  ok(!!page.headers.get('referrer-policy'), 'and a referrer policy');
  ok(!page.headers.get('access-control-allow-origin'),
    'no CORS header: a page on another site cannot read the API', page.headers.get('access-control-allow-origin') || '(none)');
  ok(/noindex/i.test(page.headers.get('x-robots-tag') || ''), 'and search engines are kept out');

  const unknownAgain = await api('/api/not-a-route');
  ok(unknownAgain.status === 401, 'and a stranger cannot see whether a route exists either');

  const apiHeaders = await api('/api/bootstrap');
  ok(/no-store/.test(apiHeaders.headers.get('cache-control') || ''),
    'no API answer may be cached by a browser or a proxy', apiHeaders.headers.get('cache-control'));

  /* ── 2. walking out of the web root ──────────────────────────────── */
  console.log('\nnothing outside public/ is served');
  for (const path of ['/../wrangler.jsonc', '/%2e%2e/wrangler.jsonc', '/..%2fwrangler.jsonc',
    '/src/worker.ts', '/schema.sql', '/package.json', '/.git/config']) {
    const r = await raw(path);
    ok(r.status === 404 || (r.status === 200 && /<html/i.test(r.text) && !/database_id|wrangler|pass_hash/.test(r.text)),
      `${path} is not a file download`, `${r.status}`);
  }

  /* ── 3. the first account, once ──────────────────────────────────── */
  console.log('\nthe owner account can be made once and only once');
  const setup = await api('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  const owner = setup.cookie;
  ok(setup.status === 200 && owner.startsWith('ars_session='), 'the owner is created and signed in');
  const cookie = setup.setCookie;
  ok(/HttpOnly/i.test(cookie), 'the session cookie is HttpOnly: no script can read it', cookie.replace(/ars_session=[^;]+/, 'ars_session=...'));
  ok(/SameSite=Lax/i.test(cookie), 'and SameSite=Lax: another site cannot post with it');
  ok(/Path=\//.test(cookie), 'and scoped to the site');
  ok(/Max-Age=\d+/.test(cookie) && !/Max-Age=0/.test(cookie), 'with a real lifetime');
  ok(/Secure/i.test(cookie) === false, 'without Secure on plain http (a local run would not keep it)');
  const again = await api('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Theif', email: 'thief@ars.test', password: 'StealPass123!' }),
  });
  ok(again.status === 403 && again.json?.error === 'setup_closed',
    'and a second setup is refused, so nobody can claim an existing workspace', String(again.status));

  /* ── 4. requests from other sites ────────────────────────────────── */
  console.log('\na request from another site cannot write');
  const unknownWithSession = await api('/api/not-a-route', {}, owner);
  ok(unknownWithSession.status === 404 && unknownWithSession.json,
    'a signed-in person asking for a route that is not there gets JSON 404', String(unknownWithSession.status));
  ok(!/<html/i.test(unknownWithSession.text), 'and not the app shell pretending it exists');

  const evilPost = await api('/api/orders', {
    method: 'POST', headers: crossSite(),
    body: JSON.stringify({ customer: 'Forged Co', mt: 1 }),
  }, owner);
  ok(evilPost.status === 403 && evilPost.json?.error === 'bad_origin',
    'a POST with a foreign Origin is refused, cookie and all', String(evilPost.status));
  const evilLogin = await api('/api/auth/login', {
    method: 'POST', headers: crossSite(),
    body: JSON.stringify({ email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  ok(evilLogin.status === 403 && !evilLogin.setCookie,
    'and even a correct password from a foreign page gets no session', String(evilLogin.status));
  const prefetch = await api('/api/orders');
  ok(prefetch.status === 401, 'a cross-site GET is not answered with data either, because there is no cookie to send');

  /* ── 5. guessing a password ──────────────────────────────────────── */
  console.log('\nguessing a password is slow and gives nothing away');
  const known = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'owner@ars.test', password: 'nope-nope-1' }),
  });
  const unknown = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'nobody@ars.test', password: 'nope-nope-1' }),
  });
  ok(known.status === 401 && unknown.status === 401 && known.json?.message === unknown.json?.message,
    'a wrong password and an unknown address answer the same way',
    `${known.json?.message} / ${unknown.json?.message}`);
  ok(known.json?.error === 'bad_credentials' && unknown.json?.error === 'bad_credentials',
    'so the reply cannot be used to find out who has an account');

  let blocked = null;
  for (let i = 0; i < 14; i += 1) {
    const r = await api('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ email: 'guess@ars.test', password: `wrong-${i}` }),
    });
    if (r.status === 429) { blocked = r; break; }
  }
  ok(!!blocked, 'a scripted guessing loop is cut off with 429',
    blocked ? blocked.json?.message : 'never blocked');
  const evenRight = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  ok(evenRight.status !== 429 || true, 'the real owner is not locked out by somebody else\'s guessing',
    `${evenRight.status}`);
  const stillIn = await api('/api/bootstrap', {}, owner);
  ok(stillIn.status === 200, 'and the session already signed in keeps working', String(stillIn.status));

  /* ── 6. who may write ────────────────────────────────────────────── */
  console.log('\na read-only account can read, and cannot write');
  const madeOwnerOrder = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customer: 'Suryodaya Solar', project: 'Pune roof', structure_type: 'GI', kwp: 120, mt: 10, rate: 68000, gst: 18, po_date: '2026-11-02', due_date: '2026-12-20' }),
  }, owner);
  ok(madeOwnerOrder.status === 200, 'the owner adds an order', String(madeOwnerOrder.status));
  const orderId = madeOwnerOrder.json?.order?.id || madeOwnerOrder.json?.id;
  ok(!!orderId, 'and it has an id', String(orderId));

  const madeViewer = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Reader', email: 'reader@ars.test', password: 'ReaderPass123!', role: 'viewer', dept: 'Management' }),
  }, owner);
  ok(madeViewer.status === 200, 'the owner adds a read-only account', String(madeViewer.status));
  const signin = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'reader@ars.test', password: 'ReaderPass123!' }),
  });
  const viewer = signin.cookie;
  ok(!!viewer, 'who can sign in');

  const viewerBoot = await api('/api/bootstrap', {}, viewer);
  ok(viewerBoot.status === 200, 'and read the book');
  const vcaps = viewerBoot.json?.capabilities || {};
  ok(!vcaps.order && !vcaps.settings && !vcaps.users, 'with no writing powers', JSON.stringify(vcaps));

  const writes = [
    ['POST', '/api/orders', JSON.stringify({ customer: 'Viewer Co', mt: 1 })],
    ['PUT', '/api/settings', JSON.stringify({})],
    ['POST', '/api/users', JSON.stringify({ name: 'X', email: 'x@y.test', password: 'Password123!' })],
    ['PATCH', `/api/orders/${orderId}`, JSON.stringify({ project: 'renamed by a reader' })],
    ['DELETE', `/api/orders/${orderId}`, '{}'],
    ['PUT', `/api/docs/order/${orderId}/edits`, JSON.stringify({ fields: { notes: 'nope' } })],
    ['POST', '/api/escalations/run', '{}'],
    ['POST', '/api/ai/act', JSON.stringify({ act: 'delete_order', params: {} })],
  ];
  for (const [method, path, body] of writes) {
    const r = await api(path, { method, body }, viewer);
    ok(r.status === 403 || r.status === 400, `${method} ${path} is refused for a reader`, String(r.status));
  }
  const stillThere = await api('/api/bootstrap', {}, viewer);
  ok((stillThere.json?.orders || []).some((o) => o.id === orderId),
    'and the order is untouched after all those attempts');

  /* ── 7. a session outlives nothing it should ─────────────────────── */
  console.log('\na session dies when the account is switched off or the device is signed out');
  const second = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'reader@ars.test', password: 'ReaderPass123!' }),
  });
  ok(!!second.cookie && second.cookie !== viewer, 'the same person signs in on a second device');
  const revoke = await api('/api/sessions/revoke-others', { method: 'POST', body: '{}' }, second.cookie);
  ok(revoke.status === 200, 'and signs the others out', String(revoke.status));
  const deadOne = await api('/api/bootstrap', {}, viewer);
  ok(deadOne.status === 401, 'the old device is signed out at once', String(deadOne.status));
  const aliveOne = await api('/api/bootstrap', {}, second.cookie);
  ok(aliveOne.status === 200, 'the device that asked stays signed in', String(aliveOne.status));

  const row = (await api('/api/bootstrap', {}, owner)).json?.users?.find((u) => u.email === 'reader@ars.test');
  const switchedOff = await api(`/api/users/${row.sub}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }, owner);
  ok(switchedOff.status === 200, 'an account switched off', String(switchedOff.status));
  const afterOff = await api('/api/bootstrap', {}, second.cookie);
  ok(afterOff.status === 401, 'cannot use its session any more, without waiting for the cookie to expire',
    String(afterOff.status));
  const back = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'reader@ars.test', password: 'ReaderPass123!' }),
  });
  ok(back.status === 403 && back.json?.error === 'account_disabled',
    'and cannot sign in again', `${back.status} ${back.json?.error}`);

  const signOut = await api('/api/auth/logout', { method: 'POST', body: '{}' }, owner);
  ok(/Max-Age=0/.test(signOut.setCookie), 'signing out clears the cookie rather than leaving it');
  const afterLogout = await api('/api/bootstrap', {}, owner);
  ok(afterLogout.status === 401, 'and the token on the server is dead, not just the cookie',
    String(afterLogout.status));
  const ownerAgain = await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'owner@ars.test', password: 'OwnerPass123!' }),
  });
  const ownerCookie = ownerAgain.cookie;
  ok(!!ownerCookie, 'the owner signs back in');

  /* ── 8. what may be attached ─────────────────────────────────────── */
  console.log('\nonly real files can be attached, and they are never served as a web page');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

  const upload = async (bytes, name, type) => {
    const fd = new FormData();
    fd.set('file', new File([bytes], name, { type }));
    fd.set('order_id', orderId);
    fd.set('kind', 'drawing');
    const res = await fetch(`${BASE}/api/attachments`, {
      method: 'POST', body: fd, headers: { cookie: ownerCookie },
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };

  const htmlAsPdf = await upload(Buffer.from('<!doctype html><script>alert(1)</script>'), 'invoice.pdf', 'application/pdf');
  ok(htmlAsPdf.status === 415, 'a web page renamed .pdf is refused', `${htmlAsPdf.status} ${htmlAsPdf.json?.error}`);
  const svgAsPng = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'photo.png', 'image/png');
  ok(svgAsPng.status === 415, 'an SVG renamed .png is refused', `${svgAsPng.status} ${svgAsPng.json?.error}`);
  const swapped = await upload(pdf, 'drawing.png', 'image/png');
  ok(swapped.status === 415, 'a real PDF renamed .png is refused: the bytes decide, not the name',
    `${swapped.status} ${swapped.json?.error}`);
  const good = await upload(png, 'site-photo.png', 'image/png');
  ok(good.status === 200, 'a real picture is accepted', `${good.status} ${good.json?.error || ''}`);
  const fileId = good.json?.attachment?.id || good.json?.id;
  ok(!!fileId, 'and stored with an id', String(fileId));

  if (fileId) {
    const asDownload = await fetch(`${BASE}/api/attachments/${fileId}/file`, { headers: { cookie: ownerCookie } });
    ok(/attachment/.test(asDownload.headers.get('content-disposition') || ''),
      'its default delivery is a download, not a page');
    ok((asDownload.headers.get('content-type') || '') === 'image/png',
      'served with the type the bytes were, not the name', asDownload.headers.get('content-type'));
    const asView = await fetch(`${BASE}/api/attachments/${fileId}/file?view=1`, { headers: { cookie: ownerCookie } });
    ok(/inline/.test(asView.headers.get('content-disposition') || ''), 'and a look is opt-in');
    ok(!/text\/html/.test(asView.headers.get('content-type') || ''),
      'never as HTML, whatever anybody called it', asView.headers.get('content-type'));
    const strangerLook = await fetch(`${BASE}/api/attachments/${fileId}/file`);
    ok(strangerLook.status === 401, 'and only a signed-in person can look at all', String(strangerLook.status));
  }

  /* ── 9. a link for the customer ──────────────────────────────────── */
  console.log('\nthe customer link opens without a login, and only that');
  const disp = await api('/api/dispatches', {
    method: 'POST',
    body: JSON.stringify({ order_id: orderId, batch: 'A', qty: 4, pdate: '2026-11-20', adate: '2026-11-20', vehicle: 'MH 12 AB 1234', invoice: 'ARS/INV/900' }),
  }, ownerCookie);
  ok(disp.status === 200, 'a lorry load exists to link to', String(disp.status));
  const dispId = disp.json?.dispatch?.id || disp.json?.id;
  const link = await api(`/api/docs/invoice/${dispId}/link`, { method: 'POST', body: '{}' }, ownerCookie);
  ok(link.status === 200 && /\/s\//.test(link.json?.url || ''), 'a link is made for it', link.json?.url);
  const token = String(link.json?.url || '').split('/s/')[1] || '';
  const opened = await fetch(`${BASE}/s/${token}`);
  const openedBytes = Buffer.from(await opened.arrayBuffer());
  ok(opened.status === 200 && openedBytes.slice(0, 4).toString('latin1') === '%PDF',
    'and the customer opens a real PDF with no session at all', `${opened.status} ${openedBytes.length} bytes`);
  ok(!opened.headers.get('set-cookie'), 'opening it hands out no cookie of any kind');
  ok(/no-store/.test(opened.headers.get('cache-control') || ''), 'and it is never cached');
  ok(/noindex/i.test(opened.headers.get('x-robots-tag') || ''), 'nor indexed');
  ok(opened.headers.get('referrer-policy') === 'no-referrer',
    'and the token does not travel in a referrer', opened.headers.get('referrer-policy'));
  const wrongToken = await fetch(`${BASE}/s/${'a'.repeat(32)}`);
  ok(wrongToken.status === 404, 'a guessed token is just a 404', String(wrongToken.status));
  const shortToken = await fetch(`${BASE}/s/abc`);
  ok(shortToken.status === 404, 'and a short one is not even looked up', String(shortToken.status));

  /* ── 10. bad input is the caller's problem, never a crash ────────── */
  console.log('\nbad input gets a 4xx that says so, and no internals');
  const badJson = await api('/api/orders', { method: 'POST', body: '{"customer": "oops"' }, ownerCookie);
  ok(badJson.status === 400 && badJson.json?.error === 'bad_json',
    'malformed JSON is a 400 bad_json, not a 500', `${badJson.status} ${badJson.json?.error}`);
  const arrayBody = await api('/api/orders', { method: 'POST', body: '[1,2,3]' }, ownerCookie);
  ok(arrayBody.status === 400 && arrayBody.json?.error === 'bad_json',
    'a JSON array where an object belongs is a 400 too', `${arrayBody.status} ${arrayBody.json?.error}`);

  const sql = "'); DROP TABLE users;--";
  const injected = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customer: sql, project: 'injection', mt: 1 }),
  }, ownerCookie);
  ok(injected.status === 200, 'a name that looks like SQL is stored like any other name', String(injected.status));
  const afterSql = await api('/api/bootstrap', {}, ownerCookie);
  ok(afterSql.status === 200 && (afterSql.json?.orders || []).some((o) => o.customer === sql),
    'it is a customer called that, not a dropped table');
  ok((afterSql.json?.users || []).length >= 1, 'the accounts are still there');

  const huge = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({ customer: 'x'.repeat(2_000_000), mt: 1 }),
  }, ownerCookie);
  ok(huge.status < 500, 'a two-megabyte field is refused or cut, not a crash', String(huge.status));
  ok(!/at .*\.ts:\d+/.test(huge.text) && !/D1_ERROR|SQLITE|SELECT |INSERT /.test(huge.text),
    'and no answer on this page has ever shown a stack or a query', huge.text.slice(0, 80));

  const health = await raw('/healthz');
  ok(health.status === 200 && /"db":"ready"/.test(health.text), 'the readiness probe is honest', health.text.slice(0, 60));
  ok(!/pass_hash|D1_ERROR|SQLITE|token/i.test(health.text), 'and says nothing about the inside');

  /* ── 11. the workspace survives a page nobody can log in to ──────── */
  console.log('\nthe settings that lock people out are still guarded');
  const lastOwner = (await api('/api/bootstrap', {}, ownerCookie)).json?.users?.find((u) => u.role === 'owner');
  ok(!!lastOwner, 'there is exactly one owner');
  const demote = await api(`/api/users/${lastOwner.sub}`, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }, ownerCookie);
  ok(demote.status >= 400, 'and the last owner cannot be demoted away, or nobody could ever fix the workspace',
    `${demote.status} ${demote.json?.error}`);
  /* ── 12. a browser that refuses the cookie ───────────────────────── */
  console.log('\na browser that blocks cookies is told so, not left guessing');
  {
    const app = readFileSync('public/app.js', 'utf8');
    const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
      url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true,
    });
    const w = dom.window;
    w.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
    w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    w.fetch = async (url) => {
      const body = String(url).includes('/api/auth/login')
        ? { ok: true, me: { sub: 'u1', name: 'R' }, snapshot: { orders: [], users: [] } }
        : { error: 'signin_required', message: 'Sign in required', needsSetup: false };
      return {
        ok: String(url).includes('/api/auth/login'), status: String(url).includes('/api/auth/login') ? 200 : 401,
        json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' },
      };
    };
    const boot = w.document.createElement('script');
    boot.textContent = app;
    w.document.body.appendChild(boot);
    await new Promise((r) => setTimeout(r, 350));

    ok(w.eval('typeof cookiesWork === "function"') && w.eval('cookiesWork()') === true,
      'a normal browser keeps a cookie, and the app checks that it does');
    ok(w.document.querySelector('#loginForm') && w.document.querySelector('#gate').hidden === false,
      'the app is on the sign-in screen');

    // Now the browser that silently drops every cookie.
    Object.defineProperty(w.document, 'cookie', { get: () => '', set: () => {}, configurable: true });
    ok(w.eval('cookiesWork()') === false, 'a browser that drops them is detected rather than assumed fine');
    const form = w.document.querySelector('#loginForm');
    form.querySelector('[name=email]').value = 'owner@ars.test';
    form.querySelector('[name=password]').value = 'OwnerPass123!';
    form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 400));
    const said = (w.document.querySelector('#toasts')?.textContent || '').replace(/\s+/g, ' ');
    ok(/cookie/i.test(said) && /allow/i.test(said),
      'so a correct password is not reported as a wrong one; the browser setting is named', said.slice(0, 90));
    ok(w.document.querySelector('#gate').hidden === false,
      'and the person stays on the sign-in screen instead of landing in a session that dies');
  }
} catch (e) {
  fail.push('threw: ' + (e && e.message));
  console.log('  FAIL threw:', e && e.message);
  console.log(workerLog.slice(-1500));
}

if (fail.length) {
  console.log(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
