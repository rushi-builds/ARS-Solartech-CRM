/**
 * Document routes: quotes (list/read/create/sent/PO/convert/status)
 * and the attachments + printable-document block (read, edits,
 * pdf, share link, send, sends log).
 *
 * Extracted from worker.ts (routes slice R5). Each register
 * function is called from worker.ts at exactly the position its
 * handlers used to occupy, so global route registration order is
 * unchanged. Handlers are verbatim.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import {
  handoffAlert, nextDeptForOrder, openSalesHandover, tickDrawingApproval, withReviewRights, workflowOrderForAction,
} from './assign';
import { sha256, verifyPassword } from './auth';
import { siteOrigin } from './cron';
import {
  allQuoteLines, can, createSavedView, deleteAttachment, deleteQuote, deleteSavedView, departmentsOf, findUserByEmail, fyPrefix, getAttachment, getLead, getQuote, getSettings, listAttachments, listQuotes, listSavedViews, logEvent, nextId, raiseAlert, readAttachmentChunks, recordWaReceipt, reviewAttachment, saveAttachment, saveAttachmentChunk, saveOrder, saveQuote, setQuoteStatus,
} from './db';
import type { User } from './db';
import {
  DOC_FIELD_LABELS, DOC_KIND_OK, DOC_NUMBERS, buildAnyDoc, buildInvoice, coverHtml, createShare, deliverMail, docIdOf, docStoreKind, getEdits, lastSends, listSends, markSend, recordSend, renderDoc, saveEdits,
} from './docs';
import {
  CHUNK_BYTES, D1_FALLBACK_MAX, D1_FILE_LIMIT, MAX_FILE, archiveNamedFile, inspectFile, safeName, archiveOrderOcRef } from './files';
import { base64Of, bytesOf, driveConfigured, driveRead, driveUpload } from './gdrive';
import { date, nowISO, str } from './helpers';
import { guard, guardWrite, jsonBody } from './http-helpers';
import { addr } from './mail-send';
import { inr } from './money';
import { sameDept, todayISO, validDate } from './plan';
import {
  poCheck, quoteDaysLeft, quoteExpiry, quoteNext, quoteState, quoteToOrderFields, quoteTotals,
} from './quote';
import { receipt } from './receipt';
import { leadAfterQuote, leadMayMove, leadStageLabel, quoteMoveTick, salesDenied } from './sales';
import { registerOrderTailRoutes } from './routes-orders';
import { registerCustomerRoutes, registerStatementRoutes } from './routes-sales';
import { snapshot } from './snapshot';

export function registerQuoteRoutes(app: Hono<Ctx>) {
/**
 * Quotations.
 *
 * Deliberately NOT in the snapshot: quoting history grows without bound, where
 * the order book does not, and a quote is one sheet a person opens rather than a
 * list every screen draws from. The page fetches on open, like Activity does.
 *
 * `guard(c, 'order')` on every route, including the read: a quote carries the
 * shop's rates, which is the most commercially sensitive number it holds.
 */
app.get('/api/quotes', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const rows = await listQuotes(c.env.DB);
  const all = await allQuoteLines(c.env.DB);
  const today = todayISO();
  return c.json({
    ok: true,
    today,
    quotes: rows.map((q) => ({
      ...q,
      lines: (all[q.id] || []).length,
      state: quoteState(q as any, today),
      next: quoteNext(q as any, today),
      daysLeft: quoteDaysLeft(q.sent_on, Number(q.valid_days) || 0, today),
      po: poCheck(q as any),
    })),
  });
});

app.get('/api/quotes/:id', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const found = await getQuote(c.env.DB, c.req.param('id'));
  if (!found) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  const today = todayISO();
  return c.json({
    ok: true,
    today,
    quote: found.quote,
    lines: found.lines,
    totals: quoteTotals(found.lines as any, {
      ohpPct: Number(found.quote.ohp_pct) || 0,
      gstPct: Number(found.quote.gst_pct) || 0,
    }),
    state: quoteState(found.quote as any, today),
    next: quoteNext(found.quote as any, today),
    po: poCheck(found.quote as any),
  });
});

type LeadSync = 'moved' | 'linked' | 'unchanged' | 'no_tick' | 'failed';

/**
 * Move an enquiry because its paper moved. See `leadAfterQuote` for the rule.
 *  - Permission: only for someone who holds the tick the same move needs by hand (`quoteMoveTick`);
 *    anyone else leaves the enquiry alone and is told so.
 *  - Failure: never throws, never fails the quotation or the order that called it. A failure is
 *    written to the event log and handed back as `failed`, so the screen can say so.
 *  - Retry: safe to run again for the same quotation; `leadAfterQuote` makes a second run a no-op.
 */
async function moveLeadForQuote(c: any, leadId: string, event: 'made' | 'ordered', quoteNo: string, orderId?: string): Promise<{ leadSync: LeadSync; leadNo?: string }> {
  const db: D1Database = c.env.DB;
  const me: User = c.get('user');
  try {
    const lead = await getLead(db, leadId);
    if (!lead) return { leadSync: 'unchanged' };
    const plan = leadAfterQuote(lead.stage, event, !!lead.order_id);
    if (!plan.stage && !plan.link) return { leadSync: 'unchanged', leadNo: lead.no };
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (salesDenied(c) || !caps[quoteMoveTick(event)]) return { leadSync: 'no_tick', leadNo: lead.no };
    if (plan.stage && !leadMayMove(lead.stage, plan.stage).ok) return { leadSync: 'unchanged', leadNo: lead.no };
    const to = plan.stage || lead.stage;
    const at = nowISO();
    const guard = 'id = ? AND stage = ? AND order_id IS ? AND updated_at IS ?';
    const guardArgs = [lead.id, lead.stage, lead.order_id, lead.updated_at];
    const touches: D1PreparedStatement[] = [];
    const touch = (kind: string, note: string) => db.prepare(
      `INSERT INTO lead_touches (id, lead_id, at, kind, stage, note, by_sub, by_name, next_on)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL FROM leads WHERE ${guard}`,
    ).bind(`LT-${crypto.randomUUID()}`, lead.id, at, kind, to, note, me.sub, me.name || null, ...guardArgs);
    if (plan.stage) touches.push(touch('stage', event === 'made' ? `Quotation ${quoteNo} made` : `Quotation ${quoteNo} became order ${orderId}`));
    if (plan.link && orderId) touches.push(touch('converted', `Became order ${orderId}`));
    const update = db.prepare(
      `UPDATE leads SET stage = ?, order_id = ?, closed_at = ?, updated_at = ?, updated_by = ? WHERE ${guard}`,
    ).bind(to, plan.link && orderId ? orderId : lead.order_id,
      plan.stage === 'won' ? todayISO() : lead.closed_at, at, me.sub, ...guardArgs);
    // Conditional history and state change commit together; concurrent edits win
    // rather than being overwritten by an old copy of the entire enquiry.
    const result = await db.batch([...touches, update]);
    if (!result[result.length - 1]?.meta?.changes) return { leadSync: 'failed', leadNo: lead.no };
    await logEvent(db, { sub: me.sub, name: me.name }, 'lead', leadId, 'stage',
      `${lead.no}: ${leadStageLabel(lead.stage)} -> ${leadStageLabel(to)} (quotation ${quoteNo})`).catch(() => {});
    return { leadSync: plan.stage ? 'moved' : 'linked', leadNo: lead.no };
  } catch (e) {
    await logEvent(db, { sub: me.sub, name: me.name }, 'lead', leadId, 'sync_failed',
      `Quotation ${quoteNo}: ${String((e as Error)?.message || e).slice(0, 160)}`).catch(() => {});
    return { leadSync: 'failed' };
  }
}
const syncFields = (s: { leadSync: LeadSync; leadNo?: string } | null) => (s ? { leadSync: s.leadSync, leadNo: s.leadNo } : {});

