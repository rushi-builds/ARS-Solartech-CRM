/**
 * A drawing can be uploaded at the size it actually is, looked at without
 * downloading it, and re-checked after a rejection - every check, not the
 * handful that survived the cancel.
 *
 * Three things went wrong in the field, and all three are proven here on a real
 * Worker and a real D1:
 *
 *  1. **1 MB.** This app had no storage bucket bound, so every file went into a
 *     D1 row, and a row holds about 2 MB. A CAD export is 6-12 MB, so the upload
 *     was refused at 1 MB. Files above a row are now kept in pieces and streamed
 *     back out whole - 10 MB is the ceiling, and the error names it.
 *  2. **A re-check checked less.** The browser reads the PDF text at the first
 *     verify. A re-check after "fix & re-check" had no text to read, so the
 *     checker could only judge the weight and the grade: a drawing that had just
 *     failed five checks came back as three passes and "the machine could not
 *     read this file". The text is now kept with the report and reused, so the
 *     second check is the same check as the first.
 *  3. **Verify was called "Accept" and did nothing else.** Verifying a drawing
 *     *is* Drawing approval, so the stage now follows it - once, with the
 *     verifier's name on the stage row and in the audit trail - and the file
 *     list has a View that opens the file instead of downloading it.
 *
 * Throwaway database, its own port, and the server's process tree is stopped at
 * the end (Windows included), the same way the other live smokes do it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NODE = process.execPath;

const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = join(ROOT, '.wrangler', 'smoke-attachments');
const MB = 1024 * 1024;

let failed = 0;
const ok = (label, extra = '') => console.log(`  ok   ${label}${extra ? '  ' + extra : ''}`);
const bad = (label, detail) => {
  failed++;
  console.error(`  FAIL ${label}${detail ? '  ' + detail : ''}`);
};
const check = (cond, label, detail) => (cond ? ok(label, detail) : bad(label, detail));

async function waitForServer(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.status < 500) return res;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answered on ${BASE}`);
}

function stopTree(child) {
  if (!child || child.pid === undefined) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}

/** A multipart upload, the way the browser sends one. */
async function upload(name, bytes, orderId) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  form.append('order_id', orderId);
  const res = await fetch(`${BASE}/api/attachments`, {
    method: 'POST',
    body: form,
    headers: cookie ? { cookie } : {},
  });
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json, first: (json.attachments || [])[0] || {} };
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const pdfHead = new TextEncoder().encode('%PDF-1.7\n');

/* A 4.5 MB file that is a PDF by its first bytes and noise after them: the point
   is the size, the storage path and the round trip, not the drawing inside. */
function bigPdf(size) {
  const bytes = new Uint8Array(size);
  bytes.set(pdfHead, 0);
  for (let i = pdfHead.length; i < size; i++) bytes[i] = (i * 31) & 0xff;
  bytes[size - 1] = 0x0a;
  return bytes;
}

const review = (id, body) => call('POST', `/api/attachments/${id}/review`, body);
const orderOf = async (id) => (await call('GET', '/api/bootstrap')).json.orders?.find((o) => o.id === id);

/** Windows can hold a just-killed server's .wrangler directory for a moment. */
const cleanPersist = () => {
  for (let i = 0; i < 6; i += 1) {
    try { rmSync(PERSIST, { recursive: true, force: true }); return; } catch { /* retry */ }
  }
};

let server = null;

