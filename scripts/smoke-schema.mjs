/**
 * A database from an older release repairs itself.
 *
 * This is the bug the plant hit on a real upload:
 *
 *     table attachments has no column named status: SQLITE_ERROR
 *
 * The code was right. The database was old: `attachments` was created by an
 * earlier release, and the `ALTER TABLE ... ADD COLUMN` statements that add
 * `status` and the review columns live behind a fast path that answered "the
 * schema is fine" from two tables alone (`users` and `revision`). Both were
 * present, so the repair never ran on any database that already existed — and
 * every upload after that release failed with an SQL error instead of a check.
 *
 * The fast path now also reads a version, and the repair writes it only once the
 * statements have actually run. So: a current database does nothing at all, a
 * stale one is repaired on the first request, and the check is a single row.
 *
 * The fake here is deliberately dumb — it records what it was asked to run. That
 * is exactly what these assertions are about: which statements reach the
 * database, and which do not.
 */
import { build } from 'esbuild';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const out = await build({
  entryPoints: ['src/schema.ts'],
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { ensureSchema, schemaIsCurrent, SCHEMA_VERSION } = mod;

/**
 * A D1 stand-in.
 *
 * `version === null` means the `schema_meta` table does not exist yet — which is
 * every workspace deployed before this change, and the exact state that used to
 * be indistinguishable from "up to date".
 */
function fakeD1(opts = {}) {
  const ran = [];
  let version = opts.version === undefined ? null : opts.version;
  let counter = opts.counter === undefined ? 3 : opts.counter;
  const make = (sql) => {
    const rec = { sql, args: [] };
    const api = {
      __sql: sql,
      bind(...args) { rec.args = args; return api; },
      async first() {
        if (/schema_meta/.test(sql) && version === null) throw new Error('D1_ERROR: no such table: schema_meta');
        if (/schema_meta/.test(sql)) return { core: 1, counter, version };
        throw new Error('unexpected .first(): ' + sql);
      },
      async run() {
        ran.push({ sql, args: rec.args });
        if (/CREATE TABLE IF NOT EXISTS schema_meta/.test(sql) && version === null) version = 0;
        if (/INSERT INTO schema_meta/.test(sql)) version = Number(rec.args[0]) || 0;
        if (/CREATE TABLE IF NOT EXISTS revision/.test(sql) && counter === null) counter = 0;
        return { success: true };
      },
    };
    return api;
  };
  const db = {
    prepare: make,
    async batch(stmts) {
      for (const st of stmts) {
        ran.push({ sql: st.__sql || '(batch)', args: [] });
        if (/CREATE TABLE IF NOT EXISTS schema_meta/.test(st.__sql || '') && version === null) version = 0;
      }
      return [];
    },
  };
  return { db, ran, getVersion: () => version };
}

const has = (ran, needle) => ran.some((r) => String(r.sql).includes(needle));

console.log('the gate itself');
ok(schemaIsCurrent(null) === false, 'no answer from the database is not "up to date"');
ok(schemaIsCurrent({ counter: 4, version: SCHEMA_VERSION }) === true, 'a current version with a counter is up to date');
ok(schemaIsCurrent({ counter: 4, version: SCHEMA_VERSION - 1 }) === false,
  'one version behind is not up to date — this is the bug');
ok(schemaIsCurrent({ counter: 4, version: null }) === false, 'a missing version is not up to date');
ok(schemaIsCurrent({ counter: 0, version: SCHEMA_VERSION }) === false,
  'a database with no revision counter is repaired even if it claims a version');
ok(schemaIsCurrent({ counter: 4, version: SCHEMA_VERSION + 3 }) === true, 'a newer version is left alone');

console.log('\na current database does nothing at all');
{
  const f = fakeD1({ version: SCHEMA_VERSION });
  await ensureSchema(f.db);
  ok(f.ran.length === 0, 'not one statement is run on every request', `${f.ran.length} statements`);
}

console.log('\na database from before the attachment columns is repaired');
{
  const f = fakeD1({ version: null }); // schema_meta does not exist yet: every live workspace
  await ensureSchema(f.db);
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN status'), 'the missing column is added');
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN review_note'), 'and the rest of that release');
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN check_json'), 'and the drawing check columns');
  ok(has(f.ran, 'CREATE TABLE IF NOT EXISTS schema_meta'), 'the version table is created');
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version is written after the statements run', String(f.getVersion()));

  const before = f.ran.length;
  await ensureSchema(f.db);
  ok(f.ran.length === before, 'the next request takes the fast path', `${before} → ${f.ran.length}`);
}

console.log('\na database one release behind is repaired too');
{
  const f = fakeD1({ version: SCHEMA_VERSION - 1 });
  await ensureSchema(f.db);
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN status'), 'the columns added since are applied');
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version moves up');
}

console.log('\nthe counter table is still repaired first');
{
  const f = fakeD1({ version: SCHEMA_VERSION, counter: 0 });
  await ensureSchema(f.db);
  ok(has(f.ran, 'CREATE TABLE IF NOT EXISTS revision'), 'a missing counter is recreated');
  ok(f.ran[0] && /CREATE TABLE IF NOT EXISTS revision/.test(f.ran[0].sql), 'before anything else');
}

if (fail.length) { console.error(`\n${fail.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
