/**
 * Remaining workspace routes: settings and stakeholders, the
 * people/partner import, the delta/revision sync reads, the
 * presence/activity/analytics views, and the public share link.
 *
 * Extracted from worker.ts (routes slice R8). Each register
 * function is called from worker.ts at exactly the position its
 * handlers used to occupy, so global route registration order is
 * unchanged. Handlers are verbatim.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import {
  assignForStage, isEligibleStageAssignee, openDesignAlreadyDone, openSalesHandover, tellDesignFloor, tellDesignTeam,
} from './assign';
import { maySignIn } from './auth';
import {
  analytics, assignStage, can, canEditAccess, dashboard, departmentsOf, enrich, fyPrefix, getSettings, listDeptPeople, listDispatchRows, listEventActors, listEventEntities, listEvents, listOrderRows, listStageRows, listUsers, logEvent, nextId, revokeSessionsFor, saveOrder, saveSettings, saveStakeholder, updateUser, workload,
} from './db';
import type { StageAssignee, User } from './db';
import { buildDelta } from './delta';
import { fileFor, readShare, renderDoc } from './docs';
import { archiveOriginalName, inspectFile, safeName } from './files';
import { base64Of, driveConfigured, driveUpload } from './gdrive';
import { date, str } from './helpers';
import { guard, jsonBody } from './http-helpers';
import { ASSIGN_STAGES, STAGE_META, sameDept, seedCustomAccess, todayISO, validDate } from './plan';
import type { Settings } from './plan';
import { resolveUserRef } from './profile';
import { nudgeLive, receipt, revisionToken } from './receipt';
import { headsFrom, rosterFrom } from './roster';
import type { RevisionRow } from './schema';
import {
  companyWarnings, notifyWarnings, restrictAccess, restrictDeptAccess, restrictPeople, sameAccess, sameJson, sanitizeSettings,
} from './settings';
import { expandDelta, snapshot } from './snapshot';

export function registerSettingsRoutes(app: Hono<Ctx>) {
/**
 * India + Maharashtra holidays for the year asked, for the Settings
 * calendar. Read from the keyless holiday2api MH feed (national plus
 * Maharashtra rows, deduped by date here) through the worker, so the
 * browser never depends on that service's CORS. The list itself is
 * public calendar data, so any signed-in account may read it (the
 * dashboard strip shows to everyone); saving it into the calendar
 * still needs the settings power, enforced on the PUT. Any failure
 * is a plain 502: the manual add in Settings is the fallback and stays
 * fully usable without this.
 */
app.get('/api/settings/holidays-mh', async (c) => {
  if (!c.get('user')) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  const rawYear = Number(c.req.query('year'));
  const nowYear = Number(todayISO().slice(0, 4)) || 2026;
  const year = Number.isInteger(rawYear) && rawYear >= 2024 && rawYear <= 2036 ? rawYear : nowYear;
  try {
    const res = await fetch(`https://holiday2api.vercel.app/api/holidays/${year}/MH`, { headers: { accept: 'application/json' } });
    if (!res.ok) return c.json({ error: 'Holiday calendar could not be reached' }, 502);
    const rows = (await res.json()) as Array<{ date?: unknown; name?: unknown; type?: unknown }>;
    const byDate = new Map<string, { date: string; name: string; scope: string }>();
    for (const r of Array.isArray(rows) ? rows : []) {
      const date = typeof r?.date === 'string' ? r.date : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const name = typeof r?.name === 'string' && r.name.trim() ? r.name.trim() : date;
      const scope = r?.type === 'state' ? 'Maharashtra' : 'India';
      const prev = byDate.get(date);
      if (!prev) byDate.set(date, { date, name, scope });
      else {
        if (!prev.name.includes(name)) prev.name = `${prev.name} \u00b7 ${name}`;
        if (scope === 'Maharashtra') prev.scope = 'Maharashtra';
      }
    }
    return c.json({ year, holidays: [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)) });
  } catch {
    return c.json({ error: 'Holiday calendar could not be reached' }, 502);
  }
});
/**
 * Daily panchang (tithi, nakshatra, Rahu Kaal) from the ShubhAI feed,
 * through the worker with the server-side key, for the Settings
 * calendar. The computation is place-based astronomy (Lahiri ayanamsa,
 * sunrise rule); this shop's own coordinates are fixed here so the
 * pane always reads this sky. Without the key the route answers 503
 * and the calendar simply shows holidays without the panchang line.
 */
