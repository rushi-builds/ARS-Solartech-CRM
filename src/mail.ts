// ---------------------------------------------------------------- the daily briefing
/**
 * One email per person, every working morning, about their own work.
 *
 * The rule behind the shape of it: a person should be able to read the whole
 * thing in about twenty seconds and know exactly three things -
 *   1. what is on me, and how long I have left,
 *   2. what my department is sitting on, and who is late,
 *   3. where every live order stands, in one line each.
 *
 * It is a digest, not a feed. Nobody gets an email per event, because people
 * stop reading those. Anything urgent gets its own short mail, at most once a
 * day per reason, from `buildUrgentMail` below.
 */
import { STAGE_META, foldDept, sameDept, type Settings } from './plan';
import type { EnrichedOrder, User } from './db';

type DigestWork = {
  orderId: string;
  customer: string;
  step: string;        // "Drawing approval"
  dept: string;
  due: string | null;  // planned date for that step
  days: number | null; // negative = late
  rag: string;
};

type DigestDeptRow = {
  orderId: string;
  customer: string;
  step: string;
  assignee: string;
  days: number | null;
  due: string | null;
};

export type DigestPayload = {
  to: string;
  name: string;
  subject: string;
  html: string;
  text: string;
  /** Work, department rows and totals, for the log and for tests. */
  summary: { mine: number; late: number; dueToday: number; deptRows: number; orders: number };
  /**
   * Whether this person has anything of their own to read: a task assigned to
   * them, or something sitting in their department. `orders` does not count -
   * the all-orders table is in every mail, so it would make every mail look
   * worth sending and the check would mean nothing.
   */
  hasWork: boolean;
  /**
   * What the opening line would say without the assistant, and the facts it is
   * allowed to be built from. Handed out rather than consumed so the caller can
   * ask for a reworded version, check it, and rebuild - and so a test can prove
   * the fallback is a complete sentence rather than a fragment.
   */
  focus?: { fallback: string; facts: string[] };
};

const URGENT_LABEL: Record<string, string> = {
  overdue: 'Overdue',
  due_today: 'Due today',
  escalate: 'Escalated',
  assigned: 'New task',
  order: 'New order',
};

/**
 * Department names as typed, mapped to the department that owns a stage.
 *
 * The picker offers "Sales / Coordination" while half the company says "Sales";
 * "Stores" and "Purchase" are the same team for material. Without this, the
 * stage board matched on exact text, so two people doing the same job got
 * different mail depending on which spelling their account was created with.
 */
const DEPT_ALIASES: Record<string, string> = {
  // Store works the material step like Purchase, and keeps its own name on the
  // dropdown: both spellings land on the department that owns `mat`.
  stores: 'Store', store: 'Store', 'store keeper': 'Store', 'store keepers': 'Store',
  purchase: 'Purchase', procurement: 'Purchase',
  sales: 'Sales', coordination: 'Sales', 'sales coordination': 'Sales',
  'sales / coordination': 'Sales',
  // "Sales and Cordination" is how it got typed on the floor. It is Sales, and
  // mail for the hand-over step has to reach those people.
  'sales and coordination': 'Sales', 'sales and cordination': 'Sales',
  'sales cordination': 'Sales', cordination: 'Sales',
  qa: 'QA / QC', qc: 'QA / QC', quality: 'QA / QC', 'qa qc': 'QA / QC', 'qa / qc': 'QA / QC',
  design: 'Design', designs: 'Design', designing: 'Design',
  production: 'Production', 'production planning': 'Production', planning: 'Production',
  'shop floor': 'Production', fabrication: 'Production',
  dispatch: 'Dispatch', packing: 'Dispatch', logistics: 'Dispatch',
};

function stageDeptFor(dept: string): string {
  const raw = String(dept || '').trim();
  if (!raw) return '';
  const key = raw.toLowerCase().replace(/[/&]/g, ' ').replace(/\s+/g, ' ').trim();
  return DEPT_ALIASES[key] || raw;
}

/** Human countdown. Negative is late, zero is today, null is "not planned yet". */
function daysLine(days: number | null): string {
  if (days === null || days === undefined) return 'not planned yet';
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} late`;
  if (days === 0) return 'due today';
  if (days === 1) return '1 day left';
  return `${days} days left`;
}

function daysTone(days: number | null): string {
  if (days === null || days === undefined) return '#6b7280';
  if (days < 0) return '#b42318';
  if (days === 0) return '#b54708';
  if (days <= 1) return '#b54708';
  return '#067647';
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));

/**
 * Where a mail points.
 *
 * The app is a hash-routed single page, so a deep address is the origin plus a
 * `#/...` path: `#/orders/<id>` opens that order, `#/report/order/<id>/sheet`
 * opens its file. Nothing else in a mail is clickable, and nothing in a mail
 * carries a one-time token: a link is safe to forward, because all it does is
 * put the app on the right screen and ask for a sign-in.
 */
export type MailLink = { label: string; url: string; text: string };

const hashUrl = (origin: string, path: string): string =>
  `${String(origin || '').replace(/\/+$/, '')}/#${path.startsWith('/') ? path : '/' + path}`;

/** The order a mail is about, as a link. Empty when the mail is not about one. */
export function orderLink(origin: string, orderId: string | null | undefined): MailLink | null {
  const id = String(orderId || '').trim();
  if (!id || !origin) return null;
  return {
    label: `Open ${id}`,
    url: hashUrl(origin, '/orders/' + encodeURIComponent(id)),
    text: `${origin.replace(/\/+$/, '')}/#/orders/${encodeURIComponent(id)}`,
  };
}

/** A named screen, for mail that is about a place rather than an order. */
export function screenLink(origin: string, path: string, label: string): MailLink | null {
  if (!origin) return null;
  return { label, url: hashUrl(origin, path), text: hashUrl(origin, path) };
}

/**
 * The one button in a mail.
 *
 * A table row, not a floating div: Outlook ignores a padding-only button and
 * stacks a div on its own line, so the button is a link inside a bordered cell
 * with `display:inline-block` - which every client that reads mail at all
 * renders the same way.
 */
/**
 * The envelope every mail in this shop wears.
 *
 * One card, one width, one grey page behind it - the welcome mail the office
 * signed off, in the drawing they sent. What changes from mail to mail is only
 * the words inside: a briefing lists work, an alert lists one order, a welcome
 * lists the way in. Two mails from this CRM must never look like they came from
 * two different companies, so the frame lives here once.
 */
const MAIL_PAGE_OPEN = (max = 600) => `<!doctype html><html><head><meta charset="utf-8">`
  + `<meta name="viewport" content="width=device-width,initial-scale=1"></head>`
  + `<body style="margin:0;padding:24px 12px;background:#eff1f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased">`
  + `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" `
  + `style="max-width:${max}px;margin:0 auto;background:#ffffff;border:1px solid #e3e6ea;border-radius:12px;overflow:hidden">`;
const MAIL_PAGE_CLOSE = `</table></body></html>`;

/** The date a mail is signed with, in the shop's own numbers. */
function mailDay(at?: string, iso = false): string {
  const day = String(at || '').slice(0, 10);
  const stamp = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();
  // The day-first form reads like a letter; the machine form is what the drawn
  // welcome mail carries, so it asks for it by name.
  if (iso) return stamp;
  const [y, m, d] = stamp.split('-');
  return `${d}-${m}-${y}`;
}

/**
 * The same original ARS Solartech logo heads every HTML mail. A public HTTPS
 * image works with inbox image proxies; alt text and the plain-text message
 * remain readable when the recipient chooses not to load remote images.
 */
