/**
 * A database from an older release repairs itself — and a current one costs one row.
 *
 * Two real failures live here.
 *
 * 1. The producer's upload died with
 *
 *        table attachments has no column named status: SQLITE_ERROR
 *
 *    The code was right; the database was old. `attachments` was created by an
 *    earlier release, and the `ALTER TABLE ... ADD COLUMN` statements that add
 *    `status` and the review columns sit behind a fast path that answered "the
 *    schema is fine" from two tables alone (`users`, `revision`). Both were
 *    present on every live workspace, so the repair never ran on any database
 *    that already existed.
 *
 * 2. The same fast path also demanded `revision.n > 0`. A database whose counter
 *    was legitimately zero failed that test on *every* request, so every request
 *    ran the whole repair — 30 CREATEs, 45 ALTERs, 45 triggers, each scanning
 *    sqlite_master. That is a silent five-thousand-row request, forever, and the
 *    shape of a runaway rows-read bill.
 *
 * So the check is now one row: `revision` carries the change counter, the schema
 * version and the newest audit id, and the repair writes the version only after
 * the statements have actually run.
 *
 * The fake here is deliberately dumb — it records what it was asked to run. That
 * is exactly what these assertions are about: which statements reach the
 * database, which do not, and how many rows the caller has to pay for.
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
const { ensureSchema, schemaIsCurrent, SCHEMA_VERSION, ALTERS, DDL } = mod;

/**
 * A D1 stand-in.
 *
 * `version === null` means the counter row has neither `schema_version` nor
 * `events_seq` — which is every workspace deployed before this change, and the
 * exact state that used to be indistinguishable from "up to date". Reading those
 * columns throws, which is how the repair path is entered.
 */
function fakeD1(opts = {}) {
  const ran = [];
  let version = opts.version === undefined ? null : opts.version;
  let seq = opts.seq === undefined ? 0 : opts.seq;
  const counter = opts.counter === undefined ? 3 : opts.counter;
  let reads = 0;
  let calls = 0;
  const make = (sql) => {
    const rec = { sql, args: [] };
    const api = {
      __sql: sql,
      bind(...args) { rec.args = args; return api; },
      async first() {
        calls += 1;
        if (!/FROM revision WHERE id = 1/.test(sql)) throw new Error('unexpected .first(): ' + sql);
        reads += 1;
        if (version === null) throw new Error('D1_ERROR: no such column: schema_version');
        return { n: counter, schema_version: version, events_seq: seq };
      },
      async all() {
        calls += 1;
        if (!/pragma_table_info/.test(sql)) throw new Error('unexpected .all(): ' + sql);
        // `columns: null` means this runtime has no table-valued pragma, which is
        // the case the fallback exists for.
        if (opts.columns === null) throw new Error('D1_ERROR: no such table: pragma_table_info');
        const rows = [];
        for (const [tbl, cols] of Object.entries(opts.columns || {})) {
          for (const col of cols) rows.push({ tbl, col });
        }
        return { results: rows };
      },
      async run() {
        calls += 1;
        ran.push({ sql, args: rec.args });
        if (/CREATE TABLE IF NOT EXISTS revision/.test(sql)) {
          if (version === null) version = 0;
        } else if (/ALTER TABLE revision ADD COLUMN schema_version/.test(sql)) {
          if (version === null) version = 0;
        } else if (/UPDATE revision\s+SET schema_version/.test(sql)) {
          version = Number(rec.args[0]) || 0;
          if (opts.head !== undefined) seq = opts.head;
        }
        return { success: true };
      },
    };
    return api;
  };
  const db = {
    prepare: make,
    async batch(stmts) {
      calls += 1;                                  // one round trip, whatever it carries
      for (const st of stmts) ran.push({ sql: st.__sql || '(batch)', args: [] });
      return [];
    },
  };
  return { db, ran, reads: () => reads, calls: () => calls, getVersion: () => version, getSeq: () => seq };
}

/**
 * Every table and column this release expects, read from the statements that
 * create them — so a column added tomorrow cannot make this test lie.
 *
 * `ALTERS` holds the tables added after the first release, not only `ALTER`
 * statements, which is why both lists are parsed.
 */
function shapeFrom(statements) {
  const map = {};
  const add = (tbl, col) => {
    map[tbl] = map[tbl] || [];
    if (!map[tbl].includes(col)) map[tbl].push(col);
  };
  // Split a CREATE TABLE body on the commas that are not inside brackets.
  const splitTop = (body) => {
    const out = [];
    let depth = 0;
    let buf = '';
    for (const ch of body) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { out.push(buf); buf = ''; continue; }
      buf += ch;
    }
    if (buf.trim()) out.push(buf);
    return out;
  };
  for (const sql of statements) {
    const text = String(sql).trim();
    const create = /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)\s*\(/i.exec(text);
    if (create) {
      const body = text.slice(text.indexOf('(') + 1).replace(/\)\s*;?\s*$/, '');
      for (const chunk of splitTop(body)) {
        const name = chunk.trim().split(/\s+/)[0];
        if (!name || /^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)$/i.test(name)) continue;
        add(create[1], name);
      }
      continue;
    }
    const alter = /^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/i.exec(text);
    if (alter) add(alter[1], alter[2]);
  }
  return map;
}

const shapeOf = () => shapeFrom([...DDL, ...ALTERS]);

const has = (ran, needle) => ran.some((r) => String(r.sql).includes(needle));

