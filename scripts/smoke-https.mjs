#!/usr/bin/env node
/**
 * Always https, in every browser, on every path.
 *
 * Chrome, Safari and Edge all show "Not secure" for one reason: the document
 * arrived over http. So the Worker answers such a request with a 308 before any
 * route sees it, and every https response carries HSTS so the browser stops
 * asking. This file holds three claims to that:
 *
 *  1. the arithmetic - a plain http URL on a real host maps to the same URL over
 *     https, with its path and query, and loopback is left alone;
 *  2. the live Worker - an http request on a Host that is not loopback is a 308,
 *     and an https one is served with HSTS and a CSP that upgrades anything the
 *     page forgets;
 *  3. no http link is baked into what is served or mailed.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const ROOT = process.cwd();
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PORT = 8853;
const BASE = `http://127.0.0.1:${PORT}`;
const HOST = 'cloud.arssolartech.co.in';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* ── 1. the arithmetic, without a server ────────────────────────────────── */
const built = await build({
  entryPoints: [join(ROOT, 'src', 'https.ts')], bundle: true, write: false,
  format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const mod = await import('data:text/javascript;base64,'
  + Buffer.from(built.outputFiles[0].text).toString('base64'));
const { httpsTarget, isHttpsRequest } = mod;

console.log('where a request belongs');
const plain = new Request(`http://${HOST}/challan/DSP-001?v=2`);
ok(httpsTarget(plain) === `https://${HOST}/challan/DSP-001?v=2`,
  'plain http moves to https, keeping the path and the query', String(httpsTarget(plain)));
const root = new Request(`http://${HOST}/`);
ok(httpsTarget(root) === `https://${HOST}/`, 'the front door moves too', String(httpsTarget(root)));
ok(httpsTarget(new Request(`https://${HOST}/`)) === null, 'an https request is already home');
ok(httpsTarget(new Request('http://127.0.0.1:8787/api/bootstrap')) === null,
  'loopback - the dev server is left alone');
ok(httpsTarget(new Request('http://localhost:8787/')) === null, 'and so is localhost');
const proxied = new Request(`http://${HOST}/api/bootstrap`, { headers: { 'x-forwarded-proto': 'https' } });
ok(httpsTarget(proxied) === null, 'a proxy that already terminated TLS is not sent round again');
ok(isHttpsRequest(proxied) === true, 'and it counts as https for cookies and origins');
const http80 = new Request(`http://${HOST}:80/x`);
ok(httpsTarget(http80) === `https://${HOST}/x`,
  'a leftover :80 does not survive the move', String(httpsTarget(http80)));

console.log('\nand any link the workspace hands out');
const { forceHttpsUrl } = mod;
ok(forceHttpsUrl(`http://${HOST}`) === `https://${HOST}`, 'a mail origin set as http becomes https',
  forceHttpsUrl(`http://${HOST}`));
ok(forceHttpsUrl(`http://${HOST}/portal/`) === `https://${HOST}/portal`, 'with its path kept, minus the slash');
ok(forceHttpsUrl('http://127.0.0.1:8787') === 'http://127.0.0.1:8787',
  'the dev server keeps its own address, or every link in a local test would point at nothing');
ok(forceHttpsUrl('https://x.test/a') === 'https://x.test/a', 'an https link is left as it is');
ok(forceHttpsUrl('') === '' && forceHttpsUrl('nonsense') === 'nonsense', 'and junk is not mangled');

/* ── 2. the live Worker ─────────────────────────────────────────────────── */
const state = mkdtempSync(join(tmpdir(), 'ars-https-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-https-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };
cfg.vars = { ...(cfg.vars || {}), MAIL_ORIGIN: `http://${HOST}` };
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const running = [];
/**
 * Boot one Worker and wait for /healthz.
 *
 * `--local-upstream` is what makes the redirect testable at all: it makes the
 * Worker see the real hostname in `request.url` while the socket is still
 * loopback, which is exactly the shape of a request that reached Cloudflare
 * over plain http. `--local-protocol https` gives the other half a real TLS
 * connection, so HSTS is checked on an answer that a browser would accept it
 * from.
 */
async function boot(port, extra = [], scheme = 'http') {
  // One state directory per Worker: three dev servers on one D1 file fight over
  // the lock, and this test is about the door, not about concurrency.
  const w = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
    '--persist-to', join(state, `s${port}`), '--port', String(port), '--ip', '127.0.0.1',
    '--local-protocol', scheme, ...extra],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  running.push(w);
  let out = '';
  w.stdout.on('data', (d) => { out += d; });
  w.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(`${scheme}://127.0.0.1:${port}/healthz`)).ok) return { w, out: () => out }; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { w, out: () => out };
}
process.on('exit', () => {
  for (const w of running) { try { w.kill('SIGTERM'); } catch { /* gone */ } }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

console.log('\nthe live Worker');
// 1. the dev server itself: loopback, http, and no redirect - which is what
// every other smoke in this repository relies on.
const dev = await boot(PORT);
ok(!!dev.w, 'a local Worker starts');
if (!dev.w) { console.log(dev.out().slice(-800)); process.exit(1); }
const devPage = await fetch(`${BASE}/healthz`);
ok(devPage.status === 200, 'the dev server on loopback is not redirected', String(devPage.status));
const page = await fetch(`${BASE}/`);
const csp = page.headers.get('content-security-policy') || '';
ok(page.status === 200, 'the page itself is served', String(page.status));
ok(!page.headers.get('strict-transport-security'), 'and an http answer claims no HSTS it cannot honour');

// 2. the same Worker under its real name, over plain http: every path moves.
const plainHost = await boot(8854, ['--local-upstream', HOST]);
const moved = await fetch(`http://127.0.0.1:8854/challan/DSP-001?v=2`, { redirect: 'manual' });
ok(moved.status === 308, 'an http request on the real host is a 308, not a page', String(moved.status));
// `wrangler dev` rewrites the host and scheme of a Location header back to its
// own socket, so the scheme upgrade itself is proven by the pure check above;
// what this proves is that the answer is a redirect and that the path and the
// query survive it.
const loc = String(moved.headers.get('location') || '');
ok(loc.endsWith('/challan/DSP-001?v=2'), 'and the path and the query survive it', loc);
ok((moved.headers.get('strict-transport-security') || '').includes('max-age='),
  'the redirect carries HSTS too', String(moved.headers.get('strict-transport-security')));
const frontDoor = await fetch('http://127.0.0.1:8854/', { redirect: 'manual' });
ok(frontDoor.status === 308, 'the front door moves as well', String(frontDoor.status));
const asset = await fetch('http://127.0.0.1:8854/app.js', { redirect: 'manual' });
ok(asset.status === 308, 'and so does a static file - `run_worker_first` is what makes that possible',
  String(asset.status));
const apiMoved = await fetch('http://127.0.0.1:8854/api/bootstrap', {
  method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/json' }, body: '{}',
});
ok(apiMoved.status === 308, 'and an API call, with its method kept', String(apiMoved.status));

// 3. over real TLS: HSTS, and the cookie is Secure.
try { plainHost.w.kill('SIGTERM'); } catch { /* gone */ }
await new Promise((r) => setTimeout(r, 1200));
// `wrangler dev --local-protocol https` serves a self-signed certificate; the
// refusal has to be off before the health probe, not after it.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const tlsHost = await boot(8855, ['--local-upstream', HOST], 'https');
const securePage = await fetch(`https://127.0.0.1:8855/`);
ok(securePage.status === 200, 'an https request is served, not redirected', String(securePage.status));
ok((securePage.headers.get('strict-transport-security') || '').includes('max-age=31536000'),
  'with HSTS the browser remembers', String(securePage.headers.get('strict-transport-security')));
const secureCsp = securePage.headers.get('content-security-policy') || '';
ok(/upgrade-insecure-requests/.test(secureCsp), 'and a CSP that upgrades any accidental http subresource');
ok(/frame-ancestors 'self'/.test(secureCsp), 'and refuses to be framed by another site');
ok(/connect-src[^;]*wss:/.test(secureCsp), 'while the live channel may still open over wss');
ok(/ws:\/\/localhost:\*/.test(secureCsp), 'but ws only on loopback, for the dev server');
ok(/script-src[^;]*https:\/\/static\.cloudflareinsights\.com/.test(secureCsp),
  'and the Cloudflare analytics beacon script is allowed');
ok(/connect-src[^;]*https:\/\/cloudflareinsights\.com/.test(secureCsp),
  'while its data endpoint is allowed too');
delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;

/* ── 3. nothing http is written into what is served or mailed ───────────── */
console.log('\nno http left in the pages');
const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const appjs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
// An XML namespace is an identifier, not a fetch: Word and Excel compare it as a
// string, so `http://schemas.openxmlformats.org/...` in the .docx builder is not
// an insecure request and must not be "fixed" to https.
const NAMESPACE = /^http:\/\/(schemas\.openxmlformats\.org|schemas\.microsoft\.com|www\.w3\.org)\//;
const badIn = (src) => (src.match(/https?:\/\/[^\s"'`)<]+/g) || [])
  .filter((u) => u.startsWith('http://'))
  .filter((u) => !/^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(u))
  .filter((u) => !NAMESPACE.test(u));
ok(badIn(html).length === 0, 'the page has no http URL', badIn(html).slice(0, 3).join(' '));
ok(badIn(appjs).length === 0, 'and neither does the script', badIn(appjs).slice(0, 3).join(' '));

if (fails.length) {
  console.error('\nFAIL - https everywhere:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - plain http is a 308 in every browser, https carries HSTS, and no page or link is http');
process.exit(0);
