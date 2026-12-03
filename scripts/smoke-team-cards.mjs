/**
 * Two admin screens, after the cleanup.
 *
 * Settings used to carry a "Department team" card that listed every person in
 * every department - a read-only second copy of the directory, with none of the
 * controls. Somebody looking for "who is in Design?" found them there and then
 * had to go to Users & roles to change anything about them.
 *
 * Now Settings says how many people there are, grouped by department - a block
 * per department, with its count and its people, because "who is in Design?" is
 * the question people actually ask - and an empty department is named once
 * rather than drawn as an empty box. Users & roles opens with the
 * numbers (members, requests, departments, mail off) instead of making an admin
 * count rows. Backup & import moved behind the admin power, because "may edit
 * the plan" is not the same thing as "may replace the order book".
 *
 * Nothing that worked before may regress: the workload table, the requests and
 * the account rows are still there, and still in that order.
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
    replyTo: '', leadership: ['owner', 'admin'], mailMute: [],
  },
};

const OWNER = { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@ars.test', active: 1, dept_admin: 1 };
const MANAGER = { sub: 'u2', name: 'Meera', role: 'manager', dept: 'Design', email: 'meera@ars.test', active: 1 };
const EDITOR = { sub: 'u3', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1, mail_off: 1, mail_off_note: 'I read the dashboard' };
const VIEWER = { sub: 'u4', name: 'Sana', role: 'viewer', dept: 'Production', email: 'sana@ars.test', active: 0 };
const USERS = [OWNER, MANAGER, EDITOR, VIEWER];

const REQ = {
  id: 'r1', sub: 'u3', name: 'Ravi Kumar', email: 'ravi@ars.test', kind: 'access',
  status: 'pending', ask_role: 'Manager', ask_dept: 'Sales', created_at: '2026-11-20T09:00:00Z',
};

const roster = [
  { dept: 'Sales', name: 'Ravi Kumar', email: 'ravi@ars.test', sub: 'u3', account: 1 },
  { dept: 'Design', name: 'Meera', email: 'meera@ars.test', sub: 'u2', account: 1 },
  { dept: 'Production', name: 'Sana', email: 'sana@ars.test', sub: 'u4', account: 1 },
  { dept: 'Purchase', name: 'Nitin (store)', email: 'nitin@ars.test', sub: null, account: 0 },
];

const base = {
  today: '2026-11-22', settings, users: [], roster,
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  meta: { channels: { email: true }, depts: ['Sales', 'Design', 'Production', 'Purchase', 'Dispatch'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  accessRequests: [], deptPeople: roster, workload: { rows: [], unassigned: 0 },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

async function buildPage(me, capabilities, over = {}) {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => ({ ...base, me, users: USERS, capabilities, accessRequests: [REQ], ...over }) };
    if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-11-22', changes: {} }) };
    if (method !== 'GET') return { ok: true, status: 200, json: async () => ({ ok: true, revision: '10' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window };
}

const go = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
};

console.log('Settings: the team is a summary, not a second directory');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true, order: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;

  // Five humans: four with an account and one store contact without one.
  ok(/5 people in 5 departments/.test(view), 'the count is in the heading, and it counts people, not logins', (view.match(/\d+ people in [^.]*/) || [''])[0]);
  // Three can sign in (one account is disabled), one is a contact with no login.
  ok(/3 with an account · 1 contact without one/.test(view), 'while the hint says who can sign in', (view.match(/\d+ with an account[^<]*/) || [''])[0]);
  ok(!/Department team/.test(view), 'the old every-person listing is gone');
  // One tile per person: four account holders, plus the store contact who has
  // no login. A name has to be readable without opening the directory.
  const tiles = doc.querySelectorAll('.person-tile');
  ok(tiles.length === 5, 'one tile per person, accounts and contacts', String(tiles.length));
  const ravi = [...tiles].find((t) => /Ravi Kumar/.test(t.textContent));
  ok(!!ravi, 'a person is named on their tile');
  ok(ravi && /Editor · Sales/.test(ravi.textContent), 'with their role and department', ravi ? ravi.textContent.trim().replace(/\s+/g, ' ') : '');
  ok(ravi && !!ravi.querySelector('.person-tile-eye svg'), 'and an eye that opens their card');
  ok(ravi && ravi.getAttribute('data-act') === 'view-person', 'the tile itself is the door');
  ok(!!doc.querySelector('.person-tile .avatar'), 'each tile carries a face');
  const contact = [...tiles].find((t) => /Nitin/.test(t.textContent));
  ok(contact && /Contact/.test(contact.textContent), 'a person without a login is marked as a contact');
  // Grouped by department: the block header answers "who is in Sales?", which the
  // single grid could not, and each block carries its own count.
  const groups = [...doc.querySelectorAll('.team-group')];
  ok(groups.length === 5, 'one block per department that has people', String(groups.length));
  const salesGroup = groups.find((g) => /Sales/.test((g.querySelector('.team-group-name') || {}).textContent || ''));
  ok(!!salesGroup, 'the Sales block exists');
  ok(salesGroup && /1/.test((salesGroup.querySelector('.team-group-n') || {}).textContent || ''),
    'with its own count beside the name', salesGroup ? salesGroup.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) : 'missing');
  ok(salesGroup && [...salesGroup.querySelectorAll('.person-tile')].some((t) => /Ravi Kumar/.test(t.textContent)),
    'and Ravi under it, not under another department');
  const designGroup = groups.find((g) => /Design/.test((g.querySelector('.team-group-name') || {}).textContent || ''));
  ok(designGroup && [...designGroup.querySelectorAll('.person-tile')].some((t) => /Meera/.test(t.textContent)),
    'Design has its own block, with Meera in it');
  ok(!doc.querySelector('.dept-chip'), 'the old chip row is gone - the blocks carry the counts');
  // Two columns is the requirement, not "however many fit". auto-fit gave three
  // at 1400px, which is not a department list. And with two columns side by side
  // there has to be a line saying where one ends.
  {
    // Comments are stripped first: the rule explains the old auto-fit, and that
    // sentence must not read as the rule itself.
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const block = /(\.team-groups \{[^}]*\})/.exec(bare);
    ok(!!block, 'the team block has a layout rule');
    ok(block && /grid-template-columns:\s*repeat\(2,/.test(block[1]),
      'exactly two columns of departments, whatever the window width', block && block[1].replace(/\s+/g, ' ').slice(0, 140));
    ok(block && !/auto-fit|auto-fill/.test(block[1]),
      'and no auto-fit, which is what allowed a third column');
    const divider = /(\.team-groups::after \{[^}]*\})/.exec(bare);
    ok(!!divider, 'a separator is drawn between the two columns');
    ok(divider && /dashed|dotted/.test(divider[1]), 'dotted rather than a solid border everywhere',
      divider && divider[1].replace(/\s+/g, ' ').slice(0, 120));
    ok(divider && /left:\s*50%/.test(divider[1]), 'down the middle, between the departments');
    ok(/@media \(max-width: 900px\)\s*\{\s*\.team-groups \{\s*grid-template-columns: minmax\(0, 1fr\);/.test(bare),
      'and a narrow screen gets one column back instead of squeezed tiles');
  }
  ok(/No one yet: Dispatch/.test(view), 'a department with nobody is named once, not drawn as an empty box');
  const link = doc.querySelector('.card a[href="#/users"]');
  ok(!!link, 'with a way to the page that edits them');
  ok(/Roles, departments and passwords are set in/.test(view), 'and a line saying where roles are set');
  ok(/Access control/.test(view), 'while access stays Access control');
  ok(!doc.querySelector('[data-access-card]'), 'which an owner reads about, and does not get');

  // Nothing that worked may regress.
  ok(!!doc.querySelector('[data-set="dur_des"]'), 'planning inputs are still editable');
  ok(/Working days/.test(view), 'the calendar is still there');
  // A backup is the whole workspace - who did what included - and the mail
  // server underneath it is plumbing. Both belong to the Admin login now.
  ok(!/Backup & import/.test(view), 'the backup card is the Admin login\'s, not an owner\'s');
  ok(!/WhatsApp, webhook/.test(view), 'and so is the mail server');
  // An owner does not get the matrix, whether or not the shop has an Admin
  // account: the keys live with the Admin login, and an owner is given them from
  // there if the shop wants that.
  ok(!doc.querySelector('[data-access-card]'), 'and no Access control card, whatever the roster');

  // One screen, four tabs: the long scroll is split, and only one panel is on
  // screen at a time - but nothing is unmounted, so a hidden panel's inputs
  // still carry their values into the save. Documents joined the three when the
  // invoice needed a letterhead to print.
  const tabs = [...doc.querySelectorAll('.set-tab')];
  const labels = tabs.map((t) => t.textContent.trim());
  // Three tabs for a shop, plus the letterhead while no Admin account exists to
  // own it. Planning, the people, and one mail to all of them.
  ok(tabs.length === 4 && labels.join('|') === 'Planning|Team|Mail|Documents',
    'Settings is Planning, Team, Mail - and Documents until an Admin exists', labels.join(' / '));
  ok(tabs[0] && tabs[0].classList.contains('on'), 'Planning is the one open');
  const shown = () => [...window.document.querySelectorAll('[data-set-panel]')].filter((x) => !x.hidden);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'planning',
    'and only one panel is on screen', shown().map((x) => x.dataset.setPanel).join(','));
  ok(!!shown()[0].querySelector('[data-set="dur_des"]'), 'the planning numbers are in it');
  ok(!!shown()[0].querySelector('#holidayDate'), 'with the working-day calendar');

  tabs[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(140);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'team',
    'Team opens on its own panel', shown().map((x) => x.dataset.setPanel).join(','));
  ok(/5 people in 5 departments/.test(shown()[0].textContent), 'with the team in it');
  ok(!shown()[0].querySelector('[data-access-card]'), 'and no access control card in it, for an owner');
  ok(!!doc.querySelector('.me-card'), 'and the account card leads the page, above the tabs');

  [...window.document.querySelectorAll('.set-tab')][2]
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(140);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'mail',
    'Mail opens on its own panel', shown().map((x) => x.dataset.setPanel).join(','));
  // An owner sends the team one mail: subject and message. The server, the
  // senders and the outbox are the Admin login's, and are not on this tab.
  ok(/Mail everyone/.test(shown()[0].textContent) && !!shown()[0].querySelector('[data-bc2-subject]'),
    'with the one card that mails everybody');
  ok(!/WhatsApp, webhook/.test(shown()[0].textContent), 'and none of the mail server, which is the admin\'s');
  ok(window.eval('S.settingsTab') === 'mail', 'and the tab is remembered for the next repaint');
}

