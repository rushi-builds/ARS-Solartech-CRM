// Planning engine - single source of truth for schedule + status.
// Mirrors the Excel workbook: working days, parallel approval/procurement,
// production days = ceil(MT / capacity), QC and dispatch prep at the end.

// Every permission a role can hold. The matrix in Settings edits these.
export const ACCESS_ACTIONS = [
  'order', 'quote_read', 'quote_write', 'ovr', 'settings', 'users', 'delete', 'approve',
  // Holding a whole order: the site is not ready, the advance has not come. It
  // stops every step at once, so it is a power of its own and not a stage tick -
  // the person who may mark Material done is not automatically the person who
  // may stop the order.
  'hold',
  'sal', 'des', 'apr', 'das', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp',
  // Team leads can assign work without receiving the power to finish the stage.
  'assign_purchase', 'assign_production', 'assign_qc', 'assign_dispatch',
  // Assign control is the office's override over those floor ticks: whoever
  // holds it may put any active account on any step from the tracker,
  // whatever department the step belongs to. It is stored nowhere by
  // default - an older row simply does not have it - and granted like any
  // other tick, per person or per role.
  'assign_control',
  // The sales desk's three acts, and they are three because they are three
  // different amounts of trust - see the note below on why they are not one.
  'lead', 'lfup', 'lwon',
  // Sensitive profile login and usage data, deliberately granted separately.
  'profile_activity',
  // Sending a document out of the building: a mail to a customer, a share link,
  // a WhatsApp hand-off. It is deliberately its own tick rather than part of
  // `disp`: recording that a lorry left and telling the customer about it are
  // two different things to trust somebody with.
  'send',
  // Where the enquiries come from: the six channels, their keys, and the address
  // each sender posts to. It is `settings` split in two, because the two are
  // different amounts of trust: changing a planning number is a decision about
  // the work, and switching on a webhook is a key to the front door of the
  // enquiry list. A manager may do the first and should not have to be the
  // person who holds the second.
  'conn',
] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];

/**
 * Why the sales desk is three ticks and not one.
 *
 * `page_sales` decides who reads the board. That is a different question from
 * what they may do on it, and the shop asks the second one constantly: a field
 * engineer should be able to put an enquiry in and follow it up, but closing one
 * as lost is a judgement that changes the shop's own record of why it is not
 * getting the work. A telecaller takes the calls; the person who decides a deal
 * is dead is the one who has to say why.
 *
 * So:
 *
 *  - `lead` - record an enquiry and log a call against it. The two acts of
 *    somebody whose job is to answer the phone and keep the note.
 *  - `lfup` - give the enquiry its next date. Without it a lead can be created
 *    and read, and can still drift: the follow-up is the promise, and who makes
 *    promises is worth deciding.
 *  - `lwon` - close a deal one way or the other: won, or lost with a reason.
 *    This is the one that moves the numbers a review is held on.
 *
 * None of them raises an order. A won lead becomes work through `order`, under
 * Orders, which is where putting work on the plant has always lived.
 */

/**
 * The screens themselves, ticked one by one.
 *
 * Deciding what a person may *do* is not the same as deciding what they may
 * *see*: an owner may be trusted with every order in the plant and still have no
 * business reading the admin's activity trail or signing out the admin's
 * devices. So the screens are their own set of ticks, kept out of
 * `ACCESS_ACTIONS` on purpose - `guardWrite` asks "does this account work here at
 * all", and a page tick must never answer yes to that.
 */
export const WORK_PAGES = [
  'page_dashboard', 'page_orders', 'page_quotations', 'page_design', 'page_dispatch', 'page_reports',
  'page_customers', 'page_capacity', 'page_analytics',
  // The sales desk. Its own tick and not `page_orders`, because the two answer
  // different questions: the order book is the work the plant has agreed to do,
  // and a lead is a conversation that may never become work. Somebody who may
  // read every order in the shed has no business reading a prospect's phone
  // number, and a salesperson chasing enquiries should not have to be trusted
  // with the production schedule to do it. The quote carryover below keeps the
  // existing rule - quoting still follows Orders - so nothing gained a door and
  // nothing lost one.
  'page_sales',
  // One desk per floor. A floor that had no screen reads the order book and
  // guesses; these are the same three questions the Design desk asks, asked
  // where the work actually happens.
  'page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk',
] as const;
/** The four floor desks, as page ticks. */
export const DESK_PAGES = [
  'page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk',
] as const;
export const ADMIN_PAGES = [
  'page_users', 'page_settings', 'page_activity', 'page_sessions',
] as const;
export const PAGE_ACTIONS = [...WORK_PAGES, ...ADMIN_PAGES] as const;
export type AccessMap = Record<string, string[]>;

/**
 * The screens, and what a person can *do* on each one.
 *
 * The Access screen is a mirror, not a second vocabulary: every page here is a
 * tab in the sidebar, and the controls listed under it are the ones that page
 * actually draws. "Full" on Orders therefore means the eight stage ticks plus
 * holding, approving, deleting and confirming a sale - the things a person
 * pressing buttons on that screen would use - rather than a permission name
 * invented for a settings page.
 *
 * A control belongs to exactly one page. Two copies of one tick is how two
 * screens end up disagreeing about the same person, and the person finds out by
 * being refused at the moment they needed to work.
 */
export interface PageDef {
  key: string;
  label: string;
  group: 'Work' | 'Administration';
  /** The controls this page draws, in the order the screen draws them. */
  controls: string[];
}

export const PAGES: PageDef[] = [
  { key: 'page_dashboard', label: 'Dashboard', group: 'Work', controls: [] },
  {
    // The order book itself: raise one, confirm the sale, hold it, approve the
    // final date, take it away. The stage ticks live on the floor's own desk,
    // because that is the screen the department works on - two places to tick
    // "material" is two places to disagree about whether it was booked.
    key: 'page_orders', label: 'Orders', group: 'Work',
    controls: ['order', 'sal', 'hold', 'assign_control', 'approve', 'delete'],
  },
  { key: 'page_quotations', label: 'Quotations', group: 'Work', controls: ['quote_read', 'quote_write'] },
  // The enquiry, before there is a customer - a screen of its own and no
  // controls of its own, because the acts on it (record, log a call, close as
  // lost) are the working of a lead rather than a plant permission. Raising the
  // order a won lead becomes is `order`, under Orders, where it already lived.
  {
    // Three ticks, in the order a lead travels: record it, give it a next date,
    // end it. A screen with no controls of its own would be one decision for the
    // whole desk, and the shop does not make it that way - see the note on
    // `lead`/`lfup`/`lwon` above.
    key: 'page_sales', label: 'Sales & CRM', group: 'Work',
    controls: ['lead', 'lfup', 'lwon'],
  },
  { key: 'page_design', label: 'Design desk', group: 'Work', controls: ['des', 'apr', 'das'] },
  { key: 'page_purchase', label: 'Purchase desk', group: 'Work', controls: ['mat', 'assign_purchase'] },
  { key: 'page_production', label: 'Production floor', group: 'Work', controls: ['ps', 'pf', 'assign_production'] },
  { key: 'page_qc', label: 'QC desk', group: 'Work', controls: ['qc', 'assign_qc'] },
  { key: 'page_dispatchdesk', label: 'Dispatch desk', group: 'Work', controls: ['dsp', 'assign_dispatch'] },
  { key: 'page_dispatch', label: 'Dispatch log', group: 'Work', controls: ['disp', 'send'] },
  { key: 'page_reports', label: 'Reports', group: 'Work', controls: [] },
  { key: 'page_customers', label: 'Customers', group: 'Work', controls: [] },
  { key: 'page_capacity', label: 'Capacity plan', group: 'Work', controls: [] },
  { key: 'page_analytics', label: 'Analytics', group: 'Work', controls: [] },
  { key: 'page_users', label: 'Users & roles', group: 'Administration', controls: ['users'] },
  { key: 'profile_card', label: 'Profile card', group: 'Administration', controls: ['profile_activity'] },
  {
    // Two powers, because the Settings screen holds two different things: the
    // planning numbers and the mail server, and - last tab - where enquiries
    // come from. A person can be trusted with one and not the other.
    key: 'page_settings', label: 'Settings', group: 'Administration',
    controls: ['settings', 'conn', 'ovr'],
  },
  { key: 'page_activity', label: 'Activity', group: 'Administration', controls: [] },
  { key: 'page_sessions', label: 'Sessions & devices', group: 'Administration', controls: [] },
];

/**
 * The powers that are not a screen: signing in, and any access control the
 * office invents for itself. They are edited on the same screen, in the same
 * way, under one heading - a tick nobody can find is a tick nobody can give.
 */
export const WORKSPACE_PAGE: PageDef = {
  key: 'page_workspace', label: 'Workspace', group: 'Work', controls: [],
};


/**
 * Per-person overrides, keyed by account sub. A key that is present replaces
 * the role's list for that one account; no key means "follow the role". An
 * empty list is a real value - it takes one person down to read-only without
 * changing what the rest of their role may do.
 */
export type PeopleAccess = Record<string, string[]>;

/**
 * What one person may do on a floor that is not their own.
 *
 * Management is the department that manages: a person sits there, and the floors
 * they look after are given to them one at a time - "Saurabh: Production, these
 * ticks; Dispatch, those ticks". Account sub -> department -> the same ticks a
 * role or a department rule holds, so a granted floor is not a second kind of
 * permission, it is the same one, aimed at one person.
 *
 * The department list itself is still `users.depts`, because every other part of
 * the app - assignment, hand-over alerts, the team list - already asks "which
 * departments does this person work". This map only answers what they may do
 * when the answer was written for them rather than for the whole floor.
 */
export type DeptGrants = Record<string, Record<string, string[]>>;

/**
 * An access control the admin invented, e.g. "Login" or "Store entry".
 *
 * The fifteen built-in actions are compiled into the app; these are not. They
 * are still real ticks: they are stored per role and per person exactly like the
 * built-ins, they come back in the capabilities map, and the ones the server
 * knows how to enforce (`login`) are enforced at the door. A key is a slug made
 * from the label, so the same label always lands on the same tick.
 */
export type AccessDef = {
  key: string;
  label: string;
  /**
   * The page the office added it to, when it is not one of the screens.
   *
   * Without this every invented access fell to Workspace however it was meant:
   * "Store entry" belongs on the Purchase desk, and an admin who adds it there
   * expects to find it there tomorrow.
   */
  page?: string;
};

