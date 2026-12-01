/**
 * The upload check, in the browser: one panel, four lines, one request.
 *
 * The shop asked for the checklist scan back by name, and it is only worth
 * having if it is true. So this stubs the network and reads the real panel:
 *
 *   · it opens the moment a file is picked, before anything is sent;
 *   · the four lines are the checks that actually ran, and they all settle -
 *     none is left spinning;
 *   · the whole scan is ONE POST. The old flow posted the file, then posted a
 *     weight and grade, then ran a second check: three round trips and a form;
 *   · a refusal is a red line with the server's own words, and never a toast
 *     that says the file is attached;
 *   · the same file on the same order twice is said out loud;
 *   · and it is fast because nothing is padded: with the answer already in
 *     hand, the four ticks take well under a second.
 *
 * Run: node scripts/smoke-upload-scan.mjs
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const html = readFileSync('public/index.html', 'utf8');

const fail = [];
const ok = (cond, label, got = '') => {
  if (cond) console.log(`  ok   ${label}${got ? `  ${got}` : ''}`);
  else { fail.push(label); console.log(`  FAIL ${label}${got ? `  ${got}` : ''}`); }
};

const dom = new JSDOM(html, { url: 'https://crm.test/#/orders', runScripts: 'dangerously', pretendToBeVisual: true });
const { window: w } = dom;
w.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
w.requestAnimationFrame = (fn) => setTimeout(fn, 0);

/* A network that answers as the Worker does, and counts what was asked. */
const posts = [];
let refusal = null;
let checker = 'Design';
w.fetch = async (url, opt = {}) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  if (opt.method === 'POST' && path === '/api/attachments') {
    posts.push(path);
    const form = opt.body;
    const file = form && form.get ? form.get('file') : null;
    if (refusal) {
      const body = { error: 'file_rejected', message: refusal };
      return { ok: false, status: 415, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
    }
    const id = 'att-' + posts.length;
    const row = {
      id, filename: file ? file.name : 'file', size: file ? file.size : 0,
      mime: 'application/pdf', status: 'uploaded', can_review: true,
    };
    const body = { ok: true, id, storage: 'd1', status: 'uploaded', checker, attachments: [row] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
  }
  const body = { error: 'signin_required', message: 'Sign in required', needsSetup: false };
  return { ok: false, status: 401, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => '' } };
};

const boot = w.document.createElement('script');
boot.textContent = app;
w.document.body.appendChild(boot);
await new Promise((r) => setTimeout(r, 350));

const doc = w.document;
const panel = () => doc.querySelector('.check-panel');
const lines = () => [...doc.querySelectorAll('.check-step')].map((li) => ({
  id: li.dataset.step,
  state: li.dataset.state,
  label: (li.querySelector('b') || {}).textContent || '',
  detail: (li.querySelector('small') || {}).textContent || '',
}));

const attach = async (name, bytes, type = 'application/pdf') => {
  w.__file = new w.File([new Uint8Array(bytes)], name, { type });
  const started = Date.now();
  const res = await w.eval('attachFile("ARS-2627-001", window.__file)');
  return { res, elapsed: Date.now() - started };
};

/* ── 1. the panel, before anything is sent ────────────────────────── */
console.log('the scan opens the moment a file is picked');
{
  w.eval('S.files.rows = []; S.files.maxBytes = 10485760;');
  w.__file = new w.File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'part drawing.pdf', { type: 'application/pdf' });
  const pending = w.eval('attachFile("ARS-2627-001", window.__file)');
  // Read it before the request can answer: the panel must already be up, with
  // the work that is done ticked and the work that is not yet, not ticked.
  const atOnce = lines();
  const asked = !!panel();
  await new Promise((r) => setTimeout(r, 10));
  ok(asked && !!panel(), 'a panel is on screen while the bytes are still going up');
  ok((panel().querySelector('h3') || {}).textContent === 'Checking the file',
    'it is titled for what it is doing', (panel().querySelector('h3') || {}).textContent);
  ok(atOnce.length === 4 && atOnce.map((l) => l.id).join(',') === 'name,bytes,order,ready',
    'four lines, in the order the work happens', atOnce.map((l) => l.id).join(','));
  ok(atOnce[0].state === 'done' && atOnce.slice(1).every((l) => l.state === 'idle'),
    'the local check is ticked at once and the network ones are still waiting, honestly',
    atOnce.map((l) => l.state).join(','));
  await pending;
}

/* ── 2. everything settles, once ──────────────────────────────────── */
console.log('the lines are the checks that ran, and each one settles');
{
  const all = lines();
  ok(all.every((l) => l.state === 'done' || l.state === 'warn'),
    'every line ends on a tick or a warning, none left spinning', all.map((l) => l.state).join(','));
  ok(/application\/pdf/.test(all[1].detail) && /B/.test(all[1].detail),
    'the bytes line says what the Worker decided it is and how big', all[1].detail);
  ok(/Design/.test(all[3].detail), 'the last line names who verifies it', all[3].detail);
  ok(posts.length === 1, 'the whole scan is one request, not one per line', `${posts.length} POST`);
  ok((doc.querySelector('[data-check-pct]') || {}).textContent === '100%', 'the ring finishes at 100%');
  const sum = doc.querySelector('[data-check-sum]');
  ok(sum && !sum.hidden && /Attached/.test(sum.textContent), 'the summary says it is attached', (sum.textContent || '').slice(0, 60));
  ok(!/weight|grade|drawing no/i.test(doc.querySelector('.modal') ? doc.querySelector('.modal').textContent : ''),
    'and asks for nothing - no weight, no grade, no drawing number');
}

