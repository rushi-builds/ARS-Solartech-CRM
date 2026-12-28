/**
 * Where enquiries come from.
 *
 * A shop does not hear about its work by typing it in. It comes from the website
 * form, from IndiaMART, from the mailbox, from a WhatsApp message at ten at
 * night. Each of those speaks a different dialect and every one of them changes
 * its dialect without asking, so the dialects are read here, in one place, and
 * everything downstream sees one shape:
 *
 *     { prospect, phone, email, site, kwp, value, notes, source, external_id }
 *
 * The rule that matters is the key. A phone number is the same person whether
 * the enquiry came from the website or from IndiaMART, and the same person
 * enquiring twice is one conversation, not two. So an arrival is matched on
 * `external_id` first (the sender's own id, when it has one - IndiaMART sends
 * the same lead twice when it is unlocked) and on the phone number second.
 * A match updates; it does not insert.
 *
 * Nothing here touches D1 or the request object: it is pure, so a smoke can
 * feed it a real payload without a server. `worker.ts` writes what this returns.
 */

import { LEAD_SOURCES } from './sales';

// ---------------------------------------------------------------- the channels

export type ChannelKey =
  | 'website'
  | 'indiamart'
  | 'email'
  | 'whatsapp'
  | 'phone'
  | 'instagram';

export type Channel = {
  key: ChannelKey;
  label: string;
  /** What it brings, in the shop's words, for the card under the switch. */
  note: string;
  /** The lead `source` an enquiry from here is filed under. */
  source: string;
  /** How the shop switches it on, in one sentence. */
  setup: string;
  /** True when the channel needs something typed in before it can work. */
  needsSecret: boolean;
  /** The field labels on the card, when it needs more than the endpoint. */
  fields?: { key: string; label: string; hint?: string; secret?: boolean }[];
};

/**
 * The six, in the order the shop should switch them on.
 *
 * IndiaMART first because it is the one the shop already pays for, and the one
 * where a missed lead is a lead paid for and thrown away. The website form is
 * second because it is the cheapest to make work and the shop already has the
 * page.
 */
export const CHANNELS: Channel[] = [
  {
    key: 'indiamart',
    label: 'IndiaMART',
    note: 'Buyers who enquire on your IndiaMART listings, landed as enquiries with the listing and the buyer number.',
    source: 'indiamart',
    setup: 'Paste the CRM key from IndiaMART Lead Manager, then point its webhook at the address below.',
    needsSecret: true,
  },
  {
    key: 'website',
    label: 'Website form',
    note: 'The enquiry form on your own site. No account needed, and no monthly cost.',
    source: 'website',
    setup: 'Point your form at the address below. The field names are listed under it.',
    needsSecret: true,
  },
  {
    key: 'email',
    label: 'Email to lead',
    note: 'Mail that arrives in the sales inbox becomes an enquiry, with the sender as the prospect.',
    source: 'other',
    setup: 'Forward the sales mailbox to the address below, or add the Email Worker route.',
    needsSecret: true,
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    note: 'The first message from a number you have not spoken to becomes an enquiry.',
    source: 'whatsapp',
    setup: 'Connect the WhatsApp Cloud API: the webhook address and the verify token go below.',
    needsSecret: true,
    fields: [
      { key: 'phone_number_id', label: 'Phone number ID', hint: 'From Meta -> WhatsApp -> API setup' },
      { key: 'verify_token', label: 'Verify token', hint: 'Any word; Meta echoes it back once to prove the endpoint is yours', secret: true },
    ],
  },
  {
    key: 'phone',
    label: 'Phone and missed calls',
    note: 'A call or a missed call from an unknown number becomes an enquiry, so the callback happens while the person remembers.',
    source: 'phone',
    setup: 'Your telephony provider (Exotel, MyOperator, Twilio) posts the call here.',
    needsSecret: true,
  },
  {
    key: 'instagram',
    label: 'Instagram',
    note: 'A direct message becomes an enquiry. Instagram has to be routed through WhatsApp, because Meta does not let an app read DMs without review.',
    source: 'other',
    setup: 'Turn on the WhatsApp channel and link the Instagram account to that WhatsApp business account.',
    needsSecret: false,
  },
];

