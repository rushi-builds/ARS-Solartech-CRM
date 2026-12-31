/**
 * Stage assignment: who may take a stage, who is offered it when it
 * frees up, and who is told when work moves - the eligibility rules
 * (`mayAssignStage` and the delegation/floor grants under it), the
 * load-aware auto-assign (`assignForStage`, `floorLoads`), the
 * closed-order workflow guards, and the design-desk tellers.
 *
 * Extracted verbatim from worker.ts (split slice 7). The routes that
 * ask for an assignee or record a handover stay in the entry file.
 */

import {
  assignStage, can, capabilities, dashboard, decideStageRequest, departmentsOf, enrich, getSettings, getStageRequest, getUser, listUsers, logEvent, raiseAlert, readAssignees, scrubOrderDates, setStage, setStageApproval,
} from './db';
import type { Attachment, Role, StageAssignee, StageRequestKind, User } from './db';
import { date, nowISO } from './helpers';
import { mailSilent, notifyUser } from './notify';
import {
  ASSIGN_STAGES, AUTO_ASSIGN_CAP, STAGES, STAGE_META, pickForFloor, planOrder, sameDept, todayISO,
} from './plan';
import type { FloorLoad, Settings, StageKey } from './plan';
import { receipt } from './receipt';
import { attributor } from './analytics';

/**
 * The Access Control tick is already scoped to one floor. It authorizes the
 * manager to delegate that floor's work even when the manager works elsewhere;
 * the separate assignee check below still keeps every name on the right floor.
 */
export function floorAssignmentGrant(_user: User, stage: StageKey, caps: Record<string, boolean>): boolean {
  // Assign control overrides the floor ticks: one grant, every floor.
  if (caps.assign_control) return true;
  const keys: Record<string, string> = { mat: 'assign_purchase', ps: 'assign_production',
    pf: 'assign_production', qc: 'assign_qc', dsp: 'assign_dispatch' };
  return !!keys[stage] && !!caps[keys[stage]];
}

/** The Design reassign tick delegates Design only, regardless of the actor's floor. */
export function designDelegationGrant(_user: User, caps: Record<string, boolean>): boolean {
  return !!caps.das;
}

/**
 * One assignment rule for the drawer, bulk tools, and AI actions.
 *
 * A scoped floor tick delegates that floor; otherwise a role with the stage
 * capability may move a step only if it is already theirs or they are taking
 * an unassigned step for themselves. Design's separate `das` tick delegates
 * Design without also granting stage completion. Assign control sits above
 * all of these: its holder may put any active account on any step, and the
 * floor-eligibility check is skipped for them at the call sites.
 */
export function mayAssignStage(
  user: User,
  stage: StageKey,
  caps: Record<string, boolean>,
  current: readonly StageAssignee[],
  wanted: readonly string[],
): boolean {
  const full = user.role === 'owner' || user.role === 'admin' || user.role === 'manager';
  const onTeam = current.some((person) => person.sub === user.sub);
  const selfClaim = current.length === 0 && wanted.length === 1 && wanted[0] === user.sub;
  if (stage === 'des') {
    return !!caps.assign_control
      || (full && (caps.des || caps.das))
      || designDelegationGrant(user, caps)
      || (!!caps.des && (onTeam || selfClaim));
  }
  return floorAssignmentGrant(user, stage, caps)
    || (!!caps[stage] && (full || onTeam || selfClaim));
}

/** The source removed on acceptance, shared by the direct and AI request paths. */
export function stageRequestFrom(
  kind: StageRequestKind,
  current: readonly StageAssignee[],
  requester: User,
): StageAssignee[] {
  if (kind !== 'transfer') return [];
  return current.some((person) => person.sub === requester.sub)
    ? current.filter((person) => person.sub === requester.sub)
    : [...current];
}

/**
 * Only an active account on the step's own floor may hold the work. Role is
 * not the rule: an Owner or Admin given Purchase in Management works Purchase
 * like anybody else there, multi-department people included. Who may *assign*
 * is a separate question (mayAssignStage) and does not widen to everyone.
 */
export function isEligibleStageAssignee(user: User | null | undefined, stage: StageKey): boolean {
  if (!user || !user.active || !user.sub) return false;
  const floor = STAGE_META.find((item) => item.key === stage)?.dept;
  return !!floor && departmentsOf(user).some((dept) => sameDept(dept, floor));
}

