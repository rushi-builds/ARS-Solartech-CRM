/**
 * Settings sanitizers: raw JSON from the settings forms in, a safe
 * `Settings` object (or the access-matrix restrictions) out.
 *
 * Extracted verbatim from worker.ts (split slice 2). Pure functions -
 * no DB, no env, no HTTP - which is why this cluster could move
 * before the routes that call it. `sanitizeSettings` is the front
 * door; the `sanitize*` helpers and `restrict*` guards below it are
 * its internals, exported only where a route still calls them.
 */
import { can } from './db';
import { addr } from './mail-send';
import { str, date, deptName } from './helpers';
import {
  ACCESS_ACTIONS, ACCESS_VERSION, ASSIGN_STAGES, CHASE_MODES, DEFAULT_ACCESS,
  DEFAULT_SETTINGS, PAGE_ACTIONS, STAGES, sameDept, withAccessVersion,
} from './plan';
import type { AssignMode, ChaseMode, CompanySettings, Settings } from './plan';

/**
 * Access controls an admin invented - "Login", "Store entry", anything.
 *
 * The key is a slug of the label so the same name always lands on the same tick;
 * the label is what is drawn. Nothing else accepts an arbitrary string, so this
 * is the only door a new permission can come through.
 */
function sanitizeAccessCustom(raw: any): { key: string; label: string; page?: string }[] {
  const out: { key: string; label: string; page?: string }[] = [];
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    const label = String(item?.label ?? item?.key ?? '').trim().slice(0, 40);
    if (!label) continue;
    const key = String(item?.key || label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
    if (!/^[a-z][a-z0-9_]{1,23}$/.test(key)) continue;
    // A built-in action cannot be redefined from here, and two controls cannot
    // share a key: the second one could never be ticked.
    if ((ACCESS_ACTIONS as readonly string[]).includes(key)) continue;
    // Nor can an invented control take the name of a screen: those keys are the
    // app's own, and a second meaning for one of them could never be enforced.
    if ((PAGE_ACTIONS as readonly string[]).includes(key)) continue;
    if (out.some((d) => d.key === key)) continue;
    // The page it was added on, when that page is a real screen. Anything else
    // means "no page of its own", and the card files it under Workspace.
    const page = (PAGE_ACTIONS as readonly string[]).includes(String(item?.page || ''))
      ? String(item.page) : '';
    out.push(page ? { key, label, page } : { key, label });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * The firm, as printed on a tax invoice.
 *
 * A GSTIN is 15 characters in a fixed shape: two digits of state code, the PAN,
 * a serial and a checksum letter. A value that does not fit is not stored as
 * typed - an invoice with a made-up GSTIN is a document somebody can be fined
 * over - it is emptied and the person is told, so the field goes back to being
 * honestly blank instead of confidently wrong.
 */
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
function sanitizeCompany(raw: any): CompanySettings {
  const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const gstin = String(raw?.gstin ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15);
  return {
    name: text(raw?.name, 120) || DEFAULT_SETTINGS.company.name,
    gstin: GSTIN_SHAPE.test(gstin) ? gstin : '',
    // An address keeps its line breaks: two lines on an invoice are two lines.
    address: String(raw?.address ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4).join('\n').slice(0, 300),
    city: text(raw?.city, 60),
    state: text(raw?.state, 60),
    pincode: String(raw?.pincode ?? '').replace(/\D/g, '').slice(0, 6),
    phone: text(raw?.phone, 30),
    email: String(raw?.email ?? '').trim().toLowerCase().slice(0, 120),
    // The blocks under the line items. Kept as typed except for what has a
    // shape (an IFSC is 11 characters, a UPI id has an @ in it); a block nobody
    // filled in prints nothing rather than an empty box.
    bank: {
      name: text(raw?.bank?.name, 80),
      account: text(raw?.bank?.account, 40),
      ifsc: String(raw?.bank?.ifsc ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 11),
      branch: text(raw?.bank?.branch, 80),
      upi: text(raw?.bank?.upi, 60),
    },
    terms: String(raw?.terms ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8).join('\n').slice(0, 1200),
    declaration: String(raw?.declaration ?? '').replace(/\r/g, '').trim().slice(0, 600),
    sendFromName: text(raw?.sendFromName, 80),
    sendFromEmail: String(raw?.sendFromEmail ?? '').trim().toLowerCase().slice(0, 120),
    sendReplyTo: String(raw?.sendReplyTo ?? '').trim().toLowerCase().slice(0, 120),
  };
}

export function companyWarnings(raw: any): string[] {
  const c = raw?.company;
  if (!c || typeof c !== 'object') return [];
  const out: string[] = [];
  const typed = String(c.gstin ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (typed && !GSTIN_SHAPE.test(typed.slice(0, 15))) {
    out.push(`GSTIN "${String(c.gstin).slice(0, 20)}" is not a 15-character GSTIN, so it was left blank.`);
  }
  if (c.email !== undefined && String(c.email).trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.email).trim())) {
    out.push(`"${String(c.email).slice(0, 60)}" is not a valid email, so it was left blank.`);
  }
  for (const [field, label] of [['sendFromEmail', 'sending address'], ['sendReplyTo', 'reply-to address']] as const) {
    const v = String((c as any)[field] ?? '').trim();
    if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) {
      out.push(`The ${label} "${v.slice(0, 60)}" is not a valid email, so it was left blank.`);
    }
  }
  return out;
}