export function channelOf(key: string): Channel | null {
  return CHANNELS.find((c) => c.key === key) || null;
}

/** The lead source a channel files under, refused if it is not one the desk knows. */
export function sourceFor(key: string): string {
  const ch = channelOf(key);
  const want = ch ? ch.source : 'other';
  return LEAD_SOURCES.some((s) => s.key === want) ? want : 'other';
}

// ---------------------------------------------------------------- the arrival

/** One enquiry, in the shape the rest of the app already speaks. */
export type Arrival = {
  prospect: string;
  phone: string | null;
  email: string | null;
  site: string | null;
  kwp: number | null;
  value: number | null;
  notes: string | null;
  /** The sender's own id, when it has one. The dedupe key of last resort. */
  external_id: string | null;
  /** Why this payload could not be read, if it could not. */
  problem?: string;
};

const clean = (v: unknown, max = 200): string =>
  String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * A phone number, kept in a form two sources can be compared on.
 *
 * The number is the dedupe key, so `+91 98765 43210`, `09876543210` and
 * `9876543210` have to be the same string or the same person is two enquiries
 * every time they use a different form. Ten digits is what an Indian mobile is;
 * a number that is not ten digits after the country code is kept as typed rather
 * than guessed at, because a wrong key merges two customers.
 */
export function phoneKey(raw: unknown): string | null {
  const digits = String(raw == null ? '' : raw).replace(/[^\d]/g, '');
  if (!digits) return null;
  let d = digits;
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) return d;
  // A landline with a city code is a real number too; keep the tail so it still
  // matches itself, and keep the whole thing if it is shorter than that.
  return d.length > 10 ? d.slice(-10) : d;
}

/** `₹12,50,000` and `1250000` and `12.5 lakh` all mean one number. */
export function moneyish(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const text = clean(raw, 40).toLowerCase();
  if (!text) return null;
  const n = Number(text.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (/lakh|lac|\bl\b/.test(text)) return Math.round(n * 100000);
  if (/crore|\bcr\b/.test(text)) return Math.round(n * 10000000);
  if (/\bk\b|thousand/.test(text)) return Math.round(n * 1000);
  return Math.round(n);
}

/** `120 kWp`, `120kw`, `120` all mean one size. */
export function kwpish(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const text = clean(raw, 40).toLowerCase();
  if (!text) return null;
  const n = Number((text.match(/\d+(\.\d+)?/) || [])[0]);
  if (!Number.isFinite(n) || n <= 0) return null;
  // A size quoted in watts is still a size.
  if (/\bw\b|watt/.test(text) && !/kw/.test(text)) return Math.round((n / 1000) * 100) / 100;
  return n;
}

/** A key from a flat object, whatever case the sender used. */
function pick(src: Record<string, any>, ...names: string[]): unknown {
  for (const n of names) {
    if (src[n] != null && src[n] !== '') return src[n];
  }
  const lower = new Map(Object.keys(src).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k && src[k] != null && src[k] !== '') return src[k];
  }
  return null;
}

/**
 * The email channel arrives as a MIME-ish envelope, which is a different shape
 * from a form post. Its fields are normalised before the common reader sees them
 * so that one set of names does the work for all six channels.
 */