console.log('the gate itself');
ok(schemaIsCurrent(null) === false, 'no row is not "up to date"');
ok(schemaIsCurrent({ schema_version: SCHEMA_VERSION }) === true, 'the current version is up to date');
ok(schemaIsCurrent({ schema_version: SCHEMA_VERSION - 1 }) === false,
  'one version behind is not up to date — this is the bug');
ok(schemaIsCurrent({ schema_version: null }) === false, 'a missing version is not up to date');
ok(schemaIsCurrent({ n: 0, events_seq: 0, schema_version: SCHEMA_VERSION }) === true,
  'a quiet database (counter zero) is up to date, not rebuilt on every request');
ok(schemaIsCurrent({ schema_version: SCHEMA_VERSION + 3 }) === true, 'a newer version is left alone');

console.log('\na current database costs one row and nothing else');
{
  const f = fakeD1({ version: SCHEMA_VERSION, seq: 42 });
  const row = await ensureSchema(f.db);
  ok(f.ran.length === 0, 'not one statement is written', `${f.ran.length} statements`);
  ok(f.reads() === 1, 'and exactly one row is read', `${f.reads()} reads`);
  ok(row && row.schema_version === SCHEMA_VERSION && row.events_seq === 42,
    'that row is handed back so the poll does not read it again');
}

console.log('\na database from before the attachment columns is repaired');
{
  const f = fakeD1({ version: null, head: 77 }); // no schema_version column: every live workspace
  await ensureSchema(f.db);
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN status'), 'the missing column is added');
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN review_note'), 'and the rest of that release');
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN check_json'), 'and the drawing check columns');
  ok(has(f.ran, 'ALTER TABLE revision ADD COLUMN schema_version'), 'the version column joins the counter row');
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version is written after the statements run', String(f.getVersion()));
  ok(f.getSeq() === 77, 'along with the audit head, so no client is sent a full snapshot');

  // `CREATE TRIGGER IF NOT EXISTS` would silently keep the old body, and the old
  // body does not write `events_seq`. Every existing workspace would then keep
  // its audit head frozen at the seeded value and be told "nothing changed".
  const dropAt = f.ran.findIndex((r) => /DROP TRIGGER IF EXISTS rev_events_ins/.test(r.sql));
  const createAt = f.ran.findIndex((r) => /CREATE TRIGGER IF NOT EXISTS rev_events_ins/.test(r.sql));
  ok(dropAt >= 0 && createAt > dropAt, 'the old triggers are dropped before the new ones are made');
  ok(has(f.ran, 'events_seq = NEW.id'), 'and the new insert trigger moves the audit head');

  const before = f.ran.length;
  const row = await ensureSchema(f.db);
  ok(f.ran.length === before, 'the next request takes the fast path', `${before} → ${f.ran.length}`);
  ok(!!row, 'and gets its row');
}

console.log('\na database one release behind is repaired too');
{
  const f = fakeD1({ version: SCHEMA_VERSION - 1 });
  await ensureSchema(f.db);
  ok(has(f.ran, 'ALTER TABLE attachments ADD COLUMN status'), 'the columns added since are applied');
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version moves up');
}

console.log('\nthe repair only alters what is missing (the free plan allows 50 queries per request)');
{
  const present = shapeOf();
  const f = fakeD1({ version: 0, columns: present });
  await ensureSchema(f.db);
  const alters = f.ran.filter((r) => /ALTER TABLE/i.test(r.sql)).length;
  ok(alters === 0, 'a database whose columns are all there issues no ALTER at all', `${alters} alters`);
  ok(f.calls() <= 12, 'so the whole repair is a handful of queries, well under the free-plan 50', `${f.calls()} queries`);
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version still moves');
}

console.log('\nonly the two new columns are added to a live database');
{
  // Exactly what is in production today: every table and column this release
  // expects, except that the counter row predates the two columns added here.
  const deployed = shapeOf();
  deployed.revision = ['id', 'n', 'updated_at'];
  const f = fakeD1({ version: 0, columns: deployed });
  await ensureSchema(f.db);
  const alters = f.ran.filter((r) => /ALTER TABLE/i.test(r.sql)).map((r) => r.sql.trim());
  ok(alters.length === 2, 'two statements, not thirty-six', String(alters.length));
  ok(alters.some((x) => /revision ADD COLUMN schema_version/.test(x)), 'one of them the version column');
  ok(alters.some((x) => /revision ADD COLUMN events_seq/.test(x)), 'the other the audit head');
  ok(f.calls() <= 14, 'the first request after a deploy stays far from the query ceiling', `${f.calls()} queries`);
}

console.log('\na runtime without the table-valued pragma still repairs');
{
  const f = fakeD1({ version: 0, columns: null, head: 5 });
  await ensureSchema(f.db);
  ok(f.ran.some((r) => /ALTER TABLE attachments ADD COLUMN status/.test(r.sql)),
    'the try-everything path is the fallback, not the default');
  ok(f.getVersion() === SCHEMA_VERSION, 'and the version is still written');
}

console.log('\nthe counter row is still repaired first');
{
  const f = fakeD1({ version: null, counter: 0 });
  await ensureSchema(f.db);
  ok(has(f.ran, 'CREATE TABLE IF NOT EXISTS revision'), 'a missing counter is recreated');
  ok(f.ran[0] && /CREATE TABLE IF NOT EXISTS revision/.test(f.ran[0].sql), 'before anything else');
}

if (fail.length) { console.error(`\n${fail.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
