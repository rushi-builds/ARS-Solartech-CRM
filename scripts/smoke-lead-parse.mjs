// The assistant reads a message anyone could have written. Whatever it hands back
// must be shaped by `sanitizeLeadParse` before it can reach the sheet.
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = join(mkdtempSync(join(tmpdir(), 'lead-parse-')), 'sales.mjs');
await build({ entryPoints: ['src/sales.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const { sanitizeLeadParse: s } = await import(pathToFileURL(out).href);
let fails = 0;
const ok = (c, m) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fails++; };

ok(JSON.stringify(s(null)) === '{}' && JSON.stringify(s('hi')) === '{}', 'nothing in, nothing out');
const r = s({ prospect: ' Sunrise\n EPC ', phone: '+91 98200 11111', email: 'a@b.co', kwp: '2000', mt: 85.456, structure_type: 'ground MOUNT', coating: 'hdg', segment: 'epc contractor', priority: 'hot', follow_up_in_days: 1, notes: 'x'.repeat(900) });
ok(r.prospect === 'Sunrise EPC' && r.phone === '9820011111' && r.email === 'a@b.co', 'text is cleaned and the phone reduced to ten digits');
ok(r.kwp === '2000' && r.mt === '85.46', 'numbers are numbers, rounded');
ok(r.coating === 'HDG' && r.structure_type === 'Ground mount' && r.segment === 'EPC contractor' && r.priority === 'High', 'choices snap to the shop\'s own names, and an old "hot" is High');
ok(r.follow_up_days === '1' && r.notes.length === 600, 'a call-back is a small whole number of days, and notes are capped');
const bad = s({ phone: '12345', email: 'nope', kwp: -3, mt: 'lots', structure_type: 'Spaceship', coating: 'Chrome', segment: 'King', priority: 'Urgent!!', follow_up_in_days: 400, admin: true, stage: 'won', value: 99999999 });
ok(Object.keys(bad).length === 0, 'bad phones, emails, numbers, unknown names and fields the form does not have are all dropped');
console.log(`\n${fails ? fails + ' failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
