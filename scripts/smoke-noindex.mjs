/**
 * The CRM must stay out of search results.
 *
 * This exists because the header was missing from exactly one place: the
 * production asset configuration answers `/` without running the Worker, so the
 * page a crawler indexes was the one response with no headers at all. The dev
 * server runs the Worker for everything, so it looked fine everywhere except
 * where it mattered.
 *
 * The test therefore mirrors the *production* asset settings rather than the dev
 * ones, and checks three things that have to hold together:
 *
 *   · HTML carries X-Robots-Tag
 *   · JavaScript and CSS never do (they would poison a shared cache)
 *   · the Worker really does see HTML requests, which is the only reason the
 *     first point is true at all
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-index-'));
const CONFIG = join(state, 'wrangler.index.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

// Production config, verbatim - comments stripped the way wrangler does.
function readCfg(file) {
  const raw = readFileSync(file, 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(raw);
}

const prod = readCfg('wrangler.jsonc');
prod.name = 'ars-index-smoke';
prod.main = join(process.cwd(), 'dist/worker.js');
prod.assets = { ...prod.assets, directory: join(process.cwd(), 'dist/public') };
prod.d1_databases = [{ binding: 'DB', database_name: 'ars-index-smoke', database_id: 'local-index' }];
writeFileSync(CONFIG, JSON.stringify(prod, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

const fail = [];
const ok = (c, l) => { console.log(`${c ? '  ok  ' : '  FAIL'} ${l}`); if (!c) fail.push(l); };

async function head(path) {
  const res = await fetch(BASE + path, { redirect: 'manual' });
  await res.text().catch(() => '');
  return { status: res.status, h: res.headers };
}

try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  /* the config itself, so a future edit cannot quietly undo this */
  ok(prod.assets.run_worker_first === true,
    'production runs the Worker for asset requests (run_worker_first)');

  /* the page a search engine would index */
  const page = await head('/');
  ok(page.status === 200, `the app answers 200 (${page.status})`);
  ok(/noindex/.test(page.h.get('x-robots-tag') || ''),
    `HTML carries X-Robots-Tag: ${page.h.get('x-robots-tag')}`);
  ok(/nofollow/.test(page.h.get('x-robots-tag') || ''), 'it also says nofollow');
  ok(!!page.h.get('content-security-policy'), 'and the security headers are present again');

  /* a deep link renders the same shell */
  const deep = await head('/orders');
  ok(/noindex/.test(deep.h.get('x-robots-tag') || ''), 'a deep link is noindex too');

  /* assets must not be tagged */
  const js = await head('/app.js');
  ok(js.status === 200, `app.js is served (${js.status})`);
  ok(!js.h.get('x-robots-tag'), 'JavaScript is not tagged, so caches stay clean');

  const css = await head('/styles.css');
  ok(css.status === 200 && !css.h.get('x-robots-tag'), 'CSS is not tagged either');

  /* data must not be tagged, and must not be visible without a session */
  const api = await head('/api/bootstrap');
  ok(!api.h.get('x-robots-tag'), 'JSON is not tagged');
  ok(api.status === 401 || api.status === 403, `API refuses an anonymous caller (${api.status})`);

  /* robots.txt: absent is not failure, but say what it is */
  const robots = await head('/robots.txt');
  const robotsTxt = robots.status === 200 ? await (await fetch(BASE + '/robots.txt')).text() : '';
  const blocked = /disallow:\s*\/\s*$/im.test(robotsTxt);
  console.log(`    robots.txt: ${robots.status === 200 ? (blocked ? 'blocks everything' : 'present, does not block') : `absent (${robots.status})`}`);
  ok(robots.status !== 200 || blocked || /noindex/i.test(page.h.get('x-robots-tag') || ''),
    'search engines are told to stay away, by header or by robots.txt');
} catch (e) {
  fail.push(e.message);
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1200));
} finally {
  stop();
  console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
}