export function mailHeader(o: { firm: string; origin?: string; label: string; when?: string; isoDay?: boolean }): string {
  const firm = esc(o.firm || 'ARS Solartech');
  let logoOrigin = 'https://cloud.arssolartech.co.in';
  try {
    const url = new URL(String(o.origin || ''));
    if (url.protocol === 'https:') logoOrigin = url.origin;
  } catch { /* Cron or a malformed origin: use the public production asset. */ }
  const mark = `<img src="${esc(logoOrigin)}/mail-logo.png" alt="ARS Solartech" width="120" height="73" style="display:block;width:120px;height:73px;border:0;outline:none;text-decoration:none">`;
  // The faint band the drawing puts behind the mark, so the header reads as a
  // header and not as the first paragraph of the letter.
  return `<tr><td style="padding:16px 26px;border-bottom:1px solid #eef1f4;background:#fbfbfd">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
        <td style="vertical-align:middle;width:1%">${mark}</td>
        <td style="vertical-align:middle;padding-left:12px;font-size:13px;color:#6b7280">·&nbsp; ${esc(o.label)}</td>
        <td align="right" style="vertical-align:middle;font-size:12px;color:#9aa1ab;white-space:nowrap">${esc(mailDay(o.when, o.isoDay))} &nbsp;·&nbsp; ${firm}</td>
      </tr></table>
    </td></tr>`;
}

export function mailButton(link: MailLink | null, caption?: string): string {
  if (!link) return '';
  const under = caption
    ? `<div style="margin-top:12px;font-size:12px;line-height:1.5;color:#6b7280">${esc(caption)}</div>`
    : `<div style="margin-top:12px;font-size:12px;line-height:1.5;color:#9aa1ab">
        Button not opening? <a href="${esc(link.url)}" style="color:#0e7a52;text-decoration:underline;font-weight:600">Click here to open it</a>.
      </div>`;
  // The drawing's key: a pale card with a hairline, dark words, and an arrow.
  // Loud colour belongs to the app, where a button competes with the page; in a
  // mail the only thing next to it is white paper.
  return `<tr><td style="padding:22px 26px 6px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td align="center" bgcolor="#eef1f5" style="border:1px solid #d8dee6;border-radius:9px">
          <a href="${esc(link.url)}" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:600;color:#111827;text-decoration:none;border-radius:9px">${esc(link.label)} &rarr;</a>
        </td>
      </tr></table>
      ${under}
    </td></tr>`;
}

/**
 * The last line of every mail: what it is, who sent it, and that a reply goes
 * nowhere.
 *
 * This is the line the shop asked for, in the words they asked for. The copy is
 * named because the office answers "I never got it" from that inbox, and a
 * person who replies to the sender is told plainly not to.
 */
export function mailFooterLines(o: { cc?: string[]; sentBy?: string } = {}): string {
  const cc = (o.cc || []).filter(Boolean);
  return `<tr><td style="padding:14px 26px;border-top:1px solid #eef1f4;background:#fafbfc">
      <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280">
        If anything looks wrong, reply to the office - this is an automatically generated email, please do not reply to it.
        ${cc.length ? `<br>A copy of this mail has gone to ${esc(cc.join(', '))}.` : ''}
        ${o.sentBy ? `<br>Sent by ${esc(o.sentBy)}.` : ''}
      </p>
    </td></tr>`;
}

/**
 * The line a mail opens with, for the hour it was written for.
 *
 * The briefing is scheduled (`digestAt`), so its greeting follows that hour
 * rather than the clock of whichever isolate ran the sweep. Anything not tied to
 * an hour - a welcome, an alert - says "Hello" instead, because a greeting that
 * names the wrong half of the day is the first thing a person reads and the last
 * thing they believe.
 */