/**
 * Sales is done the moment the order exists.
 *
 * The order taker used to create the order and then tick their own handover on
 * a screen that said "who works this?" - a step nobody else could ever tick and
 * that was true from the first second. Their name goes on it now, with today's
 * date, and the team's first chore is gone.
 */
export async function openSalesHandover(db: D1Database, id: string, u: User) {
  const order = await db
    .prepare('SELECT conf_date, owner_sub, sales_owner FROM orders WHERE id = ?')
    .bind(id)
    .first<{ conf_date: string | null; owner_sub: string | null; sales_owner: string | null }>();
  const already = await db
    .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'sal'")
    .bind(id)
    .first<{ actual_date: string | null }>();
  if (already && already.actual_date) return;
  // Whose order it is, as a person: the resolved owner first, else the typed
  // sales-owner name matched the same refusing way resolveOrderOwner matches
  // it. The hand-over is credited to them whoever typed the order in - an
  // Owner raising Pratham's order puts Pratham's name on Sales, not his own.
  // The typist stays the actor in history either way (setStage's `by`).
  let ownerPerson: User | null = null;
  if (order?.owner_sub) {
    ownerPerson = await getUser(db, String(order.owner_sub)).catch(() => null);
  }
  if (!ownerPerson && order?.sales_owner) {
    const people = (await listUsers(db).catch(() => [] as User[])).filter((p) => p && p.active);
    const sub = attributor(people).subFor(String(order.sales_owner));
    if (sub) ownerPerson = await getUser(db, sub).catch(() => null);
  }
  const credited = ownerPerson && ownerPerson.sub !== u.sub ? ownerPerson : null;
  // The hand-over is planned for the confirmation date, exactly as the drawer
  // shows it; measured from today it would read as late on a fresh order.
  await setStage(
    db, id, 'sal', todayISO(), order?.conf_date || null, u.sub,
    credited ? (credited.name || credited.email || null) : (u.name || u.email || null),
    credited ? credited.sub : null,
  );
  // The tracker's Assigned To cell reads the assignment list, so the sales
  // owner is put on the step as well as credited with finishing it. Sales is
  // already done, so this never reopens the picker; it only names the person
  // the order belongs to.
  if (ownerPerson) {
    await assignStage(db, id, 'sal', [{ sub: ownerPerson.sub, name: ownerPerson.name || ownerPerson.email || null }], u.sub);
  }
  // A row in order_stages is per stage, so this one does not create the Design
  // row. It is written here anyway: every caller wants the drawing to be real
  // work the moment the order is - the form relies on it for "not done yet",
  // and the import had no Design row at all until this line.
  const design = await db
    .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'des'")
    .bind(id)
    .first<{ actual_date: string | null }>();
  if (!design) await assignStage(db, id, 'des', [], u.sub);
}

/**
 * A drawing that already belongs to somebody: the designers Sales named at
 * intake. They get the one mail - a pool mail would offer the whole floor work
 * that is not theirs to take.
 */
export async function tellDesignTeam(c: any, id: string, customer: string | null | undefined, team: StageAssignee[], by: User) {
  if (!team.length) return;
  const settings = await getSettings(c.env.DB);
  for (const p of team) {
    if (p.sub === by.sub) continue;
    const person = await getUser(c.env.DB, p.sub);
    if (!person || !person.active || mailSilent(settings, person)) continue;
    await notifyUser(c, person, 'New drawing on your desk',
      `${id} - ${customer || 'customer'} · design is on you. Open the Design desk for the planned date.`, id).catch(() => {});
  }
}

/**
 * A drawing nobody has taken yet, and therefore everybody's.
 *
 * Design works as a pool: the person who accepts the order owns the drawing.
 * A pool only works if the pool is told, so the floor gets one mail per order -
 * or one mail for a whole import batch, because two hundred mails is not a
 * notification, it is a reason to switch mail off.
 */