// Presets. Owner is never limited; custom roles follow their department.
// The work screens plus Settings, which is where a person changes their own
// password and mail - the one Administration page everybody needs.
const STAFF_PAGES = [...WORK_PAGES, 'page_settings'];
export const DEFAULT_ACCESS: AccessMap = {
  // Administration is the admin's: Users & roles, Activity and Sessions are not
  // handed out by role. An owner who needs one is ticked in Access control, one
  // person at a time - and the admin keeps its own screens whatever the matrix
  // says, so the account that hands out access cannot take its tools away.
  // Owner is the owner: the shop's own numbers, not the admin's plumbing. Their
  // Settings is the Planning tab - lead times, plant capacity, working days - and
  // nothing else: no mail server, no team roster, no letterhead. Users & roles is
  // the admin's screen now, so the tick for it is not here either. An admin can
  // still hand any of it to an owner, one tick at a time.
  // `page_activity` on the owner, and only that one of the four admin ticks: the
  // backup route is gated on it, and the person who set the workspace up is
  // exactly who should be able to take a copy of it. The other three stay with
  // the admin, which is where this deliberately put them.
  // Assign control is in no standing list either: it is a deliberate grant,
  // ticked per person for the few who hold the override, never a default of
  // a role - the admin ticks it like any other point.
  owner: [...ACCESS_ACTIONS.filter((key) => key !== 'profile_activity' && key !== 'assign_control'), ...WORK_PAGES, 'page_settings', 'page_activity'],
  admin: [...ACCESS_ACTIONS.filter((key) => key !== 'assign_control'), ...PAGE_ACTIONS],
  manager: [...ACCESS_ACTIONS.filter((key) => key !== 'profile_activity' && key !== 'assign_control'), ...STAFF_PAGES],
  // `order` is listed even though the department also has to allow it: the tick
  // is what an admin unticks to take order entry away, and a default that leaves
  // it out would show the box empty while every Sales editor raised orders.
  // `lead`/`lfup` are the desk's everyday work and an editor had all of it
  // before this was split, so they keep it - taking an ability away in an
  // upgrade is the one thing a version step must never do quietly. `lwon` is
  // *not* here: closing a deal as lost is the judgement this split exists for,
  // and it becomes a tick somebody makes on purpose.
  editor: ['order', 'quote_read', 'quote_write', 'sal', 'des', 'apr', 'das', 'mat', 'ps', 'pf', 'qc', 'dsp', 'disp',
    'lead', 'lfup', ...STAFF_PAGES],
  // A rep is an editor whose day is the sales desk. The tick is a page, so it
  // changes what they can open and nothing about what they can do - a rep still
  // cannot raise an order without the Sales department allowing it.
  // `page_sales` arrives through STAFF_PAGES (it is a work page), and listing it
  // twice here made the default save a list the matrix then stored twice - which
  // read as "access changed" on every subsequent save and locked an owner out of
  // their own Settings. One mention, from the one place every role gets it.
  'sales rep': ['order', 'quote_read', 'quote_write', 'sal', 'lead', 'lfup', 'lwon', ...STAFF_PAGES],
  viewer: [...STAFF_PAGES.filter((key) => key !== 'page_quotations')],
};

/**
 * The Access screen's rules, versioned.
 *
 * v1 (everything before this) let an Editor's department decide `order` and the
 * stage actions on its own: the matrix had no say, so unticking "New order" for
 * Editor saved fine and changed nothing. From v2 the tick decides, together with
 * the department (both must agree). A stored list written under v1 therefore has
 * to gain the tick the role already had, or the upgrade itself would take order
 * entry away from every Sales editor - the opposite of a fix.
 */
export const ACCESS_VERSION = 13;

/**
 * Bring a stored settings row up to the Access rules in this build.
 *
 * v2 → v3 adds the page ticks, which did not exist. Every stored role gains the
 * pages that role already saw on screen, so an upgrade changes nobody's view by
 * itself: what the shop then takes away is its own decision, made on a screen
 * that finally has a box for it. The one deliberate change is Administration:
 * Activity and Sessions were open to every account before there was a tick for
 * them, and they are the admin's now.
 *
 * v3 → v4 takes the roster away from the owner's role. v3 shipped with
 * `page_users` on the owner, which put Users & roles - and, with it, the team
 * roster, the backup card and the mail plumbing - in front of the shop's owner.
 * The owner runs the plant, not the back office: their Settings is Planning and
 * nothing else. Only the role list moves, so an owner an admin has ticked
 * something for keeps it: a personal grant is a decision, not a default.
 */
function withLegacyAccessVersion<S extends {
  access?: AccessMap;
  accessVersion?: number;
  accessDept?: Record<string, string[]>;
  accessPeople?: PeopleAccess;
  accessCustom?: AccessDef[];
}>(s: S): S {
  if (Number(s.accessVersion || 0) >= ACCESS_VERSION) return s;
  const from = Number(s.accessVersion || 0);
  const access: AccessMap = {};
  for (const [role, list] of Object.entries(s.access || {})) {
    access[role] = Array.isArray(list) ? [...list] : [];
  }
  // Two rules the later versions share, defined once: a role, a department or a
  // person, and the business of copying a stored map before it is edited.
  const copyListMap = (map: Record<string, string[]> | undefined): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [k, list] of Object.entries(map || {})) out[k] = Array.isArray(list) ? [...list] : [];
    return out;
  };
  const giveHold = (list: string[]) => {
    if (list.includes('hold')) return;
    if (list.includes('approve') || list.includes('ovr') || list.includes('page_settings')) list.push('hold');
  };
  /**
   * The four floor desks, handed to the floors that already work those steps.
   *
   * A desk follows the tick for its own stage - the person who may mark Material
   * done is the person whose morning the Purchase desk is - so nothing here
   * invents a permission: every desk given is given to somebody who could
   * already act on that step. `role` is passed only so the two roles that
   * already see every screen keep seeing every screen.
   */
  const giveDesks = (list: string[], role: string) => {
    const give = (tick: string, page: string) => {
      if (list.includes(tick) && !list.includes(page)) list.push(page);
    };
    give('mat', 'page_purchase');
    give('ps', 'page_production');
    give('pf', 'page_production');
    give('qc', 'page_qc');
    give('dsp', 'page_dispatchdesk');
    give('disp', 'page_dispatchdesk');
    if (role === 'admin' || role === 'manager' || role === 'owner') {
      for (const page of DESK_PAGES) if (!list.includes(page)) list.push(page);
    }
  };

  // The v1 shortcut that let an Editor's department decide order entry. It is
  // scoped to the rows that were written under v1 on purpose: it used to be
  // protected by the early return above, and the day a new version is added that
  // protection is gone - an untick saved under v4 would silently come back.
  if (from < 2) {
    if (!access.editor.includes('order')) access.editor = ['order', ...access.editor];
  }
  if (!access.editor) access.editor = [...DEFAULT_ACCESS.editor];
  if (from < 3) {
    for (const role of new Set([...Object.keys(access), ...Object.keys(DEFAULT_ACCESS)])) {
      const pages = role === 'admin' ? PAGE_ACTIONS : STAFF_PAGES;
      const list = access[role] ? [...access[role]] : [...(role === 'editor' ? DEFAULT_ACCESS.editor : [])];
      for (const key of pages) if (!list.includes(key)) list.push(key);
      access[role] = list;
    }
  }
  if (from < 4 && access.owner) {
    access.owner = access.owner.filter((k) => k !== 'page_users');
  }
  // v4 → v5: an invented control is granted to everybody before it can deny any
  // of them. Adding "Login" used to be a locked door - the control existed, no
  // role, department or person held it, and the plant was turned away at the
  // sign-in screen the same afternoon. A control that arrives ticked nowhere is
  // not a restriction an admin wrote; it is a control that was never set up. So
  // it starts ON for everyone, and shutting somebody out becomes an untick
  // somebody makes on purpose.
  if (from < 5) {
    const keys = (s.accessCustom || []).map((d) => (d && d.key) || '').filter(Boolean);
    if (keys.length) {
      const seeded = seedCustomAccess(access, s.accessDept, s.accessPeople, keys);
      return {
        ...s,
        access: seeded.access,
        accessDept: seeded.accessDept,
        accessPeople: seeded.accessPeople,
        accessVersion: ACCESS_VERSION,
      };
    }
  }
  // v5 → v6: Design reassign. It is a second Design tick - moving the names on
  // the drawing does not have to be the same person who approves it - so every
  // role that could already approve a drawing gets it too. Nobody gains a
  // screen, and nobody who was approving loses the ability to reassign.
  if (from < 6) {
    for (const role of Object.keys(access)) {
      const list = access[role] || [];
      if (list.includes('apr') && !list.includes('das')) access[role] = [...list, 'das'];
    }
  }
  // v6 -> v7: the Design desk, a page of its own. The front door is a tick like
  // every other screen, and a page nobody was given is a page nobody can open -
  // an upgrade would have shipped a tab that was greyed out for the whole shop.
  // So the new page follows Orders: whoever may open the order book may open the
  // drawings that come out of it. A list without Orders was written narrow on
  // purpose, and it stays narrow. The same rule is applied to department rules
  // and to personal lists, because either of those can replace the role's list.
  if (from < 7) {
    // Copied, never edited in place: the caller still holds the stored row, and a
    // rule written straight into it makes "nothing changed" and "the upgrade
    // changed it" the same object - so the save that should follow is skipped.
    const give = (list: string[]) => {
      if (list.includes('page_orders') && !list.includes('page_design')) list.push('page_design');
    };
    for (const list of Object.values(access)) if (Array.isArray(list)) give(list);
    const accessDept = copyListMap(s.accessDept);
    const accessPeople = copyListMap(s.accessPeople);
    for (const list of Object.values(accessDept)) give(list);
    for (const list of Object.values(accessPeople)) give(list);
    // Straight to 8 in the same pass: a workspace still on v6 must not lose the
    // Hold tick because the v7 step returned first.
    for (const list of Object.values(access)) if (Array.isArray(list)) giveHold(list);
    for (const list of Object.values(accessDept)) giveHold(list);
    for (const list of Object.values(accessPeople)) giveHold(list);
    return { ...s, access, accessDept, accessPeople, accessVersion: ACCESS_VERSION };
  }
  // v7 -> v8: Hold order. A control that arrives ticked nowhere is a locked door
  // (see v4 -> v5), and holding an order is a floor-runner's power rather than a
  // stage tick: whoever already overrides or gives a final approval may stop an
  // order and start it again. An editor keeps their stages and gains nothing.
  if (from < 8) {
    for (const list of Object.values(access)) if (Array.isArray(list)) giveHold(list);
    const accessDept = copyListMap(s.accessDept);
    const accessPeople = copyListMap(s.accessPeople);
    for (const list of Object.values(accessDept)) giveHold(list);
    for (const list of Object.values(accessPeople)) giveHold(list);
    // v8 -> v9 rides in the same pass, for the same reason v7 -> v8 does: a
    // workspace on v6 must not lose the desk pages because the hold step
    // returned first.
    for (const [role, list] of Object.entries(access)) if (Array.isArray(list)) giveDesks(list, role);
    for (const list of Object.values(accessDept)) giveDesks(list, '');
    for (const list of Object.values(accessPeople)) giveDesks(list, '');
    return { ...s, access, accessDept, accessPeople, accessVersion: ACCESS_VERSION };
  }
  // v8 -> v9: the four floor desks.
  //
  // A page nobody was given is a page nobody can open, and an upgrade that ships
  // a tab greyed out for the whole shop is not an upgrade - it is the v6 -> v7
  // mistake with four more tabs. Each desk follows the floor it belongs to:
  // whoever may work that stage gets its desk, and the two full roles that
  // already see everything (admin, manager) are covered by DEFAULT_ACCESS.
  //
  // Deliberately a *grant*, not a default: the shop then takes a desk away from
  // somebody on a screen that finally has a box for it, which is a decision with
  // a name and a date on it.
  // The owner's Activity tick.
  //
  // A grant to the role only. A personal list beats the role's, so an owner who
  // has been narrowed by hand would stay narrowed - and that is the right answer:
  // somebody took that tick away from them on purpose, and an upgrade must not
  // quietly put it back. Nobody else gains a view of the audit trail for the sake
  // of a download.
  const giveBackup = (access: AccessMap) => {
    const list = access.owner;
    if (Array.isArray(list) && !list.includes('page_activity')) list.push('page_activity');
  };
  // The sales desk follows the order book, for roles and for nobody else: a
  // department rule and a personal list can only ever *narrow* what a role
  // holds, so the role is the one place this grant has to land.
  // The two acts that were implicit in "may open the desk" until v12. Given to
  // whoever holds the screen, because that is exactly what they could do the day
  // before the split.
  const giveSalesActs = (access: AccessMap) => {
    for (const list of Object.values(access)) {
      if (!Array.isArray(list) || !list.includes('page_sales')) continue;
      if (!list.includes('lead')) list.push('lead');
      if (!list.includes('lfup')) list.push('lfup');
    }
  };
  const giveSales = (access: AccessMap) => {
    for (const list of Object.values(access)) {
      if (Array.isArray(list) && list.includes('page_orders') && !list.includes('page_sales')) {
        list.push('page_sales');
      }
    }
  };
  if (from < 9) {
    for (const [role, list] of Object.entries(access)) if (Array.isArray(list)) giveDesks(list, role);
    const accessDept = copyListMap(s.accessDept);
    const accessPeople = copyListMap(s.accessPeople);
    for (const list of Object.values(accessDept)) giveDesks(list, '');
    for (const list of Object.values(accessPeople)) giveDesks(list, '');
    // v9 -> v10 rides in the same pass: a workspace still on v6 must not stop at
    // the desks and never reach the backup tick.
    giveBackup(access);
    return { ...s, access, accessDept, accessPeople, accessVersion: ACCESS_VERSION };
  }
  // v9 -> v10: the owner holds Activity, so the workspace can be copied.
  //
  // The backup route is gated on the Activity screen, and the owner preset did
  // not carry it - so the person who set the workspace up, and who has the most
  // right to a copy of it, was the one account that could not take one. An
  // opinion pinned to the owner, deliberately narrowed to that role: an admin
  // already has the tick, and nobody else should gain a view of the audit trail
  // for the sake of a download.
  if (from < 10) {
    giveBackup(access);
    // v10 -> v11 rides in the same pass, for the reason every step since v7 has:
    // a workspace still on v6 must not stop at the backup tick and never reach
    // the sales desk.
    giveSales(access);
    return { ...s, access, accessVersion: ACCESS_VERSION };
  }
  // v10 -> v11: the sales desk, given to exactly the people who already quote.
  //
  // Quoting is gated on `page_orders` today (see PAGE_OF_VIEW in the browser),
  // and a sales desk that arrived ticked nowhere would be a tab that opens a
  // blank screen for the whole shop - the v6 -> v7 mistake with a new name.
  //
  // So it follows Orders, and follows it in the shape of an *implication* rather
  // than a copy: whoever may open the order book may open the desk. Somebody who
  // was given the desk on its own keeps it, because a list is only ever added to
  // here. Nobody who could not quote gains a view of a prospect's phone number.
  if (from < 11) {
    giveSales(access);
    // v11 -> v12 rides in the same pass: a workspace still on v6 must reach the
    // sales ticks as well as the sales screen.
    giveSalesActs(access);
    return { ...s, access, accessVersion: ACCESS_VERSION };
  }
  // v11 -> v12: the sales desk's acts, split out of the screen.
  //
  // `page_sales` shipped with no controls of its own, which meant one decision
  // for the whole desk: either somebody worked every enquiry or none. The three
  // acts are now ticks. Two of them - record an enquiry, set its next date - go
  // to everybody who already had the desk, because they already had that
  // ability and an upgrade must not quietly take it away.
  //
  // `lwon` - closing a deal as won or lost - is *not* given to editors. It is
  // the judgement the split exists for, and a role that never had a name for it
  // should meet it as a box somebody ticks on purpose. Owners, admins, managers
  // and the sales-rep preset hold it already, so no desk goes unworkable.
  if (from < 12) {
    giveSalesActs(access);
    return { ...s, access, accessVersion: ACCESS_VERSION };
  }
  return { ...s, access, accessVersion: ACCESS_VERSION };
}