/**
 * Whether two stored values are the same thing.
 *
 * `JSON.stringify` is not a comparison: it is order-sensitive, and a settings
 * object that has been through the database and back can hold the same keys in
 * a different order. That made every save look like a permission change, which
 * turned a security warning into a receipt.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  const canon = (v: any): any => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      const out: Record<string, any> = {};
      for (const k of Object.keys(v).sort()) out[k] = canon(v[k]);
      return out;
    }
    return v === undefined ? null : v;
  };
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

export function sanitizeSettings(raw: any): Settings {
  const d = raw?.dur || {};
  const off = Array.isArray(raw?.off) ? raw.off.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6) : DEFAULT_SETTINGS.off;
  const holidays = Array.isArray(raw?.holidays)
    ? raw.holidays.map((h: any) => date(h)).filter(Boolean).slice(0, 200)
    : [];
  const holidaysDismissed = Array.isArray(raw?.holidaysDismissed)
    ? raw.holidaysDismissed.map((h: any) => date(h)).filter(Boolean).slice(0, 200)
    : [];
  const clamp = (v: any, lo: number, hi: number, dflt: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };
  // Invented controls are validated first: the two lists below have to accept
  // their keys, or every custom tick would be wiped on the next save.
  const customKeys = sanitizeAccessCustom(raw?.accessCustom);
  const allowed = [...(ACCESS_ACTIONS as readonly string[]), ...(PAGE_ACTIONS as readonly string[]),
    ...customKeys.map((d) => d.key)];
  // A tab opened before this build sends the matrix it was written under: its
  // Editor list has no `order` because the tick never governed order back then.
  // Upgrading the *incoming* list, not just the stored one, is what keeps that
  // save from taking order entry away from every Sales editor.
  const sentAccess = raw && raw.access && typeof raw.access === 'object'
    ? withAccessVersion({ access: raw.access, accessVersion: Number(raw.accessVersion || 0) }).access
    : raw?.access;
  return {
    dur: {
      des: Math.round(clamp(d.des, 0, 60, DEFAULT_SETTINGS.dur.des)),
      apr: Math.round(clamp(d.apr, 0, 60, DEFAULT_SETTINGS.dur.apr)),
      pro: Math.round(clamp(d.pro, 0, 120, DEFAULT_SETTINGS.dur.pro)),
      qc: Math.round(clamp(d.qc, 0, 30, DEFAULT_SETTINGS.dur.qc)),
      dsp: Math.round(clamp(d.dsp, 0, 30, DEFAULT_SETTINGS.dur.dsp)),
    },
    cap: clamp(raw?.cap, 0.5, 500, DEFAULT_SETTINGS.cap),
    tight: Math.round(clamp(raw?.tight, 0, 60, DEFAULT_SETTINGS.tight)),
    off: [...new Set(off as number[])].sort(),
    holidays: [...new Set(holidays as string[])].sort(),
    holidaysDismissed: [...new Set(holidaysDismissed as string[])].sort(),
    access: sanitizeAccess(sentAccess, allowed),
    accessVersion: ACCESS_VERSION,
    accessPeople: sanitizePeopleAccess(raw?.accessPeople, allowed),
    // Department rules are stored the way they were typed, then matched by name
    // at every check, so an old spelling in a stored row keeps working.
    accessDept: sanitizeDeptAccess(raw?.accessDept, allowed),
    // What one person may do on a floor that is not their own, and which of
    // those departments their own card shows.
    accessGrants: sanitizeGrants(raw?.accessGrants, allowed),
    profileDepts: sanitizeProfileDepts(raw?.profileDepts),
    accessCustom: customKeys,
    // How long a stage may sit, and how often the people on it hear about it.
    // Both numbers are clamped here because they end up in cron arithmetic: a
    // zero-hour reminder would mail on every tick, and a 900-day grace would
    // quietly switch the chase off for a stage nobody can see is stuck.
    stageSla: STAGES.reduce((out, key) => {
      const row = raw?.stageSla?.[key];
      // Four answers plus the app's own ladder. An older row has no `chase`,
      // so it is read from the cadence it already stored - a workspace that
      // never opened this card keeps chasing exactly as it did.
      const hours = Number(row?.mailEvery);
      const chase: ChaseMode = CHASE_MODES.includes(row?.chase as ChaseMode)
        ? row.chase as ChaseMode
        : (Number.isFinite(hours) && hours === 12 ? 'twice'
          : Number.isFinite(hours) && hours >= 24 ? 'daily' : 'custom');
      out[key] = {
        days: Math.round(clamp(row?.days, 0, 60, DEFAULT_SETTINGS.stageSla[key].days)),
        // 0 is allowed and means "never", which is a real answer on this card.
        mailEvery: Math.round(clamp(row?.mailEvery, 0, 168, DEFAULT_SETTINGS.stageSla[key].mailEvery)),
        chase,
      };
      return out;
    }, {} as Settings['stageSla']),
    // One switch for who gets the work. A workspace that set a step to "least
    // busy" or "a named person" under the old table is reading `true` here even
    // though the key was never written - the same behaviour it was already
    // getting, not a Monday-morning surprise in either direction.
    autoAssign: raw?.autoAssign === true
      || (raw?.autoAssign === undefined
        && ASSIGN_STAGES.some((k) => ['busy', 'named'].includes(String(raw?.assign?.[k]?.mode || '')))),
    // The old per-step rule is still stored and still read back, so a downgrade
    // (or a tab left open over the deploy) sees what it wrote. The screen no
    // longer edits it and nothing assigns from it.
    assign: ASSIGN_STAGES.reduce((out, key) => {
      const row = raw?.assign?.[key];
      const mode = (['off', 'pool', 'busy', 'named'] as AssignMode[])
        .includes(row?.mode as AssignMode) ? row.mode as AssignMode : 'off';
      out[key] = { mode, sub: mode === 'named' ? (str(row?.sub, 60) || null) : null };
      return out;
    }, {} as Settings['assign']),
    notify: {
      email: !!raw?.notify?.email,
      whatsapp: !!raw?.notify?.whatsapp,
      webhook: /^https?:\/\//i.test(String(raw?.notify?.webhook || ''))
        ? String(raw.notify.webhook).trim().slice(0, 400)
        : '',
      escalate: Math.round(clamp(raw?.notify?.escalate, 1, 60, DEFAULT_SETTINGS.notify.escalate)),

      digest: !!raw?.notify?.digest,
      // HH:MM only. Anything else silently keeps the default, which is better
      // than saving a time that will never match the cron's hour check.
      digestAt: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw?.notify?.digestAt || ''))
        ? String(raw.notify.digestAt)
        : DEFAULT_SETTINGS.notify.digestAt,
      // A bad timezone would make every send hour wrong, so it is validated by
      // asking Intl to resolve it, and dropping to the default when it cannot.
      tz: (() => {
        const z = String(raw?.notify?.tz || '').trim().slice(0, 64);
        try {
          new Intl.DateTimeFormat('en-GB', { timeZone: z }).format(new Date());
          return z;
        } catch {
          return DEFAULT_SETTINGS.notify.tz;
        }
      })(),
      urgent: !!raw?.notify?.urgent,
      leadership: Array.isArray(raw?.notify?.leadership)
        ? [...new Set(raw.notify.leadership.map((r: any) => String(r).trim().toLowerCase()).filter(Boolean))].slice(0, 8) as string[]
        : DEFAULT_SETTINGS.notify.leadership,
      // A blocklist: a person who joins tomorrow is on by default. Ids are
      // matched against users.sub, and an unknown id is harmless - it simply
      // mutes nobody, so a deleted user leaves no trap behind.
      mailMute: Array.isArray(raw?.notify?.mailMute)
        ? [...new Set(raw.notify.mailMute.map((v: any) => String(v).trim()).filter(Boolean))].slice(0, 500) as string[]
        : DEFAULT_SETTINGS.notify.mailMute,
      // Absent means on: settings saved before this field existed keep their
      // current behaviour rather than silently starting to skip people.
      digestOnlyWithWork: raw?.notify?.digestOnlyWithWork === undefined
        ? DEFAULT_SETTINGS.notify.digestOnlyWithWork
        : !!raw.notify.digestOnlyWithWork,
      routes: {
        briefing: sanitizeRoute(raw?.notify?.routes?.briefing, raw?.notify?.fromEmail, DEFAULT_SETTINGS.notify.routes.briefing),
        alert: sanitizeRoute(raw?.notify?.routes?.alert, raw?.notify?.alertFromEmail, DEFAULT_SETTINGS.notify.routes.alert),
        admin: sanitizeRoute(raw?.notify?.routes?.admin, '', DEFAULT_SETTINGS.notify.routes.admin),
        accounts: sanitizeRoute(raw?.notify?.routes?.accounts, '', DEFAULT_SETTINGS.notify.routes.accounts),
      },
      // Absent means on: a workspace that has never been asked still gets the
      // one report that surfaces a failed send.
      adminReport: raw?.notify?.adminReport === undefined ? DEFAULT_SETTINGS.notify.adminReport : !!raw.notify.adminReport,
      adminReportAt: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw?.notify?.adminReportAt || ''))
        ? String(raw.notify.adminReportAt)
        : '',
      notices: sanitizeNotices(raw?.notify?.notices),
      noticeAuto: !!raw?.notify?.noticeAuto,
      // Absent means on, for the same reason the admin report is: these only
      // ever fire for something that actually happened, and a workspace saved
      // before the field existed should not silently lose its warnings.
      adminInstant: raw?.notify?.adminInstant === undefined
        ? DEFAULT_SETTINGS.notify.adminInstant
        : !!raw.notify.adminInstant,
      salesMail: raw?.notify?.salesMail === undefined
        ? DEFAULT_SETTINGS.notify.salesMail
        : !!raw.notify.salesMail,
      turnMail: raw?.notify?.turnMail === undefined
        ? DEFAULT_SETTINGS.notify.turnMail
        : !!raw.notify.turnMail,
      // Wording is a preference, not a fact: off means the same mail, plainly
      // written, and it must be switchable without redeploying anything.
      aiWording: raw?.notify?.aiWording === undefined
        ? DEFAULT_SETTINGS.notify.aiWording
        : !!raw.notify.aiWording,
      fromName: String(raw?.notify?.fromName || DEFAULT_SETTINGS.notify.fromName).trim().slice(0, 80),
      fromEmail: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(raw?.notify?.fromEmail || ''))
        ? String(raw.notify.fromEmail).trim().toLowerCase().slice(0, 120)
        : '',
      replyTo: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(raw?.notify?.replyTo || ''))
        ? String(raw.notify.replyTo).trim().toLowerCase().slice(0, 120)
        : '',
      testRecipient: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(raw?.notify?.testRecipient || ''))
        ? String(raw.notify.testRecipient).trim().toLowerCase().slice(0, 120)
        : '',
      alertFromEmail: addr(raw?.notify?.alertFromEmail) || DEFAULT_SETTINGS.notify.alertFromEmail,
      // 0 means unlimited. Anything else is clamped to 1..50: both a typo of 0
      // and a huge number read as "no ceiling", and a ceiling is the only thing
      // this field is for.
      mailLimit: (() => {
        const n = Math.round(Number(raw?.notify?.mailLimit));
        if (!Number.isFinite(n) || n <= 0) return 0;
        return Math.min(50, Math.max(1, n));
      })(),
      // A wrong-length array is ignored rather than half-applied: seven is the
      // whole contract, and a short one would shift every day by one.
      digestDays: Array.isArray(raw?.notify?.digestDays) && raw.notify.digestDays.length === 7
        ? raw.notify.digestDays.map((v: any) => !!v)
        : [...DEFAULT_SETTINGS.notify.digestDays],
      // Absent means on, for the same reason the event switches are: a workspace
      // saved before this field existed still wants its new people to be able to
      // sign in.
      welcomePassword: raw?.notify?.welcomePassword === undefined
        ? DEFAULT_SETTINGS.notify.welcomePassword
        : !!raw.notify.welcomePassword,
      welcomeCc: raw?.notify?.welcomeCc === undefined
        ? DEFAULT_SETTINGS.notify.welcomeCc
        : addr(raw.notify.welcomeCc),
      // While this is on, creating an account mails nobody and the person is
      // marked as still waiting. Adding eleven people in one sitting then costs
      // one honest batch instead of eleven mails in eleven minutes.
      holdWelcome: raw?.notify?.holdWelcome === undefined
        ? DEFAULT_SETTINGS.notify.holdWelcome
        : !!raw.notify.holdWelcome,
      // The office's own words for the welcome mail. Trimmed, capped, and falling
      // back to the built-in copy rather than to an empty mail.
      welcomeSubject: str(raw?.notify?.welcomeSubject, 140) || DEFAULT_SETTINGS.notify.welcomeSubject,
      welcomeMessage: str(raw?.notify?.welcomeMessage, 2000) || DEFAULT_SETTINGS.notify.welcomeMessage,
      // People whose welcome was put off with "Send it later": account ids only,
      // and never more of them than an account list can hold.
      welcomeHold: Array.isArray(raw?.notify?.welcomeHold)
        ? raw.notify.welcomeHold.map((v: any) => str(v, 80))
          .filter((v: string) => !!v && /^[A-Za-z0-9._:@|-]{1,80}$/.test(v))
          .slice(0, 200)
        : [],
    },
    company: sanitizeCompany(raw?.company),
  };
}


/**
 * One sender in the routing table.
 *
 * `legacy` is what the field it replaced held: nothing, if the workspace never
 * touched it, in which case the default stands. A value that is not an address
 * is dropped to the default rather than saved, because a sender nobody can
 * parse is a mail that never leaves.
 */