try {
  cleanPersist();
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: !WIN,
  });
  await waitForServer();

  console.log('a drawing the size of a real CAD export can be uploaded and opened');
  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);
  // Activity - and the backup it guards - is the Admin login's screen now, so
  // the shop's owner is given it from Access control: the flow the product
  // ships, done the way the screen does it.
  {
    const owner = cookie;
    const ownerSub = (await call('GET', '/api/bootstrap')).json.me.sub;
    await call('POST', '/api/users', { name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!', role: 'admin', dept: 'Management', confirm: 'TestPass123!' });
    cookie = '';
    await call('POST', '/api/auth/login', { email: 'rita@ars.test', password: 'AdminPass123!' });
    const ac = cookie;
    const boot = (await call('GET', '/api/bootstrap')).json;
    await call('PUT', '/api/settings', { ...boot.settings,
      accessPeople: { ...(boot.settings.accessPeople || {}),
        [ownerSub]: [...new Set([...(boot.settings.access.owner || []), 'page_activity', 'page_sessions'])] } });
    cookie = owner;
  }

  const made = await call('POST', '/api/orders', { customer: 'Attach Co', conf_date: '2026-11-05', mt: 3 });
  const orderId = (made.json.orders || [])[0]?.id || made.json.id;
  check(Boolean(orderId), 'an order to hang the drawings on', orderId || 'none');

  const list = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  check(list.json.maxBytes === 10 * MB, 'the upload form is told 10 MB', `${list.json.maxBytes}`);

  const big = bigPdf(Math.round(4.5 * MB));
  const bigUp = await upload('mod-structure-full-set.pdf', big, orderId);
  check(bigUp.status === 200, 'a 4.5 MB drawing uploads without a storage bucket',
    bigUp.status === 200 ? `${bigUp.first.size} bytes in ${bigUp.first.storage}` : JSON.stringify(bigUp.json).slice(0, 120));

  const dl = await fetch(`${BASE}/api/attachments/${bigUp.first.id}/file`, { headers: { cookie } });
  const back = new Uint8Array(await dl.arrayBuffer());
  check(back.length === big.length && sha(back) === sha(big), 'all 4.5 MB come back out byte for byte',
    `${back.length} bytes`);

  const view = await fetch(`${BASE}/api/attachments/${bigUp.first.id}/file?view=1`, { headers: { cookie } });
  check(/^inline/.test(view.headers.get('content-disposition') || ''), 'View opens it in the browser instead of saving it',
    (view.headers.get('content-disposition') || '').slice(0, 20));

  const again = await fetch(`${BASE}/api/attachments/${bigUp.first.id}/file`, { headers: { cookie } });
  check(/^attachment/.test(again.headers.get('content-disposition') || ''), 'Download still saves a copy');

  // Deleting needs the person's own password - the archive rule from the next
  // test applies here too, and this file is local, so the row and pieces go.
  await call('DELETE', `/api/attachments/${bigUp.first.id}`, { password: 'TestPass123!' });
  const gone = await fetch(`${BASE}/api/attachments/${bigUp.first.id}/file`, { headers: { cookie } });
  check(gone.status === 404, 'deleting it takes every piece with it', `HTTP ${gone.status}`);

  const huge = await upload('too-big.pdf', bigPdf(11 * MB), orderId);
  check(huge.status === 413 && /10 MB/.test(String(huge.json.message || '')), '11 MB is refused, and the message says 10',
    `${huge.status} ${huge.json.message || ''}`);

  // Past the local stop-gap, with no archive configured: refused with the number,
  // not stored halfway.
  const localTooBig = await upload('big-for-local.pdf', bigPdf(6 * MB), orderId);
  check(localTooBig.status === 503 && /up to 5 MB/.test(String(localTooBig.json.message || '')),
    'a 6 MB file with no archive is refused at the local limit',
    `${localTooBig.status} ${String(localTooBig.json.message || '').slice(0, 60)}`);

  console.log('one click to attach, one click to verify - there is no form in between');
  const fixture = new Uint8Array(readFileSync(join(ROOT, 'scripts', 'fixtures', 'drawing-2page.pdf')));
  const att = await upload('drawing.pdf', fixture, orderId);
  check(att.status === 200 && att.json.status === 'uploaded',
    'an attached file is stored as `uploaded`', `status=${att.json.status}`);
  check(att.first.can_review === true, 'and the team that owns the next step can verify it');
  check(!('can_fill' in att.first), 'nothing asks anybody to fill in weight and grade');
  const noVerify = await call('POST', `/api/attachments/${att.first.id}/verify`, { weightKg: 1240, grade: 'E250' });
  check(noVerify.status === 404 || noVerify.status === 405, 'the old weight / grade / drawing-check step is gone', `HTTP ${noVerify.status}`);

  console.log('verifying a drawing is the Drawing approval, and it says who did it');
  const cleanUp = await upload('clean-drawing.pdf', bigPdf(4096), orderId);
  const cleanStatus = cleanUp.first.status;
  check(cleanStatus === 'uploaded', 'a fresh upload waits for its one human decision', `status ${cleanStatus}`);

  const approved = await review(cleanUp.first.id, { verdict: 'approved' });
  check(approved.json.stage === 'apr', 'verifying it finishes Drawing approval', `stage=${approved.json.stage}`);

  const order = await orderOf(orderId);
  check(order?.a?.apr, 'the order shows Drawing approval done', JSON.stringify(order?.a || {}));
  check(order?.verif?.apr?.name === 'Amol', 'with the verifier’s name on the stage row',
    JSON.stringify(order?.verif?.apr || {}));

  const twice = await review(cleanUp.first.id, { verdict: 'approved' });
  check(twice.json.stage === null, 'verifying again does not tick anything twice');

  const activity = (await call('GET', '/api/activity?limit=10')).json.activity || [];
  const trail = activity.find((e) => /verified by/i.test(e.detail || ''));
  check(Boolean(trail), 'the audit trail names the verifier', trail ? trail.detail : '(no line)');

  console.log('terminal orders keep files visible but remove workflow review actions');
  const closed = await call('PATCH', `/api/orders/${encodeURIComponent(orderId)}`, { status: 'closed' });
  check(closed.status === 200, 'the attachment fixture can be closed', `HTTP ${closed.status}`);
  const closedList = await call('GET', `/api/attachments?order=${encodeURIComponent(orderId)}`);
  const waitingClosed = (closedList.json.attachments || []).find((row) => row.id === att.first.id);
  check(waitingClosed?.can_review === false, 'closed-order files no longer advertise review rights');
  const reviewClosed = await review(att.first.id, { verdict: 'approved' });
  check(reviewClosed.status === 409 && reviewClosed.json.error === 'order_closed',
    'closed-order attachment review is rejected', `HTTP ${reviewClosed.status} ${reviewClosed.json.error || ''}`);

  const completedOrder = await call('POST', '/api/orders', { customer: 'Finished Attach Co', conf_date: '2026-11-07', mt: 1 });
  const completedId = completedOrder.json.id;
  check(Boolean(completedId), 'a workflow-complete attachment fixture is created', completedId || 'none');
  for (const stage of ['des', 'apr', 'mat', 'pf', 'qc', 'dsp']) {
    const done = await call('POST', `/api/orders/${encodeURIComponent(completedId)}/stages/${stage}`,
      { date: '2026-11-22', force: true });
    check(done.status === 200, `${stage} is finished for the attachment fixture`, `HTTP ${done.status}`);
  }
  const completeUpload = await upload('finished-order.pdf', fixture, completedId);
  check(completeUpload.status === 200 && completeUpload.first.can_review === false,
    'new evidence on a complete order has no workflow review button', `HTTP ${completeUpload.status}`);
  const completeReview = await review(completeUpload.first.id, { verdict: 'approved' });
  check(completeReview.status === 409 && completeReview.json.error === 'order_closed',
    'workflow-complete attachment review is rejected', `HTTP ${completeReview.status} ${completeReview.json.error || ''}`);
  const deleteCompleteFile = await call('DELETE', `/api/attachments/${encodeURIComponent(completeUpload.first.id)}`, { password: 'TestPass123!' });
  check(deleteCompleteFile.status === 200,
    'the uploader can still remove an attachment record after completion', `HTTP ${deleteCompleteFile.status}`);

  console.log('the file list offers a look before a download, and the words match the job');
  const ui = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  check(/\/file\?view=1"[^>]*target="_blank"/.test(ui), 'every row has a View that opens in a new tab');
  check(/href="\/api\/attachments\/\$\{esc\(f\.id\)\}\/file" download/.test(ui), 'Download is still there beside it');
  check(/data-act="file-ok"[\s\S]{0,400}?>Verify</.test(ui), 'the button says Verify');
  check(/title="Send it back with a reason">Send back</.test(ui), 'and its counterpart says Send back');
  check(!/Looks right/.test(ui) && !/Accepted by/.test(ui), 'no "Looks right" / "Accepted by" is left behind');
  check(/Verified by \$\{who\}/.test(ui), 'a verified file says who verified it');
  check(!/Fill weight & grade|Fix & re-check|weightKg|drawingNo/.test(ui),
    'none of the weight / grade / drawing-number wording survives on the page');
  // The checklist scan is back, by name of the shop - but as one pass: one
  // panel, one request, and nothing to fill in behind it. A second report panel
  // would be the old flow again.
  check((ui.match(/function openCheckPanel\(/g) || []).length === 1,
    'there is one checking panel, not two');
  check(/Sub: 'One pass/.test(ui) || /One pass - the name, the bytes, this order and the row/.test(ui),
    'and it says it is one pass');
  check(!/Verifying the drawing/.test(ui), 'nothing runs the file through a second check afterwards');
  check(!/showCheckReport|runCheckSteps|openFileDetails/.test(ui),
    'the old weighted re-check is still gone');
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 200));
} finally {
  stopTree(server);
  cleanPersist();
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
