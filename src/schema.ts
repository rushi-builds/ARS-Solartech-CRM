// ARS Solartech - Order to Dispatch Management System
// Idempotent D1 bootstrap. Mirrors schema.sql; every statement is IF NOT EXISTS
// so it is safe to run on every cold isolate (and on an already-populated DB).
// Exported for `scripts/smoke-schema.mjs` (see the note on ALTERS).
export const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS profile_usage (sub TEXT NOT NULL, minute INTEGER NOT NULL, slots INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sub, minute))`,
  `CREATE TABLE IF NOT EXISTS profile_usage_seconds (sub TEXT NOT NULL, minute INTEGER NOT NULL, low INTEGER NOT NULL DEFAULT 0, high INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sub, minute))`,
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
  // Narrow event lookups to the rows they ask for. The id suffix preserves the
  // activity feed's newest-first order without a full scan and sort.
  `CREATE INDEX IF NOT EXISTS idx_ev_entity ON events(entity, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ev_actor ON events(actor_sub, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ev_ent_act_at ON events(entity, action, at)`,
  // Small append-maintained summaries replace recurring GROUP BY / DISTINCT
  // walks over the audit trail. They are rebuilt once on a schema repair.
  `CREATE TABLE IF NOT EXISTS event_facets (
    kind TEXT NOT NULL, value TEXT NOT NULL, name TEXT,
    PRIMARY KEY (kind, value)
  )`,
  `CREATE TABLE IF NOT EXISTS order_activity (
    order_id TEXT PRIMARY KEY, at TEXT NOT NULL
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
    detail, entity_id, actor_name,
    content='events', content_rowid='id', tokenize='trigram'
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_due ON orders(due_date)`,
  `CREATE INDEX IF NOT EXISTS idx_stage_order ON order_stages(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_disp_order ON dispatches(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_events_at ON events(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_events_profile_work ON events(entity, action, entity_id, id)`,
  // The dashboard asks each order for its newest audit row on every snapshot.
  // Without this index that was a GROUP BY over the whole events table.
  `CREATE INDEX IF NOT EXISTS idx_events_order_activity ON events(entity, entity_id, at)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`,
  // Which shape this database is in. Bumped by hand whenever DDL/ALTERS grows.
  // The one row the whole live-sync path reads. `n` is the change counter,
  // `schema_version` says which shape this database is in, and `events_seq` is
  // the newest audit id - carried here so a poll is a single row rather than
  // three queries that each read one.
  `CREATE TABLE IF NOT EXISTS revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    n INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT,
    schema_version INTEGER NOT NULL DEFAULT 0,
    events_seq INTEGER NOT NULL DEFAULT 0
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
  // "This step is yours if you take it." One row per person asked, so a stage
  // worked by two or three people can be offered to all of them at once, and
  // the step only changes hands when somebody says yes.
  `CREATE TABLE IF NOT EXISTS stage_requests (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL, stage TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'assign',            -- assign | transfer
    from_sub TEXT, from_name TEXT,                  -- transfer: who is handing it on
    to_sub TEXT NOT NULL, to_name TEXT,
    status TEXT NOT NULL DEFAULT 'pending',         -- pending | accepted | declined | cancelled
    created_at TEXT NOT NULL, created_by TEXT,
    decided_at TEXT, decided_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_stage_req_to ON stage_requests(to_sub, status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_stage_req_order ON stage_requests(order_id, stage, status)`,
];

// Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS,
// so each one is applied on its own and treated as done when it already exists.
// Exported for `scripts/smoke-schema.mjs`, which derives the shape a repaired
// database must end up with from these very statements instead of a copy of them.
export const ALTERS: string[] = [
  // The counter row grew two columns. `ALTER TABLE ... ADD COLUMN` with a default
  // is safe on a populated table, and the probe that reads them treats "no such
  // column" exactly like "no such table": repair, then read again.
  `ALTER TABLE revision ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE revision ADD COLUMN events_seq INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN pass_hash TEXT`,
  `ALTER TABLE users ADD COLUMN phone TEXT`,
  `ALTER TABLE order_stages ADD COLUMN assigned_sub TEXT`,
  `ALTER TABLE order_stages ADD COLUMN assigned_name TEXT`,
  // The whole team on a step, as JSON. A plant this size puts two or three
  // people on a stage, and one column per person would have meant a new
  // allocation every time somebody joined a step.
  `ALTER TABLE order_stages ADD COLUMN assigned_list TEXT`,
  // Did the order arrive with its design already made? Sales knows at intake and
  // nobody else does, so the answer is stored with the order rather than guessed
  // from the first stage being ticked.
  `ALTER TABLE orders ADD COLUMN design_ready TEXT`,
  `ALTER TABLE order_stages ADD COLUMN done_sub TEXT`,
  `ALTER TABLE order_stages ADD COLUMN done_name TEXT`,
  // The Design TL's verdict. 'pending' while the drawing sits with them,
  // 'changes' when they asked for something and the design is back with Design,
  // 'approved' once it may go to Purchase.
  `ALTER TABLE order_stages ADD COLUMN approval_state TEXT`,
  `ALTER TABLE order_stages ADD COLUMN changes_note TEXT`,
  `ALTER TABLE order_stages ADD COLUMN changes_by TEXT`,
  `ALTER TABLE order_stages ADD COLUMN changes_at TEXT`,
  // The Design TL chooses one responsible designer for a change request. This
  // routes the rework without rewriting the existing shared assignment list.
  `ALTER TABLE order_stages ADD COLUMN changes_to TEXT`,
  // Which round of "send it back" this is: 1, 2, 3... Written when the verdict
  // lands so every screen can name the change (desk, stage row, drawer) without
  // counting events. It only ever moves on 'changes' and never goes backwards.
  `ALTER TABLE order_stages ADD COLUMN changes_rev INTEGER`,
  // Keep one covering event index after upgrading a pre-merge PR database.
  `DROP INDEX IF EXISTS idx_ev_ent_id_at`,
  // On hold: a step the shop cannot work right now - the customer is waiting on
  // a payment, the site is not ready, the drawing is with somebody outside. The
  // step keeps its place in the pipeline and its planned date; what stops is the
  // clock, so nobody is chased for a delay that has a reason written next to it.
  `ALTER TABLE order_stages ADD COLUMN hold_at TEXT`,
  `ALTER TABLE order_stages ADD COLUMN hold_by TEXT`,
  `ALTER TABLE order_stages ADD COLUMN hold_note TEXT`,
  `ALTER TABLE orders ADD COLUMN approval TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE orders ADD COLUMN approved_by TEXT`,
  `ALTER TABLE orders ADD COLUMN approved_at TEXT`,
  `ALTER TABLE users ADD COLUMN dept_admin INTEGER NOT NULL DEFAULT 0`,
  // A person's own mail preference, next to the workspace-wide switchlist.
  // Stored on the account rather than in settings because it belongs to them:
  // they set it from their own screen, and an admin's Settings write must not
  // overwrite it by accident. `mail_off_at` and the note are kept so the notice
  // an admin reads says when and why, not just that it happened.
  `ALTER TABLE users ADD COLUMN mail_off INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN mail_off_note TEXT`,
  `ALTER TABLE users ADD COLUMN mail_off_at TEXT`,
  `ALTER TABLE users ADD COLUMN mail_mode TEXT`,
  `ALTER TABLE users ADD COLUMN depts TEXT`,
  // A face, as a small data URL (never more than ~45 KB of image), and the
  // moment it last changed - which is the cache key the browser gets. The
  // picture itself is deliberately not in the snapshot: a workspace with 40
  // people would put half a megabyte of photographs into every page load for
  // avatars most of those pages never draw.
  // Which palette this person last chose. Null means light, which is the flat
  // default this app has always opened with; the choice travels with the
  // account so it follows them to the next machine instead of staying in one
  // browser's localStorage.
  `ALTER TABLE users ADD COLUMN theme TEXT`,
  `ALTER TABLE users ADD COLUMN photo TEXT`,
  `ALTER TABLE users ADD COLUMN photo_at TEXT`,
  // The colour of this person's initials face when they keep no photograph.
  // Null keeps the colour picked from their name; a number is the hue they
  // chose in Edit profile. Stored on the account like the theme, so the
  // choice follows them to the next machine instead of staying in a browser.
  `ALTER TABLE users ADD COLUMN ava_hue INTEGER`,
  // A full colour of their own (#rrggbb), picked in the profile colour
  // picker. It outranks ava_hue when present: the hue is a quick choice, this
  // is theirs. Null means they never picked one.
  `ALTER TABLE users ADD COLUMN ava_color TEXT`,
  // The rest of a person's profile, editable by an admin from the profile card.
  // All optional: a name, a department and a role are still enough for an
  // account to work, and a workspace that never fills these in loses nothing
  // but the extra lines on the card.
  `ALTER TABLE users ADD COLUMN job_title TEXT`,
  `ALTER TABLE users ADD COLUMN instagram TEXT`,
  `ALTER TABLE users ADD COLUMN linkedin TEXT`,
  // A Microsoft Teams link (or the work email it should open a chat with), so
  // the card can reach people where the plant actually talks.
  `ALTER TABLE users ADD COLUMN teams TEXT`,
  // When this person first and last signed in. The sessions table cannot answer
  // that honestly: a session row is deleted when it expires or is revoked, so
  // "first sign-in" would move forward every time somebody tidied their
  // devices. Two columns written once per sign-in cost one row a day and keep
  // the answer for as long as the account exists.
  `ALTER TABLE users ADD COLUMN first_login_at TEXT`,
  // A welcome that has not been told yet. Set when an account is created while
  // the welcome mail is held, or when the send failed, and cleared the moment one
  // goes out. It is what lets "send the welcomes" mean the people still waiting
  // rather than the whole team a second time.
  `ALTER TABLE users ADD COLUMN welcome_pending INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN last_login_at TEXT`,
  // Not every request a person sends is for a role: switching their own mail
  // off also goes to an admin, and it has to be told apart from an access ask
  // in the same list. 'access' | 'mail'.
  `ALTER TABLE access_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'access'`,
  // A note can carry a verdict, the same three the drawing check uses.
  //
  // The conversation on an order is not only chatter: "plate 8 mm confirmed",
  // "galvanising is thin" are findings, and a finding that reads like every
  // other line of talk gets skimmed. One nullable column is enough to let a
  // person mark their entry Pass / Fail / Under review and have it stand out,
  // and null means the entry is just a note. Deliberately not a separate table:
  // a verdict without the sentence it belongs to is not information.
  `ALTER TABLE order_notes ADD COLUMN verdict TEXT`,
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
  // The text the browser read out of the PDF, kept with the report. Without it,
  // "fix & re-check" had nothing to read the second time and judged the file on
  // its weight and grade alone - three checks instead of twelve, ending in "the
  // machine could not read this file" for a drawing it had read perfectly well
  // a minute earlier. Keeping the text makes a re-check the same scan, not a
  // smaller one.
  `ALTER TABLE attachments ADD COLUMN check_pages TEXT`,
  // Where a file actually lives when it is not in D1. `drive_file_id` is the
  // whole pointer: the archive owns the bytes, and the row keeps the name, the
  // size, the mime type and this id - a few hundred bytes instead of megabytes.
  // `drive_folder` is what the bridge filed it under (`Orders/ARS-2627-001`), so
  // a person can find the same drawing in Drive without asking the CRM.
  `ALTER TABLE attachments ADD COLUMN drive_file_id TEXT`,
  `ALTER TABLE attachments ADD COLUMN drive_folder TEXT`,
  // The QC inspection. One row per line per order, replaced as it is filled in -
  // there is no revision history because a rejected part is re-made and the line
  // simply goes back to pass, with the audit trail holding the fact that it
  // moved. Kept out of REVISION_TABLES on purpose: the event written beside it
  // already wakes every open tab, and a delta that cannot carry the rows would
  // only repaint a card with the same data in it.
  `CREATE TABLE IF NOT EXISTS qc_checks (
    order_id TEXT NOT NULL, item TEXT NOT NULL, result TEXT NOT NULL,
    note TEXT, checked_by TEXT, checked_name TEXT, checked_at TEXT NOT NULL,
    label TEXT,
    PRIMARY KEY (order_id, item)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qc_checks_order ON qc_checks(order_id)`,
  // A check of the shop's own. The twelve fixed lines stay fixed - they are what
  // makes two inspections comparable - but a particular lot sometimes has
  // something else worth signing off ("site welding at column C4"). A custom
  // line is a row with a label and a key of its own, so it lives in the same
  // table and is read by the same code.
  `ALTER TABLE qc_checks ADD COLUMN label TEXT`,
  // Price is recorded on the order and nowhere else. A lorry's invoice value is
  // its quantity against this rate, computed when the document is drawn - one
  // number to change means one number to change, and no stored total can drift
  // away from the rows it is supposed to add up. Both nullable: an order that
  // has not been priced is a real state, and printing ₹0.00 for it would be a
  // lie on paper.
  `ALTER TABLE orders ADD COLUMN rate REAL`,
  `ALTER TABLE orders ADD COLUMN gst REAL`,
  // Explicit document grand total, independent of rate/MT and GST calculations.
  `ALTER TABLE orders ADD COLUMN grand_total REAL`,
  // Document amounts and line rates, independent of operational pricing.
  `ALTER TABLE orders ADD COLUMN document_values TEXT`,
  // One note for the whole inspection instead of a note on every line: twelve
  // boxes to fill is a form, and a form gets filled in with dashes. What a shop
  // actually needs is the one sentence the inspector would say out loud.
  `ALTER TABLE orders ADD COLUMN qc_note TEXT`,
  // The vendor's own number for the order - the "OC /26-27/231" printed on the
  // confirmation. Kept beside our own id rather than replacing it: the id is in
  // every link, report and Drive folder already, but the office reads, searches
  // and argues in the OC number, so that is the number on the screen.
  `ALTER TABLE orders ADD COLUMN ref TEXT`,
  // An order on hold stops entirely: no countdown, no overdue, no reminder. The
  // sentence is the answer the office gives when the floor asks "why is this one
  // not moving", so it lives with the hold.
  `ALTER TABLE orders ADD COLUMN hold_at TEXT`,
  `ALTER TABLE orders ADD COLUMN hold_by TEXT`,
  `ALTER TABLE orders ADD COLUMN hold_note TEXT`,
  // The working days this order has already spent on hold, added up at each
  // release. The plan is derived from the confirmation date, so this is what
  // keeps a hold from eating the shop's promise: every planned day moves on by
  // the days the order was stopped, and "kitne din bache" counts from there.
  `ALTER TABLE orders ADD COLUMN hold_days INTEGER NOT NULL DEFAULT 0`,
  // The two-part Design workflow: TDS & BOM first, MF & Design after the
  // customer passes it. The phase lives on the order, not on a stage - the
  // stage table keeps its eight steps, and this says which part of Design the
  // order is in: null (never started / predates the flow), 'building', 'sales'
  // (designer done, sales verifying), 'customer' (with the customer), 'changes'
  // (sent back - the designer redoes it) and 'passed' (drawing may start).
  // `tds_revision` counts the need-changes loop (1, 2, 3, 4...); `tds_days` is
  // the sum of the working days the customer's change rounds asked for, fed
  // into the plan beside `hold_days` so every future date moves with it.
  `ALTER TABLE orders ADD COLUMN tds_state TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_revision INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE orders ADD COLUMN tds_note TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_days INTEGER NOT NULL DEFAULT 0`,
  // The designer who makes the TDS & BOM is the designer who makes MF & Design
  // - one drawing hand from paper to floor, so the answer to "who knows this
  // order" is one name. The history below records every hand and verdict.
  `ALTER TABLE orders ADD COLUMN tds_sub TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_name TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_at TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_by TEXT`,
  `ALTER TABLE orders ADD COLUMN tds_history TEXT`,
  // A design change that lands after Production has started is a different
  // problem from one that lands before it: the shed is already cutting. The
  // pending ask and Production's decision (who, when, why) live here as JSON
  // so the drawer can show the alert and the answer together.
  `ALTER TABLE orders ADD COLUMN late_change TEXT`,
  // A person's own link - a portfolio, a shop page, a folder of drawings. Label
  // and URL, because "https://…" on a card tells nobody what is on the other
  // side of it.
  `ALTER TABLE users ADD COLUMN custom_label TEXT`,
  `ALTER TABLE users ADD COLUMN custom_url TEXT`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, channel TEXT NOT NULL, target TEXT,
    title TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'queued', error TEXT,
    sub TEXT, order_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_at ON notifications(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_sub ON notifications(sub)`,
  // Session metadata so a user can see and revoke their own signed-in devices.
  // The provider's own id for a WhatsApp message, so a delivery receipt that
  // arrives minutes later can be matched to the row that queued it.
  // Two-step sign-in: the shared secret, whether it is switched on, and the
  // recovery codes (sha256 hashes, never the codes themselves).
  `ALTER TABLE users ADD COLUMN totp_secret TEXT`,
  `ALTER TABLE users ADD COLUMN totp_on INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN totp_recovery TEXT`,
  // Whether two-step was ever switched on for this account. The sign-in gate
  // holds a never-enrolled admin/owner until the first enrollment is proved;
  // once this is 1, the settings switch alone decides - off stays off.
  `ALTER TABLE users ADD COLUMN totp_ever INTEGER NOT NULL DEFAULT 0`,
  // The five minutes between a right password and a right code. A ticket is a
  // row, not a signed string: it can be used once, it can be taken away, and it
  // cannot be replayed from a browser history.
  `CREATE TABLE IF NOT EXISTS login_tickets (
    id TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_tickets_exp ON login_tickets(expires_at)`,
  `ALTER TABLE notifications ADD COLUMN wa_id TEXT`,
  // What the provider said afterwards. Kept out of `notifications` because a
  // message collects several of these over its life (sent, delivered, read).
  `CREATE TABLE IF NOT EXISTS wa_receipts (
    wa_id TEXT NOT NULL,
    status TEXT NOT NULL,
    at TEXT NOT NULL,
    error TEXT,
    PRIMARY KEY (wa_id, status, at)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wa_receipts_at ON wa_receipts(at DESC)`,
  `ALTER TABLE sessions ADD COLUMN user_agent TEXT`,
  `ALTER TABLE sessions ADD COLUMN ip TEXT`,
  `ALTER TABLE sessions ADD COLUMN last_seen TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)`,
  // Wrong passwords, counted where every isolate can see them. The isolate's own
  // `Map` in worker.ts answers in a microsecond but forgets everything when
  // Cloudflare recycles it, which is exactly what a guessing script waits for.
  // `key` is a truncated hash, so this table is not a list of who works here.
  `CREATE TABLE IF NOT EXISTS login_attempts (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    PRIMARY KEY (scope, key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_attempts_last ON login_attempts(last_at)`,
  // The code that goes to a mailbox when somebody cannot use an authenticator
  // app. Keyed by the login ticket, so it only ever answers that one
  // half-finished sign-in - and it is spent with the ticket.
  `CREATE TABLE IF NOT EXISTS login_otps (
    ticket TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_otps_exp ON login_otps(expires_at)`,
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
    pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, edited_at TEXT,
    verdict TEXT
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
    status TEXT NOT NULL DEFAULT 'uploaded', reviewed_by TEXT, reviewed_name TEXT,
    reviewed_at TEXT, review_note TEXT,
    -- Legacy, kept so nothing has to be migrated on a live workspace: the old
    -- two-step upload wrote these. No code reads or writes them now.
    weight_kg REAL, grade TEXT, drawing_no TEXT, rev TEXT,
    check_json TEXT, check_fails INTEGER NOT NULL DEFAULT 0,
    check_warns INTEGER NOT NULL DEFAULT 0, details_by TEXT, details_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_order ON attachments(order_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_customer ON attachments(customer_id, created_at DESC)`,
  // The stop-gap, not the home. Files belong in the archive (`drive_file_id`) or
  // in a bucket; this table exists for the case where the archive cannot be
  // reached and somebody still has a drawing to attach - a file that can be
  // downloaded beats a polite error. Pieces stay empty whenever the archive
  // answers, which is the normal path.
  `CREATE TABLE IF NOT EXISTS attachment_chunks (
    attachment_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (attachment_id, seq)
  )`,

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
  // per person per order per kind per day - the UNIQUE key is what stops the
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
  // One row per "I forgot my password" email. The code is stored the same way a
  // password is - hashed - because a table full of plaintext codes is a table
  // full of temporary passwords, and an operator reading the database should not
  // be able to sign in as anyone.
  `CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_password_resets_sub ON password_resets(sub, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS mail_counters (
    sub TEXT NOT NULL,
    day TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sub, day)
  )`,
  // How far the event sweep has read the audit log, one row per stream.
  //
  // The audit log is already the record of everything that happens, so event
  // mail reads it rather than growing a second outbox that could drift from it.
  // The cursor is what stops a fresh deployment from mailing a week of history,
  // and it is only advanced past events that were handled - a send that failed
  // is retried on the next tick instead of being skipped.
  `CREATE TABLE IF NOT EXISTS mail_cursor (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0,
    at TEXT
  )`,
  // The lines the briefing has already carried, so a notice does not come back
  // every Monday. One row per day per line; the reader takes the last month.
  `CREATE TABLE IF NOT EXISTS notice_used (
    day TEXT NOT NULL,
    sig TEXT NOT NULL,
    text TEXT,
    PRIMARY KEY (day, sig)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notice_used_day ON notice_used(day DESC)`,
  // Wording the assistant produced, kept so the same fact is not sent to the
  // model twice: a briefing line is written once per person per day, and a
  // retry of the same morning reuses it instead of paying for it again.
  `CREATE TABLE IF NOT EXISTS ai_cache (
    key TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    model TEXT,
    at TEXT NOT NULL
  )`,
  // Keys pasted into Settings, Connections, Plugins: one row per service,
  // read by the assistant when no Worker secret covers it. Never selected
  // into a snapshot; the keys API answers with the last four characters only.
  `CREATE TABLE IF NOT EXISTS ai_keys (
    slug TEXT PRIMARY KEY,
    secret TEXT NOT NULL,
    label TEXT,
    model TEXT,
    updated_at TEXT NOT NULL,
    updated_by TEXT
  )`,
  // A heart on a profile card: one row per (viewer, profile) pair, so the count
  // is honest without a counter column that could drift, and taking the like
  // back is a delete rather than a second number to keep in step. Deliberately
  // not in REVISION_TABLES: a like is social, not workspace state every open
  // tab needs to re-read, so it must not wake the poll.
  `CREATE TABLE IF NOT EXISTS user_likes (
    from_sub TEXT NOT NULL,
    to_sub TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (from_sub, to_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_likes_to ON user_likes(to_sub)`,
  // ── documents that leave the building ──────────────────────────────
  // The pencil marks on a printed document. One row per sheet, a JSON object of
  // the lines somebody typed over. Deliberately not columns: what a document may
  // edit is a list in code (DOC_FIELDS), and a column added there would be a
  // schema change every time the office wants one more line.
  `CREATE TABLE IF NOT EXISTS doc_edits (
    doc_kind TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    fields TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT,
    updated_by TEXT,
    updated_by_name TEXT,
    PRIMARY KEY (doc_kind, doc_id)
  )`,
  // Every send, successful or not. A mail that failed has to be visible as a
  // failure, with the provider's reason, or the office believes it went.
  `CREATE TABLE IF NOT EXISTS doc_sends (
    id TEXT PRIMARY KEY,
    doc_kind TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    doc_no TEXT NOT NULL,
    channel TEXT NOT NULL,
    to_addr TEXT,
    status TEXT NOT NULL,
    error TEXT,
    link_id TEXT,
    sent_at TEXT NOT NULL,
    by_sub TEXT,
    by_name TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_doc_sends_doc ON doc_sends(doc_kind, doc_id, sent_at DESC)`,
  // A share link is a capability: the token itself is never stored, only its
  // hash, so a copy of the database cannot be turned into working links.
  `CREATE TABLE IF NOT EXISTS doc_links (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    doc_kind TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    doc_no TEXT NOT NULL,
    expires_at TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    created_by_name TEXT,
    views INTEGER NOT NULL DEFAULT 0,
    last_view_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_doc_links_doc ON doc_links(doc_kind, doc_id)`,
  // ---------------------------------------------------------------- the bill of material
  //
  // A configuration is the sheet the design floor already keeps: one named
  // structure (2PX4_15°, 2PX3_10° Without Walkway) with its parts, its finish,
  // its section and its weight. It is a template, not an order - the same
  // configuration is sold again and again with a different table count.
  //
  // Nothing here is required for an order to work. An order with no BOM keeps
  // behaving exactly as it did: a weight in MT, one line on a challan.
  `CREATE TABLE IF NOT EXISTS bom_configs (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT,
    angle REAL,
    walkway INTEGER NOT NULL DEFAULT 0,
    module_wp REAL,
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,
  // One part on one configuration. The column order is the sheet's own, left to
  // right, because the person maintaining this is reading the sheet beside it.
  `CREATE TABLE IF NOT EXISTS bom_config_lines (
    config_id TEXT NOT NULL,
    item_no TEXT NOT NULL,
    part_code TEXT,
    component TEXT NOT NULL,
    section TEXT,
    finish TEXT NOT NULL DEFAULT 'HDG',
    length_m REAL,
    unit_wt REAL,
    qty REAL NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (config_id, item_no)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bom_lines_config ON bom_config_lines(config_id, sort)`,
  // The BOM as it was sold on this order. Copied, never referenced: a
  // configuration edited next month must not rewrite an order that was priced
  // and dispatched against last month's sheet.
  `CREATE TABLE IF NOT EXISTS order_bom (
    order_id TEXT NOT NULL,
    item_no TEXT NOT NULL,
    part_code TEXT,
    component TEXT NOT NULL,
    section TEXT,
    finish TEXT NOT NULL DEFAULT 'HDG',
    length_m REAL,
    unit_wt REAL,
    qty REAL NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    -- Copied at the moment the order took the sheet, so the order can always
    -- answer "which sheet was I built from".
    config_code TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    PRIMARY KEY (order_id, item_no)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_order_bom_order ON order_bom(order_id, sort)`,
  // ---------------------------------------------------------------- what left on the lorry
  //
  // A dispatch was one row: a quantity in MT, a vehicle and an invoice. A real
  // challan is a list - "Column 100x50x15x3mm, L-1600 25 Nos, L-2130 2 Nos" -
  // because a customer signs for pieces, not for a tonnage. This is that list.
  //
  // Against `order_bom` when the order has a sheet, so the balance per item is
  // arithmetic; against nothing when it does not, because a shop that has not
  // started using BOMs still sends lorries.
  `CREATE TABLE IF NOT EXISTS dispatch_lines (
    dispatch_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    part_code TEXT,
    component TEXT NOT NULL,
    section TEXT,
    finish TEXT,
    length_m REAL,
    qty REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'Nos',
    remark TEXT,
    PRIMARY KEY (dispatch_id, line_no)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_dispatch_lines_disp ON dispatch_lines(dispatch_id, line_no)`,
  // Proof of delivery. The CRM stopped at "the lorry left", which is the moment
  // the shop stops being able to answer the only question a customer asks after
  // dispatch: did it arrive, and who signed for it.
  `ALTER TABLE dispatches ADD COLUMN pod_no TEXT`,
  `ALTER TABLE dispatches ADD COLUMN pod_date TEXT`,
  `ALTER TABLE dispatches ADD COLUMN pod_by TEXT`,
  `ALTER TABLE dispatches ADD COLUMN pod_note TEXT`,
  // How many tables of the configuration this order is. The BOM sheet counts one
  // table; an order for six tables is the same sheet six times over. Kept on the
  // order rather than multiplied into every BOM row, so changing it re-costs the
  // whole order instead of silently rewriting line quantities.
  `ALTER TABLE orders ADD COLUMN tables INTEGER`,
  // ---------------------------------------------------------------- when the money comes in
  //
  // An order has carried a rate and a tonnage since it was priced, so its value
  // was never in question. When that value is payable was, and the shop runs on
  // the answer: the advance buys the steel, the second tranche lets the lorry
  // leave, the balance follows the signature.
  //
  // Three integer-ish shares on the order rather than three enum values, because
  // a customer who pays on delivery and one who pays a third up front are doing
  // the same thing in different proportions. `pay.ts` is the only place that
  // divides a contract by them.
  `ALTER TABLE orders ADD COLUMN pay_advance REAL`,
  `ALTER TABLE orders ADD COLUMN pay_before_dispatch REAL`,
  `ALTER TABLE orders ADD COLUMN pay_after_delivery REAL`,
  // Money that arrived. One row per transfer, because a customer who pays the
  // advance in two NEFTs has paid the advance and the screen should say so; and
  // because a payment can be filed against the wrong milestone and has to be
  // movable without rewriting the order.
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    amount REAL NOT NULL,
    paid_on TEXT,
    ref TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id, paid_on)`,
  // ---------------------------------------------------------------- the paper before the order
  //
  // The workspace began at a confirmed order, so everything upstream of it lived
  // in WhatsApp and somebody's head. A quotation is a priced promise with a date
  // after which it is worth nothing, and the customer's PO is checked against it
  // before an order exists at that figure. `src/quote.ts` holds the arithmetic.
  //
  // Kept out of the snapshot on purpose: a quote is one sheet a person opens, and
  // quoting history grows without bound - an order book does not, but a file of
  // every sheet ever offered does.
  `CREATE TABLE IF NOT EXISTS quotes (
    id TEXT PRIMARY KEY,
    no TEXT NOT NULL UNIQUE,
    customer TEXT NOT NULL,
    project TEXT,
    structure_type TEXT,
    kwp REAL,
    mt REAL,
    tables INTEGER,
    ohp_pct REAL,
    gst_pct REAL,
    basic REAL,
    taxable REAL,
    total REAL,
    status TEXT NOT NULL DEFAULT 'draft',
    sent_on TEXT,
    valid_days INTEGER,
    po_no TEXT,
    po_date TEXT,
    po_value REAL,
    order_id TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status, created_at)`,

  // A job that leaves the gate.
  //
  // The three numbers that matter are sent weight, returned weight and the
  // vendor's bill, and they only make sense together - which is why they live on
  // one row rather than in a ledger nobody joins up. The loss is deliberately
  // stored as nothing at all: it is sent minus returned, computed in outside.ts,
  // because a stored difference is a number that goes stale the first time
  // somebody corrects a weight.
  `CREATE TABLE IF NOT EXISTS outside_jobs (
    id TEXT PRIMARY KEY,
    no TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL,
    vendor TEXT NOT NULL,
    process TEXT NOT NULL,
    basis TEXT NOT NULL DEFAULT 'kg',
    rate REAL NOT NULL DEFAULT 0,
    gst_pct REAL,
    sent_kg REAL,
    back_kg REAL,
    sent_nos REAL,
    back_nos REAL,
    kwp REAL,
    challan_no TEXT,
    sent_on TEXT,
    back_on TEXT,
    bill_no TEXT,
    bill_date TEXT,
    bill_amount REAL,
    status TEXT NOT NULL DEFAULT 'draft',
    notes TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_outside_order ON outside_jobs(order_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_outside_status ON outside_jobs(status, created_at)`,
  // One challan is one job. Two rows for the same challan is how a bill gets
  // paid twice.
  //
  // Partial, and only where a challan number exists: two jobs for the same
  // vendor and process with no challan yet is the ordinary case - the first has
  // not been numbered, and the second is the next lot. Indexing those as equal
  // would refuse a real job with a database error, which is exactly what
  // happened the first time this ran.
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_outside_once ON outside_jobs(order_id, vendor, process, challan_no)
     WHERE challan_no IS NOT NULL AND challan_no <> ''`,
  `CREATE TABLE IF NOT EXISTS quote_lines (
    quote_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    description TEXT NOT NULL,
    hsn TEXT,
    qty REAL NOT NULL DEFAULT 1,
    unit TEXT,
    rate REAL NOT NULL DEFAULT 0,
    remark TEXT,
    PRIMARY KEY (quote_id, line_no)
  )`,

  // ------------------------------------------------------------- sales desk
  // The enquiry, before there is a customer. Every other table in this file
  // starts from a customer that already exists; this is the only one that may
  // not, because that is the order in which the work actually arrives.
  //
  // `prospect` rather than `customer` on purpose: it is free text, it may be a
  // person's first name, and half of them will never become a `customers` row.
  // `customer_id` is written only when the lead is won and an order is raised.
  `CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    no TEXT NOT NULL UNIQUE,
    prospect TEXT NOT NULL,
    customer_id TEXT,
    project TEXT,
    site TEXT,
    stage TEXT NOT NULL DEFAULT 'new',
    source TEXT,
    owner_sub TEXT,
    owner_name TEXT,
    phone TEXT,
    email TEXT,
    contact TEXT,
    kwp REAL,
    value REAL,
    quote_id TEXT,
    order_id TEXT,
    follow_up_on TEXT,
    last_touch_at TEXT,
    lost_reason TEXT,
    lost_note TEXT,
    notes TEXT,
    response_days INTEGER,
    closed_at TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,

  // One row per time a person touched the lead. The stage is recorded with the
  // touch so the history survives the lead's own stage moving on - "contacted on
  // the 3rd, measured on the 9th" is the shape of a deal being worked, and it
  // cannot be reconstructed from the current stage alone.
  `CREATE TABLE IF NOT EXISTS lead_touches (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL,
    at TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'note',
    stage TEXT,
    note TEXT,
    by_sub TEXT,
    by_name TEXT,
    next_on TEXT
  )`,

  // The last enquiry number given out. Reading the highest number in the list
  // instead handed two people the same one when they saved together, and gave a
  // deleted enquiry's number to the next customer.
  `CREATE TABLE IF NOT EXISTS lead_numbers (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    n INTEGER NOT NULL
  )`,

  // A month's number for one person, or for the shop when `owner_sub` is ''.
  // Separate from `settings` because it is a row per month per person and
  // rewriting a JSON blob to change one number is how two people's targets get
  // lost at once.
  `CREATE TABLE IF NOT EXISTS sales_targets (
    owner_sub TEXT NOT NULL,
    month TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    updated_at TEXT,
    updated_by TEXT,
    PRIMARY KEY (owner_sub, month)
  )`,

  // ---------------------------------------------------------------- connections
  //
  // Where enquiries come from, and what happened to the last one that arrived.
  //
  // One row per channel the shop has switched on, not one row per lead: the
  // questions here are "is this working" and "when did it last bring anything",
  // and neither can be answered from the leads alone - a channel that has gone
  // quiet looks exactly like a shop with no leads.
  //
  // `secret` is the token the sender signs with. It is stored because the
  // endpoint has to compare it on a request that carries no session; it is never
  // read back out to the browser (see `connectionView`), only replaced.
  `CREATE TABLE IF NOT EXISTS sales_connections (
    key TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    label TEXT,
    secret TEXT,
    config TEXT,
    last_at TEXT,
    last_note TEXT,
    last_ok INTEGER,
    created_at TEXT NOT NULL,
    created_by TEXT,
    updated_at TEXT,
    updated_by TEXT
  )`,

  // What arrived, and what became of it. Kept apart from `leads` because the
  // interesting rows are the ones that did NOT become a lead: a duplicate that
  // updated an enquiry, or a payload this shop could not read, is exactly what
  // somebody is looking for when the channel "stopped working".
  `CREATE TABLE IF NOT EXISTS sales_intake (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    at TEXT NOT NULL,
    external_id TEXT,
    lead_id TEXT,
    outcome TEXT NOT NULL,
    note TEXT,
    payload TEXT
  )`,

  `CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads (stage)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_follow ON leads (follow_up_on)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads (owner_sub)`,
  `CREATE INDEX IF NOT EXISTS idx_lead_touches_lead ON lead_touches (lead_id)`,
];
/**
 * `ALTERS` holds two different kinds of statement, and the repair has to treat
 * them differently.
 *
 * A `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` cannot fail,
 * whichever database it runs against, so they belong in one batch: 27 statements,
 * one round trip. An `ALTER TABLE ... ADD COLUMN` fails on every database that
 * already has the column, so those have to be decided one at a time - and the
 * free plan allows **50 queries per Worker invocation**, which the first request
 * after a deploy cannot afford to spend on statements that only re-learn that a
 * table exists.
 */
// ---------------------------------------------------------- the sales dashboard
//
// `orders.owner_sub` is the account that brought the order. `sales_owner` stays
// exactly as it is - it is printed on documents and typed by people who know who
// took the call - but it is a name, and a name is not an identity. Everything
// that groups work by person reads the sub and falls back to the name only where
// the dashboard can say out loud that it is guessing.
//
// `leads.from_sub` is who referred the enquiry, for the case the desk already
// supports: a telecaller records it, a rep owns it. Without it, the chain from
// "whose lead was this" to "whose order is this" breaks at exactly the point
// somebody asks the question.
// The columns first, then the indexes on them.
//
// This split is not tidiness. These two lived in the one create-batch at first,
// and `CREATE INDEX ... ON orders(owner_sub)` failed because the column it named
// did not exist yet - which failed the *whole* batch, so the columns were never
// added either, and every request 500'd with "no such column: owner_sub". An
// index has to be built after the thing it indexes, so it gets its own batch
// that runs after the column loop.
// The columns go into ALTERS itself, so they are part of the declared shape and
// the schema fingerprint sees them. Only the indexes need their own batch, and
// they run after the column loop below.
ALTERS.push(
  'ALTER TABLE orders ADD COLUMN owner_sub TEXT',
  'ALTER TABLE leads ADD COLUMN from_sub TEXT',
  // Where an enquiry arrived from, and the sender's own id for it. Both are
  // written by the intake route only; a lead typed in by hand has neither, which
  // is why both are nullable rather than defaulted.
  'ALTER TABLE leads ADD COLUMN channel TEXT',
  'ALTER TABLE leads ADD COLUMN external_id TEXT',
  'ALTER TABLE leads ADD COLUMN last_inbound_at TEXT',
  'ALTER TABLE leads ADD COLUMN whatsapp TEXT',
  'ALTER TABLE leads ADD COLUMN city TEXT',
  'ALTER TABLE leads ADD COLUMN campaign TEXT',
  'ALTER TABLE leads ADD COLUMN segment TEXT',
  'ALTER TABLE leads ADD COLUMN priority TEXT',
  'ALTER TABLE leads ADD COLUMN monthly_bill REAL',
  // What the shop actually sells: a structure type and the steel it needs, in MT.
  'ALTER TABLE leads ADD COLUMN structure_type TEXT',
  'ALTER TABLE leads ADD COLUMN mt REAL',
  'ALTER TABLE leads ADD COLUMN coating TEXT',
  'ALTER TABLE leads ADD COLUMN follow_up_time TEXT',
  // The version of the row. Every change that somebody could be overwriting adds
  // one, and a form saves only against the version it was opened on.
  'ALTER TABLE leads ADD COLUMN rev INTEGER NOT NULL DEFAULT 1',
  // The price told to the customer. Per kg is used when both are there.
  'ALTER TABLE leads ADD COLUMN rate_kw REAL',
  'ALTER TABLE leads ADD COLUMN rate_kg REAL',
  // The day the customer asked, which is not always the day it was typed in.
  'ALTER TABLE leads ADD COLUMN enquiry_on TEXT',
  // The finished enquiry this customer came back from.
  'ALTER TABLE leads ADD COLUMN prev_lead_id TEXT',
  // One per opened form (or per message from a channel), so a double click or a
  // retry finds the row it already made.
  'ALTER TABLE leads ADD COLUMN client_key TEXT',
);
const ALTERS_SALES_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_orders_owner ON orders(owner_sub)',
  'CREATE INDEX IF NOT EXISTS idx_orders_podate ON orders(po_date)',
  // The intake route looks an arrival up by these two before it writes anything,
  // so they are indexed like any other lookup a request makes.
  'CREATE INDEX IF NOT EXISTS idx_leads_external ON leads(external_id)',
  'CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone)',
  'CREATE INDEX IF NOT EXISTS idx_leads_client_key ON leads(client_key)',
  'CREATE INDEX IF NOT EXISTS idx_leads_order ON leads(order_id)',
];

/**
 * The statements that may run in the idempotent create batch.
 *
 * `CREATE ... IF NOT EXISTS` cannot fail - with one exception that cost a
 * workspace its boot: a `CREATE INDEX` on a column added by the loop *below* it.
 * The index is idempotent but the column it names is not there yet, so it failed
 * the whole batch, the columns never ran, and every request answered "no such
 * column: owner_sub". An index on a new column therefore never travels here; it
 * runs in `ALTERS_SALES_INDEXES`, after the columns.
 */
const ALTERS_CREATE = ALTERS.filter((sql) =>
  /^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+IF\s+NOT\s+EXISTS/i.test(sql.trim()),
);
const ALTERS_COLUMN = ALTERS.filter((sql) => !ALTERS_CREATE.includes(sql));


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
//     missing table does not fail at creation - it fails on every later write to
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
  // A payment moves the card the moment it is recorded, so it must wake the tabs
  // exactly like a stage does.
  'payments',
  // A quote that becomes an order changes the order book, and another tab with
  // the quote list open should see it. Not in the snapshot, but still a change
  // worth waking for.
  'quotes',
  // A job going out or coming back changes what is in the shed, and the order
  // screen says so. It must wake the tabs the way a dispatch does.
  'outside_jobs',
  'settings', 'orders', 'order_stages', 'dispatches', 'users', 'dept_people',
  'access_requests', 'notifications', 'events', 'alerts', 'order_notes', 'order_tags',
  // These reach the snapshot or a screen, so a change must wake the tabs:
  'customers', 'attachments', 'saved_views', 'notification_reads',
  // A send is shown on the invoice it belongs to, so it must wake the poll.
  'doc_sends',
  // The BOM reaches the screen that prices the order, so a change to a
  // configuration or an order's own sheet has to wake the tabs.
  'bom_configs', 'bom_config_lines', 'order_bom',
  // A lorry's manifest reaches the challan, the order drawer and the balance
  // per item, so it has to wake the poll like any other row.
  'dispatch_lines',
  // Two salespeople on the same enquiry is the one thing a lead board must
  // never allow, so a stage move on one screen has to reach the other tab.
  'leads', 'lead_touches', 'sales_targets',
  // Switching a channel on, or the last enquiry it delivered, is shown on the
  // settings tab beside the switch, so it has to wake the poll.
  'sales_connections', 'sales_intake',
] as const;

/**
 * The shape this file describes.
 *
 * **Bump it whenever DDL or ALTERS gains a statement.** It exists because of a
 * bug that cost a day: the fast path used to answer "schema is fine" from two
 * tables alone, so a database created by an earlier release never got the
 * columns added since - `attachments` had no `status`, and every upload died
 * with `table attachments has no column named status: SQLITE_ERROR`, on a
 * deployment where the code was perfectly correct.
 *
 * A version in the probe costs one row, exactly like the revision counter, and
 * it is the difference between a schema that repairs itself and one that has to
 * be rebuilt by hand.
 */
// 20: `welcome_drafts` - welcome mails written before they are sent.
// 21: the drafts are gone. A welcome is written and sent in one act now, so the
// table is never read; the version stays at 21 so a workspace already repaired
// here keeps the same fast path, and one left holding the old table simply never
// looks at it.
// 22: `orders.ref` - the vendor's OC number. This is the bump that mattered: the
// column was added without raising the version, so a live workspace answered
// "schema is fine" from row 21, never ran the ALTER, and every order save died
// on `no column named ref` - a fresh import said "0 orders added, 1 skipped".
// Bump this number in the same commit as any new DDL or ALTER, always.
// 23: `users.mail_mode` - how often this person wants mail: 'all' (every mail
// as it happens, the default) or 'digest' (one morning briefing, no instant
// copies). `mail_off` stays the switch that silences them completely.
//
// 24: the stage team. `stage_requests` carries "this step is yours if you take
// it", `order_stages.assigned_list` the whole team on a step, and
// `orders.design_ready` the answer Sales gives at intake.
//
// 25: `users.depts` - every department a person works in, as JSON, primary
// first. `dept` stays the primary, so the profile card and every older row keep
// meaning what they meant; this is the rest of the list. A shop this size has
// people who cover two floors.
//
// 26: the design approval loop. Design approval is not a date any more: it is a
// verdict the Design TL gives, and "need changes" has to carry the points the
// designer has to answer. Four columns on order_stages hold that - the state,
// the note, who asked and when - so the ask survives the fix and the order's
// history keeps what was actually said.
//
// 28: `hold_at`, `hold_by` and `hold_note` on `order_stages` - a step can be put
// on hold with a sentence saying why, and the alert sweep skips it while the
// hold stands. 27 is skipped on purpose: a design board shipped on top of it and
// was taken back out, so any workspace that ran that build already reads 27 and
// must still be given these three columns.
//
// 29: the same three columns on `orders` itself. A step is held because the
// drawing is not ready; an order is held because the customer's site is not
// ready, or the advance has not come, and then *every* step of it stops - no
// countdown, no overdue, no reminder mail. The two are separate on purpose: a
// held order with one step still in progress is a real thing on a shop floor.
//
// 32: `login_attempts`, so a wrong password is counted once for the whole
// workspace instead of once per isolate. A sync change only - no column of an
// existing table moves - but the shape changed, so the version changes with it.
//
// 33: `login_otps`, the code mailed to a mailbox when the authenticator app is
// not to hand. Keyed by the login ticket, so it dies with the sign-in it belongs
// to and cannot be replayed from another browser.
//
// 34: the bill of material - `bom_configs`, `bom_config_lines`, `order_bom`.
// The exchange rate between the unit the shop sells in (kWp) and the unit it
// buys, makes and weighs in (kg) is the sheet, and until now that sheet lived in
// Excel beside the app. Three tables, nothing dropped, no existing row touched:
// an order without a BOM behaves exactly as it did before this version.
//
// 35: `dispatch_lines` and the four POD columns on `dispatches`. A challan is a
// list of pieces, not a tonnage, and delivery is a signature, not a departure.
// Additive only: an existing dispatch keeps its quantity, gets no lines, and
// prints the single line it always printed.
//
// 36: `payments`, and the three payment shares on `orders`. When the money comes
// in, as opposed to how much of it there is. Additive: an order with no shares
// reads as "no terms yet" and is not chased, and an order with no payments owes
// what it always owed.
//
// 37: `quotes` and `quote_lines`. The paper before the order: what was offered,
// at what rate, until when, and the PO that answered it. Two new tables and no
// change to anything existing, so an order book is untouched by it.
//
// 38, 39: see the comment on the columns themselves.
//
// 41: connections. Where an enquiry comes from, what the last one did, and the
// sender's own id so a lead that arrives twice updates instead of duplicating.
// Two new tables and three nullable columns on `leads`; nothing existing changes.
//
// 40: the sales dashboard. `orders.owner_sub` and `leads.from_sub` - the account,
// not the typed name. `orders.sales_owner` has always been free text, so a
// per-person chart grouped by it turns "Neha", "neha" and "Neha Shetty" into
// three salespeople, and a typo into a fourth. Two nullable columns and one
// backfill that refuses to guess; see `backfillOrderOwners` below for the rule.
//
// 45: `idx_events_order_activity` - the order-activity summary's backfill uses
// this covering index instead of scanning the full audit trail.
//
// 48: the two-part Design workflow. TDS & BOM is made first, verified by sales,
// then shown to the customer; only when the customer passes it does MF & Design
// begin. Ten columns on `orders` hold the phase, the revision count of the
// need-changes loop, the working days each round asked for (added to the plan
// beside hold_days), the designer who must carry the order through both parts,
// a JSON timeline of every hand, and the pending late-change decision when a
// design change reaches the shop after Production has started. An order with
// tds_state NULL is untouched by all of it - no gate, no plan shift, exactly
// the behaviour it had before.
//
// 49: `order_stages.changes_rev` - the round number of a "need changes" verdict
// (1, 2, 3...) so the desk, the stage row and the drawer can each say
// "Revision 2" instead of making the reader count the notes. Additive, only
// written when a verdict lands.
//
// 51: enquiries that two people can work on. `leads.rev` is the version a form
// saves against, `lead_numbers` hands out LD numbers once, `client_key` stops a
// double save, `prev_lead_id` links a returning customer to the old enquiry, and
// `rate_kw`, `rate_kg` and `enquiry_on` hold what the new form asks. Additive only.
//
// 52: `order_stages.changes_to` routes a Design change to one already-assigned
// designer without replacing the shared assignment list. The old duplicate event
// index is removed in this migration; the canonical covering index remains.
// 53: `users.ava_hue` - the colour a person chose for their initials face in
// Edit profile. Null keeps the colour picked from their name.
// 54: `users.ava_color` - a full colour (#rrggbb) picked in the same picker,
// outranking the hue shortcut when present.
// 55: `users.totp_ever` - two-step has been switched on at least once, so a
// deliberate switch-off in settings is respected at the next sign-in instead
// of the first-enrollment gate coming back. No backfill pass: an account
// already on reads as ever-enrolled in the snapshot, and switching off
// writes the flag - one added statement, inside the repair query budget.
// 56: ai_keys, for the keys saved from Settings, Connections, Plugins.
// One CREATE, inside the repair query budget.
export const SCHEMA_VERSION = 56;
/** The one row the live-sync path reads. */
export interface RevisionRow {
  n?: number | null;
  schema_version?: number | null;
  events_seq?: number | null;
}

/** Whether this database is already in the shape above. Pure, so it is testable. */
export function schemaIsCurrent(
  row: { schema_version?: number | null } | null | undefined,
): boolean {
  // Only the version. The old gate also demanded a non-zero counter, which a
  // quiet database can legitimately have - and when it did, *every request* ran
  // the whole repair (30 CREATEs, 45 ALTERs, 45 triggers, each one scanning
  // sqlite_master) instead of returning from one row. That loop is exactly the
  // shape of a runaway rows-read bill.
  if (!row) return false;
  return Number(row.schema_version) >= SCHEMA_VERSION;
}

/**
 * The triggers the repair drops before recreating.
 *
 * `CREATE TRIGGER IF NOT EXISTS` keeps whatever body is already in the database,
 * which is right for a first install and quietly wrong for a release that changes
 * what a trigger does. This release did exactly that: the insert trigger on
 * `events` now also writes `events_seq`. Without the drop, every existing
 * workspace would keep the old body forever, the audit head would stay at the
 * value the repair seeded once, and clients polling with that cursor would be
 * told "nothing has changed" until they reloaded - a sync stall with no error.
 *
 * Dropping a trigger that does not exist is a no-op, so this is safe on a fresh
 * database too. It only ever runs on the repair path, which is once per deploy.
 */
const POST_DDL_DROP: string[] = [
  ...REVISION_TABLES.flatMap((table) =>
    ['ins', 'upd', 'del'].map((kind) => `DROP TRIGGER IF EXISTS rev_${table}_${kind}`)),
  'DROP TRIGGER IF EXISTS events_facets_ins',
  'DROP TRIGGER IF EXISTS events_order_activity_ins',
  'DROP TRIGGER IF EXISTS events_fts_ins',
  'DROP TRIGGER IF EXISTS events_fts_upd',
  'DROP TRIGGER IF EXISTS events_fts_del',
];

// Runs after ALTERS because some of these tables are created there, and a
// trigger cannot be attached to a table that does not exist yet. The counter
// table lives in DDL; only the triggers are here.
const POST_DDL: string[] = [
  ...REVISION_TABLES.flatMap((table) => [
    // An audit row also carries its own id into the counter row, so the newest
    // event id is known without asking the events table. NEW.id costs nothing to
    // read - a subquery for MAX(id) here would cost a row on every single write.
    `CREATE TRIGGER IF NOT EXISTS rev_${table}_ins AFTER INSERT ON ${table} BEGIN
      UPDATE revision SET n = n + 1, updated_at = datetime('now')${table === 'events' ? ', events_seq = NEW.id' : ''} WHERE id = 1;
    END`,
    `CREATE TRIGGER IF NOT EXISTS rev_${table}_upd AFTER UPDATE ON ${table} BEGIN
      UPDATE revision SET n = n + 1, updated_at = datetime('now') WHERE id = 1;
    END`,
    `CREATE TRIGGER IF NOT EXISTS rev_${table}_del AFTER DELETE ON ${table} BEGIN
      UPDATE revision SET n = n + 1, updated_at = datetime('now') WHERE id = 1;
    END`,
  ]),
  `CREATE TRIGGER IF NOT EXISTS events_facets_ins AFTER INSERT ON events BEGIN
    INSERT INTO event_facets (kind, value, name) VALUES ('entity', NEW.entity, NULL)
      ON CONFLICT(kind, value) DO NOTHING;
    INSERT INTO event_facets (kind, value, name) SELECT 'actor', NEW.actor_sub, NEW.actor_name
      WHERE NEW.actor_sub IS NOT NULL
      ON CONFLICT(kind, value) DO UPDATE SET name =
        CASE WHEN excluded.name IS NULL THEN event_facets.name
             WHEN event_facets.name IS NULL OR excluded.name > event_facets.name THEN excluded.name
             ELSE event_facets.name END;
  END`,
  `CREATE TRIGGER IF NOT EXISTS events_order_activity_ins AFTER INSERT ON events
    WHEN NEW.entity = 'order' AND NEW.entity_id IS NOT NULL AND NEW.at IS NOT NULL BEGIN
    INSERT INTO order_activity (order_id, at) VALUES (NEW.entity_id, NEW.at)
      ON CONFLICT(order_id) DO UPDATE SET at = MAX(order_activity.at, excluded.at);
  END`,
  `CREATE TRIGGER IF NOT EXISTS events_fts_ins AFTER INSERT ON events BEGIN
    INSERT INTO events_fts (rowid, detail, entity_id, actor_name)
    VALUES (NEW.id, NEW.detail, NEW.entity_id, NEW.actor_name);
  END`,
  `CREATE TRIGGER IF NOT EXISTS events_fts_upd AFTER UPDATE ON events BEGIN
    INSERT INTO events_fts (events_fts, rowid, detail, entity_id, actor_name)
    VALUES ('delete', OLD.id, OLD.detail, OLD.entity_id, OLD.actor_name);
    INSERT INTO events_fts (rowid, detail, entity_id, actor_name)
    VALUES (NEW.id, NEW.detail, NEW.entity_id, NEW.actor_name);
  END`,
  `CREATE TRIGGER IF NOT EXISTS events_fts_del AFTER DELETE ON events BEGIN
    INSERT INTO events_fts (events_fts, rowid, detail, entity_id, actor_name)
    VALUES ('delete', OLD.id, OLD.detail, OLD.entity_id, OLD.actor_name);
  END`,
];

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
/**
 * Every column that already exists, in one query.
 *
 * The repair used to issue all 36 `ALTER TABLE ... ADD COLUMN` statements and
 * swallow the failures, because most of them are supposed to fail on a database
 * that is only a release behind. That is one round trip per statement, and the
 * free plan allows **50 queries per Worker invocation**: on the first request
 * after a deploy, 36 of them were spent re-learning that columns already exist,
 * leaving too few for the page that request was serving. The request failed with
 * a quota error nobody would connect to an `ALTER`.
 *
 * Reading the shape first turns the repair into a handful of queries - two on a
 * database that only needs the new columns - and makes the repair say what it is
 * doing instead of relying on errors for control flow.
 *
 * If the pragma is unavailable the result is `null`, and the caller falls back to
 * the try-everything path. Slower, never wrong.
 */
async function existingColumns(db: D1Database): Promise<Map<string, Set<string>> | null> {
  try {
    const { results } = await db
      .prepare(
        `SELECT m.name AS tbl, p.name AS col
           FROM sqlite_master m
           JOIN pragma_table_info(m.name) p
          WHERE m.type = 'table'`,
      )
      .all<{ tbl: string; col: string }>();
    const map = new Map<string, Set<string>>();
    for (const r of results || []) {
      if (!r || !r.tbl || !r.col) continue;
      if (!map.has(r.tbl)) map.set(r.tbl, new Set());
      map.get(r.tbl)!.add(String(r.col).toLowerCase());
    }
    return map.size ? map : null;
  } catch {
    return null;
  }
}

/**
 * Give old orders the account they belong to - but only when there is exactly one.
 *
 * Every order in the book before this version carries a name and no account.
 * Without a backfill the first thing the new dashboard would say is that the
 * shop has never sold anything, which is worse than saying nothing.
 *
 * The rule is deliberately narrow. A name is turned into an account only when
 * **exactly one** account folds to it; two people called Neha, or a name nobody
 * answers to, leaves the order unattributed. That is not laziness - a bar with
 * the wrong person's name on it is a figure somebody quotes in a review, and the
 * fix for "unattributed" is one click while the fix for "quietly wrong" is a
 * quarter of bad decisions.
 *
 * Folding here matches `foldName` in `analytics.ts`: case, punctuation and runs
 * of spaces go, and nothing else. It is spelled out rather than imported because
 * the schema module is loaded on every cold start and must not pull the
 * dashboard's dependencies in with it.
 */
export async function backfillSalesStamps(db: D1Database): Promise<number> {
  // The Sales step of an order already in the book was stamped with whoever
  // typed the order in. Where the order carries a resolved sales owner, the
  // done credit becomes theirs in one statement - the stamp the tracker shows
  // for a finished step. The WHERE keeps it to rows that are actually wrong,
  // so a later schema repair re-running this changes nothing. An owner with
  // no account row leaves the stamp untouched rather than blanking it.
  const res: any = await db
    .prepare(
      `UPDATE order_stages
          SET done_sub = (SELECT o.owner_sub FROM orders o WHERE o.id = order_stages.order_id),
              done_name = (SELECT COALESCE(u.name, u.email) FROM orders o JOIN users u ON u.sub = o.owner_sub WHERE o.id = order_stages.order_id)
        WHERE stage = 'sal'
          AND EXISTS (
            SELECT 1 FROM orders o JOIN users u ON u.sub = o.owner_sub
             WHERE o.id = order_stages.order_id AND COALESCE(o.owner_sub, '') != ''
          )
          AND COALESCE(done_sub, '') != (SELECT o.owner_sub FROM orders o WHERE o.id = order_stages.order_id)`,
    )
    .run()
    .catch(() => null);
  const changes = res && res.meta && typeof res.meta.changes === 'number' ? res.meta.changes : 0;
  return changes;
}

export async function backfillOrderOwners(db: D1Database): Promise<number> {
  // `.all()` rather than `.first()`, and both statements guarded: this runs inside
  // the boot path, and a reader that throws here on an empty or half-built
  // database would take the whole workspace down to fix a bar chart.
  const pending = await db
    .prepare("SELECT id, sales_owner FROM orders WHERE owner_sub IS NULL AND TRIM(COALESCE(sales_owner, '')) != ''")
    .all<{ id: string; sales_owner: string }>()
    .catch(() => ({ results: [] as Array<{ id: string; sales_owner: string }> }));
  const rows = (pending && pending.results) || [];
  if (!rows.length) return 0;
  const people = await db.prepare('SELECT sub, name, email FROM users WHERE active = 1').all<any>()
    .catch(() => ({ results: [] as any[] }));
  const fold = (v: unknown) =>
    String(v || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const byName = new Map<string, string[]>();
  for (const p of (people && people.results) || []) {
    const keys = new Set<string>();
    const name = fold(p.name);
    if (name) keys.add(name);
    const email = String(p.email || '');
    if (email.includes('@')) {
      const local = fold(email.split('@')[0].replace(/[._-]+/g, ' '));
      if (local) keys.add(local);
    }
    for (const k of keys) {
      const list = byName.get(k) || [];
      if (!list.includes(String(p.sub))) list.push(String(p.sub));
      byName.set(k, list);
    }
  }
  const writes: Array<{ id: string; sub: string }> = [];
  for (const r of rows) {
    const list = byName.get(fold(r.sales_owner));
    if (list && list.length === 1) writes.push({ id: String(r.id), sub: list[0] });
  }
  // One statement per match, in a single batch: D1 charges per query, and a book
  // of two hundred orders must not cost two hundred round trips on the first
  // request after a deploy.
  const chunk = 40;
  for (let i = 0; i < writes.length; i += chunk) {
    const slice = writes.slice(i, i + chunk);
    await db.batch(slice.map((w) =>
      db.prepare('UPDATE orders SET owner_sub = ? WHERE id = ? AND owner_sub IS NULL').bind(w.sub, w.id)));
  }
  return writes.length;
}

export async function ensureSchema(db: D1Database): Promise<RevisionRow | null> {
  // The whole schema check is ONE row: `revision` carries the change counter, the
  // schema version and the newest audit id, so a poll learns everything it needs
  // from a primary-key lookup.
  //
  // Three earlier versions of this function each cost more than the last, and
  // every one of them was a rows-read bill rather than a latency problem:
  //
  //  · `SELECT COUNT(*) FROM sqlite_master WHERE ...` walked the whole schema -
  //    every table, index and trigger, ~50 rows - on every request. At a poll
  //    every seven seconds per open tab that was ~600,000 rows a day per tab.
  //  · Two separate single-row probes (`users`, `revision`) were better, but they
  //    still held a trap: the fast path also demanded `n > 0`, and a database
  //    whose counter was legitimately zero failed that test *every time*, so
  //    every request ran the full repair - 30 CREATEs, 45 ALTERs, 45 triggers,
  //    each scanning sqlite_master. That is a silent 5,000-row request, forever.
  //  · Adding the columns the fast path reads means an older database throws
  //    here on the first request after a deploy. That throw is the signal to
  //    repair, exactly like a missing table, and it happens once.
  //
  // Nothing is cached between requests, which is a rule in this Worker for a
  // reason: a promise created by one request may not be awaited by another.
  try {
    const row = await db
      .prepare('SELECT n, schema_version, events_seq FROM revision WHERE id = 1')
      .first<RevisionRow>();
    // One row, one statement, on every request. It answers three questions at
    // once: the change counter (for the poll), the schema version (so a release
    // that adds a column repairs itself), and the newest audit id (so a delta
    // does not need a second query to find out whether anything happened).
    if (schemaIsCurrent(row)) return row;
  } catch { /* a missing table throws here: fall through and rebuild */ }
  {
    // The counter table comes first, on its own, before any batch. Every one
    // of the triggers writes to it, so if it is ever missing then every write
    // to every watched table fails - including the writes that would rebuild
    // the schema. Repairing it must not depend on a statement that can be
    // rolled back by that same failure.
    try {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS revision (
             id INTEGER PRIMARY KEY CHECK (id = 1),
             n INTEGER NOT NULL DEFAULT 0,
             updated_at TEXT,
             schema_version INTEGER NOT NULL DEFAULT 0,
             events_seq INTEGER NOT NULL DEFAULT 0
           )`,
        )
        .run();
      // A counter table created by older code keeps its old shape:
      // CREATE IF NOT EXISTS will not add the columns later versions
      // rely on, and the trigger batch below writes updated_at on every
      // change - so a missing column wedges the repair itself (the
      // batch throws, every request retries, every request throws).
      // Add only what is actually missing, checked against the pragma
      // the same way the column loop below works.
      try {
        const have = (await existingColumns(db))?.get('revision') || new Set<string>();
        // Only the two columns this step and the triggers write. The version
        // and audit-head columns are the column loop's job below, after the
        // batch - they are not needed to get the repair unstuck.
        for (const [col, ddl] of [
          ['n', 'ALTER TABLE revision ADD COLUMN n INTEGER NOT NULL DEFAULT 0'],
          ['updated_at', 'ALTER TABLE revision ADD COLUMN updated_at TEXT'],
        ] as const) {
          if (have.has(col)) continue;
          try { await db.prepare(ddl).run(); } catch { /* raced, or a shape this runtime will not change */ }
        }
      } catch { /* pragma unavailable: the insert below reports it if it matters */ }
      await db.prepare(`INSERT OR IGNORE INTO revision (id, n, updated_at) VALUES (1, 0, datetime('now'))`).run();
    } catch (e) {
      console.error('revision counter could not be created', e);
    }
    // Batches, each guarded. They must stay batches: one db.batch is one
    // round trip, and the free plan allows 50 subrequests per request.
    // Running these statement by statement takes the repair past that
    // ceiling (the schema smoke counts 300+), the tail of the repair is
    // refused, the version never bumps, and every poll re-runs the whole
    // repair, scanning the audit table each time until the daily
    // rows-read allowance is gone. A rejected batch is logged and skipped
    // so it cannot wedge the boot either; the rest still land.
    const runBatch = async (name: string, sqls: string[]) => {
      if (!sqls.length) return;
      try {
        await db.batch(sqls.map((sql) => db.prepare(sql)));
      } catch (e) {
        console.error('repair batch skipped', name, e);
      }
    };
    await runBatch('ddl', DDL);
    // Tables and indexes added after the first release: idempotent, so one batch
    // instead of one round trip each. They must land before the columns below,
    // because some of those columns belong to these tables.
    await runBatch('creates', ALTERS_CREATE);
    // One query for the shape, then only the columns that are actually missing.
    // The pragma runs after the DDL so tables this repair just created are
    // listed with their full column set.
    const have = await existingColumns(db);
    for (const sql of ALTERS_COLUMN) {
      if (have) {
        const m = /^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/i.exec(sql.trim());
        const cols = m ? have.get(m[1]) : undefined;
        if (m && cols && cols.has(m[2].toLowerCase())) continue;   // already there
      }
      try {
        await db.prepare(sql).run();
      } catch {
        /* column already present, or a shape this runtime will not change */
      }
    }
    // Indexes on columns the loop above just added. Own batch, after the
    // columns, because an index cannot be built on a column that is not there.
    await runBatch('sales-indexes', ALTERS_SALES_INDEXES);
    // After ALTERS: every table the triggers reference now exists. Kept in
    // batches so it costs two round trips rather than ninety.
    await runBatch('trigger-drops', POST_DDL_DROP);
    await runBatch('triggers', POST_DDL);
    // Rebuild the append-maintained event summaries once per schema version.
    // This is intentionally outside the everyday request path: the first deploy
    // pays the one-time scan, then new audit rows maintain these tables in their
    // insert triggers.
    // Guarded like the backfills below, and one batch: these read the
    // whole audit table, and on the live database that scan is the one
    // part of the repair that can fail for size reasons alone (a statement
    // limit, a slow full-text rebuild over a long history). A derived
    // summary that stays a version behind is stale facets and a stale
    // search index; a repair that throws here leaves the schema version
    // un-bumped, so every request retries the whole repair, re-scanning
    // the audit table every poll until the daily rows-read allowance is
    // gone. Survivable beats wedged: log it, keep the bump, and the next
    // version gets another try.
    try {
      await db.batch([
        db.prepare(`INSERT INTO event_facets (kind, value, name)
          SELECT 'entity', entity, NULL FROM events GROUP BY entity
          ON CONFLICT(kind, value) DO NOTHING`),
        db.prepare(`INSERT INTO event_facets (kind, value, name)
          SELECT 'actor', actor_sub, MAX(actor_name) FROM events
          WHERE actor_sub IS NOT NULL GROUP BY actor_sub
          ON CONFLICT(kind, value) DO UPDATE SET name = excluded.name`),
        db.prepare(`INSERT INTO order_activity (order_id, at)
          SELECT entity_id, MAX(at) FROM events
          WHERE entity = 'order' AND entity_id IS NOT NULL AND at IS NOT NULL
          GROUP BY entity_id
          ON CONFLICT(order_id) DO UPDATE SET at = MAX(order_activity.at, excluded.at)`),
        db.prepare(`INSERT INTO events_fts (events_fts) VALUES ('rebuild')`),
      ]);
    } catch (e) {
      console.error('event summary rebuild skipped', e);
    }
    // Only once the shape is really there. A write that failed above leaves the
    // version behind, so the next request tries again instead of pretending.
    //
    // `events_seq` is seeded from the audit table here, once, because the trigger
    // that keeps it current only fires on new events: without this, every client
    // holding a seq would look like it came from the future and be sent a full
    // snapshot on the next poll.
    try {
      await db
        .prepare(
          `UPDATE revision
              SET schema_version = ?,
                  events_seq = (SELECT COALESCE(MAX(id), 0) FROM events),
                  updated_at = COALESCE(updated_at, datetime('now'))
            WHERE id = 1`,
        )
        .bind(SCHEMA_VERSION)
        .run();
    } catch (e) {
      // The bump is the one write that must not wedge the boot. If this
      // UPDATE is rejected on the live database, throwing here leaves the
      // version behind forever: every request re-runs the whole repair
      // (audit-table scans included) on every poll until the daily
      // rows-read allowance is gone. Fall back to moving the version on
      // its own: the audit head stays stale for one version, which costs
      // clients a full snapshot, not a wedged workspace.
      console.error('revision bump skipped, retrying version only', e);
      try {
        await db
          .prepare('UPDATE revision SET schema_version = ? WHERE id = 1')
          .bind(SCHEMA_VERSION)
          .run();
      } catch (e2) {
        console.error('revision version bump skipped', e2);
      }
    }
    // Work that depends on rows rather than on shape, run once, after the columns
    // exist. Guarded by its own column so a repair in the middle does not do it
    // twice: an owner is written once and then belongs to the person.
    try {
      await backfillOrderOwners(db);
    } catch (e) {
      // A backfill that fails must not stop the app from opening: the column
      // stays empty, those orders show as unattributed, and the screen offers a
      // one-click fix. Losing a bar is survivable; a workspace that will not load
      // is not.
      console.error('owner backfill skipped', e);
    }
    try {
      await backfillSalesStamps(db);
    } catch (e) {
      // Same rule as the owner backfill above: a failed restamp leaves the old
      // names showing, which is wrong but survivable; a workspace that will
      // not load is not.
      console.error('sales stamp backfill skipped', e);
    }
    // The row as it now stands, so the caller's poll does not read it again.
    try {
      const fresh = await db
        .prepare('SELECT n, schema_version, events_seq FROM revision WHERE id = 1')
        .first<RevisionRow>();
      return fresh || null;
    } catch {
      return null;
    }
  }
}


// ------------------------------------------------------- appended from worker.ts (routes pilot R1)
// Schema setup is idempotent. It used to be memoised in a module-level flag,
// which is cross-request state: the first request set it after an await, and a
// request that arrived in between observed a half-initialised isolate. The
// flag is gone; every call awaits its own work inside its own request, and the
// DDL is a single batch of IF NOT EXISTS statements.
export const ensureSchemaOnce = (db: D1Database) => ensureSchema(db);