export async function tellDesignFloor(c: any, items: { id: string; customer?: string | null }[], by: User) {
  if (!items.length) return;
  const settings = await getSettings(c.env.DB);
  const people = await listUsers(c.env.DB);
  const custom = (settings.accessCustom || []).map((d) => d.key);
  const many = items.length > 1;
  const what = many
    ? `${items.length} drawings are waiting in Design: ${items.slice(0, 4).map((o) => `${o.id} (${o.customer || 'customer'})`).join(', ')}${items.length > 4 ? ` and ${items.length - 4} more` : ''}`
    : `${items[0].id} - ${items[0].customer || 'customer'} · design has not started. Open the Design desk and accept it.`;
  for (const p of people) {
    if (!p.active || p.sub === by.sub || mailSilent(settings, p)) continue;
    const caps = capabilities(p, settings.access, settings.accessPeople, custom,
      settings.accessDept, settings.accessGrants);
    // Who is told: anybody who may touch Design, and anybody whose department
    // it is. Choosing the department is how the shop says "these people are the
    // design floor" - waiting for an admin to also tick Design on each of them
    // meant drawings arrived and nobody in the department heard about it.
    const inDept = String(p.dept || '') === 'Design'
      || ((p as any).depts || []).includes('Design');
    if (!caps.des && !inDept) continue;
    await notifyUser(c, p, many ? 'New drawings to take' : 'New drawing to take', what, items[0].id).catch(() => {});
  }
}

/**
 * "Design already done" - Sales telling us the drawing exists.
 *
 * Then the Design step is not work waiting to be accepted: it was done before
 * the order, by the designers the form names, so it opens finished and dated the
 * day the order was confirmed, and the drawing goes straight to whoever approves
 * drawings. The alternative - an order sitting on Design for a drawing that is
 * already on the file - is exactly the ghost the shop complained about.
 */
export async function openDesignAlreadyDone(c: any, id: string, by: User, conf: string | null) {
  const db = c.env.DB;
  const row = await db
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, 'des')
    .first();
  const team = readAssignees(row);
  const doneOn = (conf && date(conf)) || todayISO();
  await setStage(db, id, 'des', doneOn, null, by.sub, team[0]?.name || by.name || by.email || null);
  await setStageApproval(db, id, 'apr', 'pending', null, by.sub);
  const order = await db.prepare('SELECT id, customer FROM orders WHERE id = ?').bind(id).first();
  // The approver hears it now, not on the next hourly sweep: the order is
  // waiting on their signature from the second it exists.
  await tellApprovers(c, id, order, by).catch(() => {});
  await logEvent(db, { sub: by.sub, name: by.name }, 'order', id, 'stage_done',
    `Design was already done - ${team.map((p) => p.name).filter(Boolean).join(', ') || 'designers not named'} · approval asked`);
}

/**
 * The names in a form, as accounts that can actually be put on a step.
 *
 * A stale account is dropped rather than fatal: the order still has to exist
 * even if one of the people has since been switched off. The caller gets the
 * list back because "Design is already done" is only a fact when somebody's
 * name is on it.
 */