function sanitizeRoute(raw: any, legacy: unknown, fallback: { from: string; replyTo: string }) {
  const from = addr(raw?.from) || addr(legacy) || fallback.from;
  // Reply-To may be deliberately empty: a notice stream people should not
  // answer is a real choice, and the sender still carries the workspace one.
  const typed = raw?.replyTo === undefined ? '' : String(raw.replyTo ?? '').trim();
  return { from, replyTo: typed ? addr(typed) : '' };
}

/** Saved notices: short lines, real weekdays, at most a dozen. */
function sanitizeNotices(raw: any) {
  if (!Array.isArray(raw)) return [];
  const out: any[] = [];
  for (const item of raw.slice(0, 12)) {
    const text = String(item?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!text) continue;
    const days = Array.isArray(item?.days)
      ? [...new Set(item.days.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
      : [];
    const id = /^n[A-Za-z0-9-]{1,36}$/.test(String(item?.id || '')) ? String(item.id) : 'n' + crypto.randomUUID().slice(0, 8);
    // No days means every working day the briefing runs: the honest reading of
    // "I wrote a line and did not pick a day".
    out.push({ id, text, days: days.length ? days : [1, 2, 3, 4, 5, 6], on: item?.on === undefined ? true : !!item.on });
  }
  return out;
}

/**
 * Who may do what. Owner stays full; a role missing from the payload keeps its
 * default. Any extra key is a custom role added from the matrix.
 */
function sanitizeAccess(raw: any, allowed: string[] = [...ACCESS_ACTIONS, ...(PAGE_ACTIONS as readonly string[])]): Record<string, string[]> {
  const roles = new Set(['owner', 'admin', 'manager', 'editor', 'viewer']);
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(raw)) {
      if (/^[A-Za-z][A-Za-z0-9 &/._-]{0,39}$/.test(key)) roles.add(key);
    }
  }
  const out: Record<string, string[]> = {};
  for (const role of roles) {
    if (role.toLowerCase() === 'owner') continue;
    const given = raw && Array.isArray(raw[role]) ? raw[role].map(String) : null;
    const list = given || (DEFAULT_SETTINGS.access as any)[role] || [];
    out[role] = allowed.filter((a) => list.includes(a));
  }
  // The owner's *actions* are not limited (see `can`), but its screens are ticked
  // by hand in Access control, so its stored list is kept rather than replaced
  // with every action - otherwise the page ticks would be wiped on every save.
  const givenOwner = raw && Array.isArray(raw.owner) ? raw.owner.map(String) : null;
  const ownerList = givenOwner || (DEFAULT_SETTINGS.access as any).owner || [...ACCESS_ACTIONS];
  out.owner = allowed.filter((a) => ownerList.includes(a));
  return out;
}

