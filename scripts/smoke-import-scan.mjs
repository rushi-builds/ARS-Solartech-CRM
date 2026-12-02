/**
 * The order import scan, as the person watching it sees it.
 *
 * Three things went wrong on this panel, and all three are only visible while it
 * is running, which is why none of them were caught by a test:
 *
 * 1. The ring jumped. The reading steps ran it up to 88% and then the real score
 *    dropped it to 60 or 73 - a number that walks backwards reads as a failure.
 *    Now each of the eleven fields moves the ring one point, and a field the file
 *    did not answer leaves it where it was.
 *
 * 2. The list under the ring showed only the fields that were found. The ones
 *    that were not are the whole reason a question is asked in the next window,
 *    so both are on the screen, green with a tick or amber with a mark.
 *
 * 3. The next window has to arrive quickly. The walk is budgeted, so the review
 *    is on screen in about a second and a half whatever the file is.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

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
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(350);

/* A sheet with a handful of the eleven columns: the score that comes out has to
 * be the score the chips show, whatever it is. */
const csv = 'Customer,Project,kWp,PO Date\nSunrise Solar,Rooftop 500,500,01-11-2026\n';
window.importModal();
const input = d.querySelector('#ordImpFile');
const bytes = new TextEncoder().encode(csv);
const file = {
  name: 'PO_ECG_Solar_2026.csv',
  size: bytes.length,
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
};
Object.defineProperty(input, 'files', { value: [file], configurable: true });

const started = Date.now();
input.dispatchEvent(new window.Event('change'));

const percents = [];
const chipCounts = [];
const submitStates = [];
const done = d.querySelector('#ordImpDone');
let reviewAt = 0;
while (Date.now() - started < 6000) {
  percents.push(Number((d.querySelector('#ordImpPct').textContent || '0').replace('%', '')));
  chipCounts.push(d.querySelectorAll('#ordImpChips .imp-chip').length);
  const submit = d.querySelector('#modalForm button[type="submit"]');
  submitStates.push({ disabled: submit.disabled, text: submit.textContent.trim() });
  if (!done.hidden) { reviewAt = Date.now() - started; break; }
  await wait(50);
}

const chips = [...d.querySelectorAll('.imp-chips-review .imp-chip')];
const okChips = chips.filter((c) => c.classList.contains('ok'));
const missChips = chips.filter((c) => c.classList.contains('miss'));

console.log('the ring climbs one field at a time, never backwards');
{
  const seen = percents.filter((p, i) => i === 0 || p !== percents[i - 1]);
  ok(percents.every((p, i) => i === 0 || p >= percents[i - 1]), 'every reading is at least the one before', percents.join(' '));
  ok(seen.length >= 4, 'the number is shown climbing, not landing in one jump', seen.join(' '));
  ok(percents[0] === 0, 'it starts from nothing', String(percents[0]));
  ok(!percents.includes(88), 'the old 88% reading step is gone');
  ok(percents[percents.length - 1] === Math.round((okChips.length / 11) * 100),
    'and ends on exactly the fields that were found', `${percents[percents.length - 1]}% for ${okChips.length} of 11`);
}

console.log('\nthe eleven points fill in one by one');
{
  const grew = chipCounts.filter((c, i) => i === 0 || c >= chipCounts[i - 1]);
  ok(grew.length === chipCounts.length, 'the list only ever gains a chip');
  const distinct = [...new Set(chipCounts)].filter((c) => c > 0);
  ok(distinct.length >= 4, 'a chip arrives per field, not all at once', distinct.join(' '));
  ok(Math.max(...chipCounts) === 11, 'all eleven are listed by the end', String(Math.max(...chipCounts)));
}

console.log('\nfound and missing are both on the screen');
{
  ok(chips.length === 11, 'the review keeps all eleven points', String(chips.length));
  ok(okChips.length >= 3, 'several are ticked',
    okChips.map((c) => c.textContent.trim()).join(', '));
  ok(missChips.length >= 3, 'and the ones the file never named are marked, not dropped',
    missChips.map((c) => c.textContent.trim()).join(', '));
  ok(okChips.length + missChips.length === 11, 'the two lists together are the eleven');
  ok(/Customer/.test(okChips[0].textContent), 'Customer is one of the ticked ones', okChips[0].textContent.trim());
}

console.log('\nthe review arrives quickly, and the button cannot be pressed early');
{
  ok(reviewAt > 0 && reviewAt < 5000, 'the next window is on screen in under five seconds', `${reviewAt}ms`);
  ok(submitStates.some((s) => s.disabled && /Scanning document/.test(s.text)),
    'while it scans the button says so and is disabled');
  const submit = d.querySelector('#modalForm button[type="submit"]');
  ok(!submit.disabled && /Save & continue/.test(submit.textContent), 'and it is ready once the review is up', submit.textContent.trim());
  ok(new RegExp(`${okChips.length} of 11 fields found`).test(d.querySelector('#ordImpDone').textContent),
    'the review says the same count as the ring');
  ok(errors.length === 0, 'no script error reached the window', errors.join(' | '));
}

console.log(fails.length ? `\n${fails.length} failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
