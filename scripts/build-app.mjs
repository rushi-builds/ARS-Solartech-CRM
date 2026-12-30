/**
 * Assemble public/app.js from its parts.
 *
 * The page script used to be one 29k-line file. It now lives in
 * public/app-parts/ as numbered, contiguous sections of the original
 * file, in the original order: concatenating the parts in filename
 * order reproduces public/app.js byte for byte. The browser still
 * loads one fixed-name app.js (build.mjs fingerprints it), and the
 * smoke scripts that read or execute public/app.js see exactly the
 * same text as before.
 *
 * Edit a part, then run this (npm run build does it first). To check
 * without writing:  node scripts/build-app.mjs --check
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = 'public/app-parts';
const parts = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
if (!parts.length) { console.error('no parts found in ' + dir); process.exit(1); }
const joined = parts.map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('');

if (process.argv.includes('--check')) {
  const current = readFileSync('public/app.js', 'utf8');
  if (current !== joined) {
    console.error('public/app.js is not the concatenation of public/app-parts/*.js');
    console.error('Run: node scripts/build-app.mjs');
    process.exit(1);
  }
  console.log(`app.js in sync with ${parts.length} parts`);
} else {
  writeFileSync('public/app.js', joined);
  console.log(`app.js assembled from ${parts.length} parts (${joined.length} chars)`);
}