/** Add the quotation door and writing action wherever their old equivalents existed.
 * Every explicit list is migrated, including per-person extra-floor grants.
 * Run after legacy migrations, whose historical early returns must remain intact.
 */
export function withAccessVersion<S extends {
  access?: AccessMap; accessVersion?: number; accessDept?: Record<string, string[]>;
  accessPeople?: PeopleAccess; accessGrants?: DeptGrants; accessCustom?: AccessDef[];
}>(s: S): S {
  if (Number(s.accessVersion || 0) >= ACCESS_VERSION) return s;
  const migrated = withLegacyAccessVersion(s);
  const copy = (list: string[]): string[] => {
    // Earlier migrations seed WORK_PAGES; that set now includes quotations,
    // so remove their implicit grant before applying the v13 carry-over rule.
    const out = list.filter((key) => key !== 'page_quotations');
    // Keep the two old conditions separate: for a multi-department person the
    // Orders page and Order action can come from different floors. Both are
    // required by the capability map, so an Orders-only viewer gains no rates.
    if (out.includes('page_orders')) out.push('page_quotations');
    if (out.includes('order') && !out.includes('quote_read')) out.push('quote_read');
    if (out.includes('order') && !out.includes('quote_write')) out.push('quote_write');
    return out;
  };
  const map = (src: Record<string, string[]> | undefined) => Object.fromEntries(
    Object.entries(src || {}).map(([key, list]) => [key, Array.isArray(list) ? copy(list) : list]));
  const grants = Object.fromEntries(Object.entries(migrated.accessGrants || {}).map(([sub, floors]) => [sub, map(floors)]));
  return { ...migrated, access: map(migrated.access), accessDept: map(migrated.accessDept),
    accessPeople: map(migrated.accessPeople), accessGrants: grants, accessVersion: ACCESS_VERSION };
}

/**
 * Give an invented access control to everybody who can currently get in.
 *
 * All three places a tick can live are seeded, because all three can *replace*
 * each other: a personal list beats the department rule, and the department rule
 * beats the role. Ticking only one of them would make "everyone has it" depend
 * on which screen somebody was looked at from - which is the same half-applied
 * permission the Access screen already fights against.
 *
 * Roles and departments that are not stored yet are left alone: they follow the
 * preset, and the preset is the thing being ticked. Inventing a list for them
 * would create a rule nobody wrote.
 */
export function seedCustomAccess(
  access: AccessMap | undefined,
  deptAccess: Record<string, string[]> | undefined,
  people: PeopleAccess | undefined,
  keys: string[],
): { access: AccessMap; accessDept: Record<string, string[]>; accessPeople: PeopleAccess } {
  const copy = (map: Record<string, string[]> | undefined): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [k, list] of Object.entries(map || {})) out[k] = Array.isArray(list) ? [...list] : [];
    return out;
  };
  const nextAccess = copy(access);
  const nextDept = copy(deptAccess);
  const nextPeople = copy(people);
  const add = (list: string[], key: string) => { if (!list.includes(key)) list.push(key); };
  for (const key of keys) {
    if (!key) continue;
    for (const list of Object.values(nextAccess)) add(list, key);
    for (const list of Object.values(nextDept)) add(list, key);
    for (const list of Object.values(nextPeople)) add(list, key);
  }
  return { access: nextAccess, accessDept: nextDept, accessPeople: nextPeople };
}

/** One purpose's sender. `from` is a bare address; the display name is the
 * stream's own, so an accounts mail cannot arrive looking like a briefing. */
export type MailRoute = { from: string; replyTo: string };
export type MailRoutes = { briefing: MailRoute; alert: MailRoute; admin: MailRoute; accounts: MailRoute };

/**
 * A line the admin saved, carried by the briefing on chosen days.
 *
 * Not a mail of its own: a second envelope for one sentence is exactly the kind
 * of mail people filter. It rides at the foot of one they were going to open
 * anyway, at most one a day.
 */
export type MailNotice = { id: string; text: string; days: number[]; on: boolean };

