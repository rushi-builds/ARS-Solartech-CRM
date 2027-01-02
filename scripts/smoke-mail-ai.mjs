/**
 * The assistant's only job: say the same thing better.
 *
 * What this file proves, in order of how much it matters:
 *
 *   1. A number the code did not put there never reaches a mail. The model is
 *      asked to rewrite a line; when its answer contains a figure that was not
 *      in the input, the answer is thrown away and the plain sentence is sent.
 *   2. A mail never waits on a model. No key, a 500, a timeout - the briefing
 *      still goes out, with the sentence it would have had without any of this.
 *   3. Nothing is asked twice. A line is written once per person per day and
 *      cached, so a retried cron costs nothing.
 *   4. The assistant does not touch a security warning. That mail is read
 *      fastest in the words the person who wrote the rule chose.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function load(entry, exported) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
  });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  return mod[exported];
}

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

console.log('\nthe check that stops an invented fact');
{
  const checkLine = await load('src/wording.ts', 'checkLine');
  const numbersIn = await load('src/wording.ts', 'numbersIn');
  const aiAsk = await load('src/wording.ts', 'aiAsk');
  const aiNoticeIdeas = await load('src/wording.ts', 'aiNoticeIdeas');
  const aiFocus = await load('src/wording.ts', 'aiFocus');

  const facts = ['First task: Design & BOM on Sunrise Solar (order ARS-1)', 'Days left: 3', 'Tasks on this person: 2'];
  ok(numbersIn('due on the 12th, 3 days').join(',') === '12,3', 'numbers are found in any wording');
  ok(checkLine('Start with Sunrise Solar - design has three days on it.', { facts, maxLen: 120 }).ok === true,
    'a sentence using only the facts is accepted');
  const invented = checkLine('Start with Sunrise Solar - due on the 15th.', { facts, maxLen: 120 });
  ok(invented.ok === false && /invented 15/.test(invented.reason || ''), 'a date that was not in the facts is rejected',
    invented.reason);
  ok(checkLine('Start with Sunrise Solar.', { facts, maxLen: 5 }).ok === false, 'a line over the limit is rejected');
  ok(checkLine('first line\nsecond line', { facts, maxLen: 120 }).ok === false, 'two lines are rejected');
  ok(checkLine('As an AI, I cannot do that.', { facts, maxLen: 120 }).ok === false, 'the model talking about itself is rejected');
  ok(checkLine('**Start here**', { facts, maxLen: 120 }).ok === false, 'markup is rejected');
  ok(checkLine('', { facts, maxLen: 120 }).ok === false, 'an empty answer is rejected');
  ok(checkLine('"Start with Sunrise Solar today."', { facts, maxLen: 120 }).text === 'Start with Sunrise Solar today.',
    'surrounding quotes are trimmed, not treated as content');

  ok((await aiAsk({}, { system: 'x', prompt: 'y' })) === null, 'with no key there is no call and no error');
  ok((await aiNoticeIdeas({}, { theme: 'lunch', existing: [] })).length === 0, 'and no suggestions, quietly');
  const off = await aiFocus({}, { facts, fallback: 'Start with Sunrise Solar - 3 days left.' });
  ok(off.by === 'rules' && off.text.startsWith('Start with'), 'the fallback is the line the mail would have had', off.text);
}

/* ── a model we can misbehave on purpose ────────────────────────────── */
const AI_PORT = 9101;
const PROVIDER_PORT = 9096;
const PORT = 8797;
const BASE = `http://127.0.0.1:${PORT}`;