app.post('/api/quotes', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as any));
  // A quotation that became an order is the record of why that order exists, at
  // what rate, on what terms. Rewriting its lines afterwards would leave an order
  // nobody can explain - and the screen hides the Save button, so the only way
  // to reach this is a hand-made request. The server is the guard, not the button.
  if (body && body.id) {
    const before = await getQuote(c.env.DB, String(body.id));
    if (before && before.quote.status === 'converted') {
      return c.json({
        error: 'converted',
        message: `${before.quote.no} is the record of order ${before.quote.order_id || ''} and cannot be rewritten. Write a new quotation instead.`,
        orderId: before.quote.order_id,
      }, 409);
    }
  }
  // A quotation may name the enquiry it was made for; one that does not exist is ignored, not an error.
  if (body && body.lead_id && !(await getLead(c.env.DB, String(body.lead_id)))) delete body.lead_id;
  const saved = await saveQuote(c.env.DB, body || {}, (body && body.lines) || [], me.sub);
  if (!saved) return c.json({ error: 'bad_request', message: 'A quotation needs a customer' }, 400);
  const leadSync = body && body.lead_id && !body.id ? await moveLeadForQuote(c, String(body.lead_id), 'made', saved.no) : null;
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote',
    `Quotation ${saved.no} for ${String((body && body.customer) || '').slice(0, 60)}: ${inr(saved.total)}`);
  return c.json({ ok: true, id: saved.id, no: saved.no, total: saved.total, ...syncFields(leadSync), ...await receipt(c) });
});

