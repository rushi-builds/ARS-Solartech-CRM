// Enquiry -> quotation -> order: the paper moves the pipeline, forwards only, never out of an end.
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = join(mkdtempSync(join(tmpdir(), 'lead-chain-')), 'sales.mjs');
await build({ entryPoints: ['src/sales.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const { leadAfterQuote: f, quoteMoveTick } = await import(pathToFileURL(out).href);
let fails = 0;
const ok = (c, m) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fails++; };

for (const s of ['new', 'contacted', 'measured']) ok(f(s, 'made', false).stage === 'quoted', `a quotation made for a ${s} lead moves it to Quoted`);
for (const s of ['quoted', 'won', 'lost', 'closed']) ok(f(s, 'made', false).stage === null, `a quotation never moves a ${s} lead`);
for (const s of ['new', 'contacted', 'measured', 'quoted']) {
  const r = f(s, 'ordered', false);
  ok(r.stage === 'won' && r.link, `an order from a ${s} lead wins it and links it`);
}
ok(f('won', 'ordered', false).stage === null && f('won', 'ordered', false).link, 'a lead already won is linked without moving');
ok(f('lost', 'ordered', false).stage === null && !f('lost', 'ordered', false).link, 'a lost lead is never reopened by an order');
ok(f('closed', 'ordered', false).stage === null && !f('closed', 'ordered', false).link, 'a closed lead is never reopened by an order');
ok(f('quoted', 'ordered', true).stage === null && !f('quoted', 'ordered', true).link, 'a lead that already has an order keeps it');
// permissions: the paper needs the same tick the same move needs by hand
ok(quoteMoveTick('made') === 'lfup' && quoteMoveTick('ordered') === 'lwon', 'Quoted needs the Follow-up tick; Won needs Close deals');

console.log(`\n${fails ? fails + ' failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