export type NotifySettings = {
  email: boolean;       // send to the account email (needs RESEND_API_KEY)
  whatsapp: boolean;    // send to the account mobile (needs WHATSAPP_TOKEN + WHATSAPP_PHONE_ID)
  webhook: string;      // any gateway: WhatsApp/SMS/n8n/Zapier receives JSON
  escalate: number;     // days overdue before a task is escalated, and before an urgent mail

  // ── the daily briefing ──────────────────────────────────────────────
  // One email per person each morning: their own work, their department's board,
  // and a one-line position for every live order. Deliberately a digest and not
  // a stream - a person who gets eight mails a day stops reading all of them.
  digest: boolean;
  // "09:00" in the timezone below - the exact minute, not just the hour. The
  // cron ticks every five minutes and each workspace sends when its own clock
  // reaches its own minute, so 09:00 means 09:00 in Kolkata rather than the next
  // time the hourly grid happened to land (:30, which is what it used to be).
  digestAt: string;
  tz: string;           // IANA name, e.g. 'Asia/Kolkata'
  // Urgent mail is everything a digest is not: sent the moment something becomes
  // true, at most once per person per order per day per reason.
  urgent: boolean;
  // Whose mail shows the whole company rather than just their department.
  // Roles, not people: every Designer sees only Design's board unless their role
  // is listed here. (The key keeps its old name so saved settings stay valid.)
  // Settings no longer offers it: it was a second matrix to read before anyone
  // had received a mail, and the default - owner, admin, manager - is what every
  // workspace kept. A stored list is still obeyed, so a workspace that tuned it
  // keeps its mail exactly as it was.
  leadership: string[];
  // Sub ids of people who receive no mail at all - no briefing, no alerts.
  // A blocklist rather than an allowlist on purpose: a person added to the CRM
  // tomorrow must start hearing the briefing without anyone remembering to
  // switch them on. Muted is the exception, so it is what gets stored.
  mailMute: string[];
  /**
   * Which address each kind of mail goes out from, and where a reply lands.
   *
   * Before this, the two senders were string literals inside the cron, so
   * Settings showed a sending address that nothing read: `noreply@` and
   * `alerts@` were permanent, and `info@` / `accounts@` / `admin@` could not
   * exist at all. A stream is a purpose, not a mailbox - the address behind it
   * is the workspace's to choose, as long as the domain is verified with the
   * mail provider.
   */
  routes: MailRoutes;
  /**
   * The daily admin report: what happened in the system, to the people who run
   * it. Separate from the briefing because it is not about anybody's work - it
   * is about logins, requests, mail health and the gaps in the data.
   */
  adminReport: boolean;
  adminReportAt: string;   // '' means "with the briefing", same minute
  /** Messages the admin writes once and the briefing carries on chosen days. */
  notices: MailNotice[];
  /** The app's own occasional line (Fridays), for workspaces that want one. */
  noticeAuto: boolean;

  // ── event mail: the facts that cannot wait for tomorrow ─────────────
  /**
   * A security or user incident, mailed to the owner and the admin the moment
   * it happens: an account created, a role or password changed, an account
   * removed, repeated wrong passwords, someone asking for access. Never to the
   * person who did it, and never blocked by the daily ceiling - a limit on
   * volume must not be able to silence a warning.
   */
  adminInstant: boolean;
  /** A new order, to whoever owns it in Sales. Batched, twice a day at most. */
  salesMail: boolean;
  /** "This step is yours now", to the one person it landed on. */
  turnMail: boolean;
  /**
   * The assistant may reword a line - the subject, the opening line, a notice.
   * It never supplies a fact; every number still comes from the database. Off
   * means exactly the same mail, written plainly.
   */
  aiWording: boolean;
  fromName: string;     // sender name, e.g. 'ARS Solartech'
  fromEmail: string;    // briefing sender; must be on a verified domain
  // Alerts go out as a different name so they are recognisable in a list. Same
  // domain, different mailbox: the split is by purpose, not by reputation.
  alertFromEmail: string;
  replyTo: string;      // optional, but every send gets one regardless
  testRecipient: string; // optional: where "Send now (test)" delivers

  // Skip people whose morning would say nothing: no task of their own and
  // nothing waiting in their department. The order list is still in the mail
  // for everyone who gets one; this only stops the empty ones.
  digestOnlyWithWork: boolean;

  // ── how much mail a person may receive in a day ─────────────────────
  // The digest is already one per person per day, and an urgent fact is mailed
  // at most once a week. What was missing is a ceiling on the total: a bad
  // morning can make many facts urgent at once, and fifteen mails train people
  // to filter the whole sender.   0 = unlimited.
  mailLimit: number;

  // ── which days the briefing goes out ───────────────────────────────
  // 7 booleans, index 0 = Sunday .. 6 = Saturday, matching Date.getDay(). A day
  // switched off here still allows urgent mail: a slip on Sunday is still news,
  // a summary on Sunday is noise.
  digestDays: boolean[];

  // ── the welcome mail ──────────────────────────────────────────────
  /**
   * Whether the welcome mail carries the password the admin just typed.
   *
   * It can only ever do that at the moment an account is created, because that
   * is the only moment a password exists in readable form: every account stores
   * a one-way hash. So a welcome sent later offers a code to set a password, and
   * can never repeat the old one. On by default - a shop creating twelve
   * accounts in one afternoon is handing out credentials, and a person who never
   * receives them cannot sign in at all.
   */
  welcomePassword: boolean;
  /**
   * A second pair of eyes on every welcome: the office inbox gets a copy, so
   * "I never got the mail" can be answered without a resend.
   */
  welcomeCc: string;
  /**
   * Hold the welcome mail for now.
   *
   * Adding eleven people in one afternoon should not mean eleven mails over
   * eleven minutes, half of them landing while the admin is still typing the
   * next account. While this is on, creating an account sends nothing and marks
   * that person as still waiting; one send from Users afterwards tells everybody
   * once. Off by default, because a single new joiner is the common case.
   */
  holdWelcome: boolean;
  /**
   * The subject and the words of the welcome mail, as the office types them.
   *
   * Placeholders are filled in per person: {{name}}, {{first_name}}, {{email}},
   * {{role}}, {{department}}, {{workspace}}, {{firm}}, {{added_by}},
   * {{password}}, {{code}}. The credentials are also printed in a fixed block
   * below the words, so a template that forgets one still cannot lose somebody's
   * way in.
   */
  welcomeSubject: string;
  welcomeMessage: string;
  /**
   * People whose welcome was put off with "Send it later".
   *
   * The mail is already owed - the account is marked as waiting either way - so
   * this list only decides where the reminder lives: on the Team card until
   * somebody says later, and in Settings -> Mail -> Welcome after that. Account
   * ids, capped, and pruned as the mails actually go.
   */
  welcomeHold?: string[];
};

/**
 * The firm, as it appears on a document.
 *
 * Kept in Settings rather than hard-coded, because a tax invoice that prints a
 * guessed GSTIN, or an address nobody checked, is worse than one that prints
 * nothing there: the office fills this in once and every sheet is right from
 * then on. Empty stays empty - a blank GSTIN is drawn as "not recorded", never
 * invented.
 */
export type CompanySettings = {
  name: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  /**
   * The blocks an invoice carries under the line items.
   *
   * They live here because they are the same on every sheet until the office
   * changes them: a bank account does not change per lorry, and a terms line
   * typed per invoice is a terms line that will differ between two copies of the
   * same supply. A single document can still override any of them (doc_edits);
   * this is what it starts from.
   */
  bank?: { name: string; account: string; ifsc: string; branch: string; upi: string };
  terms?: string;
  declaration?: string;
  /** Who customer mail appears to come from, and where a reply lands. */
  sendFromName?: string;
  sendFromEmail?: string;
  sendReplyTo?: string;
};

/**
 * The steps that are somebody's day job, and how a name gets onto them.
 *
 * Approval and QC are deliberately not here: they are a pool, the work is
 * finished when whoever is free has looked at it, and a name on them means
 * "this one person must sign" - which is the opposite of what a queue is for.
 */
export const ASSIGN_STAGES = ['des', 'mat', 'ps', 'pf', 'dsp'] as const;
export type AssignMode = 'off' | 'pool' | 'busy' | 'named';
export type AssignRule = { mode: AssignMode; sub?: string | null };

/**
 * The old per-step rule, kept only so a workspace saved under it still reads.
 *
 * The screen no longer offers it: one switch on the Team tab decides now, and
 * the system does the choosing. `autoAssign` is what the app reads; a `named` or
 * `busy` row found in an old record is how the switch learns it should start
 * switched on (see the migration in `getSettings`).
 */
export const DEFAULT_ASSIGN: Record<string, AssignRule> = ASSIGN_STAGES.reduce(
  (out, key) => { out[key] = { mode: 'off' as AssignMode, sub: null }; return out; },
  {} as Record<string, AssignRule>,
);

/**
 * How much work one person is carrying, and how big it is.
 *
 * `open` is the count of open steps they hold; `mt` is the tonnage of those
 * orders. The count decides first — the desk with fewer orders on it is offered
 * the next step — and tonnage only breaks the tie between two desks carrying
 * the same number of steps.
 *
 * `last` is when work last landed on this desk (epoch ms; absent or 0 means
 * never). It is the rotation memory: between two desks level on steps and
 * steel, the one handed work least recently goes first, so the same fast
 * finisher does not win every tie on their name alone.
 */
export type FloorLoad = { sub: string; name: string; open: number; mt: number; last?: number };

/**
 * Nobody is handed a seventh open step.
 *
 * A rule that keeps piling work on the least-loaded person still ends up piling
 * it on somebody, so there is a ceiling. When the whole floor is at it, the step
 * stays in the pool and waits for a person - an overloaded desk is a decision,
 * not something an algorithm should make quietly.
 */
export const AUTO_ASSIGN_CAP = 6;

/**
 * Who gets this step: the person on the floor carrying the fewest open steps.
 *
 * Ties go to the least steel (the tonnage of the orders they hold), then to
 * whoever was handed work least recently, then to the name - so the same input
 * always picks the same person, and two level desks take turns instead of the
 * alphabetically-first name quietly taking every step.
 */
export function pickForFloor(rows: FloorLoad[], cap: number = AUTO_ASSIGN_CAP): FloorLoad | null {
  const eligible = rows.filter((r) => (Number(r.open) || 0) < cap);
  if (!eligible.length) return null;
  return eligible.slice().sort((a, b) => {
    const byOpen = (Number(a.open) || 0) - (Number(b.open) || 0);
    if (byOpen) return byOpen;
    const byMt = (Number(a.mt) || 0) - (Number(b.mt) || 0);
    if (byMt) return byMt;
    const byLast = (Number(a.last) || 0) - (Number(b.last) || 0);
    if (byLast) return byLast;
    return String(a.name || a.sub).localeCompare(String(b.name || b.sub));
  })[0];
}

export type Settings = {
  dur: { des: number; apr: number; pro: number; qc: number; dsp: number };
  cap: number;          // MT per working day
  tight: number;        // tight-buffer alert (days)
  off: number[];        // 0=Sun .. 6=Sat
  holidays: string[];   // YYYY-MM-DD
  holidaysDismissed?: string[]; // YYYY-MM-DD the office declined, office-wide
  access: AccessMap;    // role -> allowed actions
  /**
   * Department -> allowed actions.
   *
   * The Access screen is organised by department, because that is how the plant
   * is organised: "everyone in Store may book material" is a sentence an admin
   * says, and "the Editor role may book material" is not. A department that has
   * no entry here keeps the old behaviour exactly: its people follow their role.
   */
  accessDept?: Record<string, string[]>;
  accessVersion?: number; // rules the stored matrix was written under
  accessPeople: PeopleAccess; // account sub -> exactly what that person may do
  accessGrants?: DeptGrants;  // account sub -> department -> what they may do there
  profileDepts?: Record<string, string[]>; // account sub -> departments shown on their card
  accessCustom: AccessDef[];  // access controls an admin added, e.g. Login
  /**
   * How long each stage may sit before it is late, and how often the people on
   * it are reminded. Per stage on purpose: a drawing takes longer than a QC
   * check, and a Production reminder every four hours is noise while a Design
   * reminder every four hours is useful.
   */
  /**
   * How long a step may sit, and how the floor is chased about it.
   *
   * `days` is the grace past the step's date (0 = late the day after it was
   * due). `chase` is the answer the Settings screen actually asks for:
   *
   *   auto    the app decides - daily on the first day late, twice a day from
   *           the second, every six hours from the fifth;
   *   never   no chase mail at all; the dashboard still shows it red;
   *   daily / twice   one or two mails a day;
   *   custom  `days` and `mailEvery` as typed.
   */
  stageSla: Record<StageKey, { days: number; mailEvery: number; chase?: ChaseMode }>;
  /**
   * The legacy per-step rule. Still stored and still read back, but the screen
   * no longer edits it - `autoAssign` is the answer now.
   */
  assign?: Record<string, AssignRule>;
  /**
   * One switch: when a step goes live and nobody holds it, the system picks the
   * person on that floor carrying the fewest open steps.
   */
  autoAssign: boolean;
  notify: NotifySettings;
  company: CompanySettings;
};

export const CHASE_MODES = ['auto', 'never', 'daily', 'twice', 'custom'] as const;
export type ChaseMode = typeof CHASE_MODES[number];

/**
 * The app's own ladder, for the Auto answer.
 *
 * One mail on the first day a step is late, twice a day while it is a couple of
 * days behind, and every six hours once it is a working week late - by then it
 * is not a reminder, it is a fire. Days, not hours: the shop reads dates.
 */
export function chaseLadder(lateBy: number): number {
  const n = Math.max(0, Math.round(Number(lateBy) || 0));
  return n <= 1 ? 24 : n <= 4 ? 12 : 6;
}

/**
 * How often a late step is chased, in hours. 0 means never - the bell and the
 * red row still say the step is late, but no mail leaves.
 *
 * This is the only place the question is answered. The sweep asks it, the
 * Settings card shows the five answers it comes from, and the smoke proves the
 * two agree - a cadence written twice is a cadence that drifts.
 */
