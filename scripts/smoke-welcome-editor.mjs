/**
 * The welcome mail is the office's to write.
 *
 * It was four fixed paragraphs and a list. The shop asked for the opposite: a
 * box they type into, where the details fill themselves in - "Your ID: ..."
 * and "Password: ..." - and the mail goes out in their words.
 *
 * So the mail has a subject and a message in Settings, with placeholders:
 * {{name}}, {{email}}, {{password}}, {{code}}, {{role}}, {{department}},
 * {{workspace}}, {{firm}}, {{added_by}}. This file proves that:
 *
 *   · a typed message is what the person reads, with the placeholders filled;
 *   · a placeholder that cannot be filled is replaced with words, never left as
 *     braces in somebody's inbox;
 *   · the credentials block still carries the way in, and does not print the
 *     password twice when the words already show it;
 *   · the button is the app's gold, and the raw URL is gone - there is still a
 *     plain "Click here" link for a client that blocks buttons;
 *   · the preview shows the mail without sending one, and Save keeps the words.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');
const plan = readFileSync('src/plan.ts', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ORIGIN = 'https://cloud.arssolartech.co.in';
const out = await build({
  entryPoints: ['src/mail.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const mail = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const person = {
  to: 'amit.design@arssolartech.co.in', name: 'Amit Pawar', email: 'amit.design@arssolartech.co.in',
  role: 'Editor', dept: 'Design', origin: ORIGIN, firm: 'ARS Solartech',
  sentBy: 'ARS Solartech Admin <admin@arssolartech.co.in>', addedBy: 'Rushikesh Dhumal',
};

console.log('the words the office types are the words that go out');
{
  const m = mail.buildWelcomeMail({
    ...person, password: 'Solar@2627',
    subject: 'Your {{firm}} login is ready',
    message: 'Hello {{name}},\n\nYour ID: {{email}}\nPassword: {{password}}\n\nDepartment: {{department}}\nRole: {{role}}\n\nPress the button below and change the password on your first sign in.',
  });
  ok(m.subject === 'Your ARS Solartech login is ready', 'the subject is theirs, with the firm filled in', m.subject);
  ok(m.html.includes('Your ID: amit.design@arssolartech.co.in') || /Your ID:.*amit\.design@arssolartech\.co\.in/s.test(m.html),
    'the ID line is filled in by the mail');
  ok(m.html.includes('Solar@2627'), 'and the password line carries the password the admin typed');
  ok(!/\{\{|\}\}/.test(m.html), 'no placeholder is left as braces in the mail');
  ok(/Design/.test(m.html) && /Editor/.test(m.html), 'role and department fill in too');
  ok(m.text.includes('Your ID: amit.design@arssolartech.co.in'), 'the plain-text copy says the same thing');
  ok(m.text.includes('Solar@2627'), 'including the password');
  ok(/Save your credentials/.test(m.html), 'and the warning not to lose it is still there');
  const passwordCount = (m.html.match(/Solar@2627/g) || []).length;
  ok(passwordCount === 1, 'the password is printed once, not twice', String(passwordCount));
}

console.log('\na placeholder that cannot be filled says so in words');
{
  const m = mail.buildWelcomeMail({
    ...person, code: '482913', codeMinutes: 10,
    message: 'Your ID: {{email}}\nPassword: {{password}}\n\nSet it with the code {{code}}.',
  });
  ok(/Password: set your own with the code below/.test(m.html.replace(/\s+/g, ' ')),
    'the password line tells the truth instead of going blank');
  ok(m.html.includes('482913'), 'the code is where the words put it');
  ok(!/\{\{|\}\}/.test(m.html), 'and nothing is left unfilled');
}

console.log('\nthe button is the app gold, and the raw address is gone');
{
  const m = mail.buildWelcomeMail({ ...person, password: 'Solar@2627' });
  ok(/linear-gradient\(135deg,#ffd479/.test(m.html), 'the button is the gold gradient, not a grey box');
  ok(/Open the dashboard/.test(m.html), 'and still says what it does');
  ok(m.html.includes(`href="${ORIGIN}/#/dashboard"`), 'it opens the dashboard');
  const inLinks = (m.html.match(/href="https:\/\/cloud\.arssolartech\.co\.in/g) || []).length;
  ok(inLinks === 2, 'the address is only ever in an href, never printed as text', String(inLinks));
  const visible = m.html.replace(/(href|src)="[^"]*"/g, '');
  ok(!/https:\/\//.test(visible), 'nothing shows a bare URL on the page');
  ok(/Button not opening\? <a href="[^"]+"[^>]*>Click here to open it<\/a>/.test(m.html),
    'and there is a plain "Click here" link for a client that blocks buttons');
  ok(!/>https:\/\//.test(m.html.replace(/href="[^"]*"/g, '')), 'nothing shows a bare URL on the page');
}

console.log('\nthe default words are written down, not kept in a developer head');
{
  ok(/welcomeSubject: 'Welcome to \{\{firm\}\} CRM - your account is ready'/.test(plan),
    'the subject default is a template too');
  ok(/welcomeMessage: \[/.test(plan), 'and so is the message');
  ok(/DEFAULT_WELCOME_MESSAGE = \[/.test(appJs), 'the Reset button has the same words to put back');
  ok(/welcomeSubject: str\(raw\?\.notify\?\.welcomeSubject, 140\)/.test(worker), 'the server takes the typed subject');
  ok(/welcomeMessage: str\(raw\?\.notify\?\.welcomeMessage, 2000\)/.test(worker), 'and the typed message, capped');
  ok(/app\.get\('\/api\/mail\/welcome\/preview'/.test(worker), 'a preview route exists and mints nothing');
}

/* ── the screen ───────────────────────────────────────────────────────────── */
const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
const d = window.document;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
window.confirm = () => true;