export function greetingAt(at?: string | null): string {
  const hour = Number(String(at || '').split(':')[0]);
  const h = Number.isFinite(hour) ? Math.min(23, Math.max(0, Math.floor(hour))) : 9;
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Works out what one person needs to see, from data the sweep already has.
 *
 * "Mine" is the step the order is actually sitting on, if it is assigned to me.
 * A step I finished is not on my list - chasing finished work is how people
 * learn to ignore email.
 */
/**
 * The pending step of each live order, worked out once for a run of briefings.
 *
 * A digest is written per person and every one of them walks the whole live
 * order book to find `STAGE_META.find(...)` for each order - so thirty people
 * cost thirty walks of the same rows, and each walk ran a linear `find` over
 * the stage list. The run hands the folded map in and each briefing reads its
 * own rows from it in one pass.
 */
export type DigestIndex = {
  rows: {
    order: EnrichedOrder;
    stepKey: string;
    stepLabel: string;
    stepDept: string;
    asg: { sub?: string | null; name?: string | null };
    days: number | null;
    due: string | null;
  }[];
  live: EnrichedOrder[];
};

export function digestIndex(enriched: EnrichedOrder[]): DigestIndex {
  const live = enriched.filter((o) => o.status === 'open' && o.live.rag !== 'CLOSED');
  const rows: DigestIndex['rows'] = [];
  for (const o of live) {
    // The step the order is sitting on right now. `ps` is a start marker, never
    // a pending step, so it is skipped exactly like the planner skips it.
    const pending = STAGE_META.find((m) => m.key !== 'ps' && !(o.a as any)[m.key]);
    if (!pending) continue;
    const stepLabel = pending.key === 'sal' ? 'Order handed over' : pending.label;
    const asg = (o.asg || {})[pending.key] || {};
    const days = (o.live.countdown || {})[pending.key] ?? null;
    const due = pending.key === 'sal' ? o.conf_date : (o.live.plan as any)?.[pending.key] || null;
    rows.push({ order: o, stepKey: pending.key, stepLabel, stepDept: pending.dept, asg, days, due });
  }
  return { rows, live };
}

/**
 * The rows a user's own list and board come from, in one pass over the index.
 * Pure and cheap: it only filters rows already prepared by `digestIndex`.
 */
function digestRowsFor(index: DigestIndex, user: User, deptKey: string, companyBoard: boolean): {
  mine: DigestWork[];
  deptRows: DigestDeptRow[];
} {
  const mine: DigestWork[] = [];
  const deptRows: DigestDeptRow[] = [];
  for (const r of index.rows) {
    const o = r.order;
    if (r.asg.sub && r.asg.sub === user.sub) {
      mine.push({ orderId: o.id, customer: o.customer || o.id, step: r.stepLabel, dept: r.stepDept, due: r.due, days: r.days, rag: o.live.rag });
    }
    // The department board: everything my department is holding, whoever has it.
    // Leadership sees every department, which is the point of leadership.
    // Spelled either way - an old order keeps the department name it was raised
    // with, and "Sales / Coordination" is the same place as "Sales".
    const inMyDept = !!deptKey && sameDept(r.stepDept, deptKey);
    if (companyBoard || inMyDept) {
      deptRows.push({ orderId: o.id, customer: o.customer || o.id, step: r.stepLabel, assignee: r.asg.name || '', days: r.days, due: r.due });
    }
  }
  return { mine, deptRows };
}

export function buildDigest(
  user: User,
  enriched: EnrichedOrder[],
  settings: Settings,
  allUsers: User[],
  today: string,
  /**
   * `first` marks the one briefing somebody gets before they have ever had mail
   * from the CRM. It exists because a new joiner in a quiet department otherwise
   * hears nothing at all for weeks, and nobody discovers their address is wrong.
   * The wording says so, so it does not read like the "nothing on you" mail.
   */
  opts: {
    first?: boolean;
    notice?: string;
    /**
     * One line under the greeting: what to start with, and why.
     *
     * Written by the caller (rules, or the assistant rewording the rules) and
     * handed in already finished. Never supplied by this function, because a
     * mail builder that invents advice is a mail builder that invents facts.
     */
    focus?: string;
    /**
     * The workspace address, so the one button in the mail lands on the app.
     * Absent means no button: a mail with a broken link is worse than a mail
     * that asks you to open the CRM yourself.
     */
    origin?: string;
    /** Pre-folded pending steps for a run of briefings; see `digestIndex`. */
    index?: DigestIndex;
  } = {},
): DigestPayload | null {
  if (!user.email) return null;

  // Roles whose mail shows the whole company's board instead of just their own
  // department. It is a width-of-view setting, not a recipients setting: the
  // person is on this list if they already get mail like everyone else. Being
  // listed here must never be the reason somebody receives a mail.
  const wideRoles = (settings.notify.leadership || []).map((r) => String(r).toLowerCase().trim());
  const seesWholeCompany = wideRoles.includes(String(user.role).toLowerCase());
  const dept = user.dept ? String(user.dept) : '';
  // The department that owns a stage. "Stores" works the material step like
  // Purchase (the permission map does the same), and the names people actually
  // type are folded onto the department that owns the stage: a person added as
  // "Sales" had a permanently empty board next to a colleague added as
  // "Sales / Coordination" whose board worked, which nobody could explain.
  const deptKey = stageDeptFor(dept);

  /**
   * A department can only have a board if a stage belongs to it.
   *
   * "Super Admin", "Management" and "Production Planning" are real departments
   * in the picker and own no stage, so their rows could never be anything but
   * empty. The mail then said "Nothing open in Super Admin" every morning, and
   * on the default "skip people who have nothing to read" that person never
   * received a single briefing - a new joiner added to Super Admin heard nothing
   * from the CRM at all, while everyone in Design or Production got theirs. For
   * them the useful board is the plant, exactly like leadership's.
   */
  // Store owns `mat` the way Purchase does, so its board is the material step
  // rather than the whole plant.
  const stageDepts = new Set(STAGE_META.map((m) => foldDept(m.dept)));
  const deptOnBoard = !!deptKey && (stageDepts.has(deptKey) || deptKey === 'Store');
  /**
   * The planner.
   *
   * "Production Planning" is no longer a department on the dropdown - the plan is
   * part of Production now - but the person doing it plans across the whole
   * plant, so their briefing keeps the company board. Without this, folding the
   * name would quietly take a planner's only reason to open the mail away: they
   * would see Production rows only, and a quiet morning would then skip them
   * entirely on the default setting.
   */
  const isPlanner = /planning/i.test(dept);
  /**
   * Their department owns no stage, so show every department instead.
   *
   * A person with **no** department at all is in the same position: `!deptKey`
   * covers the user row that was created before departments existed (or whose
   * department was cleared). Without it their mail said "· your department" with
   * nothing after the dot and "Nothing open in ." - an empty heading over an
   * empty table, every morning, forever.
   */
  const companyBoard = seesWholeCompany || isPlanner || !deptKey || (!!dept && !deptOnBoard);

  const index = opts.index || digestIndex(enriched);
  const live = index.live;
  const { mine, deptRows } = digestRowsFor(index, user, deptKey, companyBoard);

  // Most urgent first - that is the order people actually work in.
  const byUrgency = (a: { days: number | null }, b: { days: number | null }) =>
    (a.days ?? Number.MAX_SAFE_INTEGER) - (b.days ?? Number.MAX_SAFE_INTEGER);
  mine.sort(byUrgency);
  deptRows.sort(byUrgency);

  const late = mine.filter((m) => (m.days ?? 0) < 0).length;
  const dueToday = mine.filter((m) => m.days === 0).length;

  // A subject that says what is inside, so the inbox is scannable without
  // opening anything. No "IMPORTANT!!" - that trains people to filter you out.
  const bits: string[] = [];
  if (late) bits.push(`${late} late`);
  if (dueToday) bits.push(`${dueToday} due today`);
  // The subject used to look only at the person's own tasks, so somebody whose
  // board is full of other people's work read "Nothing on you" over a mail with
  // two orders in it. Their department's rows count as something to read.
  const subject = opts.first && !mine.length
    ? `First briefing · ${live.length} order${live.length === 1 ? '' : 's'} live`
    : mine.length
    ? `${mine.length} task${mine.length === 1 ? '' : 's'}${bits.length ? ' · ' + bits.join(', ') : ' · on track'}`
    : deptRows.length
      ? `${deptRows.length} order${deptRows.length === 1 ? '' : 's'} on the board${bits.length ? ' · ' + bits.join(', ') : ''}`
      : `Nothing on you · ${live.length} order${live.length === 1 ? '' : 's'} live`;

  const name = (user.name || user.email || 'there').split(/[\s@]/)[0];
  // The board table's heading. It has to describe what is actually inside it:
  // a person whose mail shows every department used to get "PRODUCTION - OPEN
  // WORK" with Design's rows underneath, which reads as a bug. Their own
  // department is still named in the powering table and in the subject.
  const deptLabel = companyBoard ? 'Company' : dept;
  const deptHead = companyBoard ? 'All departments' : deptLabel;
  const deptHint = seesWholeCompany
    ? 'whole company'
    : companyBoard
      ? (dept ? 'no stage of its own - the whole plant' : 'no department set - the whole plant')
      : 'your department';

  // ── HTML ──────────────────────────────────────────────────────────────
  const row = (cells: string[], tone = '#374151') =>
    `<tr>${cells.map((c) => `<td style="padding:9px 10px;border-top:1px solid #eef0f3;font-size:13px;color:${tone}">${c}</td>`).join('')}</tr>`;

  const mineHtml = mine.length
    ? mine.map((m) => row([
        `<b>${esc(m.customer)}</b><br><span style="font-size:11px;color:#6b7280">${esc(m.orderId)}</span>`,
        `${esc(m.step)}<br><span style="font-size:11px;color:#6b7280">${esc(m.dept)}</span>`,
        `<span style="font-size:11px;color:#6b7280">${esc(m.due || '-')}</span>`,
        `<b style="color:${daysTone(m.days)}">${esc(daysLine(m.days))}</b>`,
      ])).join('')
    : `<tr><td colspan="4" style="padding:14px 10px;border-top:1px solid #eef0f3;font-size:13px;color:#067647">Nothing is assigned to you right now.</td></tr>`;

  const deptHtml = deptRows.length
    ? deptRows.slice(0, 24).map((d) => row([
        `<b>${esc(d.customer)}</b><br><span style="font-size:11px;color:#6b7280">${esc(d.orderId)}</span>`,
        esc(d.step),
        d.assignee ? esc(d.assignee) : '<span style="color:#b54708">unassigned</span>',
        `<b style="color:${daysTone(d.days)}">${esc(daysLine(d.days))}</b>`,
      ])).join('')
    : `<tr><td colspan="4" style="padding:14px 10px;border-top:1px solid #eef0f3;font-size:13px;color:#6b7280">Nothing open in ${esc(deptLabel)}.</td></tr>`;

  // Every live order, one line: where it is and what is left on it. This is the
  // "poora order kahan tak hai" part, deliberately compressed.
  const stepLabelById = new Map<string, string>();
  for (const r of index.rows) stepLabelById.set(String(r.order.id), r.stepLabel);
  const allHtml = live
    .slice(0, 30)
    .map((o) => {
      // Same lookup `digestIndex` already made for this order; only an order
      // with every step done (absent from the index) reads "Dispatch done".
      const step = stepLabelById.get(String(o.id)) || 'Dispatch done';
      return row([
        `<b>${esc(o.customer || o.id)}</b><br><span style="font-size:11px;color:#6b7280">${esc(o.id)}</span>`,
        esc(step),
        `${o.live.progress}%`,
        `<b style="color:${daysTone(o.live.daysLeft)}">${esc(daysLine(o.live.daysLeft))}</b>`,
      ]);
    })
    .join('') || `<tr><td colspan="4" style="padding:14px 10px;border-top:1px solid #eef0f3;font-size:13px;color:#6b7280">No live orders.</td></tr>`;

  const head = (title: string, hint = '') =>
    `<tr><td colspan="4" style="padding:18px 10px 6px"><span style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;font-weight:700">${esc(title)}</span>${
      hint ? `<span style="font-size:11px;color:#9aa1ab"> &nbsp;·&nbsp; ${esc(hint)}</span>` : ''
    }</td></tr>`;

  const th = (label: string, align: 'left' | 'right' = 'left') =>
    `<th align="${align}" style="padding:0 10px 6px;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#9aa1ab;font-weight:600;text-align:${align}">${esc(label)}</th>`;

  const html = `${MAIL_PAGE_OPEN()}
    ${mailHeader({ firm: settings.notify.fromName || 'ARS Solartech', origin: opts.origin || '', label: `Daily briefing · ${deptLabel}`, when: today })}
    <tr><td style="padding:20px 22px 6px">
      <h1 style="margin:0 0 6px;font-size:18px;line-height:1.3;color:#111827">${esc(greetingAt(settings.notify.digestAt))}, ${esc(name)}</h1>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#4b5563">
        ${mine.length
          ? `<b>${mine.length}</b> task${mine.length === 1 ? '' : 's'} on you${late ? ` · <b style="color:#b42318">${late} late</b>` : ''}${dueToday ? ` · <b style="color:#b54708">${dueToday} due today</b>` : ''}.`
          : opts.first
            ? 'This is your first briefing - you will get one every working morning.'
            : 'Nothing is assigned to you right now.'}
        ${live.length} order${live.length === 1 ? '' : 's'} live across the plant.
      </p>
      ${opts.focus ? `<p style="margin:10px 0 0;font-size:13px;line-height:1.6;color:#111827;border-left:3px solid #c9d2dd;padding-left:10px">${esc(opts.focus)}</p>` : ''}
    </td></tr>
    <tr><td style="padding:6px 12px 22px">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
        ${head('On you')}
        <tr>${th('Order')}${th('Step')}${th('Planned')}${th('Countdown')}</tr>
        ${mineHtml}
        ${head(deptHead, deptHint)}
        <tr>${th('Order')}${th('Step')}${th('With')}${th('Countdown')}</tr>
        ${deptHtml}
        ${head('All live orders', 'where every order stands')}
        <tr>${th('Order')}${th('At')}${th('Progress')}${th('Countdown')}</tr>
        ${allHtml}
      </table>
    </td></tr>
    ${opts.notice ? `<tr><td style="padding:14px 22px 0">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f7f8fa;border-left:3px solid #c9d2dd;border-radius:4px">
        <tr><td style="padding:11px 13px;font-size:13px;line-height:1.55;color:#374151">${esc(opts.notice)}</td></tr>
      </table>
    </td></tr>` : ''}
    ${mailButton(screenLink(opts.origin || '', '/dashboard', "Open today's board"))}
    <tr><td style="padding:14px 22px;border-top:1px solid #eef0f3;background:#fafbfc;border-radius:0 0 10px 10px">
      <span style="font-size:12px;color:#6b7280">This is the daily briefing - one a day, at ${esc(settings.notify.digestAt || '09:00')} ${esc(settings.notify.tz || 'Asia/Kolkata')}. Open the CRM for the full order, comments and files.
        <br><b>This is an automatically generated email - please do not reply to it.</b></span>
    </td></tr>
  </table>${MAIL_PAGE_CLOSE}`;

  // ── plain text ────────────────────────────────────────────────────────
  const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
  const line = (a: string, b: string, c: string) => `  ${pad(a, 26)} ${pad(b, 20)} ${c}`;
  const text = [
    `${greetingAt(settings.notify.digestAt)}, ${name}`,
    `${today} · ${deptLabel}`,
    ...(opts.notice ? ['', opts.notice] : []),
    ...(opts.first && !mine.length ? ['This is your first briefing - you will get one every working morning.'] : []),
    ...(opts.focus ? ['', opts.focus] : []),
    '',
    'ON YOU',
    mine.length
      ? mine.map((m) => line(m.customer, m.step, daysLine(m.days))).join('\n')
      : '  Nothing is assigned to you right now.',
    '',
    `${(companyBoard ? 'ALL DEPARTMENTS' : deptLabel.toUpperCase())} - OPEN WORK`,
    deptRows.length
      ? deptRows.slice(0, 24).map((d) => line(d.customer, d.step, `${d.assignee || 'unassigned'} · ${daysLine(d.days)}`)).join('\n')
      : '  Nothing open.',
    '',
    'ALL LIVE ORDERS',
    live.length
      ? live.slice(0, 30).map((o) => line(o.customer || o.id, `${o.live.stage}`, `${o.live.progress}% · ${daysLine(o.live.daysLeft)}`)).join('\n')
      : '  None.',
    '',
    'One briefing a day. Open the CRM for the full order.',
    ...(opts.origin ? [hashUrl(opts.origin, '/dashboard')] : []),
    '',
    'This is an automatically generated email - please do not reply to it.',
  ].join('\n');

  // Whether this mail has anything worth opening. A person with neither a
  // department nor a wide view (the owner has dept: null) has an empty board on
  // a morning when nothing is assigned: their department's rows come out empty,
  // so "no work" would be a lie - they are simply the one person who sees the
  // whole plant. For them the signal is the company: any live order at all.
  const seesBoard = companyBoard || !!dept;

  /**
   * The line the mail opens with, without any assistance: the first thing on
   * their list, said plainly. It is a complete sentence on purpose - it is what
   * goes out when the assistant is off, slow, or says something that does not
   * match the facts, which is most of the time.
   */
  const first = mine[0];
  const focusFacts = first
    ? {
        fallback: `Start with ${first.customer} - ${first.step.toLowerCase()} is ${daysLine(first.days).toLowerCase()}${late > 1 ? `, and ${late - 1} more are late` : ''}.`,
        facts: [
          `First task: ${first.step} on ${first.customer} (order ${first.orderId})`,
          `Days left: ${first.days === null ? 'no planned date' : first.days}`,
          `Task is ${daysLine(first.days)}`,
          `Tasks on this person: ${mine.length}`,
          `Late tasks on this person: ${late}`,
          `Due today: ${dueToday}`,
          `Live orders across the plant: ${live.length}`,
        ],
      }
    : undefined;
  const hasWork = mine.length > 0 || (seesBoard ? deptRows.length > 0 : live.length > 0);

  return {
    to: user.email,
    name: user.name || user.email,
    subject,
    html,
    text,
    hasWork,
    summary: { mine: mine.length, late, dueToday, deptRows: deptRows.length, orders: live.length },
    focus: focusFacts,
  };
}

/**
 * The short mail for something that cannot wait for tomorrow.
 *
 * The caller decides how often this may repeat; the mail itself says how late
 * the step is, because "Overdue: Sunrise Solar" that reads exactly the same on
 * day two and day nine tells the reader nothing new.
 */
export function buildUrgentMail(
  user: User,
  title: string,
  body: string,
  orderId: string | null,
  settings: Settings,
  kind: string,
  days?: number,
  /** The workspace address, so the mail can open the order it is about. */
  origin?: string,
): DigestPayload | null {
  if (!user.email) return null;
  const label = URGENT_LABEL[kind] || 'Update';
  const clean = title.replace(/^(Overdue|Due today|Escalated):\s*/i, '');
  const late = typeof days === 'number' && days < 0 ? Math.abs(days) : 0;
  const subject = kind === 'overdue' && late > 1 ? `${label} ${late} days: ${clean}` : `${label}: ${clean}`;
  const name = (user.name || user.email || 'there').split(/[\s@]/)[0];
  const html = `${MAIL_PAGE_OPEN()}
    ${mailHeader({
      firm: settings.notify.fromName || 'ARS Solartech',
      origin: origin || '',
      label: label + (kind === 'overdue' && late > 1 ? ` · ${late} days late` : ''),
      when: '',
    })}
    <tr><td style="padding:22px 26px 0">
      <h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;letter-spacing:-0.01em;color:#111827">${esc(title)}</h1>
      <p style="margin:0;font-size:14px;line-height:1.65;color:#374151">${esc(body)}</p>
      <p style="margin:12px 0 0;font-size:13px;line-height:1.6;color:#6b7280">${name}, open the CRM to act on this.${kind === 'overdue' ? ' You will not get another mail about it this week.' : ''}</p>
    </td></tr>
    ${mailButton(orderLink(origin || '', orderId) || screenLink(origin || '', '/dashboard', 'Open the dashboard'))}
    ${mailFooterLines()}
  </table>${MAIL_PAGE_CLOSE}`;
  return {
    to: user.email,
    name: user.name || user.email,
    subject,
    html,
    text: `${title}\n\n${body}\n\n${orderId ? orderId + '\n' : ''}${(orderLink(origin || '', orderId) || screenLink(origin || '', '/dashboard', 'Open the dashboard'))?.text || ''}\n\nOpen the CRM to act on this.${kind === 'overdue' ? ' You will not get another mail about it this week.' : ''}\n\nThis is an automatically generated email - please do not reply to it.`,
    // An alert exists because there is something to act on, by definition.
    hasWork: true,
    summary: { mine: 1, late: 0, dueToday: 0, deptRows: 0, orders: 0 },
  };
}

// ---------------------------------------------------------------- event mail
/**
 * The short mails for something that just happened: a security fact, a new
 * order, a step that became somebody's turn.
 *
 * One renderer, because they are the same shape - a title, a handful of lines,
 * and one sentence about what to do - and three copies of that shape drift and
 * then look like three different products. What changes between them is the
 * words, and those are decided in `events.ts` and passed in.
 *
 * Deliberately small. An event mail that grows a table is a briefing, and the
 * briefing already exists; this one is read in five seconds on a phone.
 */
export type EventItem = { head: string; sub?: string };

export type EventMailInput = {
  /** `message` is the admin writing to the team from Settings. */
  kind: 'security' | 'sales' | 'turn' | 'message';
  /** The word in the corner: "Security", "New order", "Your turn". */
  label: string;
  subject: string;
  title: string;
  items: EventItem[];
  /** One closing line: what the reader is expected to do, if anything. */
  note?: string;
  /** Shown under the note, in smaller type - where the mail came from. */
  foot?: string;
  /** The order this mail is about, if it is about one - the button opens it. */
  orderId?: string | null;
  /** The workspace address, so the button lands on the app. */
  origin?: string;
};

export function buildEventMail(
  user: User,
  settings: Settings,
  input: EventMailInput,
): DigestPayload | null {
  if (!user.email) return null;
  const name = (user.name || user.email || 'there').split(/[\s@]/)[0];
  const items = (input.items || []).filter((i) => i && i.head).slice(0, 12);
  const note = input.note ? String(input.note) : '';
  const foot = input.foot ? String(input.foot) : '';

  const itemHtml = items.map((i) => `
      <tr><td style="padding:0 0 10px">
        <div style="font-size:13.5px;line-height:1.45;color:#111827;font-weight:600">${esc(i.head)}</div>
        ${i.sub ? `<div style="font-size:12.5px;line-height:1.5;color:#6b7280;margin-top:2px">${esc(i.sub)}</div>` : ''}
      </td></tr>`).join('');

  const html = `${MAIL_PAGE_OPEN()}
    ${mailHeader({ firm: settings.notify.fromName || 'ARS Solartech', origin: input.origin || '', label: input.label, when: '' })}
    <tr><td style="padding:22px 26px 6px">
      <h1 style="margin:0 0 12px;font-size:21px;line-height:1.32;letter-spacing:-0.01em;color:#111827">${esc(input.title)}</h1>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%">${itemHtml}</table>
    </td></tr>
    ${note ? `<tr><td style="padding:2px 26px 16px">
      <p style="margin:0;font-size:14px;line-height:1.65;color:#374151">${esc(note)}</p>
    </td></tr>` : ''}
    ${mailButton(orderLink(input.origin || '', input.orderId) || screenLink(input.origin || '', '/dashboard', 'Open the dashboard'))}
    ${mailFooterLines({ sentBy: foot || undefined })}
  </table>${MAIL_PAGE_CLOSE}`;

  const text = [
    input.title,
    '',
    ...items.map((i) => (i.sub ? `${i.head} - ${i.sub}` : i.head)),
    ...(note ? ['', note] : []),
    '',
    `${name}, this is in the CRM.${foot ? ' ' + foot : ''}`,
    (orderLink(input.origin || '', input.orderId) || screenLink(input.origin || '', '/dashboard', 'Open the dashboard'))?.text || '',
    '',
    'This is an automatically generated email - please do not reply to it.',
  ].join('\n');

  return {
    to: user.email,
    name: user.name || user.email,
    subject: input.subject.slice(0, 160),
    html,
    text,
    hasWork: true,
    summary: { mine: items.length, late: 0, dueToday: 0, deptRows: 0, orders: items.length },
  };
}

// ---------------------------------------------------------------- the admin report
/**
 * The mail the people who run the system get, and nobody else.
 *
 * It exists because four kinds of trouble had no way of reaching anybody:
 * a mail the provider refused, an access request nobody answered, a step with
 * no name against it, and a record missing the field that makes it printable.
 * All four are invisible until somebody opens the app and goes looking, which is
 * exactly what nobody does on a busy morning.
 *
 * Deliberately not a dashboard in an email. A handful of numbers, the items that
 * need a decision, and a link. If there is nothing to decide it says so in the
 * subject and stays short.
 */
export type AdminFacts = {
  /** Everything looked at happened after this instant. */
  since: string;
  signins: { name: string; detail: string; at: string }[];
  requests: { name: string; ask: string; at: string }[];
  mail: {
    sent: number; failed: number;
    failures: { to: string; subject: string; error: string }[];
    /** The addresses the last day went out from, so a misrouted sender is seen. */
    senders: string[];
  };
  risk: { late: number; unassigned: number; worst: { customer: string; step: string; days: number | null }[] };
  gaps: { key: string; label: string; n: number }[];
  volume: { orders: number; dispatches: number; documents: number };
  totals: { people: number; orders: number; customers: number; events: number };
};

export type AdminPayload = { subject: string; html: string; text: string; decisions: number };

const shortDate = (at: string, tz: string): string => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at || '-';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
    }).format(d);
  } catch { return d.toISOString().slice(11, 16); }
};