export async function resolveStageTeam(db: D1Database, stage: StageKey, subs: any): Promise<StageAssignee[]> {
  const wanted = (Array.isArray(subs) ? subs : [])
    .map((s: any) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  const people: StageAssignee[] = [];
  for (const sub of wanted) {
    const p = await getUser(db, sub);
    if (isEligibleStageAssignee(p, stage)) people.push({ sub: p!.sub, name: p!.name || p!.email || null });
  }
  return people;
}

// `ps` records the start of a production run, not a required completion. Match
// liveStatus: once every finishing step is done (sal, des, apr, mat, pf, qc, dsp),
// the order is complete even on legacy orders without a separate start date.
const ORDER_COMPLETION_STAGES: StageKey[] = ['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'];

export function orderStatusStopsWorkflow(order: any): boolean {
  return ['closed', 'cancelled'].includes(String(order?.status || '').trim().toLowerCase());
}

/** Whether an order has left the workflow, by status or by its final stage. */
export function orderIsClosedOrComplete(order: any, stageRows: any[]): boolean {
  if (!order || orderStatusStopsWorkflow(order)) return true;
  const done = new Set((stageRows || []).filter((row) => row && row.actual_date).map((row) => String(row.stage)));
  return ORDER_COMPLETION_STAGES.every((stage) => done.has(stage));
}

export function rejectClosedOrderAction(c: any) {
  return c.json({
    error: 'order_closed',
    message: 'This order is closed, cancelled, or complete and no longer accepts workflow actions.',
  }, 409);
}

/**
 * Classification for the terminal-order guard:
 *
 * - Workflow / Design-deliverable writes are locked: `/stages/*` (actuals,
 *   rework, holds, claims, assignment and requests), `/hold`, stage-request
 *   accept/decline, TDS, late-change decisions, QC checklist changes, order BOM,
 *   Design intake fields on order edits, and attachment review. Final sign-off is
 *   the one exception: the first approval after all finishing stages is allowed;
 *   repeats and resets are not.
 * - Record and correction writes retain their route-specific permissions:
 *   creator-owned commercial/order corrections (and the matching AI update),
 *   payment terms/receipts, notes/tags, document edits/numbers/sends/links,
 *   attachment upload/removal, dispatch entries/import/manifests/POD, bulk
 *   priority, and deletion under its separate capability. These keep the accounts
 *   and audit trail usable after work finishes; attachment review is not included.
 * - Status may move into a terminal value; reopening a closed/cancelled status is
 *   rejected. Bulk stage assignment is guarded as workflow, not record metadata.
 */
/** Read terminal state once; shared by workflow writes and their UI rights. */
async function workflowOrderState(db: D1Database, id: string) {
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
  if (!order) return { order: null, stageRows: [], closed: true };
  if (orderStatusStopsWorkflow(order)) return { order, stageRows: [], closed: true };
  const stageRows = (await db
    .prepare('SELECT stage, actual_date FROM order_stages WHERE order_id = ?').bind(id).all<any>()).results || [];
  return { order, stageRows, closed: orderIsClosedOrComplete(order, stageRows) };
}

/** Load the order and refuse work actions against a closed or finished workflow. */
export async function workflowOrderForAction(c: any, id: string) {
  const state = await workflowOrderState(c.env.DB, id);
  if (!state.order) return { ...state, response: c.json({ error: 'not_found' }, 404) };
  if (state.closed) return { ...state, response: rejectClosedOrderAction(c) };
  return { ...state, response: null };
}

/** Batched terminal-state check for multi-order stage assignment. */
export async function closedWorkflowOrderIds(db: D1Database, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Set();
  const stageMarks = ORDER_COMPLETION_STAGES.map(() => '?').join(', ');
  const idMarks = unique.map(() => '?').join(', ');
  const rows = await db.prepare(`SELECT o.id, o.status,
      COUNT(DISTINCT CASE WHEN s.actual_date IS NOT NULL AND s.stage IN (${stageMarks}) THEN s.stage END) AS completed
    FROM orders o LEFT JOIN order_stages s ON s.order_id = o.id
    WHERE o.id IN (${idMarks}) GROUP BY o.id, o.status`)
    .bind(...ORDER_COMPLETION_STAGES, ...unique).all<any>();
  return new Set((rows.results || [])
    .filter((row) => orderStatusStopsWorkflow(row) || Number(row.completed) >= ORDER_COMPLETION_STAGES.length)
    .map((row) => String(row.id)));
}

/**
 * The drawing is ready: tell whoever may approve it, now.
 *
 * Waiting for the next cron tick meant the TL heard about the drawing on the
 * same clock as an overdue alert - and the designer stood next to a finished
 * drawing wondering whether anybody had seen it.
 */
export async function tellApprovers(c: any, id: string, order: any, by: User) {
  const settings = await getSettings(c.env.DB);
  const people = await listUsers(c.env.DB);
  const custom = (settings.accessCustom || []).map((d) => d.key);
  for (const p of people) {
    if (!p.active || p.sub === by.sub || mailSilent(settings, p)) continue;
    // The same answer the approve button gets: role, department, a personal
    // grant, or a floor an admin gave them in Access control.
    const caps = capabilities(p, settings.access, settings.accessPeople, custom,
      settings.accessDept, settings.accessGrants);
    if (!caps.apr) continue;
    await notifyUser(c, p, 'Design ready for approval',
      `${id} - ${order?.customer || 'customer'} · design & BOM is done, approval is waiting.`, id).catch(() => {});
  }
}

/** Accept or decline an offer of work. Only the person it was sent to can answer. */
export async function answerStageRequest(c: any, yes: boolean) {
  const me: User = c.get('user');
  const req = await getStageRequest(c.env.DB, c.req.param('id'));
  if (!req) return c.json({ error: 'not_found' }, 404);
  if (req.status !== 'pending') {
    return c.json({ error: 'already_decided', message: 'This request was already answered' }, 409);
  }
  const full = me.role === 'owner' || me.role === 'admin';
  if (req.to_sub !== me.sub && !full) {
    return c.json({ error: 'not_yours', message: 'This request is not addressed to you' }, 403);
  }
  const { response } = await workflowOrderForAction(c, req.order_id);
  if (response) return response;
  const label = STAGE_META.find((m) => m.key === req.stage)?.label || req.stage;

  if (yes) {
    const target = await getUser(c.env.DB, req.to_sub);
    if (!(STAGES as readonly string[]).includes(req.stage) || !isEligibleStageAssignee(target, req.stage as StageKey)) {
      return c.json({
        error: 'assignee_no_longer_eligible',
        message: 'This account is no longer active on the stage’s department team. Ask for a new assignment.',
      }, 409);
    }
    const row = await c.env.DB
      .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
      .bind(req.order_id, req.stage)
      .first();
    let list = readAssignees(row);
    // A transfer moves the work: remove the named hand, or the whole team when
    // the request was made on behalf of a shared step. Assign requests add only.
    if (req.kind === 'transfer') {
      list = req.from_sub ? list.filter((p) => p.sub !== req.from_sub) : [];
    }
    if (!list.some((p) => p.sub === req.to_sub)) list.push({ sub: req.to_sub, name: req.to_name || me.name || null });
    await assignStage(c.env.DB, req.order_id, req.stage as any, list, me.sub, { offeredAt: req.created_at, offeredBy: req.created_by });
  }

  await decideStageRequest(c.env.DB, req.id, yes ? 'accepted' : 'declined', me.sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', req.order_id,
    yes ? 'stage_accept' : 'stage_decline',
    `${label}: ${me.name || me.email || 'user'} ${yes ? 'accepted the work' : 'declined the work'}`);
  if (req.created_by && req.created_by !== me.sub) {
    const asker = await getUser(c.env.DB, req.created_by);
    if (asker) {
      await notifyUser(
        c,
        asker,
        `${label} ${yes ? 'accepted' : 'declined'}`,
        `${req.order_id} · ${me.name || me.email || 'Someone'} ${yes ? 'took' : 'turned down'} ${label}.`,
        req.order_id,
      );
    }
  }
  return c.json({ ok: true, ...await receipt(c) });
}

/**
 * The department whose turn it is on this order: the team that owns the next
 * unfinished step, i.e. the people who actually use the drawing that was just
 * attached. Empty means every step is done and the file is for whoever signs
 * the order off.
 */
export async function nextDeptForOrder(db: D1Database, orderId: string): Promise<string | null> {
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!order) return null;
  const settings = await getSettings(db);
  // `order_id` is not decoration: enrich() keys every actual date by it, so a
  // query without it produces an order that looks like nothing has been done -
  // every file then points at department one, whoever the order really waits on.
  const stageRows = await db.prepare('SELECT order_id, stage, actual_date, planned_date FROM order_stages WHERE order_id = ?').bind(orderId).all<any>();
  const enriched = enrich([scrubOrderDates(order)], stageRows.results as any[], [], settings, {}, todayISO())[0];
  const meta = STAGE_META.find((m) => m.no === enriched.live.stageNo && !(enriched.a || {})[m.key]);
  return meta ? meta.dept : null;
}

