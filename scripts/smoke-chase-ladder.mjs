/**
 * The chase ladder: one question, five answers, one place that answers it.
 *
 * Settings -> Planning asks how often a late step is chased. `Auto` is not a
 * cadence, it is the app's own ladder - one mail on the first day late, twice a
 * day from day two, every six hours from day five. That sentence is written in
 * two places (the Worker that sends, the card that explains), so this file
 * imports the real function the Worker calls and compares it with what the card
 * says. A cadence typed twice is a cadence that drifts.
 *
 * It also pins the two defaults that must agree: a stage with no saved rule is
 * late from its own date and chased by the ladder, on the Worker and on the page.
 */
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

let fails = 0;
const ok = (cond, what, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `  ${detail}` : ''}`);
  if (!cond) fails += 1;
};

// The module the Worker imports, compiled the same way the Worker gets it.
const dir = mkdtempSync(join(tmpdir(), 'ars-chase-'));
const out = join(dir, 'plan.mjs');
await esbuild.build({
  entryPoints: ['src/plan.ts'],
  outfile: out,
  format: 'esm',
  bundle: true,
  platform: 'neutral',
  logLevel: 'silent',
});
const plan = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

const appJs = readFileSync('public/app.js', 'utf8');
const workerSrc = readFileSync('src/worker.ts', 'utf8');
const { chaseLadder, chaseEveryHours, DEFAULT_SETTINGS, CHASE_MODES } = plan;

console.log('\nAuto is a ladder, not a number');
ok(chaseEveryHours('auto', 0) === 24, 'the day it is due, it is chased once a day', '24h');
ok(chaseEveryHours('auto', 1) === 24, 'one day late is still one a day', `${chaseEveryHours('auto', 1)}h`);
ok(chaseEveryHours('auto', 2) === 12 && chaseEveryHours('auto', 4) === 12,
  'two to four days late is twice a day', `${chaseEveryHours('auto', 2)}h`);
ok(chaseEveryHours('auto', 5) === 6 && chaseEveryHours('auto', 30) === 6,
  'five days late and beyond is every six hours', `${chaseEveryHours('auto', 5)}h`);
ok(chaseLadder(5) < chaseLadder(2) && chaseLadder(2) < chaseLadder(1),
  'the ladder only ever tightens');

console.log('\nThe other four answers say what they mean');
ok(chaseEveryHours('never', 9) === 0, 'Never means no chase mail, however late it is');
ok(chaseEveryHours('daily', 9) === 24, 'Once a day stays once a day on day nine', '24h');
ok(chaseEveryHours('twice', 9) === 12, 'Twice a day stays twice a day on day nine', '12h');
ok(chaseEveryHours('custom', 9, 8) === 8, 'Custom is the number as typed', '8h');
ok(chaseEveryHours('custom', 9, 0) === 0, 'and a Custom of zero is the same as Never');
ok(chaseEveryHours('custom', 9, 500) === 168 && chaseEveryHours('custom', 9, -4) === 0,
  'outside 1 to 168 hours it is brought back, not trusted');
ok(CHASE_MODES.join('|') === 'auto|never|daily|twice|custom',
  'five answers, in the order the card draws them', CHASE_MODES.join(' | '));

console.log('\nThe Worker asks the one function that answers');
ok(/chaseEveryHours\(chase, lateBy, Number\(sla\.mailEvery \?\? 24\)\)/.test(workerSrc + readFileSync('src/cron.ts', 'utf8')),
  'the sweep computes its cadence from it');
ok(!/lateBy <= 1 \? 24 : lateBy <= 4 \? 12 : 6/.test(workerSrc),
  'and no longer keeps a second copy of the ladder beside it');

console.log('\nThe card says the same thing as the code');
const hours = (appJs.match(/const CHASE_HOURS = \{([^}]*)\}/) || ['', ''])[1];
const stated = Object.fromEntries([...hours.matchAll(/(\w+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
ok(stated.auto === chaseEveryHours('auto', 0) && stated.never === chaseEveryHours('never', 9)
  && stated.daily === chaseEveryHours('daily', 9) && stated.twice === chaseEveryHours('twice', 9),
  'the five answers carry the code\'s own hours', JSON.stringify(stated));
ok(/two a day from day two, and every six hours from day five/.test(appJs),
  'and the page spells the ladder out in one line, in the shop\'s words');
ok(/Never means no chase mail at all; the step still shows red\./.test(appJs),
  'including what Never does and does not stop');

console.log('\nA stage with no saved rule');
const fresh = [...new Set(Object.values(DEFAULT_SETTINGS.stageSla).map((r) => `${r.days}/${r.mailEvery}/${r.chase}`))];
ok(fresh.length === 1 && fresh[0] === '0/24/auto',
  'is late from its own date and chased by the ladder', fresh.join(','));
const clientFallback = /days: 0, mailEvery: 24, chase: 'auto'/.test(appJs);
ok(clientFallback || /const CHASE_HOURS = \{ auto: 24/.test(appJs),
  'and the page starts from the same place', clientFallback ? 'same literal' : 'same table');

console.log(fails ? `\n${fails} FAILED` : '\nall good\n');
process.exit(fails ? 1 : 0);
