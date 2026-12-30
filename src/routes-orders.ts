/**
 * Order routes: the core order/stage/TDS/approval/BOM flow, the
 * payment cluster, and the notes/QC/tags tail.
 *
 * Extracted from worker.ts (routes slice R2). Each register function
 * is called from worker.ts at exactly the position its handlers used
 * to occupy, so global route registration order is unchanged.
 * Handlers are verbatim; only the surrounding register wrapper and
 * the imports are new.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import {
  answerStageRequest, assignForStage, closedWorkflowOrderIds, designDelegationGrant, flagLateChange, floorAssignmentGrant, handoffAlert, isEligibleStageAssignee, mayAssignStage, openDesignAlreadyDone, openSalesHandover, orderIsClosedOrComplete, orderStatusStopsWorkflow, rejectClosedOrderAction, resolveStageTeam, stageRequestFrom, tellApprovers, tellDesignFloor, tellDesignTeam, withReviewRights, workflowOrderForAction,
} from './assign';
import { bomQuote, bomTotals, parseBomSheet } from './bom';
import type { BomLine } from './bom';
import { addOrderNote, addPayment, applyBomConfig, assignStage, can, capabilities, clearOrderBom, createStageRequests, deleteOrder, deleteOrderNote, deletePayment, departmentOf, dispatchLinesOf, enrich, getSettings, getUser, listAttachments, listBomConfigs, listBomLines, listQcChecks, listUsers, logEvent, nextId, orderBomOf, paymentsOf, readAssignees, saveBomConfig, saveDispatchLines, saveOrder, saveQcChecks, scrubOrderDates, setOrderApproval, setOrderTags, setPod, setStage, setStageApproval, setStageHold, fyPrefix } from './db';
import type { Action, StageAssignee, StageRequestKind, User } from './db';
import {
  QC_RESULTS, TDS_HUMAN, buildInvoice, buildOrderDoc, buildQuoteDoc, orderConversation, salesCap, tdsHistory,
} from './docs';
import type { TdsEntry } from './docs';
import { date, nowISO, num, str } from './helpers';
import { guard, guardWrite, jsonBody } from './http-helpers';
import { inr } from './money';
import { announceNoteMentions, mailSilent, notifyUser } from './notify';
import { orderBalance, payPctLabel, payTerm, payWhole, paymentView } from './pay';
import { STAGES, STAGE_META, sameDept, todayISO, validDate, workingDaysBetween } from './plan';
import type { StageKey } from './plan';
import { receipt } from './receipt';
import { attributor } from './analytics';
import { resolveOrderOwner } from './sales';
import { deliveryState, shipComplete, shipPieces } from './ship';
import { bomLineOut, shipLineOut, snapshot } from './snapshot';

export function registerOrderCoreRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- orders
app.post('/api/orders', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const body = await jsonBody(c);
  const id = str(body.id, 40) || (await nextId(c.env.DB, fyPrefix(), 'orders'));
  const exists = await c.env.DB.prepare('SELECT 1 AS x FROM orders WHERE id = ?').bind(id).first();
  if (exists) return c.json({ error: 'duplicate_id', message: `Order ${id} already exists` }, 409);

  // "Design is done" is a fact only when a designer's name is on it. Resolved
  // before anything is written, so the refusal costs nothing: an order that says
  // the drawing exists but cannot say who made it is the ghost this answers.
  //
  // Names given with a drawing still to be made are kept too: the order is then
  // that designer's work, not the pool's, and it appears on their desk already.
  const designDone = String(body.design_ready || '') === 'yes';
  const designTeam = await resolveStageTeam(c.env.DB, 'des', body.designers);
  if (designDone && !designTeam.length) {
    return c.json({
      error: 'designers_required',
      message: 'Design is marked done - name the designer who made the drawing.',
    }, 400);
  }

  // Whose order is it, as an account and not a name.
  //
  // Three answers, in the order that keeps the chain intact: the account picked
  // on the form; else the account that owns the lead this order came from, so a
  // rep who closes his own enquiry does not have to name himself twice; else the
  // person typing it, because an order somebody just raised is theirs until
  // somebody says otherwise. `sales_owner` stays what it was - what the form
  // says - so nothing printed changes.
  const raisedBy: User = c.get('user');
  const ownerSub = await resolveOrderOwner(c.env.DB, body, raisedBy);
  await saveOrder(c.env.DB, id, { ...body, owner_sub: ownerSub, status: str(body.status) || 'open' }, raisedBy.sub, true);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'create',
    `${u.name || u.email || 'user'} created order ${id} for ${str(body.customer) || 'customer'}`);
  await openSalesHandover(c.env.DB, id, u);
  if (designTeam.length) await assignStage(c.env.DB, id, 'des', designTeam, u.sub);
  // The answer Sales gives at intake decides where the order starts: finished
  // and waiting on the TL, open for the designers it names, or open for the
  // whole floor. The mail goes where the work went, and nowhere else.
  if (designDone) {
    await openDesignAlreadyDone(c, id, u, str(body.conf_date, 20) || null);
  } else if (designTeam.length) {
    await tellDesignTeam(c, id, str(body.customer), designTeam, u).catch(() => {});
  } else {
    // Nobody was named at intake, so the step belongs to the pool - unless the
    // shop has a rule for it, in which case it belongs to one person from the
    // second the order exists.
    const desMeta = STAGE_META.find((m) => m.key === 'des') || { key: 'des', label: 'Design & BOM', dept: 'Design' };
    const auto = await assignForStage(c.env.DB, id, desMeta, await getSettings(c.env.DB), await listUsers(c.env.DB), u)
      .catch(() => null);
    if (auto) {
      await tellDesignTeam(c, id, str(body.customer), [{ sub: auto.sub, name: auto.name || auto.email || null }], u).catch(() => {});
    } else {
      await tellDesignFloor(c, [{ id, customer: str(body.customer) }], u).catch(() => {});
    }
  }
  return c.json({ ok: true, id, ...await receipt(c) });
});

app.patch('/api/orders/:id', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT created_by, status FROM orders WHERE id = ?').bind(id).first<{ created_by: string | null; status: string | null }>();
  if (!order) return c.json({ error: 'not_found' }, 404);
  const u: User = c.get('user');
  if (!order.created_by || order.created_by !== u.sub) {
    return c.json({ error: 'creator_only', message: 'Only the person who created this order can edit it.' }, 403);
  }
  const body = await jsonBody(c);
  const currentStatus = String(order.status || '').trim().toLowerCase();
  const requestedStatus = body.status === undefined ? null : String(body.status || '').trim().toLowerCase();
  if (orderStatusStopsWorkflow(order) && requestedStatus !== null && requestedStatus !== currentStatus) {
    return rejectClosedOrderAction(c);
  }
  const changesDesign = body.design_ready !== undefined || body.designers !== undefined;
  if (changesDesign) {
    // A single patch must not close/cancel the order and then write a Design
    // deliverable under the still-open state read above.
    if (requestedStatus !== null && orderStatusStopsWorkflow({ status: requestedStatus })) return rejectClosedOrderAction(c);
    const { response } = await workflowOrderForAction(c, id);
    if (response) return response;
  }
  const designDone = String(body.design_ready || '') === 'yes';
  const wanted = designDone && Array.isArray(body.designers)
    ? await resolveStageTeam(c.env.DB, 'des', body.designers) : [];
  if (designDone && Array.isArray(body.designers) && !wanted.length) {
    return c.json({
      error: 'designers_required',
      message: 'Design is marked done - name the designer who made the drawing.',
    }, 400);
  }
  // A corrected name must not leave the old account behind: if the form names a
  // different sales owner, the account is re-resolved from it. An edit that says
  // nothing about the owner leaves attribution exactly as it was.
  const edit = { ...body };
  if (edit.owner_sub === undefined && edit.sales_owner !== undefined) {
    const typed = String(edit.sales_owner || '').trim();
    edit.owner_sub = typed ? await resolveOrderOwner(c.env.DB, { sales_owner: typed }, c.get('user')) : null;
  }
  await saveOrder(c.env.DB, id, edit, u.sub, false);
  // The intake answer is not a note: a drawing that was made before the order
  // and is only now being recorded takes its place on the pipeline here, and
  // only once - an order whose Design is already finished keeps its date.
  if (wanted.length) await assignStage(c.env.DB, id, 'des', wanted, u.sub);
  if (designDone) {
    const done = await c.env.DB
      .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'des'")
      .bind(id).first<{ actual_date: string | null }>();
    if (!done?.actual_date) await openDesignAlreadyDone(c, id, u, str(body.conf_date, 20) || null);
  }
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'update', `${u.name || 'user'} updated order ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.delete('/api/orders/:id', async (c) => {
  const denied = guard(c, 'delete');
  if (denied) return denied;
  const id = c.req.param('id');
  await deleteOrder(c.env.DB, id);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'delete', `${u.name || 'user'} deleted order ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});


// Mark / clear a stage actual date.
app.post('/api/orders/:id/stages/:stage', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  const denied = guard(c, stage as Action);
  if (denied) return denied;

  const id = c.req.param('id');
  const { order, stageRows, response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const d = body.date === null || body.date === '' ? null : date(body.date) || todayISO();

  const settings = await getSettings(c.env.DB);
  const actuals: any = {};
  for (const r of stageRows) if (r.actual_date) actuals[r.stage] = r.actual_date;
  const enriched = enrich([order], [{ order_id: id, stage, actual_date: d } as any], [], settings, {})[0];
  const plan: any = enriched.live.plan;
  const planned = plan ? plan[stage] : null;

  const u: User = c.get('user');
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  const assignedRow = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list, approval_state FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  const onStage = readAssignees(assignedRow);
  // A TL's named Design change request is assigned to one designer, even when
  // the shared Design step has several members. Keep that recipient boundary on
  // the server as well as in the desk UI; full-role overrides remain unchanged.
  if (stage === 'des' && d) {
    const returned = await c.env.DB
      .prepare('SELECT approval_state, changes_to FROM order_stages WHERE order_id = ? AND stage = ?')
      .bind(id, 'apr')
      .first<any>();
    if (String(returned?.approval_state || '') === 'changes'
      && returned?.changes_to && String(returned.changes_to) !== u.sub && !full) {
      return c.json({ error: 'not_change_recipient', message: 'This change request was assigned to another designer.' }, 403);
    }
  }
  // Anybody on the step may close it; the list is the team, not a queue.
  if (d && onStage.length && !onStage.some((p) => p.sub === u.sub) && !full) {
    const who = onStage.map((p) => p.name || p.sub).join(', ');
    return c.json({ error: 'not_assigned', message: `${who} ${onStage.length > 1 ? 'are' : 'is'} handling this stage` }, 403);
  }

  // A step cannot be signed off while the work in front of it is still open.
  // The old rule only knew about production start and completion, so QC could be
  // cleared before production had begun and Design approval could be given for a
  // drawing that had never been made - the table then said the order was further
  // along than it was, and every report built on it was wrong.
  //
  // The order is the pipeline's own order (sal, des, apr, mat, ps, pf, qc, dsp),
  // so this cannot drift from the screen: the first step still open above this
  // one is named in the refusal, because "not allowed" without the reason reads
  // as a broken button.
  if (d && !body.force) {
    const ahead = STAGES.slice(0, STAGES.indexOf(stage as StageKey)).filter((k) => !actuals[k]);
    if (ahead.length) {
      const firstOpen = ahead[0];
      const label = STAGE_META.find((m) => m.key === firstOpen)?.label || firstOpen;
      return c.json({
        error: 'order_out_of_step',
        message: `${label} is still open - finish that first.`,
        waiting_on: firstOpen,
      }, 409);
    }
  }

  // The drawing cannot be signed off while the TDS & BOM it is built from is
  // still open: sales verifies the sheet, the customer checks it, and only a
  // passed sheet may become a drawing. Orders that never entered the flow
  // (`tds_state` null) and drawings that were already ready at intake are
  // untouched, so the old path behaves exactly as before.
  if (d && stage === 'des' && order.tds_state && order.tds_state !== 'passed'
    && String(order.design_ready || '') !== 'yes') {
    return c.json({
      error: 'tds_pending',
      message: `The TDS & BOM is ${TDS_HUMAN[order.tds_state] || order.tds_state} - it has to pass before the drawing can be marked done.`,
      tds_state: order.tds_state,
    }, 409);
  }

  // Taking a done date off is a decision with a reason, not a stray click: the
  // button next to a green tick used to undo a week's work silently. Anybody on
  // a step may still *withdraw* their own Design before it has been approved -
  // that is fixing an upload, not rewriting history - and everything else needs
  // an admin and a sentence that goes into the log.
  // Only a step that is actually finished has history to undo: clearing a step
  // that was never marked is a no-op and needs no ceremony.
  const wasDone = await c.env.DB
    .prepare('SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  if (!d && wasDone?.actual_date) {
    // `str` gives null for "not sent", which is not the same as "sent empty":
    // both are refused, but only one of them has words in it to check.
    const reason = str(body.reason, 400) || '';
    const ownDesign = stage === 'des'
      && (onStage.some((p) => p.sub === u.sub) || full);
    const approvalRow = await c.env.DB
      .prepare('SELECT approval_state FROM order_stages WHERE order_id = ? AND stage = ?')
      .bind(id, 'apr')
      .first<any>();
    const approved = String(approvalRow?.approval_state || '') === 'approved';
    if (!full && !(ownDesign && !approved)) {
      return c.json({ error: 'reopen_needs_admin', message: 'Only an admin can reopen a finished step' }, 403);
    }
    if (!(ownDesign && !approved) && reason.trim().length < 3) {
      return c.json({ error: 'reason_required', message: 'Write why this step is being reopened - it goes in Activity' }, 400);
    }
    if (reason.trim()) {
      await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'stage_reopen_reason',
        `${STAGE_META.find((m) => m.key === stage)?.label || stage} reopened: ${reason.trim().slice(0, 200)}`);
    }
  }
  await setStage(c.env.DB, id, stage, d, planned ?? null, u.sub, u.name);
  // Whoever closes a step was on it: marking a stage done by hand is also the
  // act of accepting it, so the name the shop reads afterwards is a real one
  // rather than "the department".
  if (d && stage !== 'sal' && !onStage.some((p) => p.sub === u.sub) && isEligibleStageAssignee(u, stage)) {
    await assignStage(c.env.DB, id, stage,
      [...onStage, { sub: u.sub, name: u.name || u.email || null }].slice(0, 12), u.sub);
  }
  if (stage === 'pf' && d && !onStage.length) {
    const startRow = await c.env.DB
      .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
      .bind(id, 'ps')
      .first<any>();
    const starters = readAssignees(startRow);
    if (starters.length) await assignStage(c.env.DB, id, 'pf', starters, u.sub);
  }
  // The drawing's verdict lives on the row, not in a date: ticking Design
  // approval is the TL saying yes, and it is what Purchase waits for. Ticking
  // Design & BOM puts the drawing back in front of whoever may approve it.
  if (stage === 'apr') {
    if (d) {
      await setStageApproval(c.env.DB, id, 'apr', 'approved', null, u.sub);
      // Whoever drew it hears it was accepted - and hears before the next team
      // does, because it is their work that was approved.
      const desRow = await c.env.DB
        .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
        .bind(id, 'des')
        .first<any>();
      const settings = await getSettings(c.env.DB);
      const people = await listUsers(c.env.DB);
      for (const person of readAssignees(desRow)) {
        if (person.sub === u.sub) continue;
        const target = people.find((x) => x.sub === person.sub);
        if (!target || !target.active || mailSilent(settings, target)) continue;
        await notifyUser(c, target, 'Design approved',
          `${id} - ${order?.customer || 'customer'} · your drawing was approved, it goes to Purchase.`, id).catch(() => {});
      }
    } else await setStageApproval(c.env.DB, id, 'apr', null, null, u.sub);
  }
  // A step that was sent back and is now redone has answered the note: the mark
  // comes off with the new date, or the row would keep saying "changes needed"
  // beside a green tick. Design keeps its own ladder (`des` feeds the approval),
  // and the approval itself is written above.
  if (d && stage !== 'apr' && stage !== 'des') {
    await setStageApproval(c.env.DB, id, stage, null, null, u.sub);
  }
  if (stage === 'des') {
    if (d) {
      // Generic Design rework stores its note on `des`; a TL approval return
      // stores it on `apr`. Marking the drawing fixed closes either active state
      // without touching the append-only change note/revision history.
      if (String(assignedRow?.approval_state || '') === 'changes') {
        await setStageApproval(c.env.DB, id, 'des', null, null, u.sub);
      }
      await setStageApproval(c.env.DB, id, 'apr', 'pending', null, u.sub);
      await tellApprovers(c, id, order, u).catch(() => {});
    } else {
      // Re-uploading a drawing is not an approval question - unless it had
      // already been signed: then the signature was for the sheet that just
      // went away, and the order must not walk into Purchase on it.
      const aprRow = await c.env.DB
        .prepare('SELECT approval_state FROM order_stages WHERE order_id = ? AND stage = ?')
        .bind(id, 'apr')
        .first<any>();
      if (String(aprRow?.approval_state || '') === 'approved') {
        await setStage(c.env.DB, id, 'apr', null, null, u.sub, u.name);
        await setStageApproval(c.env.DB, id, 'apr', 'pending', null, u.sub);
      }
    }
  }
  const label = STAGE_META.find((m) => m.key === stage)?.actual || stage;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, d ? 'stage_done' : 'stage_reopen',
    d ? `${label} - ${d}` : `${label} cleared`);
  // Ticking a step hands the order on; the next department hears about it here
  // rather than when it is already late.
  if (d) await handoffAlert(c.env.DB, id, u).catch(() => {});

  return c.json({ ok: true, ...await receipt(c) });
});


/**
 * A step on hold, and off it again.
 *
 * The shop stops for reasons that are nobody's fault - a payment the customer
 * has not made, a site that is not ready, a drawing sitting with an outside
 * consultant. Marking the step done would be a lie and leaving it alone chases
 * the wrong person every morning, so the step says so itself: it keeps its place
 * and its date, and the reason is written on it. The alert sweep reads the same
 * flag and stops chasing while the hold stands.
 */
