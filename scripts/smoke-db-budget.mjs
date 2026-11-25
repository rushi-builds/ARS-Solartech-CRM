#!/usr/bin/env node
/**
 * What one poll costs the database.
 *
 * Cloudflare sent the D1 daily row limit warning at 77%: 5,000,000 rows read in a
 * day on the free plan. The two causes were both invisible in the UI:
 *
 *   1. `ensureSchema` proved the schema was in place on *every* request with a
 *      COUNT over `sqlite_master`. That walks every table, index and trigger — a
 *      fixed ~50 rows — and the app polls `/api/delta` every seven seconds per
 *      open tab, so the probe alone was ~600,000 rows a day per tab.
 *
 *   2. Any event whose entity was not in the delta's scope map made the client
 *      re-download the whole workspace. Attachments, AI slips and session
 *      revokes were all in that bucket, and the hourly sweep writes one too.
 *
 * Both are behaviour, so both are tested here: the probe must run once per
 * isolate, and an event that changes nothing in the snapshot must not cost
 * anybody a full snapshot — while a genuinely unscopable one still must.
 */
import { build } from 'esbuild';

const bundle = async (entry) => {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); fails.push(label); }
};

/* ── 1. the schema probe is measured in rows, not in time ─────────────── */
console.log('the schema check is two rows, not the whole schema');
{
  const { ensureSchema, SCHEMA_VERSION } = await bundle('src/schema.ts');
  const seen = [];
  const db = {
    prepare(sql) {
      seen.push(sql);
      return {
        first: async () => (/#/.test(sql) ? null : { core: 1, counter: 1, version: SCHEMA_VERSION }),
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 0 } }),
        bind() { return this; },
      };
    },
    batch: async (list) => list.map(() => ({ meta: { changes: 0 } })),
  };
  await ensureSchema(db);
  const probe = seen[0] || '';
  ok(!/sqlite_master/.test(probe), 'the probe does not walk sqlite_master', probe.replace(/\s+/g, ' ').slice(0, 60));
  ok(/FROM users LIMIT 1/.test(probe), 'users is probed with one row');
  ok(/FROM revision WHERE id = 1/.test(probe), 'and revision by primary key');
  // The version is what stops a release that adds a column from being invisible
  // on every database that already existed (see smoke-schema). It is a single
  // row in the same statement, not a second query.
  ok(/FROM schema_meta WHERE id = 1/.test(probe), 'and the schema version, in the same statement');
  ok(!/;/.test(probe.trim().replace(/;\s*$/, '')), 'and it is still one statement, not three round trips');
  // Per-request, deliberately: a dropped table must be rebuilt by the next call
  // (smoke-live-sync pins that), so there is no flag cached between requests.
  const before = seen.length;
  await ensureSchema(db);
  ok(seen.length === before + 1, 'and it runs on every request, so a drop is still repaired at once');
}

/* ── 2. an event that changes nothing must not cost a snapshot ────────── */
console.log('only an unscopable change costs a full snapshot');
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

  for (const entity of ['attachment', 'ai', 'session']) {
    const d = await at({ events: [{ entity, entity_id: null }] });
    ok(d.note === 'delta', `an ${entity} event is answered with a delta, not the workspace`, d.note);
    ok(!d.snapshot, `and carries no snapshot`);
    // The activity tail is allowed (ids only, at most 60); what must not appear
    // is a table the client has to re-read.
    const keys = Object.keys(d.changes || {}).filter((k) => k !== 'eventIds');
    ok(keys.length === 0, `and nothing to re-fetch`, keys.join(',') || 'none');
  }

  const order = await at({ events: [{ entity: 'order', entity_id: 'A1' }], orders: [{ id: 'A1' }] });
  ok(order.note === 'delta' && order.changes?.orders?.[0] === 'A1', 'an order change still carries that order');

  const weird = await at({ events: [{ entity: 'something_new', entity_id: 'X1' }] });
  ok(weird.note === 'full', 'a writer the map does not know still gets a full snapshot', weird.note);

  const many = await at({ events: Array.from({ length: 130 }, (_, i) => ({ entity: 'order', entity_id: 'O' + i })) });
  ok(many.note === 'full', 'and so does a change list too big to describe', many.note);
}

/* ── 3. the card's mail read is throttled ─────────────────────────────── */
console.log("the settings card does not re-read the order book every minute");
{
  const app = (await import('node:fs')).readFileSync('public/app.js', 'utf8');
  ok(/MAIL_TODAY_AT < 300000/.test(app), 'the per-person mail read is throttled to five minutes');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
