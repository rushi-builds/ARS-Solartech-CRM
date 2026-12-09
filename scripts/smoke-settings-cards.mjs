#!/usr/bin/env node
/**
 * A card must not shut itself the moment it works.
 *
 * Settings is a page of `<details>` drawers and every save repaints the page, so
 * the drawer you were using closed under your hand. The line was saved, the
 * count went up, and the thing in front of you vanished - which is
 * indistinguishable from a button that does nothing. That is how it was
 * reported: "clickable nahi hai".
 *
 * The second half is the day picker. The pills existed only on a row that had
 * already been saved, so choosing the days of a *new* line had no control at
 * all: every line arrived on Mon-Sat and was edited afterwards. The pills are
 * now part of writing the line, and they cost no request.
 *
 * Both are checked here by clicking, not by looking for strings: a test that
 * greps for `data-act="notice-add"` passes on the exact build that does nothing.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const bootstrap = {
  // These drawers are the mail server's, which is the Admin login's panel now.
  me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1, accessControl: true },
  today: '2026-11-25', revision: '1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: {}, accessPeople: {}, accessCustom: [],
    company: { name: 'ARS', gstin: '', address: '', city: '', state: '', pincode: '', phone: '', email: '' },
    notify: {
      email: true, whatsapp: false, webhook: '', escalate: 2,
      digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', urgent: true,
      leadership: ['owner'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, true, true, true, true, true, true], mailMute: [],
      digestOnlyWithWork: true, aiWording: true, noticeAuto: false,
      notices: [], adminReport: true, salesMail: true, turnMail: true, adminInstant: true,
      routes: { briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' } },
    },
  },
  users: [{ sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'owner@ars.test', active: 1 }],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: [], stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0,
  meta: { stages: [], depts: ['Design'], roles: ['owner'], channels: { email: true } },
  capabilities: { settings: true, users: true, order: true },
};

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/settings', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});

const puts = [];
// The stored record, answered the way the Worker answers: a card sends only the
// keys it owns, so the mock lays them over what it already holds instead of
// pretending the posted body is the whole object.
let stored = JSON.parse(JSON.stringify(bootstrap.settings));
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/api/bootstrap')) return json({ ...JSON.parse(JSON.stringify(bootstrap)), settings: JSON.parse(JSON.stringify(stored)) });
  if (opts.method === 'PUT' && url.includes('/api/settings')) {
    let body = null;
    try { body = JSON.parse(opts.body || '{}'); } catch { /* recorded as null */ }
    puts.push(body);
    stored = { ...stored, ...(body || {}) };
    return json({ ok: true, warnings: [], settings: JSON.parse(JSON.stringify(stored)) });
  }
  return json({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} });
};
const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
await new Promise((r) => setTimeout(r, 400));

// The mail tab is where all of this lives.
window.eval("S.settingsTab = 'mail'; render();");
await new Promise((r) => setTimeout(r, 150));

const drawer = (key) => d.querySelector(`details[data-drawer="${key}"]`);
const click = async (el) => {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 160));
};
/** Open a drawer the way the browser does: state first, then the event it fires. */
const openDoor = async (key) => {
  const el = drawer(key);
  el.open = true;
  el.dispatchEvent(new window.Event('toggle'));
  await new Promise((r) => setTimeout(r, 60));
  return el;
};

