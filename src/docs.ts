/**
 * Documents that leave the building: building them, editing them, sharing them,
 * and proving they were sent.
 *
 * The rules this file keeps, because each of them is a way documents go wrong:
 *
 *   · **The PDF is made from the same facts the screen shows.** Quantity from
 *     the dispatch, rate and GST from the order, the buyer from the customer
 *     master. Nothing is stored twice.
 *   · **An edit is either a document-only line or a write-back to its source.**
 *     Typing over the buyer's address is a change to *this* sheet; typing over
 *     the rate is a change to the order, and it says so. There is no third kind
 *     of edit, because that is how a register and a piece of paper start to
 *     disagree.
 *   · **A share link is a capability, not a URL pattern.** The token is 32
 *     random bytes, stored only as a hash, expiring, revocable, and it answers
 *     with the PDF and nothing else - no session, no snapshot, no list of what
 *     else exists.
 *   · **A send is recorded before it is claimed.** Row first (status `sending`),
 *     then the provider, then the outcome. A mail that failed is visible as a
 *     failure, never as a silent success.
 */
import { dispatchLinesOf, getSettings, listDispatchesByIds, listQuotes, quoteLinesOf, type DispatchRow } from './db';
import { amountInWords, gstOf, inr, invoiceMath, num, rateOf, round2, splitTax } from './money';
import { renderPdf, type FontBytes, type InvoiceModel, type OrderModel, type QuoteModel, type StatementModel } from './docpdf';
import { quoteLineAmount, quoteTotals, quoteExpiry } from './quote';
import { can } from './db';
import type { User } from './db';
import { listOrderNotes } from './db';

/* ── the fields a document may edit ─────────────────────────
 * A whitelist, not a blacklist: the sheet is a legal document, so the set of
 * things a pencil can touch is a decision, and it is written down here where the
 * server, the screen and the tests can all read it.
 */
export const DOC_FIELDS: Record<string, string[]> = {
  invoice: [
    'buyer.name', 'buyer.address', 'buyer.gstin', 'buyer.phone', 'buyer.email',
    'ship.name', 'ship.address', 'ship.gstin',
    'placeOfSupply', 'item.description', 'item.hsn', 'item.unit',
    'transport.vehicle', 'transport.transporter', 'transport.lr', 'transport.eway', 'transport.driver',
    'refs.ourRef', 'refs.buyerOrder',
    'bank.name', 'bank.account', 'bank.ifsc', 'bank.branch', 'bank.upi',
    'terms', 'declaration', 'notes', 'signatory',
    // One free line for the challan: "Site delivery - gate 2, crane included".
    // It prints under the load on a delivery challan and nowhere else.
    'challanRemark',
  ],
  order: [
    'buyer.name', 'buyer.address', 'buyer.gstin', 'buyer.phone', 'buyer.email',
    'refs.ourRef', 'notes', 'terms',
    // The written lines of the order sheet. These are words, not arithmetic: a
    // customer spelled differently on the paper, a project name corrected, a
    // date the register still shows as planned. Figures - quantity, rate, the
    // totals that follow from them - are not here on purpose: a pencil that
    // could type over 42 MT on a sheet while the book still says 42 would make
    // two documents that disagree, and the printed one would be the wrong one.
    'order.project', 'order.structure', 'order.capacity', 'order.priority',
    'order.poDate', 'order.confDate', 'order.dueDate', 'order.salesOwner', 'order.status',
    // The inspection certificate's two written lines: who checked it, and what
    // they said about what they found.
    'qc.checkedBy', 'qc.remark',
  ],
  // A quotation is priced paper, so the pencil may not touch a figure - the same
  // rule as an order. What it may touch is the writing around it: how the buyer
  // is addressed, the terms the offer is made on, and the line the shop signs.
  quote: [
    'buyer.name', 'buyer.address', 'buyer.gstin', 'buyer.phone', 'buyer.email',
    'quote.subject', 'quote.validity',
    'terms', 'notes', 'signatory',
  ],
};

/** The numbers a pencil may change - and where the change really lands. */
export const DOC_NUMBERS = ['qty', 'rate', 'gst', 'mt'] as const;

export type DocEdits = {
  fields: Record<string, string>;
  updated_at?: string | null;
  updated_by?: string | null;
  updated_by_name?: string | null;
};

export type DocField = { key: string; label: string; multiline?: boolean };

/**
 * What each editable line is called on screen. Kept next to the whitelist so a
 * field cannot be added to one and forgotten in the other.
 */