export function chaseEveryHours(mode: ChaseMode, lateBy: number, mailEvery?: number): number {
  switch (mode) {
    case 'never': return 0;
    case 'daily': return 24;
    case 'twice': return 12;
    case 'custom': {
      const n = Math.round(Number(mailEvery));
      if (!Number.isFinite(n) || n <= 0) return 0;
      return Math.max(1, Math.min(168, n));
    }
    default: return chaseLadder(lateBy);
  }
}

export const DEFAULT_SETTINGS: Settings = {
  dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 },
  cap: 8,
  tight: 3,
  off: [0],
  holidays: [],
  holidaysDismissed: [],
  access: { ...DEFAULT_ACCESS },
  // Empty means "no department rule yet": every department follows its roles,
  // which is exactly what every existing workspace does today.
  accessDept: {},
  accessVersion: ACCESS_VERSION,
  accessPeople: {},
  accessGrants: {},
  profileDepts: {},
  accessCustom: [],
  assign: { ...DEFAULT_ASSIGN },
  // Off until the shop says otherwise: a plant that upgrades on a Monday should
  // not find its drawings handed out by a rule nobody switched on.
  autoAssign: false,
  stageSla: {
    sal: { days: 0, mailEvery: 24, chase: 'auto' },
    des: { days: 0, mailEvery: 24, chase: 'auto' },
    apr: { days: 0, mailEvery: 24, chase: 'auto' },
    mat: { days: 0, mailEvery: 24, chase: 'auto' },
    ps: { days: 0, mailEvery: 24, chase: 'auto' },
    pf: { days: 0, mailEvery: 24, chase: 'auto' },
    qc: { days: 0, mailEvery: 24, chase: 'auto' },
    dsp: { days: 0, mailEvery: 24, chase: 'auto' },
  },
  notify: {
    email: false, whatsapp: false, webhook: '', escalate: 2,
    digest: false, digestAt: '09:00', tz: 'Asia/Kolkata', urgent: false,
    leadership: ['owner', 'admin', 'manager'],
    fromName: 'ARS Solartech',
    // Defaults are the addresses the app has always used, so an existing
    // workspace keeps sending exactly what it sent yesterday until somebody
    // changes a field.
    routes: {
      briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' },
      alert: { from: 'alerts@arssolartech.co.in', replyTo: '' },
      admin: { from: 'admin@arssolartech.co.in', replyTo: '' },
      accounts: { from: 'accounts@arssolartech.co.in', replyTo: '' },
    },
    // On by default: the report is for the people who run the system, it is one
    // mail a day, and it is the only place a failed send or a pending access
    // request is ever surfaced outside the app.
    adminReport: true,
    adminReportAt: '',
    notices: [],
    noticeAuto: false,
    // Event mail is on by default for the same reason the admin report is: it
    // only ever fires for something that actually happened, and a workspace that
    // never switches mail on never receives any of it.
    adminInstant: true,
    salesMail: true,
    turnMail: true,
    aiWording: true,
    // Both are on the sending domain. `noreply` on the briefing is deliberate:
    // it carries the daily summary and has Reply-To, so a reply still reaches a
    // human - the name only tells the reader they are not expected to answer it.
    fromEmail: 'noreply@arssolartech.co.in',
    alertFromEmail: 'alerts@arssolartech.co.in',
    replyTo: '', testRecipient: '',
    mailLimit: 3,
    // Monday to Saturday. Sunday off by default, switchable in Settings.
    digestDays: [false, true, true, true, true, true, true],
    // Nobody muted. See NotifySettings.mailMute for why this is a blocklist.
    mailMute: [],
    // A mail that opens with "nothing on you" is a mail people learn to ignore,
    // so by default only people with something to read are written to.
    digestOnlyWithWork: true,
    welcomePassword: true,
    welcomeCc: 'info@arssolartech.co.in',
    holdWelcome: false,
    welcomeHold: [],
    welcomeSubject: 'Welcome to {{firm}} CRM - your account is ready',
    // The words the office would write itself. Placeholders in double braces are
    // filled in per person; a line starting with "- " becomes a bullet.
    welcomeMessage: [
      'Hello {{name}},',
      '',
      'We have launched our new CRM software! - everything about an order (design, approval, material, production, QC and dispatch) now lives in one place, showing only the work that is yours. Your account is ready.',
      '',
      'Sign in with the details in this mail, and keep them somewhere safe. If anything looks wrong, tell the office.',
    ].join('\n'),
  },
  // Only the name is known. Everything a tax invoice would need - GSTIN,
  // address, state - starts empty and is filled in under Settings → Documents.
  company: {
    name: 'ARS Solartech',
    gstin: '',
    address: '',
    bank: { name: '', account: '', ifsc: '', branch: '', upi: '' },
    terms: '',
    declaration: '',
    sendFromName: '',
    sendFromEmail: '',
    sendReplyTo: '',
    city: '',
    state: '',
    pincode: '',
    phone: '',
    email: '',
  },
};

// 'sal' is the hand-over from Sales: the order exists, the customer is
// confirmed, and the rest of the plant can start. Everything else waits on it,
// which is why it is numbered 0 - it is not one of the six plant departments.
export const STAGES = ['sal', 'des', 'apr', 'mat', 'ps', 'pf', 'qc', 'dsp'] as const;
export type StageKey = (typeof STAGES)[number];

export const STAGE_META: { key: StageKey; no: number; label: string; actual: string; dept: string }[] = [
  { key: 'sal', no: 0, label: 'Sales handover',       actual: 'Order confirmed',        dept: 'Sales' },
  { key: 'des', no: 1, label: 'Design & BOM',        actual: 'Designer',               dept: 'Design' },
  { key: 'apr', no: 2, label: 'Design approval',     actual: 'Design TL',              dept: 'Design' },
  { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning',      dept: 'Purchase' },
  { key: 'ps',  no: 4, label: 'Production start',     actual: 'Production',             dept: 'Production' },
  { key: 'pf',  no: 4, label: 'Production completion', actual: 'Production',            dept: 'Production' },
  { key: 'qc',  no: 5, label: 'QC inspection',       actual: 'Quality inspection',     dept: 'QA / QC' },
  { key: 'dsp', no: 6, label: 'Dispatch',             actual: 'Packing & dispatch',     dept: 'Dispatch' },
];

export const NUMBERED_STAGES = [
  { no: 0, name: 'Sales handover', dept: 'Sales' },
  { no: 1, name: 'Design & BOM', dept: 'Design' },
  { no: 2, name: 'Drawing Approval', dept: 'Design' },
  { no: 3, name: 'Material Procurement', dept: 'Purchase' },
  { no: 4, name: 'Production', dept: 'Production' },
  { no: 5, name: 'QC Inspection', dept: 'QA / QC' },
  { no: 6, name: 'Packing & Dispatch', dept: 'Dispatch' },
  { no: 7, name: 'Closed (Dispatched)', dept: '-' },
];

/**
 * The departments on the dropdown - eight, in the order the plant reads them.
 *
 * Two names that used to be here are gone on purpose: "Super Admin" was never a
 * department, it was a permission (the per-account flag does that job), and
 * "Production Planning" is the planning half of Production. Both still *work*:
 * see DEPT_ALIAS, which folds the old spellings onto these names so no existing
 * account changes behaviour because a dropdown got shorter.
 */
export const DEPTS = [
  'Sales',
  'Design',
  'Purchase',
  'Store',
  'Production',
  'QA / QC',
  'Dispatch',
  'Accounts',
  'Management',
] as const;

/**
 * Old spelling → current name.
 *
 * Accounts store their department as typed, and orders store the stage's
 * department as it was when the order was raised, so both old and new spellings
 * will be in the database for a long time. Folding at every comparison is what
 * makes the rename a rename instead of a migration that has to be perfect on the
 * first try.
 */
export const DEPT_ALIAS: Record<string, string> = {
  'Sales / Coordination': 'Sales',
  'Sales Coordination': 'Sales',
  'Coordination': 'Sales',
  // How it was actually typed on the floor: "Sales and Cordination". Every
  // spelling lands on Sales, so the access screen never grows a second Sales.
  'Sales and Coordination': 'Sales',
  'Sales & Coordination': 'Sales',
  'Sales and Cordination': 'Sales',
  'Sales / Cordination': 'Sales',
  'Sales Co-ordination': 'Sales',
  'Cordination': 'Sales',
  'Co-ordination': 'Sales',
  'Production Planning': 'Production',
  'Planning': 'Production',
  'Stores': 'Store',
  'Store Keepers': 'Store',
  // Accounts arrived with document sending. The spellings an office actually
  // types fold onto it, so "Account" and "Finance" do not become a second
  // department with its own empty access list.
  'Account': 'Accounts',
  'Accountant': 'Accounts',
  'Accounts & Finance': 'Accounts',
  'Finance': 'Accounts',
  'Billing': 'Accounts',
  'QA/QC': 'QA / QC',
  'QA-QC': 'QA / QC',
  'QA QC': 'QA / QC',
  'Qc': 'QA / QC',
};

/**
 * Case-blind lookup tables, built once from the two lists above.
 *
 * `foldDept` runs on every permission check, every order row and every mail
 * recipient, so the old `Object.keys(DEPT_ALIAS).find(...)` (a fresh array plus
 * a linear scan per call) was a measurable slice of a snapshot. A Map gives the
 * same answer in one lookup, and `hasOwn` keeps a department named "toString"
 * from picking up a method off the prototype.
 */
const DEPT_ALIAS_LOWER: Map<string, string> = new Map(
  Object.keys(DEPT_ALIAS).map((k) => [k.toLowerCase(), DEPT_ALIAS[k]]),
);
const DEPTS_LOWER: Map<string, string> = new Map(DEPTS.map((d) => [d.toLowerCase(), d]));

/** One spelling for a department, whichever era it was written in. */
export function foldDept(name: string | null | undefined): string {
  const raw = String(name ?? '').trim();
  if (!raw) return '';
  // Squash runs of spaces and slashes so "QA  /  QC" is the same place as "QA / QC".
  const tidy = raw.replace(/\s+/g, ' ');
  // Case-blind: a department typed "SALES AND COORDINATION" is the same place.
  const alias = (Object.prototype.hasOwnProperty.call(DEPT_ALIAS, tidy) ? DEPT_ALIAS[tidy] : '')
    || (Object.prototype.hasOwnProperty.call(DEPT_ALIAS, raw) ? DEPT_ALIAS[raw] : '')
    || DEPT_ALIAS_LOWER.get(tidy.toLowerCase())
    || '';
  if (alias) return alias;
  const builtin = DEPTS_LOWER.get(tidy.toLowerCase());
  if (builtin) return builtin;
  // A department typed by hand keeps its spelling; matching is case-insensitive.
  return tidy;
}

/** True when two department strings name the same place, in any spelling. */
export function sameDept(a: string | null | undefined, b: string | null | undefined): boolean {
  const fa = foldDept(a);
  const fb = foldDept(b);
  return !!fa && fa === fb;
}

// ---------- dates (all dates are plain YYYY-MM-DD, treated as UTC) ----------
export const iso = (d: Date): string => d.toISOString().slice(0, 10);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * A real calendar day as YYYY-MM-DD, or null. `2026-02-31` and `2026-13-01`
 * pass a naive regex, so the month and day are checked against the year's
 * actual calendar (leap years included) before the value is trusted.
 */
export function validDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!DATE_RE.test(s)) return null;
  const y = +s.slice(0, 4);
  const m = +s.slice(5, 7);
  const d = +s.slice(8, 10);
  if (m < 1 || m > 12 || d < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = m === 2 && leap ? 29 : MONTH_DAYS[m - 1];
  return d > max ? null : s;
}