/**
 * Per-person overrides. A key that is present is a decision for that one
 * account; an empty list is a real decision ("nothing at all"), so the key is
 * kept. Unknown action names are dropped, exactly as they are for roles.
 */
/** Department rules: same shape and same rules as the per-person ones. */
function sanitizeDeptAccess(raw: any, allowed: string[] = [...ACCESS_ACTIONS]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [name, list] of Object.entries(raw)) {
    const dept = deptName(name);
    // An empty list is a decision ("nobody in this department") and is kept.
    if (!dept || !Array.isArray(list)) continue;
    out[dept] = allowed.filter((a) => (list as any[]).map(String).includes(a));
  }
  return out;
}

/**
 * Per-person, per-department ticks.
 *
 * The same allowed keys as every other tick list, the same plausible account id
 * test as a personal list, and a cap on both sides (six floors a person, two
 * hundred people) so a bad or hostile body cannot grow the settings row without
 * bound. A department name is folded the way every other department name is, so
 * "production" and "Production" are one floor here too.
 */
function sanitizeGrants(raw: any, allowed: string[] = [...ACCESS_ACTIONS]): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sub, floors] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9._:@|-]{1,80}$/.test(sub)) continue;
    if (!floors || typeof floors !== 'object' || Array.isArray(floors)) continue;
    const mine: Record<string, string[]> = {};
    let n = 0;
    for (const [name, list] of Object.entries(floors as Record<string, unknown>)) {
      const dept = deptName(name);
      if (!dept || !Array.isArray(list)) continue;
      const keep = (list as unknown[]).map(String);
      mine[dept] = allowed.filter((a) => keep.includes(a));
      n += 1;
      if (n >= 6) break;
    }
    if (Object.keys(mine).length) out[sub] = mine;
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

