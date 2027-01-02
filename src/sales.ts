/**
 * The enquiry, before there is a customer.
 *
 * Everything else in this app starts from an order, and an order starts from a
 * customer who already exists. That is exactly backwards to how the work
 * arrives. Somebody rings up about a 500 kWp shed, a name is written on a pad,
 * and for three weeks nobody knows whether it is a real job or a man thinking
 * out loud. The customer master cannot hold it - a "customer" who never buys is
 * a row somebody has to delete - and the order book refuses it, because there is
 * no PO, no rate and no site.
 *
 * So a lead is its own thing, and it is the only record in this app that may
 * exist without a customer. It carries what the shop actually knows at that
 * moment: whose enquiry it is, how big, roughly what it is worth, where it came
 * from, and the one date that makes it a piece of work rather than a note -
 * when to call them next.
 *
 * Three ideas hold the file together and the rest is arithmetic:
 *
 *  - **A lead has a shape, and the shape has a direction.** `stage` may move
 *    forwards, backwards, or sideways to lost - but it may never leave won or
 *    lost. A won lead is an order; a lost lead is a decision somebody already
 *    took. Reopening either one by editing a field is how two people end up
 *    working the same job twice.
 *
 *  - **A follow-up date is a promise.** "Call them Tuesday" is the only thing
 *    that makes a lead actionable, so it is required from the moment there is a
 *    next step, and the day it passes it becomes overdueness - a number, not a
 *    colour. A list sorted by how late it is, is the whole day's work.
 *
 *  - **Won is not finished.** A lead marked won still has to become a real order
 *    against a real customer, and until it does it is a promise the plant is
 *    not making yet. That gap is why `won` carries `order_id` and why the page
 *    shows won-but-not-converted separately rather than as a win.
 *
 * Pure by design, like `bom.ts`, `pay.ts`, `quote.ts`, `ship.ts` and
 * `outside.ts`: numbers and dates in, numbers and dates out, no database
 * anywhere near it. The screen, the server and the arithmetic test all run this
 * same code, which is the only reason a number on paper can be trusted.
 */

// --------------------------------------------------------------------- stages

/**
 * The funnel, in the order a lead actually travels through it.
 *
 * The shop makes structures; it does not survey sites. There was a "Site measured"
 * stage here and nobody used it, so it is retired: a row that still carries the
 * key is read as Under discussion (see `leadStageOf`).
 */
import { attributor } from './analytics';
import {
  can, dashboard, getLead, getSettings, listLeads, listQuotes, listSalesTargets, logEvent, updateLead,
} from './db';
import type { User } from './db';
import { date, str } from './helpers';
import { guardWrite } from './http-helpers';
import { CHANNELS } from './intake';
import { todayISO } from './plan';
import type { Settings } from './plan';
import { receipt } from './receipt';

export const LEAD_STAGES = [
  {
    key: 'new',
    label: 'New',
    short: 'New',
    note: 'Somebody enquired and nothing has been done about it yet.',
    open: true,
  },
  {
    key: 'contacted',
    label: 'Under discussion',
    short: 'Discussion',
    note: 'They are reachable and the requirement is being discussed.',
    open: true,
  },
  {
    key: 'quoted',
    label: 'Quotation sent',
    short: 'Quoted',
    note: 'The SQ has gone out. Waiting is now the work.',
    open: true,
  },
  {
    key: 'won',
    label: 'Won',
    short: 'Won',
    note: 'They said yes. The order is the next form to fill.',
    open: false,
  },
  {
    key: 'lost',
    label: 'Lost',
    short: 'Lost',
    note: 'They said no, or stopped answering. The reason is the useful part.',
    open: false,
  },
  {
    key: 'closed',
    label: 'Closed',
    short: 'Closed',
    // Not a loss: a wrong number or a duplicate was never a deal, and counting it
    // as one would drag down the win rate of whoever tidied it away.
    note: 'It was never a deal: a wrong number, a duplicate, or not our product.',
    open: false,
  },
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number]['key'];

/** The stage as it is used today. Old rows may carry one that is retired. */
export function leadStageOf(stage: unknown): string {
  return String(stage || '') === 'measured' ? 'contacted' : String(stage || '');
}

/** A lead in play: still being worked. The only kind that can be followed up. */
export function leadIsOpen(stage: string): boolean {
  const key = leadStageOf(stage);
  const found = LEAD_STAGES.find((s) => s.key === key);
  return !!(found && found.open);
}

/** A lead that reached an end. It does not move again (see `leadMayMove`). */
export function leadIsClosed(stage: string): boolean {
  return stage === 'won' || stage === 'lost' || stage === 'closed';
}

export function leadStageLabel(stage: string): string {
  // History keeps the word that was true when it was written.
  if (stage === 'measured') return 'Site measured';
  return LEAD_STAGES.find((s) => s.key === stage)?.label || stage || 'New';
}

/** How far along the funnel a lead is, for sorting and for a bar's width. */
export function leadProgress(stage: string): number {
  const i = LEAD_STAGES.findIndex((s) => s.key === leadStageOf(stage));
  if (i < 0) return 0;
  // `lost` is not "the far end". It is off the funnel, and drawing it as the
  // rightmost step would make a loss look like the most progressed deal.
  if (stage === 'lost' || stage === 'closed') return 0;
  return Math.round((i / LEAD_STAGES.findIndex((s) => s.key === 'won')) * 100);
}

/**
 * May this lead move to that stage?
 *
 * Forwards any number of steps is allowed - a phone call can settle a deal and a
 * shop that forces four clicks through a funnel is a shop that stops recording
 * stages. Backwards is allowed too, because a returned quotation really does put
 * a deal back into discussion, and a field nobody may correct is a field people
 * lie in. What is refused is leaving an end: a won lead is an order and a lost
 * lead is a decision.
 *
 * `correct` is the one way out, for a button pressed by mistake. It is refused
 * once an order hangs on the lead: that is no longer a mistake to undo here.
 */
