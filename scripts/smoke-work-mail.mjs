/**
 * Work email, person by person — on Users & roles.
 *
 * The tile used to say "0 · everybody still gets mail" and nothing else, and
 * the directory printed a "mail off" badge only on the people who were off. An
 * admin could not answer the two questions they actually ask:
 *
 *   · who is not getting mail, and is it because they asked or because an admin
 *     (me) switched them off?
 *   · how do I put it back on without hunting for the row in Settings?
 *
 * Two switches hold one mailbox — the person's own `mail_off` column and the
 * admin's `mailMute` list in the settings JSON — so this screen shows both and
 * never pretends they are one. The admin's switch is the only one offered as a
 * button; a person's own choice is theirs and the server refuses to override
 * it, which is what the 409 check in smoke-live-sync proves end to end.
 *
 * And the count has to come from the same data the rest of the app draws, not
 * from a reload: switching somebody back on repaints their row from the write's
 * own answer.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const users = [
  { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 },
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
    posts: [],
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
    if (method === 'POST' && /\/api\/users\/[^/]+\/mail$/.test(url)) {
      const sub = url.split('/api/users/')[1].split('/')[0];
      const body = JSON.parse(opts.body || '{}');
      const on = body.on !== false;
      state.posts.push({ sub, on });
      const mute = new Set(state.settings.notify.mailMute);
      if (on) mute.delete(sub); else mute.add(sub);
      state.settings = { ...state.settings, notify: { ...state.settings.notify, mailMute: [...mute] } };
      return {
        ok: true, status: 200,
        json: async () => ({ ok: true, changed: true, user: users.find((u) => u.sub === sub), settings: state.settings, revision: '10' }),
      };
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
await go(window, '#/users');
const doc = window.document;
const view = () => doc.querySelector('#view');
const rows = () => [...doc.querySelectorAll('.mail-state-row')];
const rowFor = (name) => rows().find((r) => new RegExp(name).test(r.textContent));

console.log('the tile names the people, not just the number');
{
  const tiles = [...doc.querySelectorAll('.kpi')];
  const tile = tiles.find((t) => /Work email off/i.test(t.textContent));
  ok(!!tile, 'the Work email off tile is still there');
  ok(tile && tile.querySelector('.k-value').textContent.trim() === '2', 'it counts both people who are off',
    tile ? tile.querySelector('.k-value').textContent.trim() : '');
  const sub = tile ? tile.querySelector('.k-sub, .k-label + *, .sub-line') : null;
  const text = tile ? tile.textContent.replace(/\s+/g, ' ') : '';
  ok(/Ravi Kumar/.test(text) && /Ketan Patil/.test(text), 'and names them under the number', text.slice(0, 90));
  ok(!/everybody still gets mail/.test(text), 'no longer says everybody gets mail while two do not');
  void sub;
}

console.log('\none line per account, with whose decision it was');
{
  ok(rows().length === users.length, 'every account has a line', String(rows().length));
  const ravi = rowFor('Ravi Kumar');
  ok(/Off · they asked/.test(ravi.textContent), 'a person who switched themselves off says so');
  ok(/I read the dashboard/.test(ravi.textContent), 'their reason is quoted');
  ok(/26 Nov 26/.test(ravi.textContent), 'with the day they did it');
  ok(!ravi.querySelector('[data-act^="mail-"]'), 'and no button — it is their switch, not ours');

  const ketan = rowFor('Ketan Patil');
  ok(/Off · an admin/.test(ketan.textContent), 'the admin mute is named as an admin mute');
  ok(/Switched off in Settings/.test(ketan.textContent), 'and says where it happened');
  const back = ketan.querySelector('[data-act="mail-unmute"]');
  ok(!!back, 'with the one button that changes it');

  ok(/On/.test(rowFor('Amol Sonar').textContent), 'an ordinary account reads On');
  ok(!!rowFor('Amol Sonar').querySelector('[data-act="mail-mute"]'), 'and can be switched off from here');
  ok(/No address/.test(rowFor('Sana Shaikh').textContent), 'somebody without an address is not called "on"');
  ok(!rowFor('Sana Shaikh').querySelector('[data-act^="mail-"]'), 'and cannot be toggled into nothing');
  ok(/Account disabled/.test(rowFor('Gone Person').textContent), 'a disabled account says disabled');
  const badge = [...doc.querySelectorAll('.card-head .badge')].find((b) => /of \d+ on/.test(b.textContent));
  ok(badge && badge.textContent.trim() === '2 of 6 on', 'the card counts who really gets mail', badge ? badge.textContent.trim() : 'missing');
}

console.log('\nswitching back on repaints from the answer, not a reload');
{
  const ketan = rowFor('Ketan Patil');
  click(window, ketan.querySelector('[data-act="mail-unmute"]'));
  await wait(300);
  const sent = state.posts.find((p) => p.sub === 'u3');
  ok(!!sent && sent.on === true, 'the click asks the server to put it back on', JSON.stringify(sent));
  ok(/On/.test(rowFor('Ketan Patil').textContent), 'and the row says On straight away');
  ok(!rowFor('Ketan Patil').querySelector('[data-act="mail-unmute"]'), 'the button is gone, because the work is done');
  const tiles = [...doc.querySelectorAll('.kpi')];
  const tile = tiles.find((t) => /Work email off/i.test(t.textContent));
  ok(tile.querySelector('.k-value').textContent.trim() === '1', 'the number follows', tile.querySelector('.k-value').textContent.trim());
  ok(/Ravi Kumar/.test(tile.textContent) && !/Ketan Patil/.test(tile.textContent), 'and so does the name beside it');
}

console.log('\nthe other direction works from the same line');
{
  const amol = rowFor('Amol Sonar');
  click(window, amol.querySelector('[data-act="mail-mute"]'));
  await wait(300);
  const sent = state.posts.find((p) => p.sub === 'u1');
  ok(!!sent && sent.on === false, 'turning somebody off sends on:false', JSON.stringify(sent));
  ok(/Off · an admin/.test(rowFor('Amol Sonar').textContent), 'and the row reads as an admin mute');
}

console.log('\nwhat the card promises is what the server does');
{
  const worker = readFileSync('src/worker.ts', 'utf8');
  ok(/app\.post\('\/api\/users\/:sub\/mail'/.test(worker), 'there is an endpoint for it');
  ok(/app\.post\('\/api\/users\/:sub\/mail', async \(c\) => \{\s*const denied = guard\(c, 'users'\)/.test(worker),
    'and it needs the Users power, not just Settings');
  ok(/if \(on && target\.mail_off\) \{/.test(worker), 'a person\'s own switch is not overridden');
  ok(/error: 'mail_self_off'/.test(worker), 'that case says why instead of silently doing nothing');
  ok(/async function muteInSettings\(db: D1Database, sub: string, by: string\)/.test(worker), 'muting writes the admin list');
  ok(/notify: \{ \.\.\.s\.notify, mailMute: \[\.\.\.list, String\(sub\)\]/.test(worker), 'and only that list');
  ok(/mail-resumed' : 'mail-muted'/.test(worker), 'both directions are written to the audit trail');
  ok(/settings: await getSettings\(c\.env\.DB\)/.test(worker), 'the answer carries the saved settings, so no reload is needed');
}

console.log('\nand it is styled like the rest of the page');
for (const sel of ['.mail-state-list', '.mail-state-row', '.mail-state-main']) {
  ok(css.includes(sel), sel + ' has a rule');
}
// The row tint is a plain rgba, not color-mix(): older Safari (which this app
// still gets opened in) has no color-mix, and the row would simply lose it.
ok(/\.mail-state-row\.is-off \{ background: rgba\(/.test(css), 'the off row tints with rgba, not color-mix()');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