app.get('/api/settings/panchang', async (c) => {
  if (!c.get('user')) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  const key = c.env.SHUBH_API_KEY;
  if (!key) return c.json({ error: 'Panchang is not configured yet' }, 503);
  const want = String(c.req.query('date') || todayISO());
  const day = /^\d{4}-\d{2}-\d{2}$/.test(want) ? want : todayISO();
  const q = `lat=18.5204&lon=73.8567&date=${day}`;
  const headers = { 'x-api-key': key, accept: 'application/json' };
  const get = async (path: string) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`https://shubh.live/api/v1${path}?${q}`, { headers, signal: ctl.signal });
      return r.ok ? await r.json() : null;
    } catch { return null; } finally { clearTimeout(timer); }
  };
  const [panchang, periods] = await Promise.all([get('/panchang'), get('/day-periods')]);
  if (!panchang && !periods) return c.json({ error: 'Panchang could not be reached' }, 502);
  return c.json({ date: day, day: panchang, periods });
});
app.get('/api/settings/panchang-status', async (c) => {
  if (!c.get('user')) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  return c.json({ connected: !!c.env.SHUBH_API_KEY });
});
app.put('/api/settings', async (c) => {
  const body = await jsonBody(c);
  let s = sanitizeSettings(body);
  const u: User = c.get('user');
  // The Access matrix is independently grantable. Its holder may save the
  // matrix without also gaining authority over planning or company settings.
  const before = await getSettings(c.env.DB);
  if (!(c.get('caps') as Record<string, boolean>)?.settings) {
    if (!canEditAccess(u, before.accessPeople, before.accessDept)) return guard(c, 'settings');
    const matrixKeys = new Set(['access', 'accessDept', 'accessPeople', 'accessGrants', 'profileDepts', 'accessCustom', 'accessVersion']);
    for (const key of Object.keys(before)) {
      if (!matrixKeys.has(key) && body[key] !== undefined && !sameJson(body[key], (before as any)[key])) {
        return c.json({ error: 'forbidden', message: 'You cannot change planning or company settings' }, 403);
      }
    }
    s = { ...before, access: s.access, accessDept: s.accessDept, accessPeople: s.accessPeople,
      accessGrants: s.accessGrants, profileDepts: s.profileDepts, accessCustom: s.accessCustom };
  }
  // Without the Users power (a department super admin on a lower role) the
  // access matrix cannot move Users/Settings/Delete/Approval or the top roles.
  // The mail server, the senders, the letterhead and the firm's own details are
  // the Admin login's plumbing - the same people Access control belongs to. The
  // planning form does not show them to an owner any more, and hiding a tab is
  // not a permission: without this, an owner's tab could still be pointed at
  // another server through the API with one hand-made request.
  // A workspace with no Admin account yet has nobody else to set the mail up:
  // the account that ran the setup is an owner, and it must be able to configure
  // its own shop. From the day an Admin exists, the plumbing is the admin's.
  const admins = (await listUsers(c.env.DB)).filter((x) => x.active && String(x.role) === 'admin').length;
  const canPlumb = canEditAccess(u, before.accessPeople, before.accessDept) || admins === 0;
  if (!canPlumb) {
    s.notify = before.notify;
    s.company = before.company;
  }
  // An older tab, or a card that only edits the plan, does not send this key at
  // all. Treating "absent" as "empty" would wipe every personal list on an
  // unrelated save, so only an explicit value replaces what is stored.
  // Absent keys keep what is stored. An older tab, or a card that only edits the
  // "Send it later" is a note about where the reminder lives, not a mail
  // setting of its own: a card that does not send it (the planning form, an
  // older tab) keeps the list instead of emptying it.
  if (!body || !body.notify || body.notify.welcomeHold === undefined) {
    s.notify = { ...s.notify, welcomeHold: before.notify.welcomeHold || [] };
  }
  // plan, does not send these at all - treating "absent" as "empty" would wipe
  // every personal list, or every custom role, on an unrelated save.
  if (!body || body.access === undefined) s.access = before.access;
  if (!body || body.accessPeople === undefined) s.accessPeople = before.accessPeople;
  // The department rules are a third way to answer the same question, so a card
  // that does not send them must not delete them either.
  if (!body || body.accessDept === undefined) s.accessDept = before.accessDept || {};
  // Same rule for the invented controls: a card that does not send them (the
  // planning form, an older tab) must not delete every one of them.
  if (!body || body.accessCustom === undefined) s.accessCustom = before.accessCustom || [];
  // A card that does not send the per-person grants (an older tab, a settings
  // form) must not wipe them either.
  if (!body || body.accessGrants === undefined) s.accessGrants = before.accessGrants || {};
  // The same for which departments a card shows.
  if (!body || body.profileDepts === undefined) s.profileDepts = before.profileDepts || {};
  // The firm's own details are edited on one card only; every other save posts
  // the rest of Settings without them and must not blank the invoice header.
  if (!body || body.company === undefined) s.company = before.company;
  // The mail tab and the planning tab are two cards with one row of truth
  // between them. A card sends only the keys it owns; a key it did not send is
  // unchanged, not empty. Without this, saving the plan posted defaults for the
  // mail settings it never showed - the same value written from two places, and
  // whichever saved last won.
  if (!body || body.notify === undefined) s.notify = before.notify;
  if (!body || body.stageSla === undefined) s.stageSla = (before.stageSla || {}) as any;
  if (!body || body.assign === undefined) s.assign = (before.assign || {}) as any;
  // A save that does not carry the switch leaves it where it was - unless that
  // save is the old per-step table arriving with "least busy" in it, which is the
  // switch being asked for in the only language that record knows.
  if (!body || body.autoAssign === undefined) {
    const legacy = ASSIGN_STAGES.some((k) => ['busy', 'named'].includes(String(body?.assign?.[k]?.mode || '')));
    if (!legacy) s.autoAssign = before.autoAssign === true;
  }
  if (!body || body.dur === undefined) s.dur = before.dur;
  if (!body || body.cap === undefined) s.cap = before.cap;
  if (!body || body.tight === undefined) s.tight = before.tight;
  if (!body || body.off === undefined) s.off = before.off;
  if (!body || body.holidays === undefined) s.holidays = before.holidays;
  // Who may edit the matrix, and the rule the Settings screen draws from.
  //
  // The owner always may. So may the Super Admin department - the old rule, kept
  // because a department is how this app says "this person runs the workspace".
  // But the *role* has to count too: an account with the Users power can already
  // create a person and set that person's role, which is more than the matrix
  // does, so refusing it the matrix was a limit that protected nothing and only
  // produced the worst kind of screen - a tick that saves, shows, and changes
  // nothing for the people it was meant for. Anyone who may hand out access may
  // say what that access is.
  // Access control is the Admin login's, plus anybody an admin has ticked the
  // Users power for. An Owner does not get it by role any more - and a
  // department name is a place in the plant, not a set of keys.
  const mayEditMatrix = canEditAccess(u, before.accessPeople, before.accessDept);
  if (!mayEditMatrix) {
    s.access = before.access;
    s.accessPeople = before.accessPeople;
    s.accessDept = before.accessDept || {};
    s.accessCustom = before.accessCustom || [];
    s.accessGrants = before.accessGrants || {};
    s.profileDepts = before.profileDepts || {};
    // Say so, instead of saving the plan and quietly dropping the matrix - that
    // silent drop is what made the form look like it had worked.
    //
    // A key the caller did not send is "unchanged", not "empty": the planning
    // card posts only the plan, and comparing its absent `accessPeople` against
    // the stored lists would refuse a perfectly ordinary save with a message
    // about access control.
    const asked = sanitizeSettings(body);
    const sentAccess = !body || body.access === undefined ? null : !sameAccess(before.access, asked.access);
    const sentPeople = !body || body.accessPeople === undefined ? null : !sameAccess(before.accessPeople, asked.accessPeople);
    const sentCustom = !body || body.accessCustom === undefined
      ? null
      : JSON.stringify(before.accessCustom || []) !== JSON.stringify(asked.accessCustom || []);
    const sentDept = !body || body.accessDept === undefined
      ? null
      : JSON.stringify(before.accessDept || {}) !== JSON.stringify(asked.accessDept || {});
    const sentGrants = body && body.accessGrants !== undefined &&
      JSON.stringify(before.accessGrants || {}) !== JSON.stringify(asked.accessGrants || {});
    const sentProfiles = body && body.profileDepts !== undefined &&
      JSON.stringify(before.profileDepts || {}) !== JSON.stringify(asked.profileDepts || {});
    if (sentAccess === true || sentPeople === true || sentCustom === true || sentDept === true || sentGrants || sentProfiles) {
      return c.json(
        {
          error: 'matrix_locked',
          message: 'You do not have access to change Access control. Your other settings were not saved.',
        },
        403,
      );
    }
  } else if (!can(u, 'users', before.access, before.accessPeople, before.accessDept)) {
    s.access = restrictAccess(before.access, s.access);
    s.accessPeople = restrictPeople(before.accessPeople, s.accessPeople);
    // Handing somebody a floor is handing out access: it keeps the Users power,
    // the same as the matrix does. Everyone else's rows survive untouched.
    s.accessGrants = before.accessGrants || {};
    s.profileDepts = before.profileDepts || {};
    // Same rule for a department: the powerful actions survive only where they
    // already were, so nobody can hand their department more than they hold.
    s.accessDept = restrictDeptAccess(before.accessDept || {}, s.accessDept || {});
  }
  // A control the admin has just invented arrives ticked for everybody.
  //
  // The other reading - "it exists, nobody holds it, so nobody may use it" - is
  // how adding "Login" shut the whole plant out of the CRM on the afternoon it
  // was added. A restriction is an untick somebody makes; a control nobody has
  // is a door nobody can open, which is not what "add an access control" means.
  // Everything is seeded: the roles, the department rules and the personal
  // lists, because each of the three can replace the others.
  const beforeKeys = new Set((before.accessCustom || []).map((d) => d && d.key).filter(Boolean));
  const addedKeys = (s.accessCustom || []).map((d) => d && d.key).filter((k) => !!k && !beforeKeys.has(k));
  if (addedKeys.length) {
    const seeded = seedCustomAccess(s.access, s.accessDept, s.accessPeople, addedKeys);
    s.access = seeded.access;
    s.accessDept = seeded.accessDept;
    s.accessPeople = seeded.accessPeople;
    // Per-person floor grants also replace floor rules, so a new control must
    // start enabled there too, just like it does in personal and role lists.
    s.accessGrants = Object.fromEntries(Object.entries(s.accessGrants || {}).map(([sub, floors]) =>
      [sub, Object.fromEntries(Object.entries(floors || {}).map(([floor, list]) =>
        [floor, [...new Set([...list, ...addedKeys])]]))]));
  }
  /* The departments on an account are written in one place, and this is it.
   *
   * Access control gives somebody a floor by granting them work there; the rest
   * of the app - assignment, hand-over alerts, the team list, the workload -
   * asks the account's own department list, so granting adds the floor to it and
   * taking the grant back removes it again. Nothing else is touched: a floor
   * somebody already worked by hand stays exactly where it is.
   *
   * The same pass keeps the card list honest: a department that is no longer on
   * an account cannot be shown on that person's card.
   */
  {
    const granted: Record<string, Record<string, string[]>> = { ...(s.accessGrants || {}) };
    const shown: Record<string, string[]> = {};
    const people = await listUsers(c.env.DB);
    for (const person of people) {
      const mine = granted[person.sub] || {};
      const had = (before.accessGrants && before.accessGrants[person.sub]) || {};
      let effectiveDepts = departmentsOf(person);
      if (Object.keys(mine).length || Object.keys(had).length) {
        const was = effectiveDepts;
        // A floor that was granted and is not granted now was taken back here, so
        // it leaves with the grant. Anything else on the account stays.
        const target = was.filter((d) => !Object.keys(had).some((k) => sameDept(k, d))
          || Object.keys(mine).some((k) => sameDept(k, d)));
        for (const floor of Object.keys(mine)) {
          if (!target.some((d) => sameDept(d, floor))) target.push(floor);
        }
        const same = target.length === was.length
          && target.every((d) => was.some((x) => x.toLowerCase() === d.toLowerCase()));
        if (!same) await updateUser(c.env.DB, person.sub, { dept: person.dept ?? null, depts: target });
        effectiveDepts = target;
      }
      const askShow = (s.profileDepts && s.profileDepts[person.sub]) || [];
      if (askShow.length) {
        const keep = askShow.filter((d) => effectiveDepts.some((x) => sameDept(x, d)));
        if (keep.length) shown[person.sub] = keep;
      }
    }
    s.accessGrants = granted;
    s.profileDepts = shown;
  }
  await saveSettings(c.env.DB, s, u.sub);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'settings', '1', 'update',
    `Design ${s.dur.des}d, approval ${s.dur.apr}d, procurement ${s.dur.pro}d, capacity ${s.cap} MT/day`);
  // Who may do what is not a planning number. A change to the permission matrix
  // gets its own audit row, because it is the one settings save that can hand
  // somebody the power to delete an order - and it is what the security mail
  // reads. Only an actual change is written, so the ordinary weekly tweak of a
  // lead time stays one row.
  const matrixMoved = ['access', 'accessPeople', 'accessDept', 'accessGrants', 'profileDepts', 'accessCustom']
    .filter((k) => !sameJson((before as unknown as Record<string, unknown>)[k], (s as unknown as Record<string, unknown>)[k]));
  if (matrixMoved.length) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'access', null, 'access-changed',
      `Permission matrix updated by ${u.name || u.email || 'an admin'} (${matrixMoved.join(', ')})`);
  }
  /* A door that closes has to close behind the people already through it.
   *
   * Taking the Login tick away used to mean "from their next sign-in", which for
   * somebody who stays signed in all day is the same as "never". Every account
   * whose door is now shut loses its sessions on the spot, and the audit trail
   * says so once, with their names, because this is the one save that can empty
   * a room.
   */
  if (matrixMoved.length) {
    const shut: User[] = [];
    for (const row of await listUsers(c.env.DB)) {
      if (!row.active) continue;
      if (await maySignIn(c.env.DB, row, s, c.env)) continue;
      await revokeSessionsFor(c.env.DB, row.sub);
      shut.push(row);
    }
    if (shut.length) {
      if (c.env.LIVE) {
        try {
          const live = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
          await live.fetch('https://live.internal/revoke', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ subs: shut.map((row) => row.sub) }), signal: AbortSignal.timeout(5000) });
        } catch (e) { console.error('live access revocation failed', e); }
      }
      await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'access', null, 'login-revoked',
        `Access denied and signed out: ${shut.map((r) => r.name || r.email || r.sub).join(', ')}`);
    }
  }

  /* The planning numbers are not a row: they are the arithmetic every order is
   * read through. Saving them changes each order's planned dates, its RAG and
   * its countdown, and the dashboard on top of that - but the delta could only
   * name the settings row, so every open tab kept the old dates beside a new
   * setting until somebody reloaded.
   *
   * `replan` is the marker that says "nothing you hold is still true": the
   * next poll answers with a full snapshot. It is only written when a key that
   * actually feeds the planner moves, so a mail toggle or a role tick still
   * costs one settings row and nothing else. */
  const PLAN_KEYS = ['dur', 'cap', 'tight', 'off', 'holidays'];
  const moved = PLAN_KEYS.filter((k) =>
    JSON.stringify((before as unknown as Record<string, unknown>)[k] ?? null)
    !== JSON.stringify((s as unknown as Record<string, unknown>)[k] ?? null));
  if (moved.length) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'replan', null, 'settings',
      `Planning inputs changed (${moved.join(', ')}): design ${before.dur.des}→${s.dur.des}d, `
      + `procurement ${before.dur.pro}→${s.dur.pro}d, production ${before.cap}→${s.cap} MT/day`);
  }
  // The settings above are already safe to store; this only tells the person
  // which of the values they typed did not survive, so nothing important
  // quietly goes back to a default.
  const warnings = [...notifyWarnings(body), ...companyWarnings(body)];
  return c.json({ ok: true, warnings, settings: s, ...await receipt(c) });
});

