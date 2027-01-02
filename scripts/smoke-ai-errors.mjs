#!/usr/bin/env node
// When the assistant cannot answer, the person is told what happened in a sentence, and a bare
// 5xx or a dropped connection is retried once. These are the two small functions that decide it.
import { readFileSync } from 'node:fs';

const src = readFileSync('public/app.js', 'utf8');
const grab = (name) => { const i = src.indexOf(`function ${name}(`); const j = src.indexOf('\n}\n', i) + 3; return src.slice(i, j); };
const { aiTransient, aiErrorText } = new Function(`${grab('aiTransient')}\n${grab('aiErrorText')}\nreturn { aiTransient, aiErrorText };`)();
let fails = 0;
const ok = (c, m) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fails++; };
const err = (status, extra = {}) => Object.assign(new Error(`Request failed (${status})`), { status }, extra);

ok(aiTransient(err(503)) && aiTransient(err(502)) && aiTransient(err(504)), 'a bare 502, 503 or 504 is a hiccup and is retried');
ok(aiTransient(new TypeError('Failed to fetch')), 'so is a dropped connection');
ok(!aiTransient(err(503, { code: 'ai_busy', message: 'The assistant is busy. Ask again in 12 seconds.' })), 'but not a 503 the assistant itself sent, which says how long to wait');
ok(!aiTransient(err(400)) && !aiTransient(err(401)) && !aiTransient(null), 'and not a refusal');
ok(aiErrorText(err(503, { code: 'ai_busy', message: 'The assistant is busy. Ask again in 12 seconds.' })) === 'The assistant is busy. Ask again in 12 seconds.', 'its own message is shown as it is');
ok(!/Request failed/.test(aiErrorText(err(503))) && /503/.test(aiErrorText(err(503))) && /send it again/.test(aiErrorText(err(503))), 'a bare 503 becomes a sentence, not "Request failed (503)"');
ok(/network/i.test(aiErrorText(new TypeError('x'))), 'a dropped connection says to check the network');
console.log(`\n${fails ? fails + ' failed' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
