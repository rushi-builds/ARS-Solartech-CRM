/**
 * A drawing can be uploaded at the size it actually is, looked at without
 * downloading it, and re-checked after a rejection — every check, not the
 * handful that survived the cancel.
 *
 * Three things went wrong in the field, and all three are proven here on a real
 * Worker and a real D1:
 *
 *  1. **1 MB.** This app had no storage bucket bound, so every file went into a
 *     D1 row, and a row holds about 2 MB. A CAD export is 6-12 MB, so the upload
 *     was refused at 1 MB. Files above a row are now kept in pieces and streamed
 *     back out whole — 10 MB is the ceiling, and the error names it.
 *  2. **A re-check checked less.** The browser reads the PDF text at the first
 *     verify. A re-check after "fix & re-check" had no text to read, so the
 *     checker could only judge the weight and the grade: a drawing that had just
 *     failed five checks came back as three passes and "the machine could not
 *     read this file". The text is now kept with the report and reused, so the
 *     second check is the same check as the first.
 *  3. **Verify was called "Accept" and did nothing else.** Verifying a drawing
 *     *is* Drawing approval, so the stage now follows it — once, with the
 *     verifier's name on the stage row and in the audit trail — and the file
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

/* ── two drawings, as text ────────────────────────────────────────────────
   The same shape the browser hands over after pdf.js has read a sheet: page
   size in points, and every text item with its position. Page 1 carries the
   title block and the bill of material, page 2 the views and dimensions.

   `broken` is the real 2-sheet export from the fixtures (12 checks, 5 fails,
   2 warnings). `clean` is its fixed twin — a drawing that passes everything —
   because a file can only be verified once the check has passed it. */
const PW = 1190.55;
const PH = 841.89;
const tb = (y, pairs) => pairs.map(([x, t]) => ({ x, y, t }));
const title = (drawingNo, sheetNo, extra = []) => [
  ...tb(150, [[660, 'SHEET SIZE A3']]),
  ...tb(130, [[660, `DRAWING NO. ${drawingNo}`]]),
  ...tb(110, [[660, `SHEET NO. ${sheetNo}`]]),
  ...tb(90, [[660, 'REV. NO. R2']]),
  ...tb(70, [[660, 'CLIENT NAME GREENFIELD INFRA']]),
  ...tb(50, [[660, 'DRAWING TITLE MODULE MOUNTING STRUCTURE']]),
  ...extra,
];

const cleanPages = () => [
  {
    w: PW, h: PH,
    items: [
      ...title('ARS-2627-01', '01 OF 02'),
      { x: 60, y: 320, t: 'ITEM NO.' }, { x: 140, y: 320, t: 'DESCRIPTION' }, { x: 380, y: 320, t: 'QTY' },
      { x: 60, y: 300, t: '1' }, { x: 140, y: 300, t: 'PLATE 10 THK' }, { x: 380, y: 300, t: '2' },
      { x: 60, y: 280, t: '2' }, { x: 140, y: 280, t: 'ANGLE 50X50X5' }, { x: 380, y: 280, t: '4' },
      { x: 60, y: 260, t: '3' }, { x: 140, y: 260, t: 'BOLT M16 X 60' }, { x: 380, y: 260, t: '12' },
      { x: 60, y: 200, t: 'MATERIAL CONFORMS TO IS 2062' },
      { x: 60, y: 180, t: 'All dimensions are in mm' },
    ],
  },
  {
    w: PW, h: PH,
    items: [
      ...title('ARS-2627-01', '02 OF 02'),
      { x: 300, y: 600, t: 'FRONT VIEW' }, { x: 650, y: 600, t: 'SIDE VIEW' },
      { x: 900, y: 600, t: 'TOP VIEW' }, { x: 300, y: 780, t: 'ISOMETRIC VIEW' },
      { x: 300, y: 560, t: '1200' }, { x: 500, y: 560, t: '450' },
      { x: 650, y: 560, t: '2400' }, { x: 820, y: 560, t: '300' },
      { x: 300, y: 400, t: '180' }, { x: 500, y: 400, t: '75' },
      { x: 700, y: 400, t: '60' }, { x: 820, y: 400, t: '25' },
    ],
  },
];