/** Mark it sent - which starts the validity clock, because the customer has it now. */
app.post('/api/quotes/:id/sent', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const me: User = c.get('user');
  const id = c.req.param('id');
  const body = await jsonBody(c).catch(() => ({} as any));
  const found = await getQuote(c.env.DB, id);
  if (!found) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  const on = validDate(String((body && body.on) || '')) || todayISO();
  const days = Math.min(365, Math.max(1, Number((body && body.valid_days) || found.quote.valid_days || 30)));
  await c.env.DB.prepare(
    `UPDATE quotes SET status = 'sent', sent_on = ?, valid_days = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
  ).bind(on, days, nowISO(), me.sub, id).run();
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote',
    `${found.quote.no} sent to the customer, valid ${days} days`);
  return c.json({ ok: true, sent_on: on, valid_days: days, expires: quoteExpiry(on, days), ...await receipt(c) });
});

/**
 * The customer's PO, against the quotation it answers.
 *
 * The value is checked here and the answer is returned, but a disagreement does
 * not block the record: the PO is a fact that arrived, and refusing to write it
 * down would lose it. What the handoff does is refuse to run until somebody has
 * seen the difference.
 */
app.post('/api/quotes/:id/po', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const me: User = c.get('user');
  const id = c.req.param('id');
  const found = await getQuote(c.env.DB, id);
  if (!found) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  const body = await jsonBody(c).catch(() => ({} as any));
  const poNo = str(body && body.po_no, 60);
  if (!poNo) return c.json({ error: 'bad_request', message: 'A PO needs its number' }, 400);
  const poDate = validDate(String((body && body.po_date) || '')) || todayISO();
  const raw = body && body.po_value;
  const poValue = raw === null || raw === undefined || raw === '' ? null : Math.max(0, Math.round((Number(raw) || 0) * 100) / 100);
  await c.env.DB.prepare(
    `UPDATE quotes SET po_no = ?, po_date = ?, po_value = ?, status = 'po_received',
       updated_at = ?, updated_by = ? WHERE id = ?`,
  ).bind(poNo, poDate, poValue, nowISO(), me.sub, id).run();
  const check = poCheck({ total: found.quote.total, po_value: poValue });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote',
    `PO ${poNo} recorded against ${found.quote.no}${check.state === 'differs' ? ` - ${inr(Math.abs(check.delta))} ${check.delta > 0 ? 'more' : 'less'}` : ''}`);
  return c.json({ ok: true, po: check, ...await receipt(c) });
});

/**
 * Enter the order from the quote.
 *
 * This is the join the user described: the OC is generated from the system and
 * the order is entered from it, because the customer's PO answered our
 * quotation. So the order is created through exactly the same path a hand-typed
 * order takes - `saveOrder`, the sales handover, the design team, the stage
 * plan - rather than by a shortcut that would produce an order missing its
 * handover.
 *
 * A PO that disagrees with the quotation is refused *unless* the caller says it
 * has been accepted (`accept_po_value`), so a typo cannot quietly become an
 * order at the wrong figure. The refusal names the difference.
 */
app.post('/api/quotes/:id/convert', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const orderDenied = guard(c, 'order');
  if (orderDenied) return orderDenied;
  const me: User = c.get('user');
  const id = c.req.param('id');
  const found = await getQuote(c.env.DB, id);
  if (!found) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  const q = found.quote;
  // Never infer that a missing order makes a claim stale: another request may
  // still be working. New conversions commit the order and quote together.
  if (q.order_id) {
    const existingOrder = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(q.order_id).first();
    if (!existingOrder) return c.json({ error: 'inconsistent', message: `${q.no} references an order that is missing. Ask an admin to investigate; do not create another order.`, orderId: q.order_id }, 409);
    let warning = '';
    try { await openSalesHandover(c.env.DB, q.order_id, me); }
    catch { warning = `Order ${q.order_id} exists, but its sales hand-over needs attention.`; }
    const healed = q.lead_id ? await moveLeadForQuote(c, String(q.lead_id), 'ordered', q.no, q.order_id) : null;
    return c.json({ error: 'already_converted', message: warning || `${q.no} is already order ${q.order_id}`, orderId: q.order_id, ...syncFields(healed) }, 409);
  }
  const body = await jsonBody(c).catch(() => ({} as any));
  const check = poCheck(q as any);
  if (check.state === 'differs' && !(body && body.accept_po_value === true)) {
    return c.json({
      error: 'po_differs',
      // `inr()` already carries the sign, so the gap is named in words: a message
      // that reads "- -₹13,416.00 apart" is one somebody has to decode at the
      // exact moment they are being asked to make a commercial decision.
      message: `The PO says ${inr(check.poValue)} and the quotation says ${inr(check.quoteValue)} - ${inr(Math.abs(check.delta))} ${check.delta > 0 ? 'more' : 'less'}. Confirm which figure is agreed before entering the order.`,
      po: check,
    }, 409);
  }
  const fields = quoteToOrderFields(q, { po_no: q.po_no, po_date: q.po_date, po_value: q.po_value });
  if (!fields.customer) return c.json({ error: 'bad_request', message: 'This quotation has no customer' }, 400);
  // Anything the person typed on the way in wins over what the quote carried:
  // the customer may have been renamed, the delivery date moved.
  const override = (body && body.order) || {};
  const merged: Record<string, any> = { ...fields, ...override };
  delete merged.id;

  const orderId = str((body && body.id), 40) || (await nextId(c.env.DB, fyPrefix(), 'orders'));
  const exists = await c.env.DB.prepare('SELECT 1 AS x FROM orders WHERE id = ?').bind(orderId).first();
  if (exists) return c.json({ error: 'duplicate_id', message: `Order ${orderId} already exists` }, 409);

  // One D1 transaction creates the order and converts its quote, or neither.
  const converted = await saveOrder(c.env.DB, orderId, { ...merged, status: 'open' }, me.sub, true, id);
  if (!converted) {
    const now = await getQuote(c.env.DB, id);
    return c.json({ error: 'already_converted', message: `${q.no} is already order ${now?.quote.order_id || ''}`, orderId: now?.quote.order_id }, 409);
  }
  // The order is already committed. Never make the caller think it failed just
  // because a later audit or handover write failed.
  let warning = '';
  try {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', orderId, 'create',
      `${me.name || me.email || 'user'} entered order ${orderId} from quotation ${q.no}`);
  } catch {
    warning = `Order ${orderId} is entered, but its creation audit could not be recorded. Ask an admin to review it.`;
  }
  try {
    await openSalesHandover(c.env.DB, orderId, me);
  } catch (e) {
    warning = [warning, `Order ${orderId} is entered, but its sales hand-over could not be opened. Open the order and raise it from there.`].filter(Boolean).join(' ');
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', orderId, 'handover_failed', String((e as Error)?.message || e).slice(0, 160)).catch(() => {});
  }
  try {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote',
      `${q.no} entered as order ${orderId}`);
  } catch {
    warning = [warning, `Quotation ${q.no} was converted, but its audit could not be recorded.`].filter(Boolean).join(' ');
  }
  const leadSync = q.lead_id ? await moveLeadForQuote(c, String(q.lead_id), 'ordered', q.no, orderId) : null;
  return c.json({ ok: true, orderId, no: q.no, ...(warning ? { warning } : {}), ...syncFields(leadSync), ...await receipt(c) });
});

app.post('/api/quotes/:id/status', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const me: User = c.get('user');
  const id = c.req.param('id');
  const body = await jsonBody(c).catch(() => ({} as any));
  const status = String((body && body.status) || '');
  // `converted` is not settable here on purpose: it is a consequence of an order
  // existing, and a quote that says so without one is a lie on the screen.
  if (!['draft', 'sent', 'accepted', 'po_received', 'lost'].includes(status)) {
    return c.json({ error: 'bad_status' }, 400);
  }
  const before = await getQuote(c.env.DB, id);
  if (!before) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  // Nor can the record be marked "draft" again to escape the rule above.
  if (before.quote.status === 'converted' && status !== 'converted') {
    return c.json({
      error: 'converted',
      message: `${before.quote.no} is the record of order ${before.quote.order_id || ''} and its status does not change.`,
    }, 409);
  }
  const okd = await setQuoteStatus(c.env.DB, id, status, me.sub);
  if (!okd) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote', `Quotation ${id}: ${status}`);
  return c.json({ ok: true, status, ...await receipt(c) });
});

app.delete('/api/quotes/:id', async (c) => {
  const denied = guard(c, 'page_quotations');
  if (denied) return denied;
  const writeDenied = guard(c, 'quote_write');
  if (writeDenied) return writeDenied;
  const me: User = c.get('user');
  const id = c.req.param('id');
  const found = await getQuote(c.env.DB, id);
  if (!found) return c.json({ error: 'not_found', message: 'No such quotation' }, 404);
  // A quote that produced an order is the paper trail for that order. Deleting it
  // would leave an order nobody can explain.
  if (found.quote.order_id) {
    return c.json({
      error: 'has_order',
      message: `${found.quote.no} is the source of order ${found.quote.order_id} and cannot be deleted`,
    }, 409);
  }
  await deleteQuote(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'quote', `Quotation ${found.quote.no} deleted`);
  return c.json({ ok: true, ...await receipt(c) });
});
}

export function registerDocumentRoutes(app: Hono<Ctx>) {
app.get('/api/attachments', async (c) => {
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const orderId = c.req.query('order');
  const customerId = c.req.query('customer');
  if (!orderId && !customerId) return c.json({ error: 'bad_request', message: 'Which order or customer?' }, 400);
  const rows = await listAttachments(c.env.DB, orderId ? { orderId } : { customerId });
  return c.json({
    attachments: await withReviewRights(c.env.DB, rows, u, caps),
    // Where a new upload goes, so the page can say it honestly instead of
    // promising storage this deployment does not have.
    archive: c.env.FILES ? 'r2' : driveConfigured(c.env) ? 'gdrive' : 'd1',
    maxBytes: MAX_FILE,
    fallbackMaxBytes: D1_FALLBACK_MAX,
  });
});

/**
 * Upload is multipart/form-data, because that is what a file input sends and
 * because JSON/base64 would inflate every PDF by a third.
 */
app.post('/api/attachments', async (c) => {
  // Attaching a drawing, a PO or a photo is writing into the order book (and
  // into the company's storage). It was open to every signed-in account, so a
  // read-only Viewer could put a file on any order or customer; the buttons
  // were merely hidden. QC photos and design drawings are both uploads, so the
  // rule is the same one notes and tags use.
  const denied = guardWrite(c);
  if (denied) return denied;
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'bad_request', message: 'Expected a file upload' }, 400);

  const file = form.get('file');
  if (!file || typeof file === 'string') return c.json({ error: 'bad_request', message: 'No file was sent' }, 400);

  const orderId = String(form.get('order_id') || '') || null;
  const customerId = String(form.get('customer_id') || '') || null;
  if (!orderId && !customerId) return c.json({ error: 'bad_request', message: 'Which order or customer?' }, 400);

  const declared = (file as File).size || 0;
  const limit = MAX_FILE;
  if (declared > limit) {
    return c.json(
      { error: 'too_large', message: `Files up to ${Math.round(limit / 1048576)} MB are allowed` },
      413,
    );
  }

  const filename = safeName((file as File).name);
  const id = crypto.randomUUID();
  const note = String(form.get('note') || '').trim().slice(0, 300) || null;

  // Read the bytes once, here, because the decision has to be made on them and
  // not on the name or on `File.type`, both of which the client chooses. A
  // drawing, a PO, a photo, a sheet or an archive is allowed; a renamed program,
  // a script or a web page is refused before anything is stored.
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const seen = inspectFile(bytes, filename, limit);
  if (!seen.ok) {
    return c.json({ error: 'file_rejected', message: seen.reason || 'That file was refused.' }, 415);
  }
  const mime = seen.mime;
  // What is stored as the size is what was actually read, not what the browser
  // said it would send.
  const size = bytes.length || declared;
  const kind = String(form.get('kind') || '').slice(0, 24) || seen.kind;

  // Where the bytes go, in order of preference: a bound bucket, the private
  // archive, then D1. The archive is the intended home - that is what keeps a
  // 10 MB drawing from eating the workspace's 5 GB of database - and D1 is the
  // stop-gap for the day the bridge is down, so a person with a drawing in hand
  // is not told to come back later.
  const folder = 'ARS Software Cloud Data/Other Files';
  let storage = 'd1';
  let r2Key: string | null = null;
  let data: string | null = null;
  let driveFileId: string | null = null;
  let archiveNote: string | null = null;

  if (c.env.FILES) {
    r2Key = `attachments/${id}/${filename}`;
    await c.env.FILES.put(r2Key, bytes, {
      httpMetadata: { contentType: mime },
      customMetadata: { order: orderId || '', customer: customerId || '', by: u.sub },
    });
    storage = 'r2';
  } else if (driveConfigured(c.env)) {
    const archiveInfo = orderId ? (await archiveOrderOcRef(c.env.DB, orderId) || 'OC-unavailable') : customerId;
    const ext = /\.[A-Za-z0-9]{1,8}$/.exec(filename)?.[0] || '';
    const fileLabel = ext ? filename.slice(0, -ext.length) : filename;
    const sent = await driveUpload(c.env, {
      base64: base64Of(bytes), fileName: archiveNamedFile(fileLabel, archiveInfo, ext), mimeType: mime, folder,
      dedupeScope: `attachment:${orderId ? `order:${orderId}` : `customer:${customerId}`}`,
    });
    if (sent.ok) {
      storage = 'gdrive';
      driveFileId = sent.fileId;
    } else if (bytes.length > D1_FALLBACK_MAX) {
      // Too big to park locally and the archive will not take it: say so plainly
      // rather than shrinking the file or losing it.
      return c.json(
        {
          error: 'archive_unavailable',
          message: `The file archive is not answering (${(sent as any).message}). This file is `
            + `${(bytes.length / 1048576).toFixed(1)} MB - up to ${Math.round(D1_FALLBACK_MAX / 1048576)} MB can be kept locally, so try again in a minute.`,
        },
        503,
      );
    } else {
      archiveNote = (sent as any).message;
    }
  }

  if (storage === 'd1') {
    if (bytes.length > D1_FALLBACK_MAX) {
      return c.json(
        {
          error: 'storage_unavailable',
          message: `No file archive is configured, and files up to ${Math.round(D1_FALLBACK_MAX / 1048576)} MB can be stored locally. Bind a bucket or set the archive secrets.`,
        },
        503,
      );
    }
    if (bytes.length > D1_FILE_LIMIT) {
      // Bigger than a row, but within what the stop-gap promises: pieces. The
      // metadata row is written first so the id exists, then each piece - and if
      // a piece fails the row goes with it, because a file that cannot be
      // downloaded is worse than a refused upload.
      storage = 'd1-chunks';
    } else {
      data = base64Of(bytes);
    }
  }

  await saveAttachment(c.env.DB, {
    id, orderId, customerId, filename, mime, size, kind, storage, r2Key, data, note,
    driveFileId, driveFolder: driveFileId ? folder : null,
    by: u.sub, byName: u.name || u.email || '',
  });

  if (storage === 'd1-chunks') {
    try {
      for (let seq = 0, at = 0; at < bytes.length; seq += 1, at += CHUNK_BYTES) {
        let bin = '';
        const piece = bytes.subarray(at, at + CHUNK_BYTES);
        for (let i = 0; i < piece.length; i += 0x8000) {
          bin += String.fromCharCode(...piece.subarray(i, i + 0x8000));
        }
        await saveAttachmentChunk(c.env.DB, id, seq, btoa(bin));
      }
    } catch (e) {
      await deleteAttachment(c.env.DB, id).catch(() => {});
      return c.json(
        {
          error: 'storage_failed',
          message: 'That file could not be stored in the database - try a smaller file, or bind a storage bucket.',
        },
        507,
      );
    }
  }
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'attachment', orderId || customerId, 'upload',
    `${filename} attached${orderId ? ' to ' + orderId : ''}`
    + (storage === 'gdrive' ? ` - archived in Drive (${folder})` : ` - kept ${storage === 'd1' ? 'in the database' : 'locally'}${archiveNote ? ' (archive unavailable)' : ''}`));
  const rows = await listAttachments(c.env.DB, orderId ? { orderId } : { customerId });
  return c.json({
    ok: true,
    id,
    status: 'uploaded',
    storage,
    // A file that fell back to D1 says so, on the row and in the toast, instead
    // of pretending the archive took it.
    archiveNote,
    checker: orderId ? await nextDeptForOrder(c.env.DB, orderId) : null,
    attachments: await withReviewRights(c.env.DB, rows, u, caps),
    ...await receipt(c),
  });
});

/** Download: streams the blob back with the original filename. */
app.get('/api/attachments/:id/file', async (c) => {
  const row = await getAttachment(c.env.DB, c.req.param('id'));
  if (!row) return c.json({ error: 'not_found' }, 404);
  const headers = new Headers();
  headers.set('Content-Type', row.mime || 'application/octet-stream');
  // `?view=1` opens it in the browser instead of saving it. A drawing is
  // something people look at first and download second - and an inline PDF
  // prints correctly from the tab it opens in, which is how the shop actually
  // reads one.
  const inline = c.req.query('view') === '1';
  headers.set('Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(row.filename)}"`);
  headers.set('Cache-Control', 'private, max-age=3600');
  if (row.storage === 'gdrive' && row.drive_file_id) {
    // The archive file is private: nobody opens it directly, and Drive never
    // needs a sharing rule. Every look goes through this session-checked route,
    // which is also what keeps a drawing from becoming a link that works
    // forever for whoever it was forwarded to.
    const got = await driveRead(c.env, row.drive_file_id);
    if (!got.ok) {
      return c.json(
        {
          error: 'archive_unavailable',
          message: `The file archive is not answering (${(got as any).message}). Try again in a moment - the file is safe.`,
        },
        502,
      );
    }
    const bytes = bytesOf(got.base64);
    if (got.mimeType && !row.mime) headers.set('Content-Type', got.mimeType);
    return new Response(bytes, { headers });
  }
  if (row.storage === 'r2' && row.r2_key && c.env.FILES) {
    const obj = await c.env.FILES.get(row.r2_key);
    if (!obj) return c.json({ error: 'not_found', message: 'The stored file is missing' }, 404);
    return new Response(obj.body, { headers });
  }
  if (row.storage === 'd1-chunks') {
    const parts = await readAttachmentChunks(c.env.DB, row.id);
    if (!parts.length) return c.json({ error: 'not_found', message: 'The stored file is missing' }, 404);
    // Each piece is decoded on its own: base64 padding sits at the end of every
    // piece, so the strings cannot simply be joined.
    let total = 0;
    const decoded = parts.map((p) => atob(p)).map((s) => {
      total += s.length;
      return s;
    });
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const s of decoded) {
      for (let i = 0; i < s.length; i++) bytes[at++] = s.charCodeAt(i);
    }
    return new Response(bytes, { headers });
  }
  if (!row.data) return c.json({ error: 'not_found', message: 'The stored file is missing' }, 404);
  const bin = atob(row.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers });
});

