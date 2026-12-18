/**
 * Delta sync - send the rows that changed, not the workspace.
 *
 * Every mutation used to answer with a full snapshot: ~78 KB at 60 orders, so
 * every small edit cost the user 78 KB, and a 400-order book would have cost
 * them half a megabyte per save. That was the single biggest reason the app
 * felt heavy, and it had nothing to do with the sync loop.
 *
 * This module answers with `{revision, seq, changes, deleted}` instead:
 *
 *   changes = { orders: [...ids], dispatches: [...ids], tags: [...], events: n }
 *
 * It only contains keys for tables that actually changed, and only the affected
 * rows. `enrich`/`dashboard`/`workload`/`escalations` are pure functions of the
 * table rows, so the client re-runs exactly the same code over the same rows and
 * gets the same answer - including every derived number on the dashboard. That
 * equality is what makes a partial payload safe, and it is asserted by
 * `npm run smoke:delta`.
 *
 * Two things are deliberately *not* partial:
 *
 *  · `note: 'full'` - when the change list cannot describe the effect (a settings
 *    write moves every derived value; a bulk import rewrites everything), the
 *    caller asks for the whole snapshot instead of guessing.
 *  · `sequenceless` callers - a client that cannot say where it is gets
 *    everything. Guessing there is how a screen ends up silently stale.
 */

import type { D1Database } from '@cloudflare/workers-types';

/** Where a delta starts from. Anything else means "send me everything". */
export interface DeltaCursor {
  /** `revision` counter the client is known to match. */
  rev: string;
  /** Newest `events.id` the client has. */
  seq?: number;
}

export interface DeltaResult {
  /** Payload kind, so the client never has to guess. */
  note: 'delta' | 'full';
  revision: string;
  /** Newest `events.id` after this payload - the client echoes it back. */
  seq: number;
  today: string;
  /** Only present for `note: 'full'`. */
  snapshot?: any;
  /** Only present for `note: 'delta'`. */
  changes?: Record<string, any>;
  /** Order ids that no longer exist, so the client can drop them. */
  deleted?: string[];
}

/**
 * What an event's `entity` means for the payload.
 *
 * `ids`   - fetch exactly these rows (scoped by `entity_id`).
 * `whole` - recompute this key wholesale. Used for tables with no meaningful
 *           row identity (`settings` is one row) and for small lists where
 *           tracking per-client row ownership would cost more than re-sending.
 *
 * The `null` shorthand this replaced was ambiguous: it could not say *which*
 * key to recompute, so a settings write was being reported as a notification
 * change and the delta came back empty.
 */
type Scope = { ids: string } | { whole: string };

const ENTITY_SCOPE: Record<string, Scope[]> = {
  // A stage change re-derives the whole order (dates, RAG, schedule), so the
  // order row travels rather than the stage row.
  order: [{ ids: 'orders' }],
  stage: [{ ids: 'orders' }],
  dispatch: [{ ids: 'orders' }, { ids: 'dispatches' }],
  // Notes are fetched per order (`/api/orders/:id/notes`), not carried in the
  // snapshot; a note change only moves the parent order's derived numbers.
  note: [{ ids: 'orders' }],
  tag: [{ ids: 'orders' }, { whole: 'tags' }],
  settings: [{ whole: 'settings' }],
  // Changing who somebody is changes what they may see, so users travel with
  // the roster and the meta block that lists roles and departments.
  user: [{ ids: 'users' }, { whole: 'deptPeople' }, { whole: 'meta' }],
  dept: [{ whole: 'deptPeople' }, { ids: 'users' }, { whole: 'meta' }],
  customer: [{ ids: 'orders' }, { whole: 'stakeholders' }],
  stakeholder: [{ whole: 'stakeholders' }],
  access: [{ whole: 'accessRequests' }],
  // Per-recipient: the shape depends on who is asking, so never diffed.
  notify: [{ whole: 'notifications' }, { whole: 'alerts' }],
  alert: [{ whole: 'notifications' }, { whole: 'alerts' }],

  /* Nothing in the snapshot changes, and an unmapped entity costs everybody a
   * full snapshot.
   *
   * That is what these three were doing: an upload, an AI slip and a session
   * revoke each fell through to "the change list cannot describe this", so every
   * open tab had to re-download the whole workspace - orders, stages,
   * dispatches, tags, notifications - to learn that an attachment had a name.
   * With the AI in use and the hourly sweep writing its own event, that pattern
   * is most of why the daily D1 row quota was being reached.
   *
   * An attachment is loaded per order from `/api/attachments`, sessions from
   * `/api/sessions`, and an AI slip changes no stored row the client holds. So
   * the honest delta for them is "nothing you have has changed". */
  attachment: [],
  ai: [],
  session: [],

  /* The same rule, applied to the rest of the audit vocabulary. Every one of
   * these was falling through to "cannot describe this", so saving a product
   * sheet, moving an enquiry, taking a backup, sharing a document or logging a
   * server error each sent the whole workspace to every open tab.
   *
   *   · `bom`       - a saved configuration reaches the BOM block of the
   *                   snapshot, so it is rebuilt whole (small: configs + sheets).
   *   · `lead`      - the sales board is read from `/api/leads`, which is not in
   *                   the snapshot at all; nothing a tab holds changes.
   *   · `workspace` - a backup taken or verified writes no row the client holds.
   *   · `document`  - edits and sends are read from `/api/docs/sends` when a
   *                   sheet is opened; the snapshot carries neither.
   *   · `system`    - a failed request is an audit row and nothing more. */
  bom: [{ whole: 'bom' }],
  lead: [],
  workspace: [],
  document: [],
  system: [],
};