let mode = 'good';
let calls = 0;
let models = [];
const ai = createServer((req, res) => {
  if (req.url === '/__mode') {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { try { mode = JSON.parse(b).mode; } catch { /* keep current */ } res.writeHead(200); res.end('{}'); });
    return;
  }
  if (req.url === '/__count') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ calls, models }));
    return;
  }
  if (req.url === '/__reset') {
    calls = 0; models = [];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
    return;
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    calls += 1;
    try { models.push(JSON.parse(body).model); } catch { /* not json */ }
    const answer = (text) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    };
    if (mode === 'down') { res.writeHead(500); res.end('{"error":"boom"}'); return; }
    // A key the host does not accept: the same refusal whatever model is asked.
    if (mode === 'unauthorised') { res.writeHead(401); res.end('{"error":"invalid api key"}'); return; }
    if (mode === 'slow') { setTimeout(() => answer('Start with the first task - the rest can wait.'), 20000); return; }
    const isNotices = /one-line notes/i.test(body);
    if (isNotices) {
      answer([
        '- Take the break you keep skipping at lunch.',
        'Take the break you keep skipping at lunch.',            // duplicate of the one above
        '**Lunch is at one** - be there.',                       // markup, must be dropped
        'The machine waits for nobody. Eat something.',
      ].join('\n'));
      return;
    }
    // A model that answers with the action contract, the way the prompt asks it to.
    if (mode === 'action') {
      answer(JSON.stringify({
        act: 'create_order',
        desc: 'Creating the order for Action Solar',
        params: { customer: 'Action Solar', project: 'AI action', structure_type: 'Ground mount', mt: 4, conf_date: day(1), due_date: day(30) },
      }));
      return;
    }
    if (mode === 'invent') { answer('Your work is 4090 days ahead of plan.'); return; }
    answer('Start with the first task - the rest can wait until it is done.');
  });
});
await new Promise((r) => ai.listen(AI_PORT, '0.0.0.0', r));

let delivered = [];
const provider = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(b);
      delivered.push({ to: String((j.to || [])[0] || ''), subject: String(j.subject || ''), text: String(j.text || ''), html: String(j.html || '') });
    } catch { /* not a delivery */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => provider.listen(PROVIDER_PORT, '0.0.0.0', r));

const state = mkdtempSync(join(tmpdir(), 'ars-ai-'));
const CONFIG = join(state, 'wrangler.ai.jsonc');
const WRANGLER = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-ai-smoke';
cfg.main = join(process.cwd(), 'src/worker.ts');
cfg.assets = { ...cfg.assets, directory: join(process.cwd(), 'public') };
cfg.vars = {
  RESEND_URL: `http://127.0.0.1:${PROVIDER_PORT}/emails`,
  RESEND_API_KEY: 're_test',
  AI_BASE_URL: `http://127.0.0.1:${AI_PORT}/v1`,
  OPENAI_API_KEY: 'sk-test',
  AI_MODEL: 'test-model',
  AI_MODEL_FAST: 'test-fast',
  // Deliberately the same as the fast model: that is what this deployment runs
  // (Groq's cheap model is also its fallback), and the greeting must not pay for
  // the same question twice.
  AI_FALLBACK_MODEL: 'test-fast',
};
cfg.triggers = { crons: [] };
writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));

const worker = spawn(process.execPath, [WRANGLER, 'dev', '--config', CONFIG,
  '--persist-to', join(state, '.wrangler/state'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: state, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });

const stop = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { ai.close(); } catch { /* closed */ }
  try { provider.close(); } catch { /* closed */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* best effort */ }
};
process.on('exit', stop);

async function api(path, opts = {}, cookie = '') {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (s) => (s || '').split(';')[0];
const setMode = (m) => fetch(`http://127.0.0.1:${AI_PORT}/__mode`, { method: 'POST', body: JSON.stringify({ mode: m }) });
const aiCalls = async () => (await (await fetch(`http://127.0.0.1:${AI_PORT}/__count`)).json()).calls;
const aiModels = async () => (await (await fetch(`http://127.0.0.1:${AI_PORT}/__count`)).json()).models;
const aiReset = () => fetch(`http://127.0.0.1:${AI_PORT}/__reset`, { method: 'POST' });
const day = (k) => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);

