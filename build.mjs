// Bundles the Worker and prepares the deployment manifest.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const COMPAT_DATE = '2026-11-19';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

await build({
  // src/entry.ts is a thin security guard that re-exports everything in
  // src/worker.ts unchanged. To roll it back, point this at 'src/worker.ts'.
  entryPoints: ['src/entry.ts'],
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
  // code two different fingerprints - and then "is the live build the one I just
  // made?" could not be answered by comparing them.
  const normalised = bytes.toString('utf8').replace(/\r\n/g, '\n');
  hashes[name] = createHash('sha256').update(normalised).digest('hex').slice(0, 10);
}

/* What this build *is*, as a file the deployed site serves. */
const git = (args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
/* The build number on the sidebar, and why it is not simply a commit count.
 *
 * `git rev-list --count HEAD` is the honest number - it goes up by one for every
 * commit ever made. It is also a lie on a clone without history: CI checks out
 * one commit, so the count is 1 and every deploy after the first still read
 * "v2.1". That is the v2. number that stopped moving. The count is used when the
 * history is really there, and the day the commit was written is used when it is
 * not, so the figure only ever climbs and never depends on how deep the clone is.
 */
const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true';
const commits = Number(git(['rev-list', '--count', 'HEAD']) || '0');
const committed = Number(git(['log', '-1', '--format=%ct']) || '0') * 1000;
const EPOCH = Date.UTC(2026, 0, 1);
const dayNumber = committed ? Math.floor((committed - EPOCH) / 86400000) : 0;
const buildNo = !shallow && commits > 1 ? commits : Math.max(dayNumber, 1);

const version = {
  app: hashes['app.js'],
  css: hashes['styles.css'],
  sha: git(['rev-parse', '--short=8', 'HEAD']) || 'unknown',
  build: String(buildNo),
  branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
  subject: git(['log', '-1', '--format=%s']) || '',
  dirty: git(['status', '--porcelain']) ? true : false,
  built: new Date().toISOString().slice(0, 19) + 'Z',
};

const index = await readFile('public/index.html', 'utf8');
let stamped = index;
for (const [name, hash] of Object.entries(hashes)) {
  // Anchor on the exact quote and filename so a stray mention in a comment is
  // never rewritten.
  const re = new RegExp(`(href|src)=(["'])${name.replace('.', '\\.')}\\2`, 'g');
  stamped = stamped.replace(re, (_, attr, q) => `${attr}=${q}${name}?v=${hash}${q}`);
}
// Stamp the commit sha onto <body> so the on-screen build badge can show a
// value that changes with every commit/deploy, not just when app.js changes.
stamped = stamped.replace('<body>', `<body data-build="${version.sha}">`);
// Keep the sidebar's build line in sync with this commit, so the version shown
// there changes with every deploy instead of staying at a stale v1.2.
stamped = stamped.replace(/v2\.[\w.-]+ · [a-f0-9]{4,}/, `v2.${version.build} · ${version.sha}`);
if (!stamped.includes(`v2.${version.build} · ${version.sha}`)) {
  // A placeholder that drifted must not leave a build that misnames itself.
  throw new Error('index.html has no v2. placeholder to stamp with the build number');
}
await writeFile('dist/public/index.html', stamped);
await writeFile('dist/public/version.json', JSON.stringify(version, null, 2) + '\n');

console.log('assets stamped: ' + Object.entries(hashes).map(([n, h]) => `${n}?v=${h}`).join(' '));
console.log(`build: ${version.sha}${version.dirty ? ' (uncommitted changes)' : ''} on ${version.branch} - ${version.subject}`);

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
