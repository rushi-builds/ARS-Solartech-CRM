/**
 * Field-ops and assistant routes: department people and the
 * dispatch book (import, lines, stage and POD updates), and the
 * AI assistant endpoints (chat, notice suggestions, acts).
 *
 * Extracted from worker.ts (routes slice R7). Each register
 * function is called from worker.ts at exactly the position its
 * handlers used to occupy, so global route registration order is
 * unchanged. Handlers are verbatim.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import { aiActionOf, chatContext, roughTokens } from './ai-context';
import type { ChatFacts } from './ai-context';
import {
  designDelegationGrant, floorAssignmentGrant, isEligibleStageAssignee, mayAssignStage, orderIsClosedOrComplete, orderStatusStopsWorkflow, stageRequestFrom, workflowOrderForAction,
} from './assign';
import { hashPassword, passwordProblem, validEmail } from './auth';
import {
  addDeptPerson, addOrderNote, assignStage, can, canSeeActivity, cleanDeptList, createStageRequests, createUser, dashboard, deleteDeptPerson, deleteOrder, deleteUserAccount, departmentsOf, enrich, findUserByEmail, fyPrefix, getLead, getSettings, getUser, isRootAdmin, listEvents, listLeads, listQuotes, logEvent, nextId, readAssignees, saveCustomer, saveDispatch, saveOrder, setPassword, setStage, updateUser, workload, AI_PROVIDERS, aiKeyRows, deleteAiKey, saveAiKey, setPhoto,
} from './db';
import type { Action, Role, StageAssignee, StageRequestKind, User } from './db';
import { date, deptName, num, str } from './helpers';
import { guard, jsonBody } from './http-helpers';
import { timedFetch } from './mail-send';
import { notifyUser } from './notify';
import { STAGES, STAGE_META, sameDept, todayISO, validDate } from './plan';
import type { Settings, StageKey } from './plan';
import { resolveUserRef } from './profile';
import { receipt } from './receipt';
import { derivedData, escalations } from './roster';
import {
  LEAD_STAGES, leadFunnel, leadIsOpen, leadOverdue, leadStageLabel, leadStageOf, leadValue, salesDenied, shopRatePerKwp,
} from './sales';
import { ROLES, forClient, roleValue, snapshot } from './snapshot';
import { aiNoticeIdeas, aiReady } from './wording';
import type { AiEnv } from './wording';
import { deleteDispatch } from './db';
export function registerDeptDispatchRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- department people
app.post('/api/dept-people', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c);
  const dept = deptName(body.dept);
  if (!dept) return c.json({ error: 'dept_required', message: 'Pick a department first' }, 400);
  const name = str(body.name, 80);
  const email = str(body.email, 120);
  const phone = str(body.phone, 30);
  if (!name && !email && !phone) {
    return c.json({ error: 'name_required', message: 'Enter a name, email or mobile' }, 400);
  }
  const me: User = c.get('user');
  await addDeptPerson(c.env.DB, { id: crypto.randomUUID(), dept, name, email, phone });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dept', dept, 'person_add',
    `${name || email || phone} added to ${dept}`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.delete('/api/dept-people/:id', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const id = c.req.param('id');
  const me: User = c.get('user');
  await deleteDeptPerson(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dept', id, 'person_remove', 'Department contact removed');
  return c.json({ ok: true, ...await receipt(c) });
});

// ---------------------------------------------------------------- dispatches
app.post('/api/dispatches', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const body = await jsonBody(c);
  const orderId = str(body.order_id, 40);
  if (!orderId) return c.json({ error: 'order_required' }, 400);
  const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(orderId).first();
  if (!order) return c.json({ error: 'order_not_found' }, 404);
  const qty = num(body.qty);
  if (qty === null || qty <= 0) return c.json({ error: 'qty_required' }, 400);

  const id = str(body.id, 40) || (await nextId(c.env.DB, 'DSP-', 'dispatches'));
  await saveDispatch(c.env.DB, { ...body, id, order_id: orderId, qty }, c.get('user').sub, true);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'create',
    `${qty} MT for ${orderId}${body.invoice ? ' (invoice ' + body.invoice + ')' : ''}`);
  return c.json({ ok: true, id, ...await receipt(c) });
});

/**
 * Import a lorry sheet.
 *
 * The dispatch log is filled from paperwork that already exists - a row per
 * invoice in the transporter's sheet, or in the shop's own. Typing fourteen
 * rows by hand is how a log ends up a week behind, so the same CSV that the
 * office keeps can be handed over as is: an order id, a quantity and an
 * invoice are enough to record a dispatch, and the rest is filled in when it
 * is known.
 *
 * Rows are checked one at a time and reported one at a time. A bad row does not
 * stop the import and does not get a guessed order id: it comes back in
 * `problems` with the reason, and the rows around it are saved.
 */
app.post('/api/dispatches/import', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  const u: User = c.get('user');
  const dryRun = body.dryRun === true;
  const created: string[] = [];
  const problems: { row: number; text: string; reason: string }[] = [];
  // One read for the order book, not one per row: an import of two hundred
  // rows would otherwise be two hundred queries.
  const known = new Set(
    ((await c.env.DB.prepare('SELECT id FROM orders').all<{ id: string }>()).results || []).map((r) => r.id),
  );
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const orderId = str(r.order_id, 40).toUpperCase();
    const label = `${orderId || 'row ' + (i + 1)}${r.invoice ? ' · ' + String(r.invoice).slice(0, 20) : ''}`;
    if (!orderId) {
      problems.push({ row: i + 1, text: label, reason: 'No order id' });
      continue;
    }
    if (!known.has(orderId)) {
      problems.push({ row: i + 1, text: label, reason: `Order ${orderId} is not in the order book` });
      continue;
    }
    const qty = num(r.qty);
    if (qty === null || qty <= 0) {
      problems.push({ row: i + 1, text: label, reason: 'Quantity must be a number above zero' });
      continue;
    }
    for (const k of ['pdate', 'adate']) {
      if (r[k] && !validDate(r[k])) {
        problems.push({ row: i + 1, text: label, reason: `${k} "${String(r[k]).slice(0, 24)}" is not a date` });
      }
    }
    if (dryRun) continue;
    try {
      const id = await nextId(c.env.DB, 'DSP-', 'dispatches');
      await saveDispatch(c.env.DB, {
        id,
        order_id: orderId,
        batch: str(r.batch, 40),
        qty,
        pdate: validDate(r.pdate) ? r.pdate : null,
        adate: validDate(r.adate) ? r.adate : null,
        vehicle: str(r.vehicle, 40),
        transporter: str(r.transporter, 80),
        invoice: str(r.invoice, 60),
        eway: str(r.eway, 40),
        lr: str(r.lr, 40),
        remarks: str(r.remarks, 300),
      }, u.sub, true);
      created.push(id);
    } catch {
      problems.push({ row: i + 1, text: label, reason: 'Could not be saved' });
    }
  }
  const summary = dryRun
    ? `${rows.length} rows checked, ${problems.length} problem(s)`
    : `${created.length} dispatch${created.length === 1 ? '' : 'es'} imported, ${problems.length} problem(s)`;
  if (!dryRun) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', null, 'import', summary);
  }
  return c.json({
    ok: true,
    dryRun,
    checked: rows.length,
    created: created.length,
    ids: created,
    problems,
    ...(dryRun ? {} : await receipt(c)),
  });
});