/**
 * Which departments a person's own card shows.
 *
 * The same account id test and the same six-department cap as the grants, and an
 * empty list is stored as nothing at all: a card with no answer shows everything
 * that person works, which is the only sensible default.
 */
function sanitizeProfileDepts(raw: any): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sub, list] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9._:@|-]{1,80}$/.test(sub)) continue;
    if (!Array.isArray(list)) continue;
    const keep: string[] = [];
    for (const v of list) {
      const dept = deptName(v);
      if (!dept || keep.some((d) => sameDept(d, dept))) continue;
      keep.push(dept);
      if (keep.length >= 6) break;
    }
    if (keep.length) out[sub] = keep;
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

function sanitizePeopleAccess(raw: any, allowed: string[] = [...ACCESS_ACTIONS]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [sub, list] of Object.entries(raw)) {
    // Account ids are opaque strings; anything that is not a plausible one is
    // dropped rather than stored, so a typo cannot sit in the settings forever.
    if (!/^[A-Za-z0-9._:@|-]{1,80}$/.test(sub)) continue;
    if (!Array.isArray(list)) continue;
    const keep = list.map(String);
    out[sub] = allowed.filter((a) => keep.includes(a));
  }
  return out;
}

/** Same role -> same actions, ignoring the order the browser sent them in. */
export function sameAccess(a: Record<string, string[]>, b: Record<string, string[]>): boolean {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const x = [...(a?.[k] || [])].sort().join(',');
    const y = [...(b?.[k] || [])].sort().join(',');
    if (x !== y) return false;
  }
  return true;
}