// ---------------------------------------------------------------- stakeholders
app.put('/api/stakeholders', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const u: User = c.get('user');
  for (const [i, r] of rows.entries()) {
    const dept = str(r.dept, 60);
    if (!dept) continue;
    await saveStakeholder(c.env.DB, {
      dept,
      person: str(r.person, 80) || undefined,
      phone: str(r.phone, 30) || undefined,
      email: str(r.email, 120) || undefined,
      scope: str(r.scope, 200) || undefined,
      sort: i,
    });
  }
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'stakeholder', null, 'update',
    `${rows.length} department contacts saved`);
  return c.json({ ok: true, ...await receipt(c) });
});
}

export function registerImportRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- bulk import
app.post('/api/import', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  const u: User = c.get('user');
  const dryRun = body.dryRun === true;
  let created = 0;
  const skipped: string[] = [];
  const problems: { row: number; text: string; reason: string }[] = [];
  // Orders that arrived with no drawing: one mail to the design floor at the end
  // of the batch, not one per row.
  const waiting: { id: string; customer: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const customer = str(r.customer, 200);
    const label = String(r.customer || r.project || r.id || `row ${i + 1}`).slice(0, 80);
    if (!customer) {
      skipped.push(label);
      problems.push({ row: i + 1, text: label, reason: 'No customer name' });
      continue;
    }
    // Dates are the usual culprit in a sheet export: Excel gives serial numbers
    // and dd/mm/yyyy strings. Anything unreadable is imported as "no date" and
    // reported, rather than silently dropped or crashing the plan later.
    for (const k of ['po_date', 'conf_date', 'due_date']) {
      if (r[k] && !validDate(r[k])) problems.push({ row: i + 1, text: label, reason: `${k} "${String(r[k]).slice(0, 24)}" is not a date` });
    }
    if (r.mt !== undefined && r.mt !== '' && !Number.isFinite(Number(r.mt))) {
      problems.push({ row: i + 1, text: label, reason: `mt "${String(r.mt).slice(0, 24)}" is not a number` });
    }
    if (dryRun) continue;
    try {
      const id = await nextId(c.env.DB, fyPrefix(), 'orders');
      await saveOrder(
        c.env.DB,
        id,
        {
          customer,
          project: r.project,
          structure_type: r.structure_type,
          kwp: r.kwp,
          mt: r.mt,
          po_date: r.po_date,
          conf_date: r.conf_date,
          due_date: r.due_date,
          priority: r.priority || 'Medium',
          sales_owner: r.sales_owner,
          o_des: r.o_des,
          o_pro: r.o_pro,
          o_prd: r.o_prd,
          remarks: r.remarks,
          // The value the OC printed. Without these two lines an imported order
          // arrived "not priced" even when the file had its taxable amount.
          rate: r.rate,
          gst: r.gst,
          grand_total: r.grand_total,
          document_values: r.document_values,
          // The OC number the file printed, kept beside our own id.
          ref: r.ref,
          status: 'open',
          // The two intake answers, when the sheet carries them.
          design_ready: r.design_ready === 'yes' ? 'yes' : r.design_ready === 'no' ? 'no' : undefined,
        },
        u.sub,
        true,
      );
      // An imported order was taken by the person who imported it, so the
      // hand-over is done on arrival here too - same rule as the form.
      await openSalesHandover(c.env.DB, id, u);
      // A sheet that names its designers puts them on Design at import, the same
      // way the form's chips do. A name that matches no active account is left
      // for the office to assign rather than guessed.
      const namedDesigners = String(r.designers || '')
        .split(/[,;/|]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
      const team: StageAssignee[] = [];
      for (const ref of namedDesigners) {
        const target = await resolveUserRef(c.env.DB, ref);
        if (isEligibleStageAssignee(target, 'des')) team.push({ sub: target!.sub, name: target!.name || target!.email || null });
      }
      if (team.length) await assignStage(c.env.DB, id, 'des', team, u.sub);
      // The sheet's own answer decides it here too: a batch whose drawings are
      // already made does not open on Design. "Already made" with no designer
      // named is not that answer - it is an order whose drawing nobody can
      // vouch for, so it opens in the pool and the row says why.
      if (String(r.design_ready || '') === 'yes') {
        if (team.length) {
          await openDesignAlreadyDone(c, id, u, str(r.conf_date, 20) || null);
        } else {
          waiting.push({ id, customer });
          problems.push({
            row: i + 1,
            text: label,
            reason: 'design marked done but no designer matched - left open in Design',
          });
        }
      } else {
        // "No" means the drawing is work. The row has to exist for it to be work
        // on: without it the order appeared in the book with no Design step at
        // all, so it never reached the Design desk and nobody was told. The form
        // has always done this through openSalesHandover; the import did not.
        const desMeta = STAGE_META.find((m) => m.key === 'des') || { key: 'des', label: 'Design & BOM', dept: 'Design' };
        const auto = await assignForStage(c.env.DB, id, desMeta, await getSettings(c.env.DB), await listUsers(c.env.DB), u)
          .catch(() => null);
        if (auto) {
          await tellDesignTeam(c, id, customer, [{ sub: auto.sub, name: auto.name || auto.email || null }], u).catch(() => {});
        } else {
          waiting.push({ id, customer });
        }
      }
      created++;
    } catch (err) {
      // A row that fails to save must say why. "1 skipped" with no reason sent
      // somebody hunting through a PDF for a mistake the database had made.
      const why = String((err && (err as any).message) || err || 'save failed').slice(0, 140);
      skipped.push(`${customer} (save failed)`);
      problems.push({ row: i + 1, text: label, reason: `save failed: ${why}` });
    }
  }
  // The whole batch, in one mail. A dry run tells nobody anything: it wrote
  // nothing, so there is nothing to take.
  if (!dryRun && waiting.length) await tellDesignFloor(c, waiting, u).catch(() => {});
  const summary = dryRun
    ? `${rows.length} rows checked, ${problems.length} problem(s)`
    : `${created} orders imported, ${skipped.length} skipped`;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', null, dryRun ? 'import_check' : 'import', summary);
  return c.json({
    ok: true,
    dryRun,
    checked: rows.length,
    created,
    skipped,
    problems: problems.slice(0, 100),
    snapshot: dryRun ? undefined : await snapshot(c),
  });
});

