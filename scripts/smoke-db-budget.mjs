#!/usr/bin/env node
/**
 * What one poll costs the database - in rows, not in feelings.
 *
 * Cloudflare sent the D1 daily-limit warning (80% of 5,000,000 rows read) three
 * times in a week. Nothing in the UI looked wrong, because every cause was a
 * small, sensible-looking query repeated ten thousand times a day:
 *
 *   1. `ensureSchema` proved the schema existed on *every* request by walking
 *      `sqlite_master`. Worse, its fast path also required `revision.n > 0`, so
 *      a workspace whose counter happened to be zero ran the whole repair - 30
 *      CREATEs, 45 ALTERs, 45 triggers - on every single request. Forever.
 *
 *   2. A poll read the counter and the audit head as two more statements, then
 *      `/api/revision` read the counter again.
 *
 *   3. A save touched one order, and the client's next poll re-read *every*
 *      stage row, *every* dispatch row and *every* tag in the plant to describe
 *      it - 1,200 rows for a changed delivery date.
 *
 * This file measures the first two directly: the statements and rows a quiet
 * poll actually costs, using the same code the Worker runs. The third is
 * measured by the shape of the SQL the delta's expand path issues.
 *
 * A row that is read is a row that is billed, so the counts below are the
 * product requirement: they must not grow.
 */
import { build } from 'esbuild';

const bundle = async (entry) => {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'neutral',
    external: ['cloudflare:workers'], logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); fails.push(label); }
};

/**
 * A database that counts what it is asked for.
 *
 * Every `first`/`all` returns one row per row in `rows`, and both the statement
 * and the row are recorded. Anything unexpected throws, so a query nobody meant
 * to add cannot sneak past the budget.
 */
function meteredDb(handlers) {
  const log = [];
  const db = {
    prepare(sql) {
      const entry = { sql, args: [], rows: 0 };
      const run = () => {
        for (const [test, answer] of handlers) {
          const hit = test instanceof RegExp ? test.test(sql) : test(sql);
          if (hit) {
            const out = typeof answer === 'function' ? answer(entry.args) : answer;
            entry.rows = Array.isArray(out) ? out.length : out ? 1 : 0;
            log.push(entry);
            return out;
          }
        }
        throw new Error('unexpected query: ' + sql.replace(/\s+/g, ' ').slice(0, 100));
      };
      const api = {
        __sql: sql,
        bind(...args) { entry.args = args; return api; },
        async first() { const out = run(); return Array.isArray(out) ? out[0] || null : out; },
        async all() { const out = run(); return { results: Array.isArray(out) ? out : out ? [out] : [] }; },
        async run() { run(); return { success: true, meta: { changes: 1 } }; },
      };
      return api;
    },
    async batch(list) { return list.map(() => ({ success: true })); },
  };
  return { db, log, totals: () => ({
    statements: log.length,
    rows: log.reduce((sum, e) => sum + e.rows, 0),
  }) };
}

/* ── 1. the schema check is one row, and only one ───────────────────────── */
console.log('the schema check costs one row and writes nothing');
{
  const { ensureSchema, SCHEMA_VERSION } = await bundle('src/schema.ts');
  const { db, log } = meteredDb([
    [/FROM revision WHERE id = 1/, { n: 3, schema_version: SCHEMA_VERSION, events_seq: 91 }],
  ]);
  const row = await ensureSchema(db);
  ok(log.length === 1, 'one statement per request', `${log.length}`);
  ok(log[0].rows === 1, 'returning one row', `${log[0].rows}`);
  ok(!/sqlite_master/.test(log[0].sql), 'that does not walk sqlite_master', log[0].sql.replace(/\s+/g, ' ').slice(0, 60));
  ok(/schema_version/.test(log[0].sql) && /events_seq/.test(log[0].sql),
    'and answers version and audit head together, so neither is read again');
  ok(row && Number(row.events_seq) === 91, 'the row is handed to the caller');
  const before = log.length;
  await ensureSchema(db);
  ok(log.length === before + 1, 'it runs every request - a dropped table is still repaired at once');
}

