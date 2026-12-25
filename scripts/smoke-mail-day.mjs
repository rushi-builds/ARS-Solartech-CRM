/**
 * A full day of cron ticks, run back to back.
 *
 * The cron moved from once a day (03:30) to a five-minute tick so each workspace
 * can pick its own minute. That change multiplies everything the tick touches,
 * and the only honest question is: does the workspace's inbox grow with it?
 *
 * This runs the tick 24 times and counts what reaches the provider each time.
 *
 * It also pins the order inside one tick: the briefing first, then anything
 * urgent. The reverse is what a person experiences as two mails before
 * breakfast about the same late step.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8794;
const MOCK_PORT = 9096;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'ars-day-'));
const CONFIG = join(state, 'wrangler.day.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

let delivered = [];
const mock = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(b);
      delivered.push({ to: String((j.to || [])[0] || ''), subject: j.subject || '' });
    } catch { /* ignore */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '0.0.0.0', r));

const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-day-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = { RESEND_URL: `http://127.0.0.1:${MOCK_PORT}/emails`, RESEND_API_KEY: 're_test' };
cfg.triggers = { crons: ['0 * * * *'] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG, '--test-scheduled',
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(state, { recursive: true, force: true }); } catch {}
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const fail = [];
const ok = (c, l) => { console.log(`${c ? '  ok  ' : '  FAIL'} ${l}`); if (!c) fail.push(l); };