// ---------------------------------------------------------------- import-file archive
app.post('/api/import-files', async (c) => {
  // Require Drive configured; import files go to Drive only, no D1 fallback.
  if (!driveConfigured(c.env)) {
    return c.json({ error: 'archive_unavailable', message: 'Import file archive not configured' }, 503);
  }
  const denied = guard(c, 'order');
  if (denied) return denied;
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'bad_request', message: 'Expected a file upload' }, 400);

  const file = form.get('file');
  if (!file || typeof file === 'string') return c.json({ error: 'bad_request', message: 'No file was sent' }, 400);

  const declared = (file as File).size || 0;
  const limit = 25 * 1024 * 1024; // 25 MB for import files
  if (declared > limit) {
    return c.json(
      { error: 'too_large', message: `Import files up to 25 MB are allowed` },
      413,
    );
  }

  const filename = safeName((file as File).name);
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const seen = inspectFile(bytes, filename, limit);
  if (!seen.ok) {
    return c.json({ error: 'file_rejected', message: seen.reason || 'That file was refused.' }, 415);
  }
  const mime = seen.mime;

  // Look up the system order number from the OC reference, so the file name
  // carries the order id (e.g. 001, 024) before the OC reference.
  const ocRef = String(form.get('oc_ref') || '').trim();
  let orderNum = String(form.get('order_num') || '').trim();
  if (!orderNum && ocRef) {
    try {
      const row = await c.env.DB.prepare('SELECT id FROM orders WHERE ref = ?').bind(ocRef).first<{ id: string | null }>();
      const m = String(row?.id || '').match(/ARS-\d+-(\d+)/);
      if (m) orderNum = m[1];
    } catch {}
  }

  // The bridge must support slash-separated paths (see README) before this is deployed.
  const sent = await driveUpload(c.env, {
    base64: base64Of(bytes),
    fileName: archiveOriginalName(filename, ocRef, orderNum),
    mimeType: mime,
    folder: 'ARS Software Cloud Data/OC and Imported Orders',
    dedupeScope: 'import-original',
  });
  if (!sent.ok) {
    // Never acknowledge an archive that did not save the bytes. The import
    // screen keeps the form open so the user can retry without creating orders.
    return c.json({ ok: false, error: 'archive_unavailable', message: (sent as any).message || 'Archive unavailable' }, 502);
  }

  return c.json({ ok: true, storage: 'gdrive', fileId: String(sent.fileId), folder: 'ARS Software Cloud Data/OC and Imported Orders', name: filename, size: bytes.length });
});
}

