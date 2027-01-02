-- ARS Solartech - Order to Dispatch Management System
-- D1 (SQLite) schema

CREATE TABLE IF NOT EXISTS users (
  sub         TEXT PRIMARY KEY,
  email       TEXT,
  name        TEXT,
  dept        TEXT,
  phone       TEXT,
  role        TEXT NOT NULL DEFAULT 'viewer',   -- admin | editor | viewer
  active      INTEGER NOT NULL DEFAULT 1,
  dept_admin  INTEGER NOT NULL DEFAULT 0,       -- super admin of this department
  pass_hash   TEXT,                             -- pbkdf2$iterations$salt$hash
  job_title   TEXT,                             -- free text, e.g. "Store Keeper"
  instagram   TEXT,                             -- handle or full profile URL
  linkedin    TEXT,                             -- handle or full profile URL
  teams       TEXT,                             -- Teams link, or the email it opens a chat with
  custom_label TEXT,                            -- "Portfolio", "Drawing folder"…
  custom_url  TEXT,                             -- where that label goes
  ava_hue     INTEGER,                          -- chosen initials-face colour; null = from the name
  ava_color   TEXT,                             -- own colour (#rrggbb) from the picker; outranks ava_hue
  first_login_at TEXT,
  last_login_at  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  sub         TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  json        TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT
);

CREATE TABLE IF NOT EXISTS stakeholders (
  dept        TEXT PRIMARY KEY,
  person      TEXT,
  phone       TEXT,
  email       TEXT,
  scope       TEXT,
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS customers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  contact     TEXT,
  phone       TEXT,
  email       TEXT,
  gstin       TEXT,
  address     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id             TEXT PRIMARY KEY,
  customer       TEXT,
  project        TEXT,
  structure_type TEXT,
  kwp            REAL,
  mt             REAL,
  po_date        TEXT,
  conf_date      TEXT,
  due_date       TEXT,
  priority       TEXT DEFAULT 'Medium',
  sales_owner    TEXT,
  -- ₹ per MT and the GST percent on this order. NULL = not priced yet, which
  -- is a real state: a document prints "not priced", never ₹0.
  rate           REAL,
  gst            REAL,
  grand_total    REAL, -- document total, separate from rate and GST
  document_values TEXT, -- source document figures, not operational pricing
  o_des          INTEGER,
  o_pro          INTEGER,
  o_prd          INTEGER,
  remarks        TEXT,
  status         TEXT NOT NULL DEFAULT 'open',   -- open | closed | cancelled
  approval       TEXT NOT NULL DEFAULT 'pending',-- pending | approved
  approved_by    TEXT,
  approved_at    TEXT,
  created_at     TEXT NOT NULL,
  created_by     TEXT,
  updated_at     TEXT NOT NULL,
  updated_by     TEXT,
  qc_note        TEXT,                             -- one note for the whole inspection
  design_ready   TEXT                              -- yes | no: did the order arrive with its design made
);

CREATE TABLE IF NOT EXISTS order_stages (
  order_id     TEXT NOT NULL,
  stage        TEXT NOT NULL,                    -- des apr mat ps pf qc dsp
  actual_date  TEXT,
  planned_date TEXT,
  assigned_sub TEXT,                             -- first person on the step (mirror of assigned_list[0])
  assigned_name TEXT,
  assigned_list TEXT,                            -- JSON array of {sub, name}: the whole team on the step
  done_sub     TEXT,
  done_name    TEXT,
  approval_state TEXT,
  changes_note TEXT,
  changes_by TEXT,
  changes_at TEXT,
  changes_to TEXT,
  hold_at TEXT,
  hold_by TEXT,
  hold_note TEXT,
  updated_by   TEXT,
  updated_at   TEXT,
  PRIMARY KEY (order_id, stage)
);

CREATE TABLE IF NOT EXISTS stage_requests (
  id           TEXT PRIMARY KEY,
  order_id     TEXT NOT NULL,
  stage        TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'assign',   -- assign | transfer
  from_sub     TEXT,
  from_name    TEXT,
  to_sub       TEXT NOT NULL,
  to_name      TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | declined | cancelled
  created_at   TEXT NOT NULL,
  created_by   TEXT,
  decided_at   TEXT,
  decided_by   TEXT
);

CREATE INDEX IF NOT EXISTS idx_stage_req_to ON stage_requests(to_sub, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stage_req_order ON stage_requests(order_id, stage, status);

CREATE TABLE IF NOT EXISTS dept_people (
  id          TEXT PRIMARY KEY,
  dept        TEXT NOT NULL,
  name        TEXT,
  email       TEXT,
  phone       TEXT,
  sub         TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dept_people_dept ON dept_people(dept, sort);

CREATE TABLE IF NOT EXISTS dispatches (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL,
  batch       TEXT,
  qty         REAL NOT NULL,
  pdate       TEXT,
  adate       TEXT,
  vehicle     TEXT,
  transporter TEXT,
  invoice     TEXT,
  eway        TEXT,
  lr          TEXT,
  qc_ref      TEXT,
  remarks     TEXT,
  created_at  TEXT NOT NULL,
  created_by  TEXT,
  updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS access_requests (
  id            TEXT PRIMARY KEY,
  sub           TEXT NOT NULL,
  email         TEXT,
  name          TEXT,
  ask_role      TEXT,
  ask_dept      TEXT,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | denied
  created_at    TEXT NOT NULL,
  decided_at    TEXT,
  decided_by    TEXT,
  decision_note TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id          TEXT PRIMARY KEY,
  at          TEXT NOT NULL,
  channel     TEXT NOT NULL,                    -- email | whatsapp | webhook
  target      TEXT,
  title       TEXT,
  body        TEXT,
  status      TEXT NOT NULL DEFAULT 'queued',   -- queued | sent | failed
  error       TEXT,
  sub         TEXT,
  order_id    TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_at  ON notifications(at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_sub ON notifications(sub);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor_sub   TEXT,
  actor_name  TEXT,
  entity      TEXT NOT NULL,
  entity_id   TEXT,
  action      TEXT NOT NULL,
  detail      TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_status   ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_due      ON orders(due_date);
CREATE INDEX IF NOT EXISTS idx_stage_order     ON order_stages(order_id);
CREATE INDEX IF NOT EXISTS idx_disp_order      ON dispatches(order_id);
CREATE INDEX IF NOT EXISTS idx_events_at       ON events(at DESC);
CREATE INDEX IF NOT EXISTS idx_ev_entity       ON events(entity, id DESC);
CREATE INDEX IF NOT EXISTS idx_ev_actor        ON events(actor_sub, id DESC);
CREATE INDEX IF NOT EXISTS idx_ev_ent_act_at   ON events(entity, action, at);
CREATE INDEX IF NOT EXISTS idx_events_order_activity ON events(entity, entity_id, at);

-- Small append-maintained summaries replace full audit-trail GROUP BY/DISTINCT reads.
CREATE TABLE IF NOT EXISTS event_facets (
  kind  TEXT NOT NULL,
  value TEXT NOT NULL,
  name  TEXT,
  PRIMARY KEY (kind, value)
);
CREATE TABLE IF NOT EXISTS order_activity (
  order_id TEXT PRIMARY KEY,
  at       TEXT NOT NULL
);

-- D1 supports FTS5 trigram. Keep this virtual table out of BACKUP_TABLES:
-- D1 export does not support virtual tables, and it can be rebuilt from events.
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
  detail, entity_id, actor_name,
  content='events', content_rowid='id', tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS events_facets_ins AFTER INSERT ON events BEGIN
  INSERT INTO event_facets (kind, value, name) VALUES ('entity', NEW.entity, NULL)
    ON CONFLICT(kind, value) DO NOTHING;
  INSERT INTO event_facets (kind, value, name) SELECT 'actor', NEW.actor_sub, NEW.actor_name
    WHERE NEW.actor_sub IS NOT NULL
    ON CONFLICT(kind, value) DO UPDATE SET name =
      CASE WHEN excluded.name IS NULL THEN event_facets.name
           WHEN event_facets.name IS NULL OR excluded.name > event_facets.name THEN excluded.name
           ELSE event_facets.name END;
END;

CREATE TRIGGER IF NOT EXISTS events_order_activity_ins AFTER INSERT ON events
  WHEN NEW.entity = 'order' AND NEW.entity_id IS NOT NULL AND NEW.at IS NOT NULL BEGIN
  INSERT INTO order_activity (order_id, at) VALUES (NEW.entity_id, NEW.at)
    ON CONFLICT(order_id) DO UPDATE SET at = MAX(order_activity.at, excluded.at);
END;

CREATE TRIGGER IF NOT EXISTS events_fts_ins AFTER INSERT ON events BEGIN
  INSERT INTO events_fts (rowid, detail, entity_id, actor_name)
  VALUES (NEW.id, NEW.detail, NEW.entity_id, NEW.actor_name);
END;
CREATE TRIGGER IF NOT EXISTS events_fts_upd AFTER UPDATE ON events BEGIN
  INSERT INTO events_fts (events_fts, rowid, detail, entity_id, actor_name)
  VALUES ('delete', OLD.id, OLD.detail, OLD.entity_id, OLD.actor_name);
  INSERT INTO events_fts (rowid, detail, entity_id, actor_name)
  VALUES (NEW.id, NEW.detail, NEW.entity_id, NEW.actor_name);
END;
CREATE TRIGGER IF NOT EXISTS events_fts_del AFTER DELETE ON events BEGIN
  INSERT INTO events_fts (events_fts, rowid, detail, entity_id, actor_name)
  VALUES ('delete', OLD.id, OLD.detail, OLD.entity_id, OLD.actor_name);
END;

INSERT INTO event_facets (kind, value, name)
  SELECT 'entity', entity, NULL FROM events GROUP BY entity
  ON CONFLICT(kind, value) DO NOTHING;
INSERT INTO event_facets (kind, value, name)
  SELECT 'actor', actor_sub, MAX(actor_name) FROM events
  WHERE actor_sub IS NOT NULL GROUP BY actor_sub
  ON CONFLICT(kind, value) DO UPDATE SET name = excluded.name;
INSERT INTO order_activity (order_id, at)
  SELECT entity_id, MAX(at) FROM events
  WHERE entity = 'order' AND entity_id IS NOT NULL AND at IS NOT NULL
  GROUP BY entity_id
  ON CONFLICT(order_id) DO UPDATE SET at = MAX(order_activity.at, excluded.at);
INSERT INTO events_fts (events_fts) VALUES ('rebuild');

-- A like on a person's profile card. One row per (viewer, profile) pair.
-- The QC inspection: one row per checklist line per order. A line is either
-- passed, failed or not applicable, and it keeps who said so and when. Not a
-- workflow and not a revision history — if a part has to be re-made, the line
-- goes back from fail to pass, and the audit trail remembers the change.
CREATE TABLE IF NOT EXISTS qc_checks (
  order_id     TEXT NOT NULL,
  item         TEXT NOT NULL,
  result       TEXT NOT NULL,
  note         TEXT,
  checked_by   TEXT,
  checked_name TEXT,
  checked_at   TEXT NOT NULL,
  -- Set on a check the shop added itself; null on the twelve fixed lines.
  label        TEXT,
  PRIMARY KEY (order_id, item)
);

CREATE INDEX IF NOT EXISTS idx_qc_checks_order ON qc_checks(order_id);

CREATE TABLE IF NOT EXISTS user_likes (
  from_sub   TEXT NOT NULL,
  to_sub     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_sub, to_sub)
);

CREATE INDEX IF NOT EXISTS idx_user_likes_to ON user_likes(to_sub);

-- ── documents that leave the building ───────────────────────────────
-- The pencil marks on a printed document: one row per sheet, a JSON object of
-- the lines somebody typed over.
CREATE TABLE IF NOT EXISTS doc_edits (
  doc_kind        TEXT NOT NULL,
  doc_id          TEXT NOT NULL,
  fields          TEXT NOT NULL DEFAULT '{}',
  updated_at      TEXT,
  updated_by      TEXT,
  updated_by_name TEXT,
  PRIMARY KEY (doc_kind, doc_id)
);

-- Every send, successful or not, with the provider's reason when it failed.
CREATE TABLE IF NOT EXISTS doc_sends (
  id         TEXT PRIMARY KEY,
  doc_kind   TEXT NOT NULL,
  doc_id     TEXT NOT NULL,
  doc_no     TEXT NOT NULL,
  channel    TEXT NOT NULL,
  to_addr    TEXT,
  status     TEXT NOT NULL,
  error      TEXT,
  link_id    TEXT,
  sent_at    TEXT NOT NULL,
  by_sub     TEXT,
  by_name    TEXT
);

CREATE INDEX IF NOT EXISTS idx_doc_sends_doc ON doc_sends(doc_kind, doc_id, sent_at DESC);

-- A share link is a capability: only the hash of the token is stored.
CREATE TABLE IF NOT EXISTS doc_links (
  id              TEXT PRIMARY KEY,
  token_hash      TEXT NOT NULL UNIQUE,
  doc_kind        TEXT NOT NULL,
  doc_id          TEXT NOT NULL,
  doc_no          TEXT NOT NULL,
  expires_at      TEXT,
  created_at      TEXT NOT NULL,
  created_by      TEXT,
  created_by_name TEXT,
  views           INTEGER NOT NULL DEFAULT 0,
  last_view_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_doc_links_doc ON doc_links(doc_kind, doc_id);

-- How far the event sweep has read the audit log, one row per stream.
-- Event mail reads the audit log rather than keeping a second outbox, so this
-- cursor is what stops a fresh deployment mailing a week of history, and it is
-- only advanced past events that were handled.
CREATE TABLE IF NOT EXISTS mail_cursor (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0,
  at    TEXT
);

-- The lines the briefing has already carried, so a notice does not come back
-- every Monday. One row per day per line.
CREATE TABLE IF NOT EXISTS notice_used (
  day  TEXT NOT NULL,
  sig  TEXT NOT NULL,
  text TEXT,
  PRIMARY KEY (day, sig)
);

CREATE INDEX IF NOT EXISTS idx_notice_used_day ON notice_used(day DESC);

-- Wording the assistant produced, so the same fact is not paid for twice.
CREATE TABLE IF NOT EXISTS ai_cache (
  key   TEXT PRIMARY KEY,
  text  TEXT NOT NULL,
  model TEXT,
  at    TEXT NOT NULL
);

-- Provider and service keys saved from Settings, Connections, Plugins.
-- One row per service. The secret never leaves the server: API responses
-- carry only the last four characters, nothing shows it again, and the AI
-- chat reads its providers from here when no Worker secret is set.
CREATE TABLE IF NOT EXISTS ai_keys (
  slug       TEXT PRIMARY KEY,
  secret     TEXT NOT NULL,
  label      TEXT,
  model      TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

-- ---------------------------------------------------------------- bill of material
-- A configuration is the sheet the design floor already keeps: one named
-- structure (2PX4_15°, 2PX3_10° Without Walkway) with its parts, its finish, its
-- section and its weight. It is a template, not an order - the same
-- configuration is sold again and again with a different table count.
--
-- Nothing here is required for an order to work. An order with no BOM keeps
-- behaving exactly as it did: a weight in MT, one line on a challan.
CREATE TABLE IF NOT EXISTS bom_configs (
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
);

-- One part on one configuration. The column order is the sheet's own, left to
-- right, because the person maintaining this is reading the sheet beside it.
CREATE TABLE IF NOT EXISTS bom_config_lines (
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
);

CREATE INDEX IF NOT EXISTS idx_bom_lines_config ON bom_config_lines(config_id, sort);

-- The BOM as it was sold on this order. Copied, never referenced: a
-- configuration edited next month must not rewrite an order that was priced
-- and dispatched against last month's sheet.
CREATE TABLE IF NOT EXISTS order_bom (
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
  config_code TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  PRIMARY KEY (order_id, item_no)
);

CREATE INDEX IF NOT EXISTS idx_order_bom_order ON order_bom(order_id, sort);

-- ---------------------------------------------------------------- what left on the lorry
-- A dispatch was one row: a quantity in MT, a vehicle and an invoice. A real
-- challan is a list - "Column 100x50x15x3mm, L-1600 25 Nos" - because a customer
-- signs for pieces, not for a tonnage.
CREATE TABLE IF NOT EXISTS dispatch_lines (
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
);

CREATE INDEX IF NOT EXISTS idx_dispatch_lines_disp ON dispatch_lines(dispatch_id, line_no);

-- ---------------------------------------------------------------- when the money comes in
--
-- An order has carried a rate and a tonnage since it was priced, so its value
-- was never in question. When that value is payable was, and the shop runs on
-- the answer: the advance buys the steel, the second tranche lets the lorry
-- leave, the balance follows the signature.
--
-- Three shares on the order rather than three enum values, because a customer
-- who pays on delivery and one who pays a third up front are doing the same
-- thing in different proportions. src/pay.ts is the only place that divides a
-- contract by them.
ALTER TABLE orders ADD COLUMN pay_advance REAL;
ALTER TABLE orders ADD COLUMN pay_before_dispatch REAL;
ALTER TABLE orders ADD COLUMN pay_after_delivery REAL;

-- ---------------------------------------------------------------- the two-part Design workflow
--
-- TDS & BOM is made first, verified by sales, shown to the customer; only when
-- the customer passes it does MF & Design begin. tds_state carries the phase
-- (NULL = never started / predates the flow), tds_revision counts the
-- need-changes loop, tds_days is the working days each round asked for - added
-- to the plan beside hold_days - tds_sub/tds_name is the designer who must
-- carry the order through both parts, tds_history is the JSON timeline of every
-- hand, and late_change holds a design change that reached the shop after
-- Production had started, with Production's decision on it.
ALTER TABLE orders ADD COLUMN tds_state TEXT;
ALTER TABLE orders ADD COLUMN tds_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN tds_note TEXT;
ALTER TABLE orders ADD COLUMN tds_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN tds_sub TEXT;
ALTER TABLE orders ADD COLUMN tds_name TEXT;
ALTER TABLE orders ADD COLUMN tds_at TEXT;
ALTER TABLE orders ADD COLUMN tds_by TEXT;
ALTER TABLE orders ADD COLUMN tds_history TEXT;
ALTER TABLE orders ADD COLUMN late_change TEXT;

-- Which round of "send it back" this stage verdict is: 1, 2, 3...
-- Written when the changes verdict lands so every screen can name the round.
ALTER TABLE order_stages ADD COLUMN changes_rev INTEGER;

-- Money that arrived. One row per transfer, because a customer who pays the
-- advance in two NEFTs has paid the advance and the screen should say so; and
-- because a payment filed against the wrong milestone has to be movable without
-- rewriting the order.
CREATE TABLE IF NOT EXISTS payments (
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
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id, paid_on);

-- ---------------------------------------------------------------- the paper before the order
--
-- The workspace began at a confirmed order, so everything upstream of it lived
-- in WhatsApp and somebody's head. A quotation is a priced promise with a date
-- after which it is worth nothing, and the customer's PO is checked against it
-- before an order exists at that figure. src/quote.ts holds the arithmetic.
--
-- Deliberately not in the snapshot: quoting history grows without bound, where
-- the order book does not.
CREATE TABLE IF NOT EXISTS quotes (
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
);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status, created_at);

CREATE TABLE IF NOT EXISTS quote_lines (
  quote_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  description TEXT NOT NULL,
  hsn TEXT,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  rate REAL NOT NULL DEFAULT 0,
  remark TEXT,
  PRIMARY KEY (quote_id, line_no)
);

-- A job that leaves the gate: galvanising, powder coating, machining.
--
-- The three numbers that matter are sent weight, returned weight and the
-- vendor's bill, and they only make sense together - which is why they live on
-- one row rather than in a ledger nobody joins up. The loss is deliberately not
-- stored: it is sent minus returned, computed in outside.ts, because a stored
-- difference goes stale the first time somebody corrects a weight.
CREATE TABLE IF NOT EXISTS outside_jobs (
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
);
CREATE INDEX IF NOT EXISTS idx_outside_order ON outside_jobs(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_outside_status ON outside_jobs(status, created_at);
-- One challan is one job. Two rows for the same challan is how a bill gets paid
-- twice. Partial, and only where a challan number exists: two jobs for the same
-- vendor with no challan yet is the ordinary case, not a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS idx_outside_once ON outside_jobs(order_id, vendor, process, challan_no)
  WHERE challan_no IS NOT NULL AND challan_no <> '';

-- Private active-usage estimate; one bit per 15-second slot.
CREATE TABLE IF NOT EXISTS profile_usage (sub TEXT NOT NULL, minute INTEGER NOT NULL, slots INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sub, minute));
-- Second-resolution usage from the new tracker; legacy estimates remain separate.
CREATE TABLE IF NOT EXISTS profile_usage_seconds (sub TEXT NOT NULL, minute INTEGER NOT NULL, low INTEGER NOT NULL DEFAULT 0, high INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sub, minute));
CREATE INDEX IF NOT EXISTS idx_events_profile_work ON events(entity, action, entity_id, id);
