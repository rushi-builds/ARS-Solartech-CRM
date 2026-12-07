// Bundles the Worker and prepares the deployment manifest.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const COMPAT_DATE = '2026-11-19';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

await build({
  // Thin security guard; it re-exports worker.ts unchanged.
  entryPoints: ['src/entry.ts'],
  outfile: 'dist/worker.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  conditions: ['workerd', 'worker', 'browser'],
  external: ['cloudflare:workers'],
  minify: true,
  sourcemap: false,
  logLevel: 'info',
});

await cp('public', 'dist/public', { recursive: true });

const assets = ['app.js', 'styles.css'];
const hashes = {};
for (const name of assets) {
  const bytes = await readFile(`dist/public/${name}`);
  const normalised = bytes.toString('utf8').replace(/\r\n/g, '\n');
  hashes[name] = createHash('sha256').update(normalised).digest('hex').slice(0, 10);
}

const git = (args) => {
  try { return execFileSync('git', args, { encoding: 'utf8' }).trim(); }
  catch { return ''; }
};
const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true';
const commits = Number(git(['rev-list', '--count', 'HEAD']) || '0');
const committed = Number(git(['log', '-1', '--format=%ct']) || '0') * 1000;
const EPOCH = Date.UTC(2026, 0, 1);
const dayNumber = committed ? Math.floor((committed - EPOCH) / 86400000) : 0;
const buildNo = !shallow && commits > 1 ? commits : Math.max(dayNumber, 1);

const version = {
  app: hashes['app.js'], css: hashes['styles.css'],
  sha: git(['rev-parse', '--short=8', 'HEAD']) || 'unknown',
  build: String(buildNo), branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
  subject: git(['log', '-1', '--format=%s']) || '', dirty: git(['status', '--porcelain']) ? true : false,
  built: new Date().toISOString().slice(0, 19) + 'Z',
};

const index = await readFile('public/index.html', 'utf8');
let stamped = index;
for (const [name, hash] of Object.entries(hashes)) {
  const re = new RegExp(`(href|src)=(["'])${name.replace('.', '\\.')}\\2`, 'g');
  stamped = stamped.replace(re, (_, attr, q) => `${attr}=${q}${name}?v=${hash}${q}`);
}
stamped = stamped.replace('<body>', `<body data-build="${version.sha}">`);
stamped = stamped.replace(/v2\.[\w.-]+ · [a-f0-9]{4,}/, `v2.${version.build} · ${version.sha}`);
if (!stamped.includes(`v2.${version.build} · ${version.sha}`)) throw new Error('index.html has no v2. placeholder to stamp with the build number');
await writeFile('dist/public/index.html', stamped);
await writeFile('dist/public/version.json', JSON.stringify(version, null, 2) + '\n');
console.log('assets stamped: ' + Object.entries(hashes).map(([n, h]) => `${n}?v=${h}`).join(' '));
console.log(`build: ${version.sha}${version.dirty ? ' (uncommitted changes)' : ''} on ${version.branch} - ${version.subject}`);

await writeFile('dist/manifest.json', JSON.stringify({ entrypoint: 'worker.js', compatibilityDate: COMPAT_DATE, modules: [{ name: 'worker.js', type: 'esm', path: './worker.js' }], assetsDirectory: './public', spa: true }, null, 2));
console.log('built dist/worker.js + dist/public + dist/manifest.json');