try {
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const setup = await api('/api/auth/setup', { method: 'POST',
    body: JSON.stringify({ name: 'Owner', email: 'owner@arssolartech.com', password: 'OwnerPass123!' }) });
  const cookie = cookieOf(setup.setCookie);
  const JSONH = { 'content-type': 'application/json' };
  const post = (p, b, ck = cookie) => api(p, { method: 'POST', headers: JSONH, body: JSON.stringify(b) }, ck);
  const addUser = async (name, email, dept = 'Design', role = 'editor') => (await post('/api/users', {
    name, role, dept, email, password: 'Passw0rd!aa', confirm: 'OwnerPass123!',
  })).json?.user;

  const boot = await api('/api/bootstrap', {}, cookie);
  const settings = boot.json.settings;
  settings.notify = {
    ...settings.notify, email: true, digest: true, urgent: true, adminInstant: true,
    digestDays: [true, true, true, true, true, true, true],
    digestAt: new Date().toISOString().slice(11, 16), tz: 'UTC', aiWording: true, mailLimit: 0,
  };
  // No Admin exists yet at this point, so the owner may still set the mail up.
  await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(settings) }, cookie);

  const admin = await addUser('Rita Admin', 'rita@x.com', 'Management', 'admin');
  ok(!!admin?.sub && admin.role === 'admin', 'an admin exists to receive security mail', admin?.role);
  // The mail server is the Admin login's now: these saves are the admin's.
  const ac = cookieOf((await post('/api/auth/login', { email: 'rita@x.com', password: 'Passw0rd!aa' }, '')).setCookie);

  /**
   * A person with one task of their own, created just before the scenario that
   * needs them.
   *
   * Deliberately not four people up front: a forced digest writes to everybody
   * who has work, and the assistant's line is cached per person per day. Four
   * people created together would all be written in the first run, and every
   * later scenario would read that cache instead of the path it is testing -
   * which is a true behaviour, and a useless test.
   */
  const newWorker = async (name, email) => {
    const u = await addUser(name, email);
    const order = await post('/api/orders', { customer: `${name} Solar`, mt: 2, conf_date: day(7), due_date: day(35) });
    const id = order.json?.id;
    // Sales handover is done on arrival, so the task somebody can be given is
    // the step after it. Anything open and theirs will do; the digest only needs
    // one task that is genuinely on this person.
    if (u?.sub && id) await post(`/api/orders/${id}/stages/des/assign`, { sub: u.sub });
    return { user: u, id };
  };

  const latestTo = (to) => delivered.filter((m) => m.to === to).slice(-1)[0];

  console.log('\na good answer is used, and it is the facts that were checked');
  {
    delivered = [];
    await setMode('good');
    const asha = await newWorker('Asha Good', 'asha@x.com');
    ok(!!asha.user?.sub && !!asha.id, 'a person with a task of their own exists');
    const run = await post('/api/digest/run', {});
    ok(run.json?.ok === true, 'the digest runs');
    const mail = latestTo('asha@x.com');
    ok(!!mail, 'the person with a task gets a briefing');
    ok(/Start with the first task - the rest can wait until it is done\./.test(mail?.text || ''),
      'and it opens with the assistant\'s line', (mail?.text || '').split('\n').slice(0, 6).join(' / '));
    ok(mail?.html.includes('Start with the first task'), 'in the html as well as the text');
    ok(!/Start with .* is .* left/.test((mail?.text || '').split('\n')[3] || ''),
      'and the plain fallback is not also printed');
  }

  console.log('\nan invented figure is thrown away, not printed');
  {
    delivered = [];
    await setMode('invent');
    await newWorker('Vik Invent', 'vik@x.com');
    const run = await post('/api/digest/run', {});
    ok(run.json?.ok === true, 'the digest still runs');
    const mail = latestTo('vik@x.com');
    ok(!!mail, 'the person still gets their briefing');
    ok(!/4090/.test(mail?.text || '') && !/4090/.test(mail?.html || ''),
      'the invented number is nowhere in the mail');
    ok(/Start with Vik Invent Solar/.test(mail?.text || ''),
      'and the sentence the rules wrote is there instead', (mail?.text || '').split('\n').slice(0, 8).join(' / '));
  }

  console.log('\na provider that is down does not cost anybody their mail');
  {
    delivered = [];
    await setMode('down');
    await newWorker('Dev Down', 'dev@x.com');
    const run = await post('/api/digest/run', {});
    ok(run.json?.ok === true, 'the run does not fail');
    const mail = latestTo('dev@x.com');
    ok(!!mail, 'the briefing arrives anyway');
    ok(/Start with Dev Down Solar/.test(mail?.text || ''), 'with the plain opening line');
  }

  console.log('\nand a switch that is off costs nothing at all');
  {
    const s2 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s2.notify = { ...s2.notify, aiWording: false };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s2) }, ac);
    delivered = [];
    await newWorker('Off Switch', 'off@x.com');
    const before = await aiCalls();
    const run = await post('/api/digest/run', {});
    const after = await aiCalls();
    ok(run.json?.ok === true, 'the digest runs');
    ok(after === before, 'the model is not called at all', `${before} → ${after}`);
    const mail = latestTo('off@x.com');
    ok(!!mail && /Start with Off Switch Solar/.test(mail?.text || ''), 'and the mail is written plainly');
    const s3 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s3.notify = { ...s3.notify, aiWording: true };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s3) }, ac);
  }

  console.log('\nnotice suggestions are filtered before anybody sees them');
  {
    const s4 = (await api('/api/bootstrap', {}, cookie)).json.settings;
    s4.notify = { ...s4.notify, notices: [{ id: 'n1', text: 'The machine waits for nobody. Eat something.', days: [1], on: true }] };
    await api('/api/settings', { method: 'PUT', headers: JSONH, body: JSON.stringify(s4) }, ac);

    await setMode('good');
    const res = (await post('/api/ai/notices', { theme: 'lunch' })).json;
    ok(res?.configured === true, 'the assistant is reported as configured');
    ok(Array.isArray(res?.ideas) && res.ideas.length === 1, 'only the usable lines come back', JSON.stringify(res?.ideas));
    ok((res?.ideas || []).every((t) => !/[*_#]/.test(t)), 'no markup survives');
    ok((res?.ideas || []).every((t) => t !== 'The machine waits for nobody. Eat something.'),
      'and a line the team already has is not suggested again');

    await setMode('down');
    const down = (await post('/api/ai/notices', { theme: 'lunch' })).json;
    ok(down?.ok === true && (down?.ideas || []).length === 0, 'a provider having a bad day returns no ideas, not an error');

    const blank = await post('/api/ai/notices', { theme: '' });
    ok(blank.status === 400, 'a theme is required', String(blank.status));
  }

  console.log('\nbut a security warning is never reworded');
  {
    delivered = [];
    await setMode('good');
    // The first sweep of a deployment learns where the audit log is and mails
    // nothing; the account below has to be created after that.
    await post('/api/mail/events/run', {});
    delivered = [];
    await addUser('Late Addition', 'late@x.com', 'Production');
    await post('/api/mail/events/run', {});
    const sec = delivered.find((m) => m.to === 'rita@x.com');
    ok(!!sec, 'the security mail went out');
    ok(/^New account created - /.test(sec?.subject || ''),
      'with the subject the rules wrote, not a sentence from a model', sec?.subject);
  }

  /**
   * The chat box, which is where the two-minute wait was.
   *
   * A greeting is answered by the instant model and by nothing else; a real
   * question starts on the deep model; a refused key is not retried on three
   * models in a row, because the person would wait three times as long for the
   * same sentence.
   */
  console.log('\nthe chat box answers fast, and says so when it cannot');
  {
    await setMode('good');
    await aiReset();
    const hi = await post('/api/ai/chat', { message: 'hi' });
    ok(hi.status === 200 && !!hi.json?.reply, 'a greeting is answered', String(hi.status));
    ok((await aiCalls()) === 1, 'in one call, not a model-by-model search', String(await aiCalls()));
    ok((await aiModels())[0] === 'test-fast', 'by the instant model', (await aiModels()).join(','));

    await aiReset();
    const real = await post('/api/ai/chat', { message: 'which orders are late this week and by how many days?' });
    ok(real.status === 200, 'a real question is answered too', String(real.status));
    ok((await aiModels())[0] === 'test-model', 'starting on the deep model', (await aiModels()).join(','));
    ok((await aiCalls()) === 1, 'and one call is enough when the provider is healthy');

    await setMode('down');
    await aiReset();
    const down = await post('/api/ai/chat', { message: 'which orders are late this week and by how many days?' });
    ok(down.status === 502, 'a provider that is down is an error, not a two-minute hang', String(down.status));
    ok((await aiCalls()) === 2, 'it tries the deep model, then the backup, and stops', String(await aiCalls()));

    await aiReset();
    const downGreeting = await post('/api/ai/chat', { message: 'hi' });
    ok(downGreeting.status === 502, 'a greeting also fails fast, not slowly', String(downGreeting.status));
    ok((await aiCalls()) === 2, 'and never asks the same model twice when it is also the fallback',
      String(await aiCalls()));

    await setMode('unauthorised');
    await aiReset();
    const refused = await post('/api/ai/chat', { message: 'which orders are late this week and by how many days?' });
    ok(refused.status === 502, 'a refused key fails fast', String(refused.status) + ' ' + refused.text.slice(0, 200));
    ok((await aiCalls()) === 1, 'without asking the other models for the same refusal', String(await aiCalls()));
    ok(/key/i.test(refused.json?.message || ''), 'and the message names the thing to fix', refused.json?.message);
    await setMode('good');
  }

  /**
   * The agent half: what the model asks for must arrive as an action the browser
   * can run, not as a block of JSON printed into the chat.
   */
  console.log('\nthe assistant does the work, not only the talking');
  {
    await setMode('action');
    const before = ((await api('/api/bootstrap', {}, cookie)).json.orders || []).length;
    const ask = await post('/api/ai/chat', { message: 'Action Solar ke liye 4 MT ka order banao' });
    ok(ask.json?.action?.act === 'create_order', 'a JSON answer comes back as an action', ask.text.slice(0, 180));
    ok(!/"act"\s*:/.test(ask.json?.reply || ''), 'and the chat line is a sentence, not the raw JSON', ask.json?.reply);
    const run = await post('/api/ai/act', ask.json.action);
    ok(run.json?.ok === true && !!run.json?.id, 'the action runs and names the order', run.text.slice(0, 180));
    const after = ((await api('/api/bootstrap', {}, cookie)).json.orders || []).length;
    ok(after === before + 1, 'and the order is really in the book', `${before} → ${after}`);

    await setMode('good');
    const know = await post('/api/ai/chat', { message: 'aaj ki date kya hai?' });
    ok(know.status === 200 && !!know.json?.reply, 'a short question still gets an answer', know.text.slice(0, 140));
  }

  /**
   * The assistant puts work on somebody - and that person is told, exactly as if
   * the drawer's picker had done it. It also accepts a name, not only an id.
   */
  console.log('\nand the person who was given the work hears about it');
  {
    const asha = await addUser('Asha Assign', 'asha.assign@x.com');
    const order = await post('/api/orders', { customer: 'Assign Solar', mt: 2, conf_date: day(5), due_date: day(30) });
    const id = order.json?.id;
    const run = await post('/api/ai/act', {
      act: 'assign_stage', desc: 'Assign the Design step',
      params: { id, stage: 'des', subs: ['Asha Assign'] },
    });
    ok(run.json?.ok === true, 'a spoken name is resolved to the account', run.text.slice(0, 160));
    const row = ((await api('/api/bootstrap', {}, cookie)).json.orders || []).find((o) => o.id === id);
    const team = (row?.asg?.des?.all || []).map((p) => p.sub);
    ok(!!asha?.sub && team.includes(asha.sub), 'and lands on the right account', JSON.stringify(team));
    const ashaCookie = cookieOf((await post('/api/auth/login', { email: 'asha.assign@x.com', password: 'Passw0rd!aa' }, '')).setCookie);
    const box = (await api('/api/notifications', {}, ashaCookie)).json;
    ok(JSON.stringify(box).includes('Task assigned'), 'and gets the same "Task assigned" alert the picker sends',
      JSON.stringify(box).slice(0, 160));
  }
} catch (e) {
  console.log('  FAIL the run threw: ' + (e && e.message ? e.message : e));
  fails.push('run threw');
  console.log(log.slice(-1500));
}

console.log(`\n${n} checks, ${fails.length} failed`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exitCode = 1;
}
stop();