app.patch('/api/dispatches/:id', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const id = c.req.param('id');
  const body = await jsonBody(c);
  await saveDispatch(c.env.DB, { ...body, id }, c.get('user').sub, false);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'update', `${u.name || 'user'} updated dispatch ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});
}

type AiLeadRow = any;

/**
 * The enquiry book the way the Sales page reads it - whole-book totals from its
 * own funnel, plus compact rows with no phone and no email. The assistant must
 * never be handed a phone number: it does not need one to answer, and a number
 * the model has seen it can hand back to anybody. `null` means this account may
 * not see Sales & CRM at all, and the assistant says so instead of guessing.
 */
async function aiLeadFacts(c: any, today: string) {
  if (salesDenied(c)) return null;
  const settings = await getSettings(c.env.DB);
  const ratePerKwp = shopRatePerKwp(settings);
  const rows = (await listLeads(c.env.DB)) as AiLeadRow[];
  const quotes = await listQuotes(c.env.DB);
  const quotedById = new Map(quotes.map((q: any) => [String(q.id), Number(q.total) || 0]));
  const mk = (r: AiLeadRow) => ({ ...r, quoted: r.quote_id ? quotedById.get(String(r.quote_id)) || 0 : 0 });
  const book = rows.map(mk);
  const funnel = leadFunnel(book as any, today, ratePerKwp);
  const byKey = funnel.by || {};
  const month = today.slice(0, 7);
  const open = book.filter((r) => leadIsOpen(leadStageOf(r.stage)));
  let hot = 0; let newThisMonth = 0; let wonThisMonth = 0; let lostThisMonth = 0; let wonValue = 0;
  for (const r of book) {
    if (leadIsOpen(leadStageOf(r.stage)) && /^(high|hot)$/i.test(String(r.priority || ''))) hot++;
    if (String(r.enquiry_on || '').slice(0, 7) === month) newThisMonth++;
    if (leadStageOf(r.stage) === 'won') {
      if (String(r.won_on || r.enquiry_on || '').slice(0, 7) === month) wonThisMonth++;
      wonValue += Number(leadValue(r as any, ratePerKwp).amount) || 0;
    }
    if (leadStageOf(r.stage) === 'lost' && String(r.lost_on || r.enquiry_on || '').slice(0, 7) === month) lostThisMonth++;
  }
  const compact = (r: AiLeadRow) => {
    const stage = leadStageOf(r.stage);
    const ownerName = String(r.owner_name || '').trim();
    const owner = /^\d/.test(ownerName) ? null : ownerName || null;   // a sub that got stored by mistake reads as one
    return {
      no: String(r.no || r.id || ''), prospect: String(r.prospect || ''), stage: leadStageLabel(stage),
      open: leadIsOpen(stage),
      priority: r.priority != null ? String(r.priority) : null,
      kwp: r.kwp != null && Number(r.kwp) > 0 ? Number(r.kwp) : null,
      mt: r.mt != null && Number(r.mt) > 0 ? Number(r.mt) : null,
      value: Number(leadValue(r as any, ratePerKwp).amount) || null,
      next: r.follow_up_on ? String(r.follow_up_on).slice(0, 10) : null,
      overdue: leadOverdue(r as any, today) !== null,
      owner, city: r.city != null ? String(r.city) : null, structure: r.structure_type != null ? String(r.structure_type) : null,
    };
  };
  const ordered = [...open.map(compact), ...book.filter((r) => !leadIsOpen(leadStageOf(r.stage))).map(compact)].slice(0, 400);
  return {
    total: book.length, open: funnel.inPlay, won: funnel.won, lost: funnel.lost, winRate: funnel.winRate,
    stages: LEAD_STAGES.map((s) => ({ label: s.label, n: Number(byKey[s.key]?.count) || 0 })).filter((s) => s.n > 0),
    overdue: funnel.overdue, dueToday: funnel.dueToday, noDate: funnel.undated, hot,
    newThisMonth, wonThisMonth, lostThisMonth,
    pipeline: { value: funnel.inPlayAmount, mt: open.reduce((t, r) => t + (Number(r.mt) || 0), 0), kwp: open.reduce((t, r) => t + (Number(r.kwp) || 0), 0) },
    wonValue, rows: ordered,
  };
}

/**
 * What each person has created, per day, for the last two weeks - orders, enquiries,
 * customers, dispatches. Anyone who can see anyone's activity gets the whole square;
 * without that view, just their own creations, which are their business.
 */
async function aiAddedFacts(c: any, today: string) {
  const me: User = c.get('user');
  const ownOnly = !canSeeActivity(me);
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 14);
  const since = from.toISOString().slice(0, 10);
  // listEvents caps one page at 500; page through the fortnight until a short page says the end.
  const events: any[] = [];
  for (let before: number | undefined; ; ) {
    const page = (await listEvents(c.env.DB, { from: since, limit: 500, before })) as any[];
    events.push(...page);
    if (page.length < 500) break;
    const lastId = Number(page[page.length - 1]?.id) || 0;
    if (!lastId) break;
    before = lastId;
    if (events.length >= 4000) break;
  }
  const by = new Map<string, { day: string; who: string; orders: number; enquiries: number; customers: number; dispatches: number }>();
  for (const e of events as any[]) {
    const action = String(e.action || '');
    if (!/^(create|created)$/.test(action)) continue;
    const day = String(e.at || e.day || '').slice(0, 10);   // first ten chars are the day, whichever format the row carries
    if (!day || day < since) continue;
    const entity = String(e.entity || '').toLowerCase();
    const key = entity === 'order' ? 'orders' : entity === 'lead' ? 'enquiries' : entity === 'customer' ? 'customers' : entity === 'dispatch' ? 'dispatches' : null;
    if (!key) continue;
    if (ownOnly && String(e.sub || '') !== me.sub) continue;
    const tag = `${day}|${String(e.sub || '')}`;
    const row = by.get(tag) || { day, who: String(e.name || '').trim() || 'someone', orders: 0, enquiries: 0, customers: 0, dispatches: 0 };
    row[key] += 1;
    by.set(tag, row);
  }
  return { own: ownOnly, rows: [...by.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(0, 400) };
}

/**
 * The app itself, held from registration so a helper can run one of our own
 * routes in-process. Set once at startup; the handler closure it points at is
 * the same one every request arrives through.
 */
let AI_APP: any = null;

/**
 * Run one of our own routes as this user, exactly as the page would: same
 * session, same permission checks, same validation, same notices and handovers.
 * The sub-request keeps this request's own origin and cookie, so the auth and
 * origin guards see the very same caller - the assistant cannot do anything
 * the person's own clicks cannot, and nothing the clicks refuse.
 */
async function viaRoute(c: any, method: string, path: string, payload?: any) {
  if (!AI_APP) throw new Error('The assistant could not reach the app routes. Nothing was done.');
  const origin = new URL(c.req.url).origin;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const cookie = c.req.header('cookie');
  if (cookie) headers.cookie = cookie;
  const referer = c.req.header('origin') || origin;
  headers.origin = referer;
  const forwardedFor = c.req.header('x-forwarded-for');
  if (forwardedFor) headers['x-forwarded-for'] = forwardedFor;
  const init: any = { method, headers };
  if (payload !== undefined) init.body = JSON.stringify(payload);
  let ctx: any;
  try { ctx = c.executionCtx; } catch { ctx = undefined; }
  const res = await AI_APP.fetch(new Request(origin + path, init), c.env, ctx);
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = { message: text }; }
  return { res, body, message: String((body && body.message) || '') };
}

const AI_LEAD_FIELDS = ['prospect', 'phone', 'whatsapp', 'email', 'city', 'state', 'kwp', 'mt', 'structure_type', 'source', 'priority', 'enquiry_on', 'follow_up_on', 'note', 'contact', 'designation', 'company', 'requirement', 'expected_on'];

/** The enquiry a person means: by its LD number, or by company name. Two matches are a question, not a guess. */
async function aiLeadByRef(c: any, ref: unknown) {
  const want = String(ref ?? '').trim();
  if (!want) throw new Error('Which enquiry? Give the LD number or the company name.');
  const rows = (await listLeads(c.env.DB)) as AiLeadRow[];
  const exact = rows.find((r) => String(r.no || '').toLowerCase() === want.toLowerCase() || String(r.id || '') === want);
  if (exact) return exact;
  const norm = (s: unknown) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ' ')
    .replace(/\b(pvt|private|limited|ltd|llp|inc|and|sons|brothers|enterprises|enterprise|company|co|industries|industry|pune|india|maharashtra)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const plain = (s: unknown) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ' ');
  const matches = (name: unknown) => {
    const n = norm(name);
    const p = plain(name);
    const q = norm(want);
    const qp = plain(want);
    return !!n && ((q.length >= 3 && n.includes(q)) || (p.length >= 3 && p.includes(qp)) || (n.length >= 3 && q.includes(n)));
  };
  const found = rows.filter((r) => matches(r.prospect) || matches(r.contact));
  if (!found.length) throw new Error(`No enquiry matches “${want}”. Nothing was done.`);
  if (found.length > 1) {
    const list = found.slice(0, 6).map((r) => `${r.no || r.id} (${leadStageLabel(leadStageOf(r.stage))}: ${r.prospect})`).join(', ');
    throw new Error(`More than one enquiry matches “${want}” (${list}). Ask which one, by its LD number - nothing was done.`);
  }
  return found[0];
}

const AI_ORDER_FIELDS = ['id', 'customer', 'project', 'customer_id', 'structure_type', 'kwp', 'mt', 'po_number', 'po_date', 'due_date', 'priority', 'site_location', 'contact_person', 'contact_phone', 'rate_kw', 'rate_kg', 'quantity', 'design_ready', 'designers', 'reference', 'assigned_to', 'notes', 'source', 'value'];

/** What an order needs before the plant can work on it. One list, so there is one place to change it. */
function aiOrderMissing(p: any) {
  const missing: string[] = [];
  if (!String(p.customer || '').trim()) missing.push('the customer');
  if (!String(p.structure_type || '').trim()) missing.push('the structure type');
  const kwp = Number(p.kwp); const mt = Number(p.mt);
  if (!((isFinite(kwp) && kwp > 0) || (isFinite(mt) && mt > 0))) missing.push('the size (kWp or MT)');
  if (!p.due_date || !validDate(p.due_date)) missing.push('a due date (a real date, like 2099-03-01)');
  return missing;
}

async function aiEnquiryAct(c: any, act: string, p: any) {
  if (act === 'create_enquiry') {
    const prospect = str(p.prospect || p.company || p.customer, 120);
    const fields = Object.fromEntries(AI_LEAD_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    if (prospect) fields.prospect = prospect;
    else delete fields.prospect;
    if (p.contact) fields.contact = p.contact;
    if (p.city) fields.city = p.city;
    const rawPhone = String(p.phone ?? '').trim();
    if (rawPhone) {
      const phone = rawPhone.replace(/[^0-9]/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      const missing: string[] = [];
      if (!prospect) missing.push('the company or customer name');
      if (phone.length !== 10) missing.push('a phone number with ten digits (this one reads as ' + phone.length + ')');
      if (missing.length) {
        throw new Error('An enquiry needs ' + missing.join(', ') + '. Nothing was added. What it has so far: ' + (prospect ? `company “${prospect}”` : 'no company') + (phone ? `, phone …${phone.slice(-4)}` : ', no phone') + '.');
      }
      fields.phone = phone;
    } else if (p.no_phone === true) {
      delete fields.phone;
    } else {
      const missing: string[] = [];
      if (!prospect) missing.push('the company or customer name');
      if (fields.prospect) missing.push('the phone number, or say there is no phone');
      throw new Error('An enquiry needs ' + (missing.length ? missing.join(', ') : 'the company or customer name') + '. Nothing was added. What it has so far: ' + (prospect ? `company “${prospect}”` : 'no company') + ', no phone.');
    }
    const r = await viaRoute(c, 'POST', '/api/leads', fields);
    if (!r.res.ok) throw new Error(r.message || `The Sales route refused it (${r.res.status}). Nothing was added.`);
    const id = String((r.body && (r.body.id || (r.body.lead && r.body.lead.id) || (r.body.saved && r.body.saved.id))) || '');
    const row = id ? await getLead(c.env.DB, id) : null;
    return { ok: true, id: String((row && (row.no || row.id)) || id || '') || undefined };
  }
  if (act === 'update_enquiry' || act === 'follow_up_enquiry' || act === 'move_enquiry') {
    const lead = await aiLeadByRef(c, p.ref || p.id);
    const no = String(lead.no || lead.id);
    if (act === 'update_enquiry') {
      const fields = Object.fromEntries(AI_LEAD_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
      delete fields.stage;
      // The Sales route is one upsert: the id says which enquiry, the fields say what changes.
      const r = await viaRoute(c, 'POST', '/api/leads', { ...fields, id: lead.id });
      if (!r.res.ok) throw new Error(r.message || 'The Sales route refused the change. Nothing was changed.');
      return { ok: true, id: no };
    }
    if (act === 'follow_up_enquiry') {
      const r = await viaRoute(c, 'POST', `/api/leads/${lead.id}/follow`, { note: p.note, next_on: p.next_on || p.next || p.follow_up_on });
      if (!r.res.ok) throw new Error(r.message || 'The Sales route refused the call note. Nothing was logged.');
      return { ok: true, id: no };
    }
    const r = await viaRoute(c, 'POST', `/api/leads/${lead.id}/stage`, { stage: p.to || p.stage, next_on: p.next_on || p.next || p.follow_up_on || '', reason: p.reason || p.lost_reason || '' });
    if (!r.res.ok) throw new Error(r.message || 'The Sales route refused the stage change. Nothing was moved.');
    return { ok: true, id: no };
  }
  throw new Error('Unknown enquiry action');
}

export function registerAiRoutes(app: Hono<Ctx>) {
  AI_APP = app;
  // ---- Plugin keys (Settings, Connections, Plugins) ----------------------
  // A key pasted into the Plugins page lands in ai_keys and is never read
  // back: every answer carries the last four characters and nothing else.
  // Providers saved here drive the chat below when no Worker secret is set;
  // every other service simply keeps its key ready to be read.
  const PLUG_SLUGS = new Set([
    ...Object.keys(AI_PROVIDERS),
    'github', 'gitlab', 'bitbucket', 'cloudflare', 'vercel', 'netlify', 'railway', 'render',
    'flydotio', 'sentry', 'linear', 'slack', 'discord', 'telegram', 'whatsapp', 'gmail',
    'microsoftteams', 'microsoftoutlook', 'notion', 'airtable', 'stripe', 'figma', 'dropbox',
    'hubspot', 'zendesk', 'atlassian', 'shopify', 'supabase', 'zoom', 'heroku', 'digitalocean',
    'docker', 'googledrive',
  ]);
  const plugView = async (c: any) => {
    const rows = await aiKeyRows(c.env.DB).catch(() => ({} as Record<string, any>));
    return {
      canEdit: true,
      keys: Object.values(rows).map((r: any) => ({
        slug: r.slug,
        label: r.label || '',
        model: r.model || '',
        connected: true,
        last4: String(r.secret || '').slice(-4),
        at: r.updated_at,
      })),
    };
  };
  app.get('/api/ai/keys', async (c) => {
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (!caps.conn) return c.json({ error: 'forbidden', message: 'Only an admin can manage connection keys.' }, 403);
    return c.json(await plugView(c));
  });
  app.post('/api/ai/keys', async (c) => {
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (!caps.conn) return c.json({ error: 'forbidden', message: 'Only an admin can save connection keys.' }, 403);
    const me: User = c.get('user');
    const body = await jsonBody(c);
    const slug = str(body.slug, 40).toLowerCase();
    const secret = String(body.key || '').trim();
    if (!PLUG_SLUGS.has(slug)) return c.json({ error: 'bad_service', message: 'That service is not in the catalog.' }, 400);
    if (secret.length < 8 || secret.length > 600) return c.json({ error: 'bad_key', message: 'Paste the whole key (at least 8 characters).' }, 400);
    await saveAiKey(c.env.DB, slug, secret, str(body.label, 80) || null, str(body.model, 80) || null, me.sub);
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'settings', 'ai_keys', 'saved', `Saved the ${slug} connection key`);
    return c.json(await plugView(c));
  });
  app.delete('/api/ai/keys/:slug', async (c) => {
    const caps: Record<string, boolean> = c.get('caps') || {};
    if (!caps.conn) return c.json({ error: 'forbidden', message: 'Only an admin can remove connection keys.' }, 403);
    const me: User = c.get('user');
    const slug = String(c.req.param('slug') || '').toLowerCase();
    await deleteAiKey(c.env.DB, slug);
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'settings', 'ai_keys', 'removed', `Removed the ${slug} connection key`);
    return c.json(await plugView(c));
  });   // viaRoute runs the app's own routes in-process, as this user
// ---------------------------------------------------------------- AI assistant
// Floating assistant. Data goes to an OpenAI-compatible endpoint with the
// owner's own key (server-side only); the browser never sees the key.
app.post('/api/ai/chat', async (c) => {
  // A Worker secret wins; a provider key saved in Settings, Connections,
  // Plugins is the same switch, so the office can point the assistant at
  // another provider without a deploy.
  const envKey = String(c.env.OPENAI_API_KEY || '').trim();
  const savedProviders = await aiKeyRows(c.env.DB).catch(() => ({} as Record<string, any>));
  const savedAiSlug = !envKey
    ? ['openai', 'anthropic', 'gemini'].find((s) => String(savedProviders[s]?.secret || '').trim())
    : null;
  const savedAi = savedAiSlug ? { slug: savedAiSlug, ...AI_PROVIDERS[savedAiSlug], row: savedProviders[savedAiSlug] } : null;
  const key = envKey || (savedAi ? String(savedAi.row.secret) : '');
  if (!key) {
    return c.json(
      { error: 'ai_not_configured', message: 'The assistant is not switched on. Add OPENAI_API_KEY to the Worker secrets, or save a provider key in Settings, Connections, Plugins.' },
      400,
    );
  }
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const message = str(body.message, 4000);
  if (!message) return c.json({ error: 'empty', message: 'Type a question first' }, 400);
  // A hard ceiling per person per day. The assistant is the owner's own key, and
  // an uncapped chat box is an uncapped bill. Counted from the audit trail, so it
  // needs no new table and resets with the day the office is on.
  // Configurable so a deployment (or a test) can tighten it without a rebuild.
  const AI_DAY_LIMIT = Math.max(1, Number((c.env as any).AI_DAY_LIMIT) || 250);
  const aiDay = todayISO();
  const aiDayEnd = new Date(`${aiDay}T00:00:00.000Z`);
  aiDayEnd.setUTCDate(aiDayEnd.getUTCDate() + 1);
  const askedToday = await c.env.DB
    .prepare("SELECT COUNT(*) AS n FROM events WHERE actor_sub = ? AND entity = 'ai' AND action = 'chat' AND at >= ? AND at < ?")
    .bind(me.sub, aiDay, aiDayEnd.toISOString().slice(0, 10))
    .first<{ n: number }>();
  if ((askedToday?.n || 0) >= AI_DAY_LIMIT) {
    return c.json({
      error: 'ai_limit',
      message: `You have used today's ${AI_DAY_LIMIT} questions. Ask again tomorrow - the rest of the app is not limited.`,
    }, 429);
  }

  const history = Array.isArray(body.history)
    ? body.history.slice(-6).map((m: any) => ({
      role: m && m.role === 'assistant' ? 'assistant' : 'user',
      content: String((m && m.content) || '').slice(0, 600),
    }))
    : [];

  const t = message.trim().toLowerCase();
  // Short, or it is not one: "hello, kitne order late hai" is a question.
  const isGreeting = t.split(/\s+/).length <= 3 && /^(hi|hello|hey|hiya|yo|hola|namaste|sup|ok|okay|thanks|thank you|bye|good (morning|evening|afternoon|night))\b/.test(t);
  // A greeting is the only thing that skips the data. "aaj ki date" is three
  // words and a real question, and the old `t.length <= 8` rule answered it with
  // an empty snapshot - which is how the assistant became famous for not knowing
  // what day it was.
  const quick = isGreeting;
  let today = todayISO();
  let snap: any = null;
  if (!quick) {
    const data = await derivedData(c.env.DB);
    today = data.today;
    snap = {
      today: data.today, settings: data.settings, deptPeople: data.people,
      dashboard: data.dashboard, orders: data.orders.map(forClient),
      workload: data.workload, escalations: data.escalations,
    };
  }
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const weekday = dayNames[new Date(today + 'T00:00:00Z').getUTCDay()] || '';
  const clock = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 16);
  const myCaps = (c.get('caps') || {}) as Record<string, boolean>;
  let facts: ChatFacts | null = null;
  try {
  if (snap) {
    // Who did what, and on which day, is the answer to "kis bande ne kya kiya".
    // Without the Activity screen a person gets their own actions and no more.
    const fullTrail = canSeeActivity(me, snap.settings.access, snap.settings.accessPeople, snap.settings.accessDept);
    facts = {
      today, day: weekday, clock, fullTrail,
      me: { name: me.name, role: me.role, depts: departmentsOf(me), can: Object.keys(myCaps).filter((k) => myCaps[k]) },
      kpis: snap.dashboard.kpis as any,
      orders: snap.orders,
      people: snap.deptPeople.filter((p) => p.sub).map((p) => ({ sub: p.sub, name: p.name || p.email, dept: p.dept, stages: p.can || [] })),
      workload: snap.workload.rows,
      escalations: snap.escalations,
      activity: (await listEvents(c.env.DB, fullTrail ? { limit: 40 } : { limit: 40, actor: me.sub })).map((e: any) => ({
        day: String(e.at || '').slice(0, 10),
        time: String(e.at || '').slice(11, 16),
        who: e.actor_name || 'system',
        action: e.action,
        what: e.detail,
        on: e.entity_id || e.entity,
      })),
      leads: await aiLeadFacts(c, today),
      added: await aiAddedFacts(c, today),
    };
  }
  } catch {
    return c.json(
      { error: 'ai_unavailable', message: 'The assistant data could not be read just now. Send the question again.' },
      503,
    );
  }

  // Any OpenAI-compatible endpoint works; the default is OpenAI itself, so no
  // third-party host is baked into the deployment.
  const base = savedAi && !envKey ? savedAi.base : String(c.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const primary = savedAi && !envKey
    ? String(savedAi.row.model || savedAi.model)
    : String(c.env.AI_MODEL || 'openai/gpt-oss-120b');
  const fallback = savedAi && !envKey ? primary : String(c.env.AI_FALLBACK_MODEL || (c.env as any).AI_MODEL1 || 'openai/gpt-oss-20b');
  /**
   * The model a greeting goes to.
   *
   * "hi" spent two minutes on a reasoning model, which is absurd: there is
   * nothing to reason about. An instant model answers a greeting in a few
   * hundred milliseconds, and because the name is configuration (`AI_MODEL_FAST`)
   * a deployment on a provider that does not know it simply fails over to the
   * primary below instead of being stuck with this one.
   */
  const instant = savedAi && !envKey ? primary : String((c.env as any).AI_MODEL_FAST || 'openai/gpt-oss-20b');

  /**
   * The system prompt, short and long.
   *
   * The long one teaches the JSON action contract; it is about 700 tokens of
   * instruction before the model has read a single word of the question, and
   * that is most of the wait on a short question. The short one is for questions
   * whose answer is a sentence.
   */
  // Not one changing character in here, the clock included: a provider that caches
  // a repeated opening reads it faster and does not count it against the limit.
  const SYSTEM_LONG = () =>
    'You are Buffy, the ARS software assistant inside the "Order to Dispatch" app. ' +
    'The snapshot below starts with NOW, the date and time. Use that date for every question about ' +
    'today, tomorrow, yesterday, "aaj", "kal", the day name or the date - answer those in plain ' +
    'words, never as JSON. ' +
    'You both answer and act. ' +
    'RULES: be short and factual (two or three sentences); name the order id, the stage, the department ' +
    'and the dates; never invent an order, a person, a date or a number; if the snapshot does not hold ' +
    'the answer, say so in one line and ask for the one detail you need. ' +
    'Each list says how many of how many rows it shows; for "how many" use the whole-book totals, never a count of rows. ' +
    'YOU ALSO KNOW THINGS beyond this app. Answer general solar and structure questions from your own ' +
    'knowledge - kWp and unit maths, module and inverter sizing, DC/AC ratio, MMS and module-mounting ' +
    'structures, roof vs ground mount, wind and snow load, galvanised vs painted steel, tilt and spacing, ' +
    'cable and earthing practice, net metering, ALMM/BIS and HSN/GST basics - and say plainly that it is ' +
    'general guidance when it is not read from the app. You also know how this app works, so answer ' +
    '"yeh kaise hota hai" questions: WHERE THE APP KEEPS THINGS: Dashboard (today, late orders, approvals); ' +
    'Orders (search, filters, New order, Import Excel, the order drawer with all stages); Customers (master ' +
    'with GSTIN); Dispatch (batches, lorry, invoice); Planning (working days, capacity, holidays, ' +
    'overrides); Reports (A4 registers, per-order sheet and PDF); Activity (the audit trail: who changed ' +
'SALES & CRM: the data carries an enquiry (leads) book - whole-book totals (total, open, won, lost, win rate, ' +
    'overdue follow-ups, due today, no date, high priority open, this month, open pipeline, won value, open by stage) ' +
    'and, when the question is about enquiries, compact enquiry rows (LD number, company, stage, priority, size, steel, ' +
    'value, next call, owner, city, structure). The totals ride along on every question, so answer from them even when ' +
    'no rows are shown. An enquiry row never carries a phone number or an email - never invent one. If the data line says ' +
    'enquiries: not visible to this account, tell the person plainly in one line and do not guess the numbers. ' +
    'A won enquiry became an order; lose rate comes only from decided deals (won + lost). ' +
    'Addition: the data also carries an "added today" line and, when the question is about who added, fortnight rows ' +
    'of creations per person per day (orders, enquiries, customers, dispatches). Answer who-added questions from that line ' +
    'only; never name a person who is not in it, and if it says (this account only), say so. ' +
    'what and when, searchable by person, day and phrase); Users & roles (accounts, roles, departments, ' +
    'access requests); Settings (mail, AI, the access matrix by department). ' +
    'HOW WORK FLOWS: Sales handover (sal) -> Design (des) -> Drawing approval (apr) -> Materials (mat) -> ' +
    'Production start (ps) -> Production done (pf) -> QC (qc) -> Dispatch ready (dsp) -> Dispatch log (disp). ' +
    'A stage can hold two or three people (ticked in "Assigned to"); whoever is on it may mark it done. ' +
    'Somebody outside that team can only be ASKED (request) and the work is theirs after they accept. ' +
    'Sales handover is ticked automatically when an order is created, with the creator\'s name. ' +
    'At intake the form asks whether the drawing is ready and which designers are on it. ' +
    'ROLES: Owner (everything by role), Admin (accounts and the access matrix), Manager (approvals and ' +
    'every team), Editor (works its own department), Viewer (reads). Custom roles inherit the Editor ' +
    'scope. Access control can grant a person or a whole department any action or screen; a Management ' +
    'person works another department\'s step only when that grant exists. ' +
    'WHO DID WHAT: the "activity" list is the audit trail - person, day, time and what changed. Use it for ' +
    'questions like "kal kisne kya kiya", "Rushikesh ne aaj kya kiya" or "is order par kaun kaam kiya". ' +
    'If canSeeActivity is true the list is the whole plant\'s trail. If it is false the list holds only this ' +
    'account\'s own actions: answer from it, and say in one line that the full trail needs Activity access. ' +
    'When the user asks you to DO something - open a screen or an order, create, change or delete ' +
    'anything, mark a stage done or reopen it, assign somebody, ask somebody to take work, add a note, ' +
    'record a dispatch - reply with ONLY one JSON object and no prose and no code fences: ' +
    '{"act":"<action>","desc":"<one short human line saying what you are doing>","params":{...}} ' +
    'or {"actions":[{...},{...}]} when it genuinely takes more than one step. ' +
    'ACTIONS: open->{order_id}; goto->{page} (dashboard|orders|customers|dispatch|reports|users|settings|activity|planning|mail); ' +
    'create_order->{customer,project,structure_type,kwp,mt,po_date,conf_date,due_date,priority,sales_owner,remarks,design_ready,designers:[sub]}; ' +
    'import_orders->{orders:[create_order objects], incomplete_ok?} creates many orders in one go (max 20) when the user pastes a list; each is checked like create_order and failures come back per item. ' +
    'clear_photo->{sub?,email?,name?} removes a profile picture (the caller own when nobody is named). ' +
    'delete_enquiry->{id,confirm?} deletes an enquiry. ' +
    'DESTRUCTIVE acts - delete_order, delete_user, delete_enquiry - need confirm:true. Without it the server does not run them and returns needs_confirm with a preview: tell the user the preview in plain words, ask if you should go ahead, and resend with confirm:true only after they say yes. Never send confirm:true on your own. ' +
    'update_order->{id plus the fields to change}; delete_order->{id}; ' +
    'set_stage->{id,stage,date} (date null reopens the stage); assign_stage->{id,stage,subs:[sub]}; ' +
    'request_stage->{id,stage,subs:[sub],kind:"assign"|"transfer"}; ' +
    'create_customer->{name,contact,phone,email,gstin,city,state,pincode,address,notes}; update_customer->{id plus fields}; ' +
    'create_dispatch->{order_id,batch,qty,pdate,adate,vehicle,transporter,invoice,eway,lr,qc_ref,remarks}; ' +
    'create_user->{email,password,name,role,dept,phone}; update_user->{sub plus role/dept/active/phone/password}; delete_user->{sub}; ' +
    'add_note->{order_id,body,verdict:"pass"|"fail"|"review"}. ' +
    'create_enquiry->{prospect,phone,city,kwp,mt,structure_type,source,priority,enquiry_on,follow_up_on,note,contact}; ' +
    'update_enquiry->{ref (the LD number or the company) plus the fields to change}; ' +
    'follow_up_enquiry->{ref,note,next_on}; ' +
    'move_enquiry->{ref,to (new|contacted|quoted|negotiating|won|lost|closed),reason when lost,next_on}. ' +
    'ADDING AN ENQUIRY: an enquiry needs a company or customer name (prospect) and a phone number. If either is missing, ' +
    'ask ONE short question naming everything missing at once and stop - do NOT send create_enquiry yet. If the person says ' +
    'there is no phone, send create_enquiry with no_phone:true. When the phone is given, strip it to ten digits (91/0 prefix ' +
    'removed) before sending, and pass city/kwp/mt/priority/structure_type/source in the same step. ' +
    'An update_enquiry changes what is already typed, so the person confirms it once before it runs - the client asks. ' +
    'ADDING AN ORDER: an order needs a customer, a structure type, a size (kWp or MT) and a due date. If any is missing, ' +
    'ask ONE short question naming all the missing things at once and stop: do NOT send create_order yet. If the person ' +
    'says to add it anyway, send create_order with incomplete_ok:true. Turn a due date given in words (kal, parso, tomorrow, ' +
    'next Friday) into a real YYYY-MM-DD date from today in the data. ' +
    'STAGES: sal=sales handover, des=design, apr=drawing approval, mat=materials, ps=production start, ' +
    'pf=production done, qc=QC, dsp=dispatch ready, disp=dispatch log. ' +
    'Every date is YYYY-MM-DD. People are in the "people" list with their sub and the stages they may ' +
    'work - match a spoken name to that list and send that full name wherever an action says sub, or the id in [brackets] when one is shown. If a value an action needs ' +
    'is missing, ask one short question instead of guessing. ' +
    'The account you are talking to is the one in signedInAs; you can never do more than its "can" list, ' +
    'and the server will refuse anything beyond it.';
  const SYSTEM_SHORT = () =>
    `You are Buffy, the ARS software assistant. Today is ${weekday}, ${today}. ` +
    'Answer in one or two short sentences of plain English and never invent an order, a person or a date. ' +
    'If the user asks for something to be done, reply with the JSON action object instead of prose.';

  // What one request may weigh. Groq's base allowance is 8,000 tokens a minute for
  // each model, question and answer together; `AI_TPM` raises it on a larger plan.
  const reserve = quick ? 200 : 700;
  const allowance = Math.min(9000, (Number((c.env as any).AI_TPM) || 8000) * 0.7);
  const build = (tight: boolean) => {
    const system = quick ? SYSTEM_SHORT() : SYSTEM_LONG();
    let talk = tight ? [] : [...history];
    const fixed = () => roughTokens(system) + roughTokens(message) + reserve + talk.reduce((n: number, m: any) => n + roughTokens(m.content), 0);
    while (talk.length && fixed() > allowance - 800) talk = talk.slice(1);
    const room = tight ? 1500 : Math.max(1500, Math.min(20000, Math.floor((allowance - fixed()) * 2.4)));
    return [
      { role: 'system', content: system },
      ...(facts ? [{ role: 'system', content: 'ARS snapshot:\n' + chatContext(facts, message, room) }] : []),
      ...talk,
      { role: 'user', content: message },
    ];
  };

  const ask = async (m: string, ms: number, tight: boolean) => timedFetch(base + '/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: m,
        temperature: 0.2,
        // Reasoning models burn most of the output budget on internal thinking;
        // low effort + a small cap keeps a short answer inside the token window
        // and off the long reasoning loop. Other models reject the field outright,
        // so it is only sent to the ones that understand it.
        ...(/gpt-oss|deepseek-r1|\bo1|\bo3/i.test(m) ? { reasoning_effort: 'low' } : {}),
        max_tokens: reserve,
        messages: build(tight),
      }),
    }, ms);
  try {
    // A greeting is answered by the instant model, a real question by the primary.
    // Every attempt has a hard deadline of its own, so the worst case is about
    // half a minute - the two minutes this used to take came from a 45-second
    // attempt, a pause, and a second 45-second attempt after a question that had
    // already been answered badly once.
    // A model name that appears twice is one model: on a provider whose only fast
    // model is also its fallback (which is what this deployment runs), the old
    // list asked the same endpoint the same question twice before giving up. The
    // person paid for that in seconds and learned nothing.
    const order = [...new Set(quick ? [instant, primary, fallback] : [primary, fallback])];
    let res: Response | null = null;
    let used = order[0];
    let tight = false;
    let wait = 0;
    for (const model of order) {
      used = model;
      res = await ask(model, quick ? 12000 : 20000, tight);
      const status = res.status;
      if (res.ok) break;
      // A refused key is the same refusal on every model. Retrying it only makes
      // the person wait twice as long for the same sentence.
      if (status === 401 || status === 403) break;
      // Too big: the next try carries the essentials only. Too often: the next
      // model has an allowance of its own, and we remember how long this one asked for.
      if (status === 413) tight = true;
      if (status === 429) { const s = Number(res.headers.get('retry-after')) || 60; wait = wait ? Math.min(wait, s) : s; }
    }
    if (!res) return c.json({ error: 'ai_failed', message: 'The assistant could not be reached.' }, 502);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) {
        return c.json({
          error: 'ai_key_rejected',
          message: 'The assistant provider refused the key. Check the key saved in Settings, Connections, Plugins (or OPENAI_API_KEY and AI_BASE_URL on the Worker).',
        }, 502);
      }
      // The provider's own words name its account and its limits. They belong in the
      // log, not in the chat box.
      console.error('AI provider refused:', res.status, detail.slice(0, 300));
      if (res.status === 429 || res.status === 413) {
        const when = !wait ? 'in a minute' : wait < 90 ? `in ${Math.ceil(wait)} seconds` : `in about ${Math.ceil(wait / 60)} minutes`;
        return c.json({ error: 'ai_busy', message: `The assistant is busy. Ask again ${when}.` }, 503);
      }
      return c.json({ error: 'ai_failed', message: 'The assistant is not answering right now. Try again in a moment.' }, 502);
    }
    const data: any = await res.json();
    const raw = String(data?.choices?.[0]?.message?.content || '');
    if (!raw.trim()) return c.json({ error: 'ai_failed', message: 'The assistant gave no answer. Ask once more.' }, 502);
    const action = aiActionOf(raw);
    if (action) {
      // The model asked for a change: its words were the summary of the deed,
      // not an answer. The browser runs the call, so the person watches it happen.
      const first: any = 'actions' in action ? (action.actions || [])[0] : action;
      await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'chat', `asked to ${String(first && first.act)}`);
      return c.json({
        ok: true,
        reply: (first && first.desc) || 'Working on it…',
        action,
        meta: { model: used, act: first && first.act },
      });
    }
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'chat', message.slice(0, 120));
    return c.json({ ok: true, reply: raw.slice(0, 8000), meta: { model: used } });
  } catch (e) {
    console.error('AI chat error:', String((e as Error)?.stack || (e as Error)?.message || e));
    // A deadline we imposed is not a provider fault: say what happened in words
    // the person can act on instead of surfacing "The operation was aborted".
    const name = (e as Error)?.name || '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return c.json(
        { error: 'ai_timeout', message: 'The assistant took too long to answer. Try a shorter question, or ask again in a moment.' },
        504,
      );
    }
    return c.json({ error: 'ai_failed', message: String((e as Error)?.message || e) }, 502);
  }
});