export function registerSyncRoutes(app: Hono<Ctx>) {
app.get('/api/delta', async (c) => {
  const db = c.env.DB;
  // The row the guard already read. Without it a poll reads it twice; with it,
  // a poll with nothing to report reads exactly one row in total.
  const revRow = c.get('revRow') as RevisionRow | undefined;
  const today = todayISO();
  const clientDay = c.req.query('day');
  const cursor = {
    rev: String(c.req.query('rev') || ''),
    // Date-derived order status and dashboard totals must all be recomputed at
    // midnight, even if no database row changed while the tab was open.
    seq: clientDay && clientDay !== today ? 0 : Number(c.req.query('seq')),
  };
  const delta = await buildDelta(
    db,
    cursor,
    today,
    () => snapshot(c),
    revRow ? { rev: revRow.n ?? 0, seq: revRow.events_seq ?? 0 } : undefined,
  );

  // A delta is a fragment: it only means anything applied on top of the state a
  // client already holds. Caching it, or letting a shared cache answer a second
  // caller with it, would hand one user's rows to another.
  c.header('Cache-Control', 'private, no-store');
  if (delta.note !== 'delta') return c.json(delta);
  const expanded = await expandDelta(c, delta.changes || {});
  // `deleted` is a list of instructions, not rows: keep it out of `expanded` so
  // the two never disagree about what a key means.
  const deleted = delta.changes?.deleted;
  // Members who no longer exist. Kept beside `deleted` because both are
  // instructions to remove a row the client already holds, not rows to add.
  const deletedUsers = delta.changes?.deletedUsers;

  // If a *different* client is asking, this call is itself the proof that a
  // change is waiting for the others - nudge them rather than waiting for their
  // next poll. Doing it here means every write path is covered by construction:
  // a mutation, a cron job and a second browser all end up in this route.
  if ((delta.note === 'delta' && expanded && Object.keys(expanded).length) || deleted?.length) {
    let ctx: ExecutionContext | undefined;
    try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
    // Awaited deliberately: without an ExecutionContext a floating promise is
    // dropped, and the push would never leave the Worker.
    await nudgeLive(c.env, ctx, delta.revision);
  }
  return c.json({ ...delta, expanded, deleted, deletedUsers });
});

app.get('/api/revision', async (c) => {
  const me: User = c.get('user');
  // Answered from the row the guard read: one row, no extra query.
  const revRow = c.get('revRow') as RevisionRow | undefined;
  const token = revRow ? String(revRow.n ?? 0) : await revisionToken(c.env.DB);
  return c.json({ token, today: todayISO(), sub: me.sub });
});
}