/**
 * The human half of the check.
 *
 * The Worker already read the bytes; what it cannot judge is whether this is the
 * *right* drawing. That belongs to the team the file is handed to: the
 * department of the step the order is sitting on. Admin and Manager can also
 * rule, because somebody has to be able to clear a jam.
 */
app.post('/api/attachments/:id/review', async (c) => {
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const row = await getAttachment(c.env.DB, c.req.param('id'));
  if (!row) return c.json({ error: 'not_found' }, 404);

  const body = await jsonBody(c);
  const verdict = body.ok === false || body.verdict === 'rejected' ? 'rejected' : 'approved';
  const note = str(body.note, 300);

  const nextDept = row.order_id ? await nextDeptForOrder(c.env.DB, row.order_id) : null;
  const inDept = !!nextDept && departmentsOf(u).some((d) => sameDept(d, nextDept));
  if (!caps.approve && !inDept) {
    return c.json(
      {
        error: 'not_your_call',
        message: nextDept
          ? `This file is checked by ${nextDept}, or by an Admin.`
          : 'Only an Admin or Manager can check this file.',
      },
      403,
    );
  }
  if (row.order_id) {
    const { response } = await workflowOrderForAction(c, row.order_id);
    if (response) return response;
  }

  await reviewAttachment(c.env.DB, row.id, verdict, u.sub, u.name || u.email || '', note);
  const who = u.name || u.email || 'a team member';
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'attachment', row.order_id || row.customer_id,
    verdict === 'approved' ? 'file_approved' : 'file_rejected',
    verdict === 'approved'
      ? `${row.filename} verified by ${who}`
      : `${row.filename} sent back by ${who}${note ? ' - ' + note : ''}`);
  // A file that was sent back has to reach the person who sent it. The reason
  // used to live only on the row in the order drawer, so the uploader found out
  // by going back to look - or did not, and waited.
  if (verdict === 'rejected' && row.uploaded_by && row.uploaded_by !== u.sub) {
    await raiseAlert(c.env.DB, {
      sub: row.uploaded_by,
      orderId: row.order_id,
      kind: 'file_sent_back',
      title: `Sent back: ${row.filename}`,
      body: `${who} sent it back${note ? ' - ' + note : ''}. Upload the right file on ${row.order_id || 'the order'}.`,
    }).catch(() => {});
  }
  // Verifying a drawing is the approval; the stage follows it, once.
  const stage = verdict === 'approved' ? await tickDrawingApproval(c.env.DB, row, u) : null;
  if (stage && row.order_id) await handoffAlert(c.env.DB, row.order_id, u).catch(() => {});
  const rows = await listAttachments(c.env.DB, row.order_id ? { orderId: row.order_id } : { customerId: row.customer_id || '' });
  return c.json({
    ok: true,
    verdict,
    stage,
    attachments: await withReviewRights(c.env.DB, rows, u, caps),
    ...await receipt(c),
  });
});

