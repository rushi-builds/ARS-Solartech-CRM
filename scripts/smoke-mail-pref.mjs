/**
 * Work email: one switch that belongs to the person, and an admin who is told.
 *
 * The mailbox has two owners. Until now only the admin had a switch — a list of
 * colleagues in Settings — so somebody who wanted the 9am briefing to stop had
 * to ask somebody else to untick them. This is the other half: a switch on the
 * account card, a reason, and a request that lands in Access control.
 *
 * What is checked here is the part that looks fine and is not:
 *
 *   · the switch reflects the stored state, not the page's opinion;
 *   · turning it OFF asks first and sends a reason, and turning it back ON does
 *     not need a dialog;
 *   · the ask shows up on the person's own card as waiting;
 *   · an admin's Access control speaks about it in mail words ("Keep it off",
 *     "Turn mail back on") rather than approve/deny of an access request.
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
    replyTo: '', leadership: ['owner', 'admin'], mailMute: [],
  },
};

const base = {
  today: '2026-11-22',
  settings,
  role: 'owner',
  users: [], roster: [],
  orders: [], stages: [], dispatches: [], notifications: [],
  meta: { channels: { email: true }, depts: ['Design', 'Production', 'Purchase'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  accessRequests: [],
  deptPeople: [],
  workload: { rows: [], unassigned: 0 },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/**
 * Boots public/app.js against a fixture. `/api/me` answers with the row it
 * would have written, mapping the request's camelCase switch onto the column
 * the card reads — otherwise a test of "the card says off" would pass on a
 * fixture and fail in production.
 */
async function buildPage(bootstrap) {
  const sent = [];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.confirm = () => true;
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-11-22', changes: {} }) };
    }
    if (method !== 'GET') {
      const body = opts.body ? JSON.parse(opts.body) : null;
      sent.push({ method, url, body });
      if (url.includes('/api/me')) {
        const patch = {};
        if (body && body.mailOff !== undefined) {
          patch.mail_off = body.mailOff ? 1 : 0;
          patch.mail_off_note = body.mailOff ? (body.note || null) : null;
          patch.mail_off_at = body.mailOff ? '2026-11-22T10:00:00Z' : null;
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, user: { ...bootstrap.me, ...patch }, revision: '10' }) };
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