const me = { sub: 'u1', name: 'Rushikesh Dhumal', role: 'owner', dept: 'Management', email: 'admin@ars.test', active: 1 };
const calls = [];
const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: true, digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'admin@ars.test',
    welcomePassword: true, welcomeCc: 'info@ars.test', holdWelcome: false,
    welcomeSubject: 'Welcome to {{firm}} CRM - your account is ready',
    welcomeMessage: 'Hello {{name}},\n\nYour ID: {{email}}\nPassword: {{password}}',
  },
};
window.fetch = async (path, opts = {}) => {
  const url = String(path);
  const method = (opts.method || 'GET').toUpperCase();
  calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
  if (url.includes('/api/bootstrap')) {
    return {
      ok: true, status: 200,
      json: async () => ({
        me, today: '2026-11-27', users: [me], orders: [], stages: [], dispatches: [], notifications: [],
        alerts: [], accessRequests: [], deptPeople: [], roster: [], workload: { rows: [], unassigned: 0 },
        settings, capabilities: { users: true, settings: true },
        meta: { channels: { email: true }, depts: ['Design'] },
        dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
      }),
    };
  }
  if (url.includes('/api/delta')) return { ok: true, status: 200, json: async () => ({ revision: '9', seq: 9, changes: {} }) };
  if (url.includes('/api/mail/welcome/preview')) {
    return {
      ok: true, status: 200,
      json: async () => ({
        subject: 'Welcome to ARS Solartech CRM - your account is ready',
        html: '<!doctype html><html><body><p>preview body</p></body></html>',
        sample: { name: 'Amit Pawar', email: 'amit.design@example.com', password: 'Sample-Pass-2627' },
      }),
    };
  }
  if (method === 'PUT' && url.includes('/api/settings')) {
    return { ok: true, status: 200, json: async () => ({ revision: '10', seq: 10, changes: { settings: true }, settings }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const script = d.createElement('script');
script.textContent = appJs;
d.body.appendChild(script);
await wait(400);
window.location.hash = '#/settings';
window.dispatchEvent(new window.HashChangeEvent('hashchange'));
await wait(600);

console.log('\nSettings has the box, the chips and a way to see it');
{
  const box = d.querySelector('[data-notify="welcomeMessage"]');
  const subject = d.querySelector('[data-notify="welcomeSubject"]');
  ok(!!box && box.tagName === 'TEXTAREA', 'there is a message box');
  ok(box && box.value.includes('Your ID: {{email}}'), 'holding the words that were saved');
  ok(!!subject && subject.value.includes('{{firm}}'), 'and a subject line beside it');
  const chips = [...d.querySelectorAll('.welcome-tokens code')].map((c) => c.textContent);
  ok(chips.includes('{{email}}') && chips.includes('{{password}}') && chips.includes('{{role}}'),
    'the placeholders are listed where they are typed', chips.join(' '));
  ok(/line starting with/.test(d.querySelector('.welcome-copy').textContent), 'and the bullet - rule is written down');
  const reset = d.querySelector('[data-act="welcome-reset"]');
  ok(!!reset, 'Reset is offered');
  reset.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(100);
  ok(box.value.includes('new CRM software'), 'and it puts the default words back', box.value.split('\n')[0]);
}

console.log('\nPreview shows the mail without sending one');
{
  const before = calls.filter((c) => c.url.includes('/api/mail/welcome') && c.method === 'POST').length;
  const btn = d.querySelector('[data-act="welcome-preview"]');
  ok(!!btn, 'the Preview button is on the card');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(600);
  const put = calls.filter((c) => c.method === 'PUT' && c.url.includes('/api/settings')).pop();
  ok(!!put, 'the words are saved first, so the preview is the real thing');
  ok(put.body.notify.welcomeMessage.includes('new CRM software'), 'with what is in the box now');
  const modal = d.querySelector('#modal');
  ok(!!modal && /Welcome mail preview/.test(modal.textContent), 'and the preview opens');
  ok(!!modal && /preview body/.test(modal.innerHTML), 'showing the mail itself');
  const after = calls.filter((c) => c.url.includes('/api/mail/welcome') && c.method === 'POST').length;
  ok(after === before, 'nobody was mailed to look at it');
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