/**
 * Removing a file from an order. Password-locked, and the archive is never
 * touched.
 *
 * A click on a small × is not a high enough bar for "this drawing is gone": the
 * record of a shop's work should not disappear because a tab was open on a
 * shared machine. So the delete carries the person's own password, the same one
 * they sign in with.
 *
 * What it removes is the row - the file disappears from the order, the list and
 * the drawing check, and the audit keeps the name of who did it. What it must
 * never remove is the archived copy: Drive is the tamper-proof record of what
 * was actually received, and a file that a mistake deleted from the CRM is still
 * there to be found. The bridge is never asked to trash anything.
 */
app.delete('/api/attachments/:id', async (c) => {
  const u: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const row = await getAttachment(c.env.DB, c.req.param('id'));
  if (!row) return c.json({ error: 'not_found' }, 404);
  if (row.uploaded_by !== u.sub && !caps.delete) {
    return c.json({ error: 'forbidden', message: 'Only the uploader or an admin can remove a file' }, 403);
  }
  const body = await c.req.json().catch(() => ({})) as { password?: string };
  const password = String(body?.password || '');
  if (!password) {
    return c.json({ error: 'password_required', message: 'Type your password to remove a file' }, 400);
  }
  const mine = await findUserByEmail(c.env.DB, u.email || '');
  if (!mine || !(await verifyPassword(password, mine.pass_hash))) {
    return c.json({ error: 'bad_password', message: 'That password is not right' }, 403);
  }
  if (row.storage === 'r2' && row.r2_key && c.env.FILES) {
    try { await c.env.FILES.delete(row.r2_key); } catch { /* the row still goes */ }
  }
  // 'gdrive' is deliberately absent from the calls above: the archived copy
  // stays, which is the point of the archive.
  await deleteAttachment(c.env.DB, row.id);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'attachment', row.order_id || row.customer_id, 'delete',
    `${row.filename} removed by ${u.name || u.email || 'a team member'}`
    + (row.drive_file_id ? ` - kept in the Drive archive (${row.drive_file_id})` : row.storage === 'gdrive' ? ' - kept in the Drive archive' : ''));
  const left = await listAttachments(c.env.DB, row.order_id ? { orderId: row.order_id } : { customerId: row.customer_id || '' });
  return c.json({
    ok: true,
    attachments: await withReviewRights(c.env.DB, left, u, c.get('caps') as Record<string, boolean>),
    ...await receipt(c),
  });
});

// ---------------------------------------------------------------- saved views (server)
app.get('/api/views', async (c) => {
  const me: User = c.get('user');
  const rows = await listSavedViews(c.env.DB, me.sub);
  return c.json({
    views: rows.map((v) => ({ id: v.id, name: v.name, scope: v.scope, filters: JSON.parse(v.filters || '{}') })),
  });
});

app.post('/api/views', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const name = str(body.name, 40);
  if (!name) return c.json({ error: 'bad_request', message: 'Give the view a name' }, 400);
  const filters = JSON.stringify(body.filters || {});
  const id = 'v' + crypto.randomUUID().slice(0, 8);
  await createSavedView(c.env.DB, { id, sub: me.sub, name, scope: str(body.scope, 20) || 'orders', filters });
  return c.json({ ok: true, id, views: (await listSavedViews(c.env.DB, me.sub)).map((v) => ({ id: v.id, name: v.name, scope: v.scope, filters: JSON.parse(v.filters || '{}') })) });
});

app.delete('/api/views/:id', async (c) => {
  const me: User = c.get('user');
  await deleteSavedView(c.env.DB, c.req.param('id'), me.sub);
  return c.json({ ok: true, views: (await listSavedViews(c.env.DB, me.sub)).map((v) => ({ id: v.id, name: v.name, scope: v.scope, filters: JSON.parse(v.filters || '{}') })) });
});

// Sales routes (registerCustomerRoutes) live in ./routes-sales (routes slice R4).
registerCustomerRoutes(app);



// Order routes (registerOrderTailRoutes) live in ./routes-orders (routes slice R2).
registerOrderTailRoutes(app);


app.get('/api/docs/:kind/:id', async (c) => {
  if (c.req.param('kind') === 'quote') {
    const quoteDenied = guard(c, 'page_quotations');
    if (quoteDenied) return quoteDenied;
  }
  // Priced paper behind the order power. A quotation carries rates before any
  // order exists, so it is at least as sensitive as an invoice.
  const denied = guard(c, 'order');
  if (denied && !(c.get('caps') as any)?.send && c.req.param('kind') !== 'quote') return denied;
  const kind = c.req.param('kind');
  if (!DOC_KIND_OK.has(kind)) return c.json({ error: 'bad_kind' }, 400);
  const id = docIdOf(kind, c.req.param('id'));
  const built = await buildAnyDoc(c.env.DB, kind, id);
  if (!built) return c.json({ error: 'not_found' }, 404);
  const fields = (await getEdits(c.env.DB, docStoreKind(kind), id)).fields;
  const sends = await listSends(c.env.DB, docStoreKind(kind), id);
  // What is actually on the paper, read off the same model the PDF is drawn
  // from. The office file and the customer's copy are separate documents, and
  // this is how a caller can tell them apart without parsing a PDF.
  const model = built.model as any;
  return c.json({
    ok: true,
    kind,
    docNo: built.docNo,
    title: model?.title || '',
    customerCopy: !!model?.customer,
    stageRows: Array.isArray(model?.stages) ? model.stages.length : 0,
    particulars: (Array.isArray(model?.particulars) ? model.particulars : []).map((p: any[]) => String(p[0])),
    orderId: built.orderId,
    filename: built.filename,
    fields,
    sends,
    labels: DOC_FIELD_LABELS[docStoreKind(kind)] || [],
    canSend: !!(c.get('caps') as any)?.send,
    canNumbers: {
      qty: !!(c.get('caps') as any)?.disp,
      mt: !!(c.get('caps') as any)?.order,
      rate: !!(c.get('caps') as any)?.order,
      gst: !!(c.get('caps') as any)?.order,
    },
  });
});

