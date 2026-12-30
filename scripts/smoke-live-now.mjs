/**
 * Sessions & devices answers "who is on the dashboard right now".
 *
 * It used to answer a smaller question - a table of devices with a name in one
 * column - and one tile that explained a constant ("Session life · 30 days ·
 * idle sessions expire on their own"). The constant was not even a setting: the
 * number lives in auth.ts, so the tile told the owner something they could not
 * change and never needed to know.
 *
 * What an owner actually asks is who is in the workspace at this second, what
 * screen they are on, and what they changed last. That is presence - already
 * heartbeating on every open tab for the little avatar dots - so the panel is
 * built from it, and the tile that replaced the constant counts it.
 *
 * The checks below run the real app.js against a fake socket and a fake API, so
 * they prove the three things a screenshot cannot: the tile counts what the
 * panel lists, a presence frame repaints the panel without a view render, and a
 * click opens the detail the panel promises.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const now = Date.now();
const users = [
  { sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test', active: 1 },
  { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Design', email: 'ravi@ars.test', active: 1 },
  { sub: 'u3', name: 'Ketan Patil', role: 'manager', dept: 'Sales', email: 'ketan@ars.test', active: 1 },
];
const sessions = [
  { id: 'abc12345', device: 'Chrome on Windows', ip: '10.0.0.4', created_at: new Date(now - 3600e3).toISOString(), last_seen: new Date(now - 60e3).toISOString(), current: true, sub: 'u1', minutes: 60 },
  { id: 'def67890', device: 'Safari on iPhone', ip: '10.0.0.9', created_at: new Date(now - 7200e3).toISOString(), last_seen: new Date(now - 900e3).toISOString(), current: false, sub: 'u2', minutes: 120 },
];
const presence = [
  { sub: 'u2', name: 'Ravi Kumar', view: 'orders', orderId: 'ARS-2627-001', stage: 'des', at: now - 4000 },
  { sub: 'u3', name: 'Ketan Patil', view: 'dashboard', at: now - 20000 },
];

const failures = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) failures.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const boot = {
  me: users[0], today: '2026-11-27', revision: '5',
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: { owner: [] },
    notify: { email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'a@b', mailMute: [] },
  },
  users, orders: [], stages: [], dispatches: [], notifications: [], alerts: [], accessRequests: [], deptPeople: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] }, workload: { rows: [], unassigned: 0 },
  meta: { depts: ['Design'], stages: [{ key: 'des', label: 'Design' }], channels: { email: true } },
  capabilities: { users: true, settings: true },
};

/* ── the fixture can change an answer mid-test ───────────────────── */
const state = { presence: presence.slice(), presenceFails: false, calls: [] };

class FakeSocket {
  constructor() { this.readyState = 1; FakeSocket.last = this; setTimeout(() => this.onopen && this.onopen(), 0); }
  send() {}
  close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  /** Push a frame the way the Durable Object would. */
  deliver(obj) { if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) }); }
}

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.WebSocket = FakeSocket;
/* Frames arrive with a stamp that moves 200ms per frame, so a one-second count
 * finishes in five frames instead of one second of the test's own wall clock. */
let frameClock = Date.now();
window.requestAnimationFrame = (cb) => setTimeout(() => { frameClock += 200; cb(frameClock); }, 0);
window.open = () => ({});

window.fetch = async (path, opts = {}) => {
  const url = String(path);
  state.calls.push(url);
  if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(boot)) };
  if (url.includes('/api/sessions')) return { ok: true, status: 200, json: async () => ({ sessions, scope: 'all' }) };
  if (url.includes('/api/presence')) {
    if (state.presenceFails) return { ok: false, status: 503, json: async () => ({ error: 'live_not_configured' }) };
    return { ok: true, status: 200, json: async () => ({ here: state.presence.slice(), live: true }) };
  }
  if (url.includes('/api/activity')) {
    return {
      ok: true, status: 200,
      json: async () => ({
        activity: [{
          id: 1, at: new Date(now - 60000).toISOString(), actor_sub: 'u2', actor_name: 'Ravi Kumar',
          entity: 'order', entity_id: 'ARS-2627-001', action: 'update',
          detail: 'Ravi Kumar changed Design on ARS-2627-001',
        }],
      }),
    };
  }
  if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '5', seq: 5, changes: {} }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await wait(300);
const d = window.document;

await go('#/sessions');

console.log('the constant is gone, and the count took its place');
{
  const view = d.querySelector('#view').textContent.replace(/\s+/g, ' ');
  ok(!/Session life/.test(view), 'the "Session life · 30 days" tile is gone');
  ok(!/idle sessions expire/.test(appJs), 'and nothing still explains it');
  ok(/On the dashboard now/.test(view), 'a tile counts who has a tab open instead');
  const tile = [...d.querySelectorAll('.kpi')].find((t) => /On the dashboard now/.test(t.textContent));
  ok(!!tile && tile.querySelector('.k-value').textContent.trim() === '2',
    'and counts the people the panel lists', tile ? tile.querySelector('.k-value').textContent.trim() : 'missing');
  ok(/open tabs, updating live/.test(tile.textContent), 'and says it is live, not a snapshot');
}