/**
 * Parse a date for the planner. Never returns an Invalid Date: the planner
 * does arithmetic on whatever it is given, so one unparseable value in one row
 * used to throw inside toISOString() and take the whole snapshot down with it.
 * An unusable value is treated as "no date" instead.
 */
export const parse = (s: string): Date => {
  const ok = validDate(s);
  return ok ? new Date(ok + 'T00:00:00Z') : new Date(NaN);
};

/**
 * The shop's own date - not the server's.
 *
 * The Worker runs in UTC, and for five and a half hours every evening in Pune
 * that is *yesterday*. The dashboard said 13 December at 00:27 on the 14th
 * because every "today" in the app was `new Date().toISOString()`: correct on
 * the server's clock, a day behind on the one the shop reads out loud. Between
 * midnight and 05:30 IST that put yesterday's date, yesterday's overdue list and
 * yesterday's mail day on the screen.
 *
 * The app uses Asia/Kolkata as the shop calendar. Callers that explicitly need
 * another calendar can supply a timezone.
 */
export const todayISO = (now: Date = new Date(), tz = 'Asia/Kolkata'): string => zonedNow(tz, now).date;

/**
 * The wall-clock date and hour in a given IANA timezone.
 *
 * The Worker always runs in UTC, but "today" for a person in Pune is not the
 * same day as UTC for five and a half hours every evening, and a digest must
 * land at 09:00 local, not 09:00 UTC. Intl carries the offset rules, so this
 * stays correct across DST and half-hour offsets without a dependency.
 */
export function zonedNow(tz: string, now: Date = new Date()): { date: string; hour: number; minute: number } {
  const zone = String(tz || '').trim() || 'UTC';
  // The shop's own zone has no daylight saving, so its wall clock is the UTC
  // clock plus a fixed offset and needs no Intl formatter at all - the formatter
  // was ~80 microseconds per call and `todayISO()` is called all over a
  // snapshot. Only zones with no DST since 1970 belong in this table; anything
  // else (a workspace on another zone) takes the Intl path below unchanged.
  const FIXED: Record<string, number> = {
    'Asia/Kolkata': 330, 'Asia/Calcutta': 330, 'UTC': 0, 'Etc/UTC': 0, 'Etc/GMT': 0, 'GMT': 0,
  };
  const off = FIXED[zone];
  if (off !== undefined && now.getTime() >= Date.UTC(1970, 0, 1)) {
    const d = new Date(now.getTime() + off * 60000);
    return {
      date: d.toISOString().slice(0, 10),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
    };
  }
  const fmt = (opts: Intl.DateTimeFormatOptions) => {
    const out: Record<string, string> = {};
    for (const part of new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: zone }).formatToParts(now)) {
      if (part.type !== 'literal') out[part.type] = part.value;
    }
    return out;
  };
  let d: Record<string, string>;
  try {
    d = fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    // An unknown zone must not take the cron down; fall back to UTC.
    d = fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
  }
  const hour = Number(d.hour) % 24;
  return {
    date: `${d.year}-${d.month}-${d.day}`,
    hour,
    minute: Number(d.minute),
  };
}

/** True when a workspace's local clock has reached its configured send hour. */
export function digestIsDue(
  settings: Settings,
  now: Date = new Date(),
): { due: boolean; date: string; hour: number; minute: number } {
  const { date, hour, minute } = zonedNow(settings.notify.tz, now);
  // Matched, not split: "09:00" and "9:00" are the same morning, and a stored
  // value that is not a time at all must fall back to 09:00 rather than to
  // midnight - Number('') is 0, which is exactly how a cleared field would send
  // the whole plant's mail at 00:00.
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(settings.notify.digestAt || '').trim());
  const targetH = m ? Math.min(23, Math.max(0, Number(m[1]))) : 9;
  const targetM = m ? Math.min(59, Math.max(0, Number(m[2]))) : 0;
  const nowM = hour * 60 + minute;
  const at = targetH * 60 + targetM;
  // A thirty-minute window rather than a single tick: one missed cron must not
  // cost somebody their whole day's briefing, and the per-person log in
  // mail_log already guarantees the mail itself goes out once.
  return { due: nowM >= at && nowM < at + 30, date, hour, minute };
}

/**
 * Why today gets no briefing, in one word an operator can check.
 *
 * Two reasons, and they are different questions. The weekday grid is the shop's
 * standing week - Sunday off, Saturday half - and a declared holiday is the day
 * the shop is shut even though the grid says open. A briefing on either is a
 * mail that arrives while nobody is in, which is how the one that matters on a
 * working Tuesday gets skimmed.
 */
export function digestOffReason(settings: Settings, today: string): string {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const days = Array.isArray(settings.notify.digestDays) && settings.notify.digestDays.length === 7
    ? settings.notify.digestDays
    : DEFAULT_SETTINGS.notify.digestDays;
  if (!days[weekday]) return `briefing is off on ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekday]}`;
  if ((settings.holidays || []).includes(today)) return 'briefing is off on a declared holiday';
  return '';
}

/**
 * The admin report's own minute, or the briefing's if it was left blank.
 *
 * Same window, same reasons: the report is one mail a day and a missed tick must
 * not lose it.
 */
export function adminReportIsDue(
  settings: Settings,
  now: Date = new Date(),
): { due: boolean; date: string; hour: number; minute: number } {
  const at = settings.notify.adminReportAt || settings.notify.digestAt;
  return digestIsDue({ ...settings, notify: { ...settings.notify, digestAt: at } }, now);
}

/**
 * The line the briefing carries today, if any.
 *
 * One at most, chosen by the day the admin picked. Custom lines win over the
 * app's own; the auto line is only for a workspace that asked for it, and only
 * on a Friday - so a "have a good weekend" cannot arrive on a Tuesday.
 *
 * `recent` is what has already been carried lately (the caller reads it from
 * `notice_used`). A line that went out in the last month is not chosen again
 * while there is another one to choose - the same joke every Monday is the way
 * a light line becomes a reason to filter the sender. When every line has been
 * used, the whole set comes back rather than nothing: silence is worse than a
 * repeat after a month.
 */
export function noticeFor(settings: Settings, weekday: number, date: string, recent: string[] = []): string {
  const used = new Set((recent || []).map(noticeSignature));
  const list = (settings.notify.notices || []).filter((n) => n.on && n.text && n.days.includes(weekday));
  if (list.length) {
    // Stable within the day: the same tick cannot pick a different line on a
    // retry, and two people never get different lines on the same morning.
    const seed = [...date].reduce((a, c) => a + c.charCodeAt(0), 0);
    const fresh = list.filter((n) => !used.has(noticeSignature(n.text)));
    const pool = fresh.length ? fresh : list;
    return pool[seed % pool.length].text;
  }
  if (!settings.notify.noticeAuto || weekday !== 5) return '';
  const fresh = AUTO_NOTICES.filter((line) => !used.has(noticeSignature(line)));
  const pool = fresh.length ? fresh : AUTO_NOTICES;
  const seed = [...date].reduce((a, c) => a + c.charCodeAt(0), 0);
  return pool[seed % pool.length];
}

/**
 * The lines the app offers on a Friday when the workspace asks for one.
 *
 * Written as work advice rather than motivation, because a plant reads a quote
 * as decoration and a concrete habit as something to do. Sunday is never in
 * reach: the check is in the caller, on the weekday, not on the wording.
 */
export const AUTO_NOTICES = [
  'It is Friday. Finish the week with a clear desk - Monday reads what you leave behind.',
  'Friday reminder: an order that ends with a photograph today saves an argument next week.',
  'Almost the weekend. One honest update to the customer today is worth three follow-ups on Monday.',
  'Friday is a good day to write down the one thing that slowed you down this week.',
  'A dispatch signed off today is a Monday nobody has to apologise for.',
  'Before you leave: the next person needs a date, not a status.',
  'Two minutes of notes on a Friday saves a phone call on Monday.',
  'If a customer is waiting on an answer, send the answer you have - not silence.',
  'Check your own steps before the weekend. Somebody else is waiting on one of them.',
  'Clear the small things today. Monday is for the big ones.',
];

/**
 * How a line is compared when deciding whether it has been used.
 *
 * Wording, spacing and case are what change between two copies of the same
 * idea; the comparison has to survive all three or "no repeats" holds only in
 * the exact bytes.
 */