export function leadMayMove(
  from: string, to: string, opts: { correct?: boolean; orderId?: string | null } = {},
): { ok: boolean; why?: string } {
  if (from === to) return { ok: true };
  // `measured` is retired, not unknown: an old tab may still send it.
  const known = LEAD_STAGES.some((s) => s.key === leadStageOf(to));
  if (!known) return { ok: false, why: `"${to}" is not a stage a lead can be in.` };
  if (leadIsClosed(from) && opts.orderId) {
    return { ok: false, why: `This enquiry is linked to order ${opts.orderId}. Make the change on the order.` };
  }
  if (leadIsClosed(from) && !opts.correct) {
    const label = leadStageLabel(from);
    return {
      ok: false,
      why: from === 'won'
        ? 'This lead is won and is an order now. Put the change on the order, not on the enquiry that produced it.'
        : `This enquiry is ${label.toLowerCase()}. If the customer has come back, add a new enquiry. If it was marked by mistake, correct it with a reason.`,
    };
  }
  if (to === 'won' && from === 'new') {
    // Not an error, a warning worth saying out loud: a win with no contact and
    // no measurement is almost always a mis-click, and if it is real the record
    // simply has an empty history.
    return { ok: true, why: 'Moving straight to won from New. That is allowed, but there is no discussion or quotation on this lead.' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- the sources

/**
 * Where the enquiry came from.
 *
 * The list is short on purpose. It is not a marketing channel taxonomy - it is
 * the answer to one question the shop asks every quarter: which of these ways of
 * getting the phone to ring is worth the money.
 */
export const LEAD_SOURCES = [
  { key: 'indiamart', label: 'IndiaMART', note: 'An IndiaMART enquiry.', pick: true },
  { key: 'website', label: 'Website', note: 'The enquiry form on the site.', pick: true },
  { key: 'whatsapp', label: 'WhatsApp', note: 'They messaged first.', pick: true },
  { key: 'phone', label: 'Phone call', note: 'They rang.', pick: true },
  { key: 'referral', label: 'Reference', note: 'Somebody who knows the shop sent them.', pick: true },
  { key: 'repeat', label: 'Old customer', note: 'They bought before.', pick: true },
  { key: 'exhibition', label: 'Exhibition', note: 'Met at a show.', pick: true },
  { key: 'dealer', label: 'Dealer', note: 'Through somebody who sells on the shop\'s behalf.', pick: true },
  { key: 'other', label: 'Other', note: 'Anything the list does not name; the words go beside it.', pick: true },
  // Not offered any more. Old enquiries still carry them and still read properly.
  { key: 'digital', label: 'Online', note: 'Recorded before the channels were told apart.', pick: false },
  { key: 'walk-in', label: 'Walk-in', note: 'They turned up at the works.', pick: false },
  { key: 'tender', label: 'Tender', note: 'A quoted tender, public or private.', pick: false },
  { key: 'field', label: 'Field visit', note: 'Somebody from the shop found them.', pick: false },
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number]['key'];

export function leadSourceLabel(key: string): string {
  return LEAD_SOURCES.find((s) => s.key === key)?.label || (key || 'Other');
}

// ------------------------------------------------------------------ priority

export const LEAD_PRIORITIES = ['High', 'Medium', 'Low'] as const;

/** Old enquiries were marked Hot, Warm or Cold. Same three steps, plainer words. */
export function leadPriorityOf(v: unknown): string | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const old: Record<string, string> = { hot: 'High', warm: 'Medium', cold: 'Low' };
  return old[t.toLowerCase()] || LEAD_PRIORITIES.find((p) => p.toLowerCase() === t.toLowerCase()) || t;
}

// ------------------------------------------------------------ why it was lost

/**
 * The reasons a deal dies, and they are not interchangeable.
 *
 * A shop that records "lost" and nothing else learns nothing. These eight are
 * chosen so that each one points at a different thing to fix: a rate problem is
 * a pricing decision, a competitor problem is a competitive one, a "no decision"
 * is a follow-up problem, and a site problem is somebody else's delay. Counting
 * them is the only way to find out which of those the month was.
 */
export const LOST_REASONS = [
  { key: 'rate', label: 'Rate too high', fixes: 'Pricing' },
  { key: 'competitor', label: 'Went to a competitor', fixes: 'Offer' },
  { key: 'no-decision', label: 'No response', fixes: 'Follow-up' },
  { key: 'site', label: 'Site not ready', fixes: 'Timing' },
  { key: 'finance', label: 'Their finance fell through', fixes: 'Timing' },
  { key: 'capacity', label: 'We could not take it on', fixes: 'Capacity' },
  { key: 'spec', label: 'Specification did not fit', fixes: 'Product' },
  { key: 'other', label: 'Other', fixes: '-' },
] as const;

/** Why an enquiry was closed without ever being a deal. */
export const CLOSE_REASONS = [
  { key: 'wrong-number', label: 'Wrong number' },
  { key: 'duplicate', label: 'Duplicate' },
  { key: 'cancelled', label: 'Requirement cancelled' },
  { key: 'not-ours', label: 'Not our product' },
  { key: 'other', label: 'Other' },
] as const;

export type LostReason = (typeof LOST_REASONS)[number]['key'];

export function lostReasonLabel(key: string): string {
  return [...LOST_REASONS, ...CLOSE_REASONS].find((r) => r.key === key)?.label || '';
}

/**
 * A loss has to say why.
 *
 * `other` is allowed and so is free text beside it, because the eight will never
 * cover everything - but "lost, no reason" is the row that teaches nothing and
 * it is refused at the door rather than left to be filled in later, which it
 * never is.
 */
export function leadLostProblem(
  reason: string | null | undefined, note?: string | null, stage: 'lost' | 'closed' = 'lost',
): string {
  const key = String(reason || '').trim();
  if (!key) return `Choose a reason for ${stage === 'closed' ? 'Closed' : 'Lost'}.`;
  const list: ReadonlyArray<{ key: string }> = stage === 'closed' ? CLOSE_REASONS : LOST_REASONS;
  if (!list.some((r) => r.key === key)) return `"${key}" is not one of the reasons for ${stage === 'closed' ? 'Closed' : 'Lost'}.`;
  if (key === 'other' && !String(note || '').trim()) return 'For "Other", write what happened in the note.';
  return '';
}

// --------------------------------------------------------------- follow-ups

/** Days from `from` to `to` (both ISO dates). Negative means `to` is in the past. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(String(from).slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(String(to).slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(a) || !isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/** Add days to an ISO date and give back an ISO date, in UTC. */
export function addDays(iso: string, days: number): string {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  if (!isFinite(t)) return String(iso).slice(0, 10);
  return new Date(t + days * 86400000).toISOString().slice(0, 10);
}

export type LeadTouch = {
  stage: string;
  followUpOn?: string | null;
  lastTouchAt?: string | null;
  /**
   * The database spells these the other way, and both spellings are accepted
   * here.
   *
   * This file is pure and has no idea what a row looks like; the caller passes
   * either an object it built or a row straight out of D1. Requiring one spelling
   * meant the screen passed rows and every single lead read as "no follow-up
   * date" - a bug that looked like data loss and was in fact two names for the
   * same field. Accepting both costs one `??` and removes the class of mistake.
   */
  follow_up_on?: string | null;
  last_touch_at?: string | null;
};

/** The follow-up date, whichever way the caller spelled it. */
export function leadDueOn(lead: LeadTouch): string {
  const raw = lead.followUpOn !== undefined && lead.followUpOn !== null
    ? lead.followUpOn
    : lead.follow_up_on;
  return String(raw || '').slice(0, 10);
}

/**
 * How overdue this lead is, in whole days.
 *
 * `null` means there is nothing to be late for - the lead is won or lost, or it
 * has no next date because somebody has not decided one yet. That last case is
 * not a zero: a lead with no follow-up is not "due today", it is a lead going
 * cold, and `leadChase` below names it separately. Collapsing the two is how a
 * call list becomes a list of everything.
 */
export function leadOverdue(lead: LeadTouch, today: string): number | null {
  if (!leadIsOpen(lead.stage)) return null;
  const due = leadDueOn(lead);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const d = daysBetween(due, today);
  return d > 0 ? d : 0;
}

/**
 * What this lead needs from a person, in one word.
 *
 * These are the only four answers the call list can give, and each one has a
 * different action behind it:
 *
 *  - `chase`   - a date has passed; ring them, today.
 *  - `today`   - the date is today.
 *  - `ahead`   - the date is in the future; leave it alone.
 *  - `undated` - a live lead with no next date. Nobody is going to ring them.
 *
 * `undated` is the one that matters most and looks least urgent, which is why it
 * gets its own word rather than being folded into `ahead`.
 */
export type LeadChase = 'chase' | 'today' | 'ahead' | 'undated' | 'closed';

export function leadChase(lead: LeadTouch, today: string): LeadChase {
  if (!leadIsOpen(lead.stage)) return 'closed';
  const due = leadDueOn(lead);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return 'undated';
  const d = daysBetween(today, due);
  if (d < 0) return 'chase';
  if (d === 0) return 'today';
  return 'ahead';
}

/**
 * The order the call list is drawn in: the latest first, then today, then the
 * undated, then what is still ahead.
 *
 * `undated` sorts above `ahead` on purpose. A lead with a date three weeks out
 * is being worked; a lead with no date is not, and the whole point of the list
 * is to put the second kind in front of somebody before it quietly expires.
 */
const CHASE_ORDER: Record<LeadChase, number> = { chase: 0, today: 1, undated: 2, ahead: 3, closed: 4 };

export function leadSortKey(lead: LeadTouch, today: string): number {
  return CHASE_ORDER[leadChase(lead, today)];
}

// ------------------------------------------------------------------- value

export type LeadMoney = {
  kwp?: number | null;
  value?: number | null;
  /** What a quotation for this lead actually came to, when one went out. */
  quoted?: number | null;
  /** The price given to the customer, per kg or per kW, and the steel in MT. */
  rate_kg?: number | null;
  rate_kw?: number | null;
  mt?: number | null;
};

/**
 * What this lead is worth, in rupees, and where the number came from.
 *
 * Three answers, best first, and the source is returned with the number because
 * a total built from three different kinds of guess must not be presented as if
 * it were one kind of fact:
 *
 *  - `quoted`   - a quotation went out; that is the number the customer saw.
 *  - `rate`     - the price per kg or per kW told to the customer, times the
 *                 size. Per kg wins when both are there: steel is what is sold.
 *  - `estimate` - the rep typed a value.
 *  - `kwp`      - nothing else, so the shop's own rate per kWp is applied.
 *
 * The rate is passed in rather than compiled in: it changes, it is the shop's
 * commercial decision, and hard-coding it would make this file wrong the moment
 * the price list moved.
 */
export function leadValue(
  lead: LeadMoney,
  ratePerKwp: number,
): { amount: number; source: 'quoted' | 'rate' | 'estimate' | 'kwp' | 'none' } {
  const quoted = Number(lead.quoted);
  if (isFinite(quoted) && quoted > 0) return { amount: round2(quoted), source: 'quoted' };
  const pos = (v: unknown) => (Number(v) > 0 && isFinite(Number(v)) ? Number(v) : 0);
  if (pos(lead.rate_kg) && pos(lead.mt)) return { amount: round2(pos(lead.rate_kg) * pos(lead.mt) * 1000), source: 'rate' };
  if (pos(lead.rate_kw) && pos(lead.kwp)) return { amount: round2(pos(lead.rate_kw) * pos(lead.kwp)), source: 'rate' };
  const typed = Number(lead.value);
  if (isFinite(typed) && typed > 0) return { amount: round2(typed), source: 'estimate' };
  const kwp = Number(lead.kwp);
  const rate = Number(ratePerKwp);
  if (isFinite(kwp) && kwp > 0 && isFinite(rate) && rate > 0) {
    return { amount: round2(kwp * rate), source: 'kwp' };
  }
  return { amount: 0, source: 'none' };
}

export function round2(n: number): number {
  if (!isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

// ------------------------------------------------------------------- targets

/** One month's target for one person, or for the whole shop when `sub` is ''. */
export type Target = { sub: string; month: string; amount: number };

/** 'YYYY-MM' from an ISO date. The month a booking counts in is the date it was booked. */
export function monthOf(iso: string): string {
  return String(iso || '').slice(0, 7);
}

/**
 * Progress against a target, with the two numbers a shop actually argues about.
 *
 * `pace` is what the month says should have been booked by `today` if the target
 * were spread evenly - so on the 10th of a 30-day month, a third. It is a crude
 * instrument and it is still the right one: it turns "we are at 40%" into "we
 * are behind" or "we are ahead", which is the only form anybody acts on.
 *
 * The days come from the calendar, not from 30: February is shorter and a month
 * that ends on the 28th has to be able to reach its target.
 */
export function targetPace(target: number, booked: number, month: string, today: string) {
  const days = daysInMonth(month);
  const day = monthOf(today) === month ? Number(String(today).slice(8, 10)) : 0;
  const elapsed = day > 0 ? day : days;
  const expected = days > 0 ? round2((Number(target) || 0) * (elapsed / days)) : 0;
  const amount = Number(target) || 0;
  const got = Number(booked) || 0;
  return {
    target: amount,
    booked: round2(got),
    left: round2(Math.max(0, amount - got)),
    pct: amount > 0 ? Math.round((got / amount) * 100) : 0,
    expected,
    // Positive means ahead of pace, negative means behind it. Named so a screen
    // cannot show the sign the wrong way round.
    ahead: round2(got - expected),
    days,
    elapsed,
  };
}

export function daysInMonth(month: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return 0;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
}

// ------------------------------------------------------------------- the funnel

/**
 * Read a field that may arrive in either spelling.
 *
 * This file is pure, so it is handed both objects it built and rows straight out
 * of D1 - and those disagree: `orderId` here, `order_id` there. Two separate
 * bugs came from exactly that (`follow_up_on` and `order_id`), each one looking
 * like lost data. Rather than fix them one at a time and wait for the third, the
 * snake_case spelling is accepted everywhere it is read.
 */
function field(row: any, camel: string, snake: string): any {
  if (!row) return undefined;
  if (row[camel] !== undefined && row[camel] !== null) return row[camel];
  return row[snake];
}

export type LeadRow = LeadTouch & {
  id: string;
  stage: string;
  source?: string | null;
  owner?: string | null;
  customer?: string | null;
  project?: string | null;
  kwp?: number | null;
  value?: number | null;
  quoted?: number | null;
  orderId?: string | null;
  lostReason?: string | null;
  createdAt?: string | null;
  closedAt?: string | null;
};

/**
 * The funnel, counted - and the one number that is easy to get wrong.
 *
 * `inPlay` is the open leads only. A board that adds won and lost into the same
 * total as open work says the pipeline is bigger than it is, every month, by
 * exactly the amount the shop has already decided. So they are counted apart and
 * the value is reported per stage, not pooled.
 */
export function leadFunnel(leads: LeadRow[], today: string, ratePerKwp: number) {
  const by: Record<string, { count: number; amount: number }> = {};
  for (const s of LEAD_STAGES) by[s.key] = { count: 0, amount: 0 };
  let inPlay = 0;
  let inPlayAmount = 0;
  let won = 0;
  let wonAmount = 0;
  let lost = 0;
  let undated = 0;
  let overdue = 0;
  let dueToday = 0;

  for (const lead of leads) {
    const known = leadStageOf(lead.stage);
    const stage = LEAD_STAGES.some((s) => s.key === known) ? known : 'new';
    const money = leadValue(lead as any, ratePerKwp);
    if (!by[stage]) by[stage] = { count: 0, amount: 0 };
    by[stage].count += 1;
    by[stage].amount = round2(by[stage].amount + money.amount);
    if (leadIsOpen(stage)) {
      inPlay += 1;
      inPlayAmount = round2(inPlayAmount + money.amount);
      const chase = leadChase(lead, today);
      if (chase === 'undated') undated += 1;
      if (chase === 'chase') overdue += 1;
      if (chase === 'today') dueToday += 1;
    } else if (stage === 'won') {
      won += 1;
      wonAmount = round2(wonAmount + money.amount);
    } else if (stage === 'lost') {
      lost += 1;
    }
  }

  const decided = won + lost;
  return {
    by,
    inPlay,
    inPlayAmount,
    won,
    wonAmount,
    lost,
    // A win rate over one decided deal is 100% and means nothing, so the count
    // is returned beside it and the screen is expected to say when it is thin.
    winRate: decided > 0 ? Math.round((won / decided) * 100) : null,
    decided,
    undated,
    overdue,
    dueToday,
  };
}

/** The reason a loss is counted under, defaulted so the tally never has a hole. */
export function lostBreakdown(leads: LeadRow[]) {
  const counts: Record<string, number> = {};
  for (const r of LOST_REASONS) counts[r.key] = 0;
  for (const lead of leads) {
    if (lead.stage !== 'lost') continue;
    const key = String(field(lead, 'lostReason', 'lost_reason') || 'other');
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

/** One rep's month: leads taken, quotes sent, deals won, and what came of them. */
export type RepLine = {
  owner: string;
  name: string;
  leads: number;
  open: number;
  quoted: number;
  won: number;
  lost: number;
  wonAmount: number;
  inPlayAmount: number;
  winRate: number | null;
};

export function repScoreboard(leads: LeadRow[], today: string, ratePerKwp: number): RepLine[] {
  const map = new Map<string, RepLine>();
  for (const lead of leads) {
    const key = String(lead.owner || '').trim() || '(nobody)';
    if (!map.has(key)) {
      map.set(key, {
        owner: key, name: key, leads: 0, open: 0, quoted: 0, won: 0, lost: 0,
        wonAmount: 0, inPlayAmount: 0, winRate: null,
      });
    }
    const line = map.get(key)!;
    const money = leadValue(lead as any, ratePerKwp);
    line.leads += 1;
    // A lead that reached `quoted` counts as a quote sent even if it later won
    // or lost: the work of quoting it happened either way, and a scoreboard that
    // hides the quotes behind the outcome rewards only the wins.
    const stageIdx = LEAD_STAGES.findIndex((s) => s.key === lead.stage);
    const quotedIdx = LEAD_STAGES.findIndex((s) => s.key === 'quoted');
    const ended = lead.stage === 'lost' || lead.stage === 'closed';
    if (ended ? lead.quoted : stageIdx >= quotedIdx) line.quoted += 1;
    if (leadIsOpen(lead.stage)) {
      line.open += 1;
      line.inPlayAmount = round2(line.inPlayAmount + money.amount);
    } else if (lead.stage === 'won') {
      line.won += 1;
      line.wonAmount = round2(line.wonAmount + money.amount);
    } else if (lead.stage === 'lost') {
      line.lost += 1;
    }
  }
  const rows = [...map.values()];
  for (const line of rows) {
    const decided = line.won + line.lost;
    line.winRate = decided > 0 ? Math.round((line.won / decided) * 100) : null;
  }
  // The busiest first, then the biggest. A scoreboard sorted by name hides the
  // person who is not working, which is the row somebody opens it to find.
  rows.sort((a, b) => (b.wonAmount - a.wonAmount) || (b.leads - a.leads) || a.name.localeCompare(b.name));
  void today;
  return rows;
}

// ------------------------------------------------------------------- checks

/**
 * What is wrong with this lead, if anything.
 *
 * Returned as a list rather than one at a time so the screen can show every
 * problem in one pass - being told about three missing fields one save apart is
 * how a form gets abandoned. Empty list means it is good to save.
 */
export function leadProblems(lead: Partial<LeadRow> & { customer?: string | null; prospect?: string | null }): string[] {
  const out: string[] = [];
  const name = String((lead as any).prospect || lead.customer || '').trim();
  if (!name) out.push('Who is it? A lead needs a name - the company, or the person who rang.');
  const stage = leadStageOf(lead.stage) || 'new';
  if (!LEAD_STAGES.some((s) => s.key === stage)) {
    out.push(`"${stage}" is not a stage a lead can be in.`);
  }
  const kwp = Number(lead.kwp);
  if (lead.kwp != null && String(lead.kwp) !== '' && (!isFinite(kwp) || kwp < 0)) {
    out.push('The size has to be a number of kWp, or left empty.');
  }
  const value = Number(lead.value);
  if (lead.value != null && String(lead.value) !== '' && (!isFinite(value) || value < 0)) {
    out.push('The value has to be an amount in rupees, or left empty.');
  }
  if (String(lead.source || '').trim() && !LEAD_SOURCES.some((s) => s.key === lead.source)) {
    out.push(`"${lead.source}" is not one of the ways an enquiry arrives.`);
  }
  for (const [k, label] of [['mt', 'Steel tonnage'], ['rate_kg', 'Rate per kg'], ['rate_kw', 'Rate per kW'], ['monthly_bill', 'Monthly bill']] as const) {
    const v = (lead as any)[k];
    if (v != null && String(v) !== '' && (!isFinite(Number(v)) || Number(v) < 0)) out.push(`${label} must be zero or more.`);
  }
  if (stage === 'lost' || stage === 'closed') {
    const why = leadLostProblem(field(lead, 'lostReason', 'lost_reason'), field(lead, 'lostNote', 'lost_note'), stage);
    if (why) out.push(why);
  }
  // A lead in play with no next date is a lead nobody will ring. It is not an
  // error - a brand new enquiry may not have one yet - so it is said once, at
  // the point it starts to rot rather than at the moment it is typed.
  if (leadIsOpen(stage) && lead.followUpOn) {
    const due = String(lead.followUpOn).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) out.push('The follow-up date has to be a date.');
  }
  return out;
}

/**
 * The next reasonable thing to do with this lead.
 *
 * Used by the screen's one-line prompt and by the server when a save leaves the
 * stage where it was. Deliberately a sentence, not a status code: the person
 * reading it is a salesperson at 9am deciding who to ring.
 */
const SPOKEN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-21` said aloud: `21 Dec`. The year only when it is not this one. */
export function spokenDay(iso: string, today = ''): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const month = SPOKEN_MONTHS[Number(m[2]) - 1] || '';
  const sameYear = String(today || '').slice(0, 4) === m[1];
  return `${Number(m[3])} ${month}${sameYear ? '' : ` ${m[1]}`}`;
}

export function leadNext(lead: LeadRow, today: string): string {
  if (lead.stage === 'won') {
    return field(lead, 'orderId', 'order_id')
      ? 'Won, and the order is raised.'
      : 'Won, but no order is raised yet. That is the next form.';
  }
  if (lead.stage === 'lost' || lead.stage === 'closed') {
    const word = leadStageLabel(lead.stage);
    const why = lostReasonLabel(String(field(lead, 'lostReason', 'lost_reason') || ''));
    return why ? `${word}: ${why.toLowerCase()}.` : `${word}.`;
  }
  const chase = leadChase(lead, today);
  if (chase === 'undated') return 'No follow-up date. Nobody is going to ring them.';
  if (chase === 'chase') {
    const d = leadOverdue(lead, today) || 0;
    return `Overdue by ${d} day${d === 1 ? '' : 's'}.`;
  }
  if (chase === 'today') return 'Follow up today.';
  const due = leadDueOn(lead);
  const inDays = daysBetween(today, due);
  // The date is written the way a person says it. "2026-12-21" on a card makes
  // the reader convert a machine format before they can decide anything, and the
  // card is read at a glance on a phone.
  const when = /^\d{4}-\d{2}-\d{2}$/.test(due) ? spokenDay(due, today) : due;
  return `Follow up in ${inDays} day${inDays === 1 ? '' : 's'}, ${when}.`;
}

/**
 * What a lead's own history says, in the order it happened.
 *
 * A lead is edited many times and the reason it died is usually visible in the
 * shape of that history - three follow-ups, then silence. The screen draws this
 * as a line rather than a table because it is read once, quickly, before a call.
 */
export type LeadStep = { at: string; stage: string; note?: string };

export function leadTimeline(steps: LeadStep[]): LeadStep[] {
  return [...steps].sort((a, b) => String(a.at).localeCompare(String(b.at)));
}


/* ── Reading a pasted enquiry ─────────────────────────────────────────────
 * The assistant reads a message that anyone could have written, so whatever it
 * hands back is treated as untrusted text: only these fields, only these
 * shapes, only these lengths. A model that was talked into something still
 * cannot put a field on the form that the form does not have. */
export const LEAD_PARSE_TYPES = ['EPC contractor', 'Developer / IPP', 'Dealer', 'Industrial end-user', 'Government / PSU', 'Other'];
/** HDG = hot-dip galvanised, the usual finish for outdoor structures; GI = pre-galvanised. */
export const LEAD_PARSE_COATINGS = ['HDG', 'Galvanised', 'Pre-galvanised', 'Painted'];
export const LEAD_PARSE_STRUCTURES = ['MMS', 'Rooftop', 'Ground mount', 'RCC', 'Elevated', 'Carport', 'Canopy'];

export function sanitizeLeadParse(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const clean = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  for (const [k, n] of [['prospect', 120], ['contact', 80], ['city', 60], ['site', 200], ['project', 120], ['notes', 600]] as const) {
    const v = clean(raw[k], n);
    if (v) out[k] = v;
  }
  const phone = String(raw.phone ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  if (/^[6-9]\d{9}$/.test(phone)) out.phone = phone;
  const mail = clean(raw.email, 120);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) out.email = mail;
  for (const [k, max] of [['kwp', 10_000_000], ['mt', 1_000_000], ['rate_kg', 1_000], ['rate_kw', 100_000]] as const) {
    const n = Number(raw[k]);
    if (isFinite(n) && n > 0 && n < max) out[k] = String(Math.round(n * 100) / 100);
  }
  const pick = (v: unknown, list: string[]) => list.find((x) => x.toLowerCase() === String(v ?? '').trim().toLowerCase());
  const structure = pick(raw.structure_type, LEAD_PARSE_STRUCTURES);
  if (structure) out.structure_type = structure;
  const coating = pick(raw.coating, LEAD_PARSE_COATINGS);
  if (coating) out.coating = coating;
  const kind = pick(raw.segment, LEAD_PARSE_TYPES);
  if (kind) out.segment = kind;
  const prio = leadPriorityOf(raw.priority);
  if (prio && (LEAD_PRIORITIES as readonly string[]).includes(prio)) out.priority = prio;
  const days = Number(raw.follow_up_in_days);
  if (Number.isInteger(days) && days >= 0 && days <= 60) out.follow_up_days = String(days);
  return out;
}

const asciiDigits = (t: string) => t.replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966));

/**
 * What the assistant is allowed to see: the message without its phone numbers and
 * email addresses. The sheet reads those itself, exactly, so sending them would
 * hand a customer's contact to a third party for nothing.
 */
export function maskLeadContacts(text: string): string {
  return asciiDigits(text)
    .replace(/[^\s@,;:<>]+@[^\s@,;:<>]+/g, '[email]')
    .replace(/(?:\+?\s?91[\s-]*|\b0)?(?<!\d)[6-9](?:[\s.-]?\d){9}(?!\d)/g, '[phone]')
    .replace(/\+?\d{8,}/g, '[phone]')
    .replace(/\b0\d{2,4}[\s-]\d{6,8}\b/g, '[phone]');
}

// "paachshe", "दोनशे", "dedh MW": a size can be written without a single digit.
// Small words (one, do, एक) count only next to a unit; alone they are ordinary speech.
const NUMBER_WORDS = new RegExp([
  '(?<![a-z])(?:hundred|thousand|lakh|hazaa?r|shambh?ar|dedh|deedh?|adhai|dhai|adich)(?![a-z])',
  '(?:ek|don|teen|tin|char|paa?ch|saha|saat|sat|aath|ath|nau|do|paanch|chh?e)\\s?(?:she|shey|sau|sao)(?![a-z])',
  '[\u0900-\u097f]{2,}शे(?![\u0900-\u097f])|(?<![\u0900-\u097f])(?:सौ|शंभर|हजार|हज़ार|लाख|दीड|डेढ़|अडीच|ढाई)(?![\u0900-\u097f])',
  '(?<![a-z\u0900-\u097f])(?:one|two|three|four|five|six|ten|half|ek|do|don|teen|tin|char|paa?n?ch|एक|दो|दोन|तीन|चार|पाच|पांच|पाँच|दहा|दस)\\s?(?:mw|kw|mega|kilo|mt|ton|मेगा|किलो|टन)',
].join('|'), 'i');

/**
 * Throw away a number the message does not contain. A model asked for a tonnage
 * will sometimes work one out, and an invented 28 MT looks exactly like a real one.
 */
export function groundLeadNumbers(fields: Record<string, string>, text: string): Record<string, string> {
  const t = asciiDigits(text).replace(/(\d),(?=\d{2,3}(?!\d)|\d{2},)/g, '$1');
  if (NUMBER_WORDS.test(t)) return fields;
  const said = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const out = { ...fields };
  for (const k of ['kwp', 'mt', 'rate_kg', 'rate_kw']) {
    if (out[k] === undefined) continue;
    const n = Number(out[k]);
    // MW to kW, kg to MT and rupees per watt or per tonne are the same number moved three places.
    if (!said.some((s) => [s, s * 1000, s / 1000].some((x) => Math.abs(x - n) < 0.011))) delete out[k];
  }
  return out;
}

// ------------------------------------------------------- appended from worker.ts (split slice 8)

// ---------------------------------------------------------------- the sales desk
/**
 * The enquiry, before there is a customer.
 *
 * Gated on `page_sales` and on nothing else, which is the difference between
 * this and the order book. `page_orders` is "the plant has agreed to build this"
 * and it carries rates, tonnage and dates. A lead carries a phone number, a
 * guess at the size and a follow-up date - it is a conversation, and the two
 * audiences are different: a production manager has no business reading a
 * prospect's phone number, and a salesperson chasing enquiries should not need
 * the production schedule to do their job.
 *
 * A read is gated the same as a write. A lead list is a list of everybody the
 * shop is talking to and what they are worth, which is the most commercially
 * useful thing in the building to somebody who has just left to work for a
 * competitor.
 */
export function salesDenied(c: any) {
  const caps: Record<string, boolean> = c.get('caps') || {};
  if (!caps.page_sales) {
    return c.json({
      error: 'forbidden',
      message: 'The sales desk needs the Sales screen. An admin can hand it over in Access control.',
    }, 403);
  }
  return null;
}

/**
 * May this account work the sales desk at all, and may it do this particular act?
 *
 * Two questions, in this order, because they fail differently. No `page_sales`
 * means the screen is not theirs at all - a 403 that says so. The screen but no
 * act means they can read the board and change nothing - a 403 that names the
 * act, so the fix is obvious ("ask for Follow-up").
 *
 * `guardWrite` is deliberately not used here: its question is "do you work here
 * at all", and a salesperson whose only power is `lead` still works here. That is
 * what the three ticks in `plan.ts` are for.
 */
export function salesAct(c: any, action: 'lead' | 'lfup' | 'lwon') {
  const denied = salesDenied(c);
  if (denied) return denied;
  const caps: Record<string, boolean> = c.get('caps') || {};
  if (caps[action]) return null;
  const words = {
    lead: 'Recording an enquiry',
    lfup: 'Setting a follow-up date',
    lwon: 'Closing a deal as won or lost',
  } as const;
  return c.json({
    error: 'forbidden',
    message: `${words[action]} needs its own tick. An admin can give it in Access control, under Sales & CRM.`,
  }, 403);
}

/**
 * What the shop's own rate per kWp is, for valuing a lead nobody has priced.
 *
 * Read from settings rather than compiled in: it is a commercial decision that
 * moves, and a constant in a Worker file would be wrong the week it moved. Zero
 * means "not set", and `leadValue` then declines to invent a number rather than
 * reporting every unpriced enquiry as worth nothing.
 */
/**
 * Whose order this is, as an account.
 *
 * Three answers in a deliberate order. The account picked on the form wins,
 * because somebody said so out loud. Then the lead this order came from: a rep
 * who closes his own enquiry should not have to type his own name twice, and
 * that inheritance is what makes "whose lead became whose order" answerable at
 * all. Then the person raising it - an order somebody just entered is theirs
 * until somebody says otherwise.
 *
 * The name is still matched to an account when no sub was picked, but only
 * through the same refusing attributor the dashboard uses. If it cannot be
 * resolved the order is stored unattributed and the dashboard offers a one-click
 * fix, rather than quietly crediting whoever happened to be logged in.
 */
export async function resolveOrderOwner(db: D1Database, body: any, me: User): Promise<string | null> {
  const picked = str(body && body.owner_sub, 80);
  if (picked) {
    const known = await db.prepare('SELECT 1 AS x FROM users WHERE sub = ?').bind(picked).first();
    if (known) return picked;
  }
  const fromLead = str(body && body.from_lead, 80);
  if (fromLead) {
    const lead = await db.prepare('SELECT owner_sub FROM leads WHERE id = ?').bind(fromLead).first<any>();
    if (lead && lead.owner_sub) {
      const known = await db.prepare('SELECT 1 AS x FROM users WHERE sub = ?').bind(String(lead.owner_sub)).first();
      if (known) return String(lead.owner_sub);
    }
  }
  const typed = String((body && body.sales_owner) || '').trim();
  if (typed) {
    const people = await db.prepare('SELECT sub, name, email FROM users WHERE active = 1').all<any>();
    const sub = attributor(((people && people.results) || []) as any).subFor(typed);
    if (sub) return sub;
  }
  // Nobody picked and nothing typed: the order is the typist's.
  return me && me.sub ? me.sub : null;
}

export function shopRatePerKwp(settings: any): number {
  const candidates = [settings && settings.rate_per_kwp, settings && settings.sales_rate_per_kwp];
  for (const v of candidates) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/** The rate the shop sells at. Settings first; when nobody has set it, the order
 *  book is the better answer than zero - an enquiry with 150 kWp and no typed
 *  value is worth something, and showing the whole pipeline as Rs 0 because a
 *  setting was left blank is the kind of number people stop believing. Both the
 *  sales desk and the board use this, so the two agree on what an enquiry is
 *  worth. */
export async function resolveShopRatePerKwp(db: any, settings: any, orderRows?: any[]): Promise<number> {
  const s = shopRatePerKwp(settings);
  if (s > 0) return s;
  const rows = orderRows
    ? orderRows
    : await db.prepare('SELECT kwp, mt, rate FROM orders').all().then((r: any) => (r.results || [])).catch(() => []);
  const agg = (rows || []).reduce((acc: any, o: any) => {
    const kwp = Number(o.kwp); const mt = Number(o.mt); const rate = Number(o.rate);
    if (kwp > 0 && mt > 0 && rate > 0) { acc.kwp += kwp; acc.value += mt * rate; }
    return acc;
  }, { kwp: 0, value: 0 });
  if (agg.kwp > 0) return Math.round(agg.value / agg.kwp);
  return 45000;
}

/** A lead, with its arithmetic already done by `sales.ts`. */
/**
 * Where an enquiry arrived from, said the way the desk says it.
 *
 * A lead has two facts about its origin: `source`, which is the shop's own
 * category ("digital", "referral") and is chosen by whoever recorded it, and
 * `channel`, which is the machine that delivered it ("indiamart", "whatsapp").
 * The second is the one a rep wants, because "IndiaMART" tells them what kind of
 * conversation to expect and "digital" does not. The row carries both, labelled,
 * and the label falls back to the source when a lead was typed by hand.
 */
function channelLabel(channel: string, source: string, typed = ''): string {
  const ch = String(channel || '').trim();
  if (ch) {
    const hit = CHANNELS.find((c) => c.key === ch);
    if (hit) return hit.label;
    return ch.charAt(0).toUpperCase() + ch.slice(1);
  }
  return source ? (source === 'other' && typed) || leadSourceLabel(source) : '';
}

export function leadView(row: any, today: string, ratePerKwp: number) {
  const money = leadValue({ ...row, quoted: row.quoted_amount }, ratePerKwp);
  return {
    ...row,
    stage_label: leadStageLabel(row.stage),
    open: leadIsOpen(row.stage),
    chase: leadChase(row, today),
    overdue: leadOverdue(row, today),
    next: leadNext(row, today),
    value_calc: money.amount,
    value_source: money.source,
    // "Other" is a word that says nothing, so the words typed beside it are shown.
    source_label: (row.source === 'other' && row.campaign) || leadSourceLabel(row.source || ''),
    // The machine it arrived from, and whether that arrival is what created it.
    channel: row.channel || '',
    channel_label: channelLabel(row.channel || '', row.source || '', row.campaign || ''),
    inbound_at: row.last_inbound_at || null,
    lost_label: lostReasonLabel(row.lost_reason || ''),
    progress: leadProgress(row.stage),
  };
}

/**
 * Target against bookings, for the shop and for each person.
 *
 * "Booked" is won leads, valued the way the board values them. That is a choice
 * and it is the defensible one: the thing a sale is measured by here is the deal
 * the customer said yes to, not the invoice that follows it, because the plant
 * books capacity the day the deal lands.
 */
export async function targetBoard(db: D1Database, today: string) {
  const month = today.slice(0, 7);
  const rows = await listLeads(db);
  const settings = await getSettings(db);
  const ratePerKwp = await resolveShopRatePerKwp(db, settings);
  const quotes = await listQuotes(db);
  const quotedById = new Map(quotes.map((q: any) => [String(q.id), Number(q.total) || 0]));
  const targets = await listSalesTargets(db);

  // By account. This compared the target's account id with the lead's typed name,
  // so a person's own target never moved, and renaming somebody lost their wins.
  const wonIn = (ownerSub: string | null) =>
    rows.filter((r) =>
      r.stage === 'won' &&
      String(r.closed_at || '').slice(0, 7) === month &&
      (ownerSub === null || String(r.owner_sub || '') === ownerSub))
      .reduce((s, r) => s + leadValue({
        ...(r as any), quoted: r.quote_id ? quotedById.get(String(r.quote_id)) : 0,
      }, ratePerKwp).amount, 0);

  const shopTarget = Number(targets.find((t) => t.owner_sub === '' && t.month === month)?.amount) || 0;
  const perRep = targets
    .filter((t) => t.month === month && t.owner_sub !== '')
    .map((t) => ({
      owner: t.owner_sub,
      amount: Number(t.amount) || 0,
      ...targetPace(Number(t.amount) || 0, wonIn(t.owner_sub), month, today),
    }));

  return {
    month,
    shop: { amount: shopTarget, ...targetPace(shopTarget, wonIn(null), month, today) },
    reps: perRep,
    // Every target anyone has written for a month that is not this one, so the
    // screen can show history without a second request.
    all: targets,
  };
}

/** A touch, in words: the drawer's buttons post `call` and friends. */
export function touchKindLabel(kind: string): string {
  const k = String(kind || '').toLowerCase();
  if (k === 'call') return 'Call';
  if (k === 'whatsapp') return 'WhatsApp';
  if (k === 'visit') return 'Visit';
  if (k === 'meeting') return 'Meeting';
  if (k === 'mail' || k === 'email') return 'Mail';
  if (k === 'quote' || k === 'quotation') return 'Quotation';
  if (k === 'note') return 'Note';
  return 'Touch';
}

/**
 * Who may be picked as an order's owner: everybody who holds the sales desk.
 *
 * The shop's answer to "who is on the sales team" was the Access matrix, so this
 * list is derived from it rather than typed into a second place that can disagree
 * with it.
 */
/**
 * The channels, as the settings tab sees them.
 *
 * The secret never leaves the server - `secret` here is a boolean saying "one is
 * set", which is all the card needs to draw (`Replace the key` vs `Add the key`).
 * A screen that can read a webhook token back out is a screen that puts it in a
 * screenshot.
 */
export function connectionView(ch: (typeof CHANNELS)[number], row: any, origin: string) {
  const config = (() => {
    try {
      const v = row && row.config ? JSON.parse(String(row.config)) : {};
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  })();
  return {
    key: ch.key,
    label: ch.label,
    note: ch.note,
    source: ch.source,
    // Who the feed hands its enquiries to. The sub is what the picker needs,
    // the name is what the card says when the person has since left.
    ownerSub: String(config.owner_sub || ''),
    ownerName: String(config.owner_name || ''),
    setup: ch.setup,
    needsSecret: ch.needsSecret,
    fields: (ch.fields || []).map((f) => ({
      key: f.key, label: f.label, hint: f.hint || null, secret: !!f.secret,
      value: f.secret ? null : str(config[f.key], 120),
      set: f.secret ? !!str(config[`${f.key}_set`], 10) : true,
    })),
    enabled: !!(row && row.enabled),
    hasSecret: !!(row && str(row.secret, 200)),
    lastAt: (row && row.last_at) || null,
    lastOk: row && row.last_ok == null ? null : !!(row && row.last_ok),
    lastNote: (row && row.last_note) || null,
    // The address every sender posts to. One route, six channels: a shop adds a
    // channel by switching it on, not by deploying anything.
    url: `${origin}/api/intake/${ch.key}`,
  };
}

/** Digits only, without +91 or a leading 0. Never shortened: a wrong number is said, not cut. */
export const tenDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');

/** What the enquiry form may change. Stage, next call, quotation and order links each have their own route. */
export const LEAD_FORM_FIELDS = [
  'prospect', 'project', 'site', 'source', 'owner_sub', 'phone', 'email', 'contact', 'kwp', 'value', 'notes',
  'whatsapp', 'city', 'campaign', 'segment', 'priority', 'monthly_bill', 'structure_type', 'mt', 'coating',
  'rate_kw', 'rate_kg', 'enquiry_on',
] as const;

/** "Somebody else changed this" - with the row as it is now, so the screen can show it. */
export async function staleLead(c: any, row: any) {
  const settings = await getSettings(c.env.DB);
  return c.json({
    error: 'stale',
    message: 'Somebody else changed this enquiry while it was open. The latest version is loaded; check it and save again.',
    lead: row ? leadView(row, todayISO(), shopRatePerKwp(settings)) : null,
  }, 409);
}

export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 2026-13-45 matches a pattern and is not a day. */
export const isRealDay = (v: unknown) => {
  const d = String(v || '').slice(0, 10);
  const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00Z') : null;
  return !!t && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

type FollowKind = 'follow' | 'call' | 'stage';

/**
 * What happened, and what is next: a stage, a call, a date, a note - in one act.
 *
 * "I rang them, they want a quotation, call back Thursday" is one thought. It is
 * one card on the screen, so it is one write and one line of history: the record
 * and its story cannot end up saying different things.
 *
 * An empty date means "not mentioned", never "remove it". Removing it is
 * `clear_next`, because a note that quietly wiped the next call was how customers
 * dropped off the call list.
 */
export async function followLead(c: any, id: string, body: any, kind: FollowKind) {
  const me: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  const before = await getLead(c.env.DB, id);
  if (!before) return c.json({ error: 'not_found', message: 'This enquiry no longer exists.' }, 404);

  const to = body.stage === undefined || body.stage === null || body.stage === '' ? before.stage : leadStageOf(body.stage);
  const moving = to !== before.stage;
  const ending = !leadIsOpen(to);
  const nextOn = String(body.next_on || '').slice(0, 10);
  const nextTime = body.next_time === undefined ? undefined : String(body.next_time || '');
  const clears = !!body.clear_next && !nextOn;
  const note = str(body.note, 2000) || null;
  const dates = clears || (!!nextOn && nextOn !== before.follow_up_on)
    || (nextTime !== undefined && nextTime !== String(before.follow_up_time || ''));

  if (moving || dates) {
    // Leaving an end is undoing a close, so it needs the same power as closing.
    const denied = salesAct(c, moving && (ending || !leadIsOpen(before.stage)) ? 'lwon' : 'lfup');
    if (denied) return denied;
  } else if (!caps.lead && !caps.lfup && !caps.lwon) {
    return salesAct(c, 'lead');
  }
  if (nextOn && !isRealDay(nextOn)) return c.json({ error: 'invalid', message: 'The next call date is not a real date.' }, 400);
  if (nextTime && (!CLOCK.test(nextTime) || (clears || !(nextOn || before.follow_up_on)))) {
    return c.json({ error: 'invalid', message: 'Choose a date with the time.' }, 400);
  }
  const correct = !!body.correct && moving && !leadIsOpen(before.stage);
  const move = leadMayMove(before.stage, to, { correct, orderId: before.order_id });
  if (!move.ok) return c.json({ error: 'closed', message: move.why }, 409);
  if (correct && !note) return c.json({ error: 'invalid', message: 'Write why this is being corrected.' }, 400);

  const reason = str(body.reason ?? body.lost_reason, 40);
  const reasonNote = str(body.lost_note, 1000) || note || '';
  const needsWhy = to === 'lost' || to === 'closed';
  if (moving && needsWhy) {
    const why = leadLostProblem(reason, reasonNote, to as 'lost' | 'closed');
    if (why) return c.json({ error: 'invalid', message: why }, 400);
  }
  if (!moving && !leadIsOpen(before.stage) && (dates || kind === 'call')) {
    return c.json({
      error: 'closed',
      message: `${before.no} is ${leadStageLabel(before.stage).toLowerCase()} and does not take follow-ups.`,
    }, 409);
  }
  if (!moving && !dates && !note && kind !== 'call') return c.json({ ok: true, stage: to, note: null, ...await receipt(c) });

  const saved = await updateLead(c.env.DB, id, me.sub, (now) => {
    const set: Record<string, any> = {};
    if (moving) {
      set.stage = to;
      set.lost_reason = needsWhy ? reason : null;
      set.lost_note = needsWhy ? reasonNote : null;
      // The day it ended is the day it first ended: correcting Lost to Won next
      // month must not move the win into next month.
      set.closed_at = ending ? now.closed_at || todayISO() : null;
    }
    if (clears) { set.follow_up_on = null; set.follow_up_time = null; }
    else if (nextOn && nextOn !== now.follow_up_on) { set.follow_up_on = nextOn; set.follow_up_time = nextTime || null; }
    else if (nextTime !== undefined && dates) set.follow_up_time = nextTime || null;
    if (kind !== 'stage') set.last_touch_at = todayISO();
    return {
      set,
      touch: {
        kind: correct ? 'correct' : moving ? 'stage' : 'call',
        stage: moving ? to : now.stage, note,
        nextOn: clears || (moving && ending) ? null : nextOn || null, bySub: me.sub, byName: me.name,
      },
    };
  }, {
    // A note is added to whatever is there. A stage or a date was chosen by
    // somebody looking at a screen, so it is held to the version they saw.
    rev: moving || dates ? Number(body.rev) || null : null,
  });
  if (!saved.ok) return (saved as any).why === 'missing'
    ? c.json({ error: 'not_found', message: 'This enquiry no longer exists.' }, 404) : staleLead(c, (saved as any).lead);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'lead', id, moving ? 'stage' : 'touch', moving
    ? `${before.no}: ${leadStageLabel(before.stage)} -> ${leadStageLabel(to)}${correct ? ' (corrected)' : ''}`
    : `${before.no}: follow-up recorded${nextOn ? `, next ${nextOn}` : ''}`);
  return c.json({ ok: true, stage: to, note: moving ? move.why || null : null, ...await receipt(c) });
}

/**
 * The paper moves the enquiry, so the pipeline is never behind it.
 *  - A quotation made for a lead still in New / Under discussion moves it to Quoted.
 *  - A quotation that becomes an order wins the lead and links it to that order.
 * Only ever forwards, and never out of an end: a lost or closed lead is a decision
 * somebody already made and a side effect does not reverse it; a lead already
 * linked to an order keeps that order. `measured` is retired - `leadStageOf`
 * reads it as `contacted`, so old rows still move.
 */
export function leadAfterQuote(stage: string, event: 'made' | 'ordered', hasOrder: boolean): { stage: string | null; link: boolean } {
  const s = leadStageOf(stage);
  if (event === 'made') return { stage: ['new', 'contacted'].includes(s) ? 'quoted' : null, link: false };
  if (s === 'lost' || s === 'closed' || hasOrder) return { stage: null, link: false };
  return { stage: s === 'won' ? null : 'won', link: true };
}

/** Moving an enquiry has its own ticks (Access control, under Sales & CRM): Follow-up for Quoted,
 * Close deals for Won. The paper moves an enquiry only for someone who holds the tick the same move needs by hand. */
export const quoteMoveTick = (event: 'made' | 'ordered'): 'lfup' | 'lwon' => (event === 'made' ? 'lfup' : 'lwon');