export function buildAdminReport(
  settings: Settings,
  facts: AdminFacts,
  today: string,
  /** The workspace address, so the report can be opened where it is acted on. */
  origin = '',
): AdminPayload {
  const tz = settings.notify.tz || 'Asia/Kolkata';
  const firm = settings.notify.fromName || 'ARS Solartech';

  const late = facts.risk.late;
  const unassigned = facts.risk.unassigned;
  const gaps = facts.gaps.filter((g) => g.n > 0);
  const failed = facts.mail.failed;
  const requests = facts.requests.length;
  // "Decisions" is the count of things a person has to do something about. It is
  // the number in the subject, so a quiet day is one glance and a busy one is
  // not buried.
  const decisions = requests + (failed ? 1 : 0) + (unassigned ? 1 : 0) + gaps.length;

  const subject = decisions
    ? `System report · ${decisions} thing${decisions === 1 ? '' : 's'} to look at`
    : `System report · all clear`;

  const cell = 'padding:9px 10px;border-top:1px solid #eef0f3;font-size:13px;color:#374151;vertical-align:top';
  const row = (cells: string[]) => `<tr>${cells.map((c) => `<td style="${cell}">${c}</td>`).join('')}</tr>`;
  const head = (title: string, hint = '') =>
    `<tr><td colspan="3" style="padding:18px 10px 6px"><span style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;font-weight:700">${esc(title)}</span>${
      hint ? `<span style="font-size:11px;color:#9aa1ab"> &nbsp;·&nbsp; ${esc(hint)}</span>` : ''
    }</td></tr>`;
  const th = (label: string) =>
    `<th align="left" style="padding:0 10px 6px;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#9aa1ab;font-weight:600">${esc(label)}</th>`;
  const quiet = (text: string, colspan = 3) =>
    `<tr><td colspan="${colspan}" style="padding:12px 10px;border-top:1px solid #eef0f3;font-size:13px;color:#067647">${esc(text)}</td></tr>`;

  const signinRows = facts.signins.length
    ? facts.signins.slice(0, 12).map((e) => row([
      `<b>${esc(e.name || 'someone')}</b>`,
      `<span style="font-size:12px;color:#6b7280">${esc(shortDate(e.at, tz))}</span>`,
      `<span style="font-size:12px;color:#6b7280">${esc(e.detail || '')}</span>`,
    ])).join('')
    : quiet('Nobody signed in over this window.');

  const requestRows = requests
    ? facts.requests.map((r) => row([
      `<b>${esc(r.name || 'someone')}</b>`,
      esc(r.ask || 'access'),
      `<span style="font-size:12px;color:#6b7280">${esc(shortDate(r.at, tz))}</span>`,
    ])).join('')
    : quiet('No access request waiting.');

  const mailRows = facts.mail.failures.length
    ? facts.mail.failures.slice(0, 6).map((f) => row([
      `<b>${esc(f.to || '-')}</b>`,
      `<span style="font-size:12px">${esc(f.subject || '-')}</span>`,
      `<span style="font-size:12px;color:#b42318">${esc(f.error || 'refused')}</span>`,
    ])).join('')
    : quiet('Every mail was accepted by the provider.');

  const worstRows = facts.risk.worst.length
    ? facts.risk.worst.map((w) => row([
      `<b>${esc(w.customer)}</b>`,
      esc(w.step),
      `<b style="color:${(w.days ?? 0) < 0 ? '#b42318' : '#374151'}">${w.days === null ? '-' : w.days < 0 ? `${Math.abs(w.days)} days late` : `${w.days} days left`}</b>`,
    ])).join('')
    : quiet('Nothing late and nothing unassigned.');

  const gapRows = gaps.length
    ? gaps.map((g) => row([`<b>${esc(g.label)}</b>`, `${g.n}`, '<span style="font-size:12px;color:#6b7280">a record that cannot print correctly yet</span>'])).join('')
    : quiet('No gaps in the data.');

  const html = `${MAIL_PAGE_OPEN(640)}
    ${mailHeader({ firm, origin, label: 'Admin report', when: today })}
    <tr><td style="padding:20px 22px 6px">
      <h1 style="margin:0 0 6px;font-size:18px;line-height:1.3;color:#111827">System report</h1>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#4b5563">
        ${decisions
          ? `<b>${decisions}</b> thing${decisions === 1 ? '' : 's'} need${decisions === 1 ? 's' : ''} a decision: ${[
            requests ? `${requests} access request${requests === 1 ? '' : 's'}` : '',
            failed ? `${failed} failed mail${failed === 1 ? '' : 's'}` : '',
            unassigned ? `${unassigned} step${unassigned === 1 ? '' : 's'} with nobody on ${unassigned === 1 ? 'it' : 'them'}` : '',
            gaps.length ? `${gaps.length} gap${gaps.length === 1 ? '' : 's'} in the data` : '',
          ].filter(Boolean).join(' · ')}.`
          : 'Nothing needs a decision. Everything below is for the record.'}
        ${facts.totals.people} people · ${facts.totals.orders} orders · ${facts.totals.customers} customers.
      </p>
    </td></tr>
    <tr><td style="padding:6px 12px 4px">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
        ${head('Sign-ins', 'who was in the app, and when')}
        <tr>${th('Person')}${th('When')}${th('From')}</tr>
        ${signinRows}

        ${head('Waiting on you', 'access requests nobody has answered')}
        <tr>${th('Person')}${th('Asked for')}${th('When')}</tr>
        ${requestRows}

        ${head('Mail', 'what the provider actually accepted')}
        <tr>${th('To')}${th('Subject')}${th('Provider said')}</tr>
        ${mailRows}

        ${head('At risk', `${late} step${late === 1 ? '' : 's'} late · ${unassigned} unassigned`)}
        <tr>${th('Customer')}${th('Step')}${th('Countdown')}</tr>
        ${worstRows}

        ${head('Gaps', 'records that will not print correctly')}
        ${gapRows}

        ${head('The last day', 'what moved')}
        ${row([
          `<b>${facts.volume.orders}</b> new order${facts.volume.orders === 1 ? '' : 's'}`,
          `<b>${facts.volume.dispatches}</b> lorry load${facts.volume.dispatches === 1 ? '' : 's'}`,
          `<b>${facts.volume.documents}</b> document${facts.volume.documents === 1 ? '' : 's'} sent`,
        ])}
        ${row([
          `<b>${facts.mail.sent}</b> mail${facts.mail.sent === 1 ? '' : 's'} accepted`,
          `<b>${facts.mail.failed}</b> refused`,
          `<span style="font-size:12px;color:#6b7280">${esc(facts.mail.senders.length ? 'from ' + [...new Set(facts.mail.senders)].join(', ') : 'no sender recorded')}</span>`,
        ])}
      </table>
    </td></tr>
    ${mailButton(screenLink(origin, '/activity', 'Open the activity log'))}
    <tr><td style="padding:0 26px 4px">
      <p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280">One report a day, to the people who run the workspace. Cloudflare plan usage and billing live in the Cloudflare dashboard - this mail only reports what the app itself can see.</p>
    </td></tr>
    ${mailFooterLines()}
  </table>${MAIL_PAGE_CLOSE}`;

  const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
  const text = [
    `System report - ${today}`,
    decisions ? `${decisions} thing(s) to look at.` : 'Nothing needs a decision.',
    '',
    'SIGN-INS',
    ...(facts.signins.length ? facts.signins.slice(0, 12).map((e) => `  ${pad(e.name || 'someone', 22)} ${shortDate(e.at, tz)}  ${e.detail || ''}`) : ['  nobody']),
    '',
    'WAITING ON YOU',
    ...(requests ? facts.requests.map((r) => `  ${pad(r.name || 'someone', 22)} ${r.ask || 'access'}  ${shortDate(r.at, tz)}`) : ['  no access request waiting']),
    '',
    'MAIL',
    `  ${facts.mail.sent} accepted, ${facts.mail.failed} refused`,
    ...(facts.mail.failures.length ? facts.mail.failures.slice(0, 6).map((f) => `  ${pad(f.to || '-', 24)} ${f.error || 'refused'}`) : []),
    '',
    'AT RISK',
    `  ${late} late, ${unassigned} unassigned`,
    ...(facts.risk.worst.length ? facts.risk.worst.map((w) => `  ${pad(w.customer, 24)} ${pad(w.step, 20)} ${w.days === null ? '-' : w.days < 0 ? `${Math.abs(w.days)} days late` : `${w.days} days left`}`) : []),
    '',
    'GAPS',
    ...(gaps.length ? gaps.map((g) => `  ${pad(g.label, 34)} ${g.n}`) : ['  none']),
    '',
    `The last day: ${facts.volume.orders} new orders, ${facts.volume.dispatches} lorry loads, ${facts.volume.documents} documents sent.`,
    '',
    `Open the CRM for the full list. Cloudflare plan usage and billing are in the Cloudflare dashboard.`,
    ...(origin ? [hashUrl(origin, '/activity')] : []),
    '',
    'This is an automatically generated email - please do not reply to it.',
  ].join('\n');

  return { subject, html, text, decisions };
}

