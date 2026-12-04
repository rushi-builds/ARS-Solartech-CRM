#!/usr/bin/env node
/**
 * The search above a list of people.
 *
 * "Directory → Accounts" is thirty rows of names, and the two things an admin
 * ever does there are "find this person" and "change this person". Until this
 * existed the first one was done by scrolling and reading - and on a phone that
 * is the whole afternoon.
 *
 * The box is deliberately not a server query and not a re-render: it filters the
 * rows in place, on the keystroke, so the caret stays in the box and the phone
 * keyboard stays open. This suite checks:
 *   · it sits above the card, on Users & roles and on the Team tab;
 *   · a name, an email, part of an email, a phone, a department (including a
 *     person's *second* department) and a role all find the right row;
 *   · the count says how much of the list is left, and a query that matches
 *     nobody says so instead of looking like an empty directory;
 *   · a department block with no matches goes away with its people;
 *   · a background repaint keeps the box and its filter.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2,
    digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in',
    replyTo: '', leadership: ['owner'], mailMute: [], mailMute_off: [],
  },
};

const OWNER = { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@ars.test', active: 1, dept_admin: 1 };
const MEERA = { sub: 'u2', name: 'Meera Joshi', role: 'manager', dept: 'Design', email: 'meera@ars.test', active: 1 };
// The store keeper who also runs dispatch: their second department must be
// searchable, or the search disagrees with the card.
const RAVI = { sub: 'u3', name: 'Ravi Kumar', role: 'editor', dept: 'Store', depts: '["Store","Dispatch"]', email: 'ravi@ars.test', phone: '+91 98220 11223', active: 1 };
const SANA = { sub: 'u4', name: 'Sana Shaikh', role: 'viewer', dept: 'Production', email: 'sana@ars.test', active: 0 };
const USERS = [OWNER, MEERA, RAVI, SANA];

const roster = [
  { id: 'acct-u1', dept: 'Admin', depts: ['Admin'], name: 'Rushi', email: 'owner@ars.test', sub: 'u1', account: true },
  { id: 'acct-u2', dept: 'Design', depts: ['Design'], name: 'Meera Joshi', email: 'meera@ars.test', sub: 'u2', account: true },
  { id: 'acct-u3', dept: 'Store', depts: ['Store', 'Dispatch'], name: 'Ravi Kumar', email: 'ravi@ars.test', sub: 'u3', account: true },
  { id: 'acct-u4', dept: 'Production', depts: ['Production'], name: 'Sana Shaikh', email: 'sana@ars.test', sub: 'u4', account: true },
  { id: 'p1', dept: 'Purchase', name: 'Nitin (store)', email: 'nitin@ars.test', sub: null, account: false },
];

const base = {
  today: '2026-12-01', settings, users: [], roster,
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  meta: { channels: { email: true }, depts: ['Sales', 'Design', 'Purchase', 'Store', 'Production', 'Dispatch'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], deptPeople: roster, stakeholders: [], workload: [], escalations: [],
  tags: [], unreadAlerts: 0, sessions: [], mailToday: {},
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

async function buildPage(me, capabilities) {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path) => {
    const url = String(path);
    if (url.includes('/api/bootstrap')) {
      return { ok: true, status: 200, json: async () => ({ ...base, me, users: USERS, capabilities }) };
    }
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-12-01', changes: {} }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window };
}

const type = async (window, box, value) => {
  box.value = value;
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
  await wait(30);
};
const visible = (scope) => [...scope.querySelectorAll('[data-search]')]
  .filter((el) => !el.classList.contains('is-hidden'));

console.log('Users & roles: a search above the directory card');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true, order: true });
  await wait(150);
  window.location.hash = '#/users';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
  const d = window.document;
  const scope = d.querySelector('#view [data-search-scope]');
  ok(!!scope, 'the directory has a search scope');
  const box = scope && scope.querySelector('[data-search-input]');
  ok(!!box, 'with a search box in it');
  ok(!!box && !!box.closest('.search-bar'), 'drawn as the small bar');
  ok(!!scope && !!scope.querySelector('.card'), 'and the card comes after it, not before',
    String(d.querySelector('#view').firstElementChild?.className || ''));
  const rows = () => [...scope.querySelectorAll('tbody [data-search]')];
  ok(rows().length === 4, 'one searchable row per account', String(rows().length));
  ok(!!scope.querySelector('[data-search-count]'), 'and a count beside the box');

  await type(window, box, 'ravi');
  ok(visible(scope).length === 1, 'a name finds one person', String(visible(scope).length));
  ok(visible(scope)[0].textContent.includes('Ravi Kumar'), 'the right one');

  await type(window, box, 'sana@ars');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Sana'), 'part of an email finds them too');

  await type(window, box, '98220');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Ravi'), 'so does a phone number');

  // The second department is the case a single-department search loses.
  await type(window, box, 'dispatch');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Ravi'),
    'a person is found by their second department as well', String(visible(scope).length));

  await type(window, box, 'manager');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Meera'), 'a role finds its people');

  await type(window, box, 'disabled');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Sana'), 'and so does a state');

  await type(window, box, 'nobody-by-that-name');
  ok(visible(scope).length === 0, 'a query that matches nobody hides every row');
  const empty = scope.querySelector('[data-search-empty]');
  ok(!!empty && !empty.classList.contains('is-hidden'), 'and the table says so instead of reading as an empty directory');
  ok(/nobody-by-that-name|No one/i.test(empty.textContent), 'in words', empty.textContent.trim().slice(0, 40));

  await type(window, box, 'ravi');
  ok(scope.querySelector('[data-search-count]').textContent.trim() === '1 of 4', 'the count says what is left',
    scope.querySelector('[data-search-count]').textContent.trim());
  ok(box === d.querySelector('[data-search-input]'), 'the box is never rebuilt under the caret while typing');

  // A background repaint (the poll, or a delta) must not clear the filter.
  window.render();
  await wait(60);
  const box2 = d.querySelector('#view [data-search-input]');
  ok(!!box2 && box2.value === 'ravi', 'a repaint keeps the words in the box', box2 && box2.value);
  ok(visible(d.querySelector('#view [data-search-scope]')).length === 1,
    'and keeps the list filtered to them', String(visible(d.querySelector('#view [data-search-scope]')).length));

  await type(window, box2, '');
  ok(visible(d.querySelector('#view [data-search-scope]')).length === 4, 'clearing it brings everyone back');
}

console.log('\nSettings → Team: the same search over the team card');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true, order: true });
  await wait(150);
  window.location.hash = '#/settings';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
  const d = window.document;
  const scope = d.querySelector('#view [data-search-scope]');
  ok(!!scope, 'the team card has a search scope');
  const box = scope && scope.querySelector('[data-search-input]');
  ok(!!box, 'with its own search box');
  const tiles = () => [...scope.querySelectorAll('.person-tile')];
  // Five people, five tiles - even though Ravi works Store *and* Dispatch. He is
  // filed once, where he sits; the other department is a chip on his card, never
  // a second block or a second tile.
  ok(tiles().length === 5, 'one tile per person, even on two departments', String(tiles().length));
  const groups = () => [...scope.querySelectorAll('.team-group')].filter((g) => !g.classList.contains('is-hidden'));
  const allGroups = groups().length;
  ok(allGroups > 1, 'drawn in department blocks', String(allGroups));

  await type(window, box, 'meera');
  ok(visible(scope).length === 1, 'a name narrows the card to one person', String(visible(scope).length));
  ok(groups().length === 1, 'and only their department block is left', String(groups().length));

  await type(window, box, 'dispatch');
  const onDispatch = visible(scope);
  ok(onDispatch.length === 1 && onDispatch[0].textContent.includes('Ravi'),
    'the second department is searchable here too - his one tile, under Store',
    String(onDispatch.length));
  const store = groups().find((g) => g.querySelector('.team-group-name').textContent.trim() === 'Store');
  ok(!!store, 'and the block is the one he sits in, named once');
  ok(!!store && !/\+/.test(store.querySelector('.team-group-name').textContent),
    'no combined \"Store + Dispatch\" heading', store && store.querySelector('.team-group-name').textContent);
  ok(!!onDispatch[0].querySelector('.dept-chip') && /Dispatch/.test(onDispatch[0].textContent),
    'the other department rides on his card as a chip');

  await type(window, box, 'nitin');
  ok(visible(scope).length === 1 && visible(scope)[0].textContent.includes('Nitin'),
    'a contact without a login is found like anybody else');

  await type(window, box, 'zzz-nobody');
  ok(visible(scope).length === 0, 'a query that matches nobody empties the card');
  const empty = scope.querySelector('[data-search-empty]');
  ok(!!empty && !empty.classList.contains('is-hidden'), 'with a line that says so');
  ok(groups().length === 0, 'and no department block left standing over nothing');
}

console.log('\nthe search bar is small, and a phone can type in it');
{
  ok(/\.search-bar \{[^}]*height: 36px/.test(css), 'a 36px bar on a desk');
  ok(/\.search-input \{[^}]*font-size: 12\.5px/.test(css), 'with small type in it');
  const phone = css.slice(css.indexOf('@media (max-width: 900px)', css.indexOf('.search-bar')));
  ok(/\.search-bar \{ width: 100%; height: 40px; \}/.test(phone), 'a taller, full-width one on a phone');
  ok(/\.search-input \{ font-size: 16px; \}/.test(phone), 'at 16px, so a phone does not zoom into it');
  ok(/\.is-hidden \{ display: none !important; \}/.test(css), 'and hiding a row cannot be undone by a display rule');
}

console.log(fails.length ? `\n${fails.length} check(s) failed\n` : '\nall good\n');
process.exit(fails.length ? 1 : 0);