/**
 * The statuses that mean "stored, waiting for its one human decision".
 *
 * `verified`, `details_pending` and `check_failed` are what the old two-step flow
 * wrote. Nothing writes them any more, but a workspace already full of files
 * still holds them, and every one of those files is simply waiting for the same
 * person - so they are read as that, not left on a badge nobody can clear.
 */
const AWAITING_VERIFY = new Set(['uploaded', 'verified', 'details_pending', 'check_failed', 'rejected']);

/**
 * "It is your turn now."
 *
 * The bell used to learn about a stage only once it went late. A handoff is the
 * opposite fact, and the more useful one: the moment a step is ticked, the next
 * department can start, and the person it lands on should not have to find that
 * out by opening the dashboard. The alert goes to the person the next step is
 * assigned to, or else to that department - never to the person who just
 * ticked it, and never to nobody.
 *
 * Deliberately quiet: one alert per person per order per step per day (the
 * alerts table's key), and nothing at all when every step is done.
 */
/**
 * How much work each person on a floor is carrying, and how big it is.
 *
 * The team is whoever may hold the step (`isEligibleStageAssignee`): active
 * accounts on that floor, an Owner or Admin given the floor included, and
 * nobody from another floor. Each person's open steps across the whole book
 * are counted, with the tonnage of those orders beside the count.
 */
