// Bundles the Worker and prepares the deployment manifest.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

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
  // Hash the text with one line ending. A Windows checkout writes CRLF and a
  // Linux build writes LF for the same file, so a raw byte hash gave the same
  // code two different fingerprints — and then "is the live build the one I just
  // made?" could not be answered by comparing them.
  const normalised = bytes.toString('utf8').replace(/\r\n/g, '\n');
  hashes[name] = createHash('sha256').update(normalised).digest('hex').slice(0, 10);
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

/* What this build *is*, as a file the deployed site serves.
 *
 * The fingerprints say which assets are live; this says which commit they came
 * from, and whether the tree that built them had uncommitted edits. "I deployed
 * but nothing changed" is the question this answers without a browser: fetch
 * /version.json from the site and compare it with `git log -1`. */
const git = (args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
const version = {
  app: hashes['app.js'],
  css: hashes['styles.css'],
  sha: git(['rev-parse', '--short=8', 'HEAD']) || 'unknown',
  branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
  subject: git(['log', '-1', '--format=%s']) || '',
  dirty: git(['status', '--porcelain']) ? true : false,
  built: new Date().toISOString().slice(0, 19) + 'Z',
};
await writeFile('dist/public/version.json', JSON.stringify(version, null, 2) + '\n');

console.log('assets stamped: ' + Object.entries(hashes).map(([n, h]) => `${n}?v=${h}`).join(' '));
console.log(`build: ${version.sha}${version.dirty ? ' (uncommitted changes)' : ''} on ${version.branch} — ${version.subject}`);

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
