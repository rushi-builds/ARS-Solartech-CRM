/**
 * The live-sync smoke test has to run on Windows as well as Linux, and the two
 * places it could silently break are process control and JSON parsing — neither
 * of which fails loudly: a child that is never killed just holds a port, and a
 * parse that returns no rows looks like a missing trigger.
 *
 * This checks both, on whatever machine it runs, so a regression shows up in CI
 * even though CI is Linux.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => { failed++; console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`); };

const src = readFileSync(join(ROOT, 'scripts', 'smoke-live-sync.mjs'), 'utf8');

// 1. No shell shims. `npx` is npx.cmd on Windows and needs shell quoting.
if (/\bspawn(Sync)?\(\s*['"]npx['"]/.test(src)) bad('no npx in the smoke test', 'npx does not resolve on Windows; use node + wrangler\'s entry point');
else ok('no npx in the smoke test');

// 2. Wrangler is started through node and its own binary.
const wranglerPkg = require('wrangler/package.json');
const entry = typeof wranglerPkg.bin === 'string' ? wranglerPkg.bin : wranglerPkg.bin.wrangler;
if (src.includes("'bin', 'wrangler.js'") && entry) ok('wrangler is started through node', `(${entry})`);
else bad('wrangler is started through node', 'expected node_modules/wrangler/bin/wrangler.js');

// 3. Process groups are POSIX-only: the kill must be branched, and Windows must
//    use a tree kill, or `wrangler dev` survives and holds the port.
if (!/if\s*\(\s*WIN\s*\)/.test(src)) bad('process kill is platform-aware', 'POSIX process-group kill throws on Windows');
else if (!src.includes('taskkill')) bad('process kill is platform-aware', 'Windows needs taskkill /T to stop wrangler and its workerd child');
else ok('process kill is platform-aware', '(taskkill /T on Windows, process group elsewhere)');

// 4. No detached child on Windows (it would open its own console window).
if (!/detached:\s*!WIN/.test(src)) bad('detached only where it is supported', 'expected `detached: !WIN`');
else ok('detached only where it is supported');

// 5. The JSON parser must survive warnings printed before the payload.
const parseBody = src.slice(src.indexOf('const tryParse'), src.indexOf('return parsed[0]'));
const parse = new Function('text', parseBody + 'return parsed[0] || { results: [] };');
const cases = [
  ['clean json', '[{"results":[{"n":48}]}]'],
  ['warning first', 'Wrangler v4\n▲ deprecation\n[{"results":[{"n":48}]}]'],
  ['bracket in warning', '[warn] something\n[{"results":[{"n":48}]}]'],
  ['ansi colours', '\u001b[33m[warn]\u001b[0m x\n[{"results":[{"n":48}]}]'],
];
let parseOk = true;
for (const [label, text] of cases) {
  if (parse(text)?.results?.[0]?.n !== 48) { parseOk = false; bad('json parser: ' + label); }
}
if (parseOk) ok('json parser survives noisy output', `(${cases.length} cases)`);

// 6. The entry point really runs on this machine.
const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'wrangler', entry), '--version'], { encoding: 'utf8' });
if (r.status === 0) ok('wrangler entry point executes', `(${String(r.stdout).trim().split('\n').pop()})`);
else bad('wrangler entry point executes', String(r.stderr).slice(0, 160));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\ncross-platform helpers are sound');