function flatten(channel: string, body: Record<string, any>): Record<string, any> {
  if (!body || typeof body !== 'object') return {};
  if (channel === 'email') {
    const from = body.from || body.sender || {};
    return {
      name: body.name || (typeof from === 'object' ? from.name : from),
      email: body.email || (typeof from === 'object' ? from.address : from),
      phone: body.phone,
      message: body.text || body.message || body.subject,
      subject: body.subject,
    };
  }
  // IndiaMART nests the buyer under `SENDER` and the enquiry under `QUERY` in
  // some of its templates and sends it flat in others, so both are folded in.
  if (channel === 'indiamart') {
    const sender = body.SENDER || body.sender || {};
    const query = body.QUERY || body.query || {};
    return {
      ...body,
      ...(typeof query === 'object' ? query : {}),
      ...(typeof sender === 'object' ? sender : {}),
      name: pick(sender as any, 'NAME', 'name') || pick(body, 'name', 'SENDER_NAME'),
      phone: pick(sender as any, 'MOBILE', 'PHONE', 'mobile') || pick(body, 'phone', 'MOBILE'),
      email: pick(sender as any, 'EMAIL', 'email') || pick(body, 'email', 'EMAIL'),
      message: pick(body, 'SUBJECT', 'QUERY_TEXT', 'message', 'subject'),
      address: pick(sender as any, 'ADDRESS', 'address') || pick(body, 'address', 'SITE'),
      external_id: pick(body, 'UNIQUE_QUERY_ID', 'QUERY_ID', 'query_id', 'id'),
    };
  }
  // WhatsApp Cloud API: the message is buried under entry -> changes -> value.
  if (channel === 'whatsapp') {
    const value = (body.entry || [])[0]?.changes?.[0]?.value || {};
    const msg = (value.messages || [])[0] || {};
    const contact = (value.contacts || [])[0] || {};
    return {
      ...body,
      name: contact.profile?.name || body.name,
      phone: msg.from || body.phone,
      message: msg.text?.body || body.message,
      external_id: msg.id || body.external_id,
    };
  }
  // Telephony providers differ on every field name, so the common ones are all
  // listed rather than one being assumed.
  if (channel === 'phone') {
    return {
      ...body,
      name: pick(body, 'name', 'CallerName', 'caller_name'),
      phone: pick(body, 'phone', 'From', 'caller', 'CallFrom', 'customer_number', 'mobile'),
      message: pick(body, 'message', 'CallStatus', 'status', 'note'),
      external_id: pick(body, 'CallSid', 'call_id', 'uuid', 'id'),
    };
  }
  // Instagram shares the Cloud API envelope, keyed by the sender's IGSID.
  if (channel === 'instagram') {
    const entry = (body.entry || [])[0] || {};
    const messaging = (entry.messaging || [])[0] || {};
    return {
      ...body,
      name: body.name,
      phone: null,
      message: messaging.message?.text || body.message,
      external_id: messaging.sender?.id || body.external_id,
    };
  }
  return body;
}

/**
 * Read one payload into an arrival.
 *
 * A payload with no name and no number is refused rather than saved as
 * "(unknown)": an enquiry nobody can call back is a row that will sit in the
 * list forever and make the desk look busy.
 */