/** The fixture's own text, read the way the browser reads it. */
async function fixturePages() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(readFileSync(join(ROOT, 'scripts', 'fixtures', 'drawing-2page.pdf')));
  const doc = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const v = pg.view;
    const tc = await pg.getTextContent();
    pages.push({
      w: Math.round(v[2] - v[0]),
      h: Math.round(v[3] - v[1]),
      items: (tc.items || [])
        .filter((it) => it.str && it.str.trim())
        .map((it) => ({
          x: Math.round(it.transform[4] * 10) / 10,
          y: Math.round(it.transform[5] * 10) / 10,
          t: it.str.trim(),
        })),
    });
  }
  return pages;
}

const verify = (id, body) => call('POST', `/api/attachments/${id}/verify`, body);
const review = (id, body) => call('POST', `/api/attachments/${id}/review`, body);
const orderOf = async (id) => (await call('GET', '/api/bootstrap')).json.orders?.find((o) => o.id === id);

let server = null;

try {
  rmSync(PERSIST, { recursive: true, force: true });
  server = spawn(NODE, [WRANGLER, 'dev', '--config', 'wrangler.dev.jsonc', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', PERSIST], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: !WIN,
  });
  await waitForServer();

  console.log('a drawing the size of a real CAD export can be uploaded and opened');
  const setup = await call('POST', '/api/auth/setup', { email: 'owner@test.local', password: 'TestPass123!', name: 'Amol' });
  check(setup.status === 200, 'owner account created', `HTTP ${setup.status}`);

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

  // Deleting needs the person's own password — the archive rule from the next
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

  console.log('a re-check after a cancel is the full check, not the leftovers');
  const fixture = new Uint8Array(readFileSync(join(ROOT, 'scripts', 'fixtures', 'drawing-2page.pdf')));
  const badUp = await upload('drawing.pdf', fixture, orderId);
  const first = await verify(badUp.first.id, { weightKg: 1240, grade: 'E250', pages: await fixturePages() });
  const firstChecks = first.json.report?.checks || [];
  const full = firstChecks.length;
  const fails = first.json.report?.fails;
  check(full >= 12 && fails === 5, 'the first check reads the whole sheet', `${full} checks, ${fails} fails`);

  // The cancel: the browser has no file to send back the second time.
  const second = await verify(badUp.first.id, { weightKg: 1240, grade: 'E250' });
  const secondChecks = second.json.report?.checks || [];
  const sameIds = (a, b) => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.level === b[i].level);
  check(sameIds(firstChecks, secondChecks) && second.json.report?.fails === fails,
    'the re-check asks exactly the same questions', `${secondChecks.length} checks, ${second.json.report?.fails} fails`);
  check(!(second.json.report?.checks || []).some((c) => /could not read this file/i.test(c.title)),
    'and does not fall back to "the machine could not read this file"');

  console.log('verifying a drawing is the Drawing approval, and it says who did it');
  const cleanUp = await upload('clean-drawing.pdf', bigPdf(4096), orderId);
  const judged = await verify(cleanUp.first.id, { weightKg: 1240, grade: 'E250', pages: cleanPages() });
  const cleanStatus = (judged.json.attachments || []).find((a) => a.id === cleanUp.first.id)?.status;
  check(judged.json.report?.fails === 0 && cleanStatus === 'verified', 'a clean drawing passes the check',
    `${(judged.json.report?.checks || []).length} checks, status ${cleanStatus}`);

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

  console.log('the file list offers a look before a download, and the words match the job');
  const ui = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  check(/\/file\?view=1"[^>]*target="_blank"/.test(ui), 'every row has a View that opens in a new tab');
  check(/href="\/api\/attachments\/\$\{esc\(f\.id\)\}\/file" download/.test(ui), 'Download is still there beside it');
  check(/data-act="file-ok"[\s\S]{0,400}?>Verify</.test(ui), 'the button says Verify');
  check(/title="Send it back with a reason">Send back</.test(ui), 'and its counterpart says Send back');
  check(!/Looks right/.test(ui) && !/Accepted by/.test(ui), 'no "Looks right" / "Accepted by" is left behind');
  check(/Verified by \$\{who\}/.test(ui), 'a verified file says who verified it');
} catch (e) {
  bad('the smoke itself ran', String(e && e.message).slice(0, 200));
} finally {
  stopTree(server);
  rmSync(PERSIST, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} failed` : '\nall ok');
process.exit(failed ? 1 : 0);