app.put('/api/docs/:kind/:id/edits', async (c) => {
  if (c.req.param('kind') === 'quote') {
    const quoteDenied = guard(c, 'page_quotations');
    if (quoteDenied) return quoteDenied;
    const writeDenied = guard(c, 'quote_write');
    if (writeDenied) return writeDenied;
  }
  // Writing on the office's own paper is not the same permission as mailing it
  // out: the order power (or the QC power, for an inspection) is what a pencil
  // needs. The whitelist of fields is the real guard.
  const caps0 = (c.get('caps') ?? {}) as Record<string, boolean>;
  if (!caps0.send && !caps0.order && !caps0.qc && !(c.req.param('kind') === 'quote' && caps0.quote_write)) {
    return c.json({ error: 'forbidden', message: 'You cannot edit this document' }, 403);
  }
  const kind = c.req.param('kind');
  if (!DOC_KIND_OK.has(kind)) return c.json({ error: 'bad_kind' }, 400);
  const id = docIdOf(kind, c.req.param('id'));
  const caps = c.get('caps') as Record<string, boolean>;
  const body = await jsonBody(c).catch(() => ({} as Record<string, any>));
  const store = docStoreKind(kind);

  // The numbers first: they are the only edit that changes the register too, so
  // they are checked against the power that owns the register rather than the
  // power that owns the paper.
  const numbers: Record<string, number> = {};
  const rawNumbers = (body && body.numbers) || {};
  for (const key of DOC_NUMBERS) {
    if (rawNumbers[key] === undefined || rawNumbers[key] === null || rawNumbers[key] === '') continue;
    const n = Number(rawNumbers[key]);
    if (!Number.isFinite(n) || n < 0) return c.json({ error: 'bad_number', message: `"${key}" is not a number` }, 400);
    numbers[key] = n;
  }

  let order: any = null;
  let dispatch: any = null;
  // The customer's copy is the same order, so the figures behind it are the
  // same figures: one rate, one quantity, whichever sheet they were typed on.
  if (kind === 'order' || kind === 'customer') {
    order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
    if (!order) return c.json({ error: 'not_found' }, 404);
  } else if (kind === 'quote') {
    const quote = await getQuote(c.env.DB, id);
    if (!quote) return c.json({ error: 'not_found' }, 404);
    if (quote.quote.status === 'converted') return c.json({ error: 'converted', message: 'A converted quotation cannot be changed' }, 409);
    if (Object.keys(numbers).length) return c.json({ error: 'bad_number', message: 'Change quotation figures on its lines instead' }, 400);
  } else {
    const built = await buildInvoice(c.env.DB, id);
    if (!built) return c.json({ error: 'not_found' }, 404);
    dispatch = await c.env.DB.prepare('SELECT * FROM dispatches WHERE id = ?').bind(id).first<any>();
    order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(built.orderId).first<any>();
  }

  const touched: string[] = [];
  if (numbers.qty !== undefined) {
    if (!caps.disp) return c.json({ error: 'forbidden', message: 'You cannot change a lorry\'s quantity - that is the dispatch power' }, 403);
    if (!dispatch) return c.json({ error: 'bad_number', message: 'This document has no lorry to weigh' }, 400);
    await c.env.DB.prepare('UPDATE dispatches SET qty = ?, updated_at = ? WHERE id = ?')
      .bind(numbers.qty, nowISO(), dispatch.id).run();
    touched.push(`qty ${numbers.qty} MT`);
  }
  if (numbers.rate !== undefined || numbers.gst !== undefined) {
    if (!caps.order) return c.json({ error: 'forbidden', message: 'You cannot change the rate - that is the order power' }, 403);
    if (!order) return c.json({ error: 'bad_number' }, 400);
    const rate = numbers.rate !== undefined ? numbers.rate : order.rate;
    const gst = numbers.gst !== undefined ? numbers.gst : order.gst;
    if (numbers.gst !== undefined && numbers.gst > 100) return c.json({ error: 'bad_number', message: 'GST is a percent, not more than 100' }, 400);
    await c.env.DB.prepare('UPDATE orders SET rate = ?, gst = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .bind(rate, gst, nowISO(), (c.get('user') as any).sub, order.id).run();
    if (numbers.rate !== undefined) touched.push(`rate ₹${numbers.rate}/MT`);
    if (numbers.gst !== undefined) touched.push(`GST ${numbers.gst}%`);
  }
  // The order's quantity is what every lorry's share, every value and every
  // balance is worked out from, so it is edited on the order, not on the paper.
  if (numbers.mt !== undefined) {
    if (!caps.order) return c.json({ error: 'forbidden', message: 'You cannot change the order quantity - that is the order power' }, 403);
    if (!order) return c.json({ error: 'bad_number' }, 400);
    if (numbers.mt <= 0) return c.json({ error: 'bad_number', message: 'An order is more than zero tonnes' }, 400);
    await c.env.DB.prepare('UPDATE orders SET mt = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .bind(numbers.mt, nowISO(), (c.get('user') as any).sub, order.id).run();
    touched.push(`quantity ${numbers.mt} MT`);
  }

  const u = c.get('user') as any;
  // A request that only carries numbers must not wipe the typed lines, and a
  // request that only carries lines must not touch the register. Only what was
  // sent is written.
  const asked = body && body.fields;
  const current = await getEdits(c.env.DB, store, id);
  // Two people, one sheet. A save carries the `updated_at` of the version the
  // screen was drawn from; if the stored copy has moved since, nothing is
  // overwritten and the person is told whose version is on the paper. A caller
  // that sends no base (the printed link, a script, an older tab) keeps the old
  // last-writer-wins behaviour rather than being locked out.
  const baseAt = body && typeof body.baseAt === 'string' ? body.baseAt : '';
  if (asked !== undefined && baseAt && current.updated_at && String(current.updated_at) > baseAt) {
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(current.updated_at)) / 60000));
    const when = mins < 1 ? 'a moment ago' : mins < 60 ? `${mins} minute${mins === 1 ? '' : 's'} ago` : `${Math.round(mins / 60)} hour(s) ago`;
    return c.json({
      error: 'stale_doc',
      message: `${current.updated_by_name || 'Somebody else'} saved this document ${when}, after you opened it. Nothing was overwritten - reload to see their version, then type again.`,
      by: current.updated_by_name || null,
      at: current.updated_at,
      fields: current.fields,
    }, 409);
  }
  const edits = asked === undefined
    ? current
    : await saveEdits(c.env.DB, store, id, asked || {}, { sub: u.sub, name: u.name });
  if (asked && Object.keys(asked).length) touched.push(`${Object.keys(asked).length} line(s) edited`);
  else if (asked && !Object.keys(asked).length && !touched.length) touched.push('every typed line cleared');
  if (touched.length) {
    const word = kind === 'customer' ? 'customer confirmation' : kind === 'order' ? 'order file' : kind === 'quote' ? 'quotation' : 'invoice';
    await logEvent(c.env.DB, { sub: u.sub, name: u.name },
      kind === 'invoice' || kind === 'challan' ? 'dispatch' : 'order', id, 'edit',
      `${u.name || 'user'} edited ${word} ${id}: ${touched.join(', ')}`);
  }
  return c.json({ ok: true, fields: edits.fields, updated_at: edits.updated_at, updated_by_name: edits.updated_by_name, ...await receipt(c) });
});