export function registerInsightsRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- who is on
/**
 * Who has a tab open right now.
 *
 * The socket already broadcasts this to every tab, so this endpoint is not how
 * the panel normally updates - it is the answer for a screen that is open when
 * the socket is not (a laptop that just woke, a proxy eating upgrades) and for
 * the Refresh button, which must not have to wait for a heartbeat to say
 * something true. A Durable Object that is asleep costs one wake; if it cannot
 * be reached, an empty list is honest - the sockets on every tab still are.
 */
app.get('/api/presence', async (c) => {
  if (!c.env.LIVE) return c.json({ here: [], live: false });
  try {
    const target = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
    const res = await target.fetch('https://live.internal/presence', {
      signal: AbortSignal.timeout(3000),
    });
    const body = (await res.json()) as { here?: unknown[] };
    return c.json({ here: Array.isArray(body.here) ? body.here : [], live: true });
  } catch {
    return c.json({ here: [], live: false });
  }
});

// ---------------------------------------------------------------- activity
/** A `YYYY-MM-DD` query value, or nothing - a half-typed date must not filter. */
function dayOrUndefined(v: string | undefined): string | undefined {
  const d = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
}

app.get('/api/activity', async (c) => {
  const caps = (c.get('caps') || {}) as Record<string, boolean>;
  if (!caps.page_activity) {
    return c.json({ error: 'forbidden', message: 'The activity log is not one of your screens.' }, 403);
  }
  const limit = Math.min(500, Math.max(1, Number(c.req.query('limit')) || 200));
  // The audit trail is the first place anyone looks after a mistake, so it can
  // be narrowed to one entity, one person, or a phrase - and paged backwards.
  const events = await listEvents(c.env.DB, {
    limit,
    entity: c.req.query('entity') || undefined,
    actor: c.req.query('actor') || undefined,
    q: c.req.query('q') || undefined,
    from: dayOrUndefined(c.req.query('from')),
    to: dayOrUndefined(c.req.query('to')),
    before: Number(c.req.query('before')) || undefined,
  });
  return c.json({
    activity: events,
    entities: await listEventEntities(c.env.DB),
    actors: await listEventActors(c.env.DB),
    nextBefore: events.length ? (events[events.length - 1] as any).id : null,
  });
});


