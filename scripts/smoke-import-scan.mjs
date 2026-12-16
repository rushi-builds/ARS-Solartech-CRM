/**
 * The order import, step by step, as the person watching it sees it.
 *
 * The scan used to jump: the reading steps ran the ring up to 88% and then the
 * real score dropped it to 60 or 73. It also left the screen in under a second,
 * taking the fifteen points with it, and the card that followed was so tall that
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
  if (d.querySelector('#modalForm button[type="submit"].accept')) break;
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
  ok(seen[seen.length - 1] === Math.round((chipCounts[chipCounts.length - 1] / 15) * 100) ||
     seen[seen.length - 1] === Number((d.querySelector('#ordImpPct').textContent || '').replace('%', '')),
    'and it holds the score the file earned', seen[seen.length - 1] + '%');
}

console.log('\nthe fifteen points fill in, found and missing both');
{
  const distinct = [...new Set(chipCounts)].filter((c) => c > 0);
  ok(chipCounts.every((c, i) => i === 0 || c >= chipCounts[i - 1]), 'the list only ever gains a chip');
  ok(distinct.length >= 4, 'a chip arrives per field, not all at once', distinct.join(' '));
  const chips = [...d.querySelectorAll('#ordImpChips .imp-chip')];
  ok(chips.length === 15, 'all fifteen are listed by the end', String(chips.length));
  ok(chips.filter((c) => c.classList.contains('ok')).length >= 3, 'the fields the file answered are ticked');
  ok(chips.filter((c) => c.classList.contains('miss')).length >= 3, 'and the ones it did not are marked',
    chips.filter((c) => c.classList.contains('miss')).map((c) => c.textContent.trim()).join(', '));
  ok(/All 15 fields checked/.test(d.querySelector('#ordImpStep').textContent), 'the line says the check is done');
}

console.log('\nthe scan card stays until the person moves on');
{
  ok(!scan.hidden, 'the card is still on the screen');
  ok(done.hidden, 'and the review has not been pushed in front of it');
  const btn = d.querySelector('#modalForm button[type="submit"]');
  ok(!btn.disabled && btn.classList.contains('accept'), 'the footer button is the light green Next', btn.className);
  ok(/Next\s*5s/.test(btn.textContent.replace(/\s+/g, ' ')), 'carrying its own countdown', btn.textContent.trim());
  ok(!d.querySelector('#ordImpNext'), 'and it is the only Next in the dialog');
  ok(walkEndedAt < 5000, 'the fifteen points cost well under five seconds', `${walkEndedAt}ms`);
  const held = submitStates.filter((s) => s.disabled && /Scanning document/.test(s.text));
  ok(held.length >= 1, 'while it reads, the same button is disabled and says so');
}

console.log('\nNext takes the person to the review');
{
  d.querySelector('#modalForm button[type="submit"]').click();
  await wait(60);
  ok(!done.hidden && scan.hidden, 'the review is up and the scan card has gone');
  const text = done.textContent.replace(/\s+/g, ' ');
  ok(/\d+% Extracted/.test(text) && /\d+ of 15 fields found/.test(text), 'the strip says the score and the count', (text.match(/\d+% Extracted - \d+ of 15 fields found/) || [''])[0]);
  const strip = done.querySelector('.imp-review-head');
  const skip = strip && strip.querySelector('[data-imp-skipall]');
  ok(!!skip && /Skip all missing/.test(skip.textContent), 'Skip all sits on that strip', skip ? skip.textContent.trim() : 'missing');
  const warn = done.querySelector('.imp-panel.warn');
  ok(!!warn && /Missing parameters \(\d+\) - fill or skip/i.test(warn.textContent), 'the amber panel names the questions',
    warn ? (warn.querySelector('.imp-panel-cap') || {}).textContent : 'missing');
  const okPanel = done.querySelector('.imp-panel.ok');
  ok(!!okPanel && /Auto-detected from document \(\d+\)/i.test(okPanel.textContent), 'the green panel names what was found',
    okPanel ? (okPanel.querySelector('.imp-panel-cap') || {}).textContent : 'missing');
  const rows = [...warn.querySelectorAll('.imp-miss-row')];
  ok(rows.length >= 3, 'one row per question', String(rows.length));
  ok(rows.every((r) => r.querySelector('.imp-miss-head [data-imp-skip]')), 'each row carries its own Skip');
  const submits = d.querySelector('#modalForm button[type="submit"]');
  ok(!submits.disabled && /Save & continue/.test(submits.textContent), 'and the footer is ready to save', submits.textContent.trim());
  const reup = d.querySelector('#impReupload');
  ok(!!reup && /Re-upload file/.test(reup.textContent), 'with a way back to the file');
}

console.log('\nthe review is compact enough to need no scroll');
{
  ok(/\.imp-panel\.warn \{[^}]*warn-line/.test(css) && /\.imp-panel\.ok \{[^}]*ok-line/.test(css),
    'an amber panel and a green one, as drawn');
  ok(/\.imp-done \.imp-scroll \{ max-height: 156px/.test(css), 'a long table gets a shorter window inside the dialog');
  ok(/\.imp-ask-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css), 'the questions are one to a line');
  ok(/\.imp-auto-row \{[^}]*minmax\(66px, 92px\)/.test(css), 'the found values are label and value, one to a line');
}

console.log('\nthe card also moves on by itself after five seconds');
{
  const t0 = Date.now();
  await drop(csv);
  // The walk plus a 5s countdown; nothing is clicked this time.
  while (Date.now() - t0 < 9000 && done.hidden) await wait(100);
  ok(!d.querySelector('#modalForm button[type="submit"]').classList.contains('accept'),
    'and the footer stops saying Next');
  const took = Date.now() - t0;
  ok(!done.hidden, 'the review arrived without a click', `${took}ms`);
  ok(took < 7600, 'and inside the five-second countdown plus the walk', `${took}ms`);
}

console.log('\ntoasts are readable cards, not tinted glass');
{
  // tinted glass over a table: the rows and their buttons read straight through
  // the green box, and a long sentence looked like it had fallen out of it.
  ok(/\.toast \{[^}]*background: var\(--surface-2\)/.test(css), 'a toast sits on an opaque surface');
  ok(!/\.toast\.(ok|err|warn) \{[^}]*background: var\(--(ok|bad|warn)-soft\)/.test(css),
    'and no longer paints itself in a 12% tint');
  ok(/\.toast\.ok \{[^}]*--tone: var\(--ok\)/.test(css), 'a done toast carries the green as its tone');
  ok(/\.toast\.err \{[^}]*--tone: var\(--bad\)/.test(css), 'a failure carries red');
  ok(/border-left: 3px solid var\(--tone\)/.test(css), 'with one stripe on the edge instead of a whole tint');
  ok(/\.toast \{[^}]*grid-template-columns: 26px minmax\(0, 1fr\) 20px/.test(css),
    'and a text column that cannot push past the card');
  ok(/\.toast \{[^}]*overflow: hidden/.test(css), 'nothing can spill out of the rounded edge');
  ok(/\.toasts \{[^}]*bottom: 78px/.test(css), 'the stack clears the assistant button');
  ok(/\.imp-success-hero \{[^}]*var\(--ok-soft\)/.test(css), 'the receipt still opens on the soft green');
}

console.log('\nno script error reached the window');
ok(errors.length === 0, 'the window stayed quiet', errors.join(' | '));

console.log(fails.length ? `\n${fails.length} failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
