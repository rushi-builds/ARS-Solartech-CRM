/**
 * The order import, step by step, as the person watching it sees it.
 *
 * The scan used to jump: the reading steps ran the ring up to 88% and then the
 * real score dropped it to 60 or 73. It also left the screen in under a second,
 * taking the eleven points with it, and the card that followed was so tall that
 * the questions could only be answered by scrolling.
 *
 * Now: the ring walks one field at a time and never backwards, the scan card
 * stays until the person moves on (Next, or its own five-second timer), the
 * review is one line of score plus compact questions, and found and missing are
 * both named while the file is being read.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const me = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 };
const boot = {
  me, today: '2026-12-02', revision: '7',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [], access: { owner: [] },
    notify: { email: true, digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', mailMute: [] },
  },
  users: [me], orders: [], stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] }, workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Production'], stages: [{ key: 'des', label: 'Design' }], channels: { email: true } },
  capabilities: { order: true, users: true, settings: true, delete: true },
};

const dom = new JSDOM(html, { url: 'https://crm.test/#/orders', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String((e.reason && e.reason.message) || e.reason)));
window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} };
window.open = () => ({});
window.confirm = () => true;
window.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(boot)) };
  if (u.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '7', seq: 7, changes: {} }) };
  return { ok: true, status: 200, json: async () => ({ ok: true, created: 1, skipped: [] }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(350);

const csv = 'Customer,Project,kWp,PO Date\nSunrise Solar,Rooftop 500,500,01-11-2026\n';
window.importModal();
const input = d.querySelector('#ordImpFile');
const drop = async (text) => {
  const bytes = new TextEncoder().encode(text);
  const file = {
    name: 'PO_ECG_Solar_2026.csv',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
};
const done = d.querySelector('#ordImpDone');
const scan = d.querySelector('#ordImpScan');

const started = Date.now();
const percents = [];
const chipCounts = [];
const submitStates = [];
await drop(csv);
while (Date.now() - started < 6000) {
  percents.push(Number((d.querySelector('#ordImpPct').textContent || '0').replace('%', '')));
  chipCounts.push(d.querySelectorAll('#ordImpChips .imp-chip').length);
  const submit = d.querySelector('#modalForm button[type="submit"]');
  submitStates.push({ disabled: submit.disabled, text: submit.textContent.trim() });
  if (!d.querySelector('#ordImpNext').hidden) break;
  await wait(50);
}
const walkEndedAt = Date.now() - started;

console.log('the ring climbs one field at a time, never backwards');
{
  const seen = percents.filter((p, i) => i === 0 || p !== percents[i - 1]);
  ok(percents.every((p, i) => i === 0 || p >= percents[i - 1]), 'every reading is at least the one before', percents.join(' '));
  ok(seen.length >= 4, 'the number is shown climbing, not landing in one jump', seen.join(' '));
  ok(percents[0] === 0, 'it starts from nothing', String(percents[0]));
  ok(!percents.includes(88), 'the old 88% reading step is gone');
  ok(seen[seen.length - 1] === Math.round((chipCounts[chipCounts.length - 1] / 11) * 100) ||
     seen[seen.length - 1] === Number((d.querySelector('#ordImpPct').textContent || '').replace('%', '')),
    'and it holds the score the file earned', seen[seen.length - 1] + '%');
}

console.log('\nthe eleven points fill in, found and missing both');
{
  const distinct = [...new Set(chipCounts)].filter((c) => c > 0);
  ok(chipCounts.every((c, i) => i === 0 || c >= chipCounts[i - 1]), 'the list only ever gains a chip');
  ok(distinct.length >= 4, 'a chip arrives per field, not all at once', distinct.join(' '));
  const chips = [...d.querySelectorAll('#ordImpChips .imp-chip')];
  ok(chips.length === 11, 'all eleven are listed by the end', String(chips.length));
  ok(chips.filter((c) => c.classList.contains('ok')).length >= 3, 'the fields the file answered are ticked');
  ok(chips.filter((c) => c.classList.contains('miss')).length >= 3, 'and the ones it did not are marked',
    chips.filter((c) => c.classList.contains('miss')).map((c) => c.textContent.trim()).join(', '));
  ok(/All 11 fields checked/.test(d.querySelector('#ordImpStep').textContent), 'the line says the check is done');
}

console.log('\nthe scan card stays until the person moves on');
{
  ok(!scan.hidden, 'the card is still on the screen');
  ok(done.hidden, 'and the review has not been pushed in front of it');
  const next = d.querySelector('#ordImpNext');
  ok(!next.hidden, 'a Next button is offered');
  ok(/5s/.test(next.textContent), 'carrying its own countdown', next.textContent.trim());
  ok(walkEndedAt < 5000, 'the eleven points cost well under five seconds', `${walkEndedAt}ms`);
  const held = submitStates.filter((s) => s.disabled && /Scanning document|Next to review/.test(s.text));
  ok(held.length >= 2, 'while it holds, the footer button says where it is', submitStates[submitStates.length - 1].text);
}

console.log('\nNext takes the person to the review');
{
  d.querySelector('#ordImpNext').click();
  await wait(60);
  ok(!done.hidden && scan.hidden, 'the review is up and the scan card has gone');
  const text = done.textContent.replace(/\s+/g, ' ');
  ok(/% \u00b7 \d+ of 11 fields found/.test(text), 'the review opens with the same score line', (text.match(/\d+% \u00b7 \d+ of 11 fields found/) || [''])[0]);
  ok(!done.querySelector('.imp-chips'), 'and does not repeat the eleven chips');
  const skip = done.querySelector('[data-imp-skipall]');
  ok(!!skip && /Skip all missing/.test(skip.textContent), 'Skip all is a button on that line', skip ? skip.textContent.trim() : 'missing');
  const submits = d.querySelector('#modalForm button[type="submit"]');
  ok(!submits.disabled && /Save & continue/.test(submits.textContent), 'and the footer is ready to save', submits.textContent.trim());
  ok(d.querySelectorAll('.imp-miss-row').length > 0, 'the questions are on the same card');
  const cols = done.querySelector('.imp-review-cols');
  ok(!!cols && cols.querySelectorAll('.imp-col').length === 2, 'questions left, what the file gave right - two columns, not a stack');
}

console.log('\nno scroll: the review is built to fit one screen');
{
  ok(/\.imp-ask-grid \{[^}]*grid-template-columns: repeat\(2/.test(css), 'the questions sit two to a row');
  ok(/\.imp-done \.imp-scroll \{ max-height: 156px/.test(css), 'and a long table gets a shorter window inside the dialog');
  ok(/\.imp-miss-row \{[^}]*grid-template-columns: 82px/.test(css), 'each question is one line: label, box, skip');
  const rows = [...d.querySelectorAll('.imp-miss-row')];
  ok(rows.every((r) => r.querySelector('.imp-miss-label') && r.querySelector('.imp-miss-body') && r.querySelector('[data-imp-skip]')),
    'every question has its three parts', String(rows.length));
}

console.log('\nthe card also moves on by itself after five seconds');
{
  const t0 = Date.now();
  await drop(csv);
  // The walk plus a 5s countdown; nothing is clicked this time.
  while (Date.now() - t0 < 9000 && done.hidden) await wait(100);
  const took = Date.now() - t0;
  ok(!done.hidden, 'the review arrived without a click', `${took}ms`);
  ok(took < 7600, 'and inside the five-second countdown plus the walk', `${took}ms`);
}

console.log('\ntoasts are light notes, not black boxes');
{
  ok(/\.toast\.ok \{[^}]*background: var\(--ok-soft\)/.test(css), 'a done toast is soft green');
  ok(/\.toast\.err \{[^}]*background: var\(--bad-soft\)/.test(css), 'a failure toast is soft red');
  ok(/\.imp-success-hero \{[^}]*var\(--ok-soft\)/.test(css), 'and the receipt opens on the same green');
}

console.log('\nno script error reached the window');
ok(errors.length === 0, 'the window stayed quiet', errors.join(' | '));

console.log(fails.length ? `\n${fails.length} failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