app.post('/api/orders/:id/stages/:stage/hold', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  const denied = guard(c, stage as Action);
  if (denied) return denied;

  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const on = body.hold !== false;
  const u: User = c.get('user');
  const row = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list, actual_date FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  if (row?.actual_date) {
    return c.json({ error: 'stage_done', message: 'This step is finished - there is nothing to hold.' }, 409);
  }
  const onStage = readAssignees(row);
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  // The people on the step hold it and release it. Anybody else has to be given
  // the step first, so a hold cannot arrive from outside the department.
  if (onStage.length && !onStage.some((p) => p.sub === u.sub) && !full) {
    return c.json({ error: 'not_assigned', message: 'Only the people on this step can hold it.' }, 403);
  }
  const note = str(body.note, 200);
  if (on && !note) {
    return c.json({ error: 'note_required', message: 'Write why this step is on hold.' }, 400);
  }
  await setStageHold(c.env.DB, id, stage, on, note, u.sub);
  const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name || u.email || null }, 'order', id,
    on ? 'stage_hold' : 'stage_resume',
    on ? `${label.slice(0, 80)} on hold: ${note}` : `${label.slice(0, 80)} off hold`);

  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * Hold the whole order, or let it go again.
 *
 * A step on hold is one step waiting for a drawing. An order on hold is the
 * customer's site not being ready, or an advance that never came - and then
 * nothing on that order counts: no countdown, no "10 day(s) overdue", no
 * reminder mail. The plan is not thrown away; it is stopped, and the working
 * days it spends stopped are added to `hold_days` when it starts again, so the
 * plan moves on by exactly as much time as the order lost. Releasing an order
 * is what turns those days into a real, honest forecast.
 *
 * Who may do it is an Access Control tick of its own (`hold`), because the
 * person who may mark Material done is not automatically the person who may
 * stop the customer's order.
 */
