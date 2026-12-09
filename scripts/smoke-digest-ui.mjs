/**
 * Renders the real Settings screen with a signed-in owner and checks that the
 * briefing card is actually there and wired to the right fields.
 *
 * The point is not to test HTML strings - it is to catch the case where a card
 * is added to the template but the Save handler never reads it (or reads a
 * field name that does not exist), which looks perfect in a screenshot and does
 * nothing when clicked.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: {
    owner: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'],
    admin: ['approve', 'delete', 'ord', 'stg', 'dsp', 'usr', 'set'],
    manager: ['ord', 'stg', 'dsp'],
    editor: ['ord', 'stg', 'dsp'],
    viewer: [],
  },
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2,
    digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in',
    replyTo: 'rushi@arssolartech.com', leadership: ['owner', 'admin', 'manager'],
  },
};

// Shape matters: the app reads `me` (not `user`), `today`, and
// `meta.depts` - a fixture that disagrees renders the page half-built.
const bootstrap = {
  // The mail server, the digest time and the switches are the Admin login's
  // panel now, so this fixture reads it as that login does.
  me: { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@arssolartech.com', active: true, accessControl: true },
  today: '2026-11-22',
  settings,
  users: [{ sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@arssolartech.com', active: true }],
  roster: [],
  orders: [], stages: [], dispatches: [], notifications: [],
  meta: { channels: { email: true }, depts: ['Design', 'Production', 'Purchase'] },
  // renderNotifs() reads these on every paint; without them the whole page
  // render throws and nothing at all appears.
  dashboard: { kpis: {}, attention: [], pipeline: [] },
  accessRequests: [],
  deptPeople: [],
  // The UI gates every edit behind capabilities, not the role name. An empty
  // map silently disables each control, which is exactly what a read-only
  // viewer should see - so the test must grant them to act like an owner.
  capabilities: {
    order: true, sal: true, des: true, apr: true, mat: true, ps: true, pf: true,
    qc: true, dsp: true, disp: true, ovr: true,
    users: true, settings: true, approve: true, delete: true,
  },
};

const puts = [];
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.fetch = async (path, opts = {}) => {
  const url = String(path);
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    puts.push(JSON.parse(opts.body || '{}'));
    return { ok: true, status: 200, json: async () => ({ ok: true, warnings: [], settings: JSON.parse(opts.body) }) };
  }
  if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sel) => window.document.querySelector(sel);
const fail = [];
const ok = (cond, label) => (cond ? console.log(`  ok   ${label}`) : (fail.push(label), console.log(`  FAIL ${label}`)));

await wait(150);
// Navigate the way a person does: the app is hash-routed (#/settings).
window.location.hash = '#/settings';
window.dispatchEvent(new window.HashChangeEvent('hashchange'));
await wait(250);

const text = window.document.body.textContent;
// The briefing controls moved into the Email & AI Dispatch card; the separate
// briefing card is gone, and having both is what made two controls share one
// data-notify key.
ok(/The morning briefing, the alerts, and who gets them/i.test(text), 'the dispatch card is on the Settings page');
ok(!!q('[data-notify="digest"]'), 'digest on/off checkbox exists');
ok(!!q('[data-notify="urgent"]'), 'urgent mail checkbox exists');
ok(!!q('[data-notify="digestAt"]'), 'send-time input exists');
ok(q('[data-notify="digestAt"]')?.value === '09:00', 'send time shows the saved 09:00');
ok(!!q('[data-notify="mailLimit"]'), 'daily mail limit exists');
ok(!!q('[data-notify="digestDays"]') || !!q('[data-act="mail-day"]'), 'active dispatch days exist');
ok(!q('[data-act="mail-role"]'), 'the visibility chips are gone - nobody has to read that matrix');
ok(q('[data-act="mail-day"][data-digest-day="0"]')?.classList.contains('off'),
  'Sunday is off by default', q('[data-act="mail-day"][data-digest-day="0"]')?.className);
ok(!!q('[data-act="mail-preview"]'), 'preview button exists');
ok(!!q('[data-act="mail-test"]'), 'send-test button exists');

// Change a few things on the dispatch card and press ITS save. The card owns
// the briefing time, the limits, the days and the two toggles.
const set = (sel, val) => { const el = q(sel); if (!el) return; if (el.type === 'checkbox') el.checked = val; else el.value = val; };
set('[data-notify="digestAt"]', '07:15');
set('[data-notify="urgent"]', false);
set('[data-notify="digest"]', true);

const sunday = q('[data-act="mail-day"][data-digest-day="0"]');
if (sunday) sunday.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

const save = q('[data-act="mail-save"]');
if (save) save.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await wait(250);

const sent = puts[puts.length - 1];
ok(!!sent, 'pressing Save sends a PUT /api/settings');
const n = (sent && sent.notify) || {};
ok(n.digestAt === '07:15', `Save carries the new time (got ${n.digestAt})`);
ok(n.urgent === false, `Save carries urgent=off (got ${n.urgent})`);
// No chip edits it any more, so the only correct answer is "unchanged".
ok(Array.isArray(n.leadership) && n.leadership.includes('manager')
  && !n.leadership.includes('editor'),
  `Save leaves the visibility list as stored (got ${JSON.stringify(n.leadership)})`);
ok(Array.isArray(n.digestDays) && n.digestDays.length === 7 && n.digestDays[0] === true,
  `Save carries the day the operator switched on (got ${JSON.stringify(n.digestDays)})`);
ok(n.digest === true, 'digest flag survives the round trip');
ok(n.email === true, 'the master switch is untouched');
ok(n.escalate === 2, 'escalation setting is untouched');
ok(n.tz === 'Asia/Kolkata', `the timezone this card never shows is preserved (got ${n.tz})`);
ok(n.fromName === 'ARS Solartech', `and so is the sender name (got ${n.fromName})`);

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
