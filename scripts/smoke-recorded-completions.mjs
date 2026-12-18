import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src = readFileSync('public/app.js', 'utf8');
const helperStart = src.indexOf('function deskPeople(');
const helperEnd = src.indexOf('\n/** How long is left', helperStart);
assert(helperStart >= 0 && helperEnd > helperStart);
const start = src.indexOf('function completionEntries(');
const end = src.indexOf('\nfunction viewDesign()', start);
assert(start >= 0 && end > start);
const ctx = vm.createContext({ S: { d: { me: { sub: 'me' } } }, esc: String, fmt: String });
vm.runInContext(src.slice(helperStart, helperEnd) + '\n' + src.slice(start, end), ctx);
const rows = [
  { id: 'closed', status: 'closed', customer: 'Client', sales_owner: 'Sales person', a: { des: '2026-12-01' }, verif: { des: { sub: 'me' } } },
  { id: 'other', a: { des: '2026-12-02' }, verif: { des: { sub: 'other' } } },
  { id: 'reopened', a: {}, completion_history: [{ stage:'des', sub:'me', name:'Me', date:'2026-11-27', at:'2026-11-27T12:00:00Z' }] },
  { id: 'assigned-only', a: { des: '2026-12-03' }, asg: { des: { sub: 'me' } } },
  { id: 'production', a: { ps: '2026-12-01', pf: '2026-12-05' }, verif: { pf: { sub: 'me' } } },
  { id: 'production-team', a: { pf: '2026-12-06' }, asg: { ps: { all: [{ sub: 'other' }, { sub: 'me' }] } }, verif: { pf: { sub: 'other' } } },
];
const design = ctx.myRecordedCompletions(rows, ['des'], 'me');
assert.equal(design.length, 2);
assert.equal(design[1].id, 'reopened');
assert(!design.some(o => o.id === 'assigned-only'), 'current assignment does not invent a historic completion');
assert.equal(design[0].id, 'closed');
assert.match(ctx.recordedCompletionRows(design, ['des']), /Sales person/);
assert.equal(ctx.myRecordedCompletions(rows, ['pf'], 'me')[0].id, 'production');
assert.equal(ctx.myRecordedCompletions(rows, ['pf'], 'me', 'ps').length, 1, 'team assignment is not proof of completion');
assert.equal(ctx.myRecordedCompletions(rows, ['des'], '').length, 0);
console.log('ok - recorded completions include closed orders, recorded completers without guessing from current assignees');
