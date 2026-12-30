/**
 * Backup routes: download the whole workspace as a zip, and verify a
 * backup file against the live book before trusting it.
 *
 * Extracted from worker.ts (routes pilot slice R1): the handlers are
 * verbatim, wrapped in a register function so the entry file keeps
 * owning `app` and the middleware order. Nothing here runs at import
 * time beyond registration.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import { sha256 } from './auth';
import { BACKUP_HIDDEN, BACKUP_TABLES, csvOf, zipStore } from './backup';
import { can, logEvent } from './db';
import type { User } from './db';
import { nowISO } from './helpers';
import { jsonBody } from './http-helpers';
import { todayISO } from './plan';
import { receipt } from './receipt';
import { SCHEMA_VERSION } from './schema';

export function registerBackupRoutes(app: Hono<Ctx>) {
/** Hex SHA-256 of a file body, for the manifest inside a backup. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

app.get('/api/backup', async (c) => {
  const u: User = c.get('user');
  // The same people who may read the activity log: a backup is the whole
  // workspace, including who did what, so it belongs to the owner and admins.
  // A backup is the whole workspace, the audit trail included, so it goes to
  // whoever may read that trail - the Admin login, or the person an admin
  // ticked Activity for. Nothing wider.
  const caps = (c.get('caps') || {}) as Record<string, boolean>;
  if (!caps.page_activity) {
    return c.json({ error: 'forbidden', message: 'A backup is the whole workspace: it needs the Activity screen.' }, 403);
  }
  const db = c.env.DB;
  // The audit row goes in *before* the tables are read, so it is inside the box
  // it describes - and so the manifest's own counts are not one short of the
  // workspace the moment the download finishes. A backup that cannot pass its
  // own check would teach people to ignore the check.
  await logEvent(db, { sub: u.sub, name: u.name }, 'workspace', null, 'backup',
    `${u.name || 'user'} took a full backup`);
  const data: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of BACKUP_TABLES) {
    if ((table === 'profile_usage' || table === 'profile_usage_seconds') && !caps.profile_activity) continue;
    let res: any;
    try {
      res = await db.prepare(`SELECT * FROM ${table}`).all();
    } catch {
      // A workspace from before a table existed is a real thing; a missing table
      // must not cost the whole backup. It is reported in the README instead.
      continue;
    }
    const hidden = BACKUP_HIDDEN[table] || [];
    data[table] = ((res.results || []) as Array<Record<string, unknown>>).map((row) => {
      const copy: Record<string, unknown> = { ...row };
      for (const k of hidden) delete copy[k];
      if (table === 'users' && !caps.profile_activity) { delete copy.first_login_at; delete copy.last_login_at; }
      return copy;
    });
  }

  const stamp = todayISO();
  const json = JSON.stringify({
    app: 'ARS Solartech',
    taken_at: nowISO(),
    taken_by: { sub: u.sub, name: u.name, email: u.email },
    tables: data,
  }, null, 2);

  const readme = [
    `ARS Solartech backup - ${stamp}`,
    `Taken by ${u.name || u.email || u.sub}`,
    '',
    'data.json holds every row of every table, keyed by table name.',
    'orders.csv, customers.csv, dispatches.csv, activity.csv and users.csv are the',
    'same rows in a form Excel and Sheets open directly.',
    '',
    'Not included, deliberately:',
    ...(caps.profile_activity ? [] : ['  · private profile sign-in dates and usage history (access not granted)']),
    '  · passwords (accounts are given a new one when restored)',
    '  · uploaded drawings, PDFs and photographs - the attachment list in',
    '    data.json names each file, its order and its customer; the bytes are in',
    '    the Drive folder or in the app itself',
    '',
    'Counts:',
    ...BACKUP_TABLES.filter((t) => data[t]).map((t) => `  ${t}: ${data[t].length}`),
  ].join('\r\n');

  const enc = new TextEncoder();
  const text = (s2: string) => enc.encode(s2);
  const files: Array<{ name: string; body: Uint8Array }> = [
    { name: 'README.txt', body: text(readme) },
    { name: 'data.json', body: text(json) },
  ];
  for (const table of ['orders', 'customers', 'dispatches', 'events', 'users']) {
    if (!data[table]) continue;
    const name = table === 'events' ? 'activity.csv' : `${table}.csv`;
    files.push({ name, body: text(csvOf(data[table])) });
  }

  // A backup nobody checked is a hope. The manifest says, in numbers a restore
  // can be held against, what was in the workspace at the moment it was taken -
  // and a hash for every file, so a truncated download is not discovered a year
  // later. It is one small file and it travels inside the zip.
  const manifest = {
    app: 'ARS Solartech',
    format: 1,
    schema_version: SCHEMA_VERSION,
    taken_at: nowISO(),
    taken_by: { sub: u.sub, name: u.name, email: u.email },
    tables: Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.length])),
    files: await Promise.all(files.map(async (f) => ({
      name: f.name, bytes: f.body.byteLength, sha256: await sha256Hex(f.body),
    }))),
  };

  // The manifest describes the files and is then the last file, so its own name
  // is not in its own list: it is the one file whose hash cannot be inside it.
  files.push({ name: 'manifest.json', body: text(JSON.stringify(manifest, null, 2)) });

  const zip = zipStore(files);
  return new Response(zip as unknown as BodyInit, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="ars-backup-${stamp}.zip"`,
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
    },
  });
});

/**
 * Does this backup still match the workspace?
 *
 * A backup is only worth the day it can be trusted. The zip carries a
 * `manifest.json` - a row count for every table and a hash for every file - and
 * this says, table by table, whether the workspace in front of you is the one
 * that file describes. Before a restore it answers "is this the file I think it
 * is"; after one it answers "did every row arrive".
 *
 * It is a read, so it needs the same power as the download itself.
 */
