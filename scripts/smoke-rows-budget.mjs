#!/usr/bin/env node
/**
 * Guard the rows-read hot paths that exhausted D1's daily allowance.
 *
 * This is a structural budget: the fake D1 returns realistic fixture sizes and
 * rejects an unrecognised query. It keeps append-maintained event facets and
 * per-order activity from quietly turning back into 60k-row aggregates, and it
 * proves the v13 settings migration writes its version once rather than scanning
 * the users table on every read. The larger 60k-event plan is measured in the
 * local row-cost harness as part of the change review.
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const bundle = async (entry) => {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'neutral',
    external: ['cloudflare:workers'], logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};

const fails = [];
let tests = 0;
const ok = (condition, label, extra = '') => {
  tests += 1;
  if (condition) console.log(`  ok   ${label}${extra ? `  ${extra}` : ''}`);
  else { console.log(`  FAIL ${label}${extra ? `  ${extra}` : ''}`); fails.push(label); }
};
const rows = (n, make = (i) => ({ id: i })) => Array.from({ length: n }, (_, i) => make(i));

function meteredDb(handlers) {
  const log = [];
  const db = {
    prepare(sql) {
      const entry = { sql: String(sql).replace(/\s+/g, ' ').trim(), args: [], rows: 0 };
      const answer = () => {
        for (const [test, handler] of handlers) {
          if (test instanceof RegExp ? test.test(entry.sql) : test(entry.sql)) {
            const result = typeof handler === 'function' ? handler(entry.args, entry) : handler;
            entry.rows = Array.isArray(result) ? result.length : result ? 1 : 0;
            log.push(entry);
            return result;
          }
        }
        throw new Error('unbudgeted query: ' + entry.sql.slice(0, 140));
      };
      const statement = {
        bind(...args) { entry.args = args; return statement; },
        async first() { const result = answer(); return Array.isArray(result) ? result[0] || null : result; },
        async all() { const result = answer(); return { results: Array.isArray(result) ? result : result ? [result] : [] }; },
        async run() { answer(); return { success: true, meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  return { db, log, total: () => log.reduce((n, entry) => n + entry.rows, 0) };
}

console.log('the audit feed reads bounded pages and small maintained facets');
{
  const { listEventActors, listEventEntities, lastActivityByOrder, listEvents } = await bundle('src/db.ts');
  const { db, log, total } = meteredDb([
    [/FROM event_facets WHERE kind = 'actor'/, rows(30, (i) => ({ sub: `u-${i}`, name: `Person ${i}` }))],
    [/FROM event_facets WHERE kind = 'entity'/, rows(12, (i) => ({ entity: `entity-${i}` }))],
    [/FROM order_activity/, rows(150, (i) => ({ entity_id: `O-${i}`, at: '2026-12-18T00:00:00.000Z' }))],
    [/events_fts MATCH \?/, rows(20, (i) => ({ id: 59000 - i }))],
    [/events_fts WHERE detail LIKE \? OR entity_id LIKE \? OR actor_name LIKE \?/, rows(20, (i) => ({ id: 10 + i }))],
    [(sql) => /FROM events WHERE action NOT IN/.test(sql) && /ORDER BY id DESC LIMIT \?$/.test(sql),
      rows(150, (i) => ({ id: 60000 - i }))],
  ]);
  const [actors, entities, activity] = await Promise.all([
    listEventActors(db), listEventEntities(db), lastActivityByOrder(db),
  ]);
  const page = await listEvents(db, { limit: 150 });
  const search = await listEvents(db, { q: 'Solar', limit: 20 });
  const shortSearch = await listEvents(db, { q: 'so', limit: 20 });

  ok(actors.length === 30 && entities.length === 12 && activity.size === 150,
    'actors, entity types and order timestamps come from the small rollups');
  const pageQuery = log.find((entry) => /FROM events WHERE action NOT IN/.test(entry.sql));
  ok(page.length === 150 && /work_team_history/.test(pageQuery?.sql || ''),
    'the audit page is bounded and omits internal profile snapshots');
  ok(search.length === 20 && /events_fts MATCH/.test(log.find((e) => /events_fts MATCH/.test(e.sql))?.sql || ''),
    '3+ character search goes through the trigram index');
  ok(shortSearch.length === 20 && /events_fts WHERE detail LIKE/.test(log.find((e) => /events_fts WHERE detail LIKE/.test(e.sql))?.sql || ''),
    '1-2 character search keeps substring matching on the FTS virtual table');
  ok(log.length === 6 && total() === 382,
    'the six reads return at most 382 fixture rows, not 60k audit rows', `${total()} rows`);
}

console.log('\nsettings upgrades are written once');
{
  let stored = JSON.stringify({ accessVersion: 12, access: {}, accessPeople: {}, accessDept: {}, accessGrants: {} });
  const owners = rows(30, (i) => ({
    sub: `u-${i}`, email: `u${i}@test.local`, name: `User ${i}`, dept: 'Management',
    role: i === 0 ? 'owner' : 'editor', active: 1,
  }));
  const { getSettings } = await bundle('src/db.ts');
  const { db, log, total } = meteredDb([
    [/SELECT json FROM settings WHERE id = 1/, () => ({ json: stored })],
    [/FROM users ORDER BY/, owners],
    [/UPDATE settings SET json = \?/, (args) => { stored = String(args[0]); return null; }],
  ]);
  const first = await getSettings(db);
  ok(first.accessVersion === 13 && JSON.parse(stored).accessVersion === 13,
    'the legacy access matrix is migrated and stamped');
  ok(total() === 31 && log.some((e) => /FROM users/.test(e.sql)),
    'only the one-time upgrade reads the 30-user roster', `${total()} rows`);
  log.length = 0;
  await getSettings(db);
  ok(total() === 1 && log.length === 1 && !/FROM users/.test(log[0].sql),
    'the next settings read is one row and no user scan', `${total()} row`);
}

console.log('\nQC summaries stay scoped and below D1’s bind-variable ceiling');
{
  const { qcSummary, QC_SUMMARY_CHUNK_SIZE } = await bundle('src/db.ts');
  const ids = rows(240, (i) => `O-${i}`);
  const { db, log, total } = meteredDb([
    [/FROM qc_checks WHERE result <> 'pending' AND order_id IN/, (args) => args.map((id) => ({
      order_id: id, n: 1, fails: 0, failed: null, at: '2026-12-18T00:00:00.000Z', by_name: 'Inspector',
    }))],
  ]);
  const summaries = await qcSummary(db, ids);
  ok(Object.keys(summaries).length === ids.length && total() === ids.length,
    'large scoped QC summaries return every requested order', `${total()} rows`);
  ok(QC_SUMMARY_CHUNK_SIZE <= 100 && log.length === Math.ceil(ids.length / QC_SUMMARY_CHUNK_SIZE)
    && log.every((entry) => entry.args.length > 0 && entry.args.length <= 100),
  'each indexed QC read stays under D1’s 100-variable limit', `${log.length} reads, max ${Math.max(...log.map((entry) => entry.args.length))} ids`);
  log.length = 0;
  const empty = await qcSummary(db, []);
  ok(Object.keys(empty).length === 0 && log.length === 0,
    'an explicit empty scope never falls back to a global QC scan');
}

console.log('\na real SQLite schema keeps the event rollups and FTS in sync');
{
  const { ensureSchema } = await bundle('src/schema.ts');
  const raw = new DatabaseSync(':memory:');
  const db = {
    prepare(sql) {
      let args = [];
      const api = {
        bind(...values) { args = values; return api; },
        async first() { return raw.prepare(sql).get(...args) || null; },
        async all() { return { results: raw.prepare(sql).all(...args) }; },
        async run() { return raw.prepare(sql).run(...args); },
      };
      return api;
    },
    async batch(statements) { for (const statement of statements) await statement.run(); },
  };
  try {
    await ensureSchema(db);
    raw.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        '2026-12-18T09:00:00.000Z', 'u1', 'Alice', 'order', 'O-1', 'update', 'solar panel update',
      );
    raw.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        '2026-12-18T10:00:00.000Z', 'u1', 'Alicia', 'order', 'O-1', 'note', 'wind mount note',
      );
    const activity = raw.prepare('SELECT at FROM order_activity WHERE order_id = ?').get('O-1')?.at;
    const actor = raw.prepare("SELECT name FROM event_facets WHERE kind = 'actor' AND value = ?").get('u1')?.name;
    const fts = (phrase) => raw.prepare('SELECT rowid FROM events_fts WHERE events_fts MATCH ?')
      .all(`"${phrase}"`).map((row) => Number(row.rowid));
    ok(activity === '2026-12-18T10:00:00.000Z' && actor === 'Alicia',
      'insert triggers maintain latest order activity and the actor facet');
    ok(fts('solar').length === 1 && fts('wind').length === 1,
      'the FTS5 external-content index receives inserted rows');
    raw.prepare('UPDATE events SET detail = ? WHERE id = 1').run('painted steel update');
    ok(fts('solar').length === 0 && fts('painted').length === 1,
      'FTS update triggers remove the old terms and index the new detail');
  } finally {
    raw.close();
  }
}

console.log('\nthe schema carries the summaries and indexes, not another polling scan');
{
  const schema = readFileSync('src/schema.ts', 'utf8');
  const sql = readFileSync('schema.sql', 'utf8');
  for (const name of ['idx_ev_entity', 'idx_ev_actor', 'idx_events_order_activity', 'idx_ev_ent_act_at']) {
    ok(schema.includes(name) && sql.includes(name), `${name} is declared in both schema sources`);
  }
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-identity.ts', 'utf8');
  const snapshotSrc = readFileSync('src/snapshot.ts', 'utf8');
  const dbSource = readFileSync('src/db.ts', 'utf8');
  ok(/qcForOrders\(db, orders\)/.test(snapshotSrc) && /qcSummary\(db, ids\.slice/.test(snapshotSrc)
    && /for \(let start = 0; start < ids\.length; start \+= QC_SUMMARY_CHUNK_SIZE\)/.test(snapshotSrc)
    && /for \(let start = 0; start < wanted\.length; start \+= QC_SUMMARY_CHUNK_SIZE\)/.test(dbSource),
    'bootstrap QC summaries stay scoped to live orders and query in D1-safe chunks');
  const meStart = worker.indexOf("app.get('/api/me'");
  const meEnd = worker.indexOf("app.get('/api/bootstrap'", meStart);
  const meRoute = meStart >= 0 && meEnd > meStart ? worker.slice(meStart, meEnd) : '';
  ok(!!meRoute && !/snapshot\(c\)/.test(meRoute) && /listUsers\(db\)/.test(meRoute),
    '/api/me reads its own profile context instead of walking the workspace');
  ok(/CREATE TABLE IF NOT EXISTS event_facets/.test(schema) && /events_facets_ins/.test(schema),
    'event facets are created and maintained on insert');
  ok(/CREATE TABLE IF NOT EXISTS order_activity/.test(schema) && /events_order_activity_ins/.test(schema),
    'per-order activity is maintained on insert');
  ok(/CREATE VIRTUAL TABLE IF NOT EXISTS events_fts[\s\S]*tokenize='trigram'/.test(schema),
    'trigram FTS is configured for literal substring search');
  ok(!/events_fts/.test((readFileSync('src/backup.ts', 'utf8').match(/const BACKUP_TABLES = \[([\s\S]*?)\];/) || [])[1] || ''),
    'the FTS virtual table is excluded from D1 backup/export');
}

console.log(`\n${fails.length ? `${fails.length} failed` : `all ${tests} checks passed`}`);
process.exit(fails.length ? 1 : 0);