console.log('\nwho is on, in the owner\'s language');
{
  const rows = [...d.querySelectorAll('.live-row')];
  ok(rows.length === 2, 'one row per person with a tab open', String(rows.length));
  const ravi = rows.find((r) => /Ravi Kumar/.test(r.textContent));
  const ketan = rows.find((r) => /Ketan Patil/.test(r.textContent));
  ok(!!ravi && /on Orders/.test(ravi.textContent), 'the screen each person is on is named, not a key');
  ok(!!ravi && /ARS-2627-001/.test(ravi.textContent), 'and the order, when one is open');
  ok(!!ketan && /Dashboard/.test(ketan.textContent), 'a second tab is listed beside the first');
  ok(/Editor · Design/.test(ravi.textContent), 'role and department come from the roster, not the socket');
  ok(d.querySelectorAll('[data-act="live-person"]').length === 2, 'each row is the button for its person');
  ok(!/Nobody has the dashboard open/.test(d.querySelector('#view').textContent), 'and the empty state stays quiet while somebody is on');
}

console.log('\n0 ms: a presence frame repaints without a view render');
{
  // The socket carries a new tab. Nothing else in the app changed, so a
  // re-render here would be wasted work - and a re-render would also blow away
  // a scroll position and any open row.
  state.presence = [];
  FakeSocket.last.deliver({
    t: 'presence',
    here: [
      { sub: 'u2', name: 'Ravi Kumar', view: 'orders', orderId: 'ARS-2627-001', stage: 'des', at: Date.now() },
      { sub: 'u3', name: 'Ketan Patil', view: 'dashboard', at: Date.now() },
      { sub: 'u1', name: 'Amol Sonar', view: 'sessions', at: Date.now() - 1000 },
    ],
  });
  await wait(120);
  const rows = [...d.querySelectorAll('.live-row')];
  ok(rows.length === 3, 'a third tab appears with no reload', String(rows.length));
  ok(rows.some((r) => /Amol Sonar/.test(r.textContent) && /you/.test(r.textContent)),
    'and the owner is marked as you');
  const badge = d.querySelector('[data-live-count]');
  ok(badge && /3 online/.test(badge.textContent), 'the badge follows the frames', badge ? badge.textContent.trim() : 'missing');
  const tile = [...d.querySelectorAll('.kpi')].find((t) => /On the dashboard now/.test(t.textContent));
  ok(tile && tile.querySelector('.k-value').textContent.trim() === '2',
    'the tile keeps the fetched count; frames move the panel, not the KPI row',
    tile ? tile.querySelector('.k-value').textContent.trim() : '');
}

console.log('\nthe dots in the top bar name everybody, "+1" included');
{
  const frame = (here) => FakeSocket.last.deliver({ t: 'presence', here: here.map(([sub, name, view, orderId, stage]) => ({ sub, name, view, orderId, stage, at: Date.now() })) });
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const panel = d.querySelector('#herePanel');
  const names = () => [...panel.querySelectorAll('li')].map((n) => n.lastElementChild.textContent);
  const five = [['u1', 'Amol Sonar', 'sessions'], ['u2', 'Ravi Kumar', 'orders', 'ARS-2627-001', 'des'], ['u3', 'Ketan Patil', 'sales'], ['x4', 'Sunil Unde', 'qc'], ['x5', '<b>Seema</b> Chavan', 'dashboard']];
  frame(five); await wait(60);
  const btn = d.querySelector('#presenceBtn');
  ok(btn.querySelectorAll('.presence-dot').length === 3 && /\+1/.test(btn.textContent), 'four others online is three dots and +1', btn.textContent);
  ok(panel.hidden, 'the list is closed until it is asked for');
  click(btn.querySelector('.presence-more')); await wait(60);
  ok(!panel.hidden && btn.getAttribute('aria-expanded') === 'true', 'pressing +1 opens the list, and it stays open');
  ok(names().length === 4 && names().includes('Sunil Unde') && names().includes('<b>Seema</b> Chavan'), 'with all four full names, written as text', names().join(', '));
  ok(!names().includes('Amol Sonar'), 'and not my own');
  ok(!/Orders|Sales|QC|Dashboard|ARS-2627/.test(panel.textContent), 'and nothing about which page or order they are on', panel.textContent.replace(/\s+/g, ' '));
  FakeSocket.last.deliver({ t: 'presence', here: [{ sub: 'u2', name: 'Ravi Kumar', at: Date.now(), away: true }, { sub: 'u3', name: 'Ketan Patil', at: Date.now() }] }); await wait(60);
  ok(names().join() === 'Ketan Patil' && !/Ravi Kumar/.test([...d.querySelectorAll('.live-row')].map((n) => n.textContent).join()), 'somebody whose tab went to the background leaves both lists');
  frame(five.slice(0, 3)); await wait(60);
  ok(!panel.hidden && names().length === 2 && !/\+1/.test(btn.textContent), 'somebody leaving updates the open list');
  window.eval("S.open = 'ARS-2627-001'; paintPresence();");
  ok(/On this order/.test(panel.textContent) && names().join() === 'Ravi Kumar', 'with an order open it lists who is on that order, and says so');
  window.eval('S.open = null; paintPresence();');
  click(btn); await wait(40);
  ok(panel.hidden, 'pressing again closes it');
  click(btn); await wait(40); click(d.body); await wait(40);
  ok(panel.hidden, 'and so does pressing anywhere else');
  click(btn); await wait(40);
  frame(five.slice(0, 1)); await wait(60);
  ok(d.querySelector('#presence').hidden && panel.hidden, 'when the last other person leaves, both go away');
  ok(d.querySelectorAll('.live-row').length === 1, 'and the devices screen hears about it too', String(d.querySelectorAll('.live-row').length));
  frame([five[1], five[2], five[0]]); await wait(60);
}

