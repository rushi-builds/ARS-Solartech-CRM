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
  meta: {
    channels: { email: true },
    depts: ['Sales', 'Design', 'Production', 'Purchase', 'Dispatch'],
    stages: [
      { key: 'des', label: 'Design & BOM', dept: 'Design' },
      { key: 'apr', label: 'Drawing approval', dept: 'Design' },
      { key: 'mat', label: 'Material procurement', dept: 'Purchase' },
      { key: 'ps', label: 'Production start', dept: 'Production' },
      { key: 'pf', label: 'Production finish', dept: 'Production' },
      { key: 'qc', label: 'QC inspection', dept: 'Production' },
      { key: 'dsp', label: 'Packing & dispatch', dept: 'Dispatch' },
    ],
  },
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

console.log('Settings: the team is a directory, read by department');
{
  // `conn` is what puts Connections at the end of the tab bar; without it the
  // tab is correctly absent, and the other assertions here are about the rest.
  const { window } = await buildPage(OWNER, { users: true, settings: true, conn: true, order: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;

  // Five humans: four accounts (one switched off, still a person) and one store
  // contact who never signs in.
  ok(/5 people in 5 departments/.test(view), 'the count is in the line under the heading',
    (view.match(/\d+ people in [^·]*/) || [''])[0].trim());
  ok(/3 with an account, 1 contact/.test(view), 'and it says how many can sign in',
    (view.match(/\d+ with an account[^.]*/) || [''])[0]);
  const tiles = doc.querySelectorAll('.person-tile');
  ok(tiles.length === 5, 'one tile per person, accounts and contacts', String(tiles.length));
  const ravi = [...tiles].find((t) => /Ravi Kumar/.test(t.textContent));
  ok(!!ravi, 'a person is named on their tile');
  ok(ravi && /Editor/.test(ravi.textContent), 'with their role',
    ravi ? ravi.textContent.trim().replace(/\s+/g, ' ') : '');
  // Filed once, on the floor they sit on - the block names the floor, and a
  // second department rides on the card as a chip.
  ok(ravi && ravi.closest('.team-block').dataset.teamDept === 'Sales', 'filed under the floor they sit on');
  {
    const w2 = await buildPage(OWNER, { users: true, settings: true, order: true });
    await wait(150);
    await go(w2.window, '#/settings');
    w2.window.eval("S.d.users = S.d.users.map((u) => u.sub === 'u3' ? { ...u, depts: '[\"Sales\",\"Dispatch\"]' } : u); render();");
    await wait(200);
    const t2 = [...w2.window.document.querySelectorAll('.person-tile')].find((t) => /Ravi Kumar/.test(t.textContent));
    ok(!!t2 && t2.querySelectorAll('.dept-chip').length === 1, 'and a second department is one chip, not a second tile',
      String(t2 ? t2.querySelectorAll('.dept-chip').length : 0));
    ok(w2.window.document.querySelectorAll('.person-tile').length === 5,
      'so the directory still has one card per person');
  }
  ok(ravi && !!ravi.querySelector('.person-tile-eye svg'), 'and an eye that opens their card');
  ok(ravi && ravi.getAttribute('data-act') === 'view-person', 'the tile itself is the door');
  ok(!!doc.querySelector('.person-tile .avatar'), 'each tile carries a face');
  const contact = [...tiles].find((t) => /Nitin/.test(t.textContent));
  ok(contact && /Contact/.test(contact.textContent), 'a person without a login is marked as a contact');
  const off = [...tiles].find((t) => /Sana/.test(t.textContent));
  ok(off && off.classList.contains('is-off'), 'and a switched-off account is drawn as one');

  // Grouped by department: "who is in Sales?" is the question this page answers.
  const blocks = [...doc.querySelectorAll('.team-block')];
  ok(blocks.length === 5, 'one block per department that has people', String(blocks.length));
  const sales = blocks.find((b) => b.dataset.teamDept === 'Sales');
  ok(!!sales, 'the Sales block exists');
  ok(sales && /1/.test((sales.querySelector('.team-dept span') || {}).textContent || ''),
    'with its own count beside the name');
  ok(sales && [...sales.querySelectorAll('.person-tile')].some((t) => /Ravi Kumar/.test(t.textContent)),
    'and Ravi under it, not under another department');
  const design = blocks.find((b) => b.dataset.teamDept === 'Design');
  ok(design && [...design.querySelectorAll('.person-tile')].some((t) => /Meera/.test(t.textContent)),
    'Design has its own block, with Meera in it');
  ok(!doc.querySelector('.dept-chip'), 'no chip row repeating the same counts');

  // An empty department is a fact about the shop, named once.
  ok(/Dispatchnobody yet|Dispatch\s*nobody yet/.test(doc.querySelector('.team-empty').textContent.replace(/\s+/g, ' ').replace(/nobody/, ' nobody')),
    'a department with nobody is named once, not drawn as an empty box');
  ok(!!doc.querySelector('.team-empty [data-act="add-user"]'), 'with the one way to fix it beside it');

  // The rules that keep the page honest.
  ok(!doc.querySelector('[data-access-card]'), 'an owner without the grant gets no Access control card');
  ok(!/Admin holds this|ask an admin|edited by the Admin login/i.test(view), 'and no sentence explaining the lock');
  ok(!!doc.querySelector('.me-card'), 'the profile card leads the page, above the tabs');

  const tabs = [...doc.querySelectorAll('.set-tab')];
  const labels = tabs.map((t) => t.textContent.trim());
  // The four subjects in the order a shop uses them, then Documents while no
  // Admin exists to own it, then Connections - last, behind its own tick.
  ok(labels.join('|') === 'Planning|Mail|Team|Activity|Documents|Connections',
    'Settings is four subjects, Documents, and Connections last', labels.join(' / '));
  const shown = () => [...doc.querySelectorAll('[data-set-panel]')].filter((x) => !x.hidden);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'planning', 'Planning is the one open');
  ok(!!shown()[0].querySelector('[data-set="dur_des"]'), 'the planning numbers are in it');
  ok(!!shown()[0].querySelector('#holidayDate'), 'with the working week and holidays');

  tabs[2].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(140);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'team', 'Team opens on its own panel',
    shown().map((x) => x.dataset.setPanel).join(','));
  ok(/5 people in 5 departments/.test(shown()[0].textContent), 'with the team in it');
  ok(!shown()[0].querySelector('[data-access-card]'), 'and no access card inside it');

  tabs[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(140);
  ok(shown().length === 1 && shown()[0].dataset.setPanel === 'mail', 'Mail opens on its own panel',
    shown().map((x) => x.dataset.setPanel).join(','));
  ok(!!shown()[0].querySelector('.mm-opts'), 'with my own mail choice first');
  ok(!!shown()[0].querySelector('[data-bc2-subject]'), 'and one mail to everybody, folded under Administration');
  const door = shown()[0].querySelector('details.set-door');
  ok(!!door && !door.open, 'the door is closed until somebody opens it');
  ok(window.eval('S.settingsTab') === 'mail', 'and the tab is remembered for the next repaint');
}

console.log('\nSettings: a settings power is not the plumbing');
{
  const ADMIN = { sub: 'u9', name: 'Amit', role: 'admin', dept: 'Admin', email: 'amit@ars.test', active: 1 };
  const { window } = await buildPage(MANAGER, { settings: true, order: true }, { users: [...USERS, ADMIN] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;
  ok(!!doc.querySelector('[data-set="dur_des"]') && !doc.querySelector('[data-set="dur_des"]').disabled,
    'a manager may still edit the plan');
  ok(!view.includes('Backup & import') || !doc.querySelector('[data-set-panel="data"]'), 'but not the backup');
  ok(!!doc.querySelector('.person-tile'), 'the team is still readable');
  ok(!doc.querySelector('[data-notify="email"]'), 'and the mail server is not drawn, because the Worker would refuse it');
  ok(!doc.querySelector('[data-access-card]'), 'Access control stays an admin screen');
  const esc = doc.querySelector('[data-notify="escalate"]');
  ok(!!esc && esc.disabled, 'the escalation day is drawn, and locked');
}

console.log('\nAccess control: the Admin login holds it, an owner only by a grant');
{
  const ADMIN = { sub: 'u9', name: 'Amit', role: 'admin', dept: 'Admin', email: 'amit@ars.test', active: 1 };
  const shop = { users: [...USERS, ADMIN] };

  {
    const { window } = await buildPage({ ...OWNER, accessControl: false }, { users: true, settings: true, order: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    const doc = window.document;
    ok(!doc.querySelector('[data-access-card]'), 'an owner does not get the Access control card');
    ok(!!doc.querySelector('[data-set="dur_des"]') && !doc.querySelector('[data-set="dur_des"]').disabled,
      'the plan is still theirs to edit');
    ok(!/Access control is locked/.test(doc.querySelector('#view').textContent), 'and no line telling them it is locked');
  }

  {
    const { window } = await buildPage(ADMIN, { users: true, settings: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    const doc = window.document;
    ok(!!doc.querySelector('[data-access-card]'), 'the Admin login gets it, whatever their department');
    ok(!!doc.querySelector('[data-set-panel="data"]'), 'with the Data tab, which is that login\'s own tool');
    ok(!!doc.querySelector('[data-notify="email"]'), 'and the mail server, inside Administration');
  }

  {
    const { window } = await buildPage({ ...OWNER, accessControl: true }, { users: true, settings: true, order: true }, shop);
    await wait(150);
    await go(window, '#/settings');
    ok(!!window.document.querySelector('[data-access-card]'), 'an owner an admin ticked Users for gets it too');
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
