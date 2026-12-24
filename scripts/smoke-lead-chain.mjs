// Enquiry -> quotation -> order: the paper moves the pipeline, forwards only, never out of an end.
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = join(mkdtempSync(join(tmpdir(), 'lead-chain-')), 'sales.mjs');
await build({ entryPoints: ['src/sales.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const { leadAfterQuote: f, quoteMoveTick, QUOTE_CLAIM_SQL, QUOTE_RECLAIM_SQL, QUOTE_RELEASE_SQL } = await import(pathToFileURL(out).href);
let fails = 0;
const ok = (c, m) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fails++; };

for (const s of ['new', 'contacted', 'measured']) ok(f(s, 'made', false).stage === 'quoted', `a quotation made for a ${s} lead moves it to Quoted`);
for (const s of ['quoted', 'won', 'lost']) ok(f(s, 'made', false).stage === null, `a quotation never moves a ${s} lead`);
for (const s of ['new', 'contacted', 'measured', 'quoted']) {
  const r = f(s, 'ordered', false);
  ok(r.stage === 'won' && r.link, `an order from a ${s} lead wins it and links it`);
}
ok(f('won', 'ordered', false).stage === null && f('won', 'ordered', false).link, 'a lead already won is linked without moving');
ok(f('lost', 'ordered', false).stage === null && !f('lost', 'ordered', false).link, 'a lost lead is never reopened by an order');
ok(f('quoted', 'ordered', true).stage === null && !f('quoted', 'ordered', true).link, 'a lead that already has an order keeps it');
// permissions: the paper needs the same tick the same move needs by hand
ok(quoteMoveTick('made') === 'lfup' && quoteMoveTick('ordered') === 'lwon', 'Quoted needs the Follow-up tick; Won needs Close deals');

// duplicate orders: the claim is one statement, so only one of two clicks can win
let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { /* older Node: the SQL checks are skipped, the rest ran */ }
if (sqlite) {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec("CREATE TABLE quotes (id TEXT, order_id TEXT); INSERT INTO quotes VALUES ('q1', NULL), ('q2', ''), ('q3', 'OLD')");
  const claim = db.prepare(QUOTE_CLAIM_SQL);
  ok(claim.run('O1', 'q1').changes === 1 && claim.run('O2', 'q1').changes === 0, 'of two simultaneous claims on one quotation only the first wins');
  ok(claim.run('O3', 'q2').changes === 1, 'an empty order id counts as unclaimed');
  ok(db.prepare(QUOTE_RECLAIM_SQL).run('O4', 'q3', 'WRONG').changes === 0 && db.prepare(QUOTE_RECLAIM_SQL).run('O4', 'q3', 'OLD').changes === 1, 'a stale claim is taken over only from its exact id');
  ok(db.prepare(QUOTE_RELEASE_SQL).run('q1', 'NOT-MINE').changes === 0 && db.prepare(QUOTE_RELEASE_SQL).run('q1', 'O1').changes === 1, 'a failed attempt gives back only its own claim');
} else console.log('  skip SQL claim checks (node:sqlite not available)');

console.log(`\n${fails ? fails + ' failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
