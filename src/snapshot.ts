/**
 * The workspace payload: `snapshot()` builds the whole state a tab
 * boots from, `expandDelta()` turns a change list into just the rows
 * that moved, and `snapshotMeta()` is the cheap revision the poll
 * compares. The `*LineOut`/`forClient` shapers they share live here
 * too, as do the preset role names (`ROLES`, `roleValue`).
 *
 * Extracted verbatim from worker.ts (split slice 5). The routes that
 * answer with these stay in the entry file and call in.
 */
import type { Env } from './env';
import {
  QC_SUMMARY_CHUNK_SIZE, analytics, attachmentCounts, can, canEditAccess, canSeeActivity, capabilities, dashboard, departmentsOf, enrich, getSettings, getUser, lastActivityByOrder, listAccessRequests, listActivityDays, listAlerts, listAllTags, listBomConfigs, listBomLines, listDeptPeople, listDispatchLines, listDispatchRows, listDispatchesByIds, listDispatchesForOrders, listNotifications, listOrderBom, listOrderRows, listOrderTags, listPayments, listStageRequests, listStageRows, listStagesForOrders, listStakeholders, listTagsForOrders, listUsers, onSalesTeam, qcSummary, readNotificationIds, scrubOrderDates, workload, aiConfiguredAny,
} from './db';
import type { Role, User } from './db';
import { newestSeq } from './delta';
import { date, str } from './helpers';
import { DEPTS, PAGES, STAGE_META, todayISO } from './plan';
import type { Settings } from './plan';
import { revisionToken } from './receipt';
import {
  deptRoster, escalations, headsFrom, managementAccessLists, rosterFrom, rosterWithCaps,
} from './roster';
import type { RevisionRow } from './schema';
import { deliveryState } from './ship';

export const ROLES: Role[] = ['owner', 'admin', 'manager', 'editor', 'viewer'];

/**
 * Preset roles, or a custom job title an admin typed. "owner" is reserved for
 * the first account, and names that match a preset collapse to it.
 */
export function roleValue(v: unknown): Role | null {
  const s = str(v, 40);
  if (!s) return null;
  const low = s.toLowerCase();
  // Owner is assignable too: an Admin can hand another account the same
  // full control, and the last owner can never be demoted.
  if (low === 'owner') return 'owner';
  if (low === 'admin' || low === 'manager' || low === 'editor' || low === 'viewer') return low;
  return /^[A-Za-z][A-Za-z0-9 &/._-]{0,39}$/.test(s) ? s : null;
}