console.log('\nSettings: a settings power without the admin power is not an admin');
{
  const { window } = await buildPage(MANAGER, { settings: true, order: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;
  ok(!!doc.querySelector('[data-set="dur_des"]'), 'a manager may still edit the plan');
  ok(!/Backup & import/.test(view), 'but the backup card is not theirs');
  ok(!!doc.querySelector('.person-tile'), 'the team is still readable');
  ok(!doc.querySelector('[data-access-card]'), 'and Access control is still an admin-only screen');
}

console.log('\nAccess control: the Admin login holds it, an owner only by an admin\'s grant');
{
  const ADMIN = { sub: 'u9', name: 'Amit', role: 'admin', dept: 'Admin', email: 'amit@ars.test', active: 1 };
  const shop = { users: [...USERS, ADMIN] };

  // An owner: the card is not theirs, and nothing on the screen tells them to go
  // and make themselves a department.
  {
    const { window } = await buildPage({ ...OWNER, accessControl: false }, { users: true, settings: true, order: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    const doc = window.document;
    const view = doc.querySelector('#view').textContent;
    ok(!doc.querySelector('[data-access-card]'), 'an owner does not get the Access control card');
    ok(/edited by the Admin login/.test(view), 'only the line saying who edits it');
    ok(!/Access control is locked/.test(view), 'and no line telling them it is locked');
    ok(!/[Ss]uper [Aa]dmin/.test(view), 'and no hint about a Super Admin department anywhere on the page');
    ok(!!doc.querySelector('[data-set="dur_des"]'), 'the rest of the plan is still theirs to edit');
  }

  // The Admin login: the card, without being in any special department.
  {
    const { window } = await buildPage(ADMIN, { users: true, settings: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    const doc = window.document;
    const view = doc.querySelector('#view').textContent;
    ok(!!doc.querySelector('[data-access-card]'), 'the Admin login gets it, whatever their department');
    ok(/Backup & import/.test(view) && /WhatsApp, webhook/.test(view),
      'with the backup and the mail server, which are that login\'s own tools');
  }

  // The one way an owner may have it: the admin ticks Users for that person.
  {
    const { window } = await buildPage({ ...OWNER, accessControl: true }, { users: true, settings: true, order: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    const doc = window.document;
    ok(!!doc.querySelector('[data-access-card]'), 'and an owner an admin has ticked Users for gets it too');
  }
}

console.log('\nUsers & roles: the numbers first');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/users');
  // The tiles count up to their figure, so let them land before reading them.
  await wait(700);
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;
  const tiles = [...doc.querySelectorAll('.kpi')];
  ok(tiles.length >= 4, 'the page opens with KPI tiles', String(tiles.length));
  const byLabel = (t) => tiles.find((x) => new RegExp(t, 'i').test(x.querySelector('.k-label').textContent));
  ok(!!byLabel('Team members'), 'one for the team size');
  ok(byLabel('Team members').querySelector('.k-value').textContent.trim() === '4', 'showing everybody, enabled or not',
    byLabel('Team members').querySelector('.k-value').textContent);
  ok(/3 active/.test(byLabel('Team members').textContent), 'with the active count beside it');
  ok(!!byLabel('Waiting on you'), 'one for the requests waiting');
  ok(byLabel('Waiting on you').querySelector('.k-value').textContent.trim() === '1', 'counting them');
  ok(!!byLabel('Departments'), 'one for departments');
  ok(!!byLabel('Work email off'), 'and one for who switched mail off');
  ok(byLabel('Work email off').querySelector('.k-value').textContent.trim() === '1', 'counting the one who did');

  // The page still has everything it had.
  ok(/Who is carrying what/.test(view), 'the workload table is still there');
  ok(/Access requests/.test(view), 'requests are still there');
  ok(/Accounts/.test(view), 'and the account rows');
  ok(/Wants Manager · Sales/.test(view), 'with the waiting request named');
  ok(!!doc.querySelector('[data-act="add-user"]'), 'and Add user');
  ok(!!doc.querySelector('.me-mail, [data-user-role]') || !!doc.querySelector('[data-user-role]'), 'role dropdowns are intact');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