async function floorLoads(db: D1Database, people: User[], stage: StageKey): Promise<FloorLoad[]> {
  const team = people.filter((p) => isEligibleStageAssignee(p, stage));
  if (!team.length) return [];
  const rows = await db.prepare(
    `SELECT os.assigned_sub AS assigned_sub, os.assigned_name AS assigned_name,
            os.assigned_list AS assigned_list, o.mt AS mt
       FROM order_stages os JOIN orders o ON o.id = os.order_id
      WHERE o.status = 'open' AND os.actual_date IS NULL`,
  ).all<any>();
  const open = new Map<string, number>();
  const mt = new Map<string, number>();
  for (const r of rows.results || []) {
    const weight = Number(r.mt) || 0;
    const seen = new Set<string>();
    for (const p of readAssignees(r)) {
      if (!p.sub || seen.has(p.sub)) continue;
      seen.add(p.sub);
      open.set(p.sub, (open.get(p.sub) || 0) + 1);
      mt.set(p.sub, (mt.get(p.sub) || 0) + weight);
    }
  }
  return team.map((p) => ({
    sub: p.sub,
    name: p.name || p.email || '',
    open: open.get(p.sub) || 0,
    mt: Math.round((mt.get(p.sub) || 0) * 10) / 10,
  }));
}

/**
 * When work last landed on each of these accounts, from the assignment history
 * every `assignStage` already writes. Newest first, so the first sighting of a
 * sub is its latest hand-over; accounts never handed work stay absent (0).
 * This is the rotation memory between two desks level on steps and steel.
 */
async function lastAssignedAt(db: D1Database, subs: string[]): Promise<Map<string, number>> {
  const wanted = new Set(subs);
  const out = new Map<string, number>();
  if (!wanted.size) return out;
  const rows = await db.prepare(
    `SELECT at, detail FROM events WHERE action = 'work_team_history' ORDER BY at DESC LIMIT 800`,
  ).all<any>();
  for (const r of rows.results || []) {
    if (out.size >= wanted.size) break;
    let detail: any = r.detail;
    try { detail = typeof detail === 'string' ? JSON.parse(detail) : detail; } catch { continue; }
    let after: any = detail && detail.after;
    if (typeof after === 'string') { try { after = JSON.parse(after); } catch { continue; } }
    if (!Array.isArray(after)) continue;
    const t = Date.parse(String(r.at || '')) || 0;
    for (const p of after) {
      const s = p && p.sub;
      if (s && wanted.has(s) && !out.has(s)) out.set(s, t);
    }
  }
  return out;
}

/**
 * Put a name on a step before anybody asks.
 *
 * Called when a step becomes live - the hand-over above it is finished - and when
 * an order is taken. One switch decides and the system does the choosing: the
 * person on that floor carrying the fewest open steps, ties going to the least
 * steel, then to whoever was handed work least recently. Approval and QC never come through here, a step
 * somebody has already accepted is never overwritten, and when the whole floor
 * is at the ceiling the step stays in the pool - an overloaded desk is a
 * decision for a person, not something an algorithm should make quietly.
 */