// Settings a department super admin may not hand out: only someone with the
// Users power can change the powerful roles or these actions.
const POWER_ACTIONS = ['users', 'settings', 'delete', 'approve'];

/**
 * A department super admin without the Users power may edit the matrix, but
 * cannot give power away or take it from the top roles. Their own weaker
 * entries are respected; anything that would *raise* a role is ignored.
 *
 * This used to reset admin/manager to whatever was stored before, so simply
 * saving the planning settings (the client posts the whole matrix) silently
 * demoted every admin. Now a no-op save is a no-op.
 */
export function restrictDeptAccess(before: Record<string, string[]>, next: Record<string, string[]>): Record<string, string[]> {
  const outitem: Record<string, string[]> = {};
  for (const [dept, list] of Object.entries(next)) {
    const kept = before[dept] || [];
    outitem[dept] = list.filter((a) => !POWER_ACTIONS.includes(a) || kept.includes(a));
  }
  return outitem;
}

export function restrictAccess(before: Record<string, string[]>, next: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = { ...next };
  for (const role of ['admin', 'manager']) {
    const kept = before[role] || DEFAULT_ACCESS[role] || [];
    const asked = out[role] || kept;
    // Keep exactly what was stored unless the new list is a strict subset of it.
    out[role] = asked.every((a) => kept.includes(a)) ? asked : kept;
  }
  for (const [role, list] of Object.entries(out)) {
    if (role === 'owner') continue;
    const beforeList = before[role] || [];
    // Powerful actions only survive if they were already there.
    out[role] = list.filter((a) => !POWER_ACTIONS.includes(a) || beforeList.includes(a));
  }
  // The owner's list is not this caller's to touch - it holds the screens an
  // admin ticked for that owner, and the one key that opens Access control.
  out.owner = [...(before.owner || ACCESS_ACTIONS)];
  return out;
}