/**
 * A few notice lines to choose from, from a theme the admin types.
 *
 * Suggestions only: this endpoint saves nothing. The picked line goes through
 * the ordinary notices save, which is validated like any other - so the model
 * can propose, but it cannot write to the team's mail on its own.
 */
app.post('/api/ai/notices', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c).catch(() => ({} as any));
  // `str()` returns undefined for a missing field, and `.trim()` on undefined is
  // a 500 where the person deserves a sentence telling them what to type.
  const theme = String(str(body?.theme, 80) || '').trim();
  if (!theme) {
    return c.json({ error: 'bad_request', message: 'Give a theme first - for example "lunch", "Diwali" or "safety".' }, 400);
  }
  const settings = await getSettings(c.env.DB);
  const configured = aiReady(c.env);
  if (!configured) {
    // Not an error the operator can fix by trying again: say what is missing.
    return c.json({ ok: true, configured: false, ideas: [] });
  }
  const ideas = await aiNoticeIdeas(c.env as AiEnv, {
    theme,
    existing: (settings.notify.notices || []).map((n) => n.text),
    count: 3,
  });
  return c.json({ ok: true, configured: true, ideas });
});

// ---------------------------------------------------------------- ai act
// The assistant proposes an action; this endpoint validates permissions
// server-side and executes it, so the AI can never do what the signed-in user
// could not do themselves.
app.post('/api/ai/act', async (c) => {
  const me: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  const body: any = await jsonBody(c).catch(() => ({}));
  const act: string = String(body.act || '');
  const desc: string = str(body.desc, 200) || '';
  const p = body.params || {};

  if (!act) return c.json({ error: 'bad_request', message: 'No action specified' }, 400);

  const run = async (): Promise<any> => {
    const openWorkflowOrder = async (id: string) => {
      const state = await workflowOrderForAction(c, id);
      if (!state.order) return null;
      if (state.response) {
        throw new Error('ORDER_CLOSED: This order is closed or complete and no longer accepts workflow actions.');
      }
      return state.order;
    };
    switch (act) {
      case 'delete_enquiry': {
        const id = str(p.id, 40);
        if (!id) throw new Error('Enquiry id required');
        const lead: any = await getLead(c.env.DB, id).catch(() => null);
        if (!lead) return { ok: false, id };
        if (p.confirm !== true) return { ok: false, needs_confirm: true, id, preview: `Delete enquiry ${id} (${String(lead.name || 'no name').slice(0, 60)}${lead.phone ? ', ' + String(lead.phone).slice(0, 20) : ''})? This cannot be undone.` };
        const r = await viaRoute(c, 'DELETE', `/api/leads/${id}`, undefined);
        if (!r.res.ok) throw new Error(r.message || `The enquiries route refused it (${r.res.status}). Nothing was deleted.`);
        return { ok: true, id };
      }
      case 'create_enquiry':
      case 'update_enquiry':
      case 'follow_up_enquiry':
      case 'move_enquiry': {
        return await aiEnquiryAct(c, act, p);
      }
      case 'create_order': {
        if (!caps.order) throw new Error('You cannot create orders');
        if (p.incomplete_ok !== true) {
          const missing = aiOrderMissing(p);
          if (missing.length) {
            throw new Error('An order needs ' + missing.join(', ') + '. Nothing was added. What it has so far: ' + [
              p.customer ? `customer "${String(p.customer).slice(0, 40)}"` : 'no customer',
              p.structure_type ? `structure "${String(p.structure_type).slice(0, 40)}"` : 'no structure type',
              (Number(p.kwp) > 0 || Number(p.mt) > 0) ? `size ${p.kwp || ''}${p.kwp && p.mt ? '/' : ''}${p.mt || ''}` : 'no size',
              p.due_date && validDate(p.due_date) ? `due ${String(p.due_date).slice(0, 10)}` : 'no due date',
            ].join(', ') + '.');
          }
        }
        const orderFields = Object.fromEntries(AI_ORDER_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
        const payload: any = { ...orderFields };
        if (!payload.id) {
          payload.id = await nextId(c.env.DB, fyPrefix(), 'orders');
        } else {
          const exists = await c.env.DB.prepare('SELECT 1 AS x FROM orders WHERE id = ?').bind(payload.id).first();
          if (exists) throw new Error(`Order ${payload.id} already exists. Nothing was added.`);
        }
        if (Array.isArray(payload.designers)) {
          payload.designers = payload.designers.slice(0, 8);
        }
        const r = await viaRoute(c, 'POST', '/api/orders', payload);
        if (!r.res.ok) throw new Error(r.message || `The Orders route refused it (${r.res.status}). Nothing was added.`);
        return { ok: true, id: String((r.body && (r.body.id || (r.body.order && r.body.order.id))) || payload.id || '') || undefined };
      }
      case 'import_orders': {
        if (!caps.order) throw new Error('You cannot create orders');
        const items = Array.isArray(p.orders) ? p.orders.slice(0, 20) : [];
        if (!items.length) throw new Error('No orders to import. Send the list as orders:[...].');
        const created: string[] = [];
        const failed: any[] = [];
        for (let i = 0; i < items.length; i += 1) {
          const one: any = items[i] && typeof items[i] === 'object' ? items[i] : {};
          const who = String(one.customer || '').slice(0, 40) || undefined;
          try {
            if (p.incomplete_ok !== true) {
              const missing = aiOrderMissing(one);
              if (missing.length) { failed.push({ at: i + 1, customer: who, error: 'Needs ' + missing.join(', ') }); continue; }
            }
            const fields = Object.fromEntries(AI_ORDER_FIELDS.filter((k) => one[k] !== undefined).map((k) => [k, one[k]]));
            const payload: any = { ...fields };
            if (!payload.id) {
              payload.id = await nextId(c.env.DB, fyPrefix(), 'orders');
            } else {
              const exists = await c.env.DB.prepare('SELECT 1 AS x FROM orders WHERE id = ?').bind(payload.id).first();
              if (exists) { failed.push({ at: i + 1, customer: who, error: `Order ${payload.id} already exists` }); continue; }
            }
            if (Array.isArray(payload.designers)) payload.designers = payload.designers.slice(0, 8);
            const r = await viaRoute(c, 'POST', '/api/orders', payload);
            if (!r.res.ok) { failed.push({ at: i + 1, customer: who, error: r.message || `The Orders route refused it (${r.res.status})` }); continue; }
            created.push(String((r.body && (r.body.id || (r.body.order && r.body.order.id))) || payload.id));
          } catch (e: any) {
            failed.push({ at: i + 1, customer: who, error: e?.message || 'Could not add' });
          }
        }
        return { ok: true, created, failed, count: created.length };
      }
      case 'update_order': {
        if (!caps.order) throw new Error('You cannot update orders');
        const id = str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const existing = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
        if (!existing) return { ok: false, id };
        const { id: _, ...fields } = p;
        const currentStatus = String(existing.status || '').trim().toLowerCase();
        const requestedStatus = fields.status === undefined ? null : String(fields.status || '').trim().toLowerCase();
        if (orderStatusStopsWorkflow(existing) && requestedStatus !== null && requestedStatus !== currentStatus) {
          throw new Error('ORDER_CLOSED: This order is closed or cancelled and cannot be reopened.');
        }
        const changesDesign = fields.design_ready !== undefined || fields.designers !== undefined;
        if (changesDesign) {
          if (requestedStatus !== null && orderStatusStopsWorkflow({ status: requestedStatus })) {
            throw new Error('ORDER_CLOSED: A closed or cancelled order cannot receive a Design change.');
          }
          await openWorkflowOrder(id);
        }
        await saveOrder(c.env.DB, id, fields, me.sub, false);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'update', desc || `AI updated order ${id}`);
        return { ok: true, id };
      }
      case 'set_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        if (!caps[stage as Action]) throw new Error(`You cannot set ${stage}`);
        const id = str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
        if (!order) return { ok: false, id };
        const d = p.date === null || p.date === '' ? null : validDate(p.date) || todayISO();
        const settings = await getSettings(c.env.DB);
        const stageRows = await c.env.DB.prepare('SELECT stage, actual_date FROM order_stages WHERE order_id = ?').bind(id).all<any>();
        if (orderIsClosedOrComplete(order, stageRows.results || [])) {
          throw new Error('ORDER_CLOSED: This order is closed or complete and no longer accepts workflow actions.');
        }
        const actuals: any = {};
        for (const r of stageRows.results || []) if (r.actual_date) actuals[r.stage] = r.actual_date;
        const enriched = enrich([order], [{ order_id: id, stage, actual_date: d } as any], [], settings, {})[0];
        const plan: any = enriched.live.plan;
        const planned = plan ? plan[stage] : null;
        const full = me.role === 'owner' || me.role === 'admin' || me.role === 'manager';
        const onIt = readAssignees(
          await c.env.DB
            .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
            .bind(id, stage)
            .first<any>(),
        );
        if (d && onIt.length && !onIt.some((p) => p.sub === me.sub) && !full) {
          throw new Error(`${onIt.map((p) => p.name || p.sub).join(', ')} is handling this stage`);
        }
        await setStage(c.env.DB, id, stage, d, planned ?? null, me.sub, me.name);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, d ? 'stage_done' : 'stage_reopen', desc || `AI set stage ${stage}`);
        return { ok: true, id };
      }
      case 'assign_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await openWorkflowOrder(id);
        if (!order) return { ok: false, id };
        const hadRow = await c.env.DB
          .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
          .bind(id, stage)
          .first<any>();
        const current = readAssignees(hadRow);
        // One step, up to twelve people - the same team the drawer draws.
        const wanted = (Array.isArray(p.subs) ? p.subs : (p.sub ? [p.sub] : []))
          .map((s: any) => String(s || '').trim()).filter(Boolean);
        if (!mayAssignStage(me, stage, caps, current, wanted)) {
          throw new Error(stage === 'des'
            ? 'You cannot assign Design work to somebody else'
            : `You cannot assign ${stage}`);
        }
        const people: StageAssignee[] = [];
        for (const ref of [...new Set(wanted)].slice(0, 12)) {
          // A name or an email is resolved to the account; the model need not
          // know an opaque sub to put work on somebody.
          const target = await resolveUserRef(c.env.DB, ref);
          if (!target || !target.active) throw new Error(`No active account matches "${String(ref).slice(0, 40)}"`);
          if (!caps.assign_control && !isEligibleStageAssignee(target, stage)) {
            throw new Error('Pick an active team member from this stage’s department');
          }
          people.push({ sub: target.sub, name: target.name || target.email || null });
        }
        // Who was already on it, so re-saving the same team pages nobody twice.
        const had = new Set(current.map((person) => person.sub));
        await assignStage(c.env.DB, id, stage, people, me.sub);
        // The same mail the drawer's picker sends. Without it the work moved in
        // the database and nobody was told - which is how a stage sits for a day.
        const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
        for (const person of people) {
          if (had.has(person.sub)) continue;
          const target = await getUser(c.env.DB, person.sub);
          if (target) {
            await notifyUser(c, target, `Task assigned: ${label}`, `${id} · ${label} is now on you. Open ARS for the planned date.`, id);
          }
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'assign', desc || `AI assigned ${stage}`);
        return { ok: true, id };
      }
      case 'request_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        if (!caps[stage as Action] && !caps.order && !floorAssignmentGrant(me, stage, caps)
          && !(stage === 'des' && designDelegationGrant(me, caps))) throw new Error(`You cannot ask for ${stage}`);
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await openWorkflowOrder(id);
        if (!order) return { ok: false, id };
        const row = await c.env.DB
          .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
          .bind(id, stage)
          .first<any>();
        const onStage = readAssignees(row);
        const wanted = (Array.isArray(p.subs) ? p.subs : (p.sub ? [p.sub] : [])).map((s: any) => String(s || '').trim()).filter(Boolean);
        const targets: StageAssignee[] = [];
        for (const ref of [...new Set(wanted)].slice(0, 8)) {
          const target = await resolveUserRef(c.env.DB, ref);
          if (!target || !target.active) throw new Error(`No active account matches "${String(ref).slice(0, 40)}"`);
          if (onStage.some((x) => x.sub === target.sub)) continue;
          if (!caps.assign_control && !isEligibleStageAssignee(target, stage)) {
            throw new Error('Pick an active team member from this stage’s department');
          }
          targets.push({ sub: target.sub, name: target.name || target.email || null });
        }
        if (!targets.length) throw new Error('Pick somebody who is not already on this step');
        const kind: StageRequestKind = p.kind === 'transfer' ? 'transfer' : 'assign';
        const from = stageRequestFrom(kind, onStage, me);
        const made = await createStageRequests(c.env.DB, id, stage, kind, from, targets, { sub: me.sub, name: me.name });
        const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
        for (const person of targets) {
          const target = await getUser(c.env.DB, person.sub);
          if (target) {
            await notifyUser(c, target, `Work request: ${label}`, `${id} · ${label} needs a hand. Open ARS to accept or decline.`, id);
          }
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'request', desc || `AI asked for ${stage}`);
        return { ok: true, id: made.created[0] || id };
      }
      case 'delete_order': {
        if (!caps.delete) throw new Error('You cannot delete orders');
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id, customer, due_date FROM orders WHERE id = ?').bind(id).first<{ id: string; customer: string | null; due_date: string | null }>();
        if (!order) return { ok: false, id };
        if (p.confirm !== true) return { ok: false, needs_confirm: true, id, preview: `Delete order ${id} (${order.customer || 'no customer named'}${order.due_date ? ', due ' + order.due_date : ''})? This cannot be undone.` };
        await deleteOrder(c.env.DB, id);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'delete', desc || `AI deleted order ${id}`);
        return { ok: true, id };
      }
      case 'create_customer': {
        if (!caps.order) throw new Error('You cannot add customers');
        const name = str(p.name, 160);
        if (!name) throw new Error('Customer name required');
        const id = str(p.id, 40) || ('CUS-' + crypto.randomUUID().slice(0, 8).toUpperCase());
        await saveCustomer(c.env.DB, id, { ...p, name }, true);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'customer', id, 'create', desc || `AI added customer ${name}`);
        return { ok: true, id };
      }
      case 'update_customer': {
        if (!caps.order) throw new Error('You cannot update customers');
        const id = str(p.id, 40) || str(p.customer_id, 40);
        if (!id) throw new Error('Customer id required');
        const row = await c.env.DB.prepare('SELECT id FROM customers WHERE id = ?').bind(id).first();
        if (!row) throw new Error('Customer not found');
        const { id: _drop, customer_id: _drop2, ...fields } = p;
        await saveCustomer(c.env.DB, id, fields, false);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'customer', id, 'update', desc || `AI updated customer ${id}`);
        return { ok: true, id };
      }
      case 'add_note': {
        const id = str(p.order_id, 40) || str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
        if (!order) return { ok: false, id };
        const body = str(p.body, 4000) || str(p.note, 4000);
        if (!body) throw new Error('Note text required');
        const verdict = ['pass', 'fail', 'review'].includes(String(p.verdict)) ? String(p.verdict) : null;
        // No explicit kind: addOrderNote already defaults to an ordinary note,
        // and a `kind: '…'` literal here reads to the bell's smoke test as a new
        // alert kind that needs a colour of its own.
        const noteId = await addOrderNote(c.env.DB, {
          orderId: id, body, authorSub: me.sub, authorName: me.name || 'AI', verdict,
        });
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'note', desc || `AI added a note`);
        return { ok: true, id: noteId };
      }
      case 'delete_user': {
        if (!caps.users) throw new Error('You cannot delete users');
        const target = await resolveUserRef(c.env.DB, p.sub || p.email || p.name || p.id);
        if (!target) throw new Error('User not found');
        const sub = target.sub;
        if (sub === me.sub) throw new Error('You cannot delete your own account');
        if (isRootAdmin(target, c.env)) throw new Error('The super admin account cannot be deleted');
        if (target.role === 'owner') {
          const owners = await c.env.DB
            .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1")
            .first<{ n: number }>();
          if ((owners?.n || 0) <= 1) throw new Error('There must always be one active Owner account');
        }
        if (p.confirm !== true) return { ok: false, needs_confirm: true, id: sub, preview: `Remove the account of ${target.name || target.email} (${target.email})? This cannot be undone.` };
        await deleteUserAccount(c.env.DB, sub);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'delete', desc || `AI removed an account`);
        return { ok: true, id: sub };
      }
      case 'create_dispatch': {
        if (!caps.disp) throw new Error('You cannot create dispatches');
        const orderId = str(p.order_id, 40);
        if (!orderId) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(orderId).first();
        if (!order) return { ok: false, id: orderId };
        const qty = Number(p.qty);
        if (!qty || qty <= 0) throw new Error('Quantity must be greater than zero');
        const id = str(p.id, 40) || (await nextId(c.env.DB, 'DSP-', 'dispatches'));
        await saveDispatch(c.env.DB, { ...p, id, order_id: orderId, qty }, me.sub, true);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dispatch', id, 'create', desc || `AI created dispatch ${id}`);
        return { ok: true, id };
      }
      case 'create_user': {
        if (!caps.users) throw new Error('You cannot create users');
        const email = validEmail(p.email);
        if (!email) throw new Error('Valid email required');
        const problem = passwordProblem(p.password);
        if (problem) throw new Error(problem);
        if (await findUserByEmail(c.env.DB, email)) throw new Error('Email already has an account');
        const role: Role = roleValue(p.role) || 'viewer';
        const wanted = cleanDeptList(p.depts !== undefined ? p.depts : p.dept);
        const dept = wanted.length ? wanted[0] : deptName(p.dept);
        const depts = wanted.length ? wanted : (dept ? [dept] : []);
        const user = await createUser(c.env.DB, {
          sub: crypto.randomUUID(),
          email,
          name: str(p.name, 80) || email.split('@')[0],
          dept,
          depts,
          phone: str(p.phone, 30) || null,
          role,
          passHash: await hashPassword(String(p.password)),
        });
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', user.sub, 'create', desc || `AI created user ${email}`);
        return { ok: true, id: user.sub };
      }
      case 'clear_photo': {
        const ref = p.sub || p.email || p.name || p.id;
        let sub = me.sub;
        let targetName = me.name || me.email || 'Someone';
        if (ref) {
          const target = await resolveUserRef(c.env.DB, ref);
          if (!target) throw new Error('User not found');
          if (target.sub !== me.sub && !caps.users) throw new Error('You cannot change other people profiles');
          sub = target.sub;
          targetName = target.name || target.email || 'Someone';
        }
        await setPhoto(c.env.DB, sub, null);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'photo', sub === me.sub
          ? `${targetName} removed their profile photo`
          : `${targetName} had their profile photo removed`);
        return { ok: true, id: sub, was: sub === me.sub ? 'your' : 'their' };
      }
      case 'update_user': {
        if (!caps.users) throw new Error('You cannot update users');
        const target = await resolveUserRef(c.env.DB, p.sub || p.email || p.name || p.id);
        if (!target) throw new Error('User not found');
        const sub = target.sub;
        const patch: { dept?: string | null; depts?: string[] | null; role?: Role; active?: number; phone?: string | null; deptAdmin?: number } = {};
        // An automation that names a department is changing the primary, not the
        // whole story: the floors the person also works stay on the card.
        if (p.depts !== undefined) {
          patch.depts = cleanDeptList(p.depts);
          patch.dept = patch.depts[0] ?? null;
        } else if (p.dept !== undefined) {
          const one = deptName(p.dept);
          const rest = departmentsOf(target).filter((d) => !one || !sameDept(d, one));
          patch.dept = one;
          patch.depts = one ? [one, ...rest] : [];
        }
        if (p.role !== undefined) patch.role = roleValue(p.role);
        if (p.active !== undefined) patch.active = p.active ? 1 : 0;
        if (p.phone !== undefined) patch.phone = str(p.phone, 30) || null;
        if (p.dept_admin !== undefined) patch.deptAdmin = p.dept_admin ? 1 : 0;
        await updateUser(c.env.DB, sub, patch);
        if (p.password) {
          const problem = passwordProblem(p.password);
          if (problem) throw new Error(problem);
          await setPassword(c.env.DB, sub, await hashPassword(p.password));
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'update', desc || `AI updated user ${sub}`);
        return { ok: true, id: sub };
      }
      default:
        throw new Error(`Unknown action: ${act}`);
    }
  };

  let result: any;
  try {
    result = await run();
  } catch (err) {
    const why = (err as Error)?.message || 'Action failed';
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'act_failed', `${act}: ${why}`);
    // Every action throws "You cannot …" when the account lacks the power. That
    // is a refusal, and a refusal is a 403 - a 400 sends whoever is debugging
    // looking for a malformed request that was never malformed.
    if (why.startsWith('ORDER_CLOSED:')) {
      return c.json({ ok: false, error: 'order_closed', message: why.slice('ORDER_CLOSED:'.length).trim() }, 409);
    }
    const refused = /^You cannot/i.test(why);
    return c.json({ ok: false, error: why }, refused ? 403 : 400);
  }

  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'act', `${act} ${desc ? '- ' + desc : ''}`);
  return c.json({
    ok: result.ok !== false,
    ...(result.id ? { id: result.id } : {}),
    ...await receipt(c),
    ...((result as any).needs_confirm ? { needs_confirm: true, preview: (result as any).preview || '' } : {}),
    ...(((result as any).created) ? { created: (result as any).created, failed: (result as any).failed, count: (result as any).count } : {}),
  });
});
}



export function registerDispatchDeleteRoute(app: Hono<Ctx>) {
app.delete('/api/dispatches/:id', async (c) => {
  const denied = guard(c, 'delete');
  if (denied) return denied;
  const id = c.req.param('id');
  await deleteDispatch(c.env.DB, id);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'delete', `${u.name || 'user'} deleted dispatch ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});
}
