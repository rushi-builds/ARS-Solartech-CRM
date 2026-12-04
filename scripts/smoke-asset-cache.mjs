/**
 * The deploy that does not reach the screen.
 *
 * app.js and styles.css have fixed names. A browser holding an older copy has
 * no reason to ask for it again, so a deploy lands and the tab keeps running
 * the previous file. That happened four times in a row here: `patchHtml` was on
 * the server and 0 in the browser, and the half-and-half state looked like the
 * app was broken.
 *
 * Two invariants fix it, and both are easy to lose silently:
 *
 *   1. index.html must point at a URL that changes whenever the file changes,
 *      so the new build is a new resource rather than a new payload under the
 *      same name.
 *   2. the response must say what the file is. A missing charset lets the
 *      browser guess, and the guess was Latin-1 - every em dash and the rupee
 *      sign came back mangled.
 *
 * This runs the real build and reads its actual output, because the failure
 * mode is a build step that quietly stops happening.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

console.log('building');
try {
  execFileSync('node', ['build.mjs'], { stdio: 'pipe' });
} catch (e) {
  console.log('  FAIL build threw\n' + String(e.stdout || '') + String(e.stderr || ''));
  process.exit(1);
}

console.log('\nthe deploy can actually reach the screen');
const distIndex = readFileSync('dist/public/index.html', 'utf8');
// The build hashes the text with LF endings; a Windows checkout writes CRLF to
// disk. Hashing the bytes turned that difference into a false failure here and
// nowhere else - so hash the same normalised text the build stamped.
const hash = (name) =>
  createHash('sha256')
    .update(readFileSync(`dist/public/${name}`, 'utf8').replace(/\r\n/g, '\n'))
    .digest('hex')
    .slice(0, 10);

for (const name of ['app.js', 'styles.css']) {
  const want = hash(name);
  const found = new RegExp(`${name.replace('.', '\\.')}\\?v=([a-f0-9]{10})`).exec(distIndex);
  ok(!!found, `${name} is requested with a fingerprint`, found ? found[1] : 'none');
  ok(!!found && found[1] === want, `and that fingerprint matches the file on disk`,
    found ? `${found[1]} vs ${want}` : '');
}

// A stale hash is worse than none: the browser would pin the old bytes forever.
ok(!/app\.js"(?!\?v=)/.test(distIndex.replace(/in app\.js\./g, '')), 'no unversioned app.js reference survives');
ok(!/styles\.css"(?!\?v=)/.test(distIndex), 'no unversioned styles.css reference survives');

// The copy the Worker serves must be the stamped one, not the source one.
ok(distIndex !== readFileSync('public/index.html', 'utf8'), 'the stamped HTML is what ships, not the source');
ok(existsSync('dist/public/app.js'), 'the asset itself still ships');

console.log('\nthe response says what the file is');
const worker = readFileSync('src/worker.ts', 'utf8');
ok(/charset=utf-8/.test(worker), 'a charset is applied to text responses');
ok(/immutable/.test(worker), 'fingerprinted assets are cached hard');
ok(/no-cache/.test(worker), 'everything else revalidates, so the HTML is never pinned');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