// ---------------------------------------------------------------- the welcome mail
/**
 * The first mail anybody gets from the CRM.
 *
 * It carries four things and nothing else: who added them, what the software is
 * for in four lines, the credentials to sign in with, and one button that lands
 * on the dashboard. Everything else - the order list, the briefing, the alerts -
 * arrives later and only when there is something to say.
 *
 * Two shapes, because there are only two honest ones. A brand new account can be
 * handed the password the admin just typed, since that is the one moment a
 * password exists in readable form. An account that already existed cannot: the
 * database holds a one-way hash, so the mail offers a code to set a new password
 * instead of pretending to know the old one.
 */
export type WelcomeInput = {
  to: string;
  name: string;
  email: string;
  role: string;
  dept: string;
  /** `https://the-workspace` - no trailing slash needed. */
  origin: string;
  /** The password the admin just typed. Only ever available at creation. */
  password?: string | null;
  /** A one-time code, when there is no readable password to send. */
  code?: string | null;
  codeMinutes?: number;
  cc?: string[];
  sentBy?: string;
  /** Who created the account, in words. */
  addedBy?: string;
  firm?: string;
  /** The subject as the office typed it, with {{placeholders}}. */
  subject?: string | null;
  /** The words as the office typed them, with {{placeholders}}. */
  message?: string | null;
  /** The day printed at the top, `YYYY-MM-DD`. Defaults to today. */
  day?: string | null;
};