export async function assignForStage(
  db: D1Database,
  orderId: string,
  stage: { key: string; label: string; dept: string },
  settings: Settings,
  people: User[],
  by: User,
): Promise<User | null> {
  if (!(ASSIGN_STAGES as readonly string[]).includes(stage.key)) return null;
  if (settings.autoAssign !== true) return null;
  const row = await db
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(orderId, stage.key)
    .first<any>();
  // A human decision outranks a switch: somebody already accepted this step, and
  // assigning over them would quietly take work off a person's desk.
  if (readAssignees(row).length) return null;
  const loads = await floorLoads(db, people, stage.key as StageKey);
  const lastMap = await lastAssignedAt(db, loads.map((r) => r.sub));
  const best = pickForFloor(loads.map((r) => ({ ...r, last: lastMap.get(r.sub) || 0 })));
  if (!best) {
    // Every desk on that floor is at the ceiling. Say so once, and let a person
    // decide - silently piling it on somebody is how a rule loses its trust.
    if (loads.length) {
      await logEvent(db, { sub: by.sub, name: by.name }, 'order', orderId, 'stage_auto_assign_skipped',
        `${stage.label} left in the pool: every ${stage.dept} desk is at ${AUTO_ASSIGN_CAP} open steps`);
    }
    return null;
  }
  const pick = people.find((p) => p.sub === best.sub && p.active) || null;
  if (!pick) return null;
  await assignStage(db, orderId, stage.key as any, [{ sub: pick.sub, name: pick.name || pick.email || null }], by.sub);
  await logEvent(db, { sub: by.sub, name: by.name }, 'order', orderId, 'stage_auto_assign',
    `${stage.label} assigned to ${pick.name || pick.email} (least work: ${best.open} open step${best.open === 1 ? '' : 's'}, ${best.mt} MT)`);
  return pick;
}

export async function handoffAlert(db: D1Database, orderId: string, by: User) {
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!order) return;
  const settings = await getSettings(db);
  const stageRows = await db
    .prepare('SELECT order_id, stage, actual_date, assigned_sub, assigned_name FROM order_stages WHERE order_id = ?')
    .bind(orderId)
    .all<any>();
  const enriched = enrich([scrubOrderDates(order)], stageRows.results as any[], [], settings, {}, todayISO())[0];
  if (!enriched || enriched.live.rag === 'CLOSED') return;
  const next = STAGE_META.find((m) => m.no === enriched.live.stageNo && !(enriched.a || {})[m.key]);
  if (!next) return;
  const people = await listUsers(db);
  // The step is live: the shop's rule gets its chance before anybody is told.
  // If it puts a name on it, the alert below goes to that one person instead of
  // the whole floor - which is the whole point of assigning it.
  await assignForStage(db, orderId, next, settings, people, by).catch(() => null);
  // Re-read the row rather than the copy taken above: the rule may have just
  // written a name into it, and the mail below has to follow that name.
  const here = await db
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(orderId, next.key)
    .first<any>();
  const targets = here?.assigned_sub
    ? people.filter((p) => p.sub === here.assigned_sub)
    : people.filter((p) => p.active && departmentsOf(p).some((d) => sameDept(next.dept, d)));
  const who = by.name || by.email || 'a team member';
  for (const t of targets) {
    if (t.sub === by.sub) continue;
    await raiseAlert(db, {
      sub: t.sub,
      orderId,
      kind: 'handoff',
      stage: next.key,
      title: `${next.dept} is next: ${next.actual}`,
      body: `${order.customer || orderId} · ${orderId} - ${who} finished the step before, so this one is live now.`,
    });
  }
}

/**
 * Tell the browser, per file, whether *this* person is the one who calls it.
 *
 * The rule lives on the server so the button and the endpoint can never
 * disagree: an Admin always may, and a member of the department the order is
 * waiting on may - nobody else gets a button that answers 403.
 */
export async function withReviewRights(db: D1Database, rows: any[], u: User, caps: Record<string, boolean>) {
  const seen = new Map<string, string | null>();
  const locked = new Map<string, boolean>();
  const out: any[] = [];
  for (const r of rows) {
    let dept: string | null = null;
    let orderLocked = false;
    if (r.order_id) {
      if (!seen.has(r.order_id)) seen.set(r.order_id, await nextDeptForOrder(db, r.order_id));
      if (!locked.has(r.order_id)) {
        const state = await workflowOrderState(db, r.order_id);
        locked.set(r.order_id, !state.order || state.closed);
      }
      dept = seen.get(r.order_id) ?? null;
      orderLocked = locked.get(r.order_id) === true;
    }
    out.push({
      ...r,
      checker: dept,
      // One decision per file, and the team the order is waiting on owns it.
      // `uploaded` is what a new file is written as; the three older states are
      // the same thing by another name, so they stay verifiable rather than
      // being stranded by a rename. Terminal orders have no live review action.
      can_review: !orderLocked && AWAITING_VERIFY.has(String(r.status || ''))
        && (!!caps.approve || (!!dept && departmentsOf(u).some((d) => sameDept(dept, d)))),
    });
  }
  return out;
}