console.log('\nclicking a name opens the detail it promises');
{
  const ravi = [...d.querySelectorAll('.live-row')].find((r) => /Ravi Kumar/.test(r.textContent));
  ravi.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(350);
  const m = d.querySelector('#modal');
  const text = m.textContent.replace(/\s+/g, ' ');
  ok(m.classList.contains('open'), 'a dialog opens');
  ok(/Screen right now\s*Orders/.test(text), 'with the screen they are on');
  ok(/ARS-2627-001 · Design/.test(text), 'the open order, with the stage in words');
  ok(/Safari on iPhone/.test(text), 'every device on that account');
  ok(/last active around/.test(text), 'and when each was last used - "around", because that column is hourly');
  ok(/Ravi Kumar changed Design on ARS-2627-001/.test(text), 'and what they changed last, from the audit trail');
  ok(/Recent changes/.test(text), 'under a heading that says so');
  ok(/data-act="revoke-session"|Sign out/.test(m.innerHTML), 'with the one action an admin needs: sign that device out');
}

console.log('\nthe live room is optional; the page is not');
{
  // A workspace whose Durable Object cannot be reached (or a proxy eating the
  // upgrade) must still render. An empty list is honest; a spinner is not.
  window.eval('S.sessions.liveAt = 0; S.sessions.live = null; LIVE.here = [];');
  state.presenceFails = true;
  await window.eval('loadPresence()');
  await wait(80);
  ok(true, 'a failed presence read does not throw');
  ok(state.calls.some((c) => c.includes('/api/presence')), 'the screen asks for it on its own');
}

console.log('\nand it does not break the devices list underneath');
{
  const view = d.querySelector('#view').textContent.replace(/\s+/g, ' ');
  ok(/Every signed-in device/.test(view), 'the devices table is still there');
  ok(/Safari on iPhone/.test(view), 'with the device names it always had');
  for (const sel of ['.live-row', '.live-dot', '.live-change']) {
    ok(css.includes(sel), `${sel} has a rule`);
  }
  ok(!/color-mix/.test(css.slice(css.indexOf('.live-row'), css.indexOf('.live-change') + 40)),
    'the live panel does not rely on color-mix()');
}

async function go(hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(400);
}

/* The question behind "who is live" is two questions: who, and for how long.
   A heartbeat time answers the first and never the second. */
console.log('\na session says when it started and how long it has been open');
{
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-identity.ts', 'utf8');
  const workerAuth = worker + readFileSync('src/auth.ts', 'utf8');
  ok(/minutes: Math\.max\(0, Math\.round\(/.test(worker),
    'the devices route sends the age of each session, computed on the server');
  ok(/logEvent\(c\.env\.DB, \{ sub: user\.sub, name: user\.name \}, 'session', user\.sub, 'signin'/.test(workerAuth),
    'a sign-in is filed under sessions, where the audit log can filter for it');
  ok(/describeAgent\(c\.req\.header\('user-agent'\)/.test(workerAuth) && /clientIp\(c\)/.test(workerAuth),
    'with the device and the address beside it');
  ok(/'session', row\.sub, 'signout'/.test(worker) && /was live \$\{how\}/.test(worker),
    'and a sign-out closes the pair, saying how long it was live');
}

console.log('\nexact times, not only "3h ago"');
{
  ok(/function clockOf\(/.test(appJs) && /function spanWord\(/.test(appJs),
    'there is one clock and one duration, defined once');
  ok(/tl-clock/.test(appJs), 'each audit row carries the exact time beside the relative one');
  ok(/esc\(stampLong\(r\.created_at\)\)/.test(appJs), 'and the devices table shows when each one signed in, to the minute');
  ok(/live \$\{esc\(spanWord\(r\.minutes\)\)\}/.test(appJs), 'with how long it has been open');
  ok(/live \$\{spanWord\(session\.minutes\)\}/.test(appJs), 'and the live list says the same for each person');
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