/* ── 3. one panel, one pass: no second screen ─────────────────────── */
console.log('there is no second screen behind it');
{
  ok(posts.length === 1, 'still one post: nothing runs the file through a second check', `${posts.length} POST`);
  const after = doc.querySelector('.modal');
  ok(after && !after.querySelector('input[name="weightKg"]') && !after.querySelector('input[name="grade"]'),
    'no form appeared under the ticks');
  ok(!/Verifying the drawing/.test(doc.body.textContent || ''), 'and no report panel replaced it');
  const doneBtn = doc.querySelector('[data-check-close]');
  ok(!!doneBtn && /Done/.test(doneBtn.textContent), 'it offers one way out: Done');
  doneBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  ok(!doc.querySelector('.modal-backdrop'), 'which closes it');
}

/* ── 4. a refusal is red, with the reason ─────────────────────────── */
console.log('a refused file says so, in the server own words');
{
  refusal = 'That file is a web page, not a drawing.';
  const { res } = await attach('page.pdf', [0x3c, 0x68, 0x74, 0x6d, 0x6c]);
  const all = lines();
  ok(all[1].state === 'fail', 'the bytes line goes red', all[1].state);
  ok(all[1].detail === refusal, 'with the reason the Worker gave', all[1].detail);
  const sum = doc.querySelector('[data-check-sum]');
  ok(sum && /Not attached/.test(sum.textContent), 'and the summary does not pretend it was kept',
    (sum.textContent || '').slice(0, 50));
  ok(res && res.ok === false, 'the caller is told it failed, so nothing downstream treats it as a file');
  ok(all[2].state === 'idle' && all[3].state === 'idle',
    'the lines that never ran stay unticked rather than turning green anyway');
  const closeBtn = doc.querySelector('[data-check-close]');
  if (closeBtn) closeBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  refusal = null;
}

/* ── 5. the same file twice ───────────────────────────────────────── */
console.log('a second copy of the same file on one order is said out loud');
{
  w.eval("S.files.rows = [{ id: 'old', filename: 'part drawing.pdf', size: 4, mime: 'application/pdf' }];");
  await attach('part drawing.pdf', [0x25, 0x50, 0x44, 0x46]);
  const all = lines();
  ok(all[2].state === 'warn', 'the order line warns instead of ticking green', all[2].state);
  ok(/second copy/.test(all[2].detail), 'and says what it is', all[2].detail);
  const sum = doc.querySelector('[data-check-sum]');
  ok(sum && /second copy/.test(sum.textContent), 'the summary repeats it, so it is not missed',
    (sum.textContent || '').slice(0, 60));
  const doneBtn = doc.querySelector('[data-check-close]');
  if (doneBtn) doneBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
}

/* ── 6. an empty file, and the way out ────────────────────────────── */
console.log('an empty file is a red line, and Escape is the way out');
{
  const before = posts.length;
  const { res } = await attach('empty.pdf', []);
  const all = lines();
  ok(all[0].state === 'fail' && /0 bytes/.test(all[0].detail),
    'a 0-byte file fails on the line that reads the file', `${all[0].state} ${all[0].detail}`);
  ok(posts.length === before, 'and nothing was sent to the server for it', `${posts.length - before} POST`);
  ok(res && res.ok === false, 'the caller is told, so no row claims a file that does not exist');

  const ev = new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  doc.dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 40));
  ok(!doc.querySelector('.modal-backdrop'), 'Escape closes the panel');
  ok(!doc.querySelector('.check-panel'), 'and leaves nothing behind on the page');
}

/* ── 7. fast means fast ───────────────────────────────────────────── */
console.log('and it is fast because nothing is padded');
{
  const runs = [];
  let sawSummary = true;
  for (let i = 0; i < 3; i += 1) {
    w.eval('S.files.rows = [];');
    const { elapsed } = await attach(`sheet-${i}.pdf`, [0x25, 0x50, 0x44, 0x46]);
    runs.push(elapsed);
    // Every line rendered, the summary was on screen, and only then was there
    // something to close - the panel is never skipped just to be quick.
    const sum = doc.querySelector('[data-check-sum]');
    const doneBtn = doc.querySelector('[data-check-close]');
    sawSummary = sawSummary && !!sum && !sum.hidden && !!doneBtn
      && [...doc.querySelectorAll('.check-step')].every((li) => li.dataset.state !== 'idle');
    if (doneBtn) doneBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
  }
  const worst = Math.max(...runs);
  ok(worst < 900, 'with the answer already in hand the whole scan is under a second',
    runs.map((r) => r + 'ms').join(', '));
  ok(sawSummary, 'and every run showed all four ticks and the summary before it could be closed');
}

console.log(fail.length ? `\n${fail.length} check(s) failed` : '\nall checks passed');
process.exit(fail.length ? 1 : 0);