export function noticeSignature(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Dates as day numbers, not Date objects.
 *
 * The planner asks "how many working days between these two dates" once per
 * order per week of the capacity table, and the old loop walked a calendar day
 * at a time with a `Date`, `toISOString()` and a fresh `Set` of holidays on
 * every call - tens of milliseconds of CPU for one dashboard. A day is an
 * integer here: `dayNumber` converts a validated YYYY-MM-DD with the proleptic
 * Gregorian calendar (the same one `Date` uses) and `dayString` converts back,
 * so the arithmetic is identical and allocates nothing.
 */
const DAY_MS = 86400000;

/** Days since 1970-01-01 for a real calendar date, or null. */
function dayNumber(v: unknown): number | null {
  const s = validDate(v);
  if (!s) return null;
  const y = +s.slice(0, 4);
  const m = +s.slice(5, 7);
  const d = +s.slice(8, 10);
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The YYYY-MM-DD for a day number. */
function dayString(n: number): string {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const year = m <= 2 ? y + 1 : y;
  // A date outside the four-digit calendar `validDate` accepts can only come
  // from arithmetic that ran past it (a 9999 date plus days). Fall back to the
  // old Date path so even that answer is the one the app always gave.
  if (year < 0 || year > 9999) return iso(new Date(n * DAY_MS));
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 0 = Sunday .. 6 = Saturday, same as `Date.getUTCDay()`. 1970-01-01 was a Thursday. */
const weekdayOf = (day: number): number => (((day + 4) % 7) + 7) % 7;

/**
 * The two things "is this a working day" depends on, read once per calculation.
 *
 * `offDays` is the distinct weekday numbers Settings switched off - only real
 * numbers in 0..6 can ever equal `getUTCDay()`, which is the matching rule
 * `s.off.includes(dow)` has always had. `holidays` is the declared list, parsed
 * to day numbers so a range no longer walks a calendar to find it.
 */
type WorkCalendar = { offDays: Set<number>; holidays: Set<number> };

function workCalendar(s: Settings): WorkCalendar {
  const offDays = new Set<number>();
  for (const d of s.off || []) {
    if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6) offDays.add(d);
  }
  const holidays = new Set<number>();
  for (const h of s.holidays || []) {
    const day = dayNumber(h);
    if (day !== null) holidays.add(day);
  }
  return { offDays, holidays };
}

const workingDay = (day: number, cal: WorkCalendar): boolean =>
  !cal.offDays.has(weekdayOf(day)) && !cal.holidays.has(day);

/** Add n working days from a day number on a calendar already read. */
function addWorkDays(day: number, n: number, cal: WorkCalendar): number {
  let left = Math.max(0, Math.trunc(n));
  if (left === 0) {
    let guard = 0;
    let d = day;
    while (!workingDay(d, cal) && guard++ < 400) d += 1;
    return d;
  }
  const perWeek = 7 - cal.offDays.size;
  // A calendar with every weekday switched off has no working day to count to:
  // the old loop would spin until the Date overflowed. Return the start day.
  if (perWeek === 0) return day;
  let d = day;
  // Whole weeks are arithmetic; only the declared holidays need a closer look.
  if (cal.holidays.size === 0) {
    const weeks = Math.floor(left / perWeek);
    if (weeks > 0) { d += weeks * 7; left -= weeks * perWeek; }
    if (left === 0) {
      // The landing day can be one of the days off (the jump preserves the
      // weekday of the start). The answer is the last working day at or before
      // it - the day the last counted working day actually fell on.
      while (!workingDay(d, cal) && d > day) d -= 1;
      return d;
    }
  }
  while (left > 0) {
    d += 1;
    if (workingDay(d, cal)) left--;
  }
  return d;
}

/** Working days in the inclusive window [from, to] on a calendar already read. */
function countWorkDays(from: number, to: number, cal: WorkCalendar): number {
  if (from > to) return 0;
  const total = to - from + 1;
  const perWeek = 7 - cal.offDays.size;
  const weeks = Math.floor(total / 7);
  let n = weeks * perWeek;
  // The leftover days are the last `total % 7` of the window; walk just those.
  for (let d = to - (total % 7) + 1; d <= to; d++) {
    if (!cal.offDays.has(weekdayOf(d))) n++;
  }
  // A declared holiday only removes a day that was otherwise a working weekday.
  for (const h of cal.holidays) {
    if (h >= from && h <= to && !cal.offDays.has(weekdayOf(h))) n--;
  }
  return n;
}

export function addDays(s: string, n: number): string {
  const day = dayNumber(s);
  if (day === null) return s;
  // A fractional offset is not a date operation; keep the old Date arithmetic
  // for it rather than quietly rounding a different way.
  if (!Number.isInteger(n)) {
    const d = parse(s);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  }
  return dayString(day + n);
}

/** Days from b to a; NaN inputs would poison every comparison, so return 0. */
export function dayDiff(a: string, b: string): number {
  const da = dayNumber(a);
  const db = dayNumber(b);
  if (da === null || db === null) return 0;
  return da - db;
}

/** Add n working days (n = 0 returns the same date if it is a working day, else next working day). */
export function addWorkingDays(start: string, n: number, s: Settings): string {
  const day = dayNumber(start);
  if (day === null) return start;
  return dayString(addWorkDays(day, n, workCalendar(s)));
}

/** Count working days in the inclusive window [a, b]. */
export function workingDaysBetween(a: string, b: string, s: Settings): number {
  if (!a || !b || a > b) return 0;
  const from = dayNumber(a);
  const to = dayNumber(b);
  if (from === null || to === null) return 0;
  return countWorkDays(from, to, workCalendar(s));
}

/** Monday of the week containing the given date. */
export function weekStart(s: string): string {
  const day = dayNumber(s);
  if (day === null) return s;
  return dayString(day - ((weekdayOf(day) + 6) % 7));
}

// ---------- plan ----------
export type PlanOrder = {
  id: string;
  mt: number | null;
  o_des: number | null;
  o_pro: number | null;
  o_prd: number | null;
  conf_date: string | null;
  due_date: string | null;
  /** When the order itself was put on hold, and why. See schema.ts 29. */
  hold_at?: string | null;
  hold_by?: string | null;
  hold_note?: string | null;
  /** Working days already spent on hold: the plan moves on by this much. */
  hold_days?: number | null;
  /**
   * Working days the customer's TDS & BOM change rounds asked for, summed at
   * each "need changes". The same currency as hold_days and added beside it:
   * revision 2 costs 2 days of the schedule and the whole plan moves on by
   * them. Absent on a row that predates the flow, so it counts as zero.
   */
  tds_days?: number | null;
};

/** Stage keys in the order work flows through them, including the handover. */
export const STAGE_SEQUENCE: StageKey[] = ['sal', 'des', 'apr', 'mat', 'ps', 'pf', 'qc', 'dsp'];

export type Plan = {
  des: string; apr: string; mat: string; ps: string; pf: string; qc: string; dsp: string;
  prodDays: number;
};

export function planOrder(o: PlanOrder, s: Settings): Plan | null {
  if (!validDate(o.conf_date)) return null;
  const cal = workCalendar(s);
  return planOrderOn(o, s, cal);
}

/**
 * The planner's arithmetic on a calendar already read.
 *
 * `capacityPlan` asks for the same plan once per order per week, so it reads
 * Settings' calendar once and hands it down; the public `planOrder` above is
 * this with the calendar built for the call. Same numbers either way - this is
 * the same code, without re-parsing the holiday list ten times per plan.
 */
function planOrderOn(o: PlanOrder, s: Settings, cal: WorkCalendar): Plan | null {
  const conf = dayNumber(o.conf_date);
  if (conf === null) return null;
  const desDay = addWorkDays(conf, o.o_des ?? s.dur.des, cal);
  const aprDay = addWorkDays(desDay, s.dur.apr, cal);
  const matDay = addWorkDays(desDay, o.o_pro ?? s.dur.pro, cal);
  const psDay = addWorkDays(aprDay > matDay ? aprDay : matDay, 1, cal);
  const prodDays = o.o_prd ?? Math.max(1, Math.ceil((o.mt || 0) / (s.cap || 1)));
  const pfDay = addWorkDays(psDay, prodDays - 1, cal);
  const qcDay = addWorkDays(pfDay, s.dur.qc, cal);
  const dspDay = addWorkDays(qcDay, s.dur.dsp, cal);
  // An order that has been on hold once does not lose those days twice: every
  // planned day moves on by the working days it spent stopped. Done steps keep
  // their real dates; what moves is what has not happened yet. The customer's
  // TDS & BOM change rounds are the same currency - each "need changes" adds
  // the days the designer was given, and the whole plan carries them from
  // there. A row that predates the flow has no tds_days and reads as zero.
  const pause = Math.max(0, Math.trunc(Number(o.hold_days) || 0))
    + Math.max(0, Math.trunc(Number(o.tds_days) || 0));
  if (!pause) {
    return {
      des: dayString(desDay), apr: dayString(aprDay), mat: dayString(matDay), ps: dayString(psDay),
      pf: dayString(pfDay), qc: dayString(qcDay), dsp: dayString(dspDay), prodDays,
    };
  }
  const shift = (day: number) => dayString(addWorkDays(day, pause, cal));
  return {
    des: shift(desDay), apr: shift(aprDay), mat: shift(matDay), ps: shift(psDay),
    pf: shift(pfDay), qc: shift(qcDay), dsp: shift(dspDay),
    prodDays,
  };
}

// ---------- live status ----------
export type Actuals = Partial<Record<StageKey, string | null>>;

export type Live = {
  stageNo: number;
  stage: string;
  dept: string;
  head: string;
  stageDue: string | null;
  daysOverdue: number;
  plannedDispatch: string | null;
  forecastDispatch: string | null;
  bufferDays: number | null;
  rag: 'RED' | 'AMBER' | 'GREEN' | 'CLOSED' | 'NOT PLANNED';
  ragLabel: string;
  progress: number;          // 0..100
  dispatchedMt: number;
  balanceMt: number;
  sopFlag: string | null;
  plan: Plan | null;
  /**
   * Days left at each stage: negative means it is already late. This is the
   * "kitne din bache" number, and it is worked out here so the browser never
   * has to redo date maths differently from the server.
   */
  countdown: Partial<Record<StageKey, number | null>>;
  daysLeft: number | null;   // the stage the order is sitting on right now
  /**
   * The whole order, on hold.
   *
   * A step on hold is one step waiting. An order on hold is the customer's site
   * not being ready, and then nothing on it is late, nothing counts down and
   * nobody has to answer a reminder - the plan is still the plan, it is just not
   * running. The day count resumes from today when the hold is released, which
   * is why `holdDays` is kept: it is the reason a late order looks calm.
   */
  held: boolean;
  // Sent only while the hold stands: an order that has never been held must not
  // pay four nulls in a snapshot that carries every order in the book.
  heldAt?: string | null;
  heldBy?: string | null;
  holdNote?: string | null;
  /** Working days this order has spent on hold, counted up to today. */
  holdDays?: number;
};

/**
 * The stage whose action is pending: the first missing actual in SOP order.
 * The sales handover is checked first, so an order that has not been picked up
 * by Sales shows as stage 0 for everyone rather than jumping to Design.
 */
export function currentStageIndex(a: Actuals): number {
  if (!a.sal) return 0;
  if (!a.des) return 1;
  if (!a.apr) return 2;
  if (!a.mat) return 3;
  if (!a.pf) return 4;
  if (!a.qc) return 5;
  if (!a.dsp) return 6;
  return 7;
}

export const STAGE_KEYS_FOR_INDEX: StageKey[] = ['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'];
/** The stage number each pending-step key maps to - read once, not per order. */
const STAGE_NO_FOR_INDEX: number[] = STAGE_KEYS_FOR_INDEX.map(
  (key) => (STAGE_META.find((m) => m.key === key) as { no: number }).no,
);

/**
 * The working day a still-running stage finishes, on the shop calendar.
 *
 * The stage could start no earlier than `anchorDay` (the previous stage's
 * real finish - or, for production, the day the shop actually started).
 * Days worked since then come off the stage's planned span; whatever is
 * left runs from today. A stage whose planned span is already spent gets
 * today: it may be stamped any moment, and promising less than today would
 * invent work nobody has reported. A stage whose anchor is still ahead -
 * it starts when its predecessor finishes - simply runs its full span
 * from there. The answer is always a working day, because addWorkDays
 * only lands on one.
 */
function stageFinishDay(anchorDay: number, todayDay: number, spanDays: number, cal: WorkCalendar): number {
  const span = Math.max(0, Math.trunc(Number(spanDays) || 0));
  if (anchorDay >= todayDay) return addWorkDays(anchorDay, span, cal);
  const worked = countWorkDays(anchorDay + 1, todayDay, cal);
  return addWorkDays(todayDay, Math.max(0, span - worked), cal);
}

/**
 * The forecast dispatch, re-planned from what has actually happened.
 *
 * The old forecast shifted the planned dispatch by the current stage's
 * overdue days, which quietly assumed the stuck stage finishes today and
 * the rest of the chain takes its planned time from there - so a stage
 * that merely started late (all its remaining work still ahead of it)
 * was forecast as if it were nearly done, and the date slipped a day for
 * every day it stayed stuck. This walks the same critical path the plan
 * draws - design, then approval and material side by side, then
 * production, QC, dispatch - but anchors every step to reality: a done
 * step keeps its real finish day, the running step keeps only the
 * working days it has not yet had, and steps not yet reached run their
 * full planned span. Production is the one step with a real start stamp
 * (a.ps), so its worked days are counted from the day work began.
 *
 * Two honest limits, both deliberate. There is no in-stage progress
 * stamp, so a running stage is assumed started when its predecessor
 * finished (production: when a.ps says) - if the shop started later, the
 * forecast is keener than the truth until someone stamps something.
 * And recorded pause days (past holds, TDS rounds) are never given
 * back: with a pause on the order the forecast is never earlier than
 * the old pause-shifted arithmetic put it. Orders on hold today and
 * closed orders keep the old behaviour entirely - while a hold is in
 * force there is no remaining chain worth re-planning.
 */
function replannedDispatchDay(
  o: PlanOrder,
  a: Actuals,
  s: Settings,
  cal: WorkCalendar,
  todayDay: number,
): number | null {
  const confDay = dayNumber(validDate(o.conf_date) || '');
  if (confDay === null) return null;
  const actualDay = (v: string | null | undefined): number | null => {
    const d = validDate(v || null);
    return d ? dayNumber(d) : null;
  };
  const desAnchor = actualDay(a.sal) ?? confDay;
  const desDay = actualDay(a.des) ?? stageFinishDay(desAnchor, todayDay, o.o_des ?? s.dur.des, cal);
  const aprDay = actualDay(a.apr) ?? stageFinishDay(desDay, todayDay, s.dur.apr, cal);
  const matDay = actualDay(a.mat) ?? stageFinishDay(desDay, todayDay, o.o_pro ?? s.dur.pro, cal);
  const prodDays = o.o_prd ?? Math.max(1, Math.ceil((o.mt || 0) / (s.cap || 1)));
  const psAnchor = actualDay(a.ps) ?? addWorkDays(Math.max(aprDay, matDay), 1, cal);
  const pfDay = actualDay(a.pf) ?? stageFinishDay(psAnchor, todayDay, prodDays - 1, cal);
  const qcDay = actualDay(a.qc) ?? stageFinishDay(pfDay, todayDay, s.dur.qc, cal);
  return actualDay(a.dsp) ?? stageFinishDay(qcDay, todayDay, s.dur.dsp, cal);
}

export function liveStatus(
  o: PlanOrder,
  a: Actuals,
  dispatchedMt: number,
  s: Settings,
  heads: Record<string, string> = {},
  today: string = todayISO(),
): Live {
  // The calendar is read once for both questions below - the plan and the days
  // an order has spent on hold - instead of once more inside each.
  const cal = workCalendar(s);
  const plan = planOrderOn(o, s, cal);
  const idx = currentStageIndex(a);
  const stageNo = idx < 7 ? STAGE_NO_FOR_INDEX[idx] : 7;
  const stageName = NUMBERED_STAGES[Math.min(stageNo, 7)].name;
  const dept = NUMBERED_STAGES[Math.min(stageNo, 7)].dept;

  // The handover has no planned date of its own: it is due the moment the
  // order is confirmed, which is exactly what makes it show up as late.
  const dueKey = idx < 7 ? STAGE_KEYS_FOR_INDEX[idx] : null;
  const stageDue = dueKey === 'sal' ? validDate(o.conf_date) : plan && dueKey ? (plan as any)[dueKey] : null;
  const daysOverdue = stageDue ? Math.max(0, dayDiff(today, stageDue)) : 0;

  // The order on hold. Everything the shop reads as "how late is this" is
  // switched off while it stands, and the days it has sat there are counted so
  // the release can put them back on the forecast rather than forgive them.
  const heldAt = validDate(o.hold_at || null);
  const held = !!heldAt && idx !== 7;
  const heldDay = held ? dayNumber(heldAt) : null;
  const todayDay = held ? dayNumber(today) : null;
  const holdDays = heldDay !== null && todayDay !== null ? countWorkDays(heldDay, todayDay, cal) : 0;
  const overdue = held ? 0 : daysOverdue;

  const plannedDispatch = plan ? plan.dsp : null;
  let forecastDispatch = plan
    ? (idx === 7 ? (a.dsp || plan.dsp) : addDays(plan.dsp, daysOverdue + holdDays))
    : null;
  // Except on hold (and when closed), the forecast is the remaining chain
  // re-planned from the actual stamps - see replannedDispatchDay. Pauses
  // already spent stay spent: the re-plan may run later than the old
  // shift, never earlier than it when hold/TDS days are on the order.
  if (plan && idx !== 7 && !held) {
    const replanToday = dayNumber(today);
    const replanned = replanToday !== null ? replannedDispatchDay(o, a, s, cal, replanToday) : null;
    if (replanned !== null) {
      forecastDispatch = dayString(replanned);
      const pause = Math.max(0, Math.trunc(Number(o.hold_days) || 0))
        + Math.max(0, Math.trunc(Number(o.tds_days) || 0));
      if (pause > 0) {
        const previous = plan.dsp ? addDays(plan.dsp, daysOverdue + holdDays) : null;
        if (previous && forecastDispatch < previous) forecastDispatch = previous;
      }
    }
  }
  // A due date that is not a calendar day is no due date; without this, a
  // hand-edited row would make bufferDays NaN and the RAG colour meaningless.
  const dueDate = validDate(o.due_date);
  const bufferDays = plannedDispatch && dueDate ? dayDiff(dueDate, plannedDispatch) : null;

  let rag: Live['rag'];
  if (idx === 7) rag = 'CLOSED';
  else if (!plan) rag = 'NOT PLANNED';
  else if (dueDate && forecastDispatch && forecastDispatch > dueDate) rag = 'RED';
  else if (overdue > 0) rag = 'AMBER';
  else if (bufferDays != null && bufferDays < s.tight) rag = 'AMBER';
  else rag = 'GREEN';

  const ragLabel =
    rag === 'RED' ? 'RED - late'
    : rag === 'AMBER' ? (overdue > 0 ? 'AMBER - delayed' : 'AMBER - tight')
    : rag === 'GREEN' ? 'GREEN - on track'
    : rag === 'CLOSED' ? 'Closed'
    : 'Not planned';

  const done = STAGE_SEQUENCE.filter((k) => (a as any)[k]).length;
  const progress = idx === 7 ? 100 : Math.round((done / STAGE_SEQUENCE.length) * 100);

  const balanceMt = Math.max(0, (o.mt || 0) - dispatchedMt);

  let sopFlag: string | null = null;
  if (a.des && !a.sal) sopFlag = 'Design started before Sales handover';
  else if (a.des && !o.conf_date) sopFlag = 'Design started without ERP confirmation';
  else if (a.ps && !a.apr) sopFlag = 'Production without approved drawing';
  else if (a.dsp && !a.qc) sopFlag = 'Dispatch without QC clearance';

  // Every stage's remaining days, measured from today against its planned date.
  // A done stage keeps null: it has no deadline any more.
  const countdown: Partial<Record<StageKey, number | null>> = {};
  for (const m of STAGE_META) {
    if ((a as any)[m.key]) { countdown[m.key] = null; continue; }
    if (held) { countdown[m.key] = null; continue; }
    const when = m.key === 'sal' ? validDate(o.conf_date) : plan ? (plan as any)[m.key] : null;
    countdown[m.key] = when ? dayDiff(when, today) : null;
  }
  const daysLeft = held ? null : dueKey ? (countdown[dueKey] ?? null) : null;

  return {
    stageNo,
    stage: stageName,
    dept,
    head: heads[dept] || '',
    countdown,
    daysLeft,
    stageDue,
    daysOverdue: overdue,
    ...(held
      ? { held: true, heldAt: heldAt || null, heldBy: o.hold_by || null, holdNote: o.hold_note || null, holdDays }
      : { held: false }),
    plannedDispatch,
    forecastDispatch,
    bufferDays,
    rag,
    ragLabel,
    progress,
    dispatchedMt: Math.round(dispatchedMt * 100) / 100,
    balanceMt: Math.round(balanceMt * 100) / 100,
    sopFlag,
    plan,
  };
}

// ---------- weekly capacity ----------
export type CapacityWeek = {
  start: string;
  end: string;
  workingDays: number;
  capacityMt: number;
  loadMt: number;
  utilisation: number;
  freeMt: number;
  status: 'OVERLOADED' | 'HIGH' | 'OK';
};

export function capacityPlan(
  orders: { o: PlanOrder; a: Actuals; mt: number }[],
  s: Settings,
  weeks = 16,
  today: string = todayISO(),
): CapacityWeek[] {
  const first = weekStart(validDate(today) || todayISO());
  const cal = workCalendar(s);
  // The plan of an order does not depend on which week is being measured, so it
  // is worked out once per order here instead of once per order per week: a
  // fifteen-week table over a hundred and fifty orders used to plan every order
  // sixteen times, and each plan re-read the holiday list ten times over.
  const planned = orders.map(({ o, a, mt }) => ({
    a,
    mt,
    p: (a as any).pf ? null : planOrderOn(o, s, cal),
  }));
  const out: CapacityWeek[] = [];
  const firstDay = dayNumber(first);
  // A plan's start and finish never move between weeks, so they are parsed out
  // of the date strings once instead of once per week.
  const spans = planned
    .filter(({ a, mt, p }) => !(a as any).pf && p && mt)
    .map(({ mt, p }) => {
      const ps = dayNumber((p as Plan).ps);
      const pf = dayNumber((p as Plan).pf);
      return ps === null || pf === null ? null : {
        ps, pf, rate: mt / Math.max(1, (p as Plan).prodDays),
      };
    })
    .filter(Boolean) as { ps: number; pf: number; rate: number }[];
  for (let w = 0; w < weeks && firstDay !== null; w++) {
    const weekStartDay = firstDay + w * 7;
    const weekEndDay = weekStartDay + 6;
    const start = dayString(weekStartDay);
    const end = dayString(weekEndDay);
    // Working days at each day of this week, so the days an order's production
    // overlaps the week is a subtraction instead of a calendar walk.
    const prefix = [0];
    for (let i = 0; i < 7; i++) prefix.push(prefix[i] + (workingDay(weekStartDay + i, cal) ? 1 : 0));
    const workingDays = prefix[7];
    const capacityMt = workingDays * (s.cap || 0);

    let loadMt = 0;
    for (const { ps, pf, rate } of spans) {
      if (pf < weekStartDay || ps > weekEndDay) continue;
      const lo = ps > weekStartDay ? ps : weekStartDay;
      const hi = pf < weekEndDay ? pf : weekEndDay;
      const wd = prefix[hi - weekStartDay + 1] - prefix[lo - weekStartDay];
      if (wd > 0) loadMt += rate * wd;
    }

    const utilisation = capacityMt ? loadMt / capacityMt : 0;
    out.push({
      start,
      end,
      workingDays,
      capacityMt: Math.round(capacityMt * 10) / 10,
      loadMt: Math.round(loadMt * 10) / 10,
      utilisation: Math.round(utilisation * 1000) / 1000,
      freeMt: Math.round((capacityMt - loadMt) * 10) / 10,
      status: utilisation > 1 ? 'OVERLOADED' : utilisation > 0.85 ? 'HIGH' : 'OK',
    });
  }
  return out;
}
