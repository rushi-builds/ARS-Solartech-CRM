import {
  DEFAULT_ACCESS, DEFAULT_SETTINGS, STAGES, STAGE_META, validDate, dayDiff, todayISO,
  type AccessMap, type PeopleAccess, type Actuals, type Settings,
  type StageKey, type DeptGrants, liveStatus, planOrder, capacityPlan, type PlanOrder, NUMBERED_STAGES,
  currentStageIndex, STAGE_KEYS_FOR_INDEX,
  withAccessVersion,
  ACCESS_VERSION,
  foldDept,
  sameDept,
  ADMIN_PAGES,
  PAGE_ACTIONS,
  ACCESS_ACTIONS,
} from './plan';
import { quoteNo, nextQuoteSeq, quoteTotals } from './quote';
import { leadPriorityOf, leadStageOf } from './sales';
import { outsideNo, nextOutsideSeq } from './outside';

/** Presets plus any custom job title an admin typed (e.g. "Store Keeper"). */
export type Role = 'owner' | 'admin' | 'manager' | 'editor' | 'viewer' | (string & {});

/**
 * The designated super admin, if the deployment sets one. A personal address
 * used to be compiled into this file, which meant anybody with the Users power
 * could reset that person's password and sign in as them. It is now a Worker
 * variable/secret (`ROOT_ADMIN_EMAIL`) and simply absent by default - the first
 * owner account is already the owner and does not need a second back door.
 */
export function rootAdminEmail(env?: { ROOT_ADMIN_EMAIL?: string }): string | null {
  const v = String(env?.ROOT_ADMIN_EMAIL || '').trim().toLowerCase();
  return v || null;
}

export function isRootAdmin(u: { email?: string | null } | null, env?: { ROOT_ADMIN_EMAIL?: string }): boolean {
  const root = rootAdminEmail(env);
  return !!root && !!u && String(u.email || '').trim().toLowerCase() === root;
}

export type User = {
  sub: string;
  email: string | null;
  name: string | null;
  dept: string | null;
  phone?: string | null;
  role: Role;
  active: number;
  /** Super admin of their own department: opens advanced Settings. */
  dept_admin?: number;
  /**
   * This person switched mail off for themselves. Zero means on.
   *
   * It is deliberately not merged into `settings.notify.mailMute`: that list is
   * an admin's decision about somebody else, this is the person's own, and both
   * have to survive the other being saved.
   */
  mail_off?: number;
  mail_off_note?: string | null;
  mail_off_at?: string | null;
  /**
   * How often this person wants mail: null/'all' means every mail as it
   * happens, 'digest' means one morning briefing and nothing instant.
   */
  mail_mode?: string | null;
  /**
   * Every department this person works in, primary first, as JSON.
   *
   * A shop this size does not have one person per department: the store keeper
   * also runs dispatch, the designer also handles purchase. `dept` stays the
   * first one - it is what the profile card shows and what older rows still
   * carry - and this holds the rest.
   */
  depts?: string | null;
  /** 'light' or 'dark' - the palette this person chose. Null means light. */
  theme?: string | null;
  /** When the photo last changed. Null means there is no photo. */
  photo_at?: string | null;
  /**
   * The hue this person chose for their initials face in Edit profile.
   * Null means "picked from the name" - the colour still follows the person,
   * it just is not one they chose themselves.
   */
  ava_hue?: number | null;
  /**
   * A full colour of their own (#rrggbb) from the same picker. When present
   * it outranks ava_hue: the hue is a quick choice, this is theirs.
   */
  ava_color?: string | null;
  /**
   * One when this person has not been sent a welcome yet - because the mail was
   * held while the accounts were being added, or because the send failed.
   * Cleared the moment one goes out. A person who has already been welcomed is
   * never mailed again by the bulk send.
   */
  welcome_pending?: number;
  /** Free text job title, e.g. "Store Keeper". Shown on the profile card. */
  job_title?: string | null;
  /** Instagram, LinkedIn and Teams, as typed - a handle or a full URL both work. */
  instagram?: string | null;
  custom_label?: string | null;
  custom_url?: string | null;
  linkedin?: string | null;
  teams?: string | null;
  /** When the account was made, so the card can say "member since". */
  created_at?: string | null;
  /** First and last successful sign-in. Written once per sign-in. */
  first_login_at?: string | null;
  last_login_at?: string | null;
};

/** Every column a User row is built from, so the selects cannot drift apart. */
// Sign-in dates are deliberately excluded from general user rows. The protected
// profile-activity endpoint fetches them only for authorized viewers.
const USER_COLS = 'sub, email, name, dept, phone, role, active, dept_admin, mail_off, mail_off_note, mail_off_at, mail_mode, depts, photo_at, ava_hue, ava_color, theme, job_title, instagram, linkedin, teams, custom_label, custom_url, created_at, welcome_pending';

// Department -> what they are allowed to touch.
const DEPT_ACTIONS: Record<string, string[]> = {
  // Sales owns both the order entry and the hand-over that puts it in the plant.
  Sales: ['order', 'sal'],
  Design: ['des', 'apr'],
  // Production now covers the planning that used to be its own department: the
  // override it had (capacity, holidays, the plan) travels with the name, while
  // the backend Settings stay with the department super admin flag - that power
  // was never a department's to hand out.
  Production: ['ps', 'pf', 'ovr'],
  Purchase: ['mat'],
  Store: ['mat'],
  'QA / QC': ['qc'],
  Dispatch: ['dsp', 'disp'],
  Management: [],
};

export type Action =
  | 'order' | 'ovr' | 'settings' | 'users' | 'delete' | 'approve'
  | 'send'
  | 'das' | 'page_quotations' | 'quote_write' | 'profile_activity'
  | 'sal' | 'des' | 'apr' | 'mat' | 'ps' | 'pf' | 'qc' | 'dsp' | 'disp'
  | 'assign_purchase' | 'assign_production' | 'assign_qc' | 'assign_dispatch';

/** The department whose members open the advanced backend Settings. */
export const SUPER_ADMIN_DEPT = 'Super Admin';

/**
 * True for the department super admin: either the department is named
 * "Super Admin" (typed as a custom department or picked from the list), or an
 * Admin ticked the extra flag on the account.
 */
export function isDeptSuperAdmin(u: { dept?: string | null; dept_admin?: number } | null): boolean {
  if (!u) return false;
  if (u.dept_admin) return true;
  return /^super[\s_-]*admin$/i.test(String(u.dept || '').trim());
}

// Stage actions belong to exactly one department, so "only the stages of their
// department" (the rule the README states) is expressible without touching the
// editable matrix, which stays the authority for the broader actions.
const STAGE_DEPT: Record<string, string> = {
  sal: 'Sales',
  des: 'Design', apr: 'Design', das: 'Design',
  mat: 'Purchase', ps: 'Production', pf: 'Production',
  qc: 'QA / QC', dsp: 'Dispatch', disp: 'Dispatch',
  // The desk's three acts belong to Sales for the same reason `sal` does: they
  // are the sales floor's work, and a department that has no sales in it has no
  // enquiries to record. Without this an Editor with no department at all was
  // handed the whole desk - the sales preset says yes and nothing narrowed it -
  // which is the exact hole the "no department is no access" rule was written to
  // close. Being in Sales is now a second, necessary yes.
  lead: 'Sales', lfup: 'Sales', lwon: 'Sales',
};

/** Departments that never had a preset keep the stage-level default. */
const STAGE_ACTIONS: Action[] = ['sal', 'des', 'apr', 'das', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp'];

// The sales desk's three acts, named once: they are scoped to Sales like the
// stages are, but they are not stage hand-overs - nobody "moves a lead" through
// the plant - so they stay out of `STAGE_ACTIONS` and out of the departments
// that fall back to it.
const SALES_ACTS: string[] = ['lead', 'lfup', 'lwon'];

/**
 * The matrix's own answer to "does it hand this person `action` on purpose?".
 *
 * Deliberately not `can()`: `can()` answers what a person may do, and an Owner
 * answers yes to everything by role - including the preset lists, which ship
 * with `users` on. This reads only the two places an admin actually chooses: the
 * person's own list, and the rule for their department. That is what lets one
 * owner be given Access control without every owner inheriting it.
 */
export function matrixGranted(
  u: { sub?: string | null; dept?: string | null; active?: number } | null,
  action: Action | string,
  people?: PeopleAccess,
  deptAccess?: Record<string, string[]>,
): boolean {
  if (!u || u.active === 0) return false;
  const mine = people && u.sub ? people[u.sub] : undefined;
  if (Array.isArray(mine)) return mine.includes(action);
  const mineDepts = departmentsOf(u as User);
  if (!mineDepts.length || !deptAccess) return false;
  // Any department they work in counts: the store keeper who also runs dispatch
  // answers to dispatch's rule for dispatch's work.
  for (const key of mineDepts) {
    for (const [name, list] of Object.entries(deptAccess)) {
      if (sameDept(name, key) && Array.isArray(list) && list.includes(action)) return true;
    }
  }
  return false;
}

/**
 * Who may edit the access matrix itself.
 *
 * That is the Admin login, and nothing else - except the people an admin has
 * deliberately ticked `users` for: one person at a time (Department → Members →
 * that person) or a whole department. So an owner sees this screen only when an
 * admin has given it to that owner, and the admin decides which owner that is.
 *
 * Owners do not get it by role, a department name means nothing, and there is no
 * exception for the first account: creating an Admin does not need this screen,
 * so a shop can always make the account that holds it.
 */
export function canEditAccess(
  u: User | null,
  people?: PeopleAccess,
  deptAccess?: Record<string, string[]>,
): boolean {
  if (!u || !u.active) return false;
  if (String(u.role || '') === 'admin') return true;
  return matrixGranted(u, 'users', people, deptAccess);
}

export function departmentOf(u: User | null): string | null {
  const d = String(u?.dept || '').trim();
  return d ? foldDept(d) : null;
}

/** Every department this person works in, primary first, folded and unique. */
export function departmentsOf(u: { dept?: string | null; depts?: string | null } | null): string[] {
  if (!u) return [];
  const list: string[] = [];
  const raw = String(u.depts || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list.push(...parsed.map(String));
      else list.push(raw);
    } catch {
      list.push(...raw.split(','));
    }
  }
  // `dept` is the primary: it comes first whatever the stored list says, so the
  // card, the directory and the paper trail all agree on "which one".
  const primary = String(u.dept || '').trim();
  if (primary) list.unshift(primary);
  const out: string[] = [];
  for (const d of list) {
    const folded = foldDept(d);
    if (folded && !out.includes(folded)) out.push(folded);
  }
  return out;
}

/**
 * Is this person on the sales team?
 *
 * One rule, in one place, because it is asked in three: who the board scores,
 * who the order form may credit, and who the team route lists. It was once the
 * access tick alone, which put the owner and the design desk on the sales
 * scoreboard with zero orders beside their names - a chart of people who are not
 * selling. The department is the shop's own answer to "who sells", and it is
 * already stored, so it is read rather than typed a second time.
 *
 * Accessibility is a different question and stays where it is: `page_sales`
 * decides who may open the page, this decides who the page is about.
 */
export function onSalesTeam(u: { active?: boolean | number; dept?: string | null; depts?: string | null } | null): boolean {
  if (!u || !u.active) return false;
  return departmentsOf(u).includes('Sales');
}

/**
 * A department list, cleaned for storage.
 *
 * Keeps the order the shop typed - the first is the primary - folds every name
 * onto its real spelling, drops the two places that are not departments at all
 * (Admin and Super Admin are authorities, not a floor of the plant), and caps
 * the list so a paste of the whole company cannot arrive as one row.
 */
export function cleanDeptList(raw: unknown): string[] {
  const values: string[] = [];
  if (Array.isArray(raw)) values.push(...raw.map(String));
  else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        values.push(...(Array.isArray(parsed) ? parsed.map(String) : [trimmed]));
      } catch {
        values.push(...trimmed.split(','));
      }
    } else {
      values.push(...trimmed.split(','));
    }
  }
  const out: string[] = [];
  for (const v of values) {
    const folded = foldDept(String(v || '').trim().replace(/\s+/g, ' '));
    if (!folded) continue;
    if (/^super[\s_-]*admin$/i.test(folded) || /^admin$/i.test(folded)) continue;
    if (!out.some((d) => d.toLowerCase() === folded.toLowerCase())) out.push(folded);
    if (out.length >= 6) break;
  }
  return out;
}

/** True when the two share at least one department. */
export function sharesDept(
  a: { dept?: string | null; depts?: string | null } | null,
  b: { dept?: string | null; depts?: string | null } | null,
): boolean {
  const one = departmentsOf(a);
  const two = departmentsOf(b);
  return one.some((d) => two.some((e) => e.toLowerCase() === d.toLowerCase()));
}

export function can(
  u: User | null,
  action: Action | string,
  access?: AccessMap,
  people?: PeopleAccess,
  deptAccess?: Record<string, string[]>,
): boolean {
  if (!u || !u.active) return false;
  return canWithDepts(u, action, access, people, deptAccess, departmentsOf(u));
}

/**
 * `can()` with the person's departments already read.
 *
 * `capabilities()` asks `can()` once per action - forty-odd questions about the
 * same account in one breath - and each answer used to re-parse `users.depts`
 * and re-walk the department rules. The rule itself is identical; the caller
 * just hands in what it already knows. Read-only: nothing is cached between
 * calls or requests.
 */