// A department is either a preset or any name an admin typed by hand.
// A department is either a preset or any name an admin typed by hand. An old
// spelling of a preset is stored as the preset's current name, so the rename
// stops spreading the moment it ships instead of needing a data migration.
/** The dropdown's departments: the eight, then anything an account really uses. */
export function deptChoicesFor(users: User[]): string[] {
  const out: string[] = [...DEPTS];
  for (const u of users) {
    // Every floor they stand on, so a department typed by hand becomes a real
    // choice for the next person instead of a one-off spelling.
    for (const d of departmentsOf(u)) {
      if (d && !out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
    }
  }
  // Admin and Super Admin are authorities, not departments: never offered.
  return out.filter((d) => !/^(super[\s_-]*admin|admin)$/i.test(d));
}

/**
 * An order as the screen needs it.
 *
 * Two fields inside `live` exist for the server's own sentences - the mail that
 * says "due 14 Nov", the assistant's context - and no screen reads them. At a
 * thousand orders that is tens of kilobytes of JSON the browser parses and
 * throws away, so they are dropped on the way out rather than in the enricher,
 * where the mail still needs them.
 */
export function forClient(o: any) {
  const { stageDue, ragLabel, ...live } = (o && o.live) || {};
  return { ...o, live };
}

/** QC summaries for live orders, in bounded indexed chunks. */
async function qcForOrders(db: D1Database, orders: Array<{ id: string }>) {
  const ids = [...new Set(orders.map((o) => String(o.id || '')).filter(Boolean))];
  const out: Record<string, any> = {};
  for (let start = 0; start < ids.length; start += QC_SUMMARY_CHUNK_SIZE) {
    Object.assign(out, await qcSummary(db, ids.slice(start, start + QC_SUMMARY_CHUNK_SIZE)));
  }
  return out;
}

export async function snapshot(c: any) {
  const env = c.env as Env;
  // Load the caller fresh: a PATCH may have just changed this account's own
  // department or role, and the middleware copy is from before that write.
  const user: User = (await getUser(env.DB, c.get('user').sub)) || c.get('user');
  const db = env.DB;
  // Every table the snapshot is built from is independent of the others, so
  // they are read in one batch: waiting for them one after another was a dozen
  // sequential round trips in front of the first byte of the dashboard.
  const [settings, orders, stages, dispatches, stakeholders, users, fileCounts] = await Promise.all([
    getSettings(db),
    listOrderRows(db),
    listStageRows(db),
    listDispatchRows(db),
    listStakeholders(db),
    listUsers(db),
    attachmentCounts(db),
  ]);
  // The rest of the workspace rides beside the audit-trail read. `deptRoster`
  // used to read `users` and `dept_people` on its own, so the roster is built
  // from the rows already in memory here.
  const [peopleRows, tags, qc, lastActivity, bomConfigs, bomLines, bomOrders, shipLines, payments, allTags, activityDays] = await Promise.all([
    listDeptPeople(db),
    listOrderTags(db),
    qcForOrders(db, orders),
    lastActivityByOrder(db),
    listBomConfigs(db), listBomLines(db), listOrderBom(db), listDispatchLines(db), listPayments(db),
    listAllTags(db), listActivityDays(db),
  ]);
  const roster = rosterFrom(peopleRows, users, activityDays, todayISO());
  const heads = headsFrom(roster);
  // Said out loud rather than left to chance: the BOM and the manifests are two
  // dead weights on every poll when the shop has not started using them, and a
  // snapshot is parsed by every open tab every twenty seconds. One boolean each,
  // and an empty map when there is nothing to say.
  const hasBom = Object.keys(bomOrders).length > 0;
  const hasShip = Object.keys(shipLines).length > 0;
  // A payment is four short fields, but there is still no reason for a shop that
  // has never recorded one to parse the key on every poll.
  // Only payments against an order that is actually here. A row left orphaned by
  // an earlier delete belongs to no card, and sending it would put a name in the
  // map that nothing on screen can draw.
  const liveIds = new Set(orders.map((o: any) => String(o.id)));
  for (const id of Object.keys(payments)) {
    if (!liveIds.has(String(id))) delete payments[id];
  }
  const hasPay = Object.keys(payments).length > 0;
  // A term that was never set is zero on every order, and the card reads zero as
  // "no terms yet" - so it is not sent at all rather than sent three times on
  // every row of the order book.
  const withTerms = (o: any) => {
    const a = Number(o.pay_advance) || 0;
    const b = Number(o.pay_before_dispatch) || 0;
    const c = Number(o.pay_after_delivery) || 0;
    if (!a && !b && !c) {
      const { pay_advance, pay_before_dispatch, pay_after_delivery, ...rest } = o;
      return rest;
    }
    return o;
  };
  // The shop's own day, not the server's: at 00:27 in Pune the Worker is still
  // on yesterday in UTC, and a dashboard that says 13 December on the 14th is
  // wrong in a way every other date on the screen inherits. One notion of
  // "today" for the whole app - `todayISO` - and it is the calendar in the
  // office. The configured zone still decides *when* the briefing is sent; it
  // does not get a second opinion about which day it is.
  const today = todayISO();
  const enriched = enrich(orders, stages, dispatches, settings, heads, today);
  // The per-person tables are read beside the dashboard's own arithmetic, and
  // the two-step flag comes from the account row already in memory, not a
  // second query for a column `listUsers` has already selected.
  const caps = capabilities(user, settings.access, settings.accessPeople, (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants);
  const [accessRequests, outbox, myAlerts, myReads, stageRequests, twoStepEnabled] = await Promise.all([
    listAccessRequests(db, 60, caps.users ? undefined : user.sub),
    listNotifications(db, 40, caps.users ? undefined : user.sub),
    listAlerts(db, user.sub, 40),
    readNotificationIds(db, user.sub),
    // Offers of work waiting on an answer. A few rows at most, and the whole
    // team needs to see who is being asked, not only the person asked.
    listStageRequests(db, null, 200),
    // Read beside the rest instead of after it: it is one indexed row and it
    // used to be a sequential round trip in front of the dashboard.
    twoStepOn(db, user.sub),
  ]);
  // The audit trail, read once for the whole book: the attention list needs to
  // say how long each late order has sat untouched, and asking per order would
  // be twelve queries to draw one card.
  const dash = dashboard(enriched, 16, settings, lastActivity);
  const loads = workload(enriched, users, today);
  const escalationList = escalations(enriched, settings, today);
  // `seq` travels with the snapshot so the first poll after a load is a delta.
  // Without it the client had no cursor, asked without one, and was handed the
  // whole workspace a second time - one extra full read per page load, for
  // every tab, forever.
  const known = c.get('revRow') as RevisionRow | undefined;
  const revision = known ? String(known.n ?? 0) : await revisionToken(db);
  const seq = known && Number.isFinite(Number(known.events_seq)) ? Number(known.events_seq) : await newestSeq(db);
  const mayEditMatrix = canEditAccess(user, settings.accessPeople, settings.accessDept);
  return {
    revision,
    seq,
    // `accessControl` travels with the account: it is the server's answer to
    // "may they edit the matrix", and the card is drawn from it rather than
    // from a rule the page works out for itself.
    me: {
      ...user,
      accessControl: mayEditMatrix,
    },
    // An admin/owner account that has never switched on two-step sign-in is
    // held at the setup card until the first enrollment is proved - the
    // account that runs the workspace is the one worth stealing. Once a
    // person has enrolled, their own settings switch decides: switching it
    // off there (which costs a code) is respected at the next sign-in, so
    // the toggle a person can see is the behaviour they get - on asks for a
    // code, off asks only for the password.
    //
    // Deliberately not a 403 on the API: a workspace whose only admin changed
    // phone must still be able to get in and fix it. The app is what holds the
    // person to it; the API is theirs anyway.
    security: {
      needs_two_step: ['admin', 'owner'].includes(String(user.role || '')) && !twoStepEnabled.on && !twoStepEnabled.ever,
    },
    capabilities: caps,
    ...(mayEditMatrix
      ? { accessPersonCaps: managementAccessLists(users, settings) } : {}),
    settings,
    // `files` is the count of what is attached to the order - the desk shows it
    // so the TL knows there is a drawing to open before he approves one.
    orders: enriched.map((o) => withTerms({
      ...forClient(o), tags: tags[o.id] || [], qc: qc[o.id] || null, files: fileCounts[o.id] || 0,
    })),
    // Who the order form may credit, and what each person's colour is on the
    // sales dashboard. Both are derived from the Access matrix rather than typed
    // anywhere, so the picker and the charts cannot disagree with who actually
    // holds the desk. Cheap: one pass over the users already in memory.
    salesTeam: (users || [])
      .filter((u: any) => onSalesTeam(u))
      .map((u: any) => ({ sub: u.sub, name: u.name, dept: u.dept, job_title: u.job_title })),
    // Orders the book cannot attribute to an account: the dashboard offers a fix
    // rather than binning them under "(nobody)" forever.
    ownerless: enriched
      .filter((o: any) => !o.owner_sub)
      .map((o: any) => ({ id: o.id, customer: o.customer, sales_owner: o.sales_owner }))
      .slice(0, 200),
    tags: allTags,
    // The bill of material, as the design floor keeps it, plus the sheet each
    // order was actually sold on. A workspace with no configurations sends empty
    // maps, which is exactly what the screen draws for a shop that has not
    // started using them - nothing about an order changes because these are here.
    bom: {
      configs: bomConfigs.map((cfg) => ({
        ...cfg,
        lines: (bomLines[cfg.id] || []).map(bomLineOut),
      })),
      // Only orders that actually have a sheet: an order with no BOM sends no key
      // at all, so a workspace that has not started using sheets pays nothing
      // for the feature - and a shop with one sheet does not pay for the other
      // ninety-nine orders' worth of empty arrays.
      orders: hasBom
        ? Object.fromEntries(Object.entries(bomOrders).map(([id, lines]) => [id, lines.map(bomLineOut)]))
        : {},
    },
    // What each lorry carried, and where it got to.
    //
    // Deliberately NOT one entry per dispatch id. Every dispatch is already in
    // the snapshot, so keyed-by-id maps here paid for the ids twice - a tracked
    // key, a nested object and a delivery object for every lorry the shop has
    // ever sent. The lines ride on the dispatch row they belong to, and the
    // delivery state is derived from the three POD columns the row already
    // carries. Repeating an id costs bytes; `deliveryState` is a pure function,
    // so the server and the browser work it out from the same fields.
    // A lorry with no manifest contributes nothing at all, so a workspace that
    // has not started using lines sends `{}` and pays nothing for the feature.
    ship: {
      lines: hasShip
        ? Object.fromEntries(Object.entries(shipLines).map(([id, rows]) => [id, rows.map(shipLineOut)]))
        : {},
    },
    // Money received, keyed by order, and only the four fields the card needs:
    // the id to delete it by, the tranche it settles, the amount, and the date it
    // landed. The reference and the note belong to the row on screen, and are
    // read with the order when the drawer opens.
    payments: hasPay
      ? Object.fromEntries(Object.entries(payments).map(([id, rows]) => [id, rows.map((r) => ({
        id: r.id, kind: r.kind, amount: r.amount, paid_on: r.paid_on,
      }))]))
      : {},
    // A delivery signature is three small fields, and a workspace that has never
    // recorded one should not pay for the keys on every lorry on every poll. The
    // columns only appear on a dispatch that actually has a signature; the
    // screen treats a missing key as "in transit", which is the truth.
    dispatches: dispatches.map((d: any) => {
      if (!d.pod_date && !d.pod_by && !d.pod_no) {
        const { pod_date, pod_by, pod_no, pod_note, ...rest } = d;
        return rest;
      }
      return d;
    }),
    stakeholders,
    deptPeople: rosterWithCaps(roster, users, settings),
    stageRequests,
    users,
    // The audit trail is fetched by the Activity screen, which owns its own
    // search and pages backwards. It used to ride along with every snapshot at
    // 120 rows - ~28 KB parsed on every load, for a list no screen drew from it.
    // Who may read it at all is still decided here, by the route that serves it.
    activity: [],
    dashboard: dash,
    // The analytics tab draws from this, so opening it is a paint and not a
    // second round trip. Same pure function the /api/analytics route serves, on
    // the same enriched rows - the two can never disagree.
    analytics: analytics(enriched, settings),
    accessRequests,
    workload: loads,
    escalations: escalationList,
    notifications: outbox.map((n) => ({ ...n, unread: n.sub === user.sub && !myReads.has(n.id), mine: n.sub === user.sub })),
    alerts: myAlerts.map((a) => ({ ...a, unread: !a.read_at })),
    unreadAlerts: myAlerts.filter((a) => !a.read_at).length + outbox.filter((n) => n.sub === user.sub && !myReads.has(n.id)).length,
    today,
    meta: {
      stages: STAGE_META,
      // The Access screen is a mirror of these pages: one tab per screen, with
      // the controls that screen draws. Sent from here so the page list and the
      // permission keys cannot come apart.
      pages: PAGES,
      depts: deptChoicesFor(users),
      roles: ROLES,
      accessRoles: Object.keys(settings.access),
      customRoles: [...new Set(users.map((u) => u.role))]
        .filter((r) => r && !ROLES.includes(r)),
      pendingRequests: accessRequests.filter((r) => r.status === 'pending').length,
      aiConfigured: await aiConfiguredAny(c.env.DB, c.env.OPENAI_API_KEY),
      channels: {
        email: !!c.env.RESEND_API_KEY,
        whatsapp: !!(c.env.WHATSAPP_TOKEN && c.env.WHATSAPP_PHONE_ID),
        webhook: !!settings.notify.webhook,
      },
    },
  };
}

/** A BOM line as the browser and the PDF both read it. */
export function bomLineOut(line: any) {
  return {
    item_no: String(line.item_no ?? ''),
    part_code: line.part_code || null,
    component: String(line.component || ''),
    section: line.section || null,
    finish: String(line.finish || 'HDG'),
    length_m: line.length_m === null || line.length_m === undefined ? null : Number(line.length_m),
    unit_wt: line.unit_wt === null || line.unit_wt === undefined ? null : Number(line.unit_wt),
    // ACTUAL WEIGHT is the sheet's own per-piece weight and the column its TOTAL
    // is built from, so it travels as `pc_wt` and is what the arithmetic uses.
    pc_wt: line.pc_wt === undefined ? null : (line.pc_wt === null ? null : Number(line.pc_wt)),
    qty: Number(line.qty) || 0,
    sort: Number(line.sort) || 0,
  };
}

// ---------------------------------------------------------------- what left on the lorry
/** A dispatch line as the browser, the challan and the balance all read it. */
export function shipLineOut(line: any) {
  return {
    line_no: Number(line.line_no) || 0,
    part_code: line.part_code || null,
    component: String(line.component || ''),
    section: line.section || null,
    finish: line.finish || null,
    length_m: line.length_m === null || line.length_m === undefined ? null : Number(line.length_m),
    qty: Number(line.qty) || 0,
    unit: String(line.unit || 'Nos'),
    remark: line.remark || null,
  };
}

/** Cheap read for the snapshot: two-step now, and ever switched on? */
async function twoStepOn(db: D1Database, sub: string): Promise<{ on: boolean; ever: boolean }> {
  try {
    const row = await db.prepare('SELECT totp_on, totp_ever FROM users WHERE sub = ?').bind(sub).first<{ totp_on: number; totp_ever: number }>();
    const on = Number(row?.totp_on) === 1;
    return { on, ever: on || Number(row?.totp_ever) === 1 };
  } catch {
    // A workspace from before these columns: nobody is enrolled, nothing is
    // blocked on a schema that has not been applied yet.
    return { on: true, ever: true };
  }
}

/**
 * Turns `changes` into the rows a browser needs, naming them the way the
 * snapshot already does. The client then swaps exactly those keys, so the shape
 * on the wire is identical whether the payload came whole or partial.
 *
 * Every key that was not requested is left out entirely: that is what keeps the
 * payload small, and the client treats a missing key as "unchanged".
 */
/**
 * The settings a person who cannot open Settings still needs.
 *
 * Two decisions, both about what a delta is for: the access matrix and the mail
 * templates are read by one screen, so sending them to everybody on every
 * settings save is 2.6KB of payload nobody on that screen can use. The mute list
 * is the one entry inside `notify` that is drawn outside it - "an admin muted
 * you" shows on a person's own mail card - so that comes along.
 */
function settingsForNonAdmin(s: Settings): Record<string, unknown> {
  const row: Record<string, unknown> = { ...s };
  delete row.access;
  delete row.accessPeople;
  delete row.accessDept;
  delete row.accessCustom;
  delete row.accessGrants;
  delete row.profileDepts;
  // The chase ladder is read by one screen - Planning, inside Settings - and it
  // is now eight rows of four keys. A floor tab never renders it, so it is not
  // sent to a floor tab; the client keeps the copy it already has.
  delete row.stageSla;
  row.notify = { mailMute: (s.notify && s.notify.mailMute) || [] };
  return row;
}

export async function expandDelta(c: any, changes: Record<string, any>) {
  const env = c.env as Env;
  const db = env.DB;
  const user: User = c.get('user');
  const out: Record<string, any> = {};
  if (!changes || Object.keys(changes).length === 0) return out;

  // One row, read once for the whole build: several branches below (orders,
  // users, meta, the permission checks) need the same copy, and the old code
  // read it per branch.
  const settings: Settings = await getSettings(db);
  const today = todayISO();
  // The roster is thirty rows, and most deltas are an order or a dispatch that
  // never looks at it. Read on demand, once, and remember the promise so the
  // two branches that do want it do not each pay for it.
  let roster: Promise<User[]> | null = null;
  const users = () => (roster = roster || listUsers(db));
  // Every branch below that needs the caller's buttons asks the same question;
  // the answers were recomputed per branch for a matrix that cannot change
  // mid-request.
  let callerCaps: Record<string, boolean> | null = null;
  const capsOf = () => (callerCaps = callerCaps || capabilities(user, settings.access, settings.accessPeople, (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants));

  if (Array.isArray(changes.orders) && changes.orders.length) {
    const ids = changes.orders.map(String);
    const { results } = await db
      .prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<any>();
    const heads = headsFrom(await deptRoster(db));
    // Only the rows belonging to the orders in this payload. `enrich` is a pure
    // function of (orders, their stages, their dispatches), so a change to one
    // order needs nothing from the other hundred and forty-nine - and reading
    // them was the single most expensive thing a save did.
    const enriched = enrich(
      (results || []).map(scrubOrderDates),
      await listStagesForOrders(db, ids),
      await listDispatchesForOrders(db, ids),
      settings, heads, today,
    );
    const tags = await listTagsForOrders(db, ids);
    const qc = await qcSummary(db, ids);
    out.orders = enriched.map((o: any) => ({ ...o, tags: tags[o.id] || [], qc: qc[o.id] || null }));
  }
  if (Array.isArray(changes.dispatches) && changes.dispatches.length) {
    out.dispatches = await listDispatchesByIds(db, changes.dispatches.map(String));
  }
  if (changes.tags) out.tags = await listAllTags(db);
  if (changes.bom) {
    // A saved configuration rebuilds only the independent, compact BOM panel.
    const [bomConfigs, bomLines, bomOrders] = await Promise.all([
      listBomConfigs(db), listBomLines(db), listOrderBom(db),
    ]);
    out.bom = {
      configs: bomConfigs.map((cfg) => ({ ...cfg, lines: (bomLines[cfg.id] || []).map(bomLineOut) })),
      orders: Object.keys(bomOrders).length
        ? Object.fromEntries(Object.entries(bomOrders).map(([id, lines]) => [id, lines.map(bomLineOut)]))
        : {},
    };
  }
  if (changes.settings) {
    // Who may do what is the part of a settings change that reaches everybody;
    // the mail templates (1.3KB) and the access matrix (1.2KB) are drawn only on
    // the Settings screen, and together they are most of a 3.5KB row. A caller
    // who cannot open that screen is sent the rest - branding, terms, durations,
    // holidays - plus its own buttons in `capabilities`, which is what it acts
    // on. The client merges the row it is given over the one it holds, so a key
    // that is not sent is not a key that is deleted.
    const caps = capsOf();
    out.settings = caps.settings ? settings : settingsForNonAdmin(settings);
    // The matrix just moved, so the caller's own powers moved with it - without
    // this, an admin who ticked a box kept the old buttons until a reload.
    out.capabilities = caps;
  }
  // Offers of work are read when the change is about people or a step's hands,
  // not on every poll: a delta about a note or a tag cannot have moved one, and
  // re-reading 200 rows to say "unchanged" was most of a small delta's cost.
  const mayMoveOffers = !!(changes.settings || changes.deptPeople
    || (Array.isArray(changes.users) && changes.users.length)
    || (Array.isArray(changes.orders) && changes.orders.length));
  if (mayMoveOffers) out.stageRequests = await listStageRequests(db, null, 200);
  if (Array.isArray(changes.users) && changes.users.length) {
    const subs = changes.users.map(String);
    const all = await users();
    out.users = all.filter((u) => subs.includes(u.sub));
    // Our own row moved: recompute what we may do, so the buttons change in
    // that person's browser without a reload.
    if (subs.includes(user.sub)) {
      callerCaps = null;
      out.capabilities = capsOf();
    }
  }
  if ((changes.settings || (Array.isArray(changes.users) && changes.users.length))
    && canEditAccess(user, settings.accessPeople, settings.accessDept)) {
    out.accessPersonCaps = managementAccessLists(await users(), settings);
  }
  if (changes.meta) out.meta = await snapshotMeta(c, await users(), settings);
  if (changes.deptPeople) out.deptPeople = rosterWithCaps(await deptRoster(db, true), await users(), settings);
  if (changes.stakeholders) out.stakeholders = await listStakeholders(db);
  if (changes.accessRequests) {
    const caps = capsOf();
    out.accessRequests = await listAccessRequests(db, 60, caps.users ? undefined : user.sub);
    out.meta = { ...(out.meta || {}), pendingRequests: out.accessRequests.filter((r: any) => r.status === 'pending').length };
  }
  if (changes.notifications || changes.alerts) {
    const caps = capsOf();
    const outbox = await listNotifications(db, 40, caps.users ? undefined : user.sub);
    const myAlerts = await listAlerts(db, user.sub, 40);
    const myReads = await readNotificationIds(db, user.sub);
    out.notifications = outbox.map((n) => ({ ...n, unread: n.sub === user.sub && !myReads.has(n.id), mine: n.sub === user.sub }));
    out.alerts = myAlerts.map((a) => ({ ...a, unread: !a.read_at }));
    out.unreadAlerts = myAlerts.filter((a) => !a.read_at).length + outbox.filter((n) => n.sub === user.sub && !myReads.has(n.id)).length;
  }
  // Only the activity rows this client has not seen - and only for the people
  // allowed to read them, so the live sync cannot become a side door into the
  // audit trail the snapshot withholds.
  if (Array.isArray(changes.eventIds) && changes.eventIds.length
    && canSeeActivity(user, settings.access, settings.accessPeople, settings.accessDept)) {
    const ids = changes.eventIds.map(Number).filter(Number.isFinite);
    if (ids.length) {
      const { results } = await db
        .prepare(`SELECT * FROM events WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id DESC`)
        .bind(...ids)
        .all<any>();
      out.activity = results || [];
      out.activityAppend = true;      // client prepends, it does not replace
    }
  }
  return out;
}

/** The `meta` block that depends on the user list, kept in one place. */
async function snapshotMeta(c: any, users: User[], settings: Settings) {
  const env = c.env as Env;
  return {
    stages: STAGE_META,
    depts: deptChoicesFor(users),
    roles: ROLES,
    accessRoles: Object.keys(settings.access),
    customRoles: [...new Set(users.map((u) => u.role))].filter((r) => r && !ROLES.includes(r)),
    aiConfigured: await aiConfiguredAny(env.DB, env.OPENAI_API_KEY),
    channels: {
      email: !!env.RESEND_API_KEY,
      whatsapp: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID),
      webhook: !!settings.notify.webhook,
    },
  };
}