/**
 * `order` audit rows with no order id that describe no row the client holds.
 *
 * Quoting, escalation runs and the like are filed under the order entity so the
 * Activity screen filters them with the other sales work, but they carry a null
 * id. Treating a null id as "cannot scope this" handed every tab a full snapshot
 * each time somebody marked a quotation sent. A quote is not in the snapshot,
 * and an escalation run changes no order - so there is nothing to send.
 * Anything else with a null id (an import, a bulk edit) really does move the
 * whole book and still asks for `full`.
 */
const NO_ORDER_ROW_ACTIONS = new Set(['quote', 'escalation', 'import_check']);

/** Above this many distinct rows, a full snapshot is the cheaper payload. */
const MAX_IDS = 120;

/** Newest events travel as-is; the activity feed only shows the newest ones. */
const MAX_EVENTS = 60;

function marks(n: number): string {
  return Array.from({ length: n }, () => '?').join(',');
}

export async function revisionValue(db: D1Database): Promise<string> {
  const row = await db.prepare('SELECT n FROM revision WHERE id = 1').first<{ n: number }>();
  return String(row?.n ?? 0);
}

export async function newestSeq(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM events').first<{ m: number }>();
  return Number(row?.m ?? 0);
}

/**
 * One row, already read by this request.
 *
 * `revision` carries the change counter and the newest audit id, so a poll that
 * has already paid for that row must not read it again - and on a quiet screen
 * that row is the *only* thing a poll reads.
 */
export interface DeltaHead {
  rev?: string | number | null;
  seq?: number | null;
}

