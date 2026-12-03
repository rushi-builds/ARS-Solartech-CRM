/**
 * Work email, person by person - in one place.
 *
 * This used to be a card of its own on Users & roles, duplicating the roster in
 * Settings → Email & AI Dispatch. Two lists of the same switches meant two
 * places to look when somebody did not get their briefing, and the operator had
 * no way to know which one was lying. There is one list now, in the card that
 * owns the mail, and the directory keeps the count and the way in.
 *
 * The two switches that hold one mailbox are still both shown, because that was
 * the point of the old card:
 *
 *   · the person's own `mail_off` column - their choice. It is not a checkbox
 *     here: the server refuses to override it (409 mail_self_off), so they are
 *     named under the roster instead of offered a switch that cannot work.
 *   · the admin's `mailMute` list in settings - a real switch, and the one being
 *     flipped in the second half of this file.
 *
 * And the count has to come from the same data the rest of the app draws, not
 * from a reload: switching somebody back on repaints from the write's answer.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const users = [
  { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1, accessControl: true },
  { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1, mail_off: 1, mail_off_note: 'I read the dashboard', mail_off_at: '2026-11-26T09:00:00Z' },
  { sub: 'u3', name: 'Ketan Patil', role: 'manager', dept: 'Sales', email: 'ketan@ars.test', active: 1 },
  { sub: 'u4', name: 'Sana Shaikh', role: 'viewer', dept: 'Production', email: '', active: 1 },
  { sub: 'u5', name: 'Gone Person', role: 'editor', dept: 'Design', email: 'gone@ars.test', active: 0 },
  { sub: 'u6', name: 'Priya Nair', role: 'editor', dept: 'Design', email: 'priya@ars.test', active: 1 },
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

async function buildPage() {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});

  const state = {
    settings: {
      dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
      access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
      notify: {
        email: true, whatsapp: false, webhook: '', escalate: 2, digest: true, urgent: true,
        digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'alerts@ars.test',
        leadership: ['owner', 'admin'], mailMute: ['u3'],
      },
    },
    puts: [],
  };

  const base = {
    today: '2026-11-27', users, roster: [], orders: [], stages: [], dispatches: [],
    notifications: [], alerts: [], accessRequests: [], deptPeople: [],
    meta: { channels: { email: true }, depts: ['Management', 'Sales', 'Design', 'Production'] },
    dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
    workload: { rows: [], unassigned: 0 },
  };

  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) {
      return { ok: true, status: 200, json: async () => ({ ...base, settings: state.settings, me: users[0], capabilities: { users: true, settings: true } }) };
    }
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, changes: {} }) };
    }
    if (method === 'PUT' && url.includes('/api/settings')) {
      const body = JSON.parse(opts.body || '{}');
      state.puts.push(body);
      state.settings = { ...state.settings, notify: body.notify };
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '10', seq: 10, changes: { settings: true }, settings: state.settings }) };
    }
    if (method !== 'GET') return { ok: true, status: 200, json: async () => ({ ok: true, revision: '10' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, state };
}

const go = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
};
const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

const { window, state } = await buildPage();
await wait(200);

console.log('the directory keeps the count, and the way in');
{
  await go(window, '#/users');
  // The tiles count up to their figure, so let them land before reading them.
  await wait(700);
  const doc = window.document;
  const tiles = [...doc.querySelectorAll('.kpi')];
  const tile = tiles.find((t) => /Work email off/i.test(t.textContent));
  ok(!!tile, 'the Work email off tile is still there');
  ok(tile && tile.querySelector('.k-value').textContent.trim() === '2', 'it counts both people who are off',
    tile ? tile.querySelector('.k-value').textContent.trim() : '');
  const text = tile ? tile.textContent.replace(/\s+/g, ' ') : '';
  ok(/Ravi Kumar/.test(text) && /Ketan Patil/.test(text), 'and names them under the number', text.slice(0, 90));
  ok(!/everybody still gets mail/.test(text), 'no longer says everybody gets mail while two do not');

  // The card that used to live here is the point of this file: one list, not two.
  ok(!doc.querySelector('.mail-state-row') && !doc.querySelector('.mail-state-list'),
    'the duplicate Delivery card is gone from the directory');
  ok(!/Work email, person by person/.test(doc.querySelector('#view').innerHTML),
    'and its heading with it');
  const link = [...doc.querySelectorAll('#view a')].find((a) => /Mail settings/i.test(a.textContent));
  ok(!!link, 'a link to the one card is offered instead');
  ok(!!link && /#\/settings$/.test(link.getAttribute('href')), 'and it goes to Settings', link ? link.getAttribute('href') : 'missing');
}

console.log('\none list, and it is the card that owns the mail');
{
  await go(window, '#/settings');
  const doc = window.document;
  const boxes = () => [...doc.querySelectorAll('[data-mail-person]')];
  ok(boxes().length === 3, 'one switch per active person with an address (3)', String(boxes().length));
  ok(!doc.querySelector('[data-mail-person="u4"]'), 'somebody without an address has no switch');
  ok(!doc.querySelector('[data-mail-person="u5"]'), 'a disabled account has no switch');
  ok(!doc.querySelector('[data-mail-person="u2"]'), 'and neither does the person who switched themselves off');
  ok(boxes().some((b) => b.getAttribute('data-mail-person') === 'u6'), 'an ordinary colleague is listed');

  const selfBlock = doc.querySelector('.mail-selfoff');
  ok(!!selfBlock, 'their choice is stated, in its own block');
  ok(selfBlock && /Ravi Kumar/.test(selfBlock.textContent), 'by name');
  ok(selfBlock && /Off · they asked/.test(selfBlock.textContent), 'with whose decision it was');
  ok(selfBlock && /only they can switch it back on/i.test(selfBlock.textContent),
    'and the one fact an admin needs: it is not theirs to undo');
}

console.log('\nthe admin switch still works, and only touches its own list');
{
  const doc = window.document;
  const ketan = doc.querySelector('[data-mail-person="u3"]');
  ok(ketan && ketan.checked === false, 'the admin-muted person starts off, not pretending to be on');
  ok(!!ketan && !!ketan.closest('.mail-person').classList.contains('is-off'), 'and the row looks off');

  const badge = doc.querySelector('[data-mute-count]');
  ok(badge && /2 of 3 on/.test(badge.textContent), 'the badge counts who really gets mail', badge ? badge.textContent.trim() : 'missing');

  ketan.checked = true;
  ketan.dispatchEvent(new window.Event('change', { bubbles: true }));
  await wait(300);
  const sent = state.puts[state.puts.length - 1] || {};
  ok(JSON.stringify(sent.notify?.mailMute) === JSON.stringify([]),
    'switching back on writes the admin list without them', JSON.stringify(sent.notify?.mailMute));
  ok(Array.isArray(sent.notify?.leadership) && sent.notify.leadership.includes('admin'),
    'and leaves the visibility list exactly as stored', JSON.stringify(sent.notify?.leadership));

  const fresh = window.document.querySelector('[data-mail-person="u3"]');
  ok(fresh && fresh.checked === true, 'the row is on straight away, from the write itself');
  const badge2 = window.document.querySelector('[data-mute-count]');
  ok(badge2 && /3 of 3 on/.test(badge2.textContent), 'and the badge follows', badge2 ? badge2.textContent.trim() : 'missing');
}

console.log('\na department can still be switched in one go');
{
  const doc = window.document;
  const off = doc.querySelector('[data-act="mail-dept-none"][data-dept="Design"]');
  ok(!!off, 'Design has an All off button');
  if (off) click(window, off);
  const priya = window.document.querySelector('[data-mail-person="u6"]');
  ok(priya && priya.checked === false, 'Design goes off in one click');
  const badge = window.document.querySelector('[data-mute-count]');
  ok(badge && /2 of 3 on/.test(badge.textContent), 'and the badge recounts without a reload',
    badge ? badge.textContent.trim() : 'missing');
}

console.log('\nthere is exactly one roster in the app');
{
  ok(!/mail-state-row/.test(appJs), 'the directory card left no markup behind');
  ok(!/class="mail-state/.test(css), 'and no styles');
  const renders = appJs.match(/data-mail-person="\$\{/g) || [];
  ok(renders.length === 1, 'one template draws the switches', String(renders.length));
  ok(!/data-act="mail-mute"/.test(appJs) && !/data-act="mail-unmute"/.test(appJs),
    'and the old per-row buttons are not offered anywhere');
}

console.log(fails.length ? `\n${fails.length} check(s) failed` : `\nall ${n} checks passed`);
process.exit(fails.length ? 1 : 0);