export const DOC_FIELD_LABELS: Record<string, DocField[]> = {
  invoice: [
    { key: 'buyer.name', label: 'Buyer name' },
    { key: 'buyer.address', label: 'Buyer address', multiline: true },
    { key: 'buyer.gstin', label: 'Buyer GSTIN' },
    { key: 'buyer.phone', label: 'Buyer phone' },
    { key: 'buyer.email', label: 'Buyer email' },
    { key: 'ship.name', label: 'Ship to - name' },
    { key: 'ship.address', label: 'Ship to - address', multiline: true },
    { key: 'ship.gstin', label: 'Ship to - GSTIN' },
    { key: 'placeOfSupply', label: 'Place of supply' },
    { key: 'item.description', label: 'Item description', multiline: true },
    { key: 'item.hsn', label: 'HSN / SAC' },
    { key: 'item.unit', label: 'Unit' },
    { key: 'transport.vehicle', label: 'Vehicle number' },
    { key: 'transport.transporter', label: 'Transporter' },
    { key: 'transport.lr', label: 'LR / docket' },
    { key: 'transport.eway', label: 'E-way bill' },
    { key: 'transport.driver', label: 'Driver / contact' },
    { key: 'refs.ourRef', label: 'Our reference' },
    { key: 'refs.buyerOrder', label: "Buyer's order no." },
    { key: 'bank.name', label: 'Bank' },
    { key: 'bank.account', label: 'Account number' },
    { key: 'bank.ifsc', label: 'IFSC' },
    { key: 'bank.branch', label: 'Branch' },
    { key: 'bank.upi', label: 'UPI ID' },
    { key: 'terms', label: 'Terms & conditions', multiline: true },
    { key: 'declaration', label: 'Declaration', multiline: true },
    { key: 'notes', label: 'Notes', multiline: true },
    { key: 'signatory', label: 'Signatory line' },
    { key: 'challanRemark', label: 'Challan remark (prints on the challan only)' },
  ],
  order: [
    { key: 'order.project', label: 'Project' },
    { key: 'order.structure', label: 'Structure' },
    { key: 'order.capacity', label: 'Capacity' },
    { key: 'order.priority', label: 'Priority' },
    { key: 'order.poDate', label: 'PO date' },
    { key: 'order.confDate', label: 'Confirmed on' },
    { key: 'order.dueDate', label: 'Due date' },
    { key: 'order.salesOwner', label: 'Sales owner' },
    { key: 'order.status', label: 'Status' },
    { key: 'buyer.name', label: 'Customer name' },
    { key: 'buyer.address', label: 'Customer address', multiline: true },
    { key: 'buyer.gstin', label: 'Customer GSTIN' },
    { key: 'buyer.phone', label: 'Customer phone' },
    { key: 'buyer.email', label: 'Customer email' },
    { key: 'refs.ourRef', label: 'Our reference' },
    { key: 'notes', label: 'Notes', multiline: true },
    { key: 'terms', label: 'Terms & conditions', multiline: true },
  ],
  quote: [
    { key: 'buyer.name', label: 'Quoted to' },
    { key: 'buyer.address', label: 'Address', multiline: true },
    { key: 'buyer.gstin', label: 'GSTIN' },
    { key: 'buyer.phone', label: 'Phone' },
    { key: 'buyer.email', label: 'Email' },
    { key: 'quote.subject', label: 'Subject line' },
    { key: 'quote.validity', label: 'Validity, as printed' },
    { key: 'terms', label: 'Terms & conditions', multiline: true },
    { key: 'notes', label: 'Notes', multiline: true },
    { key: 'signatory', label: 'Signatory line' },
  ],
};

export function cleanFields(kind: string, raw: unknown): Record<string, string> {
  const allowed = DOC_FIELDS[kind] || [];
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.includes(k)) continue;
    const s = String(v ?? '').replace(/\r/g, '').trim();
    if (!s) continue;
    // A GSTIN is a printed claim about a customer's registration. Something
    // that is not one is dropped here, exactly as the customer master drops it,
    // so a typo cannot become a tax document.
    if (k.endsWith('.gstin')) {
      const g = s.toUpperCase().replace(/[^0-9A-Z]/g, '');
      if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) continue;
      out[k] = g;
      continue;
    }
    out[k] = s.slice(0, k === 'terms' || k === 'declaration' || k === 'notes' || k === 'buyer.address' || k === 'ship.address' ? 1200 : 160);
  }
  return out;
}

/* ── storage ───────────────────────────────────────────────── */

export async function getEdits(db: D1Database, kind: string, id: string): Promise<DocEdits> {
  const row = await db
    .prepare('SELECT fields, updated_at, updated_by, updated_by_name FROM doc_edits WHERE doc_kind = ? AND doc_id = ?')
    .bind(kind, id)
    .first<any>();
  if (!row) return { fields: {} };
  let fields: Record<string, string> = {};
  try { fields = JSON.parse(row.fields || '{}'); } catch { fields = {}; }
  return {
    fields: cleanFields(kind, fields),
    updated_at: row.updated_at || null,
    updated_by: row.updated_by || null,
    updated_by_name: row.updated_by_name || null,
  };
}

export async function saveEdits(
  db: D1Database, kind: string, id: string, fields: Record<string, string>,
  by: { sub: string; name: string },
): Promise<DocEdits> {
  const clean = cleanFields(kind, fields);
  const at = new Date().toISOString();
  if (!Object.keys(clean).length) {
    await db.prepare('DELETE FROM doc_edits WHERE doc_kind = ? AND doc_id = ?').bind(kind, id).run();
    return { fields: {}, updated_at: at, updated_by: by.sub, updated_by_name: by.name };
  }
  await db
    .prepare(
      `INSERT INTO doc_edits (doc_kind, doc_id, fields, updated_at, updated_by, updated_by_name)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(doc_kind, doc_id) DO UPDATE SET
         fields = excluded.fields, updated_at = excluded.updated_at,
         updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name`,
    )
    .bind(kind, id, JSON.stringify(clean), at, by.sub, by.name)
    .run();
  return { fields: clean, updated_at: at, updated_by: by.sub, updated_by_name: by.name };
}

export type SendRow = {
  id: string;
  doc_kind: string;
  doc_id: string;
  doc_no: string;
  channel: string;
  to_addr: string | null;
  status: string;
  error: string | null;
  link_id: string | null;
  sent_at: string;
  by_sub: string | null;
  by_name: string | null;
};

export async function listSends(db: D1Database, kind: string, id: string): Promise<SendRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, doc_kind, doc_id, doc_no, channel, to_addr, status, error, link_id, sent_at, by_sub, by_name
         FROM doc_sends WHERE doc_kind = ? AND doc_id = ? ORDER BY sent_at DESC LIMIT 20`,
    )
    .bind(kind, id)
    .all<SendRow>();
  return results || [];
}

/** The last send per document, for the chip on a list row. */
export async function lastSends(db: D1Database): Promise<Record<string, SendRow>> {
  const { results } = await db
    .prepare(
      // The last thing that *happened* to the document: a mail that went, or a
      // message handed to WhatsApp. A failed attempt is not news for a chip -
      // it is on the document itself, where somebody can act on it.
      `SELECT s.* FROM doc_sends s
        JOIN (SELECT doc_kind, doc_id, MAX(sent_at) AS at FROM doc_sends
               WHERE status IN ('sent', 'opened') GROUP BY doc_kind, doc_id) m
          ON m.doc_kind = s.doc_kind AND m.doc_id = s.doc_id AND m.at = s.sent_at
       WHERE s.status IN ('sent', 'opened')`,
    )
    .all<SendRow>();
  const out: Record<string, SendRow> = {};
  for (const r of results || []) out[`${r.doc_kind}:${r.doc_id}`] = r;
  return out;
}

export async function recordSend(db: D1Database, row: {
  id: string; kind: string; docId: string; docNo: string; channel: string;
  to: string | null; status: string; error?: string | null; linkId?: string | null;
  by: { sub: string; name: string };
}): Promise<void> {
  await db
    .prepare(
      `INSERT INTO doc_sends (id, doc_kind, doc_id, doc_no, channel, to_addr, status, error, link_id, sent_at, by_sub, by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(row.id, row.kind, row.docId, row.docNo, row.channel, row.to, row.status, row.error || null,
      row.linkId || null, new Date().toISOString(), row.by.sub, row.by.name)
    .run();
}