/**
 * What happened after WhatsApp accepted a message.
 *
 * Meta posts a status callback to a URL you register with the app: `sent`,
 * `delivered`, `read`, or a failure with a code. Until now the outbox said
 * "sent" and nobody could tell whether a phone ever showed the message - which
 * for a lorry leaving at 6am is the only part that matters.
 *
 * The URL is public by nature, so it is protected the way Meta protects it: the
 * GET handshake needs the verify token, and the POST is refused unless the app
 * secret is known and the payload is signed - no signature, no receipt.
 */
app.get('/api/webhooks/whatsapp', (c) => {
  const q = c.req.query();
  const token = String(c.env.WHATSAPP_VERIFY_TOKEN || '');
  if (!token) return c.text('whatsapp receipts are not configured', 503);
  if (q['hub.mode'] !== 'subscribe') return c.text('nothing to see', 400);
  if (String(q['hub.verify_token'] || '') !== token) return c.text('forbidden', 403);
  return c.text(String(q['hub.challenge'] || ''), 200);
});

app.post('/api/webhooks/whatsapp', async (c) => {
  const secret = String(c.env.WHATSAPP_APP_SECRET || '');
  if (!secret) return c.json({ error: 'not_configured' }, 503);
  const raw = await c.req.text();
  const given = (c.req.header('x-hub-signature-256') || '').trim();
  const mac = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBytes = new Uint8Array(await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode(raw)));
  const expected = 'sha256=' + [...sigBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!given || given !== expected) return c.json({ error: 'bad_signature' }, 401);
  let payload: any = null;
  try { payload = JSON.parse(raw); } catch { return c.json({ error: 'bad_json' }, 400); }
  let kept = 0;
  for (const entry of (payload && payload.entry) || []) {
    for (const change of (entry.changes || [])) {
      const value = (change && change.value) || {};
      for (const st of (value.statuses || [])) {
        const waId = String(st.id || '');
        const status = String(st.status || '');
        if (!waId || !status) continue;
        const at = st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : nowISO();
        const bad = st.errors && st.errors[0] ? `${st.errors[0].code || ''} ${st.errors[0].title || st.errors[0].message || ''}`.trim() : null;
        await recordWaReceipt(c.env.DB, waId, status, at, bad);
        kept += 1;
      }
    }
  }
  // Always 200: a non-2xx makes Meta retry the same callback for a day.
  return c.json({ ok: true, kept });
});

/** The file itself, for a signed-in person who just wants the PDF. */
app.get('/api/docs/:kind/:id/pdf', async (c) => {
  if (c.req.param('kind') === 'quote') {
    const quoteDenied = guard(c, 'page_quotations');
    if (quoteDenied) return quoteDenied;
  }
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.order && !caps.send && c.req.param('kind') !== 'quote') return c.json({ error: 'forbidden', message: 'You cannot open this document' }, 403);
  const kind = c.req.param('kind');
  if (!DOC_KIND_OK.has(kind)) return c.json({ error: 'bad_kind' }, 400);
  const save = new URL(c.req.url).searchParams.has('download');
  const out = await renderDoc(c.env, kind, docIdOf(kind, c.req.param('id')), save).catch((e: any) => {
    console.error('pdf failed', e && (e.stack || e.message));
    return null;
  });
  if (!out) return c.json({ error: 'not_found', message: 'That document could not be built' }, 404);
  // `?download=1` is the same bytes with a save dialog instead of a tab: the
  // sheet's Download button asks for it, the customer's link does not. A
  // download is a person's "keep this", so the paper joins the archive under
  // the Reports folder - one subfolder per kind - with the day it was printed.
  if (save) {
    try {
      if (!out.archiveFingerprint) throw new Error('Cannot verify report duplicate status');
      const sent = await driveUpload(c.env, {
        base64: base64Of(out.bytes),
        fileName: archiveNamedFile(kind, out.orderId ? (await archiveOrderOcRef(c.env.DB, out.orderId) || 'OC-unavailable') : out.docNo),
        mimeType: 'application/pdf',
        folder: `ARS Software Cloud Data/Reports/${kind}`,
        dedupeScope: `document:${kind}:${c.req.param('id')}`,
        dedupeFingerprint: out.archiveFingerprint,
      });
      if (!sent.ok) console.error('drive archive failed', (sent as any).message || 'unknown');
    } catch (e) {
      console.error('drive archive threw', e);
    }
  }
  return new Response(out.bytes as unknown as BodyInit, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `${save ? 'attachment' : 'inline'}; filename="${out.filename}"`,
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
    },
  });
});

// Sales routes (registerStatementRoutes) live in ./routes-sales (routes slice R4).
registerStatementRoutes(app);


/** A link the customer can open without an account. */
app.post('/api/docs/:kind/:id/link', async (c) => {
  if (c.req.param('kind') === 'quote') {
    const quoteDenied = guard(c, 'page_quotations');
    if (quoteDenied) return quoteDenied;
  }
  const denied = guard(c, 'send');
  if (denied) return denied;
  const kind = c.req.param('kind');
  if (!DOC_KIND_OK.has(kind)) return c.json({ error: 'bad_kind' }, 400);
  const id = docIdOf(kind, c.req.param('id'));
  const built = await buildAnyDoc(c.env.DB, kind, id);
  if (!built) return c.json({ error: 'not_found' }, 404);
  const u = c.get('user') as any;
  const { token, expiresAt } = await createShare(c.env.DB, kind, id, built.docNo, { sub: u.sub, name: u.name });
  const url = `${siteOrigin(c)}/s/${token}`;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'document', id, 'link',
    `${u.name || 'user'} created a public link for ${built.docNo}`);
  return c.json({ ok: true, url, expiresAt });
});

/**
 * Mail it. Or record a WhatsApp hand-off, which is the same thing minus the
 * sending: the message opens in the person's own WhatsApp, and the app records
 * that it was handed over rather than pretending it knows what happened next.
 */
