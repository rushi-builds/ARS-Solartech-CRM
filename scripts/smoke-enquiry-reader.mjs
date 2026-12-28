#!/usr/bin/env node
/** Auto-fill: what the quick reader makes of real-looking messages, and what the
 * assistant is sent, allowed to answer, and does when the first model fails.
 * The provider here is a stand-in: this proves the plumbing, not the model. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { MESSAGES } from './fixtures/enquiry-messages.mjs';

let bad = 0;
const ok = (x, label, detail = '') => { console.log(`  ${x ? 'ok  ' : 'FAIL'} ${label}${x || !detail ? '' : `  ${detail}`}`); if (!x) bad++; };

// ---- the quick reader
const app = readFileSync('public/app.js', 'utf8');
const cut = (from, to) => { const i = app.indexOf(from), j = app.indexOf(to, i); if (i < 0 || j < 0) throw new Error(`${from} moved`); return app.slice(i, j); };
const eqParse = new Function(cut('const STRUCTURE_FORMS', '/* What an OC') + cut('function eqDigits', 'const eqToday') + cut('const EQ_CITIES', 'function eqSayPaste') + ';return eqParse')();
for (const [name, text, want] of MESSAGES) {
  const got = eqParse(text);
  const wrong = Object.keys(want).filter((k) => (got[k] || null) !== want[k]).map((k) => `${k}: ${got[k]} (want ${want[k]})`);
  ok(!wrong.length, name, wrong.join('; '));
}
const long = 'आम्हाला स्ट्रक्चर पाहिजे आहे '.repeat(400) + '300 kw 9822098220';
const t0 = Date.now(); const read = eqParse(long);
ok(read.kwp === '300' && read.phone === '9822098220' && Date.now() - t0 < 500, 'a very long message is read to the end, quickly', `${Date.now() - t0} ms`);
const glued = 'a1'.repeat(6000); const t1 = Date.now(); eqParse(glued + ' ' + '9 '.repeat(3000));
ok(Date.now() - t1 < 1000, 'a wall of junk does not freeze the sheet', `${Date.now() - t1} ms`);

// ---- what is hidden, and what is refused
const tmp = mkdtempSync(join(tmpdir(), 'enquiry-reader-'));
await build({ entryPoints: ['src/sales.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: join(tmp, 'sales.mjs'), logLevel: 'silent' });
const { maskLeadContacts: mask, groundLeadNumbers: ground, sanitizeLeadParse: clean } = await import(pathToFileURL(join(tmp, 'sales.mjs')).href);
for (const m of ['+91 98200 11111', '09820011111', '९८२००११११1', 'call9820011111now', '98200-11111', '98200111112', 'a.b@c.co.in'])
  ok(!/\d{5}|@/.test(mask(`x ${m} y`)), `hidden from the assistant: ${m}`, mask(m));
ok(mask('500 kw, 28 MT, rate 85') === '500 kw, 28 MT, rate 85', 'sizes and rates are not hidden');
ok(clean({ rate_kg: '85', rate_kw: 4800 }).rate_kg === '85' && clean({ rate_kg: 99999 }).rate_kg === undefined, 'rates are read, silly ones dropped');
const g = (f, t) => JSON.stringify(ground(f, t));
ok(g({ kwp: '500', mt: '28' }, 'need 500 kw rooftop shed') === '{"kwp":"500"}', 'a tonnage the message never gave is thrown away');
ok(g({ kwp: '1500', mt: '2.5' }, '1.5 MW, 2,500 kg') === '{"kwp":"1500","mt":"2.5"}', 'MW and kg conversions are kept');
ok(g({ kwp: '500' }, 'paachshe kilowatt') === '{"kwp":"500"}' && g({ kwp: '200' }, 'दोनशे किलोवॅट') === '{"kwp":"200"}' && g({ kwp: '2000' }, 'दोन मेगावॅट') === '{"kwp":"2000"}', 'a number written as a word is kept');
ok(g({ mt: '30' }, 'शेड साठी एक स्ट्रक्चर 100 kw') === '{}', 'ordinary words are not mistaken for numbers');

// ---- the route, on a real local Worker with a stand-in provider
const asked = []; let answers = [];
const provider = createServer((req, res) => { let b = ''; req.on('data', (x) => b += x); req.on('end', () => {
  asked.push(JSON.parse(b)); const a = answers.shift() || { status: 500 };
  res.writeHead(a.status || 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: a.text || '' } }] })); }); });
await new Promise((r) => provider.listen(8896, '127.0.0.1', r));
const port = 8895, base = `http://127.0.0.1:${port}`;
const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', 'wrangler.dev.jsonc', '--persist-to', join(tmp, 'state'), '--port', String(port), '--ip', '127.0.0.1',
  '--var', 'OPENAI_API_KEY:test', '--var', 'AI_BASE_URL:http://127.0.0.1:8896/v1', '--var', 'AI_MODEL:big', '--var', 'AI_MODEL_FAST:small'], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = ''; worker.stdout.on('data', (b) => logs += b); worker.stderr.on('data', (b) => logs += b);
const cleanup = () => { try { worker.kill('SIGTERM'); } catch {} try { provider.close(); } catch {} try { rmSync(tmp, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
try {
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) { try { ready = (await fetch(base + '/healthz')).ok; } catch {} if (!ready) await new Promise((r) => setTimeout(r, 500)); }
  if (!ready) throw new Error('Local Worker did not start: ' + logs.slice(-1000));
  const setup = await fetch(base + '/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Owner', email: 'owner@example.com', password: 'OwnerPass123!' }) });
  const headers = { cookie: (setup.headers.get('set-cookie') || '').split(';')[0], 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' };
  const parse = async (text) => { const r = await fetch(base + '/api/leads/parse', { method: 'POST', headers, body: JSON.stringify({ text }) }); return { status: r.status, body: await r.json() }; };
  const msg = 'Rajesh bhai la 500kw pahije Pune, 98200 11111, r@x.com';

  answers = [{ text: '{"prospect":"Rajesh","city":"Pune","kwp":500,"mt":28,"phone":"9999999999","email":"made@up.com"}' }];
  let r = await parse(msg);
  ok(r.status === 200 && r.body.fields.city === 'Pune' && r.body.fields.kwp === '500', 'the assistant fills what it read', JSON.stringify(r));
  ok(!r.body.fields.mt && !r.body.fields.phone && !r.body.fields.email, 'an invented weight, phone or email never comes back');
  const sent = asked[0].messages[1].content;
  ok(!/98200|11111|r@x/.test(sent) && /500kw/.test(sent), 'the phone and email are not in what was sent', sent);
  ok(asked[0].model === 'big', 'the stronger model is asked first');

  asked.length = 0; answers = [{ status: 500 }, { text: 'Here: {"city":"Pune"}' }];
  r = await parse(msg);
  ok(r.status === 200 && r.body.fields.city === 'Pune' && asked.length === 2 && asked[1].model === 'small', 'when it fails, the second model answers');
  answers = [{ text: '{"city":"Pu' }, { text: '{"city":"Pune"}' }];
  r = await parse(msg); ok(r.status === 200 && r.body.fields.city === 'Pune', 'an answer cut in half is asked for again');
  answers = [{ status: 500 }, { status: 503 }];
  r = await parse(msg); ok(r.status === 502 && r.body.error === 'ai_failed', 'both down is a plain error the sheet survives');
  asked.length = 0; answers = [{ status: 401 }];
  r = await parse(msg); ok(r.status === 502 && asked.length === 1, 'a refused key is not tried twice');
} catch (e) { console.error('  FAIL', e.stack || e); bad++; }
console.log(bad ? `\n${bad} failed` : '\nall checks passed');
cleanup(); process.exit(bad ? 1 : 0);