/**
 * The stage a verified drawing finishes: Drawing approval.
 *
 * A drawing that a human has looked at and verified *is* the approval. Making
 * somebody then walk to the stage list and tick the same thing again is how a
 * step gets ticked a week late, or not at all - so verifying it here ticks it
 * there, with the verifier's name on the row (`done_sub`/`done_name`) and in the
 * audit trail.
 *
 * Deliberately narrow. Only a drawing (PDF or CAD - not a PO, a photo or a
 * sheet) does this, only on an order, only on approve, and only when the stage
 * is not ticked already: a second drawing on the same order cannot re-approve
 * something that is already approved, and a file can never move a stage
 * backwards.
 */
export async function tickDrawingApproval(db: D1Database, row: Attachment, u: User): Promise<string | null> {
  if (!row.order_id) return null;
  if (!['pdf', 'cad'].includes(String(row.kind || ''))) return null;
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(row.order_id).first<any>();
  if (!order) return null;
  const done = await db
    .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'apr'")
    .bind(row.order_id)
    .first<{ actual_date: string | null }>();
  if (done && done.actual_date) return null;
  const settings = await getSettings(db);
  const plan = planOrder(scrubOrderDates(order) as any, settings);
  const today = todayISO();
  await setStage(db, row.order_id, 'apr', today, plan ? plan.apr : null, u.sub, u.name || u.email || '');
  await logEvent(db, { sub: u.sub, name: u.name }, 'order', row.order_id, 'stage_done',
    `Drawing approval - ${today} · verified by ${u.name || u.email || 'a team member'}`);
  return 'apr';
}

// ------------------------------------------------------- appended from worker.ts (split slice 9)
/**
 * A design change that lands after Production has started is a different
 * problem from one that lands before it: the shed is already cutting. The ask
 * is recorded on the order, Production is alerted, and the decision - pause
 * for the change or continue and apply it ahead - is theirs to give.
 */
export async function flagLateChange(c: any, id: string, stage: string, note: string, by: User) {
  try {
    const ps = await c.env.DB
      .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'ps'")
      .bind(id).first();
    if (!ps?.actual_date) return; // production has not started - an ordinary change
    const order = await c.env.DB.prepare('SELECT late_change FROM orders WHERE id = ?').bind(id).first();
    let current: any = null;
    try { current = order?.late_change ? JSON.parse(order.late_change) : null; } catch { /* legacy row */ }
    if (current && current.state === 'pending') return; // already awaiting Production's answer
    const entry = {
      state: 'pending', stage, note: String(note).slice(0, 400),
      by: by.sub, by_name: by.name || by.email || null, at: nowISO(),
    };
    await c.env.DB.prepare('UPDATE orders SET late_change = ? WHERE id = ?')
      .bind(JSON.stringify(entry), id).run();
    await logEvent(c.env.DB, { sub: by.sub, name: by.name }, 'order', id, 'late_change',
      `Design changed after Production started (${stage === 'apr' ? 'Design approval' : 'Design'}): ${String(note).slice(0, 200)}`);
    const settings = await getSettings(c.env.DB);
    const people = await listUsers(c.env.DB);
    const custom = (settings.accessCustom || []).map((d) => d.key);
    for (const p of people) {
      if (!p.active || p.sub === by.sub) continue;
      const caps = capabilities(p, settings.access, settings.accessPeople, custom, settings.accessDept, settings.accessGrants);
      if (!caps.ps) continue;
      await raiseAlert(c.env.DB, {
        sub: p.sub, orderId: id, kind: 'late_change', stage: 'ps',
        title: `Design changed after Production started`,
        body: `${id} - ${String(note).slice(0, 180)} Decide: pause for the change, or continue and apply it ahead.`,
      });
      if (!mailSilent(settings, p)) {
        await notifyUser(c, p, 'Late design change - decision needed',
          `${id} - ${String(note).slice(0, 200)} Production has to decide: stop for the change, or continue and apply it ahead.`, id).catch(() => {});
      }
    }
  } catch { /* never fatal to the change request itself */ }
}