// ---------------------------------------------------------------- analytics
app.get('/api/analytics', async (c) => {
  // Computed from the same snapshot data everyone else sees, so the numbers can
  // never disagree with the order list on the next tab. Read in one batch: five
  // independent tables, and the old sequential try/catch chain paid for five
  // round trips in a row before the arithmetic could start.
  const db = c.env.DB;
  const [orders, stages, dispatches, settings, people, users] = await Promise.all([
    listOrderRows(db).catch(() => [] as any[]),
    listStageRows(db).catch(() => [] as any[]),
    listDispatchRows(db).catch(() => [] as any[]),
    getSettings(db).catch(() => ({}) as any),
    listDeptPeople(db).catch(() => [] as any[]),
    listUsers(db).catch(() => [] as any[]),
  ]);
  try {
    const enriched = enrich(orders, stages, dispatches, settings, headsFrom(rosterFrom(people, users)), todayISO());
    try { return c.json({ analytics: analytics(enriched, settings) }); } catch { /* fall through */ }
  } catch { /* enrich */ }
  return c.json({ analytics: { orders: orders.length, stages: stages.length, dispatches: dispatches.length, settings } });
});
}

export function registerShareRoute(app: Hono<Ctx>) {
/**
 * The link the customer opens.
 *
 * No session, no snapshot, no redirect: a token in, a PDF out. It is the only
 * public route in the app, so it is deliberately the narrowest one - a bad or
 * expired token is a 404 with no detail, and the response can never be cached by
 * anything between here and the customer.
 */
app.get('/s/:token', async (c) => {
  const row = await readShare(c.env.DB, c.req.param('token'));
  if (!row) {
    return new Response('This link is not valid any more. Ask us for a fresh one.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive' },
    });
  }
  const out = await renderDoc(c.env, row.doc_kind, row.doc_id).catch((e: any) => {
    console.error('share pdf failed', e && (e.stack || e.message));
    return null;
  });
  if (!out) return new Response('This document is not available.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  return new Response(out.bytes as unknown as BodyInit, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${fileFor(row.doc_no)}"`,
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      'referrer-policy': 'no-referrer',
    },
  });
});
}