const VIEWER = { sub: 'u2', name: 'Ravi', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1, mail_off: 0 };
const OWNER = { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@ars.test', active: 1, mail_off: 0 };
const NOTHING = { order: false, settings: false, users: false, delete: false, approve: false };
const EVERYTHING = { order: true, users: true, settings: true, approve: true, delete: true };

console.log('someone with mail on sees a switch that is on');
{
  const { window } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const row = doc.querySelector('.me-mail');
  ok(!!row, 'the account card carries a work-email row');
  ok(!!doc.querySelector('[data-mail-self]'), 'with a switch');
  ok(!!doc.querySelector('[data-mail-self]').checked, 'and it is on');
  ok(!/Off since/.test((row || {}).textContent || ''), 'nothing claims it is off');
  ok(/Password-reset codes still arrive/.test((row || {}).textContent || '') === false, 'the reset caveat only shows when it is off');
}

console.log('\nturning it off asks first, and the reason goes with it');
{
  const { window, sent } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const box = doc.querySelector('[data-mail-self]');
  box.checked = false;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  await wait(120);

  const form = doc.querySelector('#modalForm');
  ok(!!form, 'the switch opens a dialog instead of going off silently');
  ok(/An admin is told/.test((form || {}).textContent || ''), 'which says an admin is told');
  ok(/What still arrives/.test((form || {}).textContent || ''), 'and what still arrives (reset codes)');
  ok(!!box.checked || !!doc.querySelector('[data-mail-self]').checked, 'the switch snaps back until the dialog agrees');
  ok(!sent.some((r) => r.url.includes('/api/me')), 'nothing has been sent yet');

  form.querySelector('[name="note"]').value = 'I work off the dashboard';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(250);

  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(!!patch, 'saving sends one PATCH /api/me');
  ok(patch && patch.body.mailOff === true, 'that switches it off', JSON.stringify(patch && patch.body));
  ok(patch && patch.body.note === 'I work off the dashboard', 'carrying the reason', JSON.stringify(patch && patch.body.note));

  const toasts = doc.querySelector('#toasts').textContent || '';
  ok(/an admin has been told/.test(toasts), 'and the toast promises the admin was told', JSON.stringify(toasts));
  const after = doc.querySelector('[data-mail-self]');
  ok(!!after && !after.checked, 'the switch is off afterwards');
  ok(/Off since/.test((doc.querySelector('.me-mail') || {}).textContent || ''), 'and the row says since when');
}

console.log('\nturning it back on needs no dialog');
{
  const off = { ...VIEWER, mail_off: 1, mail_off_note: 'I work off the dashboard', mail_off_at: '2026-11-12T09:00:00Z' };
  const { window, sent } = await buildPage({ ...base, me: off, capabilities: NOTHING, users: [off] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  ok(!doc.querySelector('[data-mail-self]').checked, 'the switch is off');
  ok(/I work off the dashboard/.test((doc.querySelector('.me-mail') || {}).textContent || ''), 'the reason is on the card');
  ok(/Password-reset codes still arrive/.test((doc.querySelector('.me-mail') || {}).textContent || ''), 'and it warns that reset mail still comes');

  const box = doc.querySelector('[data-mail-self]');
  box.checked = true;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  await wait(250);
  ok(!doc.querySelector('#modalForm'), 'no dialog on the way back on');
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.mailOff === false, 'one PATCH that turns it back on', JSON.stringify(patch && patch.body));
  ok(/back on/.test(doc.querySelector('#toasts').textContent || ''), 'and it says so');
}

console.log('\nthe person sees their own ask waiting');
{
  const off = { ...VIEWER, mail_off: 1, mail_off_at: '2026-11-20T09:00:00Z' };
  const req = {
    id: 'r9', sub: 'u2', kind: 'mail', status: 'pending',
    note: 'Mailbox is full', created_at: '2026-11-20T09:00:00Z',
  };
  const { window } = await buildPage({ ...base, me: off, capabilities: NOTHING, users: [off], accessRequests: [req] });
  await wait(150);
  await go(window, '#/settings');
  const view = window.document.querySelector('#view').textContent;
  ok(/Work email off/.test(view), 'the ask is named as work email, not "access"');
  ok(/Waiting/.test(view), 'and it is waiting');
  ok(/Mailbox is full/.test(view), 'with the reason they gave');
  ok(/an admin has been told/.test(view), 'and the card says the admin knows');
}

console.log('\nswitched off by an admin: the card tells the truth, and offers a way back');
{
  const muted = { ...base, settings: { ...settings, notify: { ...settings.notify, mailMute: ['u2'] } } };
  const { window, sent } = await buildPage({ ...muted, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const row = doc.querySelector('.me-mail');
  ok(!doc.querySelector('[data-mail-self]').checked, 'the switch shows off — an admin did it, not them');
  ok(/Switched off by an admin/.test((row || {}).textContent || ''), 'and says who', (row || {}).textContent);
  ok(/switch it on to ask for it back/.test((row || {}).textContent || ''), 'with what pressing it does');

  const box = doc.querySelector('[data-mail-self]');
  box.checked = true;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  await wait(300);
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.mailOff === false, 'pressing it asks, it does not claim to switch', JSON.stringify(patch && patch.body));
  ok(/Asked an admin to switch it back on/.test(doc.querySelector('#toasts').textContent || ''),
    'and the toast says it is a request', doc.querySelector('#toasts').textContent);
}

console.log('\nand the ask reads correctly on both sides');
{
  const askOn = {
    id: 'r10', sub: 'u2', kind: 'mail-on', status: 'pending',
    note: '', created_at: '2026-11-21T09:00:00Z',
  };
  const muted = { ...base, settings: { ...settings, notify: { ...settings.notify, mailMute: ['u2'] } } };
  const { window } = await buildPage({ ...muted, me: VIEWER, capabilities: NOTHING, users: [VIEWER], accessRequests: [askOn] });
  await wait(150);
  await go(window, '#/settings');
  const view = window.document.querySelector('#view').textContent;
  ok(/Work email back on/.test(view), 'the person sees what they asked for');
  ok(/Waiting/.test(view), 'and that it is waiting');
}

console.log('\nan admin decides it in mail words');
{
  const req = {
    id: 'r9', sub: 'u2', kind: 'mail', status: 'pending', name: 'Ravi', email: 'ravi@ars.test',
    note: 'Mailbox is full', created_at: '2026-11-20T09:00:00Z',
  };
  const { window, sent } = await buildPage({
    ...base, me: OWNER, capabilities: EVERYTHING, users: [OWNER, VIEWER], accessRequests: [req],
  });
  await wait(150);
  await go(window, '#/users');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;
  ok(/Wants work email off/.test(view), 'the request says what it is');
  const keep = doc.querySelector('[data-act="req-approve"][data-kind="mail"]');
  const back = doc.querySelector('[data-act="req-deny"][data-kind="mail"]');
  ok(!!keep, 'with a button that keeps it off');
  ok(/Keep it off/.test((keep || {}).textContent || ''), 'and says so', (keep || {}).textContent);
  ok(!!back && /Turn mail back on/.test(back.textContent), 'and one that turns mail back on', (back || {}).textContent);
  ok(!/Approve/.test((keep || {}).textContent || ''), 'approve/deny is not the language for a mailbox');

  keep.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(250);
  const post = sent.find((r) => r.url.includes('/api/access-requests/r9/decision'));
  ok(post && post.body.decision === 'approve', 'pressing it decides the request', JSON.stringify(post && post.body));
  ok(/stays off/.test(doc.querySelector('#toasts').textContent || ''), 'and the toast is about mail, not access');
}

console.log('\nan admin asked for it back decides it the other way round');
{
  const askOn = {
    id: 'r10', sub: 'u2', kind: 'mail-on', status: 'pending', name: 'Ravi', email: 'ravi@ars.test',
    created_at: '2026-11-21T09:00:00Z',
  };
  const { window, sent } = await buildPage({
    ...base, me: OWNER, capabilities: EVERYTHING, users: [OWNER, VIEWER], accessRequests: [askOn],
  });
  await wait(150);
  await go(window, '#/users');
  const doc = window.document;
  const view = doc.querySelector('#view').textContent;
  ok(/Wants work email back on/.test(view), 'the request says which way it goes', view.slice(0, 0));
  const yes = doc.querySelector('[data-act="req-approve"][data-kind="mail-on"]');
  const no = doc.querySelector('[data-act="req-deny"][data-kind="mail-on"]');
  ok(!!yes && /Switch mail back on/.test(yes.textContent), 'with a button that switches it back on', (yes || {}).textContent);
  ok(!!no && /Keep it off/.test(no.textContent), 'and one that keeps it off', (no || {}).textContent);
  yes.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(250);
  const post = sent.find((r) => r.url.includes('/api/access-requests/r10/decision'));
  ok(post && post.body.decision === 'approve', 'and pressing it decides the request', JSON.stringify(post && post.body));
  ok(/back on/.test(doc.querySelector('#toasts').textContent || ''), 'with a mail-shaped toast');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
