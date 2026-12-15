#!/usr/bin/env node
/**
 * Who sees which screen.
 *
 * The shop's complaint was not about a button, it was about a menu: an owner was
 * being shown Activity and Sessions while the admin was working, and there was
 * no box anywhere to take them away. Deciding what somebody may *do* and what
 * they may *see* are two different questions, and the second one now has its own
 * set of ticks - grouped the way the sidebar groups them.
 *
 * What this file proves:
 *   · the two groups exist, with the pages the sidebar actually has;
 *   · Administration starts with the admin, and a fresh workspace's owner does
 *     not quietly get Activity or Sessions;
 *   · the admin cannot tick its own Administration screens away;
 *   · an upgrade adds the ticks to what each role already saw, so a deploy does
 *     not take a screen off anybody's sidebar by itself;
 *   · the sidebar is drawn from those ticks, and a screen that was not given is
 *     turned away before it is drawn.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const plan = await build({
  stdin: {
    contents: `export { DEFAULT_ACCESS, PAGE_ACTIONS, WORK_PAGES, ADMIN_PAGES, ACCESS_VERSION, withAccessVersion } from '${process.cwd().replace(/\\/g, '/')}/src/plan.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const mod = await import('data:text/javascript;base64,' + Buffer.from(plan.outputFiles[0].text).toString('base64'));
const { DEFAULT_ACCESS, PAGE_ACTIONS, WORK_PAGES, ADMIN_PAGES, ACCESS_VERSION, withAccessVersion } = mod;

console.log('\nthe screens are their own ticks, grouped like the menu');
{
  ok(Array.isArray(PAGE_ACTIONS) && PAGE_ACTIONS.length === 18, 'eighteen screens', String(PAGE_ACTIONS.length));
  ok(WORK_PAGES.length === 14 && ADMIN_PAGES.length === 4, 'fourteen work pages and four under Administration',
    `${WORK_PAGES.length} + ${ADMIN_PAGES.length}`);
  // One desk per floor, beside the Design desk they were modelled on.
  for (const page of ['page_purchase', 'page_production', 'page_qc', 'page_dispatchdesk']) {
    ok(WORK_PAGES.includes(page), `${page} is a work page`);
  }
  for (const page of ['page_dashboard', 'page_orders', 'page_activity', 'page_sessions']) {
    ok(PAGE_ACTIONS.includes(page), `${page} is one of them`);
  }
  // A page tick must never be mistaken for a work permission: `guardWrite` asks
  // this list, and "may open Dashboard" is not "may write into the order book".
  const planSrc = readFileSync('src/plan.ts', 'utf8');
  const actions = planSrc.slice(planSrc.indexOf('export const ACCESS_ACTIONS'), planSrc.indexOf('export type AccessAction'));
  ok(!/page_/.test(actions), 'and none of them sits in the action list');
}

console.log('\nAdministration starts with the admin');
{
  ok(DEFAULT_ACCESS.admin.filter((k) => k.startsWith('page_')).length === PAGE_ACTIONS.length,
    'the admin holds every screen');
  const ownerPages = DEFAULT_ACCESS.owner.filter((k) => k.startsWith('page_'));
  ok(ownerPages.includes('page_dashboard') && ownerPages.includes('page_settings'),
    'an owner holds the work pages and Settings', ownerPages.join(', '));
  ok(!ownerPages.includes('page_users'), 'and not the roster: the owner is the owner, not a second admin');
  // The backup route is gated on this one, so the owner holds it - and nothing
  // else from Administration moved with it.
  ok(ownerPages.includes('page_activity'), 'the activity trail, because a backup is gated on it');
  ok(!ownerPages.includes('page_sessions'), 'nor the signed-in devices');
  const ownerOnly = ownerPages.filter((k) => !WORK_PAGES.includes(k) && k !== 'page_settings');
  ok(ownerOnly.every((k) => k === 'page_activity'),
    'nothing from Administration beyond Settings and the backup tick', ownerOnly.join(', '));
  ok(!DEFAULT_ACCESS.manager.filter((k) => k.startsWith('page_')).includes('page_activity'),
    'and a manager does not either');
  ok(DEFAULT_ACCESS.viewer.filter((k) => k === 'page_settings').length === 1,
    'everyone keeps Settings: that is where the account and the password live');
}

console.log('\nthe upgrade adds the ticks instead of taking screens away');
{
  ok(ACCESS_VERSION === 13, 'the matrix rules are on version 13 (independent quotations)', String(ACCESS_VERSION));
  const old = withAccessVersion({
    access: { owner: ['order', 'page_users'], admin: ['order'], manager: ['order'], editor: ['order', 'des'], viewer: [] },
    accessVersion: 2,
  });
  ok(old.accessVersion === ACCESS_VERSION, 'a stored v2 row comes back current', String(old.accessVersion));
  ok(old.access.owner.includes('order') && old.access.editor.includes('des'),
    'and keeps every tick the shop had put there itself');
  ok(old.access.owner.includes('page_dashboard') && old.access.owner.includes('page_settings'),
    'gaining the screens it was already seeing');
  ok(!old.access.owner.includes('page_activity'),
    'and not the ones Administration keeps for the admin');
  ok(!old.access.owner.includes('page_users'),
    'and the roster is taken back from the owner\'s role, which v3 had left there');
  ok(old.access.manager.includes('page_dashboard'), 'a manager keeps the work pages it had');
  const again = withAccessVersion(old);
  ok(again.access.owner.filter((k) => k === 'page_dashboard').length === 1,
    'running it twice does not tick anything twice');
  // A role the shop invented gets the worker screens, not the backend ones.
  const custom = withAccessVersion({ access: { 'store keeper': ['des'] }, accessVersion: 2 });
  ok(custom.access['store keeper'].includes('page_orders') &&
    !custom.access['store keeper'].includes('page_activity'),
    'a custom role gets the work pages and nothing from Administration');

  for (const version of [2, 6, 8, 11, 12]) {
    const migrated = withAccessVersion({ accessVersion: version,
      access: { editor: ['page_orders', 'order'] },
      accessDept: { Design: ['page_orders', 'order'] },
      accessPeople: { person: ['page_orders', 'order'] },
      accessGrants: { person: { Production: ['page_orders', 'order'], Dispatch: ['page_dashboard'] } },
    });
    for (const list of [migrated.access.editor, migrated.accessDept.Design,
      migrated.accessPeople.person, migrated.accessGrants.person.Production]) {
      ok(list.includes('page_quotations') && list.includes('quote_read') && list.includes('quote_write'),
        `v${version} carries quote access into each explicit list`);
    }
    ok(!migrated.accessGrants.person.Dispatch.includes('page_quotations'),
      `v${version} does not give quotations to an unrelated floor`);
    const changed = {...migrated, accessPeople: {...migrated.accessPeople, person: ['page_orders', 'order']}};
    ok(!withAccessVersion(changed).accessPeople.person.includes('page_quotations'),
      `v${version} upgrade never restores a later untick`);
  }

  // v6 -> v7: the Design desk. It follows Orders rather than being handed to
  // everybody, and a list that was written without Orders - a floor kept to the
  // dispatch log, or one person shown only Customers - stays as narrow as it was.
  const v6 = withAccessVersion({
    access: { owner: ['page_orders', 'page_settings'], viewer: ['page_customers'] },
    accessDept: { Design: ['page_orders', 'des'], Dispatch: ['page_dispatch'] },
    accessPeople: { u1: ['page_orders'], u2: ['page_reports'] },
    accessVersion: 6,
  });
  ok(v6.access.owner.includes('page_design'), 'a role that could open Orders gains the Design desk');
  ok(!v6.access.viewer.includes('page_design'), 'a role without Orders is left exactly as narrow as it was');
  ok(v6.accessDept.Design.includes('page_design'), 'a department rule that had Orders gains it too');
  ok(!v6.accessDept.Dispatch.includes('page_design'), 'a department rule without Orders does not');
  ok(v6.accessPeople.u1.includes('page_design') && !v6.accessPeople.u2.includes('page_design'),
    'and a person\'s own list follows the same rule');
  const before = { accessDept: { Design: ['page_orders'] }, accessPeople: { u1: ['page_orders'] } };
  const untouched = withAccessVersion({ ...before, accessVersion: 6 });
  ok(untouched.accessDept !== before.accessDept && before.accessDept.Design.length === 1 &&
    before.accessPeople.u1.length === 1,
    'the upgrade writes new maps instead of editing the stored row in place');
}

console.log('\nthe sidebar is the list of ticks, and nothing else');
{
  const ADMIN_ROW = { sub: 'u2', name: 'Rita Admin', role: 'admin', dept: 'Management', email: 'r@ars.test', active: 1 };
  const boot = (caps, hash = '#/dashboard', users = null, role = 'owner') => {
    const dom = new JSDOM(html, { url: 'https://crm.test/' + hash, runScripts: 'dangerously', pretendToBeVisual: true });
    const { window } = dom;
    window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
    window.open = () => ({});
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
    const me = { sub: 'u1', name: 'Amol Sonar', role, dept: 'Management', email: 'a@ars.test', active: 1 };
    const snapshot = {
      me, today: '2026-12-03', revision: '1', seq: 1,
      settings: {
        dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
        access: {}, accessPeople: {}, accessDept: {}, accessCustom: [], accessVersion: 3,
        notify: { email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
          tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'A', fromEmail: '', alertFromEmail: '',
          replyTo: '', testRecipient: '', mailLimit: 3, digestDays: [false, false, false, false, false, false, false] },
      },
      users: users || [me], orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
      dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
      accessRequests: [], deptPeople: [], stakeholders: [], workload: { rows: [], unassigned: 0 },
      escalations: [], activity: [], tags: [], unreadAlerts: 0,
      meta: { stages: [], depts: ['Management'], roles: ['owner', 'admin'], channels: {} },
      capabilities: caps,
    };
    window.fetch = async (p) => {
      const u = String(p);
      if (u.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(snapshot)) };
      if (u.includes('/api/activity')) return { ok: false, status: 403, json: async () => ({ error: 'forbidden' }) };
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '2', seq: 2, changes: {}, expanded: {} }) };
    };
    const sc = window.document.createElement('script');
    sc.textContent = appJs;
    window.document.body.appendChild(sc);
    return window;
  };
  const links = (w) => [...w.document.querySelectorAll('#nav a')]
    .filter((a) => !a.hasAttribute('hidden')).map((a) => a.getAttribute('href'));

  const ownerCaps = { settings: true, conn: true, users: true, order: true };
  for (const p of WORK_PAGES) ownerCaps[p] = true;
  ownerCaps.page_settings = true;
  ownerCaps.page_users = false;
  ownerCaps.page_activity = false;
  ownerCaps.page_sessions = false;

  const w = boot(ownerCaps);
  await wait(400);
  const shown = links(w);
  ok(shown.includes('#/orders') && shown.includes('#/settings'), 'an owner sees the work and Settings', shown.join(' '));
  ok(!shown.includes('#/users'), 'and not Users & roles');
  ok(!shown.includes('#/activity'), 'nor Activity');
  ok(!shown.includes('#/activity'), 'and no Activity link');
  ok(!shown.includes('#/sessions'), 'and no Sessions link');

  // The same account, given the two screens by the admin.
  const granted = { ...ownerCaps, page_activity: true, page_sessions: true };
  const w2 = boot(granted);
  await wait(400);
  const shown2 = links(w2);
  ok(shown2.includes('#/activity') && shown2.includes('#/sessions'),
    'ticking them puts both back on the sidebar', shown2.join(' '));

  // Settings is a profile card and four subjects. The letterhead, the mail
  // server and the matrix are the Admin login's, and a shop that has an Admin is
  // the case that counts.
  const ownerRow = { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'a@ars.test', active: 1 };
  const tiles = (w) => [...w.document.querySelectorAll('.set-tab')].map((b) => b.dataset.tab);
  const wS = boot(ownerCaps, '#/settings', [ownerRow, ADMIN_ROW]);
  await wait(500);
  const ownerTabs = tiles(wS);
  ok(ownerTabs.join(' ') === 'planning mail team activity connections',
    'an owner\'s Settings is Planning, Mail, Team, Activity, then Connections last', ownerTabs.join(' '));
  const ownerSettingsHtml = wS.document.querySelector('#view').innerHTML;
  ok(!!wS.document.querySelector('[data-set="cap"]') && /Step timings/.test(ownerSettingsHtml),
    'Planning opens on the numbers, one table');
  ok(/Message everyone/.test(ownerSettingsHtml) && !!wS.document.querySelector('[data-bc2-subject]'),
    'Mail keeps the one card that mails everybody');
  ok(!wS.document.querySelector('[data-notify="email"]'), 'and the mail server is not drawn for them');
  ok(!wS.document.querySelector('[data-access-card]'), 'nor Access control');
  ok(!wS.document.querySelector('[data-set-panel="documents"]'), 'nor the letterhead');
  ok(/change-my-password/.test(ownerSettingsHtml), 'the owner can still change their own password');
  // The profile card is the top of the page now: it is what the page is about.
  const me = wS.document.querySelector('.set-me');
  ok(!!me && !!me.querySelector('.me-actions'), 'the profile card leads the page, with its three buttons');
  ok(!!me && /Amol Sonar/.test(me.textContent), 'and it names the account it belongs to');
  const freq = [...wS.document.querySelectorAll('[data-mail-choice]')].map((x) => x.dataset.mailChoice);
  ok(freq.join('|') === 'digest|all|off', 'and mail arrives under three real answers', freq.join(' / '));
  ok(!!wS.document.querySelector('.mm-opts .mm-opt.on'), 'one of them drawn as the one in force');

  // A manager holds no roster tick either, so the back office stays shut.
  // A manager holds Settings but not Connections: the two are separate ticks, and
  // this is the fixture that proves the tab bar reads them separately.
  const managerCaps = { settings: true, conn: false, order: true, users: false, page_settings: true, page_dashboard: true, page_users: false };
  const wm = boot(managerCaps, '#/settings', [ownerRow, ADMIN_ROW]);
  await wait(400);
  const managerTabs = tiles(wm);
  ok(managerTabs.join(' ') === 'planning mail team activity', 'a manager gets the four and no Connections tab, because the ticks are separate', managerTabs.join(' '));
  ok(!wm.document.querySelector('[data-access-card]'), 'and no Access control card');

  // The admin keeps the workspace tools.
  const adminCaps = { settings: true, conn: true, users: true, page_settings: true, page_users: true, page_dashboard: true };
  const wa = boot(adminCaps, '#/settings', [ownerRow, ADMIN_ROW], 'admin');
  await wait(400);
  const adminTabs = tiles(wa);
  ok(adminTabs.join(' ') === 'planning mail team activity access documents data connections',
    'the admin keeps Access, the letterhead and the data', adminTabs.join(' '));

  // A fresh workspace has no Admin yet, and then the owner must be able to
  // finish the setup - letterhead, mail server - or nothing could ever be set.
  const wFresh = boot(ownerCaps, '#/settings');
  await wait(400);
  const freshTabs = tiles(wFresh);
  ok(freshTabs.join(' ') === 'planning mail team activity documents connections',
    'with no Admin account yet, the owner can still finish the setup', freshTabs.join(' '));

  // A hand-typed address is turned away before the screen is drawn.
  const w3 = boot(ownerCaps, '#/activity');
  await wait(500);
  ok(!/activity/i.test(w3.document.querySelector('#pageTitle').textContent || ''),
    'a typed #/activity lands somewhere else', w3.document.querySelector('#pageTitle').textContent);

  // A tab that has never heard of page ticks must not lock itself out.
  const w4 = boot({ settings: true, order: true });
  await wait(400);
  ok(links(w4).includes('#/orders'), 'a Worker that sends no page ticks hides nothing');
}

console.log('\nthe card shows both groups, and every page is a box');
{
  // The pages the card draws, in the card's own fallback table: the Worker sends
  // the same list, so the tabs and the permissions cannot come apart.
  const card = appJs.slice(appJs.indexOf('const ACCESS_PAGE_FALLBACK'), appJs.indexOf('const WORKSPACE_PAGE'));
  for (const label of ['Dashboard', 'Orders', 'Dispatch log', 'Reports', 'Customers', 'Capacity plan', 'Analytics']) {
    ok(card.includes(`'${label}'`), `${label} is a tab`);
  }
  ok(/label: 'Users & roles', group: 'Administration'/.test(card), 'Users & roles sits under Administration');
  ok(/label: 'Activity', group: 'Administration'/.test(card) && /label: 'Sessions & devices', group: 'Administration'/.test(card),
    'with Activity and Sessions & devices');
  const markup = appJs.slice(appJs.indexOf('const rail ='), appJs.indexOf('const rail =') + 1400);
  ok(/acc-group">Work</.test(markup) && /Administration/.test(markup), 'the rail draws both headings');
  ok(/function accessKeys\(\)[\s\S]{0,300}flatMap\(pagePoints\)/.test(appJs),
    'and saving keeps a page tick, from the same catalogue the rail is drawn from');
  ok(/function pagePoints\(p\)[\s\S]{0,400}page_workspace/.test(appJs),
    'Workspace has no door: it is where invented accesses live, not a screen');
  ok(/data-act="access-page"/.test(appJs) && !/data-act="access-level"/.test(appJs),
    'a page is a door, and the panel answers in points, never in a word');
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