function canWithDepts(
  u: User,
  action: Action | string,
  access: AccessMap | undefined,
  people: PeopleAccess | undefined,
  deptAccess: Record<string, string[]> | undefined,
  mineDepts: string[],
  foldedRules?: Map<string, string[]>,
): boolean {
  if (!u.active) return false;
  // A screen is not an action. Which pages a person may open is answered by the
  // matrix for everybody - the owner included, because "the owner runs the shop"
  // is not the same sentence as "the owner may read the admin's activity trail".
  const page = String(action).startsWith('page_');
  if (page) {
    // The Admin login keeps its own Administration screens whatever the matrix
    // says: the account that hands out access must not be able to lock itself
    // out of the tools it hands it out with.
    if (String(u.role || '') === 'admin' && (ADMIN_PAGES as readonly string[]).includes(String(action))) return true;
  } else {
    // The administrative recovery account retains its connection settings.
    // Owner actions, like everybody else's, follow the stored matrix.
    if (u.role === 'admin' && ['conn', 'settings', 'users', 'profile_activity'].includes(String(action))) return true;
  }
  // Legacy: an account whose department was named "Super Admin" (or ticked
  // dept_admin before roles did this job) still opens the backend Settings, so
  // nobody loses a page they were using. It does NOT open Access control - that
  // is `users`, and `users` is owners, admins and whoever they tick.
  if (!page && u.role !== 'owner' && isDeptSuperAdmin(u) && action === 'settings') return true;
  // One person's own list, when an admin has set one, beats their role. This
  // is the whole point of the per-person block in Access control: it decides
  // for that account alone, and the role's list still governs everyone else.
  const mine = people && u.sub ? people[u.sub] : undefined;
  if (Array.isArray(mine)) return mine.includes(action);
  // Then the department's own rule, which is what the Access screen edil answer - an empty list means "nobody in this
  // department" - so it must be checked by presence, not by truthiness.
  /**
   * The rule written for one floor, or null when nobody has written one.
   *
   * A rule governs its own floor and nothing else: an empty Dispatch list means
   * "nobody in Dispatch", not "nobody who has ever been to Dispatch" - so a
   * person who also works Sales keeps their Sales work. That is the one reading
   * of multi-department access that neither widens nor narrows a rule an admin
   * wrote for a different floor.
   */
  // `foldedRules` is the same table folded once by a caller asking about many
  // actions for one person. Built per call when absent - never cached.
  const folded: Map<string, string[]> | null = deptAccess
    ? (foldedRules || (() => {
        const m = new Map<string, string[]>();
        for (const [name, list] of Object.entries(deptAccess)) {
          if (!Array.isArray(list)) continue;
          const key = foldDept(name);
          if (key && !m.has(key)) m.set(key, list);
        }
        return m;
      })())
    : null;
  const ruleFor = (deptKey: string): string[] | null => (folded ? folded.get(deptKey) || null : null);
  if (mineDepts.length && folded) {
    const rules = mineDepts.map(ruleFor);
    if (rules.some((list) => !!list && list.includes(action))) return true;
    // Every floor they work has a rule and none of them hands this out.
    if (rules.every((list) => !!list)) return false;
  }
  // The floors with no rule of their own are the ones the role still answers
  // for; a ruled floor has already said yes or no above.
  const openDepts = mineDepts.filter((d) => ruleFor(d) === null);
  const map = access || DEFAULT_ACCESS;
  const preset = map[u.role];
  // A page is answered by the list and by nothing else: the Editor's
  // department-scoped shortcut below is about work, not about screens.
  if (page) return Array.isArray(preset) ? preset.includes(String(action)) : false;
  if (preset) {
    // An Editor is scoped to its own department: Sales raises the orders and
    // works the hand-over, every other department works its own stage. Checked
    // before the preset list because `order` is not in the Editor preset - the
    // department is what decides it. A department with no rule gets nothing: a
    // missing department must never widen access, which is what the old
    // fall-through to `true` did.
    if (u.role === 'editor' && (action === 'order' || action === 'quote_read' || action === 'quote_write' || SALES_ACTS.includes(action) || (STAGE_ACTIONS as string[]).includes(action))) {
      const depts = openDepts;
      if (!depts.length) return false;
      const mapped = depts.map((d) => DEPT_ACTIONS[d]).find(Boolean);
      // A department typed by hand has no stage map of its own: the work it does
      // is written in the Access screen, as the rule for that department, and
      // that rule is read above. Nothing here guesses on its behalf.
      if (!mapped) return false;
      // Two answers, both required. The matrix says what an Editor may do and
      // the department says where. Asking only the department - what this did
      // before - meant unticking "New order" for Editor saved perfectly and
      // changed nothing, which is exactly how a permission screen loses trust.
      if (!preset.includes(action)) return false;
      // The union of their shops: design work if design is one of them, the
      // lorry load if dispatch is.
      return depts.some((dept) => {
        const own = DEPT_ACTIONS[dept];
        const deptAction = action === 'quote_write' || action === 'quote_read' ? 'order' : action;
        if (own && own.includes(deptAction)) return true;
        return sameDept(STAGE_DEPT[deptAction], dept);
      });
    }
    if (!preset.includes(action)) return false;
    return true;
  }
  // Any custom role falls through to the department rules below, i.e. it has
  // Editor-level access scoped to its own department.
  if (action === 'users' || action === 'settings' || action === 'approve') return false;
  const fallbackDepts = openDepts;
  if (!fallbackDepts.length) return false;
  const mappedDepts = fallbackDepts.map((d) => DEPT_ACTIONS[d]).filter(Boolean) as string[][];
  // A department typed by hand has no preset mapping: it gets the stage-level
  // actions only, never settings, accounts or deletion.
  if (!mappedDepts.length) return (['sal', 'des', 'apr', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp'] as string[]).includes(action);
  return mappedDepts.some((list) => list.includes(action));
}

/**
 * The activity log is the company's audit trail - every order that moved, every
 * password that was reset, who did it and when. It is read by the owner and the
 * admins, and by nobody else: a stage designer does not need the whole company's
 * history, and the snapshot must not ship it to their browser either.
 *
 * Kept as a plain role test (not a matrix entry) because this is a fixed rule,
 * not a permission an admin can hand out.
 */
export function canSeeActivity(
  u: User | null,
  access?: AccessMap,
  people?: PeopleAccess,
  deptAccess?: Record<string, string[]>,
): boolean {
  return can(u, 'page_activity', access, people, deptAccess);
}

/** Everything this user may do, for the UI to enable/disable controls. */
export function capabilities(
  u: User | null,
  access?: AccessMap,
  people?: PeopleAccess,
  custom?: string[],
  deptAccess?: Record<string, string[]>,
  grants?: DeptGrants,
): Record<string, boolean> {
  // A granted floor answers for itself: the ticks an admin wrote for this person
  // on that department stand in for the floor's own rule, so "Saurabh in
  // Production" is exactly what was ticked for him, not what Production hands to
  // everybody. Everything else - the union across the departments he works - is
  // the same rule the multi-department screens already follow.
  const deptRules = grantsFor(u, deptAccess, grants);
  // Read the account's departments once for the whole map: the questions below
  // all concern the same person, and re-parsing `users.depts` forty times per
  // capability map was a measurable slice of every snapshot.
  const mineDepts = u ? departmentsOf(u) : [];
  // The floor rules folded once, for the same reason: every `can()` answer used
  // to walk the whole `deptAccess` object with `sameDept`.
  const foldedRules = new Map<string, string[]>();
  for (const [name, list] of Object.entries(deptRules || {})) {
    if (!Array.isArray(list)) continue;
    const key = foldDept(name);
    if (key && !foldedRules.has(key)) foldedRules.set(key, list);
  }
  // `das` taught this lesson once: a tick nobody can read is a tick that does
  // nothing. It shipped in the action list and in the Access screen, but not in
  // this map, so "Design reassign" was granted, stored, drawn, and then answered
  // `undefined` to every question asked of it. `hold` would have done exactly the
  // same - the Access screen offered it and the Worker refused it - so the map is
  // the action list itself now, and a new tick cannot be born unreadable.
  const all: string[] = [...ACCESS_ACTIONS];
  const out: Record<string, boolean> = {};
  const ask = (a: Action | string) => (u ? canWithDepts(u, a, access, people, deptRules, mineDepts, foldedRules) : false);
  for (const a of all) out[a] = ask(a);
  // The screens travel with the powers, so the browser never has to work out a
  // rule for itself: the nav is drawn from these the same way the buttons are.
  for (const a of PAGE_ACTIONS) out[a] = ask(a);
  // Before the split a quotation required both Orders-page access and the Order
  // action. Migrated page/read ticks can come from different departments; the
  // read tick also makes a newly granted read-only quotation page explicit.
  out.page_quotations = !!out.page_quotations && !!out.quote_read;
  // Access controls an admin invented behave like the built-in ones: the answer
  // for this account comes from their own list, else their department's, else
  // their role's.
  for (const a of custom || []) if (!(a in out)) out[a] = ask(a);
  return out;
}

/**
 * The department rules as they apply to one person.
 *
 * Copy, then let each granted floor speak with the ticks written for that person.
 * Only departments the person actually works are touched: a grant for a floor
 * they are not on says nothing, and `can` never asks about it.
 */
export function grantsFor(
  u: User | null,
  deptAccess?: Record<string, string[]>,
  grants?: DeptGrants,
): Record<string, string[]> {
  const base = { ...(deptAccess || {}) };
  const mine = u && u.sub ? (grants || {})[u.sub] : null;
  if (!mine) return base;
  const floors = departmentsOf(u);
  for (const [dept, list] of Object.entries(mine)) {
    if (!Array.isArray(list)) continue;
    if (!floors.some((d) => sameDept(d, dept))) continue;
    // The stored spelling of the rule wins over the granted one, so the copy
    // cannot grow a second "production" beside "Production".
    const existing = Object.keys(base).find((k) => sameDept(k, dept));
    base[existing || dept] = [...list];
  }
  return base;
}

/** Login follows the same personal and multi-department rules as other access.
 * The Admin role is the recovery account. The deployment's designated root and
 * the original bootstrap account are handled by the Worker separately. */
export function loginAllowed(
  u: User | null,
  access?: AccessMap,
  people?: PeopleAccess,
  custom?: { key: string; label: string }[],
  deptAccess?: Record<string, string[]>,
  grants?: DeptGrants,
): boolean {
  if (!u || !u.active) return false;
  if (!(custom || []).some((d) => d && d.key === 'login')) return true;
  if (u.role === 'admin') return true;
  return can(u, 'login', access, people, grantsFor(u, deptAccess, grants));
}

const nowISO = () => new Date().toISOString();

// ---------------- settings ----------------
/**
 * The settings row, read once per revision instead of once per request.
 *
 * The guard runs getSettings on every authenticated call, and most calls are
 * polls that change nothing. A settings write bumps revision.n (the table
 * carries rev triggers), so the head the caller already read is the cache
 * key: same head, same settings. saveSettings clears it in this isolate; the
 * TTL is a backstop for any writer that somehow did not bump the head. The
 * cached value is serialized, so every caller still gets its own object to
 * mutate. Callers without a head (tests, one-off reads) skip the cache.
 */
let settingsCache: { key: string; json: string; at: number } | null = null;
const SETTINGS_CACHE_MS = 60_000;

/** AI providers Ask AI can be pointed at from Settings, Connections, Plugins. */
export const AI_PROVIDERS: Record<string, { label: string; base: string; model: string }> = {
  openai: { label: 'OpenAI / ChatGPT', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  anthropic: { label: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' },
  gemini: { label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash' },
};

export interface AiKeyRow {
  slug: string;
  secret: string;
  label: string | null;
  model: string | null;
  updated_at: string;
  updated_by: string | null;
}

/** Every saved plugin key, by service slug. Server-only: answers are masked. */
export async function aiKeyRows(db: D1Database): Promise<Record<string, AiKeyRow>> {
  const { results } = await db.prepare('SELECT slug, secret, label, model, updated_at, updated_by FROM ai_keys').all<AiKeyRow>();
  const out: Record<string, AiKeyRow> = {};
  for (const r of results || []) out[r.slug] = r;
  return out;
}

export async function saveAiKey(db: D1Database, slug: string, secret: string, label: string | null, model: string | null, bySub: string): Promise<void> {
  await db.prepare(
    `INSERT INTO ai_keys (slug, secret, label, model, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET secret = excluded.secret, label = excluded.label, model = excluded.model, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).bind(slug, secret, label, model, new Date().toISOString(), bySub).run();
}

export async function deleteAiKey(db: D1Database, slug: string): Promise<void> {
  await db.prepare('DELETE FROM ai_keys WHERE slug = ?').bind(slug).run();
}

/** The assistant is on by a Worker secret OR a provider key saved in Plugins. */
export async function aiConfiguredAny(db: D1Database, envKey?: string | null): Promise<boolean> {
  if (String(envKey || '').trim()) return true;
  try {
    const rows = await aiKeyRows(db);
    return Object.keys(AI_PROVIDERS).some((s) => !!String(rows[s]?.secret || '').trim());
  } catch { return false; }
}

export async function getSettings(
  db: D1Database,
  revN?: number | null,
  seq?: number | null,
): Promise<Settings> {
  const cacheKey = revN === undefined || revN === null ? null : `${revN}:${seq ?? ''}`;
  if (cacheKey && settingsCache && settingsCache.key === cacheKey
    && Date.now() - settingsCache.at < SETTINGS_CACHE_MS) {
    return JSON.parse(settingsCache.json) as Settings;
  }
  const row = await db.prepare('SELECT json FROM settings WHERE id = 1').first<{ json: string }>();
  if (!row) {
    const fresh = { ...DEFAULT_SETTINGS };
    if (cacheKey) settingsCache = { key: cacheKey, json: JSON.stringify(fresh), at: Date.now() };
    return fresh;
  }
  try {
    const parsed = JSON.parse(row.json);
    const merged: Settings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      dur: { ...DEFAULT_SETTINGS.dur, ...(parsed.dur || {}) },
      notify: { ...DEFAULT_SETTINGS.notify, ...(parsed.notify || {}) },
      // Read key by key: a workspace saved before this existed must get the
      // default name and empty document fields, not `undefined` on a sheet.
      company: { ...DEFAULT_SETTINGS.company, ...(parsed.company || {}) },
      access: { ...DEFAULT_SETTINGS.access, ...(parsed.access || {}) },
      accessPeople: { ...(parsed.accessPeople || {}) },
      accessDept: { ...(parsed.accessDept || {}) },
      accessCustom: Array.isArray(parsed.accessCustom) ? parsed.accessCustom : [],
      accessVersion: Number(parsed.accessVersion || 0),
      // Read step by step: a row saved before this existed keeps working, and a
      // step the shop has not set yet is Off rather than a rule nobody wrote.
      assign: { ...DEFAULT_SETTINGS.assign, ...(parsed.assign || {}) },
    };
    // Read through the upgrade, so a row written before the matrix governed
    // order shows the tick its editors already had instead of a lie. The whole
    // matrix goes in, not just the roles: an invented control has to be seeded
    // into the department rules and the personal lists in the same breath, or
    // "everybody has it" would depend on where the person is looked at from.
    const upgraded = withAccessVersion(merged);
    if (Number(parsed.accessVersion || 0) < 13) {
      // Before v13 every Owner action was effectively allowed regardless of
      // the displayed ticks. Freeze that actual access, while preserving the
      // pages each Owner could already open. Subsequent edits are authoritative.
      const owners = (await listUsers(db)).filter((user) => user.role === 'owner');
      const people = { ...(upgraded.accessPeople || {}) };
      for (const owner of owners) {
        const rules = grantsFor(owner, upgraded.accessDept, upgraded.accessGrants);
        const pages: string[] = PAGE_ACTIONS.filter((page) => can(owner, page, upgraded.access, upgraded.accessPeople, rules));
        // Owners used to have Order implicitly, even if their saved action list
        // did not show it. Keep the quote door if they could open Orders.
        if (pages.includes('page_orders') && !pages.includes('page_quotations')) pages.push('page_quotations');
        const existing = Array.isArray(people[owner.sub]) ? people[owner.sub] : [];
        const extras = (upgraded.accessCustom || []).map((entry) => entry.key);
        const hadAccessControl = canEditAccess(owner, upgraded.accessPeople, upgraded.accessDept);
        people[owner.sub] = [...new Set([...existing.filter((key) => !key.startsWith('page_')),
          ...pages, ...ACCESS_ACTIONS.filter((key) => key !== 'users' && key !== 'profile_activity' && key !== 'assign_control'), ...extras,
          ...(hadAccessControl ? ['users'] : [])])];
      }
      upgraded.accessPeople = people;
      // Persist the one-time migration. Previously every read reloaded all users
      // to repeat this branch because only an explicit Settings save stamped the
      // version. Test doubles intentionally expose read methods only, so stamp
      // only when the adapter really supports a bound write.
      try {
        const statement: any = (db as any).prepare(
          `UPDATE settings SET json = ?, updated_at = ?, updated_by = ? WHERE id = 1`,
        );
        if (statement && typeof statement.bind === 'function') {
          const bound: any = statement.bind(
            JSON.stringify({ ...upgraded, accessVersion: ACCESS_VERSION }), nowISO(), 'system',
          );
          if (bound && typeof bound.run === 'function') await bound.run();
        }
      } catch (error) {
        // A read-only test/mock adapter is not a migration target. A real write
        // failure still propagates: silently returning an unpersisted migration
        // would restore the repeated full-user scan on every request.
        if (typeof (db as any).prepare === 'function') throw error;
      }
    }
    if (cacheKey) settingsCache = { key: cacheKey, json: JSON.stringify(upgraded), at: Date.now() };
    return upgraded;
  } catch (error) {
    if (error instanceof SyntaxError) return { ...DEFAULT_SETTINGS };
    // A database failure during an upgrade must not silently become permissive
    // default access for a real workspace.
    throw error;
  }
}

export async function saveSettings(db: D1Database, s: Settings, by: string): Promise<void> {
  // The version is stamped by whoever writes, not by the caller: a matrix saved
  // by this build is written under this build's rules, so the upgrade that seeds
  // an invented control runs once and never undoes a tick an admin has since
  // taken away.
  await db
    .prepare(
      `INSERT INTO settings (id, json, updated_at, updated_by) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(JSON.stringify({ ...s, accessVersion: ACCESS_VERSION }), nowISO(), by)
    .run();
  settingsCache = null;
}

// ---------------- users ----------------
export async function listUsers(db: D1Database): Promise<User[]> {
  const { results } = await db
    .prepare(`SELECT ${USER_COLS} FROM users ORDER BY (role = 'owner') DESC, name`)
    .all<User>();
  return results || [];
}

export async function getUser(db: D1Database, sub: string): Promise<User | null> {
  return await db.prepare(`SELECT ${USER_COLS} FROM users WHERE sub = ?`).bind(sub).first<User>();
}

/** Whether somebody is still owed a welcome, and the moment one is sent. */
export async function setWelcomePending(db: D1Database, sub: string, pending: boolean): Promise<void> {
  await db
    .prepare('UPDATE users SET welcome_pending = ?, updated_at = ? WHERE sub = ?')
    .bind(pending ? 1 : 0, nowISO(), sub)
    .run();
}

/** Every super admin of one department, used for escalation alerts. */
export async function listDeptAdmins(db: D1Database, dept: string): Promise<User[]> {
  // Matched on the folded name, not on the text: a department that was renamed
  // ("Sales / Coordination" → "Sales", "Stores" → "Store") is the same place,
  // and its super admin must keep receiving what it always received. The table
  // only ever holds the flagged few, so reading them all costs nothing extra.
  const { results } = await db
    .prepare(`SELECT ${USER_COLS} FROM users WHERE dept_admin = 1 AND active = 1`)
    .all<User>();
  const want = foldDept(dept);
  return (results || []).filter((u) => !!want && departmentsOf(u).some((d) => sameDept(d, want)));
}

export type AuthRow = User & { pass_hash: string | null };

/** Looks up a login row by email (case-insensitive). */
export async function findUserByEmail(db: D1Database, email: string): Promise<AuthRow | null> {
  return await db
    .prepare(`SELECT ${USER_COLS}, pass_hash FROM users WHERE lower(email) = lower(?)`)
    .bind(email)
    .first<AuthRow>();
}

/* ── two-step sign-in ────────────────────────────────────── */

export type TwoStepRow = {
  sub: string;
  email: string | null;
  name: string | null;
  active: number | null;
  role: string | null;
  totp_secret: string | null;
  totp_on: number | null;
  totp_recovery: string | null;
};

export async function getTwoStep(db: D1Database, sub: string): Promise<TwoStepRow | null> {
  return await db
    .prepare('SELECT sub, email, name, active, role, totp_secret, totp_on, totp_recovery FROM users WHERE sub = ?')
    .bind(sub)
    .first<TwoStepRow>();
}

export async function getTwoStepByEmail(db: D1Database, email: string): Promise<TwoStepRow | null> {
  return await db
    .prepare('SELECT sub, email, name, active, role, totp_secret, totp_on, totp_recovery FROM users WHERE lower(email) = lower(?)')
    .bind(email)
    .first<TwoStepRow>();
}

/** Store a secret without switching two-step on: it is on only when a code proved it. */
export async function setTotpSecret(db: D1Database, sub: string, secret: string | null): Promise<void> {
  await db.prepare('UPDATE users SET totp_secret = ?, totp_on = 0, totp_recovery = NULL WHERE sub = ?').bind(secret, sub).run();
}

export async function enableTotp(db: D1Database, sub: string, recovery: string[]): Promise<void> {
  await db.prepare('UPDATE users SET totp_on = 1, totp_ever = 1, totp_recovery = ? WHERE sub = ?')
    .bind(JSON.stringify(recovery), sub).run();
}

/** One recovery code is spent, the rest stay. */
export async function spendRecovery(db: D1Database, sub: string, remaining: string[]): Promise<void> {
  await db.prepare('UPDATE users SET totp_recovery = ? WHERE sub = ?').bind(JSON.stringify(remaining), sub).run();
}

export async function disableTotp(db: D1Database, sub: string): Promise<void> {
  // totp_ever stays 1: this account has enrolled before, so the deliberate
  // switch-off is the person's choice and the sign-in gate respects it.
  await db.prepare('UPDATE users SET totp_on = 0, totp_secret = NULL, totp_recovery = NULL, totp_ever = 1 WHERE sub = ?').bind(sub).run();
}

/**
 * The five minutes between the password and the code.
 *
 * A row, not a signed string: it is single-use by construction, it can be
 * revoked by deleting a row, and a stale tab cannot replay it from history.
 */
export async function createLoginTicket(db: D1Database, sub: string, ttlMs = 5 * 60 * 1000): Promise<string> {
  const id = crypto.randomUUID();
  const at = nowISO();
  const exp = new Date(Date.now() + ttlMs).toISOString();
  await db.prepare('DELETE FROM login_tickets WHERE expires_at < ?').bind(at).run();
  await db.prepare('INSERT INTO login_tickets (id, sub, at, expires_at) VALUES (?, ?, ?, ?)').bind(id, sub, at, exp).run();
  return id;
}

/** Read a ticket and burn it in the same breath: use once, whatever happens next. */
export async function takeLoginTicket(db: D1Database, id: string): Promise<{ sub: string } | null> {
  const row = await db.prepare('SELECT sub, expires_at, used_at FROM login_tickets WHERE id = ?').bind(id)
    .first<{ sub: string; expires_at: string; used_at: string | null }>();
  if (!row || row.used_at) return null;
  if (Date.parse(row.expires_at) < Date.now()) return null;
  await db.prepare('UPDATE login_tickets SET used_at = ? WHERE id = ?').bind(nowISO(), id).run();
  return { sub: row.sub };
}

/** Read a ticket without burning it, for the one flow that needs two attempts. */
export async function peekLoginTicket(db: D1Database, id: string): Promise<{ sub: string } | null> {
  const row = await db.prepare('SELECT sub, expires_at, used_at FROM login_tickets WHERE id = ?').bind(id)
    .first<{ sub: string; expires_at: string; used_at: string | null }>();
  if (!row || row.used_at) return null;
  if (Date.parse(row.expires_at) < Date.now()) return null;
  return { sub: row.sub };
}

/** Spend a ticket that was already peeked at. */
export async function consumeLoginTicket(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE login_tickets SET used_at = ? WHERE id = ? AND used_at IS NULL')
    .bind(nowISO(), id).run();
}

/**
 * The code that goes to a mailbox when somebody cannot use an app.
 *
 * Keyed by the login ticket, so the code is only ever an answer to that one
 * half-finished sign-in: it cannot be used from another browser, and burning
 * the ticket burns the code with it.
 */
export async function putLoginEmailCode(
  db: D1Database,
  ticket: string,
  sub: string,
  codeHash: string,
  ttlMs = 10 * 60 * 1000,
): Promise<void> {
  const at = nowISO();
  await db.prepare('DELETE FROM login_otps WHERE expires_at < ? OR used_at IS NOT NULL').bind(at).run();
  await db
    .prepare(
      `INSERT INTO login_otps (ticket, sub, code_hash, at, expires_at, attempts, used_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL)
       ON CONFLICT(ticket) DO UPDATE SET
         code_hash = excluded.code_hash, at = excluded.at,
         expires_at = excluded.expires_at, attempts = 0, used_at = NULL`,
    )
    .bind(ticket, sub, codeHash, at, new Date(Date.now() + ttlMs).toISOString())
    .run();
}

export type LoginEmailCode = { code_hash: string; expires_at: string; attempts: number; used_at: string | null };

export async function getLoginEmailCode(db: D1Database, ticket: string): Promise<LoginEmailCode | null> {
  return await db
    .prepare('SELECT code_hash, expires_at, attempts, used_at FROM login_otps WHERE ticket = ?')
    .bind(ticket)
    .first<LoginEmailCode>();
}

export async function bumpLoginEmailCode(db: D1Database, ticket: string): Promise<void> {
  await db.prepare('UPDATE login_otps SET attempts = attempts + 1 WHERE ticket = ?').bind(ticket).run();
}

export async function spendLoginEmailCode(db: D1Database, ticket: string): Promise<void> {
  await db.prepare('UPDATE login_otps SET used_at = ? WHERE ticket = ?').bind(nowISO(), ticket).run();
}

/** How many codes have been asked for in the last hour, for the send ceiling. */
export async function loginEmailCodesSince(db: D1Database, sub: string, sinceISO: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM login_otps WHERE sub = ? AND at > ?')
    .bind(sub, sinceISO)
    .first<{ n: number }>();
  return Number(row?.n || 0);
}

/** True when nobody has been created yet, i.e. the first-run setup screen. */
export async function noUsersYet(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return (row?.n || 0) === 0;
}

export async function createUser(
  db: D1Database,
  u: { sub: string; email: string; name: string | null; dept: string | null; depts?: string[] | null; phone?: string | null; role: Role; passHash: string; deptAdmin?: boolean },
): Promise<User> {
  const at = nowISO();
  const deptAdmin = u.deptAdmin ? 1 : 0;
  await db
    .prepare(
      `INSERT INTO users (sub, email, name, dept, depts, phone, role, active, dept_admin, pass_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    )
    .bind(u.sub, u.email, u.name, u.dept, u.depts && u.depts.length > 1 ? JSON.stringify(u.depts) : null,
      u.phone || null, u.role, deptAdmin, u.passHash, at, at)
    .run();
  return { sub: u.sub, email: u.email, name: u.name, dept: u.dept,
    depts: u.depts && u.depts.length > 1 ? JSON.stringify(u.depts) : null,
    phone: u.phone || null, role: u.role, active: 1, dept_admin: deptAdmin };
}

/**
 * One person's own mail switch.
 *
 * A separate function from `updateUser` on purpose: that one is an admin
 * editing somebody's row, and this one must never be reachable from that path
 * by accident, nor the reverse.
 */
export async function setMailPref(
  db: D1Database,
  sub: string,
  off: boolean,
  note?: string | null,
): Promise<void> {
  await db
    .prepare('UPDATE users SET mail_off = ?, mail_off_note = ?, mail_off_at = ?, updated_at = ? WHERE sub = ?')
    .bind(off ? 1 : 0, off ? (note || null) : null, off ? nowISO() : null, nowISO(), sub)
    .run();
}

/**
 * The picture on somebody's account, and when it changed.
 *
 * `photo_at` is the cache key: the browser keeps a photograph for a week
 * (`immutable`), and this is the one thing that makes it ask again after a new
 * one is uploaded. Clearing the photo clears both, so "no picture" is a state
 * the client can tell apart from "not loaded yet".
 */
export async function setPhoto(
  db: D1Database,
  sub: string,
  dataUrl: string | null,
): Promise<string | null> {
  const at = dataUrl ? nowISO() : null;
  await db
    .prepare('UPDATE users SET photo = ?, photo_at = ?, updated_at = ? WHERE sub = ?')
    .bind(dataUrl, at, nowISO(), sub)
    .run();
  return at;
}

export async function setPassword(db: D1Database, sub: string, passHash: string): Promise<void> {
  await db.prepare('UPDATE users SET pass_hash = ?, updated_at = ? WHERE sub = ?').bind(passHash, nowISO(), sub).run();
}

// ---------------- sessions ----------------
export async function createSession(
  db: D1Database,
  sub: string,
  tokenHash: string,
  expiresAt: string,
  meta: { userAgent?: string | null; ip?: string | null } = {},
) {
  const at = nowISO();
  await db
    .prepare(
      `INSERT INTO sessions (token_hash, sub, created_at, expires_at, user_agent, ip, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, sub, at, expiresAt, meta.userAgent || null, meta.ip || null, at)
    .run();
}

export type SessionInfo = {
  id: string;          // short public id (first 16 chars of the hash) - never the token
  token_hash: string;  // kept server-side only
  created_at: string;
  expires_at: string;
  user_agent: string | null;
  ip: string | null;
  last_seen: string | null;
  sub?: string;
  email?: string | null;
  name?: string | null;
};

/** Sessions for one user, newest first. */
export async function listUserSessions(db: D1Database, sub: string): Promise<SessionInfo[]> {
  const { results } = await db
    .prepare(
      `SELECT token_hash, created_at, expires_at, user_agent, ip, last_seen
         FROM sessions WHERE sub = ? AND expires_at > ?
        ORDER BY COALESCE(last_seen, created_at) DESC`,
    )
    .bind(sub, nowISO())
    .all<SessionInfo>();
  return (results || []).map((r) => ({ ...r, id: String(r.token_hash).slice(0, 16) }));
}

/** Sessions across every user, for the admin view. */
export async function listAllSessions(db: D1Database, limit = 200): Promise<SessionInfo[]> {
  const { results } = await db
    .prepare(
      `SELECT s.token_hash, s.created_at, s.expires_at, s.user_agent, s.ip, s.last_seen,
              s.sub, u.email, u.name
         FROM sessions s LEFT JOIN users u ON u.sub = s.sub
        WHERE s.expires_at > ?
        ORDER BY COALESCE(s.last_seen, s.created_at) DESC LIMIT ?`,
    )
    .bind(nowISO(), Math.min(1000, Math.max(1, limit)))
    .all<SessionInfo>();
  return (results || []).map((r) => ({ ...r, id: String(r.token_hash).slice(0, 16) }));
}

export async function touchSession(db: D1Database, tokenHash: string, lastSeen: string) {
  // Cheap: only write when the stored value is older than an hour, so a busy
  // screen does not rewrite the row on every poll.
  await db
    .prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ? AND (last_seen IS NULL OR last_seen < ?)')
    .bind(lastSeen, tokenHash, new Date(Date.now() - 3600_000).toISOString())
    .run();
}

export async function revokeSession(db: D1Database, idOrHash: string, sub?: string) {
  const prefix = String(idOrHash || '');
  if (prefix.length < 8) return 0;
  const sql = sub
    ? 'DELETE FROM sessions WHERE token_hash LIKE ? || \'%\' AND sub = ?'
    : 'DELETE FROM sessions WHERE token_hash LIKE ? || \'%\'';
  const stmt = sub ? db.prepare(sql).bind(prefix, sub) : db.prepare(sql).bind(prefix);
  const res = await stmt.run();
  return Number((res as any)?.meta?.changes ?? 1);
}

/** Every session except the current one - "sign out everywhere else". */
/**
 * Close every session one account holds.
 *
 * Used when Access control takes the Login tick away: the door is not just shut
 * for the next sign-in, the room is emptied now. A permission that only applies
 * after a logout is a permission that is not applied at all for whoever is
 * already inside.
 */
export async function revokeSessionsFor(db: D1Database, sub: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE sub = ?').bind(sub).run();
}

export async function revokeOtherSessions(db: D1Database, sub: string, keepHash: string) {
  const res = await db
    .prepare('DELETE FROM sessions WHERE sub = ? AND token_hash != ?')
    .bind(sub, keepHash)
    .run();
  return Number((res as any)?.meta?.changes ?? 0);
}

/** Session user, or null when the token is unknown/expired/disabled. */
export async function sessionUser(db: D1Database, tokenHash: string): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT u.sub, u.email, u.name, u.dept, u.depts, u.phone, u.role, u.active, u.dept_admin
         FROM sessions s JOIN users u ON u.sub = s.sub
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(tokenHash, nowISO())
    .first<User>();
  if (!row || !row.active) return null;
  return row;
}

export async function deleteSession(db: D1Database, tokenHash: string) {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function purgeSessions(db: D1Database) {
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowISO()).run();
}

/**
 * Legacy sign-in helper, kept for the old rows: the very first account
 * becomes owner, everyone else starts as viewer until an admin assigns a role.
 */
export async function ensureUser(
  db: D1Database,
  sub: string,
  email: string | null,
  name: string | null,
): Promise<User> {
  const existing = await getUser(db, sub);
  if (existing) {
    if ((existing.email || null) !== (email || null) || (existing.name || null) !== (name || null)) {
      await db.prepare('UPDATE users SET email = ?, name = ?, updated_at = ? WHERE sub = ?')
        .bind(email, name, nowISO(), sub).run();
      return { ...existing, email, name };
    }
    return existing;
  }
  const count = await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  const role: Role = (count?.n || 0) === 0 ? 'owner' : 'viewer';
  const at = nowISO();
  await db
    .prepare('INSERT INTO users (sub, email, name, dept, role, active, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, 1, ?, ?)')
    .bind(sub, email, name, role, at, at)
    .run();
  await logEvent(db, { sub, name }, 'user', sub, 'first_signin', `${name || email || sub} signed in (role ${role})`);
  return { sub, email, name, dept: null, role, active: 1 };
}

export async function updateUser(
  db: D1Database,
  sub: string,
  patch: {
    dept?: string | null; depts?: string[] | null; role?: Role; active?: number; phone?: string | null; deptAdmin?: number;
    name?: string | null; email?: string | null; jobTitle?: string | null;
    instagram?: string | null; linkedin?: string | null; teams?: string | null;
    customLabel?: string | null; customUrl?: string | null;
    avaHue?: number | null; avaColor?: string | null;
  },
): Promise<void> {
  const u = await getUser(db, sub);
  if (!u) throw new Error('User not found');
  const dept = patch.dept === undefined ? u.dept : patch.dept;
  // The list and the primary move together: whoever writes one writes both, so
  // the card can never say one department while the work comes from another.
  // One department is `dept` alone - the column only carries the extra floors,
  // so the common person costs nothing in the snapshot.
  const depts = patch.depts === undefined
    ? (u.depts ?? null)
    : (patch.depts && patch.depts.length > 1 ? JSON.stringify(patch.depts) : null);
  const role = patch.role === undefined ? u.role : patch.role;
  const active = patch.active === undefined ? u.active : patch.active;
  const phone = patch.phone === undefined ? (u.phone ?? null) : patch.phone;
  const deptAdmin = patch.deptAdmin === undefined ? (u.dept_admin ? 1 : 0) : patch.deptAdmin;
  // The profile fields are optional and are only written when the caller sent
  // them: clearing a phone number is a real edit, leaving a key out is not.
  const name = patch.name === undefined ? (u.name ?? null) : patch.name;
  const email = patch.email === undefined ? (u.email ?? null) : patch.email;
  const jobTitle = patch.jobTitle === undefined ? (u.job_title ?? null) : patch.jobTitle;
  const instagram = patch.instagram === undefined ? (u.instagram ?? null) : patch.instagram;
  const linkedin = patch.linkedin === undefined ? (u.linkedin ?? null) : patch.linkedin;
  const teams = patch.teams === undefined ? (u.teams ?? null) : patch.teams;
  const customLabel = patch.customLabel === undefined ? (u.custom_label ?? null) : patch.customLabel;
  const customUrl = patch.customUrl === undefined ? (u.custom_url ?? null) : patch.customUrl;
  const avaHue = patch.avaHue === undefined ? (u.ava_hue ?? null) : patch.avaHue;
  const avaColor = patch.avaColor === undefined ? (u.ava_color ?? null) : patch.avaColor;
  await db.prepare(
    `UPDATE users
        SET dept = ?, depts = ?, phone = ?, role = ?, active = ?, dept_admin = ?,
            name = ?, email = ?, job_title = ?, instagram = ?, linkedin = ?, teams = ?, custom_label = ?, custom_url = ?, ava_hue = ?, ava_color = ?, updated_at = ?
      WHERE sub = ?`,
  ).bind(dept, depts, phone, role, active, deptAdmin, name, email, jobTitle, instagram, linkedin, teams,
         customLabel, customUrl, avaHue, avaColor, nowISO(), sub).run();
}

/**
 * Remove one member and every row that is keyed to them.
 *
 * D1 leaves `PRAGMA foreign_keys` off, so the cascade in the table definitions
 * is documentation rather than behaviour: each dependent row has to be removed
 * explicitly. History is kept where it is history (audit events, the name on a
 * finished stage, who uploaded a file); only rows that belong to the account -
 * sessions, likes, personal alerts and mail ledgers - go with it. Directory
 * contacts survive, with their `sub` cleared, so the plant still has a number
 * to call.
 */
export async function deleteUserAccount(db: D1Database, sub: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM profile_usage WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM profile_usage_seconds WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM user_likes WHERE from_sub = ? OR to_sub = ?').bind(sub, sub),
    db.prepare('DELETE FROM notification_reads WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM alerts WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM saved_views WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM access_requests WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM password_resets WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM mail_log WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM mail_counters WHERE sub = ?').bind(sub),
    db.prepare('DELETE FROM notifications WHERE sub = ?').bind(sub),
    db.prepare('UPDATE dept_people SET sub = NULL WHERE sub = ?').bind(sub),
    db.prepare('UPDATE order_stages SET assigned_sub = NULL WHERE assigned_sub = ?').bind(sub),
    db.prepare('UPDATE order_stages SET done_sub = NULL WHERE done_sub = ?').bind(sub),
    db.prepare('DELETE FROM users WHERE sub = ?').bind(sub),
  ]);
}

/**
 * Records one sign-in. Two columns, one statement, once per sign-in.
 *
 * `first_login_at` is only filled the first time (`COALESCE`), so a person who
 * has signed in a hundred times still reads the day they joined. Sessions are
 * deleted when they expire, which is why this cannot be derived from them.
 */
export async function touchSignIn(db: D1Database, sub: string): Promise<void> {
  const at = nowISO();
  await db
    .prepare('UPDATE users SET last_login_at = ?, first_login_at = COALESCE(first_login_at, ?) WHERE sub = ?')
    .bind(at, at, sub).run();
}

/**
 * The last day (Asia/Kolkata, YYYY-MM-DD) each account used the dashboard:
 * the newest of its last sign-in and its last recorded active minute. A
 * long-lived session signs in once and then works for days, so sign-in alone
 * would call a daily user idle; the usage minutes are the dashboard being
 * open. Only the day travels — the exact sign-in stamps stay behind the
 * profile-activity permission, as they always were.
 */
export async function listActivityDays(db: D1Database): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const seen = (sub: string, day: string) => {
    if (day && day > (out.get(sub) || '')) out.set(sub, day);
  };
  const istDay = (epochMs: number) => new Date(epochMs + 19800000).toISOString().slice(0, 10);
  const [logins, usage, seconds] = await Promise.all([
    db.prepare('SELECT sub, last_login_at FROM users WHERE last_login_at IS NOT NULL').all<any>(),
    db.prepare('SELECT sub, MAX(minute) AS m FROM profile_usage GROUP BY sub').all<any>(),
    db.prepare('SELECT sub, MAX(minute) AS m FROM profile_usage_seconds GROUP BY sub').all<any>(),
  ]);
  for (const r of logins.results || []) {
    const t = Date.parse(String(r.last_login_at || ''));
    if (Number.isFinite(t)) seen(String(r.sub), istDay(t));
  }
  for (const r of [...(usage.results || []), ...(seconds.results || [])]) {
    const m = Number(r.m);
    if (Number.isFinite(m)) seen(String(r.sub), istDay(m * 60000));
  }
  return out;
}

// ---------------- access requests ----------------
// A person without enough access asks for a role/department; an admin approves
// or denies from the notification panel or the Users & roles page.
export type AccessRequest = {
  id: string;
  sub: string;
  email: string | null;
  name: string | null;
  ask_role: string | null;
  ask_dept: string | null;
  note: string | null;
  status: 'pending' | 'approved' | 'denied' | 'withdrawn';
  /** 'access' for a role/department ask, 'mail' for somebody switching mail off. */
  kind?: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
};

export async function listAccessRequests(db: D1Database, limit = 60, sub?: string): Promise<AccessRequest[]> {
  const cols = 'id, sub, email, name, ask_role, ask_dept, note, status, kind, created_at, decided_at, decided_by, decision_note';
  const sql = sub
    ? `SELECT ${cols} FROM access_requests WHERE sub = ? ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?`
    : `SELECT ${cols} FROM access_requests ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?`;
  const stmt = sub ? db.prepare(sql).bind(sub, limit) : db.prepare(sql).bind(limit);
  const { results } = await stmt.all<AccessRequest>();
  return results || [];
}

export async function getAccessRequest(db: D1Database, id: string): Promise<AccessRequest | null> {
  return await db.prepare('SELECT * FROM access_requests WHERE id = ?').bind(id).first<AccessRequest>();
}

export async function createAccessRequest(
  db: D1Database,
  r: { id: string; sub: string; email: string | null; name: string | null; ask_role: string | null; ask_dept: string | null; note: string | null; kind?: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO access_requests (id, sub, email, name, ask_role, ask_dept, note, status, kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(r.id, r.sub, r.email, r.name, r.ask_role, r.ask_dept, r.note, r.kind || 'access', nowISO())
    .run();
}

export async function decideAccessRequest(
  db: D1Database,
  id: string,
  status: 'approved' | 'denied' | 'withdrawn',
  by: string,
  note: string | null,
): Promise<void> {
  await db
    .prepare('UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?, decision_note = ? WHERE id = ?')
    .bind(status, nowISO(), by, note, id)
    .run();
}

// ---------------- stakeholders ----------------
export async function listStakeholders(db: D1Database) {
  const { results } = await db
    .prepare('SELECT dept, person, phone, email, scope, sort FROM stakeholders ORDER BY sort, dept')
    .all();
  return results || [];
}

export async function saveStakeholder(
  db: D1Database,
  s: { dept: string; person?: string; phone?: string; email?: string; scope?: string; sort?: number },
) {
  await db
    .prepare(
      `INSERT INTO stakeholders (dept, person, phone, email, scope, sort) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(dept) DO UPDATE SET person = excluded.person, phone = excluded.phone,
         email = excluded.email, scope = excluded.scope, sort = excluded.sort`,
    )
    .bind(s.dept, s.person || null, s.phone || null, s.email || null, s.scope || null, s.sort ?? 0)
    .run();
}

// ---------------- department people ----------------
// A department can have any number of people. Accounts join automatically
// through their own department; extra names can be added by hand.
export type DeptPerson = {
  id: string;
  dept: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  sub: string | null;
  sort: number;
};

export async function listDeptPeople(db: D1Database): Promise<DeptPerson[]> {
  const { results } = await db
    .prepare('SELECT id, dept, name, email, phone, sub, sort FROM dept_people ORDER BY sort, name')
    .all<DeptPerson>();
  return results || [];
}

export async function addDeptPerson(
  db: D1Database,
  p: { id: string; dept: string; name?: string | null; email?: string | null; phone?: string | null },
) {
  await db
    .prepare('INSERT INTO dept_people (id, dept, name, email, phone, sub, sort, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)')
    .bind(p.id, p.dept, p.name || null, p.email || null, p.phone || null, nowISO())
    .run();
}

export async function deleteDeptPerson(db: D1Database, id: string) {
  await db.prepare('DELETE FROM dept_people WHERE id = ?').bind(id).run();
}

// ---------------- orders ----------------
export type OrderRow = {
  id: string;
  customer: string | null;
  project: string | null;
  structure_type: string | null;
  kwp: number | null;
  mt: number | null;
  grand_total?: number | null;
  document_values?: string | null;
  po_date: string | null;
  conf_date: string | null;
  due_date: string | null;
  priority: string | null;
  sales_owner: string | null;
  /**
   * The account that brought the order. Nullable because the book predates it.
   * Every per-person figure reads this and only falls back to `sales_owner` where
   * the screen can say it is guessing; see `backfillOrderOwners` in schema.ts.
   */
  owner_sub?: string | null;
  o_des: number | null;
  o_pro: number | null;
  o_prd: number | null;
  remarks: string | null;
  /** The vendor's OC / PO number, as printed. See schema.ts. */
  ref?: string | null;
  status: string;
  approval?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  /**
   * The two-part Design workflow. See schema.ts 46. `tds_state` NULL means the
   * order never entered the phase (or predates it) and the rest is absent from
   * the snapshot; `enrich` drops them the way it drops an order's hold.
   */
  tds_state?: string | null;
  tds_revision?: number | null;
  tds_note?: string | null;
  tds_days?: number | null;
  tds_sub?: string | null;
  tds_name?: string | null;
  tds_at?: string | null;
  tds_by?: string | null;
  tds_history?: string | null;
  /** Pending or decided late design change after Production started. JSON. */
  late_change?: string | null;
  hold_at?: string | null;
  hold_by?: string | null;
  hold_note?: string | null;
  hold_days?: number | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
};

export type DispatchRow = {
  id: string;
  order_id: string;
  batch: string | null;
  qty: number;
  pdate: string | null;
  adate: string | null;
  vehicle: string | null;
  transporter: string | null;
  invoice: string | null;
  eway: string | null;
  lr: string | null;
  qc_ref: string | null;
  remarks: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
};

export async function listOrderRows(db: D1Database): Promise<OrderRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM orders ORDER BY (status = \'open\') DESC, due_date IS NULL, due_date, id')
    .all<OrderRow>();
  // Rows written before dates were validated can still hold "31/12/2026".
  // Reading is the right place to neutralise them: the planner then treats the
  // order as simply undated instead of throwing on somebody's dashboard.
  return (results || []).map(scrubOrderDates);
}

/**
 * Record the Design TL's verdict on a drawing.
 *
 * A date says a step happened; this says what was decided. `changes` keeps the
 * points the designer has to answer - the note is the message, it is mailed, and
 * it stays on the order after the fix, so the next person reading the row knows
 * what was asked rather than only that something was.
 */
export async function setStageHold(
  db: D1Database,
  orderId: string,
  stage: StageKey,
  on: boolean,
  note: string | null,
  by: string,
) {
  const at = nowISO();
  await db
    .prepare(
      `INSERT INTO order_stages (order_id, stage, hold_at, hold_by, hold_note, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id, stage) DO UPDATE SET hold_at = excluded.hold_at,
         hold_by = excluded.hold_by, hold_note = excluded.hold_note,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(orderId, stage, on ? at : null, on ? by : null, on ? note : null, by, at)
    .run();
}

export async function setStageApproval(
  db: D1Database,
  orderId: string,
  stage: StageKey,
  state: 'pending' | 'changes' | 'approved' | null,
  note: string | null,
  by: string | null,
  to?: string | null,
) {
  const at = nowISO();
  // The round number of a send-back: 1, 2, 3... It moves only when the verdict
  // is 'changes', never backwards, and the other states leave it alone.
  let rev: number | null = null;
  if (state === 'changes') {
    const prev = await db
      .prepare('SELECT changes_rev FROM order_stages WHERE order_id = ? AND stage = ?')
      .bind(orderId, stage)
      .first<{ changes_rev?: number | null }>();
    rev = (Number(prev?.changes_rev) || 0) + 1;
  }
  await db
    .prepare(
      `INSERT INTO order_stages (order_id, stage, approval_state, changes_note, changes_by, changes_at, changes_to, changes_rev, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id, stage) DO UPDATE SET approval_state = excluded.approval_state,
         changes_note = excluded.changes_note, changes_by = excluded.changes_by,
         changes_at = excluded.changes_at, changes_to = excluded.changes_to,
         changes_rev = COALESCE(excluded.changes_rev, order_stages.changes_rev),
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(orderId, stage, state, note, by, state === 'changes' ? at : null,
      state === 'changes' ? (to || null) : null, rev, by || 'system', at)
    .run();
}

/** Drop date values that are not real calendar days (see listOrderRows). */
export function scrubOrderDates(row: any) {
  for (const k of ['po_date', 'conf_date', 'due_date']) {
    if (row[k] !== null && row[k] !== undefined && !validDate(row[k])) row[k] = null;
  }
  return row;
}

export type StageRow = {
  order_id: string;
  stage: string;
  actual_date: string | null;
  planned_date?: string | null;
  assigned_sub?: string | null;
  assigned_name?: string | null;
  assigned_list?: string | null;
  done_sub?: string | null;
  done_name?: string | null;
  /** Design approval only: 'pending', 'changes' or 'approved'. */
  approval_state?: string | null;
  changes_note?: string | null;
  changes_by?: string | null;
  changes_at?: string | null;
  changes_to?: string | null;
  /** Which round of send-back this verdict is: 1, 2, 3... */
  changes_rev?: number | null;
  /** Set while the step is on hold; the note says why. */
  hold_at?: string | null;
  hold_by?: string | null;
  hold_note?: string | null;
};

/** The Design TL's verdict on a drawing, and the points behind a change ask. */
export type StageApproval = {
  state: 'pending' | 'changes' | 'approved' | null;
  note: string | null;
  by: string | null;
  at: string | null;
  /** A single responsible designer selected for a Design change request. */
  to?: string | null;
  /** The round this send-back is: 1, 2, 3... Named on every screen. */
  rev?: number | null;
};

/**
 * Who inside a department owns a step.
 *
 * A stage is worked by two or three people at this plant, not by one: the
 * single `assigned_sub` column made the second name replace the first, so a
 * team of three looked like one person and everyone else kept asking who else
 * was on it. The list is stored as JSON in `assigned_list`, and the two old
 * columns keep holding the first name so nothing that already reads them (the
 * permission check, the older screens, the activity line) has to change.
 */
export type StageAssignee = { sub: string; name: string | null };
export type StageAsg = { sub: string | null; name: string | null; all: StageAssignee[] };

/** The people on a stage, however that row happens to be written. */
export function readAssignees(r: {
  assigned_list?: string | null;
  assigned_sub?: string | null;
  assigned_name?: string | null;
} | null | undefined): StageAssignee[] {
  if (!r) return [];
  if (r.assigned_list) {
    try {
      const arr = JSON.parse(String(r.assigned_list));
      if (Array.isArray(arr)) {
        const out: StageAssignee[] = [];
        for (const p of arr) {
          const sub = p && typeof p.sub === 'string' ? p.sub.trim() : '';
          if (!sub || out.some((x) => x.sub === sub)) continue;
          out.push({ sub, name: p.name ? String(p.name) : null });
        }
        if (out.length) return out;
      }
    } catch {
      // A damaged list is not fatal: the single column below is still the truth
      // for every stage that has one, and for the rest the stage is unassigned.
    }
  }
  if (r.assigned_sub) return [{ sub: r.assigned_sub, name: r.assigned_name || null }];
  return [];
}

export async function listStageRows(db: D1Database): Promise<StageRow[]> {
  const { results } = await db
    .prepare('SELECT order_id, stage, actual_date, planned_date, assigned_sub, assigned_name, assigned_list, done_sub, done_name, approval_state, changes_note, changes_by, changes_at, changes_to, changes_rev, hold_at, hold_by, hold_note FROM order_stages')    .all<StageRow>();
  // Same defence as listOrderRows: a legacy stage date is ignored, not fatal.
  return (results || []).map((r) => {
    if (r.actual_date && !validDate(r.actual_date)) r.actual_date = null;
    if (r.planned_date && !validDate(r.planned_date)) r.planned_date = null;
    return r;
  });
}

/**
 * The rows for the orders in a delta, and nothing else.
 *
 * A delta says "these order ids changed". Recomputing what those orders look
 * like used to mean reading the *whole* stage table, the whole dispatch log and
 * every tag - for a single edited order. With a hundred and fifty orders that is
 * roughly 1,200 stage rows read to answer a change to eight of them, and every
 * open tab paid it again on its next poll. These three helpers ask the database
 * for the ids that were named, which is what the indexes on `order_id` are for.
 */
const inList = (ids: string[]) => ids.map(() => '?').join(',');

export async function listStagesForOrders(db: D1Database, ids: string[]): Promise<StageRow[]> {
  const wanted = [...new Set((ids || []).filter(Boolean).map(String))].slice(0, 200);
  if (!wanted.length) return [];
  const { results } = await db
    .prepare(
      `SELECT order_id, stage, actual_date, planned_date, assigned_sub, assigned_name, assigned_list, done_sub, done_name,
              approval_state, changes_note, changes_by, changes_at, changes_to, changes_rev, hold_at, hold_by, hold_note
         FROM order_stages WHERE order_id IN (${inList(wanted)})`,
    )
    .bind(...wanted)
    .all<StageRow>();
  return (results || []).map((r) => {
    if (r.actual_date && !validDate(r.actual_date)) r.actual_date = null;
    if (r.planned_date && !validDate(r.planned_date)) r.planned_date = null;
    return r;
  });
}

export async function listDispatchesForOrders(db: D1Database, ids: string[]): Promise<DispatchRow[]> {
  const wanted = [...new Set((ids || []).filter(Boolean).map(String))].slice(0, 200);
  if (!wanted.length) return [];
  const { results } = await db
    .prepare(`SELECT * FROM dispatches WHERE order_id IN (${inList(wanted)})`)
    .bind(...wanted)
    .all<DispatchRow>();
  return (results || []).map((r) => {
    if (r.pdate && !validDate(r.pdate)) r.pdate = null;
    if (r.adate && !validDate(r.adate)) r.adate = null;
    return r;
  });
}

export async function listDispatchesByIds(db: D1Database, ids: string[]): Promise<DispatchRow[]> {
  const wanted = [...new Set((ids || []).filter(Boolean).map(String))].slice(0, 200);
  if (!wanted.length) return [];
  const { results } = await db
    .prepare(`SELECT * FROM dispatches WHERE id IN (${inList(wanted)})`)
    .bind(...wanted)
    .all<DispatchRow>();
  return (results || []).map((r) => {
    if (r.pdate && !validDate(r.pdate)) r.pdate = null;
    if (r.adate && !validDate(r.adate)) r.adate = null;
    return r;
  });
}

export async function listTagsForOrders(db: D1Database, ids: string[]): Promise<Record<string, string[]>> {
  const wanted = [...new Set((ids || []).filter(Boolean).map(String))].slice(0, 200);
  if (!wanted.length) return {};
  const { results } = await db
    .prepare(`SELECT order_id, tag FROM order_tags WHERE order_id IN (${inList(wanted)}) ORDER BY added_at`)
    .bind(...wanted)
    .all<{ order_id: string; tag: string }>();
  const out: Record<string, string[]> = {};
  for (const r of results || []) (out[r.order_id] = out[r.order_id] || []).push(r.tag);
  return out;
}

export async function listDispatchRows(db: D1Database): Promise<DispatchRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM dispatches ORDER BY COALESCE(adate, pdate, created_at) DESC')
    .all<DispatchRow>();
  // Legacy rows again: a bad date in the dispatch log is ignored, not fatal.
  return (results || []).map((r) => {
    if (r.pdate && !validDate(r.pdate)) r.pdate = null;
    if (r.adate && !validDate(r.adate)) r.adate = null;
    return r;
  });
}

export type EnrichedOrder = OrderRow & {
  a: Actuals;
  asg: Record<string, StageAsg>;
  apr: Record<string, StageApproval>;
  verif: Record<string, { name: string | null; at: string | null; sub?: string | null }>;
  /** Steps the shop has put on hold, with the reason and who held it. */
  hold: Record<string, { at: string; by: string | null; note: string | null }>;
  live: ReturnType<typeof liveStatus>;
};

export function enrich(
  orders: OrderRow[],
  stageRows: StageRow[],
  dispatches: DispatchRow[],
  settings: Settings,
  heads: Record<string, string>,
  today?: string,
): EnrichedOrder[] {
  const actuals: Record<string, Actuals> = {};
  const asg: Record<string, Record<string, StageAsg>> = {};
  const approval: Record<string, Record<string, StageApproval>> = {};
  const hold: Record<string, Record<string, { at: string; by: string | null; note: string | null }>> = {};
  const verif: Record<string, Record<string, { name: string | null; at: string | null; sub?: string | null }>> = {};
  for (const r of stageRows) {
    const onStage = readAssignees(r);
    if (onStage.length) {
      asg[r.order_id] = asg[r.order_id] || {};
      asg[r.order_id][r.stage] = { sub: onStage[0].sub, name: onStage[0].name, all: onStage };
    }
    if (r.approval_state || r.changes_note) {
      approval[r.order_id] = approval[r.order_id] || {};
      approval[r.order_id][r.stage] = {
        state: (r.approval_state as StageApproval['state']) || null,
        note: r.changes_note || null,
        by: r.changes_by || null,
        at: r.changes_at || null,
        to: r.changes_to || null,
        rev: r.changes_rev || null,      };
    }
    // A hold is read before the date check: the step is still open, and this is
    // the reason it is not moving.
    if (r.hold_at && !r.actual_date) {
      hold[r.order_id] = hold[r.order_id] || {};
      hold[r.order_id][r.stage] = { at: r.hold_at, by: r.hold_by || null, note: r.hold_note || null };
    }
    if (!r.actual_date) continue;
    if (!actuals[r.order_id]) actuals[r.order_id] = {};
    if ((STAGES as readonly string[]).includes(r.stage)) actuals[r.order_id][r.stage as StageKey] = r.actual_date;
    if (r.done_name) {
      verif[r.order_id] = verif[r.order_id] || {};
      verif[r.order_id][r.stage] = { name: r.done_name, at: r.actual_date, sub: r.done_sub || null };
    }
  }
  const dispatched: Record<string, number> = {};
  for (const d of dispatches) {
    if (!d.adate) continue;
    dispatched[d.order_id] = (dispatched[d.order_id] || 0) + (Number(d.qty) || 0);
  }
  return orders.map((o) => {
    const a = actuals[o.id] || {};
    // A held order carries its hold; an order that has never been held pays
    // nothing for the feature in a snapshot that carries the whole book.
    const row = { ...o } as OrderRow;
    if (!row.document_values) delete row.document_values;
    if (!row.hold_at) {
      delete row.hold_at;
      delete row.hold_by;
      delete row.hold_note;
    }
    if (!row.hold_days) delete row.hold_days;
    // The TDS & BOM phase travels only when there is one. An order that never
    // entered it (or predates the flow) pays nothing for its ten columns in a
    // snapshot that carries the whole book - tds_state is the anchor, the way
    // hold_at is for a hold. A pending late change likewise rides only while
    // it is pending or decided; a row that has never had one carries none.
    if (!row.tds_state) {
      delete row.tds_state;
      delete row.tds_revision;
      delete row.tds_note;
      delete row.tds_days;
      delete row.tds_sub;
      delete row.tds_name;
      delete row.tds_at;
      delete row.tds_by;
      delete row.tds_history;
    } else {
      if (!row.tds_note) delete row.tds_note;
      if (!row.tds_sub) delete row.tds_sub;
      if (!row.tds_name) delete row.tds_name;
      if (!row.tds_at) delete row.tds_at;
      if (!row.tds_by) delete row.tds_by;
      if (!row.tds_history) delete row.tds_history;
      if (!row.tds_days) delete row.tds_days;
    }
    if (!row.late_change) delete row.late_change;
    const live = liveStatus(o as PlanOrder, a, dispatched[o.id] || 0, settings, heads, today);
    // "With whom" says who the order is stuck with right now, in one short
    // phrase: the people on the current step when it has somebody; when the
    // step is unclaimed, the floor holding it as a pool - "Design team" for
    // open design work, "<dept> team" everywhere else. Roster heads used to
    // stand in for unclaimed steps, which put other people's names on orders
    // they had nothing to do with. Drawing Approval is always the TL pool:
    // it is a queue, not assigned work, so even names somebody put on the
    // step itself do not replace the pool reading here (they still show in
    // the tracker, where assignments belong).
    const curIdx = currentStageIndex(a);
    const curKey = curIdx < 7 ? STAGE_KEYS_FOR_INDEX[curIdx] : null;
    const curAsg = curKey ? (asg[o.id] || {})[curKey] : null;
    // Closed orders have no current step and nobody holding them: the cell
    // reads a plain "Closed" - never the '-' placeholder the closed stage
    // carries as its department, and never a person's name.
    live.head = curKey === 'apr' ? 'Design TL'
      : curAsg && Array.isArray(curAsg.all) && curAsg.all.length
        ? curAsg.all.map((p) => p.name || p.sub).filter(Boolean).join(' · ')
        : curKey ? `${live.dept} team`
        : 'Closed';
    return {
      ...row,
      a,
      asg: asg[o.id] || {},
      apr: approval[o.id] || {},
      hold: hold[o.id] || {},
      verif: verif[o.id] || {},
      live,
    };
  });
}

export async function saveOrder(db: D1Database, id: string, body: Record<string, any>, by: string, isNew: boolean) {
  const at = nowISO();
  const f = (k: string) => {
    const v = body[k];
    if (v === undefined) return undefined;
    if (v === '' || v === null) return null;
    if (k === 'kwp' || k === 'mt') return Number(v);
    // Money, in two decimals and never below zero. A negative rate would draw a
    // credit note nobody asked for; a NaN would print ₹NaN on a customer's
    // invoice. Both are stored as "not priced" instead.
    if (k === 'rate' || k === 'grand_total') {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
    }
    if (k === 'document_values') {
      try {
        const doc = typeof v === 'string' ? JSON.parse(v) : v;
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
        const money = (x: unknown) => {
          if (x === '' || x === null || x === undefined) return null;
          const n = Number(x);
          return Number.isFinite(n) && n >= 0 && n <= 1e12 ? Math.round(n * 100) / 100 : null;
        };
        const qty = (x: unknown) => {
          if (x === '' || x === null || x === undefined) return null;
          const n = Number(x);
          return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : null;
        };
        const lines = (Array.isArray(doc.lines) ? doc.lines : []).slice(0, 50).map((l: any) => ({
          description: String(l?.description || '').slice(0, 120),
          quantity: qty(l?.quantity), unit: String(l?.unit || '').slice(0, 24), rate: money(l?.rate),
          taxes: String(l?.taxes || '').slice(0, 80),
        })).filter((l: any) => l.description || l.quantity !== null || l.unit || l.rate !== null || l.taxes);
        const clean = { taxable: money(doc.taxable), tax: money(doc.tax), lines };
        if (clean.taxable === null && clean.tax === null && !lines.length) return null;
        return JSON.stringify(clean);
      } catch { return null; }
    }
    if (k === 'gst') {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 50 ? Math.round(n * 100) / 100 : null;
    }
    if (k === 'o_des' || k === 'o_pro' || k === 'o_prd') return Number(v) || null;
    // How many tables of the configuration. One is the default the plan assumes,
    // and a value below one would make every BOM line weigh nothing.
    if (k === 'tables') return Math.max(1, Number(v) || 1);
    // A payment share. Zero is a real answer - a customer who pays on delivery
    // agrees to nothing up front - so it is kept rather than nulled, and a share
    // above the whole contract is capped because it is a typo, not a term.
    if (k === 'pay_advance' || k === 'pay_before_dispatch' || k === 'pay_after_delivery') {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : 0;
    }
    // Stored dates must be real calendar days. The planner does date maths on
    // every row, so one "31/12/2026" used to throw and blank the whole
    // workspace for everyone; anything unreadable is kept as "no date".
    if (k === 'po_date' || k === 'conf_date' || k === 'due_date') return validDate(String(v));
    return String(v);
  };
  const cols = ['customer', 'project', 'structure_type', 'kwp', 'mt', 'tables', 'rate', 'gst', 'grand_total', 'document_values',
    'pay_advance', 'pay_before_dispatch', 'pay_after_delivery', 'po_date', 'conf_date', 'due_date', 'priority', 'sales_owner', 'owner_sub', 'o_des', 'o_pro', 'o_prd', 'remarks', 'ref', 'status', 'design_ready'];
  if (isNew) {
    const vals = cols.map((c) => (f(c) === undefined ? null : f(c)));
    await db
      .prepare(
        `INSERT INTO orders (id, ${cols.join(', ')}, created_at, created_by, updated_at, updated_by)
         VALUES (?${', ?'.repeat(cols.length)}, ?, ?, ?, ?)`,
      )
      .bind(id, ...vals, at, by, at, by)
      .run();
  } else {
    const sets: string[] = [];
    const vals: any[] = [];
    for (const c of cols) {
      const v = f(c);
      if (v === undefined) continue;
      sets.push(`${c} = ?`);
      vals.push(v);
    }
    sets.push('updated_at = ?', 'updated_by = ?');
    vals.push(at, by, id);
    await db.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  }
}

export async function setStage(
  db: D1Database,
  orderId: string,
  stage: StageKey,
  actualDate: string | null,
  plannedDate: string | null,
  by: string,
  doneName: string | null = null,
  // Who the finished step is credited to, when that is not the hand that ticked
  // it: the Sales hand-over is stamped with the order's sales owner even when
  // somebody else typed the order in. `by` stays the actor everywhere else,
  // audit history included.
  doneBy: string | null = null,
) {
  const at = nowISO();
  const update = db.prepare(
      `INSERT INTO order_stages (order_id, stage, actual_date, planned_date, done_sub, done_name, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id, stage) DO UPDATE SET actual_date = excluded.actual_date,
         planned_date = excluded.planned_date, done_sub = excluded.done_sub,
         done_name = excluded.done_name, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(orderId, stage, actualDate, plannedDate, actualDate ? (doneBy || by) : null, actualDate ? doneName : null, by, at);
  const stageAction = stage === 'des' || stage === 'apr' ? 'design_stage_history' : 'work_stage_history';
  // Keep the last state before replacing it. Batch commits the audit entry and
  // the stage write together; a retry with no date change adds no duplicate.
  const history = db.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
    SELECT ?, ?, (SELECT name FROM users WHERE sub = ?), 'order', ?, ?,
      json_object('stage', ?, 'before', actual_date, 'after', ?, 'team', CASE WHEN ? = 'pf' AND assigned_list IS NULL AND assigned_sub IS NULL THEN (SELECT assigned_list FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE assigned_list END,
                  'assigned_sub', CASE WHEN ? = 'pf' AND assigned_list IS NULL AND assigned_sub IS NULL THEN (SELECT assigned_sub FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE assigned_sub END, 'assigned_name', CASE WHEN ? = 'pf' AND assigned_list IS NULL AND assigned_sub IS NULL THEN (SELECT assigned_name FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE assigned_name END)
    FROM order_stages WHERE order_id = ? AND stage = ? AND actual_date IS NOT ?`)
    .bind(at, by, by, orderId, stageAction, stage, actualDate, stage, orderId, stage, orderId, stage, orderId, orderId, stage, actualDate);
  // A first completion may have no stage row yet (e.g. legacy imports).
  const first = db.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
    SELECT ?, ?, (SELECT name FROM users WHERE sub = ?), 'order', ?, ?,
      json_object('stage', ?, 'before', NULL, 'after', ?, 'team', CASE WHEN ? = 'pf' THEN (SELECT assigned_list FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE NULL END, 'assigned_sub', CASE WHEN ? = 'pf' THEN (SELECT assigned_sub FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE NULL END, 'assigned_name', CASE WHEN ? = 'pf' THEN (SELECT assigned_name FROM order_stages WHERE order_id = ? AND stage = 'ps') ELSE NULL END)
    WHERE ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM order_stages WHERE order_id = ? AND stage = ?)`)
    .bind(at, by, by, orderId, stageAction, stage, actualDate, stage, orderId, stage, orderId, stage, orderId, actualDate, orderId, stage);
  await db.batch([history, first, update]);
}

/**
 * Who inside the department works this stage of this order - the whole list.
 *
 * The first name is mirrored into `assigned_sub`/`assigned_name` so every reader
 * that predates the list (permissions, the activity line, an older tab still
 * open on somebody's screen) keeps working exactly as it did.
 */
export async function assignStage(
  db: D1Database,
  orderId: string,
  stage: StageKey,
  people: StageAssignee[],
  by?: string | null,
  source?: { offeredAt: string | null; offeredBy: string | null },
) {
  const list: StageAssignee[] = [];
  for (const p of people || []) {
    if (!p || !p.sub || list.some((x) => x.sub === p.sub)) continue;
    list.push({ sub: p.sub, name: p.name || null });
  }
  const first = list[0] || null;
  const at = nowISO();
  const next = list.length ? JSON.stringify(list) : null;
  const update = db.prepare(
      `INSERT INTO order_stages (order_id, stage, assigned_sub, assigned_name, assigned_list, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id, stage) DO UPDATE SET assigned_sub = excluded.assigned_sub,
         assigned_name = excluded.assigned_name, assigned_list = excluded.assigned_list,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(orderId, stage, first ? first.sub : null, first ? first.name : null, next, by || null, at);
  // Record old and new assignment identities, not just a display name, before
  // replacing the current team. This includes intake, transfer and auto-assign.
  const history = db.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
    SELECT ?, ?, (SELECT name FROM users WHERE sub = ?), 'order', ?, 'work_team_history',
      json_object('stage', ?, 'before', assigned_list, 'before_sub', assigned_sub, 'before_name', assigned_name, 'after', ?, 'offered_at', ?, 'offered_by', (SELECT name FROM users WHERE sub = ?))
    FROM order_stages WHERE order_id = ? AND stage = ?
      AND (assigned_list IS NOT ? OR assigned_sub IS NOT ?)`)
    .bind(at, by || null, by || null, orderId, stage, next, source?.offeredAt || null, source?.offeredBy || null, orderId, stage, next, first ? first.sub : null);
  const firstHistory = db.prepare(`INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail)
    SELECT ?, ?, (SELECT name FROM users WHERE sub = ?), 'order', ?, 'work_team_history',
      json_object('stage', ?, 'before', NULL, 'after', ?, 'offered_at', ?, 'offered_by', (SELECT name FROM users WHERE sub = ?))
    WHERE ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM order_stages WHERE order_id = ? AND stage = ?)`)
    .bind(at, by || null, by || null, orderId, stage, next, source?.offeredAt || null, source?.offeredBy || null, next, orderId, stage);
  await db.batch([history, firstHistory, update]);
}

// ------------------------------------------------------- work requests

/** Assignment asks somebody to take a step on; a transfer moves a step that is
 * already somebody's. Named once, so the route and the row cannot drift. */
export type StageRequestKind = 'assign' | 'transfer';

export type StageRequestRow = {
  id: string;
  order_id: string;
  stage: string;
  kind: 'assign' | 'transfer';
  from_sub: string | null;
  from_name: string | null;
  to_sub: string;
  to_name: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  created_at: string;
  created_by: string | null;
  decided_at: string | null;
  decided_by: string | null;
};

/**
 * "This work is yours if you take it."
 *
 * Assigning straight onto somebody was the only way before, and it made a name
 * appear on a step the person had not seen. A request travels to them instead,
 * and the step only becomes theirs when they accept it. Returns the ids it made
 * and the people it skipped because a request was already waiting for them.
 */
export async function createStageRequests(
  db: D1Database,
  orderId: string,
  stage: StageKey,
  kind: 'assign' | 'transfer',
  from: StageAssignee[],
  targets: StageAssignee[],
  by: { sub: string; name?: string | null },
): Promise<{ created: string[]; skipped: string[] }> {
  const created: string[] = [];
  const skipped: string[] = [];
  // One source means one person is handing the step over. Null means an
  // unassigned step or (for a group transfer) the whole existing team moves.
  // `accept` uses that distinction to preserve a shared step instead of
  // silently removing somebody else because they happened to be first in the list.
  const lead = from.length === 1 ? from[0] : null;
  for (const t of targets || []) {
    if (!t || !t.sub) continue;
    const waiting = await db
      .prepare("SELECT id FROM stage_requests WHERE order_id = ? AND stage = ? AND to_sub = ? AND status = 'pending'")
      .bind(orderId, stage, t.sub)
      .first<{ id: string }>();
    if (waiting) {
      skipped.push(t.sub);
      continue;
    }
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO stage_requests (id, order_id, stage, kind, from_sub, from_name, to_sub, to_name, status, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(id, orderId, stage, kind, lead ? lead.sub : null, lead ? lead.name : null, t.sub, t.name || null, nowISO(), by.sub)
      .run();
    created.push(id);
  }
  return { created, skipped };
}

export async function getStageRequest(db: D1Database, id: string): Promise<StageRequestRow | null> {
  return (await db.prepare('SELECT * FROM stage_requests WHERE id = ?').bind(id).first<StageRequestRow>()) || null;
}

/** Pending requests, newest first. Scoped by sub when only one person's matter. */
export async function listStageRequests(db: D1Database, sub?: string | null, limit = 100): Promise<StageRequestRow[]> {
  const n = Math.max(1, Math.min(500, Number(limit) || 100));
  const q = sub
    ? db.prepare("SELECT * FROM stage_requests WHERE status = 'pending' AND to_sub = ? ORDER BY created_at DESC LIMIT ?").bind(sub, n)
    : db.prepare("SELECT * FROM stage_requests WHERE status = 'pending' ORDER BY created_at DESC LIMIT ?").bind(n);
  const { results } = await q.all<StageRequestRow>();
  return results || [];
}

export async function decideStageRequest(
  db: D1Database,
  id: string,
  status: 'accepted' | 'declined',
  by: string,
) {
  await db
    .prepare('UPDATE stage_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = \'pending\'')
    .bind(status, nowISO(), by, id)
    .run();
}

/** Everything hanging off an order goes with it, requests included. */
export async function clearStageRequests(db: D1Database, orderId: string) {
  await db.prepare('DELETE FROM stage_requests WHERE order_id = ?').bind(orderId).run();
}

/** Final sign-off: only after every department has finished. */
export async function setOrderApproval(
  db: D1Database,
  orderId: string,
  approval: 'pending' | 'approved',
  by: string | null,
) {
  await db
    .prepare('UPDATE orders SET approval = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?')
    .bind(approval, approval === 'approved' ? by : null, approval === 'approved' ? nowISO() : null, nowISO(), orderId)
    .run();
}

/**
 * Deletes an order and everything hanging off it. Notifications point at the
 * order too: leaving them behind put alerts for an order that no longer exists
 * in people's bell, which then opened a blank drawer.
 */
export async function deleteOrder(db: D1Database, id: string) {
  await db.batch([
    db.prepare('DELETE FROM order_stages WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM stage_requests WHERE order_id = ?').bind(id),
    // Dispatch lines are keyed by dispatch id, so delete them while the parent
    // dispatch ids are still queryable; the inverse ordering silently orphaned
    // every manifest on order deletion.
    db.prepare('DELETE FROM dispatch_lines WHERE dispatch_id IN (SELECT id FROM dispatches WHERE order_id = ?)').bind(id),
    db.prepare('DELETE FROM dispatches WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM notifications WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM order_notes WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM order_tags WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM attachments WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM alerts WHERE order_id = ?').bind(id),
    // Money received against this order. Left behind it would count towards
    // nothing - an orphan row that a later order with the same id would inherit.
    db.prepare('DELETE FROM payments WHERE order_id = ?').bind(id),
    // The sheet hangs off the order by id for the same reason.
    db.prepare('DELETE FROM order_bom WHERE order_id = ?').bind(id),
    db.prepare('DELETE FROM orders WHERE id = ?').bind(id),
  ]);
}


// ---------------- customers ----------------
export type CustomerRow = {
  id: string;
  name: string;
  contact: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  notes: string | null;
  active: number;
  created_at: string;
  updated_at: string | null;
};

export type CustomerWithStats = CustomerRow & {
  orders: number;
  open_orders: number;
  total_mt: number;
  last_order_at: string | null;
};

/**
 * The customer master, joined against the order book so the list can show what
 * each relationship is actually worth. Orders store the customer *name* (that
 * is how the app was built and how imports arrive), so the join is on name and
 * is defensive about case/whitespace.
 */
export async function listCustomers(db: D1Database): Promise<CustomerWithStats[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*,
              COUNT(o.id) AS orders,
              SUM(CASE WHEN o.status = 'open' THEN 1 ELSE 0 END) AS open_orders,
              COALESCE(SUM(o.mt), 0) AS total_mt,
              MAX(o.created_at) AS last_order_at
         FROM customers c
         LEFT JOIN orders o ON TRIM(LOWER(o.customer)) = TRIM(LOWER(c.name))
        GROUP BY c.id
        ORDER BY c.active DESC, c.name COLLATE NOCASE`,
    )
    .all<CustomerWithStats>();
  return results || [];
}

export async function getCustomer(db: D1Database, id: string): Promise<CustomerRow | null> {
  return (await db.prepare('SELECT * FROM customers WHERE id = ?').bind(id).first<CustomerRow>()) || null;
}

export async function saveCustomer(
  db: D1Database,
  id: string,
  body: Record<string, any>,
  isNew: boolean,
): Promise<void> {
  // D1 refuses to bind undefined, so a missing field is null, never undefined.
  const pick = (k: string): string | null => {
    const v = body[k];
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, 400) : null;
  };
  const name = pick('name');
  const at = nowISO();
  // A GSTIN is printed on an invoice, so a value that is not one is stored as
  // nothing rather than as a confident lie. The shape is checked again on the
  // client, where the person can be told which character to fix.
  const gstin = (() => {
    const v = String(pick('gstin') || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(v) ? v : null;
  })();
  if (isNew) {
    await db
      .prepare(
        `INSERT INTO customers (id, name, contact, phone, email, gstin, address, city, state, pincode, notes, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id, name || 'Unnamed', pick('contact'), pick('phone'), pick('email'), gstin,
        pick('address'), pick('city'), pick('state'), pick('pincode'), pick('notes'),
        body.active === undefined ? 1 : body.active ? 1 : 0, at, at,
      )
      .run();
    return;
  }
  const cols: [string, any][] = [];
  for (const k of ['name', 'contact', 'phone', 'email', 'gstin', 'address', 'city', 'state', 'pincode', 'notes']) {
    if (body[k] === undefined) continue;
    cols.push([k, k === 'gstin' ? gstin : pick(k)]);
  }
  if (body.active !== undefined) cols.push(['active', body.active ? 1 : 0]);
  if (!cols.length) return;
  const sets = cols.map(([k]) => `${k} = ?`).join(', ');
  await db
    .prepare(`UPDATE customers SET ${sets}, updated_at = ? WHERE id = ?`)
    .bind(...cols.map(([, v]) => v), at, id)
    .run();
}

export async function deleteCustomer(db: D1Database, id: string) {
  await db.prepare('DELETE FROM customers WHERE id = ?').bind(id).run();
}

/**
 * Customers that exist in the order book but not in the master yet. Used to
 * offer a one-click "add these" on the customers screen, so ten years of orders
 * do not have to be retyped.
 */
export async function missingCustomers(db: D1Database): Promise<{ name: string; orders: number }[]> {
  const { results } = await db
    .prepare(
      `SELECT TRIM(o.customer) AS name, COUNT(*) AS orders
         FROM orders o
        WHERE COALESCE(TRIM(o.customer), '') != ''
          AND NOT EXISTS (SELECT 1 FROM customers c WHERE TRIM(LOWER(c.name)) = TRIM(LOWER(o.customer)))
        GROUP BY TRIM(LOWER(o.customer))
        ORDER BY orders DESC, name COLLATE NOCASE`,
    )
    .all<{ name: string; orders: number }>();
  return results || [];
}


// ---------------- attachments ----------------
export type Attachment = {
  id: string;
  order_id: string | null;
  customer_id: string | null;
  filename: string;
  mime: string | null;
  size: number;
  kind: string;
  storage: string;
  r2_key: string | null;
  note: string | null;
  uploaded_by: string | null;
  uploaded_name: string | null;
  created_at: string;
  /**
   * 'verified' - the Worker read the bytes and they are what the name says.
   * 'approved' - a person checked it and it is good.
   * 'rejected' - a person checked it and it is not.
   */
  status: string;
  reviewed_by: string | null;
  reviewed_name: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  /* The weight / grade / drawing-number / drawing-check columns still exist in
     the table - a file already stored keeps its history - but no code writes or
     reads them any more. The flow is one human decision per file, and a report
     nobody can act on is not worth shipping to the page. */
  /** The archive's pointer when `storage` is `gdrive` - the bytes live there. */
  drive_file_id?: string | null;
  /** The folder the bridge filed it under, e.g. `Orders/ARS-2627-001`. */
  drive_folder?: string | null;
};

/** Everything except the blob, which is fetched separately on download. */
/**
 * How many files sit on each order - one grouped query for the whole book.
 *
 * The desk asks this on every row and the drawer asks it again per order; doing
 * it per order would be a query per card on a page of cards. The snapshot puts
 * the answer on each order, so a count costs one read.
 */
export async function attachmentCounts(db: D1Database): Promise<Record<string, number>> {
  const { results } = await db
    .prepare('SELECT order_id, COUNT(*) AS n FROM attachments WHERE order_id IS NOT NULL GROUP BY order_id')
    .all<{ order_id: string; n: number }>();
  const out: Record<string, number> = {};
  for (const r of results || []) {
    if (r && r.order_id) out[String(r.order_id)] = Number(r.n) || 0;
  }
  return out;
}

export async function listAttachments(
  db: D1Database,
  where: { orderId?: string; customerId?: string },
): Promise<Attachment[]> {
  const col = where.orderId ? 'order_id' : 'customer_id';
  const value = where.orderId || where.customerId || '';
  const { results } = await db
    .prepare(
      `SELECT id, order_id, customer_id, filename, mime, size, kind, storage, r2_key, note,
              drive_file_id, drive_folder,
              uploaded_by, uploaded_name, created_at, status,
              reviewed_by, reviewed_name, reviewed_at, review_note
         FROM attachments WHERE ${col} = ? ORDER BY created_at DESC`,
    )
    .bind(value)
    .all<Attachment>();
  return results || [];
}

export async function countAttachments(db: D1Database): Promise<Record<string, number>> {
  const { results } = await db
    .prepare('SELECT order_id, COUNT(*) AS n FROM attachments WHERE order_id IS NOT NULL GROUP BY order_id')
    .all<{ order_id: string; n: number }>();
  const out: Record<string, number> = {};
  for (const r of results || []) out[r.order_id] = r.n;
  return out;
}

export async function saveAttachment(
  db: D1Database,
  row: {
    id: string;
    orderId: string | null;
    customerId: string | null;
    filename: string;
    mime: string;
    size: number;
    kind: string;
    storage: string;
    r2Key: string | null;
    data: string | null;
    note: string | null;
    by: string;
    byName: string;
    /** Set instead of `data` whenever the bytes went to the archive. */
    driveFileId?: string | null;
    driveFolder?: string | null;
  },
) {
  await db
    .prepare(
      `INSERT INTO attachments (id, order_id, customer_id, filename, mime, size, kind, storage, r2_key, data, note, uploaded_by, uploaded_name, created_at, status, drive_file_id, drive_folder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id, row.orderId, row.customerId, row.filename, row.mime, row.size, row.kind,
      row.storage, row.r2Key, row.data, row.note, row.by, row.byName, nowISO(),
      // Stored, and waiting for the one thing a file needs: a person in the next
      // team looking at it. There is no form between those two moments.
      'uploaded',
      row.driveFileId || null, row.driveFolder || null,
    )
    .run();
}

/** A person looked at the file: good, or not. */
export async function reviewAttachment(
  db: D1Database,
  id: string,
  verdict: 'approved' | 'rejected',
  by: string,
  byName: string,
  note: string | null,
) {
  await db
    .prepare(
      `UPDATE attachments SET status = ?, reviewed_by = ?, reviewed_name = ?, reviewed_at = ?, review_note = ?
        WHERE id = ?`,
    )
    .bind(verdict, by, byName, nowISO(), note, id)
    .run();
}

export async function getAttachment(db: D1Database, id: string): Promise<(Attachment & { data: string | null }) | null> {
  return (
    (await db.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first<Attachment & { data: string | null }>()) ||
    null
  );
}

export async function deleteAttachment(db: D1Database, id: string) {
  await db.prepare('DELETE FROM attachment_chunks WHERE attachment_id = ?').bind(id).run();
  await db.prepare('DELETE FROM attachments WHERE id = ?').bind(id).run();
}

/**
 * One piece of a file that is too big for a single row.
 *
 * `seq` starts at 0 and the pieces are written in order. A piece is raw base64 of
 * at most CHUNK_BYTES, so it is a plain string column and a whole file is a plain
 * loop of inserts - no protocol, no manifest. What it is *not* is concatenable:
 * base64 padding lives at the end of every piece, so the reader decodes each one
 * and appends the bytes. Concatenating the strings would produce a file that
 * looks right until the first seam.
 */
export async function saveAttachmentChunk(db: D1Database, id: string, seq: number, data: string) {
  await db
    .prepare('INSERT OR REPLACE INTO attachment_chunks (attachment_id, seq, data) VALUES (?, ?, ?)')
    .bind(id, seq, data)
    .run();
}

/** The pieces, in order, still base64. */
export async function readAttachmentChunks(db: D1Database, id: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT data FROM attachment_chunks WHERE attachment_id = ? ORDER BY seq')
    .bind(id)
    .all<{ data: string }>();
  return (results || []).map((r) => r.data);
}

// ---------------- saved views (server-side) ----------------
export type SavedView = {
  id: string;
  sub: string;
  name: string;
  scope: string;
  filters: string;
  created_at: string;
};

export async function listSavedViews(db: D1Database, sub: string): Promise<SavedView[]> {
  const { results } = await db
    .prepare('SELECT * FROM saved_views WHERE sub = ? ORDER BY created_at DESC LIMIT 30')
    .bind(sub)
    .all<SavedView>();
  return results || [];
}

export async function createSavedView(db: D1Database, v: { id: string; sub: string; name: string; scope: string; filters: string }) {
  await db
    .prepare('INSERT INTO saved_views (id, sub, name, scope, filters, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(v.id, v.sub, v.name, v.scope, v.filters, nowISO())
    .run();
}

export async function deleteSavedView(db: D1Database, id: string, sub: string) {
  await db.prepare('DELETE FROM saved_views WHERE id = ? AND sub = ?').bind(id, sub).run();
}

// ---------------- order notes ----------------
export type OrderNote = {
  id: string;
  order_id: string;
  body: string;
  author_sub: string | null;
  author_name: string | null;
  kind: string;
  pinned: number;
  created_at: string;
  edited_at: string | null;
  /** 'pass' | 'fail' | 'review', or null for a plain note. */
  verdict: string | null;
};

export async function listOrderNotes(db: D1Database, orderId: string): Promise<OrderNote[]> {
  const { results } = await db
    .prepare('SELECT * FROM order_notes WHERE order_id = ? ORDER BY pinned DESC, created_at DESC')
    .bind(orderId)
    .all<OrderNote>();
  return results || [];
}

export async function addOrderNote(
  db: D1Database,
  note: {
    orderId: string; body: string; kind?: string; authorSub: string; authorName: string;
    pinned?: boolean; verdict?: string | null;
  },
) {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO order_notes (id, order_id, body, author_sub, author_name, kind, pinned, created_at, verdict)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id, note.orderId, note.body, note.authorSub, note.authorName,
      note.kind || 'note', note.pinned ? 1 : 0, nowISO(), note.verdict || null,
    )
    .run();
  return id;
}

export async function deleteOrderNote(db: D1Database, id: string, orderId: string) {
  await db.prepare('DELETE FROM order_notes WHERE id = ? AND order_id = ?').bind(id, orderId).run();
}

// ---------------- order tags ----------------
export async function listOrderTags(db: D1Database): Promise<Record<string, string[]>> {
  const { results } = await db
    .prepare('SELECT order_id, tag FROM order_tags ORDER BY added_at')
    .all<{ order_id: string; tag: string }>();
  const out: Record<string, string[]> = {};
  for (const r of results || []) {
    (out[r.order_id] = out[r.order_id] || []).push(r.tag);
  }
  return out;
}

/** Replaces an order's tags with exactly this list. */
export async function setOrderTags(db: D1Database, orderId: string, tags: string[], by: string) {
  const clean = [...new Set(tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean))]
    .filter((t) => t.length <= 24)
    .slice(0, 8);
  await db.batch([
    db.prepare('DELETE FROM order_tags WHERE order_id = ?').bind(orderId),
    ...clean.map((t) =>
      db.prepare('INSERT INTO order_tags (order_id, tag, added_by, added_at) VALUES (?, ?, ?, ?)')
        .bind(orderId, t, by, nowISO()),
    ),
  ]);
  return clean;
}

/** Every tag in use, with how many orders carry it - for the filter bar. */
export async function listAllTags(db: D1Database): Promise<{ tag: string; n: number }[]> {
  const { results } = await db
    .prepare('SELECT tag, COUNT(*) AS n FROM order_tags GROUP BY tag ORDER BY n DESC, tag')
    .all<{ tag: string; n: number }>();
  return results || [];
}

// ---------------- QC inspection ----------------
/**
 * One row per checklist line, per order.
 *
 * The lines are fixed: letting people define their own checklist sounds
 * generous and ends with four inspectors using four different words for "the
 * weld is fine". The standard is the same in every order, so a fail in Design
 * and a fail in Dispatch can be compared - and an inspector who wants to say
 * more says it in the line's note, or in a photo.
 */
export interface QcCheckRow {
  order_id: string;
  item: string;
  result: 'pass' | 'fail' | 'review';
  note: string | null;
  /** Set on a line the inspector added themselves; null on the fixed twelve. */
  label?: string | null;
  checked_by: string | null;
  checked_name: string | null;
  checked_at: string;
}

/**
 * One line of QC state per order, for the places that need the verdict and not
 * the sheet: the dispatch kit has to say on paper whether this lorry is clear,
 * and a document cannot wait for a second request to find out. Six fields per
 * order instead of twelve rows.
 */
export interface QcSummary {
  n: number;
  fails: number;
  failed: string[];
  at: string | null;
  by: string | null;
}

// D1 caps the bound SQL variables in one statement. Leave headroom below that
// ceiling so a scoped summary stays safe if another predicate is added later.
export const QC_SUMMARY_CHUNK_SIZE = 80;

export async function qcSummary(db: D1Database, ids?: string[]): Promise<Record<string, QcSummary>> {
  // A delta about two orders needs the checks on those two, not the whole shop:
  // the same `GROUP BY order_id` aggregate scoped by the ids it was given. D1's
  // bind-variable limit means larger books are split into bounded indexed reads.
  let rows: any[];
  if (ids !== undefined) {
    const wanted = [...new Set(ids.map(String).filter(Boolean))];
    if (!wanted.length) return {};
    rows = [];
    for (let start = 0; start < wanted.length; start += QC_SUMMARY_CHUNK_SIZE) {
      const chunk = wanted.slice(start, start + QC_SUMMARY_CHUNK_SIZE);
      const { results } = await db
        .prepare(
          `SELECT order_id,
                  COUNT(*) AS n,
                  SUM(CASE WHEN result = 'fail' THEN 1 ELSE 0 END) AS fails,
                  GROUP_CONCAT(CASE WHEN result = 'fail' THEN item END, ',') AS failed,
                  MAX(checked_at) AS at,
                  MAX(checked_name) AS by_name
             FROM qc_checks WHERE result <> 'pending' AND order_id IN (${inList(chunk)}) GROUP BY order_id`,
        )
        .bind(...chunk)
        .all<any>();
      rows.push(...(results || []));
    }
  } else {
    const { results } = await db
      .prepare(
        `SELECT order_id,
                COUNT(*) AS n,
                SUM(CASE WHEN result = 'fail' THEN 1 ELSE 0 END) AS fails,
                GROUP_CONCAT(CASE WHEN result = 'fail' THEN item END, ',') AS failed,
                MAX(checked_at) AS at,
                MAX(checked_name) AS by_name
           FROM qc_checks WHERE result <> 'pending' GROUP BY order_id`,
      )
      .all<any>();
    rows = results || [];
  }
  const out: Record<string, QcSummary> = {};
  for (const r of rows) {
    if (!r || !r.order_id || !r.n) continue;
    out[r.order_id] = {
      n: Number(r.n) || 0,
      fails: Number(r.fails) || 0,
      failed: String(r.failed || '').split(',').filter(Boolean).slice(0, 6),
      at: r.at || null,
      by: r.by_name || null,
    };
  }
  return out;
}

export async function listQcChecks(db: D1Database, orderId: string): Promise<QcCheckRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM qc_checks WHERE order_id = ? ORDER BY item')
    .bind(orderId)
    .all<QcCheckRow>();
  // `na` was the old third verdict, meaning "does not apply to this lot". It is
  // now "under review" - the same third state, but one that means something on a
  // printed sheet. Rows written before the rename are read as the new word
  // rather than being reported as unknown.
  return (results || []).map((r) => ((r.result as string) === 'na' ? { ...r, result: 'review' as QcCheckRow['result'] } : r));
}

/**
 * Replace the whole sheet for one order, in a transaction, so two inspectors on
 * two phones cannot interleave half a checklist each.
 */
export async function saveQcChecks(
  db: D1Database,
  orderId: string,
  items: { item: string; result: string; note?: string | null; label?: string | null }[],
  who: { sub: string; name: string | null },
): Promise<QcCheckRow[]> {
  const at = nowISO();
  await db.batch([
    db.prepare('DELETE FROM qc_checks WHERE order_id = ?').bind(orderId),
    ...items.map((it) =>
      db
        .prepare(
          `INSERT INTO qc_checks (order_id, item, result, note, label, checked_by, checked_name, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(orderId, it.item, it.result, it.note || null, it.label || null, who.sub, who.name, at),
    ),
  ]);
  return listQcChecks(db, orderId);
}

// ---------------- dispatches ----------------
export async function saveDispatch(
  db: D1Database,
  d: Record<string, any>,
  by: string,
  isNew: boolean,
) {
  const at = nowISO();
  if (isNew) {
    await db
      .prepare(
        `INSERT INTO dispatches (id, order_id, batch, qty, pdate, adate, vehicle, transporter, invoice, eway, lr, qc_ref, remarks, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        d.id, d.order_id, d.batch || null, Number(d.qty) || 0,
        validDate(d.pdate) || null, validDate(d.adate) || null,
        d.vehicle || null, d.transporter || null, d.invoice || null, d.eway || null, d.lr || null,
        d.qc_ref || null, d.remarks || null, at, by,
      )
      .run();
  } else {
    const cols = ['order_id', 'batch', 'qty', 'pdate', 'adate', 'vehicle', 'transporter', 'invoice', 'eway', 'lr', 'qc_ref', 'remarks'];
    const sets: string[] = [];
    const vals: any[] = [];
    for (const c of cols) {
      if (d[c] === undefined) continue;
      sets.push(`${c} = ?`);
      if (c === 'pdate' || c === 'adate') vals.push(validDate(d[c]) || null);
      else vals.push(c === 'qty' ? Number(d[c]) || 0 : d[c] === '' ? null : d[c]);
    }
    sets.push('updated_at = ?');
    vals.push(at, d.id);
    await db.prepare(`UPDATE dispatches SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  }
}

export async function deleteDispatch(db: D1Database, id: string) {
  await db.prepare('DELETE FROM dispatches WHERE id = ?').bind(id).run();
}

// ---------------- events / audit ----------------
export async function logEvent(
  db: D1Database,
  actor: { sub: string | null; name: string | null },
  entity: string,
  entityId: string | null,
  action: string,
  detail: string,
) {
  await db
    .prepare('INSERT INTO events (at, actor_sub, actor_name, entity, entity_id, action, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(nowISO(), actor.sub, actor.name, entity, entityId, action, detail)
    .run();
}

export type EventFilter = {
  limit?: number;
  entity?: string;      // order | dispatch | user | settings | session | ...
  actor?: string;       // actor sub
  q?: string;           // free text over detail / entity_id / actor_name
  from?: string;        // YYYY-MM-DD, inclusive
  to?: string;          // YYYY-MM-DD, inclusive
  before?: number;      // id < before, for "older" paging
};

export async function listEvents(db: D1Database, limitOrFilter: number | EventFilter = 200) {
  const f: EventFilter = typeof limitOrFilter === 'number' ? { limit: limitOrFilter } : limitOrFilter || {};
  const limit = Math.min(500, Math.max(1, Number(f.limit) || 200));
  // Structured profile snapshots are internal evidence, not duplicate activity cards.
  const where: string[] = ["action NOT IN ('work_team_history', 'work_stage_history', 'design_stage_history')"];
  const args: any[] = [];
  if (f.entity) { where.push('entity = ?'); args.push(f.entity); }
  if (f.actor) { where.push('actor_sub = ?'); args.push(f.actor); }
  if (f.before) { where.push('id < ?'); args.push(f.before); }
  // A day range, not a timestamp range: "what happened on the 14th" is how a
  // person asks the question, and the stored `at` is an ISO string, so the first
  // ten characters are the day the event happened on.
  // ISO timestamps sort after their date prefix, including older rows written
  // by SQLite as `YYYY-MM-DD HH:MM:SS` without the T or milliseconds.
  if (f.from) { where.push('at >= ?'); args.push(f.from); }
  if (f.to) {
    const end = new Date(`${f.to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    where.push('at < ?'); args.push(end.toISOString().slice(0, 10));
  }
  if (f.q) {
    const query = String(f.q).slice(0, 80);
    if (query.length >= 3) {
      // Quoting makes user text a literal FTS5 phrase, not FTS syntax. The
      // trigram index preserves the old substring search for strings >=3 chars.
      where.push('id IN (SELECT rowid FROM events_fts WHERE events_fts MATCH ?)');
      args.push(`"${query.replace(/"/g, '""')}"`);
    } else {
      // Trigram has no token for a 1-2 character needle. Preserve substring
      // matching through the FTS virtual table rather than scanning events.
      where.push('id IN (SELECT rowid FROM events_fts WHERE detail LIKE ? OR entity_id LIKE ? OR actor_name LIKE ?)');
      const like = `%${query}%`;
      args.push(like, like, like);
    }
  }
  const sql =
    `SELECT id, at, actor_sub, actor_name, entity, entity_id, action, detail FROM events
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY id DESC LIMIT ?`;
  const { results } = await db.prepare(sql).bind(...args, limit).all();
  return results || [];
}

/**
 * The people who have actually done something, for the "whose changes" filter.
 * Only real actors: a dropdown of names who never wrote a line is a dropdown of
 * dead ends.
 */
export async function listEventActors(db: D1Database): Promise<{ sub: string; name: string }[]> {
  const { results } = await db
    .prepare(`SELECT value AS sub, name FROM event_facets WHERE kind = 'actor' ORDER BY name`)
    .all<{ sub: string; name: string }>();
  return results || [];
}

/** The entity types actually present, maintained beside each new event. */
export async function listEventEntities(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT value AS entity FROM event_facets WHERE kind = 'entity' ORDER BY value`)
    .all<{ entity: string }>();
  return (results || []).map((r) => r.entity);
}


// ---------------- per-person alerts ----------------
export type Alert = {
  id: string;
  sub: string;
  order_id: string | null;
  kind: string;          // overdue | due_today | assigned | escalation | notice
  title: string;
  body: string;
  due_on: string | null;
  stage: string | null;
  created_at: string;
  read_at: string | null;
};

/**
 * Records an alert for one person. The UNIQUE key (sub, order, kind, day) means
 * the cron can run hourly and the person still gets exactly one chase-up a day,
 * which is the difference between a useful alert and a reason to mute the app.
 */
export async function raiseAlert(
  db: D1Database,
  a: { sub: string; orderId: string | null; kind: string; title: string; body: string; dueOn?: string | null; stage?: string | null },
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO alerts (id, sub, order_id, kind, title, body, due_on, stage, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(), a.sub, a.orderId, a.kind, a.title, a.body,
      a.dueOn || todayISO(), a.stage || null, nowISO(),
    )
    .run();
  return Number((res as any)?.meta?.changes ?? 0) > 0;
}

export async function listAlerts(db: D1Database, sub: string, limit = 40): Promise<Alert[]> {
  const { results } = await db
    .prepare('SELECT * FROM alerts WHERE sub = ? ORDER BY read_at IS NOT NULL, created_at DESC LIMIT ?')
    .bind(sub, limit)
    .all<Alert>();
  return results || [];
}

export async function unreadAlertCount(db: D1Database, sub: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM alerts WHERE sub = ? AND read_at IS NULL')
    .bind(sub)
    .first<{ n: number }>();
  return row?.n || 0;
}

/** Marks one alert read, or all of them when no id is given. Own rows only. */
export async function markAlertsRead(db: D1Database, sub: string, id?: string) {
  const at = nowISO();
  const res = id
    ? await db.prepare('UPDATE alerts SET read_at = ? WHERE id = ? AND sub = ? AND read_at IS NULL').bind(at, id, sub).run()
    : await db.prepare('UPDATE alerts SET read_at = ? WHERE sub = ? AND read_at IS NULL').bind(at, sub).run();
  return Number((res as any)?.meta?.changes ?? 0);
}

/** Dismisses an alert for this person only. */
export async function dismissAlert(db: D1Database, sub: string, id: string) {
  const res = await db.prepare('DELETE FROM alerts WHERE id = ? AND sub = ?').bind(id, sub).run();
  return Number((res as any)?.meta?.changes ?? 0);
}

/** "Clear all" - removes every read alert plus anything explicitly dismissed. */
/**
 * "Clear read" has to mean the whole bell, not half of it: this person's read
 * alerts go, and so do their read entries in the shared outbox - but never the
 * outbox rows themselves, because another account may still be unread on them.
 */
export async function clearReadOutbox(db: D1Database, sub: string, all: boolean): Promise<number> {
  const res = all
    ? await db.prepare('DELETE FROM notification_reads WHERE sub = ?').bind(sub).run()
    : await db
        .prepare(
          `DELETE FROM notification_reads
           WHERE sub = ? AND notification_id IN (SELECT notification_id FROM notification_reads WHERE sub = ? AND read_at IS NOT NULL)`,
        )
        .bind(sub, sub)
        .run();
  return Number((res as any)?.meta?.changes ?? 0);
}

export async function clearAlerts(db: D1Database, sub: string, onlyRead: boolean) {
  const res = onlyRead
    ? await db.prepare('DELETE FROM alerts WHERE sub = ? AND read_at IS NOT NULL').bind(sub).run()
    : await db.prepare('DELETE FROM alerts WHERE sub = ?').bind(sub).run();
  return Number((res as any)?.meta?.changes ?? 0);
}

// ---------------- outbox read state (per person) ----------------
/** Ids of outbox rows this person has already read. */
export async function readNotificationIds(db: D1Database, sub: string): Promise<Set<string>> {
  const { results } = await db
    .prepare('SELECT notification_id FROM notification_reads WHERE sub = ? ORDER BY read_at DESC LIMIT 500')
    .bind(sub)
    .all<{ notification_id: string }>();
  return new Set((results || []).map((r) => r.notification_id));
}

export async function markNotificationsRead(db: D1Database, sub: string, ids: string[] | null) {
  const at = nowISO();
  if (!ids) {
    // "mark everything in my bell as read" - every row addressed to me.
    await db
      .prepare(
        `INSERT OR IGNORE INTO notification_reads (sub, notification_id, read_at)
         SELECT ?, id, ? FROM notifications WHERE sub = ?`,
      )
      .bind(sub, at, sub)
      .run();
    return 0;
  }
  for (const id of ids.slice(0, 200)) {
    await db
      .prepare('INSERT OR IGNORE INTO notification_reads (sub, notification_id, read_at) VALUES (?, ?, ?)')
      .bind(sub, id, at)
      .run();
  }
  return ids.length;
}

// ---------------- notifications outbox ----------------
export type NotificationRow = {
  id: string;
  at: string;
  channel: string;
  target: string | null;
  title: string | null;
  body: string | null;
  status: string;
  error: string | null;
  sub: string | null;
  order_id: string | null;
  /** The provider's id, once WhatsApp has accepted the message. */
  wa_id?: string | null;
  /** The furthest receipt the provider has sent back: sent, delivered, read. */
  wa_status?: string | null;
};

export async function queueNotification(
  db: D1Database,
  n: { id: string; channel: string; target: string | null; title: string; body: string; sub: string | null; orderId: string | null },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notifications (id, at, channel, target, title, body, status, sub, order_id)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
    )
    .bind(n.id, nowISO(), n.channel, n.target, n.title, n.body, n.sub, n.orderId)
    .run();
}

/**
 * Failed sends waiting to be tried again. Nothing is silently dropped: a message
 * that failed because a key was missing can be re-sent after the key is fixed.
 */
export async function listFailedNotifications(db: D1Database, sub: string, limit = 25): Promise<NotificationRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, at, channel, target, title, body, status, error, sub, order_id
       FROM notifications WHERE sub = ? AND status = 'failed' ORDER BY at DESC LIMIT ?`,
    )
    .bind(sub, limit)
    .all<NotificationRow>();
  return results || [];
}

export async function getNotificationStatus(db: D1Database, id: string): Promise<string | null> {
  const row = await db.prepare('SELECT status FROM notifications WHERE id = ?').bind(id).first<{ status: string }>();
  return row?.status ?? null;
}

export async function resetNotification(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE notifications SET status = 'queued', error = NULL WHERE id = ?").bind(id).run();
}

export async function finishNotification(
  db: D1Database,
  id: string,
  status: 'sent' | 'failed',
  error: string | null,
  waId?: string | null,
): Promise<void> {
  await db
    .prepare('UPDATE notifications SET status = ?, error = ?, wa_id = COALESCE(?, wa_id) WHERE id = ?')
    .bind(status, error, waId || null, id)
    .run();
}

/** A WhatsApp message moved on: the provider says sent, delivered or read. */
export async function recordWaReceipt(
  db: D1Database,
  waId: string,
  status: string,
  at: string,
  error: string | null,
): Promise<void> {
  await db
    .prepare('INSERT OR IGNORE INTO wa_receipts (wa_id, status, at, error) VALUES (?, ?, ?, ?)')
    .bind(waId, status, at, error)
    .run();
}

/** The furthest receipt for each of these message ids, in one read. */
export async function waStatuses(db: D1Database, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const { results } = await db
    .prepare(`SELECT wa_id, MAX(CASE status WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 WHEN 'sent' THEN 1 ELSE 0 END) AS rank
                FROM wa_receipts WHERE wa_id IN (${ids.map(() => '?').join(',')}) GROUP BY wa_id`)
    .bind(...ids)
    .all<{ wa_id: string; rank: number }>();
  const out: Record<string, string> = {};
  for (const r of results || []) out[r.wa_id] = r.rank >= 3 ? 'read' : r.rank >= 2 ? 'delivered' : r.rank >= 1 ? 'sent' : '';
  return out;
}

export async function listNotifications(db: D1Database, limit = 40, sub?: string): Promise<NotificationRow[]> {
  const cols = 'id, at, channel, target, title, body, status, error, sub, order_id, wa_id';
  const stmt = sub
    ? db.prepare(`SELECT ${cols} FROM notifications WHERE sub = ? ORDER BY at DESC LIMIT ?`).bind(sub, limit)
    : db.prepare(`SELECT ${cols} FROM notifications ORDER BY at DESC LIMIT ?`).bind(limit);
  const { results } = await stmt.all<NotificationRow>();
  const rows = results || [];
  // One extra read for the whole page, and only when something in it went by
  // WhatsApp: "delivered" is a fact about a phone, not about a send.
  const ids = [...new Set(rows.map((r) => r.wa_id).filter(Boolean))] as string[];
  if (ids.length) {
    try {
      const statuses = await waStatuses(db, ids);
      for (const row of rows) if (row.wa_id) row.wa_status = statuses[row.wa_id] || null;
    } catch { /* a workspace from before the receipts table: no column, no problem */ }
  }
  return rows;
}

// ---------------- workload ----------------
// Per-person picture: what is open, what is late and what they finished.
export type WorkloadRow = {
  sub: string;
  name: string;
  email: string | null;
  dept: string | null;
  role: Role;
  open: number;
  late: number;
  done: number;
};

export function workload(
  orders: EnrichedOrder[],
  users: User[],
  today: string,
  doneDays = 30,
): { rows: WorkloadRow[]; unassigned: number } {
  const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - doneDays * 86400000).toISOString().slice(0, 10);
  const acc: Record<string, { open: number; late: number; done: number }> = {};
  const bump = (sub: string) => (acc[sub] = acc[sub] || { open: 0, late: 0, done: 0 });
  let unassigned = 0;
  for (const o of orders) {
    const closed = o.live.rag === 'CLOSED'
      || ['closed', 'cancelled'].includes(String(o.status || '').trim().toLowerCase());
    for (const [stage, who] of Object.entries(o.asg || {})) {
      if (!who || !who.sub) continue;
      if ((o.a as any)[stage] || closed) continue;
      const a = bump(who.sub);
      a.open++;
      const due = o.live.plan ? (o.live.plan as any)[stage] : null;
      if (due && due < today) a.late++;
    }
    for (const [stage, v] of Object.entries(o.verif || {})) {
      if (v.sub && v.at && String(v.at) >= cutoff) bump(v.sub).done++;
    }
    if (!closed) {
      const current = ['des', 'apr', 'mat', 'pf', 'qc', 'dsp'].find((k) => !(o.a as any)[k]);
      if (current && !o.asg?.[current]?.sub) unassigned++;
    }
  }
  const rows: WorkloadRow[] = users
    .filter((u) => u.active)
    .map((u) => {
      const a = acc[u.sub] || { open: 0, late: 0, done: 0 };
      return {
        sub: u.sub,
        name: u.name || u.email || '-',
        email: u.email,
        dept: u.dept,
        role: u.role,
        open: a.open,
        late: a.late,
        done: a.done,
      };
    })
    .sort((a, b) => b.late - a.late || b.open - a.open || a.name.localeCompare(b.name));
  return { rows, unassigned };
}

// ---------------- dashboard + capacity payloads ----------------

/**
 * The numbers a plant manager actually asks for, computed from the order book
 * rather than stored: monthly throughput, the time each department really takes,
 * and who is sitting on work right now.
 */
export function analytics(orders: EnrichedOrder[], s: Settings, months = 6) {
  const today = todayISO();
  // A cancelled order is terminal, not a delivery. Do not let one with an old
  // dispatch date inflate the on-time-delivery denominator.
  const closed = orders.filter((o) => String(o.status || '').trim().toLowerCase() !== 'cancelled'
    && (o.live.rag === 'CLOSED' || o.status === 'closed'));

  // ---- monthly throughput (last N months incl. current) ----
  const now = new Date(today + 'T00:00:00Z');
  const bucket: { key: string; label: string; orders: number; mt: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    bucket.push({
      key: d.toISOString().slice(0, 7),
      label: d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }),
      orders: 0,
      mt: 0,
    });
  }
  const byKey = new Map(bucket.map((b) => [b.key, b]));
  for (const o of orders) {
    const done = o.a.pf || o.a.qc || o.a.dsp;
    if (!done) continue;
    const b = byKey.get(String(done).slice(0, 7));
    if (!b) continue;
    b.orders += 1;
    b.mt += Number(o.mt) || 0;
  }
  for (const b of bucket) b.mt = Math.round(b.mt * 10) / 10;

  // ---- stage cycle time: committed date minus the previous stage's date ----
  const STAGE_ORDER: StageKey[] = ['des', 'apr', 'mat', 'ps', 'pf', 'qc', 'dsp'];
  const cycle: { key: string; label: string; dept: string; samples: number; avg: number; worst: number; target: number }[] = [];
  for (let i = 0; i < STAGE_ORDER.length; i++) {
    const key = STAGE_ORDER[i];
    const meta = STAGE_META.find((m) => m.key === key)!;
    const prevKey = i === 0 ? null : STAGE_ORDER[i - 1];
    const durs: number[] = [];
    for (const o of orders) {
      const at = o.a[key];
      if (!at) continue;
      // measured from the previous stage when it exists, else from confirmation
      const from = prevKey ? o.a[prevKey] : o.conf_date;
      if (!from) continue;
      const d = dayDiff(validDate(from) || '', validDate(at) || '');
      if (Number.isFinite(d) && d >= 0 && d < 400) durs.push(d);
    }
    if (!durs.length) continue;
    durs.sort((a, b) => a - b);
    const avg = durs.reduce((x, y) => x + y, 0) / durs.length;
    cycle.push({
      key,
      label: meta.actual,
      dept: meta.dept,
      samples: durs.length,
      avg: Math.round(avg * 10) / 10,
      worst: durs[durs.length - 1],
      target: key === 'des' ? s.dur.des : key === 'apr' ? s.dur.apr : key === 'ps' ? s.dur.pro : 0,
    });
  }

  // ---- where the work is sitting, per department ----
  const depts = [...new Set(orders.map((o) => o.live.dept).filter(Boolean))];
  const load = depts
    .map((dept) => {
      const open = orders.filter((o) => o.live.dept === dept && o.live.rag !== 'CLOSED' && o.status === 'open');
      const late = open.filter((o) => o.live.daysOverdue > 0);
      return {
        dept,
        open: open.length,
        late: late.length,
        mt: Math.round(open.reduce((x, o) => x + (Number(o.mt) || 0), 0) * 10) / 10,
        oldest: open.reduce((m, o) => Math.max(m, o.live.daysOverdue || 0), 0),
      };
    })
    .sort((a, b) => b.open - a.open);

  // ---- delivery performance: did we make the customer's date? ----
  const decided = closed.filter((o) => o.due_date && (o.a.dsp || o.approved_at));
  const onTime = decided.filter((o) => {
    const done = validDate(String(o.a.dsp || o.approved_at).slice(0, 10));
    return done && done <= (validDate(o.due_date) || '9999-12-31');
  }).length;
  const otif = decided.length ? Math.round((onTime / decided.length) * 100) : null;

  const leadSamples = decided
    .map((o) => (o.conf_date && o.a.dsp ? dayDiff(validDate(o.conf_date) || '', validDate(o.a.dsp) || '') : NaN))
    .filter((d) => Number.isFinite(d) && d >= 0);
  const leadTime = leadSamples.length
    ? Math.round((leadSamples.reduce((x, y) => x + y, 0) / leadSamples.length) * 10) / 10
    : null;

  return {
    months: bucket,
    cycle,
    load,
    delivery: {
      otif,
      decided: decided.length,
      onTime,
      leadTime,
      // A simple forecast: open MT divided by the last three months' average
      // throughput, in months. Null when there is nothing to divide by.
      monthsOfBook: (() => {
        const openMt = orders
          .filter((o) => o.status === 'open' && o.live.rag !== 'CLOSED')
          .reduce((x, o) => x + (Number(o.mt) || 0), 0);
        const recent = bucket.slice(-3);
        const avgMt = recent.reduce((x, b) => x + b.mt, 0) / Math.max(1, recent.length);
        return avgMt > 0 ? Math.round((openMt / avgMt) * 10) / 10 : null;
      })(),
    },
  };
}

/**
 * When each order last had a human do anything to it.
 *
 * Read from the audit trail, which is already written on every act - a stage
 * done, a note added, an assignment changed. That makes "nothing has happened
 * for six days" a fact the shop already has, rather than a number somebody has
 * to remember to update. One small summary read for the whole book.
 */
export async function lastActivityByOrder(db: D1Database): Promise<Map<string, string>> {
  // One append-maintained summary row per order replaces a scan, sort or
  // correlated read of the full audit trail on each snapshot.
  const { results } = await db
    .prepare('SELECT order_id AS entity_id, at FROM order_activity')
    .all<{ entity_id: string; at: string }>();
  const out = new Map<string, string>();
  for (const r of results || []) {
    if (r.entity_id && r.at) out.set(String(r.entity_id), String(r.at));
  }
  return out;
}

export function dashboard(orders: EnrichedOrder[], weeks = 16, settings: Settings, lastTouched: Map<string, string> = new Map()) {
  const today = todayISO();
  const active = orders.filter((o) => o.live.rag !== 'CLOSED' && o.status === 'open');
  const closed = orders.filter((o) => String(o.status || '').trim().toLowerCase() !== 'cancelled'
    && (o.live.rag === 'CLOSED' || o.status === 'closed'));
  const count = (rag: string) => active.filter((o) => o.live.rag === rag).length;
  const mtActive = active.reduce((s, o) => s + (o.mt || 0), 0);
  const balance = active.reduce((s, o) => s + o.live.balanceMt, 0);

  const byStage = NUMBERED_STAGES.slice(0, 7).map((s) => {
    const list = active.filter((o) => o.live.stageNo === s.no);
    return {
      no: s.no,
      stage: s.name,
      dept: s.dept,
      head: list[0]?.live.head || '',
      count: list.length,
      mt: Math.round(list.reduce((x, o) => x + (o.mt || 0), 0) * 10) / 10,
    };
  });

  // A row of this list is a question somebody asks out loud: "kis order ka, kis
  // step par, kaun baitha hai, aur kitne din se kuch nahi hua". Every one of
  // those four is already in the snapshot - the plan says which step is the
  // current one, `asg` says whose name is on it, and the audit trail says when
  // anybody last touched the order. Naming the step is the whole point: knowing
  // "Sahyadri is late" sends somebody hunting, knowing "Sahyadri is late at
  // Production completion, and it is Ravi's, and it has been quiet four days" is
  // a phone call.
  const QUIET_DAYS = 3;
  const stepOf = (o: EnrichedOrder) => {
    const open = STAGE_META.filter((m) => m.key !== 'sal' && !(o.a as any)[m.key]);
    const step = open[0] || null;
    if (!step) return { key: '', label: o.live.stage, no: 0, dept: o.live.dept };
    return { key: step.key, label: step.label, no: step.no, dept: step.dept };
  };
  const attention = active
    .filter((o) => o.live.rag === 'RED' || o.live.daysOverdue > 0)
    .sort((a, b) => b.live.daysOverdue - a.live.daysOverdue)
    .map((o) => {
      const step = stepOf(o);
      const onStep = o.asg?.[step.key] || null;
      const plan = o.live.plan as any;
      const planned = step.key && plan ? plan[step.key] : null;
      const quiet = lastTouched.get(String(o.id)) || '';
      // dayDiff(a, b) is a minus b, so the later date goes first: today minus the
      // day of the last activity is how long it has been quiet.
      const quietDays = quiet ? Math.max(0, dayDiff(today, quiet.slice(0, 10))) : null;
      return {
        id: o.id,
        customer: o.customer,
        stage: o.live.stage,
        step: step.label,
        stepKey: step.key,
        stepNo: step.no,
        stepDept: step.dept,
        // Whose name is on the step that is holding the order up. Empty when the
        // step is unassigned, which is itself the finding.
        onStep: onStep && onStep.sub ? String(onStep.sub) : '',
        onStepName: onStep && onStep.name ? String(onStep.name) : '',
        // Nobody holding it is a different problem from somebody holding it too
        // long, and the list says which one it is.
        unassigned: !(onStep && onStep.sub),
        planned,
        quietDays,
        quietFrom: quiet ? quiet.slice(0, 10) : '',
        withWhom: o.live.head || o.live.dept,
        daysOverdue: o.live.daysOverdue,
        dueDate: o.due_date,
        forecast: o.live.forecastDispatch,
        plannedDispatch: o.live.plannedDispatch,
        bufferDays: o.live.bufferDays,
        sopFlag: o.live.sopFlag,
        mt: o.mt,
        rag: o.live.rag,
        ragLabel: o.live.ragLabel,
        // One flag the screen can sort and colour by without re-deriving it:
        // an overdue step is worse than a forecast that slipped, and both are
        // worse than a step that is merely quiet.
        tone: o.live.daysOverdue > 0 ? 'late' : (o.live.rag === 'RED' ? 'red' : 'quiet'),
        quietOlder: quietDays !== null && quietDays >= QUIET_DAYS,
      };
    })
    // The desk works the worst first, and "worst" is the order that is late by
    // the most days. A tie on days breaks by how long it has sat untouched,
    // because two orders four days late are not equally stuck.
    .sort((a, b) => b.daysOverdue - a.daysOverdue
      || (b.quietDays || 0) - (a.quietDays || 0));
  const attentionTop = attention.slice(0, 12);

  return {
    kpis: {
      active: active.length,
      closed: closed.length,
      red: count('RED'),
      amber: count('AMBER'),
      green: count('GREEN'),
      activeMt: Math.round(mtActive * 10) / 10,
      balanceMt: Math.round(balance * 10) / 10,
      sopAlerts: active.filter((o) => o.live.sopFlag).length,
      overdue: active.filter((o) => o.live.daysOverdue > 0).length,
    },
    byStage,
    attention: attentionTop,
    // What the list adds up to, so the card's head is a number and not a guess.
    attentionSummary: {
      count: attention.length,
      late: attention.filter((a) => a.tone === 'late').length,
      slipping: attention.filter((a) => a.tone === 'red').length,
      quiet: attention.filter((a) => a.quietOlder).length,
      unassigned: attention.filter((a) => a.unassigned).length,
      mt: Math.round(attention.reduce((n, a) => n + (Number(a.mt) || 0), 0) * 10) / 10,
      worstDays: attention.length ? attention[0].daysOverdue : 0,
    },
    capacity: capacityPlan(active.map((o) => ({ o, a: o.a, mt: o.mt || 0 })), settings, weeks),
  };
}

// ---------------------------------------------------------------- bill of material
/**
 * A configuration as the design floor keeps it.
 *
 * `code` is the sheet's own name - `2PX4_15`, `2PX3_10°-Without Walkway` - and it
 * is the thing a salesperson quotes by. The lines are read in one query beside
 * it rather than one per configuration: a screen that lists twenty
 * configurations must not cost twenty-one reads.
 */
export type BomConfigRow = {
  id: string;
  code: string;
  name: string | null;
  angle: number | null;
  walkway: number;
  module_wp: number | null;
  notes: string | null;
  active: number;
};

export type BomLineRow = {
  item_no: string;
  part_code: string | null;
  component: string;
  section: string | null;
  finish: string;
  length_m: number | null;
  unit_wt: number | null;
  pc_wt?: number | null;
  qty: number;
  sort: number;
};

export async function listBomConfigs(db: D1Database): Promise<BomConfigRow[]> {
  const { results } = await db
    .prepare('SELECT id, code, name, angle, walkway, module_wp, notes, active FROM bom_configs ORDER BY code')
    .all<BomConfigRow>();
  return results || [];
}

export async function listBomLines(db: D1Database): Promise<Record<string, BomLineRow[]>> {
  const { results } = await db
    .prepare(`SELECT config_id, item_no, part_code, component, section, finish,
                     length_m, unit_wt, qty, sort
              FROM bom_config_lines ORDER BY config_id, sort, item_no`)
    .all<BomLineRow & { config_id: string }>();
  const out: Record<string, BomLineRow[]> = {};
  for (const row of results || []) {
    const { config_id, ...line } = row;
    (out[config_id] = out[config_id] || []).push(line as BomLineRow);
  }
  return out;
}

/**
 * Write a configuration and its lines in one batch.
 *
 * The lines are replaced, not merged: a configuration is a sheet, and a sheet
 * that lost row 7 is a different sheet. Replacing is the only statement that
 * cannot leave yesterday's row 7 beside today's row 8.
 */
export async function saveBomConfig(
  db: D1Database,
  cfg: { id: string; code: string; name?: string | null; angle?: number | null; walkway?: number | null; module_wp?: number | null; notes?: string | null },
  lines: BomLineRow[],
  by: string,
): Promise<void> {
  const now = new Date().toISOString();
  const statements = [
    db.prepare(
      `INSERT INTO bom_configs (id, code, name, angle, walkway, module_wp, notes, active, created_at, created_by, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code, name = excluded.name, angle = excluded.angle,
         walkway = excluded.walkway, module_wp = excluded.module_wp, notes = excluded.notes,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).bind(
      cfg.id, cfg.code, cfg.name || null, cfg.angle ?? null, cfg.walkway ? 1 : 0,
      cfg.module_wp ?? null, cfg.notes || null, now, by, now, by,
    ),
    db.prepare('DELETE FROM bom_config_lines WHERE config_id = ?').bind(cfg.id),
  ];
  lines.forEach((line, i) => {
    statements.push(
      db.prepare(
        `INSERT INTO bom_config_lines
           (config_id, item_no, part_code, component, section, finish, length_m, unit_wt, qty, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        cfg.id, String(line.item_no), line.part_code || null, String(line.component),
        line.section || null, line.finish || 'HDG', line.length_m ?? null,
        line.unit_wt ?? null, Number(line.qty) || 0, i,
      ),
    );
  });
  await db.batch(statements);
}

/** The sheet an order was actually sold on, kept as a copy. */
export async function listOrderBom(db: D1Database): Promise<Record<string, BomLineRow[]>> {
  const { results } = await db
    .prepare(`SELECT order_id, item_no, part_code, component, section, finish,
                     length_m, unit_wt, qty, sort
              FROM order_bom ORDER BY order_id, sort, item_no`)
    .all<BomLineRow & { order_id: string }>();
  const out: Record<string, BomLineRow[]> = {};
  for (const row of results || []) {
    const { order_id, ...line } = row;
    (out[order_id] = out[order_id] || []).push(line as BomLineRow);
  }
  return out;
}

/** One order's sheet, for order drawers and balance checks. */
export async function orderBomOf(db: D1Database, orderId: string): Promise<BomLineRow[]> {
  const { results } = await db
    .prepare(`SELECT item_no, part_code, component, section, finish, length_m, unit_wt, qty, sort
              FROM order_bom WHERE order_id = ? ORDER BY sort, item_no`)
    .bind(orderId)
    .all<BomLineRow>();
  return results || [];
}

/**
 * Copy a configuration onto an order.
 *
 * A copy on purpose. A configuration edited next month must not rewrite an order
 * that was priced and dispatched against last month's sheet - the order has to
 * be able to answer "which sheet was I built from" a year later.
 */
export async function applyBomConfig(
  db: D1Database,
  orderId: string,
  lines: BomLineRow[],
  configCode: string | null,
  by: string,
): Promise<void> {
  const now = new Date().toISOString();
  const statements = [db.prepare('DELETE FROM order_bom WHERE order_id = ?').bind(orderId)];
  lines.forEach((line, i) => {
    statements.push(
      db.prepare(
        `INSERT INTO order_bom
           (order_id, item_no, part_code, component, section, finish, length_m, unit_wt, qty, sort, config_code, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        orderId, String(line.item_no), line.part_code || null, String(line.component),
        line.section || null, line.finish || 'HDG', line.length_m ?? null,
        line.unit_wt ?? null, Number(line.qty) || 0, i, configCode, now, by,
      ),
    );
  });
  await db.batch(statements);
}

export async function clearOrderBom(db: D1Database, orderId: string): Promise<void> {
  await db.prepare('DELETE FROM order_bom WHERE order_id = ?').bind(orderId).run();
}

// ---------------------------------------------------------------- the paper before the order
export type QuoteRow = {
  id: string;
  no: string;
  customer: string;
  project: string | null;
  structure_type: string | null;
  kwp: number | null;
  mt: number | null;
  tables: number | null;
  ohp_pct: number | null;
  gst_pct: number | null;
  basic: number | null;
  taxable: number | null;
  total: number | null;
  status: string;
  sent_on: string | null;
  valid_days: number | null;
  po_no: string | null;
  po_date: string | null;
  po_value: number | null;
  order_id: string | null;
  notes: string | null;
  created_at: string;
  created_by: string | null;
};

export type QuoteLineRow = {
  quote_id: string;
  line_no: number;
  description: string;
  hsn: string | null;
  qty: number;
  unit: string | null;
  rate: number;
  remark: string | null;
};

const numOr = (v: any, d: number | null = null) => {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/** The list, newest first - the shape the quotes page draws. */
export async function listQuotes(db: D1Database): Promise<QuoteRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM quotes ORDER BY created_at DESC, id DESC')
    .all<QuoteRow>();
  return (results || []).map((r) => ({
    ...r,
    kwp: numOr(r.kwp), mt: numOr(r.mt),
    tables: numOr(r.tables, 1) || 1,
    ohp_pct: numOr(r.ohp_pct, 0) || 0,
    gst_pct: numOr(r.gst_pct, 18) ?? 18,
    basic: numOr(r.basic), taxable: numOr(r.taxable), total: numOr(r.total),
    valid_days: numOr(r.valid_days),
    po_value: numOr(r.po_value),
  }));
}

export async function getQuote(db: D1Database, id: string): Promise<{ quote: QuoteRow; lines: QuoteLineRow[] } | null> {
  const all = await listQuotes(db);
  const quote = all.find((q) => String(q.id) === String(id));
  if (!quote) return null;
  return { quote, lines: await quoteLinesOf(db, id) };
}

export async function quoteLinesOf(db: D1Database, quoteId: string): Promise<QuoteLineRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM quote_lines WHERE quote_id = ? ORDER BY line_no')
    .bind(quoteId)
    .all<QuoteLineRow>();
  return (results || []).map((r) => ({
    ...r,
    qty: Number(r.qty) || 0,
    rate: Number(r.rate) || 0,
  }));
}

/** Every quote's lines, for the list screen - one query, not one per row. */
export async function allQuoteLines(db: D1Database): Promise<Record<string, QuoteLineRow[]>> {
  const { results } = await db.prepare('SELECT * FROM quote_lines ORDER BY quote_id, line_no').all<QuoteLineRow>();
  const by: Record<string, QuoteLineRow[]> = {};
  for (const r of results || []) {
    const row = { ...r, qty: Number(r.qty) || 0, rate: Number(r.rate) || 0 };
    (by[row.quote_id] || (by[row.quote_id] = [])).push(row);
  }
  return by;
}

/**
 * Create or update a quotation.
 *
 * Totals are recomputed here from the lines rather than trusted from the caller:
 * the screen sends what the person typed, and the number on the paper has to be
 * the number the engine derives. A quote whose stored total says something its
 * lines do not is a quote that will be argued about.
 */
export async function saveQuote(
  db: D1Database,
  input: Record<string, any>,
  lines: Array<Record<string, any>>,
  by: string,
): Promise<{ id: string; no: string; total: number } | null> {
  const customer = String(input.customer || '').trim();
  if (!customer) return null;

  const clean = (lines || [])
    .map((l, i) => ({
      line_no: i + 1,
      description: String(l.description || '').trim(),
      hsn: l.hsn ? String(l.hsn).trim().slice(0, 20) : null,
      qty: Math.max(0, Number(l.qty) || 0),
      unit: l.unit ? String(l.unit).trim().slice(0, 12) : null,
      rate: Math.max(0, Math.round((Number(l.rate) || 0) * 100) / 100),
      remark: l.remark ? String(l.remark).trim().slice(0, 200) : null,
    }))
    // A line with neither words nor money is a blank row on the sheet, not a line.
    .filter((l) => l.description || l.rate > 0);

  const ohpPct = Math.min(100, Math.max(0, Number(input.ohp_pct) || 0));
  const gstPct = input.gst_pct === null || input.gst_pct === undefined || input.gst_pct === ''
    ? 18 : Math.min(50, Math.max(0, Number(input.gst_pct) || 0));
  const totals = quoteTotals(clean as any, { ohpPct, gstPct });

  const id = input.id ? String(input.id) : `Q-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const existing = await getQuote(db, id);
  const no = existing ? existing.quote.no : quoteNo(nextQuoteSeq(await listQuotes(db)));
  const at = nowISO();

  const cols: Record<string, any> = {
    customer,
    project: input.project ? String(input.project).trim() : null,
    structure_type: input.structure_type ? String(input.structure_type).trim() : null,
    kwp: numOr(input.kwp),
    mt: numOr(input.mt),
    tables: Math.max(1, Number(input.tables) || 1),
    ohp_pct: ohpPct,
    gst_pct: gstPct,
    basic: totals.basic,
    taxable: totals.taxable,
    total: totals.total,
    // `converted` is set by the handoff and never by this route: a quote that
    // says it became an order when no order exists is a lie the screen tells.
    status: ['draft', 'sent', 'accepted', 'po_received', 'lost'].includes(String(input.status))
      ? String(input.status) : (existing ? existing.quote.status : 'draft'),
    sent_on: validDate(String(input.sent_on || '')) || (existing ? existing.quote.sent_on : null),
    valid_days: Math.max(0, Math.min(365, Number(input.valid_days) || 0)) || null,
    po_no: input.po_no ? String(input.po_no).trim().slice(0, 60) : null,
    po_date: validDate(String(input.po_date || '')) || null,
    po_value: input.po_value === null || input.po_value === undefined || input.po_value === ''
      ? null : Math.max(0, Math.round((Number(input.po_value) || 0) * 100) / 100),
    notes: input.notes ? String(input.notes).slice(0, 2000) : null,
  };

  if (existing) {
    const keys = Object.keys(cols);
    await db.prepare(
      `UPDATE quotes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`,
    ).bind(...keys.map((k) => cols[k]), at, by, id).run();
    await db.prepare('DELETE FROM quote_lines WHERE quote_id = ?').bind(id).run();
  } else {
    const keys = Object.keys(cols);
    await db.prepare(
      `INSERT INTO quotes (id, no, ${keys.join(', ')}, created_at, created_by)
       VALUES (?, ?, ${keys.map(() => '?').join(', ')}, ?, ?)`,
    ).bind(id, no, ...keys.map((k) => cols[k]), at, by).run();
  }

  if (clean.length) {
    await db.batch(clean.map((l) => db.prepare(
      `INSERT INTO quote_lines (quote_id, line_no, description, hsn, qty, unit, rate, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, l.line_no, l.description, l.hsn, l.qty, l.unit, l.rate, l.remark)));
  }
  return { id, no, total: totals.total };
}

export async function setQuoteStatus(db: D1Database, id: string, status: string, by: string): Promise<boolean> {
  const res = await db.prepare('UPDATE quotes SET status = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    .bind(status, nowISO(), by, id).run();
  return !!(res.meta && Number(res.meta.changes) > 0);
}

/** Record that this quote has become that order. One way only. */
export async function markQuoteConverted(db: D1Database, id: string, orderId: string, by: string): Promise<void> {
  await db.prepare("UPDATE quotes SET status = 'converted', order_id = ?, updated_at = ?, updated_by = ? WHERE id = ?")
    .bind(orderId, nowISO(), by, id).run();
}

export async function deleteQuote(db: D1Database, id: string): Promise<boolean> {
  await db.batch([
    db.prepare('DELETE FROM quote_lines WHERE quote_id = ?').bind(id),
    db.prepare('DELETE FROM quotes WHERE id = ?').bind(id),
  ]);
  return true;
}

// ---------------------------------------------------------------- when the money comes in
export type PaymentRow = {
  id: string;
  order_id: string;
  kind: string;
  amount: number;
  paid_on: string | null;
  ref: string | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
};

/**
 * Every payment, keyed by order.
 *
 * The whole table, not a window: a shop receives a few hundred payments a year,
 * every one of them is small, and the card has to show the list against the
 * milestones it settles. A per-order query would be a round trip per drawer.
 */
export async function listPayments(db: D1Database): Promise<Record<string, PaymentRow[]>> {
  const { results } = await db
    .prepare(
      `SELECT id, order_id, kind, amount, paid_on, ref, note, created_at, created_by
         FROM payments ORDER BY paid_on IS NULL, paid_on, created_at`,
    )
    .all<PaymentRow>();
  const by: Record<string, PaymentRow[]> = {};
  for (const r of results || []) {
    const row = { ...r, amount: Number(r.amount) || 0 };
    (by[row.order_id] || (by[row.order_id] = [])).push(row);
  }
  return by;
}

export async function paymentsOf(db: D1Database, orderId: string): Promise<PaymentRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, order_id, kind, amount, paid_on, ref, note, created_at, created_by
         FROM payments WHERE order_id = ? ORDER BY paid_on IS NULL, paid_on, created_at`,
    )
    .bind(orderId)
    .all<PaymentRow>();
  return (results || []).map((r) => ({ ...r, amount: Number(r.amount) || 0 }));
}

/**
 * Add one payment.
 *
 * An amount that is not a positive number is refused here rather than stored: a
 * zero-rupee receipt is not a record of anything, and a negative one would pay a
 * customer back by accident.
 */
export async function addPayment(
  db: D1Database,
  orderId: string,
  body: Record<string, any>,
  by: string,
): Promise<string | null> {
  const amount = Math.round((Number(body.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return null;
  const kind = ['advance', 'before_dispatch', 'after_delivery'].includes(String(body.kind))
    ? String(body.kind)
    : 'advance';
  const id = `PAY-${orderId.replace(/[^A-Za-z0-9]/g, '').slice(-6)}-${Date.now().toString(36)}`;
  await db
    .prepare(
      `INSERT INTO payments (id, order_id, kind, amount, paid_on, ref, note, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id, orderId, kind, amount,
      validDate(String(body.paid_on || '')) || todayISO(),
      body.ref ? String(body.ref).slice(0, 120) : null,
      body.note ? String(body.note).slice(0, 500) : null,
      nowISO(), by,
    )
    .run();
  return id;
}

/** Take a payment back - filed twice, or filed against the wrong customer. */
export async function deletePayment(db: D1Database, orderId: string, id: string): Promise<boolean> {
  const res = await db.prepare('DELETE FROM payments WHERE id = ? AND order_id = ?').bind(id, orderId).run();
  return !!(res.meta && Number(res.meta.changes) > 0);
}

// ---------------------------------------------------------------- what left on the lorry
export type ShipLineRow = {
  line_no: number;
  part_code: string | null;
  component: string;
  section: string | null;
  finish: string | null;
  length_m: number | null;
  qty: number;
  unit: string;
  remark: string | null;
};

/** Every dispatch line in the workspace, grouped by dispatch. One query. */
export async function listDispatchLines(db: D1Database): Promise<Record<string, ShipLineRow[]>> {
  const { results } = await db
    .prepare(`SELECT dispatch_id, line_no, part_code, component, section, finish,
                     length_m, qty, unit, remark
              FROM dispatch_lines ORDER BY dispatch_id, line_no`)
    .all<ShipLineRow & { dispatch_id: string }>();
  const out: Record<string, ShipLineRow[]> = {};
  for (const row of results || []) {
    const { dispatch_id, ...line } = row;
    (out[dispatch_id] = out[dispatch_id] || []).push(line as ShipLineRow);
  }
  return out;
}

/**
 * Write what a lorry carried.
 *
 * Replaced, not merged: a challan is a list, and a list that lost row 4 is a
 * different list. Replacing is the only statement that cannot leave yesterday's
 * row 4 beside today's row 5.
 */
export async function saveDispatchLines(db: D1Database, dispatchId: string, lines: ShipLineRow[]): Promise<void> {
  const statements = [db.prepare('DELETE FROM dispatch_lines WHERE dispatch_id = ?').bind(dispatchId)];
  lines.forEach((line, i) => {
    statements.push(
      db.prepare(
        `INSERT INTO dispatch_lines
           (dispatch_id, line_no, part_code, component, section, finish, length_m, qty, unit, remark)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        dispatchId, i + 1, line.part_code || null, String(line.component || 'Part'),
        line.section || null, line.finish || null, line.length_m ?? null,
        Number(line.qty) || 0, line.unit || 'Nos', line.remark || null,
      ),
    );
  });
  await db.batch(statements);
}

/** One dispatch's lines, for the challan that is about to be built. */
export async function dispatchLinesOf(db: D1Database, dispatchId: string): Promise<ShipLineRow[]> {
  const { results } = await db
    .prepare(`SELECT line_no, part_code, component, section, finish, length_m, qty, unit, remark
              FROM dispatch_lines WHERE dispatch_id = ? ORDER BY line_no`)
    .bind(dispatchId)
    .all<ShipLineRow>();
  return results || [];
}

/** Proof of delivery: who signed, when, and what they said. */
export async function setPod(
  db: D1Database,
  dispatchId: string,
  pod: { pod_no?: string | null; pod_date?: string | null; pod_by?: string | null; pod_note?: string | null },
): Promise<void> {
  await db
    .prepare('UPDATE dispatches SET pod_no = ?, pod_date = ?, pod_by = ?, pod_note = ?, updated_at = ? WHERE id = ?')
    .bind(pod.pod_no ?? null, pod.pod_date ?? null, pod.pod_by ?? null, pod.pod_note ?? null,
      new Date().toISOString(), dispatchId)
    .run();
}

/* ------------------------------------------------------------------ *
 * The work that leaves the gate.
 * ------------------------------------------------------------------ */

export interface OutsideJobRow {
  id: string;
  no: string;
  order_id: string;
  vendor: string;
  process: string;
  basis: string;
  rate: number;
  gst_pct: number | null;
  sent_kg: number | null;
  back_kg: number | null;
  sent_nos: number | null;
  back_nos: number | null;
  kwp: number | null;
  challan_no: string | null;
  sent_on: string | null;
  back_on: string | null;
  bill_no: string | null;
  bill_date: string | null;
  bill_amount: number | null;
  status: string;
  notes: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

const OUTSIDE_COLS = [
  'order_id', 'vendor', 'process', 'basis', 'rate', 'gst_pct',
  'sent_kg', 'back_kg', 'sent_nos', 'back_nos', 'kwp',
  'challan_no', 'sent_on', 'back_on', 'bill_no', 'bill_date', 'bill_amount',
  'status', 'notes',
];

/** Every job, newest first. Small enough to carry whole, unlike quotes. */
export async function listOutsideJobs(db: D1Database, orderId?: string): Promise<OutsideJobRow[]> {
  const stmt = orderId
    ? db.prepare('SELECT * FROM outside_jobs WHERE order_id = ? ORDER BY created_at DESC').bind(orderId)
    : db.prepare('SELECT * FROM outside_jobs ORDER BY created_at DESC');
  const res = await stmt.all<OutsideJobRow>();
  return (res.results || []) as OutsideJobRow[];
}

export async function getOutsideJob(db: D1Database, id: string): Promise<OutsideJobRow | null> {
  const row = await db.prepare('SELECT * FROM outside_jobs WHERE id = ?').bind(id).first<OutsideJobRow>();
  return row || null;
}

/**
 * Write a job.
 *
 * `no` is assigned once and never again, because it is the number the vendor
 * writes on their own gate register. The stored `status` is what somebody last
 * pressed; the screen reads the truth from `outsideState()`, which trusts the
 * weights over the button.
 */
export async function saveOutsideJob(
  db: D1Database,
  input: Record<string, any>,
  by: string,
): Promise<{ id: string; no: string } | null> {
  const orderId = String(input.order_id || '').trim();
  const vendor = String(input.vendor || '').trim();
  const process = String(input.process || '').trim();
  if (!orderId || !vendor || !process) return null;

  const num = (v: any, min = 0) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(min, Math.round(n * 1000) / 1000);
  };
  const money = (v: any) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : null;
  };
  const basis = ['kg', 'kwp', 'nos'].includes(String(input.basis)) ? String(input.basis) : 'kg';

  const id = input.id ? String(input.id) : `J-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const existing = await getOutsideJob(db, id);
  const no = existing ? existing.no : outsideNo(nextOutsideSeq(await listOutsideJobs(db)));
  const at = nowISO();

  const cols: Record<string, any> = {
    order_id: orderId,
    vendor: vendor.slice(0, 120),
    process: process.slice(0, 80),
    basis,
    rate: money(input.rate) ?? 0,
    gst_pct: input.gst_pct === null || input.gst_pct === undefined || input.gst_pct === ''
      ? 18 : Math.min(100, Math.max(0, Number(input.gst_pct) || 0)),
    sent_kg: num(input.sent_kg),
    back_kg: num(input.back_kg),
    sent_nos: num(input.sent_nos),
    back_nos: num(input.back_nos),
    kwp: num(input.kwp),
    challan_no: input.challan_no ? String(input.challan_no).trim().slice(0, 60) : null,
    sent_on: validDate(String(input.sent_on || '')) || null,
    back_on: validDate(String(input.back_on || '')) || null,
    bill_no: input.bill_no ? String(input.bill_no).trim().slice(0, 60) : null,
    bill_date: validDate(String(input.bill_date || '')) || null,
    bill_amount: money(input.bill_amount),
    status: ['draft', 'out', 'back', 'billed', 'closed'].includes(String(input.status))
      ? String(input.status) : (existing ? existing.status : 'draft'),
    notes: input.notes ? String(input.notes).slice(0, 2000) : null,
  };

  if (existing) {
    const keys = OUTSIDE_COLS;
    await db.prepare(
      `UPDATE outside_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`,
    ).bind(...keys.map((k) => cols[k]), at, by, id).run();
  } else {
    const keys = OUTSIDE_COLS;
    await db.prepare(
      `INSERT INTO outside_jobs (id, no, ${keys.join(', ')}, created_at, created_by)
       VALUES (?, ?, ${keys.map(() => '?').join(', ')}, ?, ?)`,
    ).bind(id, no, ...keys.map((k) => cols[k]), at, by).run();
  }
  return { id, no };
}

export async function setOutsideStatus(db: D1Database, id: string, status: string, by: string): Promise<boolean> {
  const res = await db.prepare('UPDATE outside_jobs SET status = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    .bind(status, nowISO(), by, id).run();
  return !!(res.meta && Number(res.meta.changes) > 0);
}

export async function deleteOutsideJob(db: D1Database, id: string): Promise<boolean> {
  await db.prepare('DELETE FROM outside_jobs WHERE id = ?').bind(id).run();
  return true;
}

// ------------------------------------------------------------------- leads
/**
 * The sales desk's own table: the enquiry, before there is a customer.
 *
 * Every other list in this file is keyed to an order or a customer that already
 * exists. This one is not, and that is the point - see `sales.ts` for why. Two
 * rules are enforced here rather than in the route, because they are truths
 * about the data and not about one screen:
 *
 *  1. A lead number is minted once and never reused. Two reps quoting "LD-014"
 *     for two different enquiries is a phone call that starts with an argument.
 *  2. A stage move writes a `lead_touches` row in the same breath as the update.
 *     A history that has to be kept in step by hand is a history that is wrong
 *     within a month.
 */
export type LeadRow = {
  id: string;
  no: string;
  prospect: string;
  customer_id: string | null;
  project: string | null;
  site: string | null;
  stage: string;
  source: string | null;
  owner_sub: string | null;
  owner_name: string | null;
  phone: string | null;
  email: string | null;
  contact: string | null;
  kwp: number | null;
  value: number | null;
  quote_id: string | null;
  order_id: string | null;
  follow_up_on: string | null;
  last_touch_at: string | null;
  lost_reason: string | null;
  lost_note: string | null;
  notes: string | null;
  response_days: number | null;
  closed_at: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
  rev: number;
  follow_up_time: string | null;
  rate_kw: number | null;
  rate_kg: number | null;
  enquiry_on: string | null;
  prev_lead_id: string | null;
  client_key: string | null;
};

const LEAD_COLS = [
  'prospect', 'customer_id', 'project', 'site', 'stage', 'source',
  'owner_sub', 'owner_name', 'phone', 'email', 'contact',
  // Who referred it, when that is not the owner. The chain from "whose enquiry"
  // to "whose order" runs through this column.
  'from_sub',
  'kwp', 'value', 'quote_id', 'order_id',
  'follow_up_on', 'last_touch_at', 'lost_reason', 'lost_note', 'notes',
  'response_days', 'closed_at',
  // Where it arrived from, the sender's own id for it, and when it last came in.
  // Written by the intake route; a lead typed by hand leaves them null.
  'channel', 'external_id', 'last_inbound_at',
  'whatsapp', 'city', 'campaign', 'segment', 'priority', 'monthly_bill', 'follow_up_time',
  'structure_type', 'mt', 'coating',
  'rate_kw', 'rate_kg', 'enquiry_on', 'prev_lead_id', 'client_key',
];

/** Old words read as today's: a retired stage, and Hot / Warm / Cold. */
const readLead = (row: LeadRow): LeadRow => ({
  ...row, stage: leadStageOf(row.stage) || 'new', priority: leadPriorityOf((row as any).priority),
} as LeadRow);

/**
 * Every lead, newest enquiry first.
 *
 * Deliberately whole rather than paged. A shop has hundreds of enquiries a year
 * and the board is a list somebody reads down; the day it is thousands this
 * wants a filter, not a page size. The order is the one that matters at 9am: by
 * the date the next call is due, with the undated ones inside that, because a
 * lead with no date is the one that gets forgotten.
 */
export async function listLeads(db: D1Database, opts?: { stage?: string; owner?: string }): Promise<LeadRow[]> {
  let sql = 'SELECT * FROM leads';
  const binds: any[] = [];
  const where: string[] = [];
  if (opts && opts.stage) {
    // Rows still carrying the retired stage belong to the one that replaced it.
    where.push(opts.stage === 'contacted' ? "stage IN (?, 'measured')" : 'stage = ?');
    binds.push(opts.stage);
  }
  if (opts && opts.owner) { where.push('owner_sub = ?'); binds.push(opts.owner); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY created_at DESC';
  const stmt = binds.length ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  const res = await stmt.all<LeadRow>();
  return ((res.results || []) as LeadRow[]).map(readLead);
}

export async function getLead(db: D1Database, id: string): Promise<LeadRow | null> {
  const row = await db.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first<LeadRow>();
  return row ? readLead(row) : null;
}

/** One row per time somebody touched the lead, oldest first - it is read as a story. */
export async function listLeadTouches(db: D1Database, leadId: string): Promise<Array<{
  id: string; lead_id: string; at: string; kind: string;
  stage: string | null; note: string | null; by_sub: string | null;
  by_name: string | null; next_on: string | null;
}>> {
  const res = await db.prepare('SELECT * FROM lead_touches WHERE lead_id = ? ORDER BY at ASC')
    .bind(leadId).all();
  return (res.results || []) as any[];
}

/** One line of history, written in the same act as the change it describes. */
export type LeadTouchInput = {
  kind: string; stage?: string | null; note?: string | null; nextOn?: string | null;
  bySub?: string | null; byName?: string | null;
};

export type LeadSave =
  | { ok: true; id: string; no: string; created: boolean; changed: string[] }
  | { ok: false; why: 'no_name' | 'missing' | 'stale' | 'order_taken'; lead?: LeadRow | null };

/** Values as they are stored: trimmed, bounded, and null instead of an empty string. */
function leadValues(input: Record<string, any>): Record<string, any> {
  const text = (max: number) => (v: any) => {
    const t = v === null || v === undefined ? '' : String(v).trim();
    return t ? t.slice(0, max) : null;
  };
  const num = (v: any) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : null;
  };
  const date = (v: any) => {
    const d = String(v || '').slice(0, 10);
    return validDate(d) ? d : null;
  };
  const SHAPE: Record<string, (v: any) => any> = {
    prospect: text(160), customer_id: text(80), project: text(200), site: text(240),
    stage: text(20), source: text(40), owner_sub: text(80), owner_name: text(120), from_sub: text(80),
    phone: text(40), email: text(160), contact: text(120), kwp: num, value: num,
    quote_id: text(80), order_id: text(80), follow_up_on: date, last_touch_at: date,
    lost_reason: text(40), lost_note: text(1000), notes: text(4000), response_days: num, closed_at: date,
    channel: text(24), external_id: text(160), last_inbound_at: text(30),
    whatsapp: text(40), city: text(160), campaign: text(160), segment: text(80),
    priority: (v) => leadPriorityOf(text(40)(v)), monthly_bill: num, follow_up_time: text(5),
    structure_type: text(80), mt: num, coating: text(40),
    rate_kw: num, rate_kg: num, enquiry_on: date, prev_lead_id: text(80), client_key: text(200),
  };
  const out: Record<string, any> = {};
  for (const k of LEAD_COLS) if (input[k] !== undefined) out[k] = SHAPE[k](input[k]);
  return out;
}

const newLeadId = (head: string) => `${head}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function touchBinds(leadId: string, t: LeadTouchInput, at: string) {
  return [newLeadId('LT'), leadId, at, t.kind, t.stage || null,
    t.note ? String(t.note).slice(0, 2000) : null, t.bySub || null, t.byName || null,
    t.nextOn ? String(t.nextOn).slice(0, 10) : null];
}
const TOUCH_INTO = 'INSERT INTO lead_touches (id, lead_id, at, kind, stage, note, by_sub, by_name, next_on)';

/**
 * Add an enquiry.
 *
 * The number, the row and its first line of history are one batch, which D1 runs
 * as one transaction. The number comes from a counter that only goes up, taken
 * inside that transaction, so two people saving together cannot be given the same
 * one and a deleted enquiry's number is never given to somebody else.
 */
export async function createLead(
  db: D1Database, input: Record<string, any>, by: string, touch?: LeadTouchInput,
): Promise<LeadSave> {
  const cols = leadValues(input);
  if (!cols.prospect) return { ok: false, why: 'no_name' };
  if (!cols.stage) cols.stage = 'new';
  const at = nowISO();
  if (cols.stage === 'won' || cols.stage === 'lost' || cols.stage === 'closed') cols.closed_at = cols.closed_at || at.slice(0, 10);
  const id = newLeadId('L');
  const key = cols.client_key || null;
  const free = '(?1 IS NULL OR NOT EXISTS (SELECT 1 FROM leads WHERE client_key = ?1))';
  const keys = Object.keys(cols);
  await db.batch([
    db.prepare(
      `INSERT INTO lead_numbers (id, n)
       SELECT 1, 1 + COALESCE((SELECT MAX(CAST(substr(no, 4) AS INTEGER)) FROM leads WHERE no LIKE 'LD-%'), 0) WHERE ${free}
       ON CONFLICT(id) DO UPDATE SET n = MAX(lead_numbers.n + 1, excluded.n)`,
    ).bind(key),
    db.prepare(
      `INSERT INTO leads (id, no, ${keys.join(', ')}, created_at, created_by)
       SELECT ?2, (SELECT printf('LD-%03d', n) FROM lead_numbers WHERE id = 1), ${keys.map((_, i) => `?${i + 5}`).join(', ')}, ?3, ?4 WHERE ${free}`,
    ).bind(key, id, at, by, ...keys.map((k) => cols[k])),
    ...(touch ? [db.prepare(
      `${TOUCH_INTO} SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM leads WHERE id = ?)`,
    ).bind(...touchBinds(id, touch, at), id)] : []),
  ]);
  const made = await db.prepare('SELECT id, no FROM leads WHERE id = ?').bind(id).first<{ id: string; no: string }>();
  if (made) return { ok: true, id: made.id, no: made.no, created: true, changed: keys };
  const first = await db.prepare('SELECT id, no FROM leads WHERE client_key = ?').bind(key).first<{ id: string; no: string }>();
  return first ? { ok: true, id: first.id, no: first.no, created: false, changed: [] } : { ok: false, why: 'missing' };
}

/**
 * Change an enquiry: only the fields that differ, only if nobody else got there first.
 *
 * `patch` is handed the row as it is now and says what should change. `rev` is the
 * version the person was looking at; when it is given and the row has moved on the
 * answer is `stale` and nothing is written. Without it the change is applied to
 * whatever is there now, and tried again if somebody writes in between.
 *
 * The history line goes in the same batch and is guarded by the same version, and
 * it is written first: both statements then see the same row, so there is never a
 * line for a change that did not happen, or a change without its line.
 */
export async function updateLead(
  db: D1Database, id: string, by: string,
  patch: (now: LeadRow) => { set: Record<string, any>; touch?: LeadTouchInput | null },
  opts: { rev?: number | null } = {},
): Promise<LeadSave> {
  for (let tries = 0; tries < 6; tries += 1) {
    const now = await getLead(db, id);
    if (!now) return { ok: false, why: 'missing' };
    if (opts.rev && Number(opts.rev) !== Number(now.rev)) return { ok: false, why: 'stale', lead: now };
    const { set, touch } = patch(now);
    const cols = leadValues(set);
    if (cols.prospect === null) return { ok: false, why: 'no_name' };
    const changed = Object.keys(cols).filter((k) => (cols[k] ?? null) !== ((now as any)[k] ?? null));
    if (!changed.length && !touch) return { ok: true, id, no: now.no, created: false, changed };
    const at = nowISO();
    // A logged call is not a change anybody can overwrite, so it does not make an
    // open form stale.
    const bump = changed.some((k) => k !== 'last_touch_at' && k !== 'last_inbound_at') ? 1 : 0;
    const order = changed.includes('order_id') && cols.order_id ? cols.order_id : null;
    const guard = `id = ? AND rev = ?${order ? ' AND NOT EXISTS (SELECT 1 FROM leads AS o WHERE o.order_id = ? AND o.id <> ?)' : ''}`;
    const guardBinds = [id, now.rev, ...(order ? [order, id] : [])];
    const write = db.prepare(
      `UPDATE leads SET ${[...changed.map((k) => `${k} = ?`), `rev = rev + ${bump}`, 'updated_at = ?', 'updated_by = ?'].join(', ')} WHERE ${guard}`,
    ).bind(...changed.map((k) => cols[k]), at, by, ...guardBinds);
    const res = await db.batch([
      ...(touch ? [db.prepare(`${TOUCH_INTO} SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM leads WHERE ${guard})`)
        .bind(...touchBinds(id, touch, at), ...guardBinds)] : []),
      write,
    ]);
    if (Number(res[res.length - 1]?.meta?.changes) > 0) return { ok: true, id, no: now.no, created: false, changed };
    if (order) {
      const taken = await db.prepare('SELECT 1 AS x FROM leads WHERE order_id = ? AND id <> ?').bind(order, id).first();
      if (taken) return { ok: false, why: 'order_taken' };
    }
    if (opts.rev) return { ok: false, why: 'stale', lead: await getLead(db, id) };
  }
  return { ok: false, why: 'stale', lead: await getLead(db, id) };
}

// ------------------------------------------------------------------ connections

export type ConnectionRow = {
  key: string;
  enabled: number;
  label: string | null;
  secret: string | null;
  config: string | null;
  last_at: string | null;
  last_note: string | null;
  last_ok: number | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
};

export async function listConnections(db: D1Database): Promise<ConnectionRow[]> {
  const res = await db.prepare('SELECT * FROM sales_connections').all<ConnectionRow>();
  return (res.results || []) as ConnectionRow[];
}

export async function getConnection(db: D1Database, key: string): Promise<ConnectionRow | null> {
  const row = await db.prepare('SELECT * FROM sales_connections WHERE key = ?').bind(key).first<ConnectionRow>();
  return row || null;
}

/**
 * Save a channel. A key that is not in the registry is refused by the route, not
 * here - this only writes what it is handed.
 *
 * An empty `secret` from the form means "keep the one you have", because the
 * screen never sends the secret back to the browser: the field is blank on
 * purpose and blanking a working hook by saving the page would be a real bug.
 */
export async function saveConnection(
  db: D1Database,
  key: string,
  patch: { enabled?: boolean; label?: string | null; secret?: string | null; config?: string | null },
  by: string,
): Promise<void> {
  const now = nowISO();
  const before = await getConnection(db, key);
  const enabled = patch.enabled === undefined ? (before ? before.enabled : 0) : (patch.enabled ? 1 : 0);
  const secret = patch.secret === undefined ? (before ? before.secret : null) : patch.secret;
  const label = patch.label === undefined ? (before ? before.label : null) : patch.label;
  const config = patch.config === undefined ? (before ? before.config : null) : patch.config;
  if (before) {
    await db.prepare(
      'UPDATE sales_connections SET enabled = ?, label = ?, secret = ?, config = ?, updated_at = ?, updated_by = ? WHERE key = ?',
    ).bind(enabled, label, secret, config, now, by, key).run();
  } else {
    await db.prepare(
      `INSERT INTO sales_connections (key, enabled, label, secret, config, created_at, created_by, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(key, enabled, label, secret, config, now, by, now, by).run();
  }
}

/** Record what the last arrival did, so the card can say "last lead: 6 min ago". */
export async function markConnection(
  db: D1Database, key: string, ok: boolean, note: string,
): Promise<void> {
  await db.prepare(
    'UPDATE sales_connections SET last_at = ?, last_ok = ?, last_note = ? WHERE key = ?',
  ).bind(nowISO(), ok ? 1 : 0, String(note || '').slice(0, 300), key).run();
}

export type IntakeRow = {
  id: string; channel: string; at: string; external_id: string | null;
  lead_id: string | null; outcome: string; note: string | null; payload: string | null;
};

/**
 * What arrived, and what became of it.
 *
 * The payload is stored because the interesting row is the one that failed: a
 * channel that "stopped working" is nearly always a sender that changed the name
 * of a field, and the only way to see that is the body it actually sent.
 */
export async function recordIntake(
  db: D1Database,
  row: { channel: string; externalId?: string | null; leadId?: string | null; outcome: string; note?: string | null; payload?: unknown },
): Promise<string> {
  const id = `SI-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let payload: string | null = null;
  try {
    payload = row.payload === undefined ? null : JSON.stringify(row.payload).slice(0, 4000);
  } catch {
    payload = null;
  }
  await db.prepare(
    `INSERT INTO sales_intake (id, channel, at, external_id, lead_id, outcome, note, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, row.channel, nowISO(), row.externalId || null, row.leadId || null,
    row.outcome, row.note ? String(row.note).slice(0, 300) : null, payload,
  ).run();
  return id;
}

/** The last few arrivals, newest first: the "what has it brought" strip. */
export async function listIntake(db: D1Database, limit = 40): Promise<IntakeRow[]> {
  const res = await db
    .prepare('SELECT id, channel, at, external_id, lead_id, outcome, note, payload FROM sales_intake ORDER BY at DESC LIMIT ?')
    .bind(Math.max(1, Math.min(200, limit)))
    .all<IntakeRow>();
  return (res.results || []) as IntakeRow[];
}

export async function deleteLead(db: D1Database, id: string): Promise<boolean> {
  await db.batch([
    db.prepare('DELETE FROM lead_touches WHERE lead_id = ?').bind(id),
    db.prepare('DELETE FROM leads WHERE id = ?').bind(id),
  ]);
  return true;
}

/** Every month's target for everybody, so the screen can show a person and the shop. */
export async function listSalesTargets(db: D1Database): Promise<Array<{
  owner_sub: string; month: string; amount: number; updated_at: string | null; updated_by: string | null;
}>> {
  const res = await db.prepare('SELECT * FROM sales_targets ORDER BY month DESC').all();
  return (res.results || []) as any[];
}

export async function setSalesTarget(
  db: D1Database, ownerSub: string, month: string, amount: number, by: string,
): Promise<boolean> {
  if (!/^\d{4}-\d{2}$/.test(month)) return false;
  await db.prepare(
    `INSERT INTO sales_targets (owner_sub, month, amount, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (owner_sub, month) DO UPDATE SET amount = excluded.amount,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).bind(String(ownerSub || ''), month, Math.max(0, Number(amount) || 0), nowISO(), by).run();
  return true;
}


// ------------------------------------------------------- appended from worker.ts (routes pilot R1)
export async function nextId(db: D1Database, prefix: string, table: 'orders' | 'dispatches'): Promise<string> {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE id LIKE ?`).bind(prefix + '%').first<{ n: number }>();
  let n = (row?.n || 0) + 1;
  let id = prefix + String(n).padStart(3, '0');
  let guardCount = 0;
  while (guardCount++ < 500) {
    const hit = await db.prepare(`SELECT 1 AS x FROM ${table} WHERE id = ?`).bind(id).first();
    if (!hit) break;
    n++;
    id = prefix + String(n).padStart(3, '0');
  }
  return id;
}


// ------------------------------------------------------- appended from worker.ts (routes slice R2)
export function fyPrefix(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const fy = now.getUTCMonth() + 1 >= 4 ? y : y - 1;
  return `ARS-${String(fy).slice(2)}${String(fy + 1).slice(2)}-`;
}
