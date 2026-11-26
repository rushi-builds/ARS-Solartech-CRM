/**
 * The palette, on the account instead of in one browser.
 *
 * The app has always opened light and let a person pick dark — but the choice
 * lived in `localStorage`, so the same person on the plant's other laptop got
 * light again, and nobody could tell whether the switch had worked or the page
 * had simply been reloaded on another machine.
 *
 * Now the account carries it: `theme` travels with the person's own row, and
 * every signed-in screen applies it. This runs the real page and reads the
 * request that leaves the browser:
 *
 *   · a stored dark account opens dark, with the moon on the button;
 *   · a stored light account opens light, with the sun;
 *   · the two-button control on the account card switches and saves;
 *   · the top-bar button switches and saves the same way — two controls, one
 *     stored value, so they cannot drift apart.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2,
    digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in',
    replyTo: '', leadership: [], mailMute: [],
  },
};

const base = {
  today: '2026-11-22', settings, users: [], roster: [],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  meta: { channels: { email: true }, depts: [] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  accessRequests: [], deptPeople: [], workload: { rows: [], unassigned: 0 },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

async function buildPage(me, storedTheme) {
  const sent = [];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  if (storedTheme) window.localStorage.setItem('ars-theme', storedTheme);
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => ({ ...base, me, users: [me], capabilities: {} }) };
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-11-22', changes: {} }) };
    }
    if (method !== 'GET') {
      const body = opts.body ? JSON.parse(opts.body) : null;
      sent.push({ method, url, body });
      if (url.includes('/api/me')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, user: { ...me, ...(body && body.theme !== undefined ? { theme: body.theme } : {}) }, revision: '10' }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: '10' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, sent };
}

const go = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
};

const USER = { sub: 'u2', name: 'Ravi', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1 };

console.log('an account that chose dark opens dark, on any machine');
{
  const { window } = await buildPage({ ...USER, theme: 'dark' });
  await wait(200);
  const root = window.document.documentElement;
  ok(root.getAttribute('data-theme') === 'dark', 'the palette is dark', String(root.getAttribute('data-theme')));
  ok(window.document.querySelector('#themeBtn').dataset.glyph === 'moon', 'the button offers the way back to light');
  ok(window.localStorage.getItem('ars-theme') === 'dark', 'and this browser remembers it for the next cold start');
}

console.log('\nan account that never chose opens light');
{
  const { window } = await buildPage({ ...USER });
  await wait(200);
  ok(window.document.documentElement.getAttribute('data-theme') === 'light', 'the palette is light');
  ok(window.document.querySelector('#themeBtn').dataset.glyph === 'sun', 'the button offers dark');
}

console.log('\nthe account card has the switch, and it saves');
{
  const { window, sent } = await buildPage({ ...USER, theme: 'light' });
  await wait(200);
  await go(window, '#/settings');
  const doc = window.document;
  const row = doc.querySelector('.me-theme');
  ok(!!row, 'the account card carries a theme row');
  const light = doc.querySelector('[data-act="set-theme"][data-theme="light"]');
  const dark = doc.querySelector('[data-act="set-theme"][data-theme="dark"]');
  ok(!!light && !!dark, 'with Light and Dark');
  ok(light.classList.contains('on'), 'and the current one marked');
  ok(!dark.classList.contains('on'), 'the other not');

  dark.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  ok(doc.documentElement.getAttribute('data-theme') === 'dark', 'pressing Dark changes the page at once');
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.theme === 'dark', 'and saves it on the account', JSON.stringify(patch && patch.body));
  ok(doc.querySelector('[data-act="set-theme"][data-theme="dark"]').classList.contains('on'), 'the mark moves to Dark');
  ok(doc.querySelector('[data-act="set-theme"][data-theme="light"]').classList.contains('on') === false, 'and leaves Light');
}

console.log('\nthe top-bar button writes the same place');
{
  const { window, sent } = await buildPage({ ...USER, theme: 'light' });
  await wait(200);
  const btn = window.document.querySelector('#themeBtn');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  ok(window.document.documentElement.getAttribute('data-theme') === 'dark', 'one press goes dark');
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.theme === 'dark', 'and it is stored on the account too', JSON.stringify(patch && patch.body));

  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  ok(window.document.documentElement.getAttribute('data-theme') === 'light', 'a second press comes back to light');
  const back = sent.filter((r) => r.url.includes('/api/me')).pop();
  ok(back && back.body.theme === 'light', 'and that is stored as well', JSON.stringify(back && back.body));
}

console.log('\npressing the option you are already on sends nothing');
{
  const { window, sent } = await buildPage({ ...USER, theme: 'dark' });
  await wait(200);
  await go(window, '#/settings');
  const doc = window.document;
  const before = sent.length;
  doc.querySelector('[data-act="set-theme"][data-theme="dark"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(250);
  ok(doc.documentElement.getAttribute('data-theme') === 'dark', 'the page stays dark');
  ok(sent.length === before, 'and no write is sent for a value the account already holds', `${sent.length - before} request(s)`);
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
