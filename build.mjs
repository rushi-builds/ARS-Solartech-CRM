// Bundles the Worker and prepares the deployment manifest.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const COMPAT_DATE = '2026-11-19';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

await build({
  entryPoints: ['src/worker.ts'],
  outfile: 'dist/worker.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  conditions: ['workerd', 'worker', 'browser'],
  // Provided by the runtime, not by node_modules. esbuild must leave it alone
  // or the bundle fails on a module that only exists inside workerd.
  external: ['cloudflare:workers'],
  minify: true,
  sourcemap: false,
  logLevel: 'info',
});

await cp('public', 'dist/public', { recursive: true });

/**
 * Give index.html a fingerprint of the assets it loads.
 *
 * app.js and styles.css have fixed names, so a browser that already holds one
 * keeps using it until something forces a refetch. Four deploys in a row landed
 * while the tab was still running the old file: the code was live, the DOM said
 * otherwise, and the resulting half-and-half looked like the app itself was
 * broken. A hash in the URL makes the old and the new genuinely different
 * resources, so the new one is simply the one the HTML points at.
 */
const assets = ['app.js', 'styles.css'];
const hashes = {};
for (const name of assets) {
  const bytes = await readFile(`dist/public/${name}`);
  hashes[name] = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
}
const index = await readFile('public/index.html', 'utf8');
let stamped = index;
for (const [name, hash] of Object.entries(hashes)) {
  // Anchor on the exact quote and filename so a stray mention in a comment is
  // never rewritten.
  const re = new RegExp(`(href|src)=(["'])${name.replace('.', '\\.')}\\2`, 'g');
  stamped = stamped.replace(re, (_, attr, q) => `${attr}=${q}${name}?v=${hash}${q}`);
}
await writeFile('dist/public/index.html', stamped);
console.log('assets stamped: ' + Object.entries(hashes).map(([n, h]) => `${n}?v=${h}`).join(' '));

await writeFile(
  'dist/manifest.json',
  JSON.stringify(
    {
      entrypoint: 'worker.js',
      compatibilityDate: COMPAT_DATE,
      modules: [{ name: 'worker.js', type: 'esm', path: './worker.js' }],
      assetsDirectory: './public',
      spa: true,
    },
    null,
    2,
  ),
);

console.log('built dist/worker.js + dist/public + dist/manifest.json');