console.log('\nthe notices card: a line, its days, and a card that stays open');
{
  const card = await openDoor('notices');
  ok(!!card, 'the notices drawer is on the mail tab');
  ok(window.eval('S.doors.notices') === true, 'and the page knows it is open');

  const input = d.querySelector('[data-notice-new]');
  ok(!!input, 'there is a box to write the line in');
  const add = d.querySelector('[data-act="notice-add"]');
  ok(!!add && !add.disabled, 'and a button that is not greyed out');

  const picks = [...d.querySelectorAll('[data-act="notice-day-pick"]')];
  ok(picks.length === 7, 'seven day pills sit beside the box, before anything is saved',
    String(picks.length));
  ok(picks.filter((p) => p.classList.contains('on')).length === 6,
    'Mon-Sat on, Sunday off, which is what a new line used to get without asking');

  // Typed first, then a day: the sentence must survive the repaint the day
  // costs, and it must still be there when the line is added.
  d.querySelector('[data-notice-new]').value = 'Team lunch on Friday';
  d.querySelector('[data-notice-new]').dispatchEvent(new window.Event('input', { bubbles: true }));
  await click(d.querySelector('[data-act="notice-day-pick"][data-day="0"]'));
  ok(d.querySelector('[data-notice-new]')?.value === 'Team lunch on Friday',
    'a half-written line survives picking a day');

  ok(window.eval('JSON.stringify(S.noticeDays)') === '[0,1,2,3,4,5,6]',
    'picking a day costs no request and is remembered', window.eval('JSON.stringify(S.noticeDays)'));
  ok(/every day/.test(d.querySelector('.notice-add-days').textContent || ''),
    'and the days are said in words beside the pills');
  ok(window.eval('S.doors.notices') === true && drawer('notices').open === true,
    'the drawer is still open after picking a day');
  ok(puts.length === 0, 'nothing has been saved yet', String(puts.length));

  await click(d.querySelector('[data-act="notice-add"]'));
  ok((d.querySelector('[data-notice-new]')?.value || '') === '', 'and the box is empty again afterwards');

  ok(puts.length === 1, 'Add line sends one save', String(puts.length));
  const made = puts[0]?.notify?.notices?.[0];
  ok(made?.text === 'Team lunch on Friday', 'with the line in it', JSON.stringify(made?.text));
  ok(JSON.stringify(made?.days) === '[0,1,2,3,4,5,6]',
    'on the days that were picked, not the default', JSON.stringify(made?.days));
  ok(drawer('notices')?.open === true,
    'and the drawer is STILL OPEN - the bug this file exists for');
  const row = d.querySelector('.mail-notice');
  ok(!!row && /Team lunch on Friday/.test(row.textContent || ''), 'the saved line is on the card');
  ok([...row.querySelectorAll('.day-pill.on')].length === 7, 'with all seven days lit on it');

  // A day pill on the saved row: same rule, the card must not collapse.
  const friday = row.querySelector('[data-act="notice-day"][data-day="5"]');
  await click(friday);
  const edited = puts[puts.length - 1]?.notify?.notices?.[0];
  ok(JSON.stringify(edited?.days) === '[0,1,2,3,4,6]', 'turning a day off saves that day',
    JSON.stringify(edited?.days));
  ok(drawer('notices')?.open === true, 'and the drawer stays open for the next one');

  // No day at all is a line that never goes: say so instead of saving it.
  const before = puts.length;
  const input2 = d.querySelector('[data-notice-new]');
  input2.value = 'Nobody will read this';
  window.eval('S.noticeDays = []');
  window.eval('render()');
  await new Promise((r) => setTimeout(r, 120));
  await click(d.querySelector('[data-act="notice-add"]'));
  ok(puts.length === before, 'a line with no day picked is not saved', String(puts.length - before));
  ok(/at least one day/i.test(d.body.textContent || ''), 'and the card says why');
}

console.log('\nevery other drawer behaves the same way');
for (const [key, button] of [['addresses', 'save-routes'], ['broadcast', 'mail-broadcast']]) {
  await openDoor(key);
  ok(window.eval(`S.doors.${key}`) === true, `${key}: open, and known to the page`);
  window.eval('render()');
  await new Promise((r) => setTimeout(r, 120));
  ok(drawer(key)?.open === true, `${key}: survives a repaint instead of shutting`);
  void button;
}

{
  // The whole point, stated once: a save repaints, and the drawer used to close.
  await openDoor('notices');
  window.eval('render()');
  await new Promise((r) => setTimeout(r, 120));
  ok(drawer('notices')?.open === true, 'a plain repaint (a poll, a save elsewhere) keeps it open');
  ok(window.eval('S.doors.notices') === true, 'and the state is not lost on the way');
}

// The reports hub: two tabs - the orders, and the registers - rather than the
// two lists stacked on one screen, which is what made it feel crowded.
{
  const app = readFileSync('public/app.js', 'utf8');
  const css = readFileSync('public/styles.css', 'utf8');
  ok(/data-act="rep-tab" data-tab="orders"/.test(app) && /data-act="rep-tab" data-tab="book"/.test(app),
    'the hub is two tabs: all orders, and the whole book');
  ok(/class="rep-doc" href="#\/report\//.test(app), 'each register is a row that opens its sheet');
  ok(/\.rep-doc \{[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto auto/.test(css),
    'laid out as icon, title, count, arrow - in that order');
  ok(/data-act="rep-open"/.test(app) && /\.rep-docs-page \{/.test(css),
    'and picking an order opens its page of document cards');
  ok(!/\.rep-tile\b/.test(css) && !/rep-tile/.test(app), 'and the old tile grid is not left behind');
}

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  for (const f of fail) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
