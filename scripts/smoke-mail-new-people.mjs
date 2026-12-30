#!/usr/bin/env node
/**
 * Who gets a briefing on their first morning.
 *
 * A new account added to "Super Admin", "Management" or "Production Planning"
 * received nothing, ever. Those are real departments in the picker and own no
 * stage, so their department board was empty by construction: the mail said
 * "Nothing open in Super Admin" every morning, and on the default "skip people
 * who have nothing to read" it was then never sent at all. Everyone in Design or
 * Production got theirs, which is exactly how it was reported - "purane sabko ja
 * raha hai, naye ko nahi".
 *
 * So: a department with no stage of its own gets the plant board instead, and a
 * person who has never had a single mail is exempt from the quiet skip once.
 *
 * Run against the real builders, not a copy of their logic.
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const out = await build({
  entryPoints: ['src/mail.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
});
const { buildDigest } = await import(
  'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
);

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  if (cond) console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
  else { console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); fails.push(label); }
};

const settings = (over = {}) => ({
  notify: {
    leadership: ['owner', 'admin', 'manager'],
    fromName: 'ARS Solartech',
    digestOnlyWithWork: true,
    mailMute: [],
    ...over,
  },
});

const orderOnPurchase = {
  id: 'ARS-2627-001', customer: 'ECG Solar', status: 'open', mt: 12,
  due_date: '2026-12-01', conf_date: '2026-11-01',
  a: { sal: '2026-11-02', des: '2026-11-10', apr: '2026-11-14' },
  asg: {},
  live: {
    rag: 'AMBER', stage: 'Material procurement', dept: 'Purchase', stageNo: 3,
    progress: 45, daysLeft: 3, plan: { mat: '2026-11-24' }, countdown: { mat: 3 },
  },
};
const enriched = [orderOnPurchase];

const person = (sub, name, dept, role = 'editor') => ({ sub, name, dept, role, email: `${sub}@ars.test`, active: 1 });
const users = [
  person('u-sa', 'Neha Kulkarni', 'Super Admin'),
  person('u-mg', 'Rakesh Jain', 'Management'),
  person('u-pp', 'Sunil Patil', 'Production Planning'),
  person('u-des', 'Ravi Deshmukh', 'Design'),
  person('u-boss', 'Ops Manager', 'Production', 'manager'),
];

console.log('a department with no stage of its own is not silent');

for (const [sub, dept] of [['u-sa', 'Super Admin'], ['u-mg', 'Management'], ['u-pp', 'Production Planning']]) {
  const p = buildDigest(users.find((u) => u.sub === sub), enriched, settings(), users, '2026-11-25');
  ok(!!p && p.hasWork === true, `${dept} gets mail`, p ? `hasWork=${p.hasWork}` : 'no payload');
  ok(/order/i.test(p.subject), `${dept}: subject names the board`, p.subject);
  ok(p.text.includes('ALL DEPARTMENTS'), `${dept}: the board is the whole plant`);
  ok(!p.text.includes(`Nothing open in ${dept}`), `${dept}: no "nothing open in my department"`);
  ok(p.text.includes('ECG Solar'), `${dept}: the live order is in it`);
}

console.log('a department that has stages is unchanged');
{
  // Design has stages; with nothing waiting on Design and nothing assigned to
  // Ravi, his mail is still quiet. The fix must not turn everyone into a
  // company-wide digest.
  const p = buildDigest(users.find((u) => u.sub === 'u-des'), enriched, settings(), users, '2026-11-25');
  ok(p.hasWork === false, 'Design with no design work stays quiet', `hasWork=${p.hasWork}`);
  ok(p.html.includes('Nothing open in Design'), 'and says so plainly');
}

console.log('leadership is unchanged');
{
  const p = buildDigest(users.find((u) => u.sub === 'u-boss'), enriched, settings(), users, '2026-11-25');
  ok(p.hasWork === true, 'a manager still sees the company', `hasWork=${p.hasWork}`);
}

console.log('a first mail is never skipped');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-comms.ts', 'utf8');
const mailSend = readFileSync('src/mail-send.ts', 'utf8');
const cron = readFileSync('src/cron.ts', 'utf8');
ok(/async function mailEverSent\(/.test(mailSend), 'the worker can ask "has this person ever had a mail?"');
ok(/await mailEverSent\(db, u\.sub\)/.test(cron), 'and runDigest asks before skipping somebody');
{
  const loop = cron.slice(cron.indexOf('for (const u of active)'), cron.indexOf('out.quiet = quiet.length'));
  const skip = loop.indexOf('quiet.push(payload.name)');
  const guard = loop.indexOf('mailEverSent(db, u.sub)');
  ok(guard > 0 && guard < skip, 'the first-ever exemption comes before the skip');
  ok(/out\.firsts\+\+/.test(loop), 'and the run counts how many were sent on that basis');
}

console.log('the answer is on the card, not only in the code');
ok(/app\.get\('\/api\/mail\/today'/.test(worker), 'the worker exposes today\'s mail per person');
{
  // The card used to answer "skipped, nothing to read" by rebuilding every
  // order, stage and dispatch and running the briefing for each person - on a
  // card that stays open for hours, on a five-minute timer. The sweep now
  // records the skip it actually made, and the card reads that.
  ok(/kind: 'digest_quiet'/.test(cron), 'and the sweep records the skip it made instead of leaving a blank');
  const from = worker.indexOf("app.get('/api/mail/today'");
  const route = worker.slice(from, worker.indexOf('\n});', from));
  ok(/quietSubs\.has\(String\(u\.sub\)\)/.test(route), 'so the card reads quiet from that record');
  ok(!/buildDigest\(/.test(route), 'without rebuilding the whole briefing to learn one word');
  ok(!/listStageRows\(/.test(route), 'and without reading the order book');
}
ok(/status = 'muted'/.test(worker), 'and who an admin switched off');
const app = readFileSync('public/app.js', 'utf8');
ok(/function mailTodayChip\(/.test(app), 'the settings card marks each person sent / failed / -');
ok(/loadMailToday\(\)/.test(app), 'and loads it without blocking the render');
ok(/mailTodayChip\(u\.sub\)/.test(app), 'the mark is next to the address');
ok(/\.mail-sent\.ok/.test(readFileSync('public/styles.css', 'utf8')), 'with a style that reads at a glance');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