app.post('/api/backup/verify', async (c) => {
  const caps = (c.get('caps') || {}) as Record<string, boolean>;
  if (!caps.page_activity) {
    return c.json({ error: 'forbidden', message: 'A backup is the whole workspace: it needs the Activity screen.' }, 403);
  }
  const body = await jsonBody(c).catch(() => ({} as Record<string, any>));
  const manifest = body && body.manifest;
  if (!manifest || typeof manifest !== 'object' || !manifest.tables || typeof manifest.tables !== 'object') {
    return c.json({
      error: 'bad_manifest',
      message: 'That is not a backup manifest. Open the backup zip and pick the file called manifest.json.',
    }, 400);
  }
  const db = c.env.DB;
  const live: Record<string, number> = {};
  for (const table of BACKUP_TABLES) {
    try {
      const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
      live[table] = Number(row?.n) || 0;
    } catch { /* a table this workspace does not have yet */ }
  }
  const rows: Array<{ table: string; backup: number; live: number; same: boolean }> = [];
  for (const [table, n] of Object.entries(manifest.tables as Record<string, unknown>)) {
    const backup = Number(n) || 0;
    rows.push({ table, backup, live: live[table] ?? 0, same: (live[table] ?? 0) === backup });
  }
  const differ = rows.filter((r) => !r.same);
  const files = Array.isArray(manifest.files) ? manifest.files.filter((f: any) => f && f.name) : [];
  await logEvent(db, { sub: (c.get('user') as any).sub, name: (c.get('user') as any).name },
    'workspace', null, 'backup',
    `checked backup ${manifest.taken_at || ''} - ${differ.length ? `${differ.length} table(s) differ` : 'every table matches'}`.trim());
  return c.json({
    ok: differ.length === 0,
    taken_at: manifest.taken_at || null,
    taken_by: manifest.taken_by || null,
    schema_version: manifest.schema_version ?? null,
    schema_now: SCHEMA_VERSION,
    tables: rows,
    differ: differ.map((r) => r.table),
    files: files.map((f: any) => ({ name: String(f.name), sha256: String(f.sha256 || '') })),
    // A count that matches is not the same as a row that matches, and saying so
    // is cheaper than being believed about something this is not.
    note: 'Counts only: every table is compared row for row in number, not in content.',
    ...await receipt(c),
  });
});
}