/* ── 2. a quiet poll, end to end ────────────────────────────────────────── */
console.log('\na quiet poll: three rows in total, before and after');
{
  const { ensureSchema, SCHEMA_VERSION } = await bundle('src/schema.ts');
  const { sessionUser, getSettings } = await bundle('src/db.ts');
  const { buildDelta } = await bundle('src/delta.ts');

  const { db, log, totals } = meteredDb([
    [/FROM revision WHERE id = 1/, { n: 7, schema_version: SCHEMA_VERSION, events_seq: 40 }],
    [/FROM sessions s JOIN users u/, { sub: 'u1', email: 'a@b.c', name: 'A', role: 'editor', active: 1 }],
    [/FROM settings WHERE id = 1/, { json: '{"accessVersion":13}' }],
  ]);

  // This is the request order in `src/worker.ts`: the guard reads the revision
  // row, the session, and the settings; `/api/delta` then diffs against a head
  // it was already given.
  const rev = await ensureSchema(db);
  const user = await sessionUser(db, 'token-hash');
  await getSettings(db);
  const delta = await buildDelta(db, { rev: String(rev.n), seq: rev.events_seq }, '2026-11-25', async () => ({}) ,
    { rev: rev.n, seq: rev.events_seq });

  const cost = totals();
  ok(!!user, 'the session is found');
  ok(delta.note === 'delta' && !delta.snapshot, 'and the poll is a delta, not the workspace', delta.note);
  ok(cost.statements === 3, 'three statements', `${cost.statements}`);
  ok(cost.rows === 3, 'and three rows read', String(cost.rows));
  ok(log.every((e) => e.rows <= 1), 'no statement returns more than one row');

  // The head is passed in precisely so this is true; without it the delta reads
  // the counter and the audit head itself, which is two extra rows every poll.
  const before = totals();
  const again = await buildDelta(db, { rev: '7', seq: 40 }, '2026-11-25', async () => ({}),
    { rev: 7, seq: 40 });
  const after = totals();
  ok(again.note === 'delta', 'a second quiet poll is still a delta');
  ok(after.statements === before.statements, 'and issues no statement at all', `${after.statements - before.statements}`);

  // The guard hands getSettings the head it already read, so the settings row
  // is read once per revision per isolate, not once per request. A caller
  // without a head (above) still pays the read - the cache is opt-in.
  const c1 = totals();
  await getSettings(db, 7, 40);
  const c2 = totals();
  ok(c2.statements === c1.statements + 1, 'the settings row is read for a new head', `${c2.statements - c1.statements}`);
  await getSettings(db, 7, 40);
  const c3 = totals();
  ok(c3.statements === c2.statements, 'and not again at the same head', `${c3.statements - c2.statements}`);
  const copy = await getSettings(db, 7, 40);
  copy.accessVersion = 999;
  const reread = await getSettings(db, 7, 40);
  ok(reread.accessVersion !== 999, 'a caller mutating its copy cannot poison the cached row');
  await getSettings(db, 8, 40);
  const c4 = totals();
  ok(c4.statements === c3.statements + 1, 'a moved head reads settings again', `${c4.statements - c3.statements}`);
}

