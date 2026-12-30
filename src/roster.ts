/**
 * Who is where: department rosters, the first heads of each
 * department, overdue escalations, the Management access lists and
 * the order-derived counters the dashboard panels read.
 *
 * Extracted verbatim from worker.ts (split slice 4). `snapshot()`
 * itself stays in the entry file for now and builds on these.
 */
import { 
  can, capabilities, dashboard, departmentsOf, enrich, getSettings, lastActivityByOrder, listActivityDays, listDeptPeople, listDispatchRows, listOrderRows, listStageRows, listUsers, matrixGranted, workload,
 } from './db';
import type {EnrichedOrder, User } from './db';
import { STAGES, STAGE_META, dayDiff, todayISO } from './plan';
import type {Settings, StageKey } from './plan';

export type RosterPerson = {
  id: string;
  dept: string;
  /**
   * Every department they work in, primary first. `dept` is the first of these;
   * the list is here so the pipeline labels and the team lists can put one
   * person under each of their floors instead of picking one and losing the
   * other.
   */
  depts?: string[];
  name: string | null;
  email: string | null;
  phone: string | null;
  sub: string | null;
  account: boolean;
  /** The account role, for display; it never hides a name from a picker. */
  role?: string;
  /** Explicit for the browser's assignee lists; manual names are never active accounts. */
  active?: boolean;
  /**
   * Whole days since this account last used the dashboard, present only when
   * it is two or more: the assign picker warns with an ⓘ before work lands on
   * somebody who has not opened it lately. Exact sign-in stamps stay behind
   * the profile-activity permission; this is only the coarse gap.
   */
  idle?: number;
  /** This account has never signed in at all (and never recorded activity). */
  never?: boolean;
  /** The stages this account may work, from Access control. */
  can?: string[];
};

/**
 * The roster with each person's stage permissions.
 *
 * A stage team used to be "everybody whose department matches", which made the
 * Access screen a half-truth: an admin could tick Design for a Management person
 * and that person still never appeared in Design's picker. The picker reads this
 * list now, so a grant shows up exactly where it applies.
 */
export function rosterWithCaps(roster: RosterPerson[], users: User[], settings: any): RosterPerson[] {
  const bySub = new Map(users.map((u) => [String(u.sub), u]));
  const stages = STAGES as readonly string[];
  return roster.map((p) => {
    const u = p.sub ? bySub.get(String(p.sub)) : undefined;
    if (!u) return { ...p, can: [] as string[] };
    const caps = capabilities(u, settings.access, settings.accessPeople,
      (settings.accessCustom || []).map((d: any) => d.key), settings.accessDept, settings.accessGrants);
    return { ...p, can: stages.filter((k) => !!caps[k]) };
  });
}

/** Everyone in every department: accounts first, then names added by hand. */
export function rosterFrom(
  people: Awaited<ReturnType<typeof listDeptPeople>>,
  users: User[],
  activityDays?: Map<string, string>,
  today?: string,
): RosterPerson[] {
  const out: RosterPerson[] = [];
  for (const u of users) {
    if (!u.dept || !u.active) continue;
    const list = departmentsOf(u);
    // The assign picker's quiet warning: two or more whole days since this
    // account last used the dashboard, or never at all. Absent when the caller
    // did not ask, so internal rosters (heads, digests) pay nothing for it.
    let idle: number | undefined;
    let never = false;
    if (activityDays) {
      const day = activityDays.get(u.sub);
      if (!day) never = true;
      else {
        const gap = dayDiff(today || todayISO(), day);
        if (gap >= 2) idle = gap;
      }
    }
    out.push({
      // `depts` only when there is more than one floor: a list of one is `dept`,
      // and repeating it on every row of every snapshot is weight for nothing.
      id: 'acct-' + u.sub, dept: u.dept, ...(list.length > 1 ? { depts: list } : {}),
      name: u.name, email: u.email, phone: u.phone || null, sub: u.sub, account: true,
      role: u.role, active: !!u.active,
      ...(idle !== undefined ? { idle } : {}), ...(never ? { never: true } : {}),
    });
  }
  for (const p of people) {
    out.push({ id: p.id, dept: p.dept, name: p.name, email: p.email, phone: p.phone, sub: p.sub, account: false, active: false });
  }
  // One account is one row. An account with several departments already carries
  // them in `depts`; a second row for the same sub drew the same name twice in
  // every stage picker.
  const seen = new Set<string>();
  return out.filter((p) => {
    if (!p.sub) return true;
    if (seen.has(p.sub)) return false;
    seen.add(p.sub);
    return true;
  });
}

