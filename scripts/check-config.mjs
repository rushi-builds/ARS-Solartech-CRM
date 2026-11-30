/**
 * Config values that are one character away from dangerous.
 *
 * This file exists because of a real near miss: a Cloudflare account id was
 * hand-typed into an instruction as `e01fba682066aaeeabe41fc5a148466` - 31
 * characters, one short, and a different string from the real one in every
 * comparison. A 31-character id is not a typo you notice; it looks exactly like
 * a 32-character id until something fails, and a deletion is not the place to
 * find out.
 *
 * So the shape is checked mechanically instead of by eye, and the check is a
 * test rather than a comment. Nothing here needs a network or a login: it reads
 * the config that is about to be deployed.
 */
import { readFileSync } from 'node:fs';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const strip = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const cfg = JSON.parse(strip(readFileSync('wrangler.jsonc', 'utf8')));

console.log('the account id is the right shape');
ok(/^[a-f0-9]{32}$/.test(cfg.account_id || ''), 'account_id is 32 lowercase hex',
  `${cfg.account_id} (${(cfg.account_id || '').length} chars)`);

console.log('\nthe database id is a uuid, and it is not the old one');
const db = (cfg.d1_databases || [])[0] || {};
ok(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(db.database_id || ''),
  'database_id is a uuid', db.database_id);
// The source account's database. It must never reappear here: the whole point
// of the migration is that this project reads exactly one database.
ok(db.database_id !== 'c456aba5-1466-48a8-9554-303c600f41c8',
  'database_id is not the old KTM database', db.database_id);

console.log('\nAI routing is configuration, not a credential');
const vars = cfg.vars || {};
ok(typeof vars.AI_BASE_URL === 'string' && /^https:\/\//.test(vars.AI_BASE_URL),
  'AI_BASE_URL is set and https', vars.AI_BASE_URL || 'missing');
ok(typeof vars.AI_MODEL === 'string' && vars.AI_MODEL.length > 0,
  'AI_MODEL is set', vars.AI_MODEL || 'missing');
// A key in `vars` would be committed to the repository and shipped in plaintext
// config. It belongs in `wrangler secret put`.
ok(!('OPENAI_API_KEY' in vars), 'no API key is committed in vars');
ok(!('RESEND_API_KEY' in vars), 'no mail key is committed in vars');

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
