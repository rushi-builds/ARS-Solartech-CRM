/**
 * A new column must carry a new schema version.
 *
 * The bug this exists for: `orders.ref` was added to ALTERS without raising
 * SCHEMA_VERSION, so a live workspace answered "schema is fine" from the old
 * version number, never ran the ALTER, and every order save died on
 * "no column named ref" - an import that added nothing and said only
 * "1 skipped", and an order form that looked like it had worked.
 *
 * The rule is mechanical: DDL + ALTERS is the shape, and the shape has a
 * fingerprint. If the fingerprint changes, SCHEMA_VERSION must change with it.
 * Both numbers are recorded here, so a schema edit cannot land quietly.
 */
import { build } from 'esbuild';

const out = await build({
  entryPoints: ['src/schema.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
});
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { DDL, ALTERS, SCHEMA_VERSION } = mod;

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

const { createHash } = await import('node:crypto');
const shape = [...DDL, ...ALTERS].map((s) => String(s).replace(/\s+/g, ' ').trim()).join('\n');
const fingerprint = createHash('sha256').update(shape).digest('hex').slice(0, 16);

/* The recorded pair. When the schema changes on purpose: raise SCHEMA_VERSION,
 * then paste the new fingerprint the failure printed. */
const RECORDED = { version: 56, fingerprint: '215d6cc881f06661' };
console.log('\nthe schema shape and its version move together');
ok(Number(SCHEMA_VERSION) === RECORDED.version,
  `the version is the recorded one (${RECORDED.version})`, String(SCHEMA_VERSION));
ok(fingerprint === RECORDED.fingerprint,
  'the DDL and ALTERS are the recorded shape', `fingerprint ${fingerprint} - if this is a real schema change, bump SCHEMA_VERSION and record this fingerprint`);

// The fast path answers from the version row alone, so an older workspace that
// says "21" must not be considered current by a "22" build.
const { schemaIsCurrent } = mod;
ok(schemaIsCurrent({ schema_version: Number(SCHEMA_VERSION) }) === true, 'a current row takes the fast path');
ok(schemaIsCurrent({ schema_version: Number(SCHEMA_VERSION) - 1 }) === false, 'one version behind runs the repair');
ok(schemaIsCurrent(null) === false, 'a missing row runs the repair');

// The column that started it: it is in the schema, so an order can carry it.
ok(ALTERS.some((s) => /orders\s+ADD\s+COLUMN\s+ref\b/i.test(s)), 'orders.ref is declared in ALTERS');
ok(ALTERS.some((s) => /order_stages\s+ADD\s+COLUMN\s+changes_to\b/i.test(s)),
  'Design change requests persist their responsible recipient');
ok(ALTERS.some((s) => /order_stages\s+ADD\s+COLUMN\s+changes_rev\b/i.test(s)),
  'Design change requests persist their revision number');

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
