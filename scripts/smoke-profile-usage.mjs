/** Verify the exact SQL used by the profile usage endpoint, independently of weekday. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const source = readFileSync('src/worker.ts', 'utf8');
const insert = source.match(/prepare\(`(INSERT INTO profile_usage[\s\S]*?)`\)/)?.[1];
const summary = source.match(/prepare\(`(SELECT date\(minute \* 60, 'unixepoch', '\+05:30'\)[\s\S]*?)`\)/)?.[1];
assert.ok(insert && summary, 'the actual usage SQL is present');
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE profile_usage (sub TEXT NOT NULL, minute INTEGER NOT NULL, slots INTEGER NOT NULL, PRIMARY KEY(sub, minute))');
const mark = db.prepare(insert);
const before = Date.parse('2026-06-01T18:29:00Z') / 60000;
const after = Date.parse('2026-06-01T18:30:00Z') / 60000;
mark.run('one', before, 8); mark.run('one', before, 8); // same interval from two tabs
mark.run('one', after, 1); mark.run('one', after, 2);
mark.run('other', after, 1);
const days = db.prepare(summary).all('one');
assert.equal(days.length, 2);
assert.equal(days[0].day, '2026-06-02'); assert.equal(days[0].seconds, 30);
assert.equal(days[1].day, '2026-06-01'); assert.equal(days[1].seconds, 15);
assert.equal(days.reduce((n, d) => n + d.seconds, 0), 45);
assert.equal(db.prepare(summary).all('other')[0].seconds, 15);
db.close();
console.log('ok - usage slots deduplicate, separate people and cross midnight in India');
