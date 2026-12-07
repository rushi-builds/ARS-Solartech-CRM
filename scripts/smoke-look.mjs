#!/usr/bin/env node
/**
 * The quick look at a drawing.
 *
 * A TL approves drawings, so he has to see them. The route used to be: open the
 * order, scroll to Files, open the PDF in a new tab, come back, find your place
 * in the queue. This is one click, with the decision under the drawing.
 *
 * What is checked here is the thing a viewer can get wrong quietly: it must show
 * the file that was asked for, step through the rest of them, say so when a file
 * cannot be read on screen, never offer to approve something that is not waiting
 * on this person - and forget its order when it closes, so an arrow key cannot
 * walk through files on a screen that is not there.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const stages = [
  { key: 'des', no: 1, label: 'Design & BOM', dept: 'Design' },
  { key: 'apr', no: 2, label: 'Drawing approval', dept: 'Design' },
];
const boot = (caps) => ({
  me: { sub: 'tl', name: 'Design TL', role: 'editor', dept: 'Design', email: 'tl@ars.test', active: 1 },
  today: '2026-11-27', revision: '1', seq: 1,
  settings: {
    dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
    access: {}, accessPeople: {}, accessCustom: [],
    company: { name: 'ARS', gstin: '', address: '', city: '', state: '', pincode: '', phone: '', email: '' },
    notify: {
      email: true, whatsapp: false, webhook: '', escalate: 2, digest: true, digestAt: '09:00',
      tz: 'Asia/Kolkata', urgent: true, leadership: ['owner'], fromName: 'ARS Solartech',
      fromEmail: 'noreply@arssolartech.co.in', alertFromEmail: 'alerts@arssolartech.co.in',
      replyTo: '', testRecipient: '', mailLimit: 3,
      digestDays: [false, true, true, true, true, true, true], mailMute: [],
      digestOnlyWithWork: true, aiWording: true, noticeAuto: false, notices: [],
      adminReport: true, salesMail: true, turnMail: true, adminInstant: true,
      routes: { briefing: { from: 'noreply@arssolartech.co.in', replyTo: '' } },
    },
    stageSla: {}, assign: {},
  },
  users: [{ sub: 'tl', name: 'Design TL', role: 'editor', dept: 'Design', email: 'tl@ars.test', active: 1 }],
  deptPeople: [{ dept: 'Design', sub: 'tl', name: 'Design TL' }, { dept: 'Design', sub: 'neha', name: 'Neha' }],
  orders: [
    { id: 'ARS-2627-301', customer: 'Kirloskar Oil', status: 'open', kwp: 120, mt: 4, files: 3,
      priority: 'Normal', a: { des: '2026-11-26' }, apr: {}, asg: { des: { sub: 'neha', name: 'Neha', all: [{ sub: 'neha', name: 'Neha' }] } },
      live: { stageNo: 2, countdown: { des: null }, plan: { des: '2026-11-26' } } },
  ],
  stages: [], dispatches: [], notifications: [], alerts: [], activity: [],
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
  accessRequests: [], stakeholders: [], workload: [], escalations: [], tags: [], unreadAlerts: 0,
  meta: { stages, depts: ['Design'], roles: ['editor'], channels: { email: true } },
  capabilities: Object.fromEntries(caps.map((k) => [k, true])),
});

const files = [
  { id: 'f1', order_id: 'ARS-2627-301', filename: 'GA drawing rev B.pdf', mime: 'application/pdf', size: 284000, kind: 'file', storage: 'd1', created_at: '2026-11-26', uploaded_name: 'Neha', can_review: false },
  { id: 'f2', order_id: 'ARS-2627-301', filename: 'panel-layout.png', mime: 'image/png', size: 91000, kind: 'file', storage: 'd1', created_at: '2026-11-26', uploaded_name: 'Neha', can_review: false },
  { id: 'f3', order_id: 'ARS-2627-301', filename: 'cut-list.xlsx', mime: 'application/vnd.ms-excel', size: 12000, kind: 'file', storage: 'd1', created_at: '2026-11-26', uploaded_name: 'Neha', can_review: false },
];

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  url: 'https://x.test/#/design', runScripts: 'dangerously', pretendToBeVisual: true,
});
const { window } = dom;
const d = window.document;
let caps = ['page_design', 'des', 'apr', 'das'];
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.open = () => ({});
const calls = [];
window.fetch = async (p, opts = {}) => {
  const url = String(p);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  calls.push({ url, method: opts.method || 'GET', body: opts.body });
  if (url.includes('/api/bootstrap')) return json(boot(caps));
  if (url.includes('/api/attachments?order=')) return json({ attachments: files, maxBytes: 10485760, archive: 'd1' });
  if (/\/stages\/apr$/.test(url) && opts.method === 'POST') return json({ ok: true, note: 'delta', revision: '2', seq: 2, changes: {}, expanded: {} });
  if (url.includes('/api/delta')) return json({ revision: '1', seq: 1, changes: {} });
  return json({ ok: true });
};
const script = d.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
d.body.appendChild(script);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(450);

const click = async (el) => {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(160);
};
const panel = () => d.querySelector('.modal.look');

console.log('\nthe desk chip opens the drawing');
window.eval("S.designTab = 'approve'; render();");
await wait(300);
const chip = d.querySelector('[data-act="look"]');
ok(!!chip, 'the file count on an approval row is a way in', chip ? chip.className : 'missing');
ok(chip && chip.tagName === 'BUTTON', 'and it is a button, not a label');
await click(chip);
await wait(120);
ok(!!panel(), 'clicking it opens the viewer without leaving the page');
ok(!!d.querySelector('.look-frame'), 'a PDF is framed, not downloaded');
const frame = d.querySelector('.look-frame');
ok(frame && /\/api\/attachments\/f1\/file\?view=1/.test(frame.getAttribute('src') || ''),
  'the frame is the session-checked file route', frame ? frame.getAttribute('src') : '');
ok(!/http/.test(frame?.getAttribute('src') || 'http'), 'and it is same-origin');
ok(/Kirloskar Oil/.test(panel().textContent) && /ARS-2627-301/.test(panel().textContent),
  'the order and the customer are named in the header');
ok(/1 of 3/.test(panel().textContent), 'the header says which file of how many');

console.log('\nit steps through the files, and stops at the ones it cannot read');
{
  await click(d.querySelector('[data-act="look-step"][data-to="1"]'));
  ok(!!d.querySelector('.look-img'), 'the next file is the picture', d.querySelector('.look-img')?.getAttribute('src') || '');
  ok(/\/api\/attachments\/f2\/file\?view=1/.test(d.querySelector('.look-img')?.getAttribute('src') || ''),
    'and it is the picture that was asked for');
  ok(/2 of 3/.test(panel().textContent), 'the count follows');
  // The keyboard does the same thing, which is the point of a viewer.
  d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await wait(140);
  ok(/look-wait/.test(panel().innerHTML), 'a file that cannot be read on screen says so');
  ok(/cut-list\.xlsx/.test(panel().textContent), 'and names the file');
  ok(!!panel().querySelector('a[href*="view=1"]'), 'with a way to open it in a tab');
  d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await wait(140);
  ok(!!d.querySelector('.look-img'), 'left goes back');
  ok(/2 of 3/.test(panel().textContent), 'and the count goes back with it');
}

console.log('\nthe decision is under the drawing');
{
  const foot = panel().querySelector('.look-foot');
  ok(!!foot, 'a drawing waiting on this person carries the decision');
  ok(/Approve/.test(foot.textContent) && /Changes/.test(foot.textContent), 'both answers are there');
  await click(foot.querySelector('[data-act="look-approve"]'));
  await wait(200);
  const posted = calls.filter((c) => c.method === 'POST' && /\/stages\/apr$/.test(c.url)).pop();
  ok(!!posted, 'Approve posts the same stage row the row button does', posted ? posted.url : 'none');
  ok(JSON.parse(posted.body || '{}').date === '2026-11-27', 'dated today, like every other tick');
  ok(!panel(), 'and the viewer closes behind it');
}

console.log('\na screen with nothing to decide has no buttons to press');
{
  caps = ['page_design', 'des'];
  window.eval("S.d.capabilities = { page_design: true, des: true }; S.look.orderId = null; render();");
  await window.eval("lookOpen('ARS-2627-301')");
  await wait(120);
  ok(!!panel(), 'a designer can look at the drawing');
  ok(!panel().querySelector('.look-foot'), 'but is not offered the decision');
}

console.log('\nclosing forgets the order');
{
  d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await wait(120);
  ok(!panel(), 'Escape closes the viewer');
  ok(window.eval('S.look.orderId') === null, 'and the viewer forgets which order it was on');
  d.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await wait(120);
  ok(!panel(), 'an arrow key after closing opens nothing');
}

console.log('\nthe drawer gets the same way in');
{
  const html = window.eval(`(() => {
    S.files.orderId = 'ARS-2627-301';
    S.files.rows = ${JSON.stringify(files)};
    return attachmentsHtml('ARS-2627-301');
  })()`);
  ok(/data-act="look" data-id="ARS-2627-301" data-file="f1"/.test(html), 'a readable file has Look, not a tab');
  ok(!/data-file="f3"/.test(html), 'a spreadsheet keeps the link that opens it elsewhere');
  ok(/href="\/api\/attachments\/f3\/file\?view=1"/.test(html), 'and that link is still there');
  const styles = readFileSync('public/styles.css', 'utf8');
  ok(/\.modal\.look \{/.test(styles) && /\.look-frame \{/.test(styles), 'the viewer has its own shape');
  ok(/@media \(max-width: 620px\)[\s\S]*\.modal\.look \{ width: 100vw/.test(styles), 'and a phone gets the whole screen');
}

if (fail.length) {
  console.error(`\nFAIL - quick look: ${fail.join('; ')}`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