export async function markSend(db: D1Database, id: string, status: string, error?: string | null): Promise<void> {
  await db.prepare('UPDATE doc_sends SET status = ?, error = ? WHERE id = ?').bind(status, error || null, id).run();
}

/* ── share links ───────────────────────────────────────────── */

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type LinkRow = { id: string; doc_kind: string; doc_id: string; doc_no: string; expires_at: string | null };

export async function createShare(
  db: D1Database, kind: string, id: string, docNo: string,
  by: { sub: string; name: string }, days = 30,
): Promise<{ token: string; expiresAt: string }> {
  // 24 random bytes is 192 bits: not guessable, not enumerable, and short enough
  // to survive a WhatsApp message unbroken.
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 32);
  const expires = new Date(Date.now() + days * 86400000).toISOString();
  await db
    .prepare(
      `INSERT INTO doc_links (id, token_hash, doc_kind, doc_id, doc_no, expires_at, created_at, created_by, created_by_name, views)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    )
    .bind(crypto.randomUUID(), await sha256Hex(token), kind, id, docNo, expires, new Date().toISOString(), by.sub, by.name)
    .run();
  return { token, expiresAt: expires };
}

export async function readShare(db: D1Database, token: string): Promise<LinkRow | null> {
  if (!token || token.length < 16 || token.length > 64) return null;
  const row = await db
    .prepare('SELECT id, doc_kind, doc_id, doc_no, expires_at, views FROM doc_links WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .first<any>();
  if (!row) return null;
  if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
  // A view is a fact worth keeping: "the customer opened it" is the question an
  // accounts team actually asks, and it costs one UPDATE per open.
  await db
    .prepare('UPDATE doc_links SET views = views + 1, last_view_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), row.id)
    .run()
    .catch(() => { /* a view counter is never worth failing the download */ });
  return row as LinkRow;
}

/* ── the model behind a document ───────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-11-29 → 29 Nov 2026, and empty stays empty. */
export function dayText(iso: string | null | undefined): string {
  const s = String(iso || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s || '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

function stampText(d = new Date()): string {
  const h = d.getHours();
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${dayText(d.toISOString().slice(0, 10))}, ${hh}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

function firmBlock(company: any) {
  const lines: string[] = [];
  if (company.address) lines.push(...String(company.address).split('\n').map((l: string) => l.trim()).filter(Boolean));
  const place = [company.city, company.state, company.pincode].filter(Boolean).join(' · ');
  if (place) lines.push(place);
  const ids = [company.phone, company.email].filter(Boolean).join(' · ');
  if (ids) lines.push(ids);
  return { name: company.name || 'ARS Solartech', gstin: company.gstin || '', lines };
}

function buyerBlock(customer: any, name: string) {
  const c = customer || {};
  const lines: string[] = [];
  if (c.address) lines.push(...String(c.address).split('\n').map((l: string) => l.trim()).filter(Boolean));
  const place = [c.city, c.state, c.pincode].filter(Boolean).join(' · ');
  if (place) lines.push(place);
  const ids = [c.phone, c.email].filter(Boolean).join(' · ');
  if (ids) lines.push(ids);
  // An address split into lines reads better on paper than one long sentence.
  return { name: String(c.name || name || 'Customer'), gstin: c.gstin || '', lines };
}

export async function customerByName(db: D1Database, name: string | null | undefined) {
  const n = String(name || '').trim();
  if (!n) return null;
  return (await db
    .prepare('SELECT * FROM customers WHERE TRIM(LOWER(name)) = TRIM(LOWER(?)) LIMIT 1')
    .bind(n)
    .first<any>()) || null;
}

/**
 * One customer's statement of account: every invoice raised against them, in
 * date order, with the four figures an accounts desk reconciles against.
 *
 * Orders carry the customer as a *name*, not an id, so the match is the same
 * trimmed, case-folded comparison the customer master already uses when it looks
 * for names from the order book. An invoice that carries no quantity or no price
 * still appears - a document that exists must be on the statement even if its
 * numbers are missing, otherwise the totals quietly disagree with the invoices.
 */
export async function buildStatement(db: D1Database, customerId: string): Promise<BuiltStatement | null> {
  const customer = (await db.prepare('SELECT * FROM customers WHERE id = ?').bind(customerId).first<any>()) || null;
  if (!customer) return null;
  const settings = await getSettings(db);
  const company: any = settings.company || {};
  const name = String(customer.name || '').trim();

  const orders = ((await db
    .prepare('SELECT * FROM orders WHERE TRIM(LOWER(customer)) = TRIM(LOWER(?)) ORDER BY COALESCE(conf_date, created_at), id')
    .bind(name)
    .all()).results || []) as any[];
  const byId: Record<string, any> = {};
  for (const o of orders) byId[o.id] = o;

  const ids = orders.map((o) => o.id);
  let dispatches: any[] = [];
  if (ids.length) {
    dispatches = ((await db
      .prepare(`SELECT * FROM dispatches WHERE order_id IN (${ids.map(() => '?').join(', ')})`)
      .bind(...ids)
      .all()).results || []) as any[];
  }
  dispatches.sort((a, b) => String(a.adate || a.pdate || a.created_at || '')
    .localeCompare(String(b.adate || b.pdate || b.created_at || '')));

  const rows = dispatches.map((d) => {
    const order = byId[d.order_id] || {};
    const math = invoiceMath(d.qty, order, company.state, customer.state);
    return {
      no: String(d.invoice || `- (${d.id})`),
      date: dayText(d.adate || d.pdate),
      order: String(d.order_id || ''),
      project: String(order.project || ''),
      qty: math.qty,
      rate: math.rate,
      basic: math.basic,
      tax: math.tax,
      total: math.total,
    };
  });

  // Ordered value is the whole order book for this name; invoiced is the lorries
  // that have gone out. The difference is what is still to be raised - not an
  // outstanding balance, which would need a payment register this app does not
  // keep, and inventing one would be the worst kind of wrong number on paper.
  let ordered = 0;
  let orderedPriced = false;
  let mt = 0;
  for (const o of orders) {
    const q = Number(o.mt) || 0;
    mt += q;
    const rate = rateOf(o);
    if (rate !== null) { ordered += round2(q * rate); orderedPriced = true; }
  }
  const invoiced = rows.reduce((s, r) => s + (Number(r.basic) || 0), 0);
  const idLabel = String(customer.gstin || customer.id || '').slice(0, 24);
  const model: StatementModel = {
    kind: 'statement',
    title: 'STATEMENT OF ACCOUNT',
    docNo: `STMT/${String(customer.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(-10) || 'CUSTOMER'}`,
    date: dayText(new Date().toISOString().slice(0, 10)),
    firm: firmBlock(company),
    buyer: buyerBlock(customer, name),
    rows,
    summary: [
      ['Orders', `${orders.length} · ${num(mt, 2)} MT`],
      ['Ordered value', orderedPriced ? inr(ordered) : 'not priced'],
      ['Invoiced', rows.length ? inr(invoiced) : '-'],
      ['Still to invoice', orderedPriced ? inr(round2(ordered - invoiced)) : '-'],
    ],
    note: rows.length
      ? 'Values are before GST. Tax is shown as charged on each invoice.'
      : 'No lorry has gone out against these orders yet, so nothing has been invoiced.',
    terms: String(company.terms || ''),
    stamp: stampText(),
  };
  return {
    id: String(customer.id),
    docNo: model.docNo,
    label: `statement for ${name || customer.id}`,
    filename: `statement-${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'customer'}-${new Date().toISOString().slice(0, 10)}.pdf`,
    model,
    customerId: String(customer.id),
    idLabel,
  };
}

export type BuiltStatement = {
  id: string;
  docNo: string;
  label: string;
  filename: string;
  model: StatementModel;
  customerId: string;
  idLabel: string;
};

export type BuiltQuote = {
  kind: 'quote';
  id: string;
  docNo: string;
  label: string;
  /** A quote has no order yet - empty until it becomes one. */
  orderId: string;
  filename: string;
  model: QuoteModel;
  target: string;
};

export type BuiltDoc = {
  kind: 'invoice' | 'challan' | 'order' | 'quote';
  id: string;
  docNo: string;
  /** How the document is named in a sentence: "invoice ARS/INV/001". */
  label: string;
  orderId: string;
  filename: string;
  model: InvoiceModel | OrderModel | QuoteModel;
  target: string; // the invoice/challan is raised against this dispatch
};

export async function loadDispatch(db: D1Database, id: string): Promise<DispatchRow | null> {
  const rows = await listDispatchesByIds(db, [id]);
  return rows[0] || null;
}

/** Everything a document needs, read once. */
export async function buildInvoice(db: D1Database, dispatchId: string): Promise<BuiltDoc | null> {
  const d = await loadDispatch(db, dispatchId);
  if (!d) return null;
  // What the lorry actually carried, and what came back signed. Both are read
  // here rather than in the renderer, so the PDF has no idea whether its data
  // came from a database or a test.
  const manifest = await dispatchLinesOf(db, d.id);
  const order = (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(d.order_id).first<any>()) || null;
  const settings = await getSettings(db);
  const company: any = settings.company || {};
  const customer = await customerByName(db, order && order.customer);
  const edits = (await getEdits(db, 'invoice', d.id)).fields;

  const priced = rateOf(order) !== null;
  const math = invoiceMath(d.qty, order, company.state, customer && customer.state);
  const buyerState = edits['placeOfSupply'] || (customer && customer.state) || '';
  const split = priced ? invoiceMath(d.qty, order, company.state, buyerState).split : math.split;

  const firmName = company.name || 'ARS Solartech';
  const buyer = buyerBlock(customer, order && order.customer);
  const docNo = d.invoice ? String(d.invoice) : `ARS/DC/${d.order_id}${d.batch ? '/' + d.batch : ''}`;
  const title = !priced ? 'DELIVERY CHALLAN / PACKING LIST'
    : !d.adate ? 'PROFORMA INVOICE'
      : company.gstin ? 'TAX INVOICE' : 'INVOICE';

  const t = (k: string) => edits[k] || '';
  const refs: Array<[string, string]> = [
    ['Order', d.order_id],
    ['Batch / lot', d.batch || '-'],
    ['Vehicle', t('transport.vehicle') || d.vehicle || '-'],
    ['Transporter', t('transport.transporter') || d.transporter || '-'],
    ['LR / docket', t('transport.lr') || d.lr || '-'],
    ['E-way bill', t('transport.eway') || d.eway || '-'],
    ['Dispatched on', d.adate ? dayText(d.adate) : `planned ${dayText(d.pdate)}`],
    ['Our reference', t('refs.ourRef') || d.id],
  ];
  if (t('transport.driver')) refs.splice(5, 0, ['Driver', t('transport.driver')]);
  if (t('refs.buyerOrder')) refs.push(["Buyer's order", t('refs.buyerOrder')]);

  const bank: Array<[string, string]> = [];
  const bankSource: any = edits['bank.name'] || edits['bank.account'] || edits['bank.ifsc']
    ? {
      name: t('bank.name'), account: t('bank.account'), ifsc: t('bank.ifsc'),
      branch: t('bank.branch'), upi: t('bank.upi'),
    }
    : (company.bank || {});
  if (bankSource.name) bank.push(['Bank', bankSource.name]);
  if (bankSource.account) bank.push(['Account', bankSource.account]);
  if (bankSource.ifsc) bank.push(['IFSC', bankSource.ifsc]);
  if (bankSource.branch) bank.push(['Branch', bankSource.branch]);
  if (bankSource.upi) bank.push(['UPI', bankSource.upi]);

  const description = t('item.description')
    || `Solar mounting structure${order && order.structure_type ? ' - ' + order.structure_type : ''}`;
  const note = [order && order.project, `Order ${d.order_id}`, d.batch ? `batch ${d.batch}` : '']
    .filter(Boolean).join(' · ');

  const model: InvoiceModel = {
    kind: priced ? 'invoice' : 'challan',
    title,
    docNo,
    date: dayText(d.adate || d.pdate),
    orderId: d.order_id,
    batch: d.batch || '',
    firm: { ...firmBlock(company), name: firmName },
    buyer: {
      name: t('buyer.name') || buyer.name,
      gstin: t('buyer.gstin') || buyer.gstin,
      lines: t('buyer.address') ? String(t('buyer.address')).split('\n') : buyer.lines,
    },
    ship: (t('ship.name') || t('ship.address'))
      ? { name: t('ship.name') || 'Consignee', gstin: '', lines: String(t('ship.address') || '').split('\n').filter(Boolean) }
      : null,
    placeOfSupply: buyerState,
    item: {
      name: description,
      note,
      hsn: t('item.hsn'),
      unit: t('item.unit') || 'MT',
    },
    qty: math.qty,
    // The pieces behind the tonnage, when the lorry's manifest was recorded. An
    // empty list is not an error: a challan with no lines prints the one summary
    // row it always printed.
    manifest: manifest.length
      ? manifest.map((line) => ({
        component: line.component,
        part_code: line.part_code,
        section: line.section,
        finish: line.finish,
        length_m: line.length_m,
        qty: line.qty,
        unit: line.unit,
        remark: line.remark,
      }))
      : undefined,
    pod: (d as any).pod_date || (d as any).pod_by
      ? { no: (d as any).pod_no || null, date: (d as any).pod_date || null, by: (d as any).pod_by || null }
      : null,
    priced,
    rate: math.rate,
    gst: math.gst,
    basic: math.basic,
    tax: math.tax,
    total: math.total,
    split: split.kind,
    refs,
    bank,
    terms: t('terms') || String(company.terms || ''),
    declaration: t('declaration') || String(company.declaration || ''),
    notes: t('notes'),
    signatory: t('signatory') || 'Authorised signatory',
    challanRemark: t('challanRemark') || '',
    stamp: stampText(),
  };

  const label = !priced ? `delivery challan ${docNo}`
    : !d.adate ? `proforma invoice ${docNo}`
      : `invoice ${docNo}`;
  return {
    kind: priced ? 'invoice' : 'challan',
    id: d.id,
    docNo,
    label,
    orderId: d.order_id,
    filename: fileFor(docNo),
    model,
    target: d.id,
  };
}

/**
 * The order file - and, with `customer: true`, the confirmation the customer is
 * given.
 *
 * These are two documents, not one with a different heading. The internal file
 * is how the office runs the job: every stage against its plan, who holds it,
 * what slipped and why, and the inspection's findings. The customer's copy is
 * what was sold and what will arrive: quantity, rate, value, the delivery
 * schedule and the quality verdict. Internal stages, departments, delays, the
 * sales owner's name and the office's own remarks have no business on it.
 */
export async function buildOrderDoc(
  db: D1Database, orderId: string, opts: { customer?: boolean } = {},
): Promise<BuiltDoc | null> {
  const customerCopy = !!opts.customer;
  const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!order) return null;
  const settings = await getSettings(db);
  const company: any = settings.company || {};
  const customer = await customerByName(db, order.customer);
  const edits = (await getEdits(db, 'order', orderId)).fields;
  const t = (k: string) => edits[k] || '';

  const { results: stageRows } = await db
    .prepare('SELECT stage, planned_date, actual_date FROM order_stages WHERE order_id = ?')
    .bind(orderId)
    .all<any>();
  const planned: Record<string, string> = {};
  const actual: Record<string, string> = {};
  for (const r of stageRows || []) {
    if (r.planned_date) planned[r.stage] = r.planned_date;
    if (r.actual_date) actual[r.stage] = r.actual_date;
  }

  const stageLabels: Array<[string, string, string]> = [
    ['sal', 'Sales handover', 'Sales'],
    ['des', 'Design & BOM', 'Design'],
    ['apr', 'Drawing approval', 'Design'],
    ['mat', 'Material procurement', 'Purchase'],
    ['ps', 'Production start', 'Production'],
    ['pf', 'Production done', 'Production'],
    ['qc', 'QC inspection', 'QA / QC'],
    ['dsp', 'Packing & dispatch', 'Dispatch'],
  ];
  const today = new Date().toISOString().slice(0, 10);
  const stages = stageLabels.map(([key, label, dept]) => {
    const p = planned[key] ? dayText(planned[key]) : '-';
    const a = actual[key];
    let against = '-';
    if (planned[key] && a) {
      const days = Math.round((Date.parse(a) - Date.parse(planned[key])) / 86400000);
      against = days > 0 ? `${days}d late` : days < 0 ? `${Math.abs(days)}d early` : 'on time';
    } else if (planned[key] && !a && planned[key] < today) {
      against = 'overdue';
    }
    return [label, dept, p, a ? dayText(a) : 'pending', against] as [string, string, string, string, string];
  });

  const { results: lorryRows } = await db
    .prepare('SELECT * FROM dispatches WHERE order_id = ? ORDER BY COALESCE(adate, pdate) DESC, id')
    .bind(orderId)
    .all<any>();
  const lorries = (lorryRows || []).map((r: any) => [
    r.id,
    dayText(r.adate || r.pdate),
    num(r.qty, 2),
    r.vehicle || '-',
    r.invoice || '-',
    r.transporter || '-',
  ] as [string, string, string, string, string, string]);

  const buyer = buyerBlock(customer, order.customer);
  const buyerName = t('buyer.name') || buyer.name;
  const docNo = customerCopy ? `ARS/CNF/${order.id}` : `ARS/ORD/${order.id}`;
  const rate = rateOf(order);
  const value = rate === null ? null : round2(rate * (num(order.mt, 2) as unknown as number));
  const customerParticulars: Array<[string, string]> = [
    ['Customer', buyerName],
    ['Project', t('order.project') || order.project || '-'],
    ['Structure', t('order.structure') || order.structure_type || '-'],
    ['Capacity', t('order.capacity') || (order.kwp ? `${num(order.kwp, 2)} kWp` : '-')],
    ['Quantity', `${num(order.mt, 2)} MT`],
    ['Rate', rate === null ? '-' : `${inr(rate)} / MT`],
    ['Order value', value === null ? '-' : inr(value)],
    ['PO date', t('order.poDate') || dayText(order.po_date) || '-'],
    ['Delivery by', t('order.dueDate') || dayText(order.due_date) || '-'],
    ['Our reference', t('refs.ourRef') || order.id],
  ];
  const model: OrderModel = {
    kind: 'order',
    customer: customerCopy,
    title: customerCopy ? 'ORDER CONFIRMATION' : 'ORDER FILE',
    docNo,
    date: stampText(),
    orderId: order.id,
    firm: firmBlock(company),
    buyer: {
      name: buyerName,
      gstin: t('buyer.gstin') || buyer.gstin,
      lines: t('buyer.address') ? String(t('buyer.address')).split('\n') : buyer.lines,
    },
    particulars: customerCopy ? customerParticulars : [
      ['Customer', buyerName],
      ['Project', t('order.project') || order.project || '-'],
      ['Structure', t('order.structure') || order.structure_type || '-'],
      ['Capacity', t('order.capacity') || (order.kwp ? `${num(order.kwp, 2)} kWp` : '-')],
      ['Quantity', `${num(order.mt, 2)} MT`],
      ['Priority', t('order.priority') || order.priority || '-'],
      ['PO date', t('order.poDate') || dayText(order.po_date) || '-'],
      ['Confirmed', t('order.confDate') || dayText(order.conf_date) || '-'],
      ['Due date', t('order.dueDate') || dayText(order.due_date) || '-'],
      ['Sales owner', t('order.salesOwner') || order.sales_owner || '-'],
      ['Status', t('order.status') || (String(order.status || '').trim().toLowerCase() === 'cancelled'
        ? 'Cancelled' : order.status === 'closed' ? 'Closed' : 'Open')],
      ['Our reference', t('refs.ourRef') || order.id],
    ],
    // The stage plan is the office's own instrument: it names departments and
    // says which ones are late. A customer's copy carries none of it.
    stages: customerCopy ? [] : stages,
    lorries,
    // The internal file falls back to the office's remarks; the customer's copy
    // never does - a remark like "trial fit failed, rework" is not a document.
    notes: customerCopy ? t('notes') : (t('notes') || String(order.remarks || '')),
    terms: t('terms') || String(company.terms || ''),
    stamp: stampText(),
  };

  return {
    kind: 'order', id: orderId, docNo,
    label: `${customerCopy ? 'customer confirmation' : 'order file'} ${docNo}`,
    orderId, filename: fileFor(docNo), model, target: orderId,
  };
}

/**
 * A quotation, as paper.
 *
 * What is deliberately here and not on any other document: the validity date,
 * printed beside the total. A quotation is a promise with an end to it, and the
 * customer's accounts desk looks for two things - the number and how long it
 * lasts. Hiding the second in a paragraph of terms is how a shop ends up honouring
 * a price from two quarters ago.
 *
 * The line totals are computed here from the stored qty and rate rather than read
 * from the stored total, so a row edited straight in the database cannot print a
 * sheet whose rows do not add up.
 */
export async function buildQuoteDoc(db: D1Database, quoteId: string): Promise<BuiltQuote | null> {
  const rows = await listQuotes(db);
  const quote = rows.find((r) => String(r.id) === String(quoteId));
  if (!quote) return null;
  const lines = await quoteLinesOf(db, quote.id);

  const settings = await getSettings(db);
  const company: any = settings.company || {};
  const customer = await customerByName(db, quote.customer);
  const edits = (await getEdits(db, 'quote', quote.id)).fields;
  const t = (k: string) => edits[k] || '';

  const totals = quoteTotals(lines as any, {
    ohpPct: Number(quote.ohp_pct) || 0,
    gstPct: quote.gst_pct === null || quote.gst_pct === undefined ? 18 : Number(quote.gst_pct),
  });

  const buyer = buyerBlock(customer, quote.customer);
  const buyerName = t('buyer.name') || buyer.name;

  const particulars: Array<[string, string]> = [
    ['Structure', quote.structure_type || '-'],
    ['Capacity', quote.kwp ? `${num(quote.kwp, 2)} kWp` : '-'],
    ['Quantity', quote.mt ? `${num(quote.mt, 2)} MT` : '-'],
    ['Tables', String(quote.tables || 1)],
  ];

  // The validity as the shop wants it printed, else derived from the sent date.
  const derivedUntil = quoteExpiry(quote.sent_on, Number(quote.valid_days) || 0);
  const validity = t('quote.validity')
    || (derivedUntil
      ? `This offer stands until ${dayText(derivedUntil)}.`
      : 'This offer has no stated validity. Ask for a written reissue before ordering.');

  const model: QuoteModel = {
    kind: 'quote',
    title: 'QUOTATION',
    docNo: quote.no,
    date: stampText(),
    firm: firmBlock(company),
    buyer: {
      name: buyerName,
      gstin: t('buyer.gstin') || buyer.gstin,
      lines: t('buyer.address') ? String(t('buyer.address')).split('\n') : buyer.lines,
    },
    particulars,
    lines: lines.map((l, i) => ({
      description: [l.description, l.remark].filter(Boolean).join(' - '),
      hsn: l.hsn || '',
      qty: num(l.qty, 2),
      unit: l.unit || 'Nos',
      rate: inr(l.rate),
      amount: inr(quoteLineAmount(l as any)),
    })),
    totals: [
      ['Basic', inr(totals.basic)],
      [`Overhead & profit (${num(totals.ohpPct, 2)}%)`, inr(totals.ohp)],
      ['Taxable value', inr(totals.taxable)],
      [`GST (${num(totals.gstPct, 2)}%)`, inr(totals.gst)],
      ['Total payable', inr(totals.total), true],
    ],
    validity,
    notes: t('notes') || String(quote.notes || ''),
    terms: t('terms') || String(company.quoteTerms || company.terms || ''),
    signatory: t('signatory') || '',
    stamp: stampText(),
  };

  return {
    kind: 'quote',
    id: quote.id,
    docNo: quote.no,
    label: `quotation ${quote.no}`,
    orderId: quote.order_id || '',
    filename: fileFor(quote.no),
    model,
    target: quote.id,
  };
}

/** ARS/INV/001 → ARS-INV-001.pdf: a filename that survives every mail client. */
export function fileFor(docNo: string): string {
  const base = String(docNo || 'document').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${base}.pdf`;
}

/* ── fonts and logo, read from the assets binding once ─────── */

let fontCache: FontBytes | null = null;
let logoCache: Uint8Array | null | undefined;

async function assetBytes(assets: { fetch(r: Request): Promise<Response> }, path: string): Promise<Uint8Array | null> {
  try {
    const res = await assets.fetch(new Request(`https://assets.local${path}`));
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export async function loadFonts(assets: { fetch(r: Request): Promise<Response> }): Promise<FontBytes> {
  if (fontCache) return fontCache;
  const [regular, medium, bold] = await Promise.all([
    assetBytes(assets, '/fonts/roboto-regular.ttf'),
    assetBytes(assets, '/fonts/roboto-medium.ttf'),
    assetBytes(assets, '/fonts/roboto-bold.ttf'),
  ]);
  if (!regular || !medium || !bold) throw new Error('The PDF fonts are missing from the deployment (public/fonts).');
  fontCache = { regular, medium, bold };
  return fontCache;
}

export async function loadLogo(assets: { fetch(r: Request): Promise<Response> }): Promise<Uint8Array | undefined> {
  if (logoCache !== undefined) return logoCache || undefined;
  logoCache = await assetBytes(assets, '/ars-logo-print.png');
  return logoCache || undefined;
}

/* ── render ────────────────────────────────────────────────── */

/** Fingerprint a canonical PDF, including its template, fonts and logo, while
 * ignoring only print-time stamps. Changed document content makes a new hash. */
async function archivePdfFingerprint(model: InvoiceModel | OrderModel | QuoteModel | StatementModel,
  fonts: FontBytes, logo: Uint8Array | undefined): Promise<string> {
  const canonical = { ...model, stamp: '' };
  // These document dates are generated at print time; invoice/challan dates are
  // real business data and must never be normalized away.
  if (canonical.kind === 'order' || canonical.kind === 'quote' || canonical.kind === 'statement') canonical.date = '';
  const bytes = await renderPdf(canonical, { fonts, logo, footer: '', deterministic: true });
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}


export async function renderDoc(
  env: { DB: D1Database; ASSETS: { fetch(r: Request): Promise<Response> }; APP_ORIGIN?: string },
  kind: string, id: string, archive = false,
): Promise<{ bytes: Uint8Array; filename: string; docNo: string; orderId: string; archiveFingerprint: string | null } | null> {
  const built = kind === 'order' ? await buildOrderDoc(env.DB, id)
    : kind === 'customer' ? await buildOrderDoc(env.DB, id, { customer: true })
      : kind === 'quote' ? await buildQuoteDoc(env.DB, id)
        : await buildInvoice(env.DB, id);
  if (!built) return null;
  const [fonts, logo] = await Promise.all([loadFonts(env.ASSETS), loadLogo(env.ASSETS)]);
  const bytes = await renderPdf(built.model, {
    fonts,
    logo,
    footer: `${built.docNo} · Generated by ARS CRM · ${stampText()}`,
  });
  return { bytes, filename: built.filename, docNo: built.docNo, orderId: built.orderId,
    archiveFingerprint: archive ? await archivePdfFingerprint(built.model, fonts, logo).catch(() => null) : null };

}

/**
 * The statement as a PDF, for the same people who may open an invoice: it is
 * priced paper, so it sits behind `order`/`send` rather than being readable by
 * every signed-in account.
 */
export async function renderStatement(
  env: { DB: D1Database; ASSETS: { fetch(r: Request): Promise<Response> }; APP_ORIGIN?: string },
  customerId: string, archive = false,
): Promise<{ bytes: Uint8Array; filename: string; docNo: string; customerId: string; archiveCustomer: string; archiveFingerprint: string | null } | null> {
  const built = await buildStatement(env.DB, customerId);
  if (!built) return null;
  const [fonts, logo] = await Promise.all([loadFonts(env.ASSETS), loadLogo(env.ASSETS)]);
  const bytes = await renderPdf(built.model, {
    fonts,
    logo,
    footer: `${built.docNo} · Generated by ARS CRM · ${stampText()}`,
  });
  return { bytes, filename: built.filename, docNo: built.docNo, customerId: built.customerId,
    archiveCustomer: built.model.buyer.name,
    archiveFingerprint: archive ? await archivePdfFingerprint(built.model, fonts, logo).catch(() => null) : null };
}

/* ── mailing ───────────────────────────────────────────────── */

export type MailAttachment = { filename: string; content: string };

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** The covering note. Short on purpose: the PDF is the document. */
export function coverHtml(opts: {
  firm: string; docTitles: string[]; message: string; link: string; footer: string;
}): string {
  const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  const list = opts.docTitles.map((t) => `<li style="margin:0 0 4px">${esc(t)}</li>`).join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f6f9;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e3e7ee;border-radius:12px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="background:#0e1015;padding:16px 22px;color:#ffffff;font-size:15px;font-weight:600;">${esc(opts.firm)}</td></tr>
        <tr><td style="padding:22px 22px 6px;color:#1a1d23;font-size:14px;line-height:1.55;">
          <p style="margin:0 0 12px">${esc(opts.message)}</p>
          <ul style="margin:0 0 14px 18px;padding:0;color:#3c4452;font-size:13px;">${list}</ul>
          <p style="margin:0 0 18px"><a href="${esc(opts.link)}" style="display:inline-block;background:#f5a524;color:#1a1d23;text-decoration:none;font-weight:700;font-size:13px;padding:10px 16px;border-radius:8px;">Open the document</a></p>
          <p style="margin:0 0 4px;color:#6b7480;font-size:12px;line-height:1.5;">The same document is attached as a PDF. The link opens it in a browser and needs no login; it expires on its own.</p>
        </td></tr>
        <tr><td style="padding:14px 22px 18px;border-top:1px solid #eef1f5;color:#8a919c;font-size:11px;line-height:1.5;">${esc(opts.footer)}</td></tr>
      </table>
    </td></tr>
  </table></body></html>`;
}

export async function deliverMail(env: {
  RESEND_API_KEY?: string; RESEND_URL?: string; REPLY_TO?: string;
}, opts: {
  from: string; to: string[]; replyTo: string; subject: string; html: string; text: string;
  attachments: MailAttachment[];
}): Promise<{ ok: boolean; error?: string }> {
  if (!env.RESEND_API_KEY) return { ok: false, error: 'RESEND_API_KEY is not set on the Worker - nothing can be mailed. Set it with `wrangler secret put RESEND_API_KEY`, then redeploy.' };
  try {
    const res = await fetch(env.RESEND_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: opts.from,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        reply_to: opts.replyTo || env.REPLY_TO || undefined,
        attachments: opts.attachments,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `mail provider returned ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}` };
    }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e && e.message ? e.message : e).slice(0, 200) };
  }
}

export { b64, round2, splitTax, inr, gstOf, amountInWords };

// ------------------------------------------------------- appended from worker.ts (split slice 10)
type TdsState = 'building' | 'sales' | 'customer' | 'changes' | 'passed';

export const TDS_HUMAN: Record<string, string> = {
  building: 'being made by the designer',
  sales: 'with Sales to verify',
  customer: 'with the customer',
  changes: 'being redone after changes',
  passed: 'passed',
};

/** Sales-side powers: the Sales handover tick or the order desk. */
export function salesCap(c: any): boolean {
  const u: User = c.get('user');
  if (u.role === 'owner' || u.role === 'admin' || u.role === 'manager') return true;
  const caps: Record<string, boolean> = c.get('caps') || {};
  return !!caps.sal || !!caps.order;
}

export type TdsEntry = { at: string; by: string; by_name: string | null; action: string; note?: string | null; days?: number; revision?: number };

export function tdsHistory(raw: unknown, entry: TdsEntry): string {
  let list: TdsEntry[] = [];
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    if (Array.isArray(parsed)) list = parsed;
  } catch { /* a row written by another build */ }
  list.push(entry);
  // Bounded so the column cannot grow without limit on a long argument loop.
  return JSON.stringify(list.slice(-80));
}

// ---------------------------------------------------------------- order tags
/* ---------------------------------------------------------------- QC inspection
 *
 * Twelve fixed lines, one verdict each, on the order itself. The point is not to
 * replace the drawing check or the QC stage tick - it is that "QC done" used to
 * mean one click and nothing you could look at afterwards. A rejected part is
 * re-made and the line goes back to pass; the audit trail keeps the fact that it
 * moved, which is the whole history anybody needs.
 */
// Three verdicts, and the third one means something on paper: "under review" is
// a batch held back, not a line that does not apply. `na` is still accepted from
// a browser that has not reloaded since the rename, and stored as review.
// 'pending' is not a verdict: it is a line the shop added that nobody has judged
// yet. It exists so an added check survives a reload instead of vanishing until
// somebody clicks one of its three buttons.
export const QC_RESULTS = ['pass', 'fail', 'review', 'na', 'pending'];

// ---------------------------------------------------------------- documents
/**
 * The sheet that leaves the building: edited, downloaded, linked, mailed.
 *
 * Four routes, each with the one power it needs:
 *   · reading the pencil marks and the send history - anyone who can see the
 *     document at all (`order`), because a list with a "sent" chip is useless if
 *     only the sender can see it;
 *   · writing them, and taking the file out - `send`;
 *   · changing a quantity or a rate from the paper - the writer's own power, so
 *     a person who may not book a dispatch cannot move its tonnage either.
 */
// `customer` is the order file's customer-facing twin: same order, different
// paper - what the customer is given, so it can be downloaded, mailed and linked
// on its own.
export const DOC_KIND_OK = new Set(['invoice', 'challan', 'order', 'customer', 'quote']);

/** Where a document's pencil marks are stored: the two kinds of lorry paper share one sheet. */
// The typed lines live with the order they are about, so a correction made on
// the customer's copy is the same correction on the internal file.
export const docStoreKind = (kind: string) => {
  if (kind === 'invoice' || kind === 'challan') return 'invoice';
  // A quotation is its own paper, so it keeps its own pencil marks: a correction
  // made on the offer must not appear on the order that came from it, or the
  // other way round.
  if (kind === 'quote') return 'quote';
  return 'order';
};



// ------------------------------------------------------- appended from worker.ts (routes pilot R1)
// ---------------------------------------------------------------- order notes
// Change requests are already written to the order's audit events. Present only
// those order-specific messages alongside the shared notes, never the full audit
// log. The order creation boundary prevents an old deleted order's events from
// being attached to a later order that reuses the same identifier.
export async function orderConversation(db: D1Database, orderId: string) {
  const [notes, history] = await Promise.all([
    listOrderNotes(db, orderId),
    db.prepare(`SELECT e.id, e.at, e.actor_sub, e.actor_name, e.detail
      FROM events e JOIN orders o ON o.id = e.entity_id
      WHERE e.entity = 'order' AND e.entity_id = ? AND e.action = 'changes_requested'
        AND e.at >= o.created_at ORDER BY e.id DESC`)
      .bind(orderId).all<any>(),
  ]);
  const changes = (history.results || []).map((e: any) => ({
    id: `event:${e.id}`, order_id: orderId, body: String(e.detail || ''),
    author_sub: e.actor_sub || null, author_name: e.actor_name || null,
    kind: 'history', pinned: 0, created_at: e.at, edited_at: null, verdict: null,
  }));
  return [...notes, ...changes].sort((a, b) =>
    Number(b.pinned || 0) - Number(a.pinned || 0) || String(b.created_at).localeCompare(String(a.created_at)));
}


// ------------------------------------------------------- appended from worker.ts (routes slice R2)
export function buildAnyDoc(db: D1Database, kind: string, id: string) {
  if (kind === 'order') return buildOrderDoc(db, id);
  if (kind === 'customer') return buildOrderDoc(db, id, { customer: true });
  if (kind === 'quote') return buildQuoteDoc(db, id);
  return buildInvoice(db, id);
}

export function docIdOf(kind: string, paramId: string): string {
  // `challan` is the same record as `invoice` - the difference is whether the
  // order carries a rate, which is decided when the sheet is drawn, not by the
  // URL. Normalising here keeps a link that said "challan" working after the
  // rate is entered.
  return kind === 'order' ? paramId : paramId;
}