export async function buildDelta(
  db: D1Database,
  cursor: DeltaCursor,
  today: string,
  snapshot: () => Promise<any>,
  head?: DeltaHead,
): Promise<DeltaResult> {
  const startSeq = Number(cursor?.seq);
  let preload: { rev: string; head: number } | null = null;
  if (head && head.rev !== undefined && head.rev !== null && Number.isFinite(Number(head.seq))) {
    preload = { rev: String(head.rev), head: Number(head.seq) };
  }
  const revNow = async () => (preload ? preload.rev : revisionValue(db));
  const seqNow = async () => (preload ? preload.head : newestSeq(db));

  const full = async (seq: number): Promise<DeltaResult> => ({
    note: 'full', revision: await revNow(), seq, today, snapshot: await snapshot(),
  });

  // No cursor: nothing to diff against.
  if (!Number.isFinite(startSeq) || startSeq <= 0) return full(await seqNow());

  const headSeq = await seqNow();

  // A seq from the future (restored profile, clock skew, a restored database)
  // would otherwise receive nothing at all.
  if (startSeq > headSeq) return full(headSeq);

  const revision = await revNow();

  // Nothing happened: the common case, and it must be nearly free.
  if (startSeq === headSeq && String(revision) === String(cursor.rev)) {
    // The common case, and it is free: no statement beyond the row the request
    // already read. Everything below this line costs at least one more.
    return { note: 'delta', revision, seq: headSeq, today, changes: {} };
  }

  const { results: events } = await db
    .prepare('SELECT entity, entity_id, action FROM events WHERE id > ? ORDER BY id LIMIT 2000')
    .bind(startSeq)
    .all<{ entity: string; entity_id: string | null; action?: string | null }>();
  const rows = events || [];


  // Too much churn to describe, or a writer this module cannot scope: a full
  // snapshot is always correct, just bigger.
  if (rows.length >= 2000) return full(headSeq);

  // A planning change re-derives every order and the dashboard while naming no
  // row at all, so there is nothing to scope: the whole workspace is the only
  // honest answer, and it is sent once, on the save that moved the numbers.
  if (rows.some((r) => r.entity === 'replan')) return full(headSeq);
  if (rows.some((r) => r.entity && !ENTITY_SCOPE[r.entity])) return full(headSeq);

  const wanted: Record<string, Set<string>> = {};
  const whole: Set<string> = new Set();
  for (const r of rows) {
    // An order audit row with no order id: a quotation, an escalation run, a
    // dry-run import check. None of those moves a row this client holds.
    if (r.entity === 'order' && !r.entity_id && r.action && NO_ORDER_ROW_ACTIONS.has(String(r.action))) continue;
    for (const scope of ENTITY_SCOPE[r.entity] || []) {
      if ('whole' in scope) { whole.add(scope.whole); continue; }
      // An id-scoped table without an id cannot be scoped at all.
      if (!r.entity_id) return full(headSeq);
      (wanted[scope.ids] = wanted[scope.ids] || new Set()).add(String(r.entity_id));
    }
  }

  const changes: Record<string, any> = {};
  const take = (key: string) => [...(wanted[key] || [])];

  const orderIds = take('orders');
  if (orderIds.length > MAX_IDS) return full(headSeq);

  if (orderIds.length) {
    const { results } = await db
      .prepare(`SELECT id FROM orders WHERE id IN (${marks(orderIds.length)})`)
      .bind(...orderIds)
      .all<{ id: string }>();
    const alive = (results || []).map((r) => r.id);
    if (alive.length) changes.orders = alive;
    // Asked for, and no longer there: deleted. The client drops these.
    const gone = orderIds.filter((id) => !alive.includes(id));
    if (gone.length) changes.deleted = gone;
  }

  if (wanted.tags) changes.tags = true;
  if (wanted.dispatches?.size) changes.dispatches = take('dispatches');

  const userIds = take('users');
  if (userIds.length > MAX_IDS) return full(headSeq);
  if (userIds.length) {
    // A member who no longer exists has to be named, not just omitted: the
    // client upserts the rows it is given, so silence would leave a deleted
    // person on every other screen until the next reload.
    const { results } = await db
      .prepare(`SELECT sub FROM users WHERE sub IN (${marks(userIds.length)})`)
      .bind(...userIds)
      .all<{ sub: string }>();
    const alive = (results || []).map((r) => r.sub);
    if (alive.length) changes.users = alive;
    const gone = userIds.filter((id) => !alive.includes(id));
    if (gone.length) changes.deletedUsers = gone;
  }

  // Small tables: the presence of the key means "recompute this".
  for (const key of ['settings', 'deptPeople', 'stakeholders', 'accessRequests', 'meta', 'bom']) {
    if (whole.has(key)) changes[key] = true;
  }
  if (whole.has('notifications') || whole.has('alerts')) {
    changes.notifications = true;
    changes.alerts = true;
    changes.unreadAlerts = true;
  }

  // Only the activity rows this client has not seen. Tailing all 120 every time
  // would cost more than the change that caused it.
  const { results: newEvents } = await db
    .prepare('SELECT id FROM events WHERE id > ? ORDER BY id LIMIT ?')
    .bind(startSeq, MAX_EVENTS)
    .all<{ id: number }>();
  const eventIds = (newEvents || []).map((r) => Number(r.id));
  if (eventIds.length) changes.eventIds = eventIds;

  return { note: 'delta', revision, seq: headSeq, today, changes };
}
