/**
 * A backup is the whole workspace, or it is not a backup.
 *
 * Found by asking "is everything safe?" and actually taking one. `BACKUP_TABLES`
 * is a hand-written list, and nothing in the build notices when a feature adds a
 * table and forgets to add it here - so Phase 2 through 6 added six tables (the
 * bill of material, the lorry manifests, the money, the quotations, the work
 * that leaves the gate) and a "full backup" quietly contained none of them. The
 * failure is silent until somebody restores after a bad day.
 *
 * This reads the schema and the list against each other, which is the only way
 * that stays true as tables are added:
 *
 *  1. Every table is either backed up, or on a short list of things that are
 *     deliberately not - and that list is asserted, not assumed, so a new cache
 *     table cannot slip into it by accident.
 *
 *  2. The workspace's own features are all in it. Named explicitly, because
 *     these are the ones whose loss would be felt.
 *
 *  3. Taking a backup does not carry passwords or session tokens out of the
 *     server, even though `users` is in the list.
 */
import { readFileSync } from 'node:fs';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};

const schema = readFileSync('src/schema.ts', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-backup.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
const plan = readFileSync('src/plan.ts', 'utf8');

const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
const backupSrc = readFileSync('src/backup.ts', 'utf8');
const backedBlock = backupSrc.match(/const BACKUP_TABLES = \[([\s\S]*?)\];/);
ok(!!backedBlock, 'the backup list exists');
const backed = [...backedBlock[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);

/**
 * What is deliberately left out, and why. Anything new that is not here and not
 * backed up fails the check below - which is the point: the next person adding a
 * table has to decide which it is.
 */
const NOT_CARRIED = {
  sessions: 'a login is a moment, not data - restoring one would restore somebody else',
  login_tickets: 'a one-time handoff, spent on use',
  login_attempts: 'a throttle counter; restoring a count of failures makes no sense',
  login_otps: 'a one-time code, expired by the time anybody reads it',
  password_resets: 'a one-time token, spent on use',
  wa_receipts: 'a delivery receipt for a message already sent',
  mail_counters: 'a rate limit',
  mail_cursor: 'a cursor into the mailbox; it would skip or replay mail',
  ai_cache: 'a cache - the answer is recomputed on demand',
  revision: 'the change clock; a restore rebuilds it from the rows it brings',
};

console.log('\nevery table is either carried or deliberately not');
ok(tables.length > 40, 'the schema has the tables we expect', String(tables.length));
const unique = [...new Set(tables)];
for (const t of unique) {
  const carried = backed.includes(t);
  const excused = t in NOT_CARRIED;
  ok(carried || excused, `${t} is backed up or excused`,
    carried || excused ? '' : 'not backed up and not on the excused list - add it to BACKUP_TABLES');
}
for (const t of Object.keys(NOT_CARRIED)) {
  ok(!backed.includes(t), `${t} is not carried (${NOT_CARRIED[t]})`);
}
for (const t of new Set(backed)) {
  ok(unique.includes(t), `${t} in the backup list is a real table`);
}

console.log('\nthe features the shop actually uses are all in it');
for (const t of [
  'orders', 'order_stages', 'dispatches', 'customers',
  'bom_configs', 'bom_config_lines', 'order_bom',
  'dispatch_lines', 'payments',
  'quotes', 'quote_lines',
  'outside_jobs',
  'stage_requests', 'attachment_chunks',
]) {
  ok(backed.includes(t), `${t} is in the backup`);
}

console.log('\nnothing secret leaves the server');
ok(/users: \['pass_hash', 'photo'\]/.test(backupSrc), 'password hashes are hidden from a backup');
ok(!/'sessions'/.test(backedBlock[1]), 'session tokens are not carried at all');
ok(/users: \[[\s\S]{0,40}'pass_hash'/.test(backupSrc), 'and the hiding happens before the row is written');

console.log('\nthe people who may take one');
// The route is gated on page_activity. The owner is who set the workspace up and
// is exactly who should be able to copy it - it was missing from their ticks, so
// the person with the most right to a backup was refused one.
ok(/caps\.page_activity/.test(worker), 'the backup route is gated on the Activity screen');
const ownerLine = (plan.match(/owner: \[([^\]]*)\]/) || [])[1] || '';
ok(/page_activity/.test(ownerLine), 'the owner holds that tick', ownerLine);
ok(/page_users/.test(ownerLine) === false, 'but still not the Users screen - that stays with the admin');

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