app.post('/api/orders/:id/hold', async (c) => {
  const denied = guard(c, 'hold' as Action);
  if (denied) return denied;

  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const on = body.hold !== false;
  const u: User = c.get('user');
  const today = todayISO();
  const note = str(body.note, 400);

  if (on) {
    if (!note || note.trim().length < 3) {
      return c.json({ error: 'note_required', message: 'Write why this order is on hold - that sentence is the answer the floor gets.' }, 400);
    }
    if (validDate(order.hold_at)) {
      // Holding a held order is not an error, it is a click that changed
      // nothing: the first reason stands and nobody is mailed twice.
      return c.json({ ok: true, held: true, since: order.hold_at, ...await receipt(c) });
    }
    await c.env.DB
      .prepare('UPDATE orders SET hold_at = ?, hold_by = ?, hold_note = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .bind(today, u.sub, note.trim(), nowISO(), u.sub, id)
      .run();
    await logEvent(c.env.DB, { sub: u.sub, name: u.name || u.email || null }, 'order', id, 'order_hold',
      `Order on hold: ${note.trim().slice(0, 160)}`);
  } else {
    const settings = await getSettings(c.env.DB);
    const since = validDate(order.hold_at);
    // The paused days are counted in working days, because the plan is: a hold
    // that spans a Sunday and a holiday costs the shop neither.
    const lost = since ? Math.max(0, workingDaysBetween(since, today, settings)) : 0;
    const ahead = Math.max(0, Math.trunc(Number(order.hold_days) || 0)) + lost;
    await c.env.DB
      .prepare('UPDATE orders SET hold_at = NULL, hold_by = NULL, hold_note = NULL, hold_days = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .bind(ahead, nowISO(), u.sub, id)
      .run();
    await logEvent(c.env.DB, { sub: u.sub, name: u.name || u.email || null }, 'order', id, 'order_resume',
      since ? `Order off hold after ${lost} working day(s); the plan moves on by ${ahead}` : 'Order off hold');
  }

  return c.json({ ok: true, held: on, ...await receipt(c) });
});

// Accept a stage: the person it belongs to puts their own name on it.
//
// This is how Design, Purchase, Production, QC and Dispatch all begin. It used
// to be an admin-only act, so a designer with a drawing in front of them waited
// for somebody else to put it on them - and a second designer could not join
// without replacing the first.
app.post('/api/orders/:id/stages/:stage/claim', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  // The same two ways in as assigning Design: working the drawing (`des`) and
  // moving it between designers (`das`). A TL who draws is a designer with an
  // extra tick, so taking a drawing nobody has accepted is his to do as well -
  // the work is the same work, and refusing it would send him to the picker to
  // do exactly this by hand.
  if (stage === 'des') {
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (!caps.des && !caps.das) return guard(c, 'des');
  } else {
    const denied = guard(c, stage as Action);
    if (denied) return denied;
  }
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  const u: User = c.get('user');
  if (!isEligibleStageAssignee(u, stage)) {
    return c.json({ error: 'wrong_dept', message: 'Only an active member of this stage’s department can accept it' }, 403);
  }
  const row = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  const current = readAssignees(row);
  if (current.some((p) => p.sub === u.sub)) return c.json({ ok: true, ...await receipt(c) });
  const next = [...current, { sub: u.sub, name: u.name || u.email || null }].slice(0, 12);
  await assignStage(c.env.DB, id, stage, next, u.sub);
  const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'stage_claim',
    `${label}: ${u.name || u.email} accepted`);
  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * Design approval says no, in words.
 *
 * "Need Changes" is not a tick that clears a date: the designer has to know
 * what to fix. The TL selects one assigned designer; the note and recipient are
 * stored with the approval record while the shared assignment list stays intact.
 */
app.post('/api/orders/:id/stages/apr/changes', async (c) => {
  const denied = guard(c, 'apr');
  if (denied) return denied;
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  const body = await jsonBody(c);
  const note = str(body.note, 1200);
  if (!note || note.trim().length < 3) {
    return c.json({ error: 'note_required', message: 'Write what needs to change - the designer only sees this note.' }, 400);
  }
  const toSub = str(body.to_sub, 200);
  if (!toSub) {
    return c.json({ error: 'recipient_required', message: 'Choose the designer responsible for this change.' }, 400);
  }
  const target = await getUser(c.env.DB, toSub);
  if (!isEligibleStageAssignee(target, 'des')) {
    return c.json({ error: 'invalid_recipient', message: 'Choose an active member of the Design team.' }, 400);
  }
  const desRow = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, 'des')
    .first<any>();
  const designers = readAssignees(desRow);
  if (!designers.some((person) => person.sub === toSub)) {
    return c.json({ error: 'recipient_not_assigned', message: 'Choose an active designer already assigned to this order.' }, 400);
  }
  const u: User = c.get('user');
  // Keep the existing shared assignment list intact. The selected recipient is
  // stored with the change request and is the only designer notified and shown
  // the rework in their personal queue.
  await setStage(c.env.DB, id, 'des', null, null, u.sub, null);
  await setStageApproval(c.env.DB, id, 'apr', 'changes', note.trim(), u.sub, toSub);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'changes_requested',
    `Design changes requested for ${target?.name || target?.email || toSub}: ${note.trim()}`);
  // Production may already be cutting: after `ps` has started, a design change
  // is a late change - the shed hears, and the decision (pause or continue)
  // belongs to Production. No-op while production has not started.
  await flagLateChange(c, id, 'apr', note.trim(), u);
  const settings = await getSettings(c.env.DB);
  if (target && target.sub !== u.sub && !mailSilent(settings, target)) {
    await notifyUser(c, target, 'Design changes needed',
      `${id} - ${note.trim().slice(0, 240)}`, id).catch(() => {});
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * "This work has to be redone" - on any step, not only on the approval.
 *
 * Design approval already had this: a note, mailed to the designer, and the
 * drawing back in their hands. The rest of the shop needs the same sentence -
 * QC finds a crack in a batch, Paint finds a wrong RAL, Dispatch finds a bent
 * frame - so the note and the ask are the same on every row. The step keeps its
 * place; it wears "Changes Needed" until the work is redone and marked again.
 *
 * A finished step is reopened by the same act only for an admin, owner or
 * manager: taking a done date off is the one thing that must not be a stray
 * click, and the note is what goes in Activity.
 */
app.post('/api/orders/:id/stages/:stage/rework', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  const me: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  // The person who finds the fault is usually the one *after* the step: QC finds
  // the crack in what Production finished, Dispatch finds the bent frame in what
  // QC cleared. So the ask is open to the step's own people, the team of the step
  // that follows it, and an admin - not only to whoever may tick the step.
  const nextStage = STAGES[STAGES.indexOf(stage) + 1];
  const isFull = me.role === 'admin' || me.role === 'manager';
  if (!isFull && !caps[stage] && !(nextStage && caps[nextStage])) {
    return c.json({ error: 'forbidden', message: 'You cannot send this step back' }, 403);
  }
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const note = str(body.note, 1200);
  if (!note || note.trim().length < 3) {
    return c.json({ error: 'note_required', message: 'Write what needs to change - that note is all they get.' }, 400);
  }
  const u: User = c.get('user');
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  const row = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list, actual_date FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  const onStage = readAssignees(row);

  await setStageApproval(c.env.DB, id, stage, 'changes', note.trim(), u.sub);
  // The date comes off only for an admin-class account: everybody else has said
  // what is wrong, and the person who owns the step can pick it up from there.
  let reopened = false;
  if (row?.actual_date && full) {
    await setStage(c.env.DB, id, stage, null, null, u.sub, null);
    reopened = true;
  }
  const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name || u.email || null }, 'order', id, 'changes_requested',
    `${label}: ${note.trim()}${reopened ? ' (reopened)' : ''}`);
  // A design sheet sent back after Production has started is a late change:
  // the shed is already cutting, so Production hears and decides whether to
  // pause for it. No-op on every other step and before production has begun.
  if (stage === 'des' || stage === 'apr') await flagLateChange(c, id, stage, note.trim(), u);

  const settings = await getSettings(c.env.DB);
  const people = await listUsers(c.env.DB);
  const dept = STAGE_META.find((m) => m.key === stage)?.dept || '';
  const targets = onStage.length
    ? people.filter((p) => onStage.some((d) => d.sub === p.sub))
    : people.filter((p) => p.active && sameDept(dept, departmentOf(p)));
  for (const t of targets) {
    if (t.sub === u.sub || mailSilent(settings, t)) continue;
    await notifyUser(c, t, `${label} needs changes`, `${id} - ${note.trim().slice(0, 240)}`, id).catch(() => {});
  }
  if (reopened) await handoffAlert(c.env.DB, id, u).catch(() => {});

  return c.json({ ok: true, ...await receipt(c) });
});

