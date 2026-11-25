// ARS Solartech - Order to Dispatch Management System
// Idempotent D1 bootstrap. Mirrors schema.sql; every statement is IF NOT EXISTS
// so it is safe to run on every cold isolate (and on an already-populated DB).
const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    sub TEXT PRIMARY KEY, email TEXT, name TEXT, dept TEXT,
    role TEXT NOT NULL DEFAULT 'viewer', active INTEGER NOT NULL DEFAULT 1,
    pass_hash TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, sub TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL,
    updated_at TEXT NOT NULL, updated_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS stakeholders (
    dept TEXT PRIMARY KEY, person TEXT, phone TEXT, email TEXT, scope TEXT,
    sort INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT, phone TEXT,
    email TEXT, gstin TEXT, address TEXT, created_at TEXT NOT NULL,
    updated_at TEXT, city TEXT, state TEXT, pincode TEXT, notes TEXT, active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, customer TEXT, project TEXT, structure_type TEXT,
    kwp REAL, mt REAL, po_date TEXT, conf_date TEXT, due_date TEXT,
    priority TEXT DEFAULT 'Medium', sales_owner TEXT,
    o_des INTEGER, o_pro INTEGER, o_prd INTEGER, remarks TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS order_stages (
    order_id TEXT NOT NULL, stage TEXT NOT NULL, actual_date TEXT,
    planned_date TEXT, updated_by TEXT, updated_at TEXT,
    PRIMARY KEY (order_id, stage)
  )`,
  `CREATE TABLE IF NOT EXISTS dispatches (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL, batch TEXT, qty REAL NOT NULL,
    pdate TEXT, adate TEXT, vehicle TEXT, transporter TEXT, invoice TEXT,
    eway TEXT, lr TEXT, qc_ref TEXT, remarks TEXT,
    created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS dept_people (
    id TEXT PRIMARY KEY, dept TEXT NOT NULL, name TEXT, email TEXT, phone TEXT,
    sub TEXT, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS access_requests (
    id TEXT PRIMARY KEY, sub TEXT NOT NULL, email TEXT, name TEXT,
    ask_role TEXT, ask_dept TEXT, note TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, decision_note TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_sub TEXT,
    actor_name TEXT, entity TEXT NOT NULL, entity_id TEXT,
    action TEXT NOT NULL, detail TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_due ON orders(due_date)`,
  `CREATE INDEX IF NOT EXISTS idx_stage_order ON order_stages(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_disp_order ON dispatches(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_events_at ON events(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`,
  // Which shape this database is in. Bumped by hand whenever DDL/ALTERS grows.
  `CREATE TABLE IF NOT EXISTS schema_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_dept_people_dept ON dept_people(dept, sort)`,
  // One-off copy of the old single-head rows so nobody disappears.
  `INSERT INTO dept_people (id, dept, name, email, phone, sub, sort, created_at)
   SELECT 'legacy-' || dept, dept, person, email, phone, NULL, sort, datetime('now')
   FROM stakeholders WHERE person IS NOT NULL AND person != ''
   AND NOT EXISTS (SELECT 1 FROM dept_people d WHERE d.id = 'legacy-' || stakeholders.dept)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_sub ON sessions(sub)`,
  `CREATE INDEX IF NOT EXISTS idx_access_status ON access_requests(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_access_sub ON access_requests(sub)`,
];

// Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS,
// so each one is applied on its own and treated as done when it already exists.
const ALTERS: string[] = [
  `ALTER TABLE users ADD COLUMN pass_hash TEXT`,
  `ALTER TABLE users ADD COLUMN phone TEXT`,
  `ALTER TABLE order_stages ADD COLUMN assigned_sub TEXT`,
  `ALTER TABLE order_stages ADD COLUMN assigned_name TEXT`,
  `ALTER TABLE order_stages ADD COLUMN done_sub TEXT`,
  `ALTER TABLE order_stages ADD COLUMN done_name TEXT`,
  `ALTER TABLE orders ADD COLUMN approval TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE orders ADD COLUMN approved_by TEXT`,
  `ALTER TABLE orders ADD COLUMN approved_at TEXT`,
  `ALTER TABLE users ADD COLUMN dept_admin INTEGER NOT NULL DEFAULT 0`,
  // Attachment checking: what the Worker made of the bytes, and the person who
  // looked at it after that. `status` is 'verified' when the file passed the
  // automatic check and no human has ruled on it yet.
  `ALTER TABLE attachments ADD COLUMN status TEXT NOT NULL DEFAULT 'verified'`,
  `ALTER TABLE attachments ADD COLUMN reviewed_by TEXT`,
  `ALTER TABLE attachments ADD COLUMN reviewed_name TEXT`,
  `ALTER TABLE attachments ADD COLUMN reviewed_at TEXT`,
  `ALTER TABLE attachments ADD COLUMN review_note TEXT`,
  // What the designer filled in after the upload, and what the drawing check
  // made of the file. The report is stored, not recomputed, so what the reviewer
  // saw is what was judged.
  `ALTER TABLE attachments ADD COLUMN weight_kg REAL`,
  `ALTER TABLE attachments ADD COLUMN grade TEXT`,
  `ALTER TABLE attachments ADD COLUMN drawing_no TEXT`,
  `ALTER TABLE attachments ADD COLUMN rev TEXT`,
  `ALTER TABLE attachments ADD COLUMN check_json TEXT`,
  `ALTER TABLE attachments ADD COLUMN check_fails INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE attachments ADD COLUMN check_warns INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE attachments ADD COLUMN details_by TEXT`,
  `ALTER TABLE attachments ADD COLUMN details_at TEXT`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, channel TEXT NOT NULL, target TEXT,
    title TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'queued', error TEXT,
    sub TEXT, order_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_at ON notifications(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_sub ON notifications(sub)`,
  // Session metadata so a user can see and revoke their own signed-in devices.
  `ALTER TABLE sessions ADD COLUMN user_agent TEXT`,
  `ALTER TABLE sessions ADD COLUMN ip TEXT`,
  `ALTER TABLE sessions ADD COLUMN last_seen TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)`,
  // Foreign keys are declared with ON DELETE CASCADE, but SQLite only enforces
  // them when PRAGMA foreign_keys is on, and D1 leaves it off. These indexes make
  // the explicit deletes in the app cheap instead.
  `CREATE INDEX IF NOT EXISTS idx_stage_order_stage ON order_stages(order_id, stage)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer)`,

  // A note is a comment on an order: the running conversation that used to live
  // in WhatsApp. Kept separate from the audit trail, which records *changes*,
  // not what people said to each other about them.
  `CREATE TABLE IF NOT EXISTS order_notes (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL, body TEXT NOT NULL,
    author_sub TEXT, author_name TEXT, kind TEXT NOT NULL DEFAULT 'note',
    pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, edited_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notes_order ON order_notes(order_id, created_at DESC)`,

  // Free-form labels on an order (urgent, rework, hold...) plus the customer
  // master lookup. Both are additive: an order with no tags behaves exactly as
  // it did before.
  `CREATE TABLE IF NOT EXISTS order_tags (
    order_id TEXT NOT NULL, tag TEXT NOT NULL, added_by TEXT, added_at TEXT NOT NULL,
    PRIMARY KEY (order_id, tag)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tags_tag ON order_tags(tag)`,

  `ALTER TABLE customers ADD COLUMN updated_at TEXT`,
  `ALTER TABLE customers ADD COLUMN city TEXT`,
  `ALTER TABLE customers ADD COLUMN state TEXT`,
  `ALTER TABLE customers ADD COLUMN pincode TEXT`,
  `ALTER TABLE customers ADD COLUMN notes TEXT`,
  `ALTER TABLE customers ADD COLUMN active INTEGER NOT NULL DEFAULT 1`,
  `CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name COLLATE NOCASE)`,

  // Attachments. The blob lives in R2 when the bucket is bound, and in the
  // `data` column when it is not, so the feature works on a plain deployment
  // and on the free tier without a second service to configure.
  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY, order_id TEXT, customer_id TEXT,
    filename TEXT NOT NULL, mime TEXT, size INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'file', storage TEXT NOT NULL DEFAULT 'd1',
    r2_key TEXT, data TEXT, note TEXT,
    uploaded_by TEXT, uploaded_name TEXT, created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'verified', reviewed_by TEXT, reviewed_name TEXT,
    reviewed_at TEXT, review_note TEXT,
    weight_kg REAL, grade TEXT, drawing_no TEXT, rev TEXT,
    check_json TEXT, check_fails INTEGER NOT NULL DEFAULT 0,
    check_warns INTEGER NOT NULL DEFAULT 0, details_by TEXT, details_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_order ON attachments(order_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_customer ON attachments(customer_id, created_at DESC)`,

  // Saved views live on the server when someone wants them on every device;
  // the browser-only version stays as the fallback.
  `CREATE TABLE IF NOT EXISTS saved_views (
    id TEXT PRIMARY KEY, sub TEXT NOT NULL, name TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'orders', filters TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_saved_views_sub ON saved_views(sub, scope)`,

  // Read/dismissed state per person per alert. Kept in its own table so a
  // broadcast alert (a test, a plant-wide notice) can be read by one person
  // without disappearing for everyone else.
  `CREATE TABLE IF NOT EXISTS notification_reads (
    sub TEXT NOT NULL, notification_id TEXT NOT NULL, read_at TEXT NOT NULL,
    PRIMARY KEY (sub, notification_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notif_reads_sub ON notification_reads(sub)`,

  // Alerts raised by the daily cron (overdue stages, work due today). One row
  // per person per order per kind per day — the UNIQUE key is what stops the
  // same chase-up being sent twice.
  `CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY, sub TEXT NOT NULL, order_id TEXT, kind TEXT NOT NULL,
    title TEXT NOT NULL, body TEXT NOT NULL, due_on TEXT, stage TEXT,
    created_at TEXT NOT NULL, read_at TEXT,
    UNIQUE (sub, order_id, kind, due_on)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_alerts_sub ON alerts(sub, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_alerts_order ON alerts(order_id)`,
  // One row per person per day per kind of mail. It is what makes "one digest a
  // day" true even if the cron fires twice, and it doubles as the record of what
  // was actually sent, so a quiet morning can be explained later.
  `CREATE TABLE IF NOT EXISTS mail_log (
    sub TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL,
    to_addr TEXT, subject TEXT, status TEXT NOT NULL DEFAULT 'queued',
    error TEXT, sent_at TEXT NOT NULL,
    PRIMARY KEY (sub, day, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mail_log_day ON mail_log(day, kind)`,
  // Every mail that leaves, with the reason, the sender used and the outcome.
  // mail_log is a rationing ledger keyed by (sub, day, kind) - it answers "may
  // this go out", not "what went out". This answers the second question, which
  // is the one the Settings footer asks when somebody clicks View Dispatch Logs.
  //
  // Deliberately append-only and indexed by time: reading the last page is one
  // query no matter how many years of mail are behind it.
  `CREATE TABLE IF NOT EXISTS dispatch_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    to_addr TEXT,
    from_addr TEXT,
    reply_to TEXT,
    subject TEXT,
    status TEXT NOT NULL,
    error TEXT,
    detail TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_dispatch_logs_at ON dispatch_logs(at DESC)`,
  // Per-person, per-day send counter. mail_log's primary key is
  // (sub, day, kind), so it can only ever hold one digest row and many urgent
  // rows with distinct kinds; counting them is a scan. This is the cheap
  // counter the daily ceiling reads, and the ceiling is checked on every send.
  `CREATE TABLE IF NOT EXISTS mail_counters (
    sub TEXT NOT NULL,
    day TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sub, day)
  )`,
];

// ---------------------------------------------------------------- live sync counter
// The browser polls /api/revision every 20 seconds. The token used to be built
// by COUNT(*)ing eleven tables, so its cost grew with the database: at a few
// hundred orders it would read tens of thousands of rows per poll and exhaust
// D1's daily read allowance. Instead, one row holds a counter and database
// triggers bump it on every write, so a poll is always a single-row read.
//
// Two rules keep this safe, and both of them were learned the hard way:
//
//  1. The counter table is created before anything else in ensureSchema, on its
//     own statement and before any trigger. A trigger whose UPDATE targets a
//     missing table does not fail at creation — it fails on every later write to
//     the table it watches. D1 drops triggers with the table they are attached
//     to, but nothing drops a trigger when the table it *targets* disappears, so
//     a missing counter row breaks order creation, notes, audit logging and
//     sign-in at once, and the app cannot repair itself because repairing needs
//     a write.
//
//  2. Every table whose contents reach the browser belongs here. If a write
//     touches nothing in this list, the poll returns the same token and open
//     tabs never notice the change.
const REVISION_TABLES = [
  'settings', 'orders', 'order_stages', 'dispatches', 'users', 'dept_people',
  'access_requests', 'notifications', 'events', 'alerts', 'order_notes', 'order_tags',
  // These reach the snapshot or a screen, so a change must wake the tabs:
  'customers', 'attachments', 'saved_views', 'notification_reads',
] as const;

/**
 * The shape this file describes.
 *
 * **Bump it whenever DDL or ALTERS gains a statement.** It exists because of a
 * bug that cost a day: the fast path used to answer "schema is fine" from two
 * tables alone, so a database created by an earlier release never got the
 * columns added since — `attachments` had no `status`, and every upload died
 * with `table attachments has no column named status: SQLITE_ERROR`, on a
 * deployment where the code was perfectly correct.
 *
 * A version in the probe costs one row, exactly like the revision counter, and
 * it is the difference between a schema that repairs itself and one that has to
 * be rebuilt by hand.
 */
export const SCHEMA_VERSION = 2;

/** Whether this database is already in the shape above. Pure, so it is testable. */
export function schemaIsCurrent(
  row: { counter?: number | null; version?: number | null } | null | undefined,
): boolean {
  if (!row) return false;
  // The counter is the canary: without it every write in the app fails. A
  // database missing it needs the repair path even if its version says otherwise.
  if (!(Number(row.counter) > 0)) return false;
  return Number(row.version) >= SCHEMA_VERSION;
}

// Runs after ALTERS because some of these tables are created there, and a
// trigger cannot be attached to a table that does not exist yet. The counter
// table lives in DDL; only the triggers are here.
const POST_DDL: string[] = REVISION_TABLES.flatMap((table) => [
  `CREATE TRIGGER IF NOT EXISTS rev_${table}_ins AFTER INSERT ON ${table} BEGIN
    UPDATE revision SET n = n + 1, updated_at = datetime('now') WHERE id = 1;
  END`,
  `CREATE TRIGGER IF NOT EXISTS rev_${table}_upd AFTER UPDATE ON ${table} BEGIN
    UPDATE revision SET n = n + 1, updated_at = datetime('now') WHERE id = 1;
  END`,
  `CREATE TRIGGER IF NOT EXISTS rev_${table}_del AFTER DELETE ON ${table} BEGIN
    UPDATE revision SET n = n + 1, updated_at = datetime('now') WHERE id = 1;
  END`,
]);

/**
 * Schema setup. Idempotent, and cheap to call repeatedly, but it used to be
 * cached in a module-level promise so it ran once per isolate.
 *
 * That cache is what broke the assistant. A module-level promise is created
 * inside one request; if a second request arrives while the first is still
 * running, it awaits a promise it did not create. Cloudflare permits that only
 * with `handle_cross_request_promise_resolution`, and without it the await can
 * never settle - surfacing as "This promise was created by a request that has
 * since ended", on a chat request that had nothing to do with the schema.
 *
 * So nothing is cached across requests any more. Everything here is awaited
 * inside the caller's own lifetime. The DDL is a batch of `IF NOT EXISTS`
 * statements, which costs one round trip and returns no rows; that is a fair
 * price for never handing a promise to a request that did not create it.
 */
export async function ensureSchema(db: D1Database): Promise<void> {
  // Fast path: if the two tables every request depends on are there, the schema
  // is in place and there is nothing to (re)create. Running 50+ DDL statements on
  // every request is what made each call take ~8s.
  //
  // The probe itself has to be cheap in *rows*, not just in time, and this one
  // was not. `SELECT COUNT(*) FROM sqlite_master WHERE ...` walks the whole
  // schema — every table, index and trigger, ~50 rows — and it ran on every
  // request: `/api/delta` is polled every seven seconds per open tab, so the
  // probe alone cost roughly 600,000 rows a day per tab, which is what put the
  // workspace at 77% of the D1 free-tier daily ceiling.
  //
  // Both tables are probed with a primary-key lookup instead: a missing table
  // still throws, and the throw is still the signal to rebuild, so the repair
  // path of `smoke-live-sync` is untouched. Two rows, every request, forever —
  // and no flag cached between requests, which is a rule in this Worker for a
  // reason (a promise from one request may not be awaited by another).
  //
  // The counter part is deliberate. It used to be checked only during a rebuild,
  // so dropping just `revision` — the one table every trigger writes to — left
  // `users` present, the fast path said "fine", and every write afterwards
  // answered 500 with no way back. A missing `revision` now throws here.
  try {
    const row = await db
      .prepare(
        `SELECT (SELECT 1 FROM users LIMIT 1) AS core,
                (SELECT n FROM revision WHERE id = 1) AS counter,
                (SELECT version FROM schema_meta WHERE id = 1) AS version`,
      )
      .first<{ core: number | null; counter: number | null; version: number | null }>();
    // Still one statement, still a handful of rows — but now it also answers
    // "is this database the shape the code expects", so a release that adds a
    // column repairs itself on the first request instead of failing every write.
    if (schemaIsCurrent(row)) return;
  } catch { /* a missing table throws here: fall through and rebuild */ }
  {
    // The counter table comes first, on its own, before any batch. Every one
    // of the triggers writes to it, so if it is ever missing then every write
    // to every watched table fails — including the writes that would rebuild
    // the schema. Repairing it must not depend on a statement that can be
    // rolled back by that same failure.
    try {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS revision (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             n INTEGER NOT NULL DEFAULT 0,
             updated_at TEXT
           )`,
        )
        .run();
      await db.prepare(`INSERT OR IGNORE INTO revision (id, n, updated_at) VALUES (1, 0, datetime('now'))`).run();
    } catch (e) {
      console.error('revision counter could not be created', e);
    }
    await db.batch(DDL.map((sql) => db.prepare(sql)));
    for (const sql of ALTERS) {
      try {
        await db.prepare(sql).run();
      } catch {
        /* column already present on an older database */
      }
    }
    // After ALTERS: every table the triggers reference now exists. Kept in
    // one batch so it costs a single query against D1's per-invocation limit.
    await db.batch(POST_DDL.map((sql) => db.prepare(sql)));
    // Only once the shape is really there. A write that failed above leaves the
    // version behind, so the next request tries again instead of pretending.
    await db
      .prepare(
        `INSERT INTO schema_meta (id, version, updated_at) VALUES (1, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at`,
      )
      .bind(SCHEMA_VERSION)
      .run();
  }
}