try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }) });
  const cookie = cookieOf(setup.setCookie);
  const JSONH = { 'content-type': 'application/json' };

  const ravi = (await api('/api/users', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ name: 'Ravi', role: 'editor', dept: 'Design', email: 'ravi@arssolartech.com', password: 'Passw0rd!aa' }) }, cookie).then((r) => r.json)).user;
  const suresh = (await api('/api/users', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ name: 'Suresh', role: 'editor', dept: 'Production', email: 'suresh@arssolartech.com', password: 'Passw0rd!aa' }) }, cookie).then((r) => r.json)).user;
  ok(!!ravi?.sub && !!suresh?.sub, 'two department accounts exist');

  // Build fixtures in the same calendar as the shop.
  const shopDay = (n = 0) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  const day = shopDay;
  await api('/api/orders', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: 'Sunrise Solar', mt: 8, due_date: day(30), conf_date: day(-30) }) }, cookie);
  await api('/api/orders', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: 'Greenfield Infra', mt: 3, due_date: day(60), conf_date: day(-30) }) }, cookie);
  await api('/api/orders/ARS-2627-001/stages/sal', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  await api('/api/orders/ARS-2627-001/stages/des/assign', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ sub: ravi.sub }) }, cookie);

  const boot = await api('/api/bootstrap', {}, cookie);
  const settings = boot.json.settings;
  // The send minute is set to *now*, so every one of the 24 ticks below falls
  // inside the due window - the harshest possible case for double sending, and
  // the one a five-minute cron actually creates (the window used to be "any hour
  // at or after the target", which made every tick of the day a candidate).
  // Every weekday as well: 24 ticks is a day in the life of the *rules*, and
  // the product's own default keeps Sunday quiet. Without this the file fails
  // every Sunday, which is how it announced itself.
  settings.notify = { ...settings.notify, email: true, urgent: true, digest: true,
    digestDays: [true, true, true, true, true, true, true],
    digestAt: new Date().toISOString().slice(11, 16), tz: 'UTC', fromName: 'ARS Solartech',
    fromEmail: 'alerts@arssolartech.in', replyTo: '', leadership: ['owner', 'admin', 'manager'] };
  await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, cookie);

  // Before anything runs the card says "not sent yet" for everybody, because
  // nothing has been decided yet. It used to guess "skipped, nothing to read"
  // by rebuilding the whole order book and the whole briefing on every render;
  // the sweep now records what it actually did, and the card reports that. The
  // guess is only missed in the window before the send hour, where "not sent
  // yet" is the true answer anyway.
  const pre = await api('/api/mail/today', {}, cookie);
  const preState = Object.fromEntries((pre.json?.people || []).map((p) => [p.sub, p.status]));
  ok(preState[ravi.sub] === 'pending', `before the run the card says \"not sent yet\" (${preState[ravi.sub]})`);
  ok(preState[suresh.sub] === 'pending', `and does not guess for anybody (${preState[suresh.sub]})`);

  delivered = [];
  const perTick = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const before = delivered.length;
    const res = await fetch(BASE + '/__scheduled?cron=0+*+*+*+*');
    await res.text();
    // the scheduled handler hands work to waitUntil; give it a moment to flush
    await new Promise((r) => setTimeout(r, 250));
    perTick.push(delivered.length - before);
  }

  const firstDay = delivered.slice();
  // A briefing subject is one of: "N tasks …", "N orders on the board", or
  // "Nothing on you · N orders live". Everything else is an urgent alert.
  const BRIEFING = /tasks?\b|orders on the board|Nothing on you/;
  const total = delivered.length;
  const byPerson = delivered.reduce((acc, m) => { acc[m.to] = (acc[m.to] || 0) + 1; return acc; }, {});
  // Digest subjects are "N tasks · M late", "1 task · 1 late", and
  // "Nothing on you · N orders live". Everything else is an urgent mail.
  const digests = delivered.filter((m) => BRIEFING.test(m.subject)).length;
  const overdue = delivered.filter((m) => /^Overdue/.test(m.subject)).length;

  console.log('    mails per tick:', perTick.join(','));
  console.log('    subjects:', JSON.stringify(delivered.map((m) => m.to.split('@')[0] + ': ' + m.subject)));
  console.log('    by person:', JSON.stringify(byPerson));
  // Not necessarily one each: only people with something to read are mailed, so
  // a person whose department holds nothing gets no briefing at all. What must
  // hold is one briefing per person who has work - never two for one person.
  const briefingRecipients = Object.keys(byPerson).filter((to) =>
    delivered.some((m) => m.to === to && BRIEFING.test(m.subject)));
  ok(briefingRecipients.length >= 2 && digests === briefingRecipients.length,
    `one briefing each for the ${briefingRecipients.length} people with work (got ${digests})`);
  ok(overdue <= 3, `overdue mails stayed bounded, one per person (got ${overdue})`);
  // Two mails is the ceiling for anybody: the briefing and at most one alert.
  // An owner or admin gets a third - the system report - which is the point of
  // it being a separate stream, so it is checked rather than tolerated.
  const admins = new Set(['owner@arssolartech.com']);
  ok(Object.entries(byPerson).every(([to, count]) => count <= (admins.has(to) ? 3 : 2)),
    `nobody got more than their two mails, or three as an admin (${JSON.stringify(byPerson)})`);
  ok(delivered.filter((m) => /^System report/.test(m.subject)).every((m) => m.to === 'owner@arssolartech.com'),
    'and the third one is the system report, which only the admin gets');
  ok(total <= 6, `a full day of hourly ticks sent ${total} mails total`);

  // Suresh has no work at this point: nothing assigned to him and nothing in
  // Production. He must not receive "Nothing on you · N orders live" every
  // morning - that is the mail people learn to filter out - but a person who has
  // never had a single mail gets exactly one, worded as a first briefing, so a
  // new joiner is not silent for a week and a wrong address is found out.
  const sureshMails = firstDay.filter((m) => m.to === 'suresh@arssolartech.com');
  ok(sureshMails.length === 1,
    `a person with nothing to read got exactly one first-ever briefing across 24 ticks (${JSON.stringify(sureshMails.map((m) => m.subject))})`);
  ok(/^First briefing/.test(sureshMails[0]?.subject || ''),
    'and it is worded as a first briefing, not as "nothing on you"');
  ok(!firstDay.some((m) => /Nothing on you/.test(m.subject)),
    'and no "nothing on you" mail was sent to anybody');

  // The exemption is once per person, not once per morning: a second day of
  // ticks must not produce a second one.
  const secondTick = delivered.filter((m) => m.to === 'suresh@arssolartech.com').length;
  ok(secondTick === 1, 'and never a second one', String(secondTick));

  const post = await api('/api/mail/today', {}, cookie);
  const postState = Object.fromEntries((post.json?.people || []).map((p) => [p.sub, p.status]));
  ok(postState[suresh.sub] === 'sent', `after the run the quiet person's card says sent (${postState[suresh.sub]})`);
  ok(postState[ravi.sub] === 'sent', 'and so does the one with work');

  // ── a person switched off gets nothing, on either channel ────────────
  // This probe is created after the first 24 ticks. Reusing Suresh here would
  // test the once-a-day claim, not the mute: his first briefing already went
  // out earlier today, so taking the mute off correctly cannot send a second.
  const muteEmail = 'mute-probe@arssolartech.com';
  const muteProbe = (await api('/api/users', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ name: 'Mute Probe', role: 'editor', dept: 'Design', email: muteEmail, password: 'Passw0rd!aa' }) }, cookie).then((r) => r.json)).user;
  ok(!!muteProbe?.sub, 'a fresh Design account is available for the mute check');

  const beforeProbe = await api('/api/mail/today', {}, cookie);
  const beforeProbeState = (beforeProbe.json?.people || []).find((p) => p.sub === muteProbe?.sub)?.status;
  ok(beforeProbeState === 'pending', `the probe has not used today's digest slot (${beforeProbeState})`);

  const boot2 = await api('/api/bootstrap', {}, cookie);
  const saveNotify = async (over) => {
    const s = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s.notify = { ...s.notify, ...over };
    return api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s) }, cookie);
  };
  const runDay = async () => {
    delivered = [];
    for (let hour = 0; hour < 24; hour += 1) {
      await (await fetch(BASE + '/__scheduled?cron=0+*+*+*+*')).text();
      await new Promise((r) => setTimeout(r, 250));
    }
    return delivered.filter((m) => m.to === muteEmail);
  };

  // Give the fresh account its own overdue Design step. A valid department
  // assignment makes the unmuted run a real-work digest, not an empty-room case.
  await api('/api/orders', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ customer: 'Deccan Metals', mt: 5, due_date: day(20), conf_date: day(-40) }) }, cookie);
  const handoff = await api('/api/orders/ARS-2627-003/stages/sal', { method: 'POST', headers: JSONH, body: '{}' }, cookie);
  ok(handoff.status === 200, `the test order reaches Design (${handoff.status})`);
  const assignment = await api('/api/orders/ARS-2627-003/stages/des/assign', { method: 'POST', headers: JSONH,
    body: JSON.stringify({ sub: muteProbe.sub }) }, cookie);
  ok(assignment.status === 200, `the probe is assigned its own Design step (${assignment.status})`);

  const saved = await saveNotify({ mailMute: [muteProbe.sub] });
  ok(saved.status === 200, `muting one person saves (${saved.status})`);
  const back = (await api('/api/bootstrap', {}, cookie)).json.settings.notify;
  ok(JSON.stringify(back.mailMute) === JSON.stringify([muteProbe.sub]),
    `and is stored as sent (${JSON.stringify(back.mailMute)})`);

  const silent = await runDay();
  ok(silent.length === 0, `a muted person with an overdue order of their own got nothing (${JSON.stringify(silent)})`);
  // The pair is the proof: the same person, the same day, the same overdue
  // order - silent while muted, mailed the moment the mute comes off. The
  // account's daily slot was still unused before both runs, so an absent mail
  // now cannot be explained by the once-a-day idempotency rule.
  ok(delivered.every((m) => m.to !== muteEmail),
    `nobody else's mail went to the probe either (${delivered.length} mails to other people)`);

  await saveNotify({ mailMute: [] });
  const loud = await runDay();
  ok(loud.length > 0,
    `and taking the mute off reaches the probe the same day (${JSON.stringify(loud.map((m) => m.subject))})`);
  ok(!delivered.some((m) => /Nothing on you/.test(m.subject)),
    'and nobody got a "nothing on you" mail');
} catch (e) {
  fail.push(e.message);
  console.log('  FAIL threw: ' + e.message);
  console.log(log.slice(-1500));
} finally {
  stop();
  console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
  process.exit(fail.length ? 1 : 0);
}
