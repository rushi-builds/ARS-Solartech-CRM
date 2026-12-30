/**
 * Nothing may be shared between requests.
 *
 * The assistant failed with "This promise was created by a request that has
 * since ended, so it can never settle". The cause was not the assistant: the
 * schema bootstrap cached its own promise in a module-level variable, so a
 * second request awaited a promise the first one had created. Cloudflare only
 * allows that with `handle_cross_request_promise_resolution`, and without the
 * flag the await never returns.
 *
 * Two things are checked here, because the bug has two shapes:
 *
 *   1. no module-level promise is stored and awaited again (the actual bug)
 *   2. no module-level mutable flag decides whether work happens (the same
 *      hazard with the promise hidden: isolate-wide state that request A
 *      writes and request B reads)
 */
import { readFileSync, readdirSync } from 'node:fs';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const files = readdirSync('src').filter((f) => f.endsWith('.ts'));
const src = Object.fromEntries(files.map((f) => [f, readFileSync(`src/${f}`, 'utf8')]));

console.log('no request shares a promise with another');
const offenders = [];
for (const [name, text] of Object.entries(src)) {
  text.split('\n').forEach((line, i) => {
    // `let x: Promise<...>` or `let x = ...promise` at module scope (column 0)
    if (/^(let|var)\s+\w+\s*:\s*Promise</.test(line) || /^(let|var)\s+\w+\s*=\s*null;?\s*$/.test(line) && /Promise/.test(text.slice(0, 4000))) {
      offenders.push(`${name}:${i + 1}  ${line.trim()}`);
    }
  });
}
ok(offenders.length === 0, 'no module-level promise cache', offenders.join(' | ') || '');

console.log('\nand no isolate-wide flag decides whether work runs');
// A module-level boolean that is set inside a function is the same hazard with
// the promise hidden: request A writes it, request B reads it.
const flags = [];
for (const [name, text] of Object.entries(src)) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (!/^(let|var)\s+\w+\s*=\s*(false|true|0|null)\s*;/.test(line)) return;
    const varName = line.match(/^(?:let|var)\s+(\w+)/)[1];
    // used and assigned somewhere else in the file => mutable isolate state
    const uses = lines.filter((l) => l.includes(varName) && l.trim() !== line.trim()).length;
    if (uses > 0) flags.push(`${name}:${i + 1}  ${varName}  (${uses} other uses)`);
  });
}
ok(flags.length === 0, 'no module-level mutable flag', flags.join(' | ') || '');

console.log('\nthe bootstrap is awaited in the request that needs it');
ok(/export async function ensureSchema\(/.test(src['schema.ts'] || ''),
  'ensureSchema is a plain async function, not a memoised promise');
ok(/const ensureSchemaOnce = \(db: D1Database\) => ensureSchema\(db\)/.test(src['schema.ts'] || ''),
  'and the Worker calls it directly');
ok(/const revRow = await ensureSchemaOnce\(c\.env\.DB\);\s*\n\s*if \(revRow\) c\.set\('revRow', revRow\);/.test(src['routes-identity.ts'] || ''),
  'once per request, and keeps the row it read instead of asking again');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