/* ── 3. the delta after one edit reads that edit's rows, not the plant ──── */
console.log('\na delta that follows a save reads only what changed');
{
  const { listStagesForOrders, listDispatchesForOrders, listTagsForOrders } = await bundle('src/db.ts');
  const { db, log } = meteredDb([
    [/FROM order_stages WHERE order_id IN/, []],
    [/FROM dispatches WHERE order_id IN/, []],
    [/FROM order_tags WHERE order_id IN/, []],
  ]);

  const ids = ['ARS-014', 'ARS-015'];
  await listStagesForOrders(db, ids);
  await listDispatchesForOrders(db, ids);
  await listTagsForOrders(db, ids);

  ok(log.length === 3, 'three statements for the affected orders', `${log.length}`);
  for (const entry of log) {
    const sql = entry.sql.replace(/\s+/g, ' ');
    ok(/WHERE order_id IN \(\?,\?\)/.test(sql), 'each is scoped by `order_id IN`', sql.slice(0, 58) + '…');
    ok(entry.args.length === ids.length, 'and binds exactly the changed ids', `${entry.args.length}`);
  }
  // The whole-table helpers must not be reachable from this path: with 150
  // orders and 8 stages each, one of them is 1,200 rows per save, per tab.
  const worker = (await import('node:fs')).readFileSync('src/worker.ts', 'utf8');
  const snapshotSrc = (await import('node:fs')).readFileSync('src/snapshot.ts', 'utf8');
  const expand = snapshotSrc.slice(snapshotSrc.indexOf('async function expandDelta'));
  // Tolerate CRLF checkouts: a Windows clone stores "\r\n", so matching only
  // "\n}\n" would miss the closing brace and scan the whole file.
  const close = expand.search(/\r?\n\}\r?\n/);
  const body = close === -1 ? expand : expand.slice(0, close);
  ok(!/listStageRows\(/.test(body), 'the delta never lists every stage');
  ok(!/listDispatchRows\(/.test(body), 'never lists every dispatch');
  ok(/listDispatchesByIds\(db, changes\.dispatches/.test(body), 'a dispatch change is fetched by its own id');
  ok(/const users = \(\) =>/.test(body), 'and the roster is only read when the change needs it');
  ok(!/listOrderTags\(/.test(body), 'and never lists every tag');
  ok(/listStagesForOrders\(db, ids\)/.test(body), 'it asks for the ids it was given');
  ok(/qcSummary\(db, ids\)/.test(body), 'and reads QC checks for those orders only');
}

/* ── 4. an unscopable writer still costs a snapshot, honestly ───────────── */
console.log('\nonly an unscopable change costs a full snapshot');
{
  const { buildDelta } = await bundle('src/delta.ts');
  const stub = ({ head = 10, rev = '7', events = [], orders = [] } = {}) => ({
    prepare(sql) {
      const q = {
        first: async () => (/MAX\(id\)/.test(sql) ? { m: head } : /FROM revision/.test(sql) ? { n: rev } : null),
        all: async () => ({ results: /FROM events/.test(sql) ? events : /FROM orders/.test(sql) ? orders : [] }),
        bind() { return q; },
      };
      return q;
    },
  });
  const at = (opts) => buildDelta(stub(opts), { rev: '6', seq: 5 }, '2026-11-25', async () => ({ snap: true }));

  for (const entity of ['attachment', 'ai', 'session', 'lead', 'workspace', 'document', 'system']) {
    const d = await at({ events: [{ entity, entity_id: null }] });
    ok(d.note === 'delta', `an ${entity} event is a delta, not the workspace`, d.note);
    ok(!d.snapshot, 'and carries no snapshot');
    const keys = Object.keys(d.changes || {}).filter((k) => k !== 'eventIds');
    ok(keys.length === 0, 'and nothing to re-fetch', keys.join(',') || 'none');
  }
  const bom = await at({ events: [{ entity: 'bom', entity_id: 'A1' }] });
  ok(bom.note === 'delta' && bom.changes?.bom === true && !bom.snapshot,
    'a BOM edit refreshes only its small snapshot panel');
  for (const action of ['quote', 'import_check']) {
    const d = await at({ events: [{ entity: 'order', entity_id: null, action }] });
    ok(d.note === 'delta' && !d.snapshot, `an order/${action} event does not re-download the workspace`);
    const keys = Object.keys(d.changes || {}).filter((k) => k !== 'eventIds');
    ok(keys.length === 0, 'and changes no order row', keys.join(',') || 'none');
  }
  const escalation = await at({ events: [{ entity: 'order', entity_id: null, action: 'escalation' }] });
  ok(escalation.note === 'delta' && escalation.changes?.notifications === true && !escalation.snapshot,
    'an escalation refreshes the recipient panels without re-reading orders');
  const order = await at({ events: [{ entity: 'order', entity_id: 'A1' }], orders: [{ id: 'A1' }] });
  ok(order.note === 'delta' && order.changes?.orders?.[0] === 'A1', 'an order change still carries that order');
  const weird = await at({ events: [{ entity: 'something_new', entity_id: 'X1' }] });
  ok(weird.note === 'full', 'a writer the map does not know still gets a full snapshot', weird.note);
  const many = await at({ events: Array.from({ length: 130 }, (_, i) => ({ entity: 'order', entity_id: 'O' + i })) });
  ok(many.note === 'full', 'and so does a change list too big to describe', many.note);
}

/* ── 5. a delta advances the cursor, so the next poll is free ───────────── */
console.log('\nan applied delta advances the sync cursor');
{
  const app = (await import('node:fs')).readFileSync('public/app.js', 'utf8');
  const from = app.indexOf('function markDeltaSynced');
  const to = app.indexOf('function refreshDerived', from);
  ok(from >= 0 && to > from, 'the cursor helper sits beside applyDelta');
  const deltaBody = from >= 0 && to > from ? app.slice(from, to) : '';
  ok(/function applyDelta\(payload\) \{\s*markDeltaSynced\(payload\);/.test(deltaBody),
    'every applied delta records its revision and event cursor');
  ok(/SYNC\.token = String\(payload\.revision\)/.test(deltaBody) && /SYNC\.seq = Number\(payload\.seq\)/.test(deltaBody),
    'both the change token and the newest event id move');
  ok(/SYNC\.failures = 0/.test(deltaBody), 'and a good answer clears the backoff');
  const tick = app.slice(app.indexOf('async function syncTick'), app.indexOf('function stopSync'));
  ok(/const held = S\.d\.__pending;/.test(tick) && /applyDelta\(held\)/.test(tick),
    'a delta held during typing is applied, not fetched again');
  ok(/markDeltaSynced\(data\);/.test(app), 'an empty poll records the cursor too');
}

/* ── 6. the snapshot's last-activity query follows an index ─────────────── */
console.log('\nthe last-activity lookup does not scan the audit trail');
{
  const fs = await import('node:fs');
  const db = fs.readFileSync('src/db.ts', 'utf8');
  const start = db.indexOf('export async function lastActivityByOrder');
  const end = db.indexOf('export function dashboard', start);
  const body = start >= 0 && end > start ? db.slice(start, end) : '';
  ok(/FROM order_activity/.test(body), 'reads the append-maintained per-order summary');
  ok(!/FROM events e/.test(body), 'does not walk the audit trail on every snapshot');
  ok(!/GROUP BY entity_id/.test(body), 'not a GROUP BY over every event row');
  const schema = fs.readFileSync('src/schema.ts', 'utf8');
  const schemaSql = fs.readFileSync('schema.sql', 'utf8');
  ok(/idx_events_order_activity ON events\(entity, entity_id, at\)/.test(schema), 'backed by a covering index');
  ok(/idx_events_order_activity ON events\(entity, entity_id, at\)/.test(schemaSql), 'and the reference schema carries it');
}

/* ── 7. the five-minute tick skips heavy sweeps when nothing moved ──────── */
console.log('\nthe idle five-minute tick stays below the CPU limit');
{
  const worker = (await import('node:fs')).readFileSync('src/worker.ts', 'utf8');
  const sched = worker.slice(worker.indexOf('async scheduled('));
  ok(/alertSweepDue\(env\.DB, rev, date\)/.test(sched), 'the alert sweep is gated on a new day, a change, or an hour');
  ok(/markAlertSwept\(env\.DB/.test(sched), 'and records what it swept');
  ok(/eventSweepNeedsRun\(env\.DB, settings\)/.test(sched), 'event mail skips when all cursors are at the audit head');
  const cron = (await import('node:fs')).readFileSync('src/cron.ts', 'utf8');
  const gate = cron.slice(cron.indexOf('async function alertSweepDue'), cron.indexOf('async function runAlertSweep'));
  ok(/sameDay && sameRev && Date\.now\(\) - lastAt < ALERT_SWEEP_RETRY_MS/.test(gate),
    'a quiet workspace on the same day skips the sweep');
  ok(/eventSweepNeedsRun/.test(worker) && /value < topId/.test(gate),
    'an event stream with a new audit row still runs');
}

/* ── 8. the browser's poll interval follows the socket ──────────────────── */
console.log('\nthe browser polls once a minute while its socket is open');
{
  const app = (await import('node:fs')).readFileSync('public/app.js', 'utf8');
  ok(/function nextPollDelay\(\)/.test(app), 'the wait is decided when the timer is set, not once at load');
  ok(/if \(LIVE\.state === 'open'\) return Math\.max\(base, 60000\)/.test(app), 'sixty seconds while the socket is live');
  // With no socket the poll is the only channel, so it runs at the base
  // cadence - tighter than that, a floor full of socketless tabs was itself
  // a daily-reads risk (see the header: every cause was a small query,
  // repeated ten thousand times a day).
  ok(/if \(LIVE\.state === 'open'\) return Math\.max\(base, 60000\);/.test(app)
    && !/return Math\.max\(1000, Math\.round\(base \/ 2\)\)/.test(app),
    'and the base cadence while there is no socket at all');
  const scheduled = app.match(/setTimeout\(syncTick, nextPollDelay\(\)\)/g) || [];
  ok(scheduled.length >= 4, 'every scheduling branch asks for it', `${scheduled.length} sites`);
  ok(!/SYNC\.pollMs = pollInterval\(SYNC_BASE_MS\)/.test(app),
    'and a quiet workspace cannot pin itself to the seven-second fallback');
  ok(/MAIL_TODAY_AT < 300000/.test(app), 'the per-person mail read stays throttled to five minutes');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