/**
 * The same "powerful actions only survive if they were already there" rule,
 * applied per person: a department super admin who is not an Admin can hand out
 * stages but cannot hand out Users/Settings/Delete/approval to an account.
 */
export function restrictPeople(before: Record<string, string[]>, next: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [sub, list] of Object.entries(next || {})) {
    const had = before?.[sub] || [];
    out[sub] = list.filter((a) => !POWER_ACTIONS.includes(a) || had.includes(a));
  }
  return out;
}

// ---------------------------------------------------------------- settings
/**
 * Which briefing fields the caller sent but the server would not keep.
 *
 * sanitizeSettings silently falls back to a default for bad input, which is the
 * right thing to store but the wrong thing to hide: the form would show "saved"
 * and the manager would wait for a 6 am mail that is really going out at 9.
 * Returning the list lets the UI say exactly what it refused.
 */
export function notifyWarnings(raw: any): string[] {
  const n = raw?.notify;
  if (!n || typeof n !== 'object') return [];
  const out: string[] = [];
  if (n.digestAt !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(n.digestAt || ''))) {
    out.push(`Send time "${String(n.digestAt).slice(0, 20)}" is not a valid HH:MM, so 09:00 was kept.`);
  }
  if (n.tz !== undefined) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: String(n.tz || '').trim() }).format(new Date());
    } catch {
      out.push(`Unknown time zone "${String(n.tz).slice(0, 40)}", so Asia/Kolkata was kept.`);
    }
  }
  const mail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  for (const k of ['fromEmail', 'replyTo'] as const) {
    const v = String(n[k] ?? '').trim();
    if (v && !mail.test(v)) out.push(`"${v.slice(0, 60)}" is not a valid address for ${k === 'fromEmail' ? 'From address' : 'Reply to'}, so it was left empty.`);
  }
  return out;
}