// Pick the person inside the department who works this stage.
app.post('/api/orders/:id/stages/:stage/assign', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  // On Design there are two ways in: working the drawing (`des`) and moving it
  // between designers (`das`). A TL who approves drawings does not have to be
  // the person who ticks the design off. Assignment ticks are floor-scoped in
  // Access Control and do not require the manager to belong to that floor.
  // Assign control overrides both ways in.
  if (stage === 'des') {
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (!caps.des && !caps.das && !caps.assign_control) return guard(c, 'des');
  } else {
    const user: User = c.get('user');
    const caps: Record<string, boolean> = c.get('caps') || {};
    const tl = floorAssignmentGrant(user, stage, caps);
    if (!tl) {
      const denied = guard(c, stage as Action);
      if (denied) return denied;
    }
  }
  const id = c.req.param('id');
  const { response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const me: User = c.get('user');
  const body = await jsonBody(c);
  const row = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  const current = readAssignees(row);

  // Four ways to say the same thing, because three screens say it differently:
  // `subs` replaces the team, `add`/`remove` move one name, and `sub` is the
  // single-pick call an already-open tab still sends.
  let wanted: string[];
  if (Array.isArray(body.subs)) {
    wanted = body.subs.map((s: any) => String(s || '').trim()).filter(Boolean);
  } else if (body.add !== undefined) {
    const add = str(body.add, 60);
    wanted = [...current.map((p) => p.sub), ...(add ? [add] : [])];
  } else if (body.remove !== undefined) {
    const drop = str(body.remove, 60);
    wanted = current.map((p) => p.sub).filter((s) => s !== drop);
  } else if (body.sub !== undefined) {
    const one = str(body.sub, 60);
    wanted = one ? [one] : [];
  } else {
    wanted = current.map((p) => p.sub);
  }

  const actorCaps: Record<string, boolean> = c.get('caps') || {};
  if (!mayAssignStage(me, stage, actorCaps, current, wanted)) {
    return c.json({ error: 'forbidden', message: stage === 'des'
      ? 'You cannot assign Design work to somebody else'
      : 'You cannot assign this work to somebody else' }, 403);
  }
  const next: StageAssignee[] = [];
  for (const sub of [...new Set(wanted)].slice(0, 12)) {
    const target = await getUser(c.env.DB, sub);
    if (!target || !target.active) return c.json({ error: 'bad_user', message: 'Pick an active account' }, 400);
    if (!actorCaps.assign_control && !isEligibleStageAssignee(target, stage)) {
      return c.json({ error: 'wrong_dept', message: 'Pick an active team member from this stage’s department' }, 400);
    }
    next.push({ sub: target.sub, name: target.name || target.email || null });
  }

  await assignStage(c.env.DB, id, stage, next, me.sub);
  const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
  const names = next.map((p) => p.name || p.sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'assign',
    `${label}: ${names.length ? names.join(', ') : 'unassigned'}`);
  // Only the people who were just added hear about it: re-saving the same team
  // must not page everybody again.
  const before = new Set(current.map((p) => p.sub));
  for (const p of next) {
    if (before.has(p.sub)) continue;
    const target = await getUser(c.env.DB, p.sub);
    if (target) {
      await notifyUser(c, target, `Task assigned: ${label}`, `${id} · ${label} is now on you. Open ARS for the planned date.`, id);
    }
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * Offer a step instead of putting it on somebody.
 *
 * The step stays with whoever has it until the person asked says yes; a
 * `transfer` also names who is handing the work on, so accepting moves it rather
 * than adding a second name to the same job.
 */
app.post('/api/orders/:id/stages/:stage/request', async (c) => {
  const stage = c.req.param('stage') as StageKey;
  if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
  const me: User = c.get('user');
  const settings = await getSettings(c.env.DB);
  const caps = capabilities(me, settings.access, settings.accessPeople, (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants);
  const full = me.role === 'owner' || me.role === 'admin' || me.role === 'manager';
  // Asking for work is for the department that owns the step and for whoever can
  // place orders: sales asks Design, a designer asks a colleague to take it on.
  if (!(me.role === 'admin' || me.role === 'manager') && !caps.order && !caps[stage as Action] &&
      !(stage === 'des' && caps.das) && !floorAssignmentGrant(me, stage, caps)) {
    return c.json({ error: 'forbidden', message: 'You cannot ask for this stage' }, 403);
  }
  const id = c.req.param('id');
  const { response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const kind: StageRequestKind = body.kind === 'transfer' ? 'transfer' : 'assign';
  const row = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, stage)
    .first<any>();
  const onStage = readAssignees(row);

  const wanted = (Array.isArray(body.subs) ? body.subs : body.sub ? [body.sub] : [])
    .map((s: any) => String(s || '').trim())
    .filter(Boolean);
  const targets: StageAssignee[] = [];
  for (const sub of [...new Set(wanted)].slice(0, 8)) {
    if (onStage.some((p) => p.sub === sub)) continue;
    const target = await getUser(c.env.DB, sub);
    if (!target || !target.active) return c.json({ error: 'bad_user', message: 'Pick an active account' }, 400);
    if (!caps.assign_control && !isEligibleStageAssignee(target, stage)) {
      return c.json({ error: 'wrong_dept', message: 'Pick an active team member from this stage’s department' }, 400);
    }
    targets.push({ sub: target.sub, name: target.name || target.email || null });
  }
  if (!targets.length) {
    return c.json({ error: 'nobody_to_ask', message: 'Pick somebody who is not already on this step' }, 400);
  }

  // A transfer names the hand that lets go: the caller's own name when they are
  // on the step, otherwise the whole team, so accepting moves it off all of them.
  const from = stageRequestFrom(kind, onStage, me);
  const { created, skipped } = await createStageRequests(c.env.DB, id, stage, kind, from, targets, me);
  const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'stage_request',
    `${label}: asked ${targets.map((p) => p.name || p.sub).join(', ')} to ${kind === 'transfer' ? 'take it over' : 'take it on'}`);
  for (const t of targets) {
    if (skipped.includes(t.sub)) continue;
    const target = await getUser(c.env.DB, t.sub);
    if (!target) continue;
    await notifyUser(
      c,
      target,
      kind === 'transfer' ? `Work transfer: ${label}` : `Work request: ${label}`,
      `${id} · ${me.name || 'Someone'} ${kind === 'transfer' ? 'wants to hand this over to you' : 'asked you to take this on'}. Accept it in ARS.`,
      id,
    );
  }
  return c.json({ ok: true, requested: created.length, waiting: skipped.length, ...await receipt(c) });
});

app.post('/api/stage-requests/:id/accept', (c) => answerStageRequest(c, true));
app.post('/api/stage-requests/:id/decline', (c) => answerStageRequest(c, false));

// ---------------------------------------------------------------- the two-part Design workflow
//
// Design comes in two parts: TDS & BOM first, made by one designer, verified
// by sales, then shown to the customer; only when the customer passes it does
// MF & Design begin - and the same designer carries the order through both
// parts. The phase lives on the order (schema.ts 46), not on a stage: the
// eight steps keep their meaning, and this says which part of Design the order
// is in. Every transition writes the row, an event (so Activity and delta see
// it) and a timeline entry the drawer renders.


/** Sales starts the phase and names the designer who carries both parts. */
app.post('/api/orders/:id/tds/start', async (c) => {
  const id = c.req.param('id');
  if (!salesCap(c)) return c.json({ error: 'forbidden', message: 'Only Sales starts the TDS & BOM phase' }, 403);
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  if (order.tds_state && order.tds_state !== 'passed') {
    return c.json({ error: 'tds_active', message: `TDS & BOM is already ${TDS_HUMAN[order.tds_state] || order.tds_state} on this order` }, 409);
  }
  if (order.tds_state === 'passed') {
    return c.json({ error: 'tds_passed', message: 'TDS & BOM already passed - MF & Design is underway' }, 409);
  }
  // The phase exists to gate the drawing: once Design & BOM is signed off
  // there is nothing left for it to gate, so it is not started then.
  const desRow = await c.env.DB
    .prepare("SELECT actual_date FROM order_stages WHERE order_id = ? AND stage = 'des'")
    .bind(id).first<any>();
  if (desRow?.actual_date) return c.json({ error: 'design_done', message: 'Design & BOM is already marked done - TDS & BOM comes before it' }, 409);

  const body = await jsonBody(c);
  const sub = str(body.sub, 60);
  if (!sub) return c.json({ error: 'bad_request', message: 'Pick the designer who will make the TDS & BOM' }, 400);
  const designer = await getUser(c.env.DB, sub);
  if (!designer || !designer.active) return c.json({ error: 'bad_user', message: 'Pick an active designer' }, 400);

  const u: User = c.get('user');
  const at = nowISO();
  // The same-designer rule, kept by the row: this name goes onto the Design
  // step before anything else can assign it, and the auto-assign rule skips a
  // step that already carries a name. Whoever Sales named for the paper does
  // the drawing too.
  await assignStage(c.env.DB, id, 'des', [{ sub: designer.sub, name: designer.name || designer.email || null }], u.sub);
  const entry: TdsEntry = { at, by: u.sub, by_name: u.name || u.email || null, action: 'start', revision: 1 };
  await c.env.DB
    .prepare(`UPDATE orders SET tds_state = 'building', tds_revision = 1, tds_note = NULL,
      tds_sub = ?, tds_name = ?, tds_at = ?, tds_by = ?, tds_history = ? WHERE id = ?`)
    .bind(designer.sub, designer.name || designer.email || null, at, u.sub, tdsHistory(null, entry), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tds_start',
    `TDS & BOM started - ${designer.name || designer.email || 'designer'} makes it and carries MF & Design`);
  await notifyUser(c, designer, 'TDS & BOM on your desk',
    `${id} - ${order.customer || 'customer'} · make the TDS & BOM first; MF & Design follows once the customer passes it.`, id).catch(() => {});
  return c.json({ ok: true, ...await receipt(c) });
});

/** The designer (or the Design TL) hands the finished TDS & BOM to sales. */
app.post('/api/orders/:id/tds/submit', async (c) => {
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  if (!order.tds_state) return c.json({ error: 'tds_not_started', message: 'Sales has not started the TDS & BOM phase on this order' }, 409);
  if (order.tds_state !== 'building' && order.tds_state !== 'changes') {
    return c.json({ error: 'tds_wrong_state', message: `The TDS & BOM is ${TDS_HUMAN[order.tds_state] || order.tds_state} - it is not being made right now` }, 409);
  }
  const u: User = c.get('user');
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  const desRow = await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, 'des').first<any>();
  const onTeam = readAssignees(desRow).some((p) => p.sub === u.sub);
  // The designer named on the phase and whoever is actually on the Design row
  // for this order - not any designer with a reassign tick, which every account
  // on the floor holds: this TDS belongs to the person Sales picked.
  if (!(full || u.sub === order.tds_sub || onTeam)) {
    return c.json({ error: 'forbidden', message: 'Only the TDS designer or the Design row can submit it' }, 403);
  }
  const at = nowISO();
  const revision = Number(order.tds_revision) || 1;
  const entry: TdsEntry = { at, by: u.sub, by_name: u.name || u.email || null, action: 'submit', revision };
  await c.env.DB
    .prepare(`UPDATE orders SET tds_state = 'sales', tds_at = ?, tds_by = ?, tds_history = ? WHERE id = ?`)
    .bind(at, u.sub, tdsHistory(order.tds_history, entry), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tds_submit',
    `TDS & BOM submitted for sales verification (revision ${revision})`);
  // Sales hears: the person who opened the phase first, the order's owner if
  // different, so the verifier is named rather than a floor-wide mail.
  const targets = new Set<string>();
  if (order.tds_by) targets.add(order.tds_by);
  if (order.owner_sub) targets.add(order.owner_sub);
  const settings = await getSettings(c.env.DB);
  for (const t of targets) {
    if (t === u.sub) continue;
    const person = await getUser(c.env.DB, t);
    if (!person || !person.active || mailSilent(settings, person)) continue;
    await notifyUser(c, person, 'TDS & BOM ready for verification',
      `${id} - ${order.customer || 'customer'} · the designer says it is done. Check it before it goes to the customer.`, id).catch(() => {});
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/** Sales verified their own copy: the TDS goes to the customer. */
app.post('/api/orders/:id/tds/verify', async (c) => {
  const id = c.req.param('id');
  if (!salesCap(c)) return c.json({ error: 'forbidden', message: 'Only Sales sends the TDS & BOM to the customer' }, 403);
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  if (order.tds_state !== 'sales') {
    return c.json({ error: 'tds_wrong_state', message: `The TDS & BOM is ${TDS_HUMAN[order.tds_state] || 'not with Sales'} - submit it first` }, 409);
  }
  const u: User = c.get('user');
  const at = nowISO();
  const revision = Number(order.tds_revision) || 1;
  const entry: TdsEntry = { at, by: u.sub, by_name: u.name || u.email || null, action: 'verify', revision };
  await c.env.DB
    .prepare(`UPDATE orders SET tds_state = 'customer', tds_at = ?, tds_by = ?, tds_history = ? WHERE id = ?`)
    .bind(at, u.sub, tdsHistory(order.tds_history, entry), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tds_verify',
    `TDS & BOM verified by sales and sent to the customer (revision ${revision})`);
  if (order.tds_sub) {
    const designer = await getUser(c.env.DB, order.tds_sub);
    const settings = await getSettings(c.env.DB);
    if (designer && designer.active && !mailSilent(settings, designer)) {
      await notifyUser(c, designer, 'Your TDS & BOM is with the customer',
        `${id} - ${order.customer || 'customer'} · sales checked it and sent it on. The answer comes back as pass or changes.`, id).catch(() => {});
    }
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/** The customer passed it: MF & Design may begin, with the same designer. */
app.post('/api/orders/:id/tds/pass', async (c) => {
  const id = c.req.param('id');
  if (!salesCap(c)) return c.json({ error: 'forbidden', message: 'Only Sales records the customer’s verdict' }, 403);
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  if (order.tds_state !== 'customer') {
    return c.json({ error: 'tds_wrong_state', message: `The TDS & BOM is ${TDS_HUMAN[order.tds_state] || 'not with the customer'} - it can only be passed from there` }, 409);
  }
  const u: User = c.get('user');
  const at = nowISO();
  const revision = Number(order.tds_revision) || 1;
  const entry: TdsEntry = { at, by: u.sub, by_name: u.name || u.email || null, action: 'pass', revision };
  await c.env.DB
    .prepare(`UPDATE orders SET tds_state = 'passed', tds_at = ?, tds_by = ?, tds_history = ? WHERE id = ?`)
    .bind(at, u.sub, tdsHistory(order.tds_history, entry), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tds_pass',
    `Customer passed the TDS & BOM (revision ${revision}) - MF & Design begins`);
  if (order.tds_sub) {
    const designer = await getUser(c.env.DB, order.tds_sub);
    const settings = await getSettings(c.env.DB);
    if (designer && designer.active && !mailSilent(settings, designer)) {
      await notifyUser(c, designer, 'Customer passed - start the drawing',
        `${id} - ${order.customer || 'customer'} · TDS & BOM is approved. MF & Design is yours from here.`, id).catch(() => {});
    }
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * Need changes - from Sales or from the customer - with the days it will take.
 *
 * The days are the point: the system asks, the answer is added to the plan
 * beside hold_days, and every future date on the order moves by them. Revision
 * counts the loop the customer asked for (1, 2, 3, 4...) so the row says which
 * round of the argument the shop is on.
 */
app.post('/api/orders/:id/tds/changes', async (c) => {
  const id = c.req.param('id');
  if (!salesCap(c)) return c.json({ error: 'forbidden', message: 'Only Sales marks need-changes on a TDS & BOM' }, 403);
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  if (order.tds_state !== 'sales' && order.tds_state !== 'customer') {
    return c.json({ error: 'tds_wrong_state', message: `Changes are marked while the TDS & BOM is with Sales or the customer - it is ${TDS_HUMAN[order.tds_state] || 'not started'}` }, 409);
  }
  const body = await jsonBody(c);
  const note = str(body.note, 1200);
  if (!note || note.trim().length < 3) {
    return c.json({ error: 'note_required', message: 'Write what needs to change - that note is all the designer gets.' }, 400);
  }
  const days = Math.trunc(Number(body.days));
  if (!Number.isFinite(days) || days < 0 || days > 60) {
    return c.json({ error: 'bad_days', message: 'How many working days will the redo take? (0 to 60)' }, 400);
  }
  const u: User = c.get('user');
  const at = nowISO();
  const revision = (Number(order.tds_revision) || 1) + 1;
  const totalDays = (Number(order.tds_days) || 0) + days;
  const entry: TdsEntry = { at, by: u.sub, by_name: u.name || u.email || null, action: 'changes', note: note.trim(), days, revision };
  await c.env.DB
    .prepare(`UPDATE orders SET tds_state = 'changes', tds_revision = ?, tds_note = ?, tds_days = ?,
      tds_at = ?, tds_by = ?, tds_history = ? WHERE id = ?`)
    .bind(revision, note.trim(), totalDays, at, u.sub, tdsHistory(order.tds_history, entry), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tds_changes',
    `TDS & BOM revision ${revision} needed: ${note.trim()} (+${days} working day${days === 1 ? '' : 's'} in the plan)`);
  // The designer hears the note and the days together - the note is the work,
  // the days are what the shop has already promised away.
  const targets = new Set<string>();
  if (order.tds_sub) targets.add(order.tds_sub);
  for (const p of readAssignees(await c.env.DB
    .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
    .bind(id, 'des').first<any>())) targets.add(p.sub);
  const settings = await getSettings(c.env.DB);
  for (const t of targets) {
    if (t === u.sub) continue;
    const person = await getUser(c.env.DB, t);
    if (!person || !person.active || mailSilent(settings, person)) continue;
    await notifyUser(c, person, `TDS & BOM needs changes - revision ${revision}`,
      `${id} - ${note.trim().slice(0, 200)}${days ? ` (+${days} working day${days === 1 ? '' : 's'} added to the plan)` : ''}`, id).catch(() => {});
  }
  return c.json({ ok: true, ...await receipt(c) });
});


/** Production's answer on a late change: pause for it, or continue. */
app.post('/api/orders/:id/late-change/decision', async (c) => {
  const id = c.req.param('id');
  const u: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  if (!full && !caps.ps) return c.json({ error: 'forbidden', message: 'Only Production decides this' }, 403);
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  let current: any = null;
  try { current = order.late_change ? JSON.parse(order.late_change) : null; } catch { /* legacy row */ }
  if (!current || current.state !== 'pending') {
    return c.json({ error: 'nothing_to_decide', message: 'There is no late design change waiting on Production' }, 409);
  }
  const body = await jsonBody(c);
  const decision = body.decision === 'accept' || body.decision === 'reject' ? body.decision : null;
  if (!decision) return c.json({ error: 'bad_request', message: 'Choose pause (accept) or continue (reject)' }, 400);
  const note = str(body.note, 600);
  const at = nowISO();
  const decided = {
    ...current, state: 'decided', decision,
    decision_note: note ? note.trim() : null,
    decided_by: u.sub, decided_by_name: u.name || u.email || null, decided_at: at,
  };
  await c.env.DB.prepare('UPDATE orders SET late_change = ? WHERE id = ?')
    .bind(JSON.stringify(decided), id).run();
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'late_change_decision',
    `Production ${decision === 'accept' ? 'will pause for the change' : 'continues and applies the change ahead'}: ${note ? note.trim() : 'no note'}`);
  // The person who asked hears the answer - that is what makes it a decision
  // and not a note in a log.
  if (current.by) {
    const asker = await getUser(c.env.DB, current.by);
    const settings = await getSettings(c.env.DB);
    if (asker && asker.active && !mailSilent(settings, asker)) {
      await notifyUser(c, asker, `Late change ${decision === 'accept' ? 'accepted - Production will pause' : 'declined - Production continues'}`,
        `${id} - ${u.name || u.email || 'Production'}: ${note ? note.trim().slice(0, 200) : decision === 'accept' ? 'stop for the change and redo what it touches' : 'the current build stands; the change applies ahead'}`, id).catch(() => {});
    }
  }
  return c.json({ ok: true, ...await receipt(c) });
});

/**
 * What changed on a profile, for the card itself.
 *
 * The edits were already audited (Activity has them); this is the same record
 * where a person looks at their own card - who changed what, and when - so a
 * name that looks wrong has a history instead of an argument.
 */
app.get('/api/users/:sub/changes', async (c) => {
  const sub = c.req.param('sub');
  const u: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  const full = u.role === 'owner' || u.role === 'admin' || u.role === 'manager';
  if (u.sub !== sub && !full && !caps.users) return c.json({ error: 'forbidden' }, 403);
  const { results } = await c.env.DB
    .prepare(`SELECT id, at, actor_sub, actor_name, action, detail FROM events
      WHERE entity = 'user' AND entity_id = ? AND action IN ('profile', 'update')
      ORDER BY id DESC LIMIT 20`)
    .bind(sub).all<any>();
  return c.json({ changes: results || [] });
});

/**
 * The account that owns an order for final-approval purposes.
 *
 * The recorded owner first, then the owner of the lead that became this order,
 * then the typed sales-owner name when it resolves to exactly one active
 * account, then the person who entered the order. This mirrors how the rest
 * of the workspace attributes an order, so the approver and the dashboard
 * never disagree about whose order it is.
 */
async function finalApprovalOwnerSub(db: D1Database, order: any): Promise<string | null> {
  const activeSub = async (sub: unknown): Promise<string | null> => {
    const s = String(sub || '').trim();
    if (!s) return null;
    const u = await getUser(db, s);
    return u && u.active ? s : null;
  };
  let sub = await activeSub(order?.owner_sub);
  if (sub) return sub;
  const lead = await db.prepare('SELECT owner_sub FROM leads WHERE order_id = ? ORDER BY updated_at DESC LIMIT 1')
    .bind(String(order?.id || '')).first<any>();
  sub = await activeSub(lead?.owner_sub);
  if (sub) return sub;
  const typed = String(order?.sales_owner || '').trim();
  if (typed) {
    const people = await db.prepare('SELECT sub, name, email FROM users WHERE active = 1').all<any>();
    sub = attributor(((people && people.results) || []) as any).subFor(typed);
    if (sub) return sub;
  }
  return activeSub(order?.created_by);
}

// Final sign-off once every department is finished: the order's own sales
// owner gives it, or an account holding the approve right (Owner/Admin by
// default) steps in. Another salesperson cannot sign off somebody else's order.
app.post('/api/orders/:id/approval', async (c) => {
  const me: User = c.get('user');
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
  if (!order) return c.json({ error: 'not_found' }, 404);
  const caps: Record<string, boolean> = c.get('caps') || {};
  const ownerSub = await finalApprovalOwnerSub(c.env.DB, order);
  const isSalesOwner = !!ownerSub && ownerSub === me.sub;
  if (!isSalesOwner && !caps.approve) {
    return c.json({
      error: 'forbidden',
      message: ownerSub
        ? 'Only the sales owner of this order can give final approval'
        : 'This order has no sales owner yet; final approval needs the sales owner or an approve right',
    }, 403);
  }
  const body = await jsonBody(c);
  const approve = body.decision !== 'reset';
  const stageRows = (await c.env.DB
    .prepare('SELECT stage, actual_date FROM order_stages WHERE order_id = ?')
    .bind(id)
    .all<any>()).results || [];
  const complete = orderIsClosedOrComplete(order, stageRows);
  // The first final approval is the intended last step after all work is done.
  // Once given, neither a second sign-off nor a reset may rewrite that record.
  if (orderStatusStopsWorkflow(order) || (complete && (!approve || order.approval === 'approved'))) {
    return rejectClosedOrderAction(c);
  }

  if (approve) {
    const done = new Set(stageRows.filter((row) => row.actual_date).map((row) => row.stage));
    // 'ps' is a start marker, not a finishing one: an old order can legitimately
    // jump from Production started straight to Production done, so it is not
    // required for sign-off. Everything else is.
    const REQUIRED: StageKey[] = ['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'];
    const missing = REQUIRED.map((k) => STAGE_META.find((m) => m.key === k)!).filter((m) => !done.has(m.key));
    if (missing.length) {
      return c.json({ error: 'stages_open', message: `Still open: ${missing.map((m) => m.label).join(', ')}` }, 400);
    }
  }

  await setOrderApproval(c.env.DB, id, approve ? 'approved' : 'pending', me.sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, approve ? 'approved' : 'approval_reset',
    approve ? 'Final approval given' : 'Final approval reopened');
  return c.json({ ok: true, ...await receipt(c) });
});


// ---------------------------------------------------------------- bill of material
/**
 * The sheets the design floor keeps.
 *
 * A configuration is a template, not an order: `2PX4_15` is sold again and again
 * with a different table count. Reading them is open to anybody who may see the
 * order book - it is the shop's own product list - and writing them is the
 * Design power, because the sheet is a drawing by another name.
 */
app.get('/api/bom', async (c) => {
  const [configs, lines] = await Promise.all([listBomConfigs(c.env.DB), listBomLines(c.env.DB)]);
  return c.json({
    ok: true,
    configs: configs.map((cfg) => ({ ...cfg, lines: (lines[cfg.id] || []).map(bomLineOut) })),
  });
});

/**
 * Save a configuration from a pasted sheet.
 *
 * The sheet is the design floor's own Excel, pasted as it is: fourteen rows typed
 * into a form is how a feature like this gets abandoned in a week. Each row is
 * answered on its own - a row that cannot be read comes back with the reason and
 * the rest are saved - and the totals are recomputed here rather than trusted,
 * because a pasted sheet is where last month's formula survives beside this
 * month's number.
 */
app.post('/api/bom/configs', async (c) => {
  const denied = guard(c, 'des');
  if (denied) return denied;
  const body = await jsonBody(c);
  const code = str(body.code, 40);
  if (!code) return c.json({ error: 'code_required', message: 'Give the configuration a name - 2PX4_15' }, 400);
  const parsed = parseBomSheet(str(body.sheet, 40000) || '');
  const good = parsed.filter((p) => p.ok) as { ok: true; line: BomLine; claimedKg: number | null }[];
  if (!good.length) {
    return c.json({
      error: 'no_lines',
      message: 'No row could be read - paste the sheet with a component and a quantity on each line',
      problems: parsed.filter((p) => !p.ok).slice(0, 8),
    }, 400);
  }
  const lines = good.map((p, i) => ({ ...p.line, sort: i })) as any[];
  const me: User = c.get('user');
  const id = str(body.id, 40) || `cfg-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  await saveBomConfig(c.env.DB, {
    id, code,
    name: str(body.name, 120),
    angle: num(body.angle),
    walkway: body.walkway ? 1 : 0,
    module_wp: num(body.module_wp),
    notes: str(body.notes, 500),
  }, lines, me.sub);
  const totals = bomTotals(lines as BomLine[], {
    tables: num(body.tables) || 1,
    modules: num(body.modules) || 0,
    moduleWp: num(body.module_wp) || 0,
  });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'bom', id, 'save',
    `${code} saved: ${lines.length} parts, ${totals.weightKg} kg, ${totals.kwp || '-'} kWp`);
  return c.json({
    ok: true,
    id,
    saved: lines.length,
    problems: parsed.filter((p) => !p.ok).slice(0, 8),
    totals,
    ...await receipt(c),
  });
});

/** Put a configuration on an open order, as a copy the order keeps for good. */
app.post('/api/orders/:id/bom', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;
  const body = await jsonBody(c);
  const cfgId = str(body.config_id, 60);
  if (!cfgId) return c.json({ error: 'config_required' }, 400);
  const cfg = await c.env.DB.prepare('SELECT * FROM bom_configs WHERE id = ?').bind(cfgId).first<any>();
  if (!cfg) return c.json({ error: 'config_not_found' }, 404);
  const lines = await listBomLines(c.env.DB);
  const sheet = lines[cfgId] || [];
  if (!sheet.length) return c.json({ error: 'empty_config', message: 'That configuration has no parts' }, 400);
  const me: User = c.get('user');
  await applyBomConfig(c.env.DB, id, sheet as any, cfg.code, me.sub);
  const totals = bomTotals(sheet as BomLine[], {
    tables: num(body.tables) || 1,
    modules: num(body.modules) || 0,
    moduleWp: num(cfg.module_wp) || 0,
  });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'bom',
    `${cfg.code} put on ${id}: ${totals.weightKg} kg`);
  return c.json({ ok: true, config_code: cfg.code, totals, ...await receipt(c) });
});

/** A sheet typed straight onto an order, for the one-off no template covers. */
app.post('/api/orders/:id/bom/paste', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const { response } = await workflowOrderForAction(c, id);
  if (response) return response;
  const body = await jsonBody(c);
  const parsed = parseBomSheet(str(body.sheet, 40000) || '');
  const good = parsed.filter((p) => p.ok) as { ok: true; line: BomLine; claimedKg: number | null }[];
  if (!good.length) {
    return c.json({ error: 'no_lines', message: 'No row could be read from that sheet',
      problems: parsed.filter((p) => !p.ok).slice(0, 8) }, 400);
  }
  const me: User = c.get('user');
  const lines = good.map((p, i) => ({ ...p.line, sort: i })) as any[];
  await applyBomConfig(c.env.DB, id, lines, null, me.sub);
  const totals = bomTotals(lines as BomLine[], {
    tables: num(body.tables) || 1,
    modules: num(body.modules) || 0,
    moduleWp: num(body.module_wp) || 0,
  });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'bom',
    `BOM typed on ${id}: ${lines.length} parts, ${totals.weightKg} kg`);
  return c.json({ ok: true, saved: lines.length, totals,
    problems: parsed.filter((p) => !p.ok).slice(0, 8), ...await receipt(c) });
});

/** The order's sheet, with what it weighs and what it is worth. */
app.get('/api/orders/:id/bom', async (c) => {
  const id = c.req.param('id');
  const lines = await orderBomOf(c.env.DB, id);
  const body = c.req.query();
  const totals = bomTotals(lines as BomLine[], {
    tables: Number(body.tables) || 1,
    modules: Number(body.modules) || 0,
    moduleWp: Number(body.module_wp) || 0,
  });
  const quote = bomQuote(totals, {
    basis: body.basis === 'kwp' ? 'kwp' : 'kg',
    rate: Number(body.rate) || 0,
    ohpPct: Number(body.ohp) || 0,
    gstPct: Number(body.gst) ?? 18,
  });
  return c.json({ ok: true, lines: lines.map(bomLineOut), totals, quote });
});

/** Take the sheet off an order. The order keeps working without one. */
app.delete('/api/orders/:id/bom', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const { response } = await workflowOrderForAction(c, id);
  if (response) return response;
  const me: User = c.get('user');
  await clearOrderBom(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'bom', `BOM cleared from ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});

// ---------------------------------------------------------------- the paper before the order
}

export function registerOrderPayRoutes(app: Hono<Ctx>) {
/**
 * The terms on this order, and every rupee against them.
 *
 * The arithmetic is `src/pay.ts`, not a second copy on the screen: the drawer,
 * an invoice and this route all have to divide the same contract the same way,
 * and the one place that does it is the one place it can be wrong.
 */
app.get('/api/orders/:id/pay', async (c) => {
  const id = c.req.param('id');
  const raw = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
  const row = raw ? scrubOrderDates(raw) : null;
  if (!row) return c.json({ error: 'not_found', message: 'No such order' }, 404);
  const payments = await paymentsOf(c.env.DB, id);
  const out = paymentView(row, payments);
  // The reference and the note are read here rather than carried in the
  // snapshot: the card is the only screen that shows them.
  return c.json({
    ok: true,
    ...out,
    rows: payments.map((r) => ({
      id: r.id, kind: r.kind, amount: r.amount, paid_on: r.paid_on, ref: r.ref, note: r.note,
    })),
  });
});

/** The three shares. Anybody who may price the order may set how it is paid for. */
app.put('/api/orders/:id/pay/terms', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const me: User = c.get('user');
  const body = await c.req.json().catch(() => ({} as any));
  const terms = payTerm((body as any).terms || body);
  await c.env.DB.prepare(
    `UPDATE orders SET pay_advance = ?, pay_before_dispatch = ?, pay_after_delivery = ?,
       updated_at = ?, updated_by = ? WHERE id = ?`,
  ).bind(terms.advance, terms.before_dispatch, terms.after_delivery, nowISO(), me.sub, id).run();
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'pay-terms',
    `Payment terms on ${id}: ${payPctLabel(terms.advance)}/${payPctLabel(terms.before_dispatch)}/${payPctLabel(terms.after_delivery)}`);
  return c.json({ ok: true, terms, whole: payWhole(terms) });
});

/** One payment landing. */
app.post('/api/orders/:id/payments', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const me: User = c.get('user');
  const body = await c.req.json().catch(() => ({} as any));
  const amount = Math.round((Number((body as any).amount) || 0) * 100) / 100;
  if (!(amount > 0)) {
    return c.json({ error: 'bad_request', message: 'A payment has to be an amount above zero' }, 400);
  }
  // The order has to exist. Without this an amount against a mistyped id is
  // accepted, counted in nobody's contract and impossible to find again - money
  // in the table that belongs to no order is worse than a refused click.
  const exists = await c.env.DB.prepare('SELECT 1 AS one FROM orders WHERE id = ?').bind(id).first<any>();
  if (!exists) return c.json({ error: 'not_found', message: 'No such order' }, 404);
  const made = await addPayment(c.env.DB, id, body, me.sub);
  if (!made) return c.json({ error: 'bad_request', message: 'The payment could not be recorded' }, 400);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'payment',
    `${inr(amount)} received against ${id}`);
  return c.json({ ok: true, id: made, ...await receipt(c) });
});

/** A payment filed twice, or against the wrong order. */
app.delete('/api/orders/:id/payments/:payId', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const id = c.req.param('id');
  const payId = c.req.param('payId');
  const me: User = c.get('user');
  const gone = await deletePayment(c.env.DB, id, payId);
  if (!gone) return c.json({ error: 'not_found', message: 'No such payment on this order' }, 404);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'payment', `A payment removed from ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});


/** Put the manifest on a dispatch, or read it back. */
app.get('/api/dispatches/:id/lines', async (c) => {
  const lines = await dispatchLinesOf(c.env.DB, c.req.param('id'));
  return c.json({ ok: true, lines: lines.map(shipLineOut), pieces: shipPieces(lines as any) });
});

app.put('/api/dispatches/:id/lines', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT id, order_id FROM dispatches WHERE id = ?').bind(id).first<any>();
  if (!row) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  const raw = Array.isArray(body.lines) ? body.lines.slice(0, 200) : [];
  const lines = raw
    .filter((l: any) => l && String(l.component || '').trim())
    .map((l: any, i: number) => ({
      line_no: i + 1,
      part_code: str(l.part_code, 40),
      component: str(l.component, 200) || 'Part',
      section: str(l.section, 120),
      finish: str(l.finish, 20),
      length_m: num(l.length_m),
      qty: num(l.qty) ?? 0,
      unit: str(l.unit, 12) || 'Nos',
      remark: str(l.remark, 200),
    }));
  const me: User = c.get('user');
  await saveDispatchLines(c.env.DB, id, lines as any);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dispatch', id, 'lines',
    `${lines.length} line(s) on ${id}`);
  return c.json({ ok: true, lines: lines.map(shipLineOut), pieces: shipPieces(lines as any), ...await receipt(c) });
});

/** Proof of delivery. The signature the shop could not produce before. */
app.post('/api/dispatches/:id/pod', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT id, adate FROM dispatches WHERE id = ?').bind(id).first<any>();
  if (!row) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  // A signature with no date is not a delivery: it is a note. The date defaults
  // to today only when a signature is actually named.
  const by = str(body.pod_by, 120);
  const on = str(body.pod_date, 20) || (body.clear ? null : (by ? todayISO() : null));
  if (!body.clear && !on) {
    return c.json({ error: 'pod_date_required', message: 'When did it reach them?' }, 400);
  }
  await setPod(c.env.DB, id, {
    pod_no: str(body.pod_no, 60),
    pod_date: on,
    pod_by: by,
    pod_note: str(body.pod_note, 400),
  });
  const me: User = c.get('user');
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dispatch', id, on ? 'pod' : 'pod_clear',
    on ? `Delivery signed by ${by || 'the customer'} on ${on}` : `Delivery signature removed from ${id}`);
  return c.json({ ok: true, pod: { pod_no: str(body.pod_no, 60), pod_date: on, pod_by: by }, ...await receipt(c) });
});

/** The order's balance, item by item. */
app.get('/api/orders/:id/ship', async (c) => {
  const id = c.req.param('id');
  const { balance, tables } = await orderBalance(c.env.DB, id);
  const dispatches = await c.env.DB
    .prepare('SELECT id, qty, adate, pdate, vehicle, pod_date, pod_by, pod_no FROM dispatches WHERE order_id = ? ORDER BY id')
    .bind(id).all<any>();
  const today = todayISO();
  return c.json({
    ok: true,
    tables,
    balance,
    complete: shipComplete(balance),
    dispatches: (dispatches.results || []).map((d) => ({
      ...d,
      delivery: deliveryState(d, today),
    })),
  });
});
}

export function registerOrderTailRoutes(app: Hono<Ctx>) {
app.get('/api/orders/:id/notes', async (c) => {
  const id = c.req.param('id');
  return c.json({ notes: await orderConversation(c.env.DB, id) });
});

app.post('/api/orders/:id/notes', async (c) => {
  const denied = guardWrite(c);
  if (denied) return denied;
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT id, customer FROM orders WHERE id = ?').bind(id).first<any>();
  if (!order) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  const text = str(body.body, 4000);
  if (!text) return c.json({ error: 'bad_request', message: 'Write something first' }, 400);
  const u: User = c.get('user');
  // A verdict is one of three words and nothing else. Anything else is treated
  // as "no verdict" rather than an error: the entry still gets saved, and a
  // typo in a client must not lose what somebody wrote.
  const verdict = body.verdict === 'pass' || body.verdict === 'fail' || body.verdict === 'review'
    ? body.verdict
    : null;
  const noteId = await addOrderNote(c.env.DB, {
    orderId: id,
    body: text,
    kind: body.kind === 'update' ? 'update' : 'note',
    verdict,
    authorSub: u.sub,
    authorName: u.name || u.email || 'Someone',
  });
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'note', `Note added to ${order.customer || id}`);
  await announceNoteMentions(c, { orderId: id, customer: order.customer, noteId, text, author: u });
  return c.json({ ok: true, id: noteId, notes: await orderConversation(c.env.DB, id), ...await receipt(c) });
});

app.delete('/api/orders/:id/notes/:noteId', async (c) => {
  const denied = guardWrite(c);
  if (denied) return denied;
  const id = c.req.param('id');
  const noteId = c.req.param('noteId');
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const note = await c.env.DB
    .prepare('SELECT author_sub FROM order_notes WHERE id = ? AND order_id = ?')
    .bind(noteId, id)
    .first<{ author_sub: string | null }>();
  if (!note) return c.json({ error: 'not_found' }, 404);
  if (note.author_sub !== u.sub && !caps.delete) {
    return c.json({ error: 'forbidden', message: 'Only the author or an admin can delete this note' }, 403);
  }
  await deleteOrderNote(c.env.DB, noteId, id);
  // A deleted note must not leave a "you were mentioned" bell row pointing at
  // words that no longer exist. due_on is the note id for mention alerts only.
  await c.env.DB
    .prepare("DELETE FROM alerts WHERE order_id = ? AND kind = 'mention' AND due_on = ?")
    .bind(id, noteId)
    .run()
    .catch(() => {});
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'note_delete',
    `${u.name || 'Someone'} deleted a note on ${id}`);
  // Not just the trail: the row is gone, so every other open tab has to be told
  // as well. Without the receipt this screen was the only one that knew.
  return c.json({ ok: true, notes: await orderConversation(c.env.DB, id), ...await receipt(c) });
});


app.get('/api/orders/:id/qc', async (c) => {
  const me: User = c.get('user');
  const caps = (c.get('caps') || {}) as Record<string, boolean>;
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
  if (!order) return c.json({ error: 'not_found' }, 404);
  const files = (await listAttachments(c.env.DB, { orderId: id })).filter((f: any) => f.kind === 'qc');
  return c.json({
    items: await listQcChecks(c.env.DB, id),
    // One note for the whole inspection. It rides with the order, so the card
    // and the printed dispatch note read the same sentence.
    note: (await c.env.DB.prepare('SELECT qc_note FROM orders WHERE id = ?').bind(id).first<any>())?.qc_note || '',
    photos: await withReviewRights(c.env.DB, files, me, caps),
    can_check: !!caps.qc,
  });
});

app.put('/api/orders/:id/qc', async (c) => {
  const denied = guard(c, 'qc');
  if (denied) return denied;
  const id = c.req.param('id');
  const { order, response } = await workflowOrderForAction(c, id);
  if (response) return response;

  const body = await jsonBody(c);
  const raw = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
  const items: { item: string; result: string; note: string | null; label: string | null }[] = [];
  for (const it of raw) {
    const key = str(it && it.item, 40);
    const result = String((it && it.result) || '');
    // The key is what the sheet is stored under, so it is constrained rather
    // than trusted: a client that sends "Weld size" gets a stored key that can
    // never match the checklist and silently loses the line.
    if (!key || !/^[a-z0-9_]{1,40}$/i.test(key)) continue;
    if (!QC_RESULTS.includes(result)) continue;
    // A line the shop added itself carries its own words. They are kept as
    // text and only as text - the key is still short and machine-safe, so a
    // sentence typed into the label can never become a stored item name.
    const label = str(it && it.label, 80);
    // The old third verdict, written down once so the column never holds two
    // spellings of the same state.
    items.push({
      item: key,
      result: result === 'na' ? 'review' : result,
      note: str(it.note, 300),
      label: label || null,
    });
  }

  const u: User = c.get('user');
  const sheetNote = body.note === undefined ? undefined : str(body.note, 500);
  if (sheetNote !== undefined) {
    await c.env.DB.prepare('UPDATE orders SET qc_note = ? WHERE id = ?').bind(sheetNote, id).run();
  }
  const rows = await saveQcChecks(c.env.DB, id, items, { sub: u.sub, name: u.name || u.email });
  const fails = rows.filter((r) => r.result === 'fail').length;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'qc',
    `QC inspection on ${order.customer || id}: ${rows.length} line(s)${fails ? `, ${fails} failed` : ''}`);
  // The note comes back with the write as well as the read: the card shows what
  // the server stored, not what the browser hoped it stored.
  const kept = (await c.env.DB.prepare('SELECT qc_note FROM orders WHERE id = ?').bind(id).first<any>())?.qc_note || '';
  return c.json({ ok: true, items: rows, note: kept, ...await receipt(c) });
});

app.put('/api/orders/:id/tags', async (c) => {
  const denied = guardWrite(c);
  if (denied) return denied;
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
  if (!order) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  const tags = Array.isArray(body.tags) ? body.tags : [];
  const u: User = c.get('user');
  const clean = await setOrderTags(c.env.DB, id, tags, u.sub);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'tags',
    clean.length ? `${u.name || 'Someone'} tagged it ${clean.join(', ')}` : `${u.name || 'Someone'} cleared the tags on ${id}`);
  return c.json({ ok: true, tags: clean, ...await receipt(c) });
});

// ---------------------------------------------------------------- bulk actions
app.post('/api/orders/bulk', async (c) => {
  const body = await jsonBody(c);
  const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 200) : [];
  const action = String(body.action || '');
  if (!ids.length) return c.json({ error: 'bad_request', message: 'Pick at least one order' }, 400);
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const marks = ids.map(() => '?').join(', ');
  let changed = 0;

  if (action === 'status') {
    const denied = guard(c, 'order');
    if (denied) return denied;
    const status = String(body.value || '');
    if (!['open', 'closed', 'cancelled'].includes(status)) return c.json({ error: 'bad_value' }, 400);
    const selected = await c.env.DB.prepare(`SELECT status FROM orders WHERE id IN (${marks})`).bind(...ids).all<any>();
    if ((selected.results || []).some((row) => orderStatusStopsWorkflow(row)
      && String(row.status || '').trim().toLowerCase() !== status)) return rejectClosedOrderAction(c);
    const res = await c.env.DB
      .prepare(`UPDATE orders SET status = ?, updated_at = ?, updated_by = ? WHERE id IN (${marks})`)
      .bind(status, nowISO(), u.sub, ...ids)
      .run();
    changed = Number((res as any)?.meta?.changes ?? 0);
  } else if (action === 'priority') {
    const denied = guard(c, 'order');
    if (denied) return denied;
    const priority = str(body.value, 20) || 'Medium';
    if (!['Low', 'Medium', 'High', 'Urgent'].includes(priority)) return c.json({ error: 'bad_value' }, 400);
    const res = await c.env.DB
      .prepare(`UPDATE orders SET priority = ?, updated_at = ?, updated_by = ? WHERE id IN (${marks})`)
      .bind(priority, nowISO(), u.sub, ...ids)
      .run();
    changed = Number((res as any)?.meta?.changes ?? 0);
  } else if (action === 'tag') {
    const denied = guardWrite(c);
    if (denied) return denied;
    const tag = String(body.value || '').trim().toLowerCase().slice(0, 24);
    if (!tag) return c.json({ error: 'bad_value' }, 400);
    for (const id of ids) {
      await c.env.DB
        .prepare('INSERT OR IGNORE INTO order_tags (order_id, tag, added_by, added_at) VALUES (?, ?, ?, ?)')
        .bind(id, tag, u.sub, nowISO())
        .run();
      changed++;
    }
  } else if (action === 'untag') {
    const denied = guardWrite(c);
    if (denied) return denied;
    const tag = String(body.value || '').trim().toLowerCase();
    const res = await c.env.DB
      .prepare(`DELETE FROM order_tags WHERE tag = ? AND order_id IN (${marks})`)
      .bind(tag, ...ids)
      .run();
    changed = Number((res as any)?.meta?.changes ?? 0);
  } else if (action === 'assign') {
    // A morning's drawings, one request: the Design TL ticks ten rows and picks
    // a name. Same permission as the single-door assign, so the bulk path cannot
    // become a way round the floor rule the picker obeys.
    const stage = String(body.stage || 'des') as StageKey;
    if (!(STAGES as readonly string[]).includes(stage)) return c.json({ error: 'bad_stage' }, 400);
    const fullRole = ['owner', 'admin', 'manager'].includes(u.role);
    const canDelegate = stage === 'des'
      ? designDelegationGrant(u, caps) || (fullRole && (caps.des || caps.das))
      : floorAssignmentGrant(u, stage, caps) || (fullRole && !!caps[stage]);
    if (!canDelegate && !caps[stage]) {
      return c.json({ error: 'forbidden', message: stage === 'des'
        ? 'You cannot assign Design work to somebody else'
        : 'You cannot assign this work to somebody else' }, 403);
    }
    const sub = str(body.sub, 60);
    const target = sub ? await getUser(c.env.DB, sub) : null;
    if (!target || !target.active) return c.json({ error: 'bad_user', message: 'Pick an active account' }, 400);
    if (!caps.assign_control && !isEligibleStageAssignee(target, stage)) {
      return c.json({ error: 'wrong_dept', message: 'Pick an active team member from this stage’s department' }, 400);
    }
    const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
    const who = { sub: target.sub, name: target.name || target.email || null };
    if ((await closedWorkflowOrderIds(c.env.DB, ids)).size) return rejectClosedOrderAction(c);
    // Check every selected order before changing any of them. Ordinary stage
    // members may bulk-move the work already on their own desk, but one foreign
    // or unclaimed row must not turn the same request into a partial write.
    const work: Array<{ id: string; before: StageAssignee[] }> = [];
    for (const id of [...new Set(ids)]) {
      const exists = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
      if (!exists) continue;
      const row = await c.env.DB
        .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
        .bind(id, stage)
        .first<any>();
      const before = readAssignees(row);
      if (!mayAssignStage(u, stage, caps, before, [who.sub])) {
        return c.json({ error: 'forbidden', message: stage === 'des'
          ? 'You cannot assign Design work to somebody else'
          : 'You cannot assign this work to somebody else' }, 403);
      }
      work.push({ id, before });
    }
    for (const { id, before } of work) {
      if (before.length === 1 && before[0].sub === who.sub) continue;
      await assignStage(c.env.DB, id, stage, [who], u.sub);
      await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', id, 'assign', `${label}: ${who.name || who.sub}`);
      changed++;
    }
    // One bell for ten drawings, not ten bells: it is one decision.
    if (changed) {
      await notifyUser(c, target, changed === 1 ? `${label} is on you` : `${changed} drawings are on you`,
        `${label}: ${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ` and ${ids.length - 4} more` : ''}. Open ARS for the planned dates.`, ids[0]).catch(() => {});
    }
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', null, 'bulk',
      `${changed} drawing(s) given to ${who.name || who.sub}`);
    return c.json({ ok: true, changed, ...await receipt(c) });
  } else if (action === 'delete') {
    if (!caps.delete) return c.json({ error: 'forbidden', message: 'You cannot delete orders' }, 403);
    for (const id of ids) {
      await deleteOrder(c.env.DB, id);
      changed++;
    }
  } else {
    return c.json({ error: 'bad_action' }, 400);
  }

  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', null, 'bulk',
    `${changed} order(s): ${action}${body.value ? ' = ' + String(body.value).slice(0, 30) : ''}`);
  return c.json({ ok: true, changed, ...await receipt(c) });
});


/** Build a document by its kind: the one place that knows what each kind means. */
function buildAnyDoc(db: D1Database, kind: string, id: string) {
  if (kind === 'order') return buildOrderDoc(db, id);
  if (kind === 'customer') return buildOrderDoc(db, id, { customer: true });
  if (kind === 'quote') return buildQuoteDoc(db, id);
  return buildInvoice(db, id);
}

function docIdOf(kind: string, paramId: string): string {
  // `challan` is the same record as `invoice` - the difference is whether the
  // order carries a rate, which is decided when the sheet is drawn, not by the
  // URL. Normalising here keeps a link that said "challan" working after the
  // rate is entered.
  return kind === 'order' ? paramId : paramId;
}
}