export function readArrival(channel: string, raw: unknown): Arrival {
  const body = flatten(channel, (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>);
  const name = clean(pick(body, 'name', 'prospect', 'customer', 'full_name', 'first_name', 'NAME'), 120);
  const phone = phoneKey(pick(body, 'phone', 'mobile', 'Phone', 'contact', 'number'));
  const email = clean(pick(body, 'email', 'Email', 'mail', 'e_mail'), 160);
  const site = clean(pick(body, 'site', 'address', 'location', 'city', 'SITE'), 200);
  const message = clean(pick(body, 'message', 'notes', 'note', 'enquiry', 'requirement', 'QUERY_TEXT', 'subject'), 1000);
  const kwp = kwpish(pick(body, 'kwp', 'size', 'capacity', 'system_size', 'SIZE'));
  const value = moneyish(pick(body, 'value', 'budget', 'amount', 'BUDGET', 'quote'));
  const external = clean(pick(body, 'external_id', 'UNIQUE_QUERY_ID', 'id', 'query_id', 'message_id'), 120);

  const arrival: Arrival = {
    prospect: name || (phone ? `Enquiry ${phone.slice(-4)}` : (email ? email.split('@')[0] : '')),
    phone,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    site: site || null,
    kwp,
    value,
    notes: message || null,
    external_id: external || null,
  };
  if (!name && !phone && !email) {
    arrival.problem = 'The message had no name, number or address to call back.';
  }
  return arrival;
}

// ---------------------------------------------------------------- the dedupe

/**
 * Which existing enquiry this arrival is, if it is one.
 *
 * The order is deliberate. `external_id` is the sender telling us which of its
 * own rows this is - IndiaMART sends the same buyer twice when a contact is
 * unlocked, and both must land on one enquiry. The phone number is next, because
 * it is the only key two different channels share: the same person who filled
 * the website form and then rang is one conversation. An address is last, and
 * only when there is no number at all, because a family address is shared.
 */
export function sameLead(
  arrival: Arrival,
  existing: { id: string; external_id?: string | null; phone?: string | null; email?: string | null }[],
): string | null {
  if (arrival.external_id) {
    const hit = existing.find((l) => (l.external_id || '') && l.external_id === arrival.external_id);
    if (hit) return hit.id;
  }
  if (arrival.phone) {
    // Both sides are keyed here rather than trusting the caller to have done it:
    // the key is the whole point of the function, and a raw `+91 98123 45678`
    // arriving from anywhere else must still match `9812345678`.
    const mine = phoneKey(arrival.phone);
    const hit = existing.find((l) => phoneKey(l.phone) === mine);
    if (hit) return hit.id;
  }
  if (arrival.email) {
    const hit = existing.find((l) => (l.email || '').toLowerCase() === arrival.email!.toLowerCase());
    if (hit) return hit.id;
  }
  return null;
}

/**
 * Which enquiry an arrival belongs on, and which finished one it follows.
 *
 * The same person writing again while their enquiry is open is one conversation.
 * The same person writing after it was won, lost or closed is a new one: added to
 * the old record it would sit under Lost, where nobody looks for work. The sender's
 * own id is different - that is the same message delivered twice, wherever it went.
 */
export function placeArrival(
  arrival: Arrival,
  existing: { id: string; stage?: string | null; external_id?: string | null; phone?: string | null; email?: string | null }[],
  isOpen: (stage: string) => boolean,
): { id: string | null; previous: string | null } {
  const same = sameLead({ ...arrival, phone: null, email: null }, existing);
  if (same) return { id: same, previous: null };
  const open = sameLead(arrival, existing.filter((l) => isOpen(String(l.stage || 'new'))));
  if (open) return { id: open, previous: null };
  return { id: null, previous: sameLead(arrival, existing) };
}

/**
 * What to write when an enquiry arrives and is already in the list.
 *
 * An update must never overwrite what a person typed. A rep who wrote "wants
 * the 25 year warranty confirmed" must not lose it because the website posted
 * the same person again with an empty message. So only empty fields are filled,
 * and the note records that something arrived - which is what makes "they came
 * back" visible on the file.
 */
export function mergeArrival(
  before: { phone?: string | null; email?: string | null; site?: string | null; kwp?: number | null; value?: number | null; notes?: string | null; prospect?: string | null },
  arrival: Arrival,
): Record<string, any> {
  const out: Record<string, any> = {};
  if (!before.phone && arrival.phone) out.phone = arrival.phone;
  if (!before.email && arrival.email) out.email = arrival.email;
  if (!before.site && arrival.site) out.site = arrival.site;
  if (!before.kwp && arrival.kwp) out.kwp = arrival.kwp;
  if (!before.value && arrival.value) out.value = arrival.value;
  if (!before.notes && arrival.notes) out.notes = arrival.notes;
  if (!before.prospect && arrival.prospect) out.prospect = arrival.prospect;
  return out;
}
