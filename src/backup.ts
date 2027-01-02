/**
 * The company's data, in one file somebody can keep.
 *
 * This is the answer to the only question a backup really has to answer: if the
 * database is gone tomorrow, is the order book gone with it? Before this, the
 * closest thing was "Export orders CSV", which writes two tables out of thirty
 * and loses every note, every stage date, every invoice line somebody retyped.
 *
 * Two decisions worth stating:
 *
 *   · It is a ZIP with no compression. A store-only archive needs no deflate
 *     call, no library and no CPU budget, and a JSON file compresses to nothing
 *     once the browser or the disk sees it anyway. The format is written out by
 *     hand below - forty lines of headers that cannot drift with a dependency.
 *   · Password hashes and photographs do not travel. A backup is a file that
 *     gets mailed, copied to a pen drive and left in a drawer; a hash in one is
 *     an offline cracking target forever, and no restore needs it - a restored
 *     account is given a new password by the admin.
 */

/** Bytes of a store-only ZIP, in the order the central directory needs them. */

export function zipStore(files: Array<{ name: string; body: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const now = new Date();
  // DOS time: seconds are counted in units of two, and the year starts at 1980.
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.body);
    const head = new Uint8Array(30 + name.length);
    const dv = new DataView(head.buffer);
    dv.setUint32(0, 0x04034b50, true); // local file header
    dv.setUint16(4, 20, true); // version needed
    dv.setUint16(6, 0x0800, true); // UTF-8 names
    dv.setUint16(8, 0, true); // stored
    dv.setUint16(10, dosTime, true);
    dv.setUint16(12, dosDate, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, f.body.length, true);
    dv.setUint32(22, f.body.length, true);
    dv.setUint16(26, name.length, true);
    dv.setUint16(28, 0, true);
    head.set(name, 30);
    locals.push(head, f.body);

    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); // central directory entry
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.body.length, true);
    cv.setUint32(24, f.body.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    centrals.push(cen);

    offset += head.length + f.body.length;
  }

  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); // end of central directory
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + cdSize + end.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One cell. Excel and Sheets both reopen this without a prompt. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows as CSV with a header. Order of columns follows the first row. */
export function csvOf(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map((k) => cell(r[k])).join(','));
  return lines.join('\r\n') + '\r\n';
}

// ------------------------------------------------------- appended from worker.ts (split slice 9)
// ---------------------------------------------------------------- backup
/**
 * Every table, as one file, for the person responsible for the workspace.
 *
 * The passwords never travel (a hash in a file somebody mails is a permanent
 * offline target, and a restore gives accounts a new password anyway), and
 * neither do the uploaded photographs and drawings - those are bytes measured in
 * megabytes each, they already live in the Drive folder, and the manifest below
 * names every one of them so nothing is invisible.
 */
/**
 * Every table a restore would need to put the workspace back.
 *
 * This list is the one place a new feature can quietly lose data: a table that
 * is not here is not backed up, and nothing says so until somebody restores
 * after a bad day and finds the quotations gone. Phase 2 through 6 added six
 * tables - the bill of material, the lorry manifests, the money, the quotations,
 * the job work - and none of them were in this list, so a "full backup" was
 * missing everything the shop had done since.
 *
 * A smoke reads this against the schema: every table except the ones that are
 * deliberately not carried (sessions, caches, throttle counters) must appear.
 */
export const BACKUP_TABLES = [
  'users', 'settings', 'stakeholders', 'customers', 'orders', 'order_stages',
  'dispatches', 'dept_people', 'access_requests', 'events', 'qc_checks',
  'notifications', 'order_notes', 'order_tags', 'attachments', 'saved_views',
  'alerts', 'mail_log', 'dispatch_logs', 'notice_used', 'doc_edits', 'doc_sends',
  // Derived audit summaries are plain tables, so the exhaustive backup contract
  // carries them too. The FTS virtual table is intentionally excluded.
  'event_facets', 'order_activity',
  'doc_links', 'user_likes', 'notification_reads', 'profile_usage', 'profile_usage_seconds',
  // The bill of material: the configurations the design floor maintains, and the
  // sheet as it was sold on each order.
  'bom_configs', 'bom_config_lines', 'order_bom',
  // What each lorry carried. A dispatch restores as a number without this.
  'dispatch_lines',
  // Plugin keys saved from Settings: without it a restore loses every
  // connection the office set up, and the assistant with them.
  'ai_keys',
  // Money received, and the terms it was promised on.
  'payments',
  // The quotations and the paper they became.
  'quotes', 'quote_lines',
  // The work that left the gate.
  'outside_jobs',
  // Work asked for and not yet done. Not a cache: a request somebody made that
  // the next person has to answer.
  'stage_requests',
  // The sales desk: the enquiries themselves, the story of how each one moved,
  // and the numbers the shop is held to. Lose these and the win rate, the
  // funnel and the reason last quarter was bad all go with them.
  'leads', 'lead_touches', 'sales_targets', 'lead_numbers',
  // Where those enquiries come from. The table carries the channels' keys, and a
  // restore without it leaves six switched-off channels whose senders are still
  // posting into an endpoint that now refuses them - so it travels with the rest.
  // The intake log travels too: it is the only record of what a channel sent
  // that could not be read.
  'sales_connections', 'sales_intake',
  // The bytes of a file. `attachments` without these restores an index of
  // filenames pointing at nothing.
  'attachment_chunks',
];

// Columns that must not leave the server, per table. `photo` is a data URL the
// profile card draws - a megabyte of base64 that no restore needs.
export const BACKUP_HIDDEN: Record<string, string[]> = {
  users: ['pass_hash', 'photo'],
  notifications: ['html'],
  // A channel's key is a credential: it lets whoever holds it write enquiries
  // into the desk. A backup file gets mailed around, so the key does not travel
  // in it. A restored channel comes back switched on with no key, which the
  // intake log says plainly, and the shop pastes the key once.
  sales_connections: ['secret'],
};