export async function deptRoster(db: D1Database, withIdle = false): Promise<RosterPerson[]> {
  const [people, users, activityDays] = await Promise.all([
    listDeptPeople(db), listUsers(db), withIdle ? listActivityDays(db) : Promise.resolve(undefined),
  ]);
  return rosterFrom(people, users, activityDays);
}

/** First couple of names per department, for the pipeline labels. */
export function headsFrom(roster: RosterPerson[]): Record<string, string> {
  const out: Record<string, string> = {};
  const seen: Record<string, number> = {};
  for (const p of roster) {
    if (!p.name) continue;
    const floors = p.depts && p.depts.length ? p.depts : [p.dept];
    for (const floor of floors) {
      if (!floor) continue;
      const n = seen[floor] || 0;
      if (n >= 2) continue;
      seen[floor] = n + 1;
      out[floor] = out[floor] ? out[floor] + ' · ' + p.name : p.name;
    }
  }
  return out;
}

// ---------------------------------------------------------------- alerts
export type Escalation = {
  id: string;
  customer: string;
  stage: string;
  dept: string;
  assignee: string;
  days: number;
  due: string | null;
  level: 'Escalated' | 'Critical';
};

/** Stages that stayed overdue past the escalation window, worst first. */
export function escalations(orders: EnrichedOrder[], settings: Settings, today: string): Escalation[] {
  const limit = Math.max(1, settings.notify?.escalate || 2);
  const keys: StageKey[] = ['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'];
  const out: Escalation[] = [];
  for (const o of orders) {
    if (o.status !== 'open' || o.live.rag === 'CLOSED') continue;
    const key = keys.find((k) => !(o.a as any)[k]);
    if (!key) continue;
    const due = o.live.plan ? (o.live.plan as any)[key] : null;
    const days = due ? Math.max(0, dayDiff(today, due)) : 0;
    if (days < limit) continue;
    const meta = STAGE_META.find((m) => m.key === key);
    out.push({
      id: o.id,
      customer: o.customer || o.id,
      stage: meta?.label || key,
      dept: o.live.dept,
      assignee: o.asg?.[key]?.name || '',
      days,
      due,
      level: days >= limit * 2 ? 'Critical' : 'Escalated',
    });
  }
  return out.sort((a, b) => b.days - a.days).slice(0, 60);
}

/** Effective permissions for the Access editor only. A person can be added to
 * Management from another department, so the baseline covers every account.
 * Older workspaces can have separate per-department grants. Starting from the
 * server's actual answer prevents changing a checkbox from silently taking away
 * (or inventing) unrelated permissions when those old grants become one list.
 */
export function managementAccessLists(users: User[], settings: Settings): Record<string, string[]> {
  const custom = (settings.accessCustom || []).map((d) => d.key);
  return Object.fromEntries(users.map((u) => {
    const caps = capabilities(u, settings.access, settings.accessPeople, custom, settings.accessDept, settings.accessGrants);
    // `users` also controls who edits this matrix, and role presets alone must
    // never grant that authority. Preserve the matrix's explicit answer, not
    // the broader operational capability of an Owner or Manager.
    caps.users = matrixGranted(u, 'users', settings.accessPeople, settings.accessDept);
    return [u.sub, Object.keys(caps).filter((key) => caps[key])];
  }));
}

/** The order-derived panels without loading the rest of the workspace snapshot. */
export async function derivedData(db: D1Database) {
  const [settings, orders, stages, dispatches, peopleRows, users, lastActivity, activityDays] = await Promise.all([
    getSettings(db), listOrderRows(db), listStageRows(db), listDispatchRows(db),
    listDeptPeople(db), listUsers(db), lastActivityByOrder(db), listActivityDays(db),
  ]);
  const today = todayISO();
  const roster = rosterFrom(peopleRows, users, activityDays, today);
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  return {
    today,
    settings,
    users,
    people: rosterWithCaps(roster, users, settings),
    orders: enriched,
    dashboard: dashboard(enriched, 16, settings, lastActivity),
    workload: workload(enriched, users, today),
    escalations: escalations(enriched, settings, today),
  };
}
