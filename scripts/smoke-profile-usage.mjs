/** Exercise the actual activity summary SQL with legacy and second-resolution rows. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const source = readFileSync('src/routes-identity.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8');
const sql = source.match(/prepare\(`(WITH minutes AS \([\s\S]*?ORDER BY day DESC)`\)/)?.[1];
assert.ok(sql, 'the actual summary SQL is present');
const bitCount = column => Array.from({length:30}, (_, i) => `(((${column}) & ${2 ** i}) != 0)`).join(' + ');
const low = `(low | CASE WHEN (slots & 1) != 0 THEN 32767 ELSE 0 END | CASE WHEN (slots & 2) != 0 THEN 1073709056 ELSE 0 END)`;
const high = `(high | CASE WHEN (slots & 4) != 0 THEN 32767 ELSE 0 END | CASE WHEN (slots & 8) != 0 THEN 1073709056 ELSE 0 END)`;
const query = sql.replace('${bitCount(low)}', bitCount(low)).replace('${bitCount(high)}', bitCount(high));
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE profile_usage (sub TEXT, minute INTEGER, slots INTEGER, PRIMARY KEY(sub,minute)); CREATE TABLE profile_usage_seconds (sub TEXT, minute INTEGER, low INTEGER, high INTEGER, PRIMARY KEY(sub,minute))');
const before = Date.parse('2026-06-01T18:29:00Z') / 60000;
const after = before + 1;
db.prepare('INSERT INTO profile_usage VALUES (?, ?, ?)').run('one', before, 8);
db.prepare('INSERT INTO profile_usage_seconds VALUES (?, ?, ?, ?)').run('one', before, 1, 1 << 20); // one new, one overlapping
 db.prepare('INSERT INTO profile_usage_seconds VALUES (?, ?, ?, ?)').run('one', after, 1, 1 << 29);
db.prepare('INSERT INTO profile_usage_seconds VALUES (?, ?, ?, ?)').run('other', after, 1, 0);
const days = db.prepare(query).all('one', 'one');
assert.equal(days.length, 2);
assert.equal(days[0].day, '2026-06-02'); assert.equal(days[0].seconds, 2);
assert.equal(days[1].day, '2026-06-01'); assert.equal(days[1].seconds, 16);
assert.equal(db.prepare(query).all('other', 'other')[0].seconds, 1);
console.log('ok - seconds union with legacy slots, deduplicate overlap, isolate people and cross India midnight');