app.post('/api/docs/:kind/:id/send', async (c) => {
  if (c.req.param('kind') === 'quote') {
    const quoteDenied = guard(c, 'page_quotations');
    if (quoteDenied) return quoteDenied;
  }
  const denied = guard(c, 'send');
  if (denied) return denied;
  const kind = c.req.param('kind');
  if (!DOC_KIND_OK.has(kind)) return c.json({ error: 'bad_kind' }, 400);
  const id = docIdOf(kind, c.req.param('id'));
  const u = c.get('user') as any;
  const settings = await getSettings(c.env.DB);
  const company: any = settings.company || {};
  const body = await jsonBody(c).catch(() => ({} as Record<string, any>));
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : 'email';

  // One request may carry up to six sheets - an order's whole paper trail, or a
  // pack. More than that is a mail nobody opens, and a provider rejection.
  const asked: Array<{ kind: string; id: string }> = Array.isArray(body.docs) && body.docs.length
    ? body.docs.slice(0, 6).map((d: any) => ({ kind: String(d.kind || kind), id: String(d.id || id) }))
    : [{ kind, id }];
  const docs: Array<{ kind: string; id: string; built: any }> = [];
  for (const d of asked) {
    if (!DOC_KIND_OK.has(d.kind)) continue;
    if (d.kind === 'quote') {
      const quoteDenied = guard(c, 'page_quotations');
      if (quoteDenied) return quoteDenied;
    }
    const built = await buildAnyDoc(c.env.DB, d.kind, d.id);
    if (built) docs.push({ ...d, built });
  }
  if (!docs.length) return c.json({ error: 'not_found', message: 'Nothing to send' }, 404);

  const to = channel === 'email' ? addr(body.to) : '';
  if (channel === 'email' && !to) {
    return c.json({ error: 'bad_address', message: 'That does not look like an email address' }, 400);
  }

  // A stuck button must not become twenty mails to a customer. Ten an hour per
  // workspace is far above any real day and well below "spam".
  const hourAgo = new Date(Date.now() - 3600000).toISOString();
  const recent = await c.env.DB
    .prepare(`SELECT COUNT(*) AS n FROM doc_sends WHERE sent_at > ? AND status = 'sent'`)
    .bind(hourAgo)
    .first<{ n: number }>();
  if (Number(recent?.n || 0) >= 10) {
    return c.json({ error: 'rate_limited', message: 'Ten documents have already gone out in the last hour. Wait a little, or send from the mail app.' }, 429);
  }

  const primary = docs[0];
  const { token, expiresAt } = await createShare(c.env.DB, primary.kind, primary.id, primary.built.docNo, { sub: u.sub, name: u.name });
  const link = `${siteOrigin(c)}/s/${token}`;
  const titles = docs.map((d) => `${d.built.label.charAt(0).toUpperCase()}${d.built.label.slice(1)}`);

  if (channel === 'whatsapp') {
    // Nothing is sent from here: WhatsApp does not allow it without a paid
    // template. What this records is the hand-off, honestly named, plus the text
    // the person is about to send.
    const message = String(body.message || '').slice(0, 900)
      || `Hello, ${primary.built.model.buyer.name}. Please find ${titles.join(' and ')} from ${company.name || 'ARS Solartech'} - ${link}`;
    const phone = String(body.phone || primary.built.model.buyer.lines.join(' ')).replace(/[^0-9]/g, '');
    for (const d of docs) {
      await recordSend(c.env.DB, {
        id: crypto.randomUUID(), kind: d.kind, docId: d.id, docNo: d.built.docNo,
        channel: 'whatsapp', to: phone || null, status: 'opened', linkId: token, by: { sub: u.sub, name: u.name },
      });
    }
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'document', primary.id, 'share',
      `${u.name || 'user'} opened WhatsApp for ${titles.join(', ')}`);
    const digits = phone.replace(/^0+/, '');
    const waPhone = digits.length > 10 && digits.startsWith('91') ? digits : digits.length === 10 ? `91${digits}` : digits;
    return c.json({
      ok: true, channel: 'whatsapp', link, expiresAt, titles,
      waUrl: `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`,
    });
  }

  // Email: build every PDF, attach them, and record each sheet separately so the
  // history on an invoice says what actually happened to that invoice.
  const attachments: Array<{ filename: string; content: string }> = [];
  for (const d of docs) {
    const pdf = await renderDoc(c.env, d.kind, d.id).catch(() => null);
    if (!pdf) return c.json({ error: 'pdf_failed', message: `Could not build ${d.built.docNo}` }, 500);
    // Resend takes base64; six A4 sheets are well inside its 40 MB ceiling.
    attachments.push({ filename: pdf.filename, content: base64Of(pdf.bytes) });
  }

  const fromName = company.sendFromName || company.name || 'ARS Solartech';
  // Documents are accounts mail: the per-workspace "Sending" card wins, then the
  // accounts address from the routing table, then the old alert sender.
  const fromEmail = company.sendFromEmail
    || (settings.notify.routes && settings.notify.routes.accounts && settings.notify.routes.accounts.from)
    || settings.notify.alertFromEmail || c.env.NOTIFY_FROM || 'alerts@arssolartech.co.in';
  const from = `${fromName} <${fromEmail}>`;
  const replyTo = company.sendReplyTo || settings.notify.replyTo || c.env.REPLY_TO || company.email || '';

  const first = primary.built.model;
  const subject = docs.length === 1
    ? `${titles[0]} · ${company.name || 'ARS Solartech'}`
    : `${titles.length} documents from ${company.name || 'ARS Solartech'}`;
  const message = String(body.message || '').slice(0, 1200)
    || (first.kind === 'challan'
      ? `Please find the delivery challan for ${titles[0]} against order ${first.orderId}.`
      : `Please find ${titles[0]} against order ${first.orderId} attached.`);
  const html = coverHtml({
    firm: fromName,
    docTitles: titles,
    message,
    link,
    footer: `${fromName} · ${[company.city, company.state].filter(Boolean).join(', ')}${company.gstin ? ` · GSTIN ${company.gstin}` : ''}. Generated by ARS. The link expires on its own; write to us if you need a fresh one.`,
  });

  const ids: string[] = [];
  for (const d of docs) {
    const rowId = crypto.randomUUID();
    ids.push(rowId);
    await recordSend(c.env.DB, {
      id: rowId, kind: d.kind, docId: d.id, docNo: d.built.docNo,
      channel: 'email', to, status: 'sending', linkId: token, by: { sub: u.sub, name: u.name },
    });
  }

  const result = await deliverMail(c.env, {
    from, to: [to], replyTo, subject, html,
    text: `${message}\n\n${titles.map((t) => `· ${t}`).join('\n')}\n\n${link}\n\nThe same document is attached as a PDF.`,
    attachments,
  });

  for (const rowId of ids) await markSend(c.env.DB, rowId, result.ok ? 'sent' : 'failed', result.error || null);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'document', primary.id, result.ok ? 'send' : 'send_failed',
    `${u.name || 'user'} ${result.ok ? 'mailed' : 'failed to mail'} ${titles.join(', ')} to ${to}${result.ok ? '' : ` - ${String(result.error || '').slice(0, 120)}`}`);

  if (!result.ok) {
    return c.json({ ok: false, error: 'mail_failed', message: result.error || 'The mail provider refused it', link, ...await receipt(c) }, 502);
  }
  return c.json({ ok: true, channel: 'email', to, link, expiresAt, titles, ...await receipt(c) });
});

/** The last send per document, so a list can say "sent" without N requests. */
app.get('/api/docs/sends', async (c) => {
  const denied = guard(c, 'order');
  if (denied && !(c.get('caps') as any)?.send) return denied;
  // One small read for the whole session: the last send of every document (the
  // chip on a list, the line above a sheet) and the pencil marks on every sheet.
  // Both are tiny - a row per edited document, a row per send - and both make
  // opening a document instant instead of a round trip that repaints the paper
  // under the reader.
  const { results } = await c.env.DB
    .prepare('SELECT doc_kind, doc_id, fields, updated_at, updated_by_name FROM doc_edits')
    .all<any>();
  return c.json({
    ok: true,
    sends: await lastSends(c.env.DB),
    edits: (results || []).map((r) => ({
      kind: r.doc_kind, id: r.doc_id, fields: JSON.parse(r.fields || '{}'),
      updated_at: r.updated_at, updated_by_name: r.updated_by_name,
    })),
  });
});
}