/**
 * Fill a typed template in for one person.
 *
 * Values are escaped where they land in HTML, and a value that does not exist
 * here is replaced with words rather than left as a placeholder: "Password:
 * {{password}}" must never reach an inbox with the braces still in it.
 */
function fillTemplate(text: string, values: Record<string, string>): string {
  return String(text || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_all, key: string) => {
    const value = values[String(key).toLowerCase()];
    return value === undefined ? '' : value;
  });
}

export type WelcomePayload = {
  to: string;
  subject: string;
  html: string;
  text: string;
  cc: string[];
};

/**
 * What the mail says when the office has not written its own words.
 *
 * "Hello", never "Good morning": a welcome goes out when an account is made,
 * which is as often three in the afternoon as nine in the morning - and a
 * greeting that names the wrong half of the day is the first thing a person
 * reads.
 */
export const WELCOME_WORDS = `Hello, {{name}}

We have launched our new CRM software! - everything about an order (design, approval, material, production, QC and dispatch) now lives in one place, showing only the work that is yours. Your account is ready.`;
const DEFAULT_WORDS = WELCOME_WORDS;

export function buildWelcomeMail(input: WelcomeInput): WelcomePayload {
  const firm = String(input.firm || 'ARS Solartech').trim() || 'ARS Solartech';
  const brand = esc(firm);
  const full = String(input.name || input.email || '').trim();
  const first = (full.split(/[\s@]/)[0] || 'there');
  // The role is stored lowercase (`editor`) and read as a title on every screen,
  // so a mail that said "editor" would look like a different word than the app.
  const role = String(input.role || 'member').trim()
    .replace(/^[a-z]/, (ch) => ch.toUpperCase());
  const dept = String(input.dept || '').trim();
  const origin = String(input.origin || '').replace(/\/+$/, '');
  const signIn = `${origin}/#/dashboard`;
  const password = String(input.password || '');
  const code = String(input.code || '');
  const minutes = Number(input.codeMinutes) || 10;
  const cc = (input.cc || []).filter(Boolean);
  const addedBy = String(input.addedBy || '').trim();

  const values: Record<string, string> = {
    name: full || 'there',
    first_name: first,
    email: esc(input.email),
    role: esc(role),
    department: esc(dept || 'not set yet'),
    workspace: esc(origin || 'ask the office'),
    firm: brand,
    added_by: esc(addedBy || 'The office'),
    // A template that says "Password: {{password}}" must read as a sentence in
    // both shapes: the typed password if this is the moment it exists, and the
    // truth if it does not.
    password: password ? esc(password) : 'set your own with the code below',
    code: code ? esc(code) : '',
    sign_in: esc(signIn),
  };
  const subject = fillTemplate(
    String(input.subject || '').trim() || `Welcome to {{firm}} CRM - your account is ready`,
    { ...values, name: full, first_name: first, email: String(input.email), firm },
  ).replace(/\s+/g, ' ').trim() || `Welcome to ${firm} CRM - your account is ready`;

  // The words. A typed template replaces the built-in paragraph; the facts, the
  // credentials and the button stay, because those are the way in, not copy.
  const typedMessage = String(input.message || '').trim();
  const words = typedMessage
    ? fillTemplate(esc(typedMessage), values)
    : fillTemplate(esc(DEFAULT_WORDS), values);
  // A short first line of the typed words is the headline, which is how the shop
  // wrote it: "Good morning, {{name}}," on its own, then the message. A default
  // greeting is used when the words do not start with one.
  const wordLines = words.split('\n');
  const firstLine = (wordLines.find((l) => l.trim()) || '').trim();
  const headline = firstLine && firstLine.length <= 62 && !firstLine.startsWith('- ')
    ? firstLine.replace(/[,.]$/, '')
    : `Hello ${esc(first)}`;
  const restWords = headline === firstLine.replace(/[,.]$/, '')
    ? wordLines.slice(wordLines.indexOf(wordLines.find((l) => l.trim())) + 1).join('\n').trim()
    : words;
  const bodyWords = restWords.replace(/\n+$/, '');
  const wordBlocks = bodyWords.split(/\n\s*\n/).map((block) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return '';
    if (lines.every((l) => l.startsWith('- '))) {
      return `<ul style="margin:10px 0 0;padding-left:18px">${lines
        .map((l) => `<li style="margin:4px 0;font-size:13px;line-height:1.6;color:#374151">${l.slice(2)}</li>`)
        .join('')}</ul>`;
    }
    // A block that mixes a heading line with bullets keeps the heading on its own.
    const head = lines.filter((l) => !l.startsWith('- '));
    const bullets = lines.filter((l) => l.startsWith('- '));
    return `${head.length ? `<p style="margin:10px 0 0;font-size:13.5px;line-height:1.65;color:#374151">${head.join('<br>')}</p>` : ''}${
      bullets.length ? `<ul style="margin:8px 0 0;padding-left:18px">${bullets
        .map((l) => `<li style="margin:4px 0;font-size:13px;line-height:1.6;color:#374151">${l.slice(2)}</li>`)
        .join('')}</ul>` : ''}`;
  }).filter(Boolean).join('\n');
  // If the template already shows the password or the code, the block below does
  // not print it a second time - it keeps only the warning that this is the one
  // copy, which is the part that must not be lost.
  const repeatsCredential = /\{\{\s*(password|code)\s*\}\}/i.test(typedMessage);
  const link: MailLink | null = origin
    ? { label: 'Log in to Software', url: signIn, text: signIn }
    : null;

  // The sign-in details, in the shape the shop drew: a labelled card, the ID and
  // the password on their own lines, then one line of care. The code shape is the
  // same card with the code where the password would be.
  // Whether the typed words already print these, so the box does not say it twice.
  const wordsHaveId = /\{\{\s*email\s*\}\}/i.test(typedMessage);
  const wordsHaveSecret = /\{\{\s*(password|code)\s*\}\}/i.test(typedMessage);
  const noteLine = 'Keep your credentials safe. You can change your password on the login page anytime.';
  const idRow = `<tr><td style="padding:3px 0;font-size:13px;color:#374151;width:96px">Login ID:</td>`
    + `<td style="padding:3px 0;font-size:13.5px;font-weight:700;color:#111827;word-break:break-all">${esc(input.email)}</td></tr>`;
  const secretRow = password
    ? `<tr><td style="padding:3px 0;font-size:13px;color:#374151">Password:</td>`
      + `<td style="padding:3px 0;font-size:13.5px;font-weight:700;color:#111827">${esc(password)}</td></tr>`
    : `<tr><td style="padding:3px 0;font-size:13px;color:#374151">Set your own:</td>`
      + `<td style="padding:3px 0"><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:18px;font-weight:700;letter-spacing:.22em;color:#111827;background:#ffffff;border:1px solid #dfe4ea;border-radius:6px;padding:4px 10px">${esc(code)}</span></td></tr>`;
  const careLine = password
    ? (wordsHaveSecret
      ? noteLine
      : `<b>Keep your credentials safe.</b> You can change your password on the login page anytime.`)
    : `<b>Save your credentials.</b> The CRM stores passwords scrambled, so an old one cannot be sent again. On the login page press <b>Forgot your password?</b>, enter your email, then this code and a new password. It works once, in the next ${minutes} minutes.`;
  const boxRows = `${wordsHaveId ? '' : idRow}${wordsHaveSecret ? '' : secretRow}`;
  const signInBox = boxRows
    ? `<div style="padding:16px 18px;border:1px solid #e3e7ec;border-radius:12px;background:#f7f8fa">
      <div style="font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;font-weight:700">Your sign-in details</div>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:10px">
        ${boxRows}
      </table>
      <div style="height:1px;background:#e6eaef;margin:12px 0 0"></div>
      <p style="margin:10px 0 0;font-size:11.5px;line-height:1.55;color:#6b7280">${careLine}</p>
    </div>`
    // The words printed the ID and the secret themselves, so the card would be
    // three empty rows. It is not drawn at all.
    : '';
  const wordsSaySave = /(save|keep)\s+(your|them|this)/i.test(typedMessage);
  const looseNote = !signInBox && !wordsSaySave
    ? `<p style="margin:14px 0 0;font-size:11.5px;line-height:1.55;color:#6b7280">${password
      ? '<b>Keep your credentials safe.</b> You can change your password on the login page anytime.'
      : '<b>Save your credentials.</b> The CRM stores passwords scrambled, so an old one cannot be sent again.'}</p>`
    : '';

  // What the software is for, in four lines. Fixed, because it is the product
  // describing itself, not copy somebody should have to retype; the words above
  // it are the office's own.
  const whatRows: [string, string][] = [
    ['Orders', 'Every order with its stage, dates and owner.'],
    ['My work', "Today's steps assigned to you, with a live countdown."],
    ['Documents', 'Invoice, lorry kit and QC sheet, ready to print.'],
    ['Daily briefing', 'One short morning email with only your work'],
  ];

  const html = `${MAIL_PAGE_OPEN()}
    ${mailHeader({ firm, origin, label: 'Welcome to software', when: input.day || '', isoDay: true })}
    <tr><td style="padding:22px 22px 0">
      <h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;letter-spacing:-0.015em;color:#111827">${headline}</h1>
      ${wordBlocks}
    </td></tr>
    ${signInBox ? `<tr><td style="padding:18px 22px 0">${signInBox}</td></tr>` : ''}
    ${looseNote ? `<tr><td style="padding:0 22px">${looseNote}</td></tr>` : ''}
    <tr><td style="padding:22px 22px 0">
      <div style="font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;font-weight:700">What you will find</div>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:6px">
        ${whatRows.map(([k, v], i) => `<tr>
          <td style="padding:10px 0;font-size:12.5px;font-weight:700;color:#111827;width:128px;vertical-align:top;border-top:${i ? '1px solid #eef0f3' : '0'}">${esc(k)}</td>
          <td style="padding:10px 0;font-size:12.5px;line-height:1.55;color:#6b7280;border-top:${i ? '1px solid #eef0f3' : '0'}">${esc(v)}</td>
        </tr>`).join('')}
      </table>
    </td></tr>
    ${mailButton(link, 'Click the button above to open.')}
    ${mailFooterLines()}
  </table>${MAIL_PAGE_CLOSE}`;

  const plainWords = fillTemplate(String(typedMessage || DEFAULT_WORDS)
    .replace(/\{\{\s*password\s*\}\}/gi, password || 'set your own with the code below')
    .replace(/\{\{\s*code\s*\}\}/gi, code || ''),
  { ...values, name: full, first_name: first, email: String(input.email), role, department: dept || 'not set yet', workspace: origin || 'ask the office', firm, added_by: addedBy || 'The office', password: password || 'set your own with the code below', code: code || '' })
    .replace(/\{\{[^}]*\}\}/g, '')
    .trim();
  const text = [
    plainWords || `Welcome, ${first}`,
    '',
    'YOUR ACCOUNT',
    `  Email:      ${input.email}`,
    // The same rule as the HTML: a value the words already print is not printed
    // a second time two lines later.
    ...(repeatsCredential ? [] : [password ? `  Password:   ${password}` : '  Password:   set a new one with the code below']),
    `  Role:       ${role}`,
    `  Department: ${dept || 'not set yet'}`,
    `  Workspace:  ${origin || 'ask the office'}`,
    '',
    password
      ? 'Save this password now - this mail is the only copy. The CRM stores it scrambled, so nobody can read it back for you later.'
      : `Set your password: sign in, press "Forgot your password?", enter ${input.email}, then this code and a new password. The code works once, in the next ${minutes} minutes.`,
    code ? `  Code: ${code}` : '',
    '',
    `Open the dashboard: ${signIn || origin}`,
    '',
    `This is an automatically generated email - please do not reply to it.${cc.length ? ` A copy has gone to ${cc.join(', ')}.` : ''}`,
    `Sent by ${input.sentBy || firm} CRM.`,
  ].filter((l, i, all) => !(l === '' && all[i - 1] === '')).join('\n');

  return { to: input.email, subject, html, text, cc };
}
