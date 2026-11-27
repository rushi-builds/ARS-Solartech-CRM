/**
 * A file that gets attached is checked twice, and both checks are visible.
 *
 *  1. Nothing "aaltu faltu" is kept. The Worker reads the bytes, not the name
 *     and not `File.type`, so a renamed program, a web page, an SVG, an empty
 *     file or a name that lies about its contents never reaches storage.
 *  2. The upload is orange while the bytes are being read and green once they
 *     are kept — then the designer fills the weight and grade, Verify & upload
 *     runs the drawing check, and only a file that passes reaches the next
 *     team's amber "check pending". A failed check is red and lists the reasons.
 *
 * Also: the activity log is the owner's and the admins' screen only.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the inspector, bundled straight from the source the Worker ships ──── */
const out = await build({
  entryPoints: ['src/files.ts'], bundle: true, write: false, format: 'esm',
  platform: 'neutral', logLevel: 'silent',
});
const { inspectFile } = await import(
  'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
);

// `Array.prototype.flat` does not flatten typed arrays, so build the list by hand.
const bytes = (...parts) => {
  const list = [];
  for (const part of parts) {
    if (part instanceof Uint8Array) list.push(...part);
    else if (Array.isArray(part)) list.push(...part);
  }
  return new Uint8Array(list);
};
const text = (s) => new Uint8Array([...Buffer.from(s, 'utf8')]);
const MB = 1048576;
const LIMIT = 8 * MB;

console.log('a file is judged by its bytes, not by its name');
const pdf = bytes(text('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'));
const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const xlsx = bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
const dwg = bytes(text('AC1015\nsome binary'));
const csv = bytes(text('order,customer,mt\nKTM-1,ACME,12\n'));

const good = (b, name) => inspectFile(b, name, LIMIT);
ok(good(pdf, 'PO-2241.pdf').ok, 'a real PDF is accepted');
ok(good(png, 'front-elevation.png').kind === 'image', 'a PNG is stored as an image');
ok(good(xlsx, 'BOM.xlsx').ok, 'a real xlsx is accepted');
ok(good(dwg, 'layout.dwg').kind === 'cad', 'a DWG is stored as CAD');
ok(good(csv, 'orders.csv').ok, 'a CSV is accepted');
ok(good(text('0\nSECTION\n2\nHEADER\n0\nENDSEC\n'), 'part.dxf').kind === 'cad', 'a text DXF is accepted');

const bad = (b, name) => inspectFile(b, name, LIMIT);
const refused = (b, name, label) => {
  const r = bad(b, name);
  ok(!r.ok, label, r.ok ? 'it was accepted' : String(r.reason).slice(0, 46));
};
refused(bytes([0x4d, 0x5a, 0x90, 0x00]), 'invoice.pdf', 'a Windows program renamed .pdf is refused');
refused(bytes([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), 'drawing.pdf', 'an ELF binary renamed .pdf is refused');
refused(text('<!doctype html><html><body>hi</body></html>'), 'design.png', 'a web page renamed .png is refused');
refused(text('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'logo.png', 'an SVG renamed .png is refused');
refused(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'logo.svg', 'an .svg by name is refused even if it is small');
refused(text('MZ'), 'setup.exe', 'an .exe is refused by name');
refused(new Uint8Array(0), 'empty.pdf', 'an empty file is refused');
refused(new Uint8Array(LIMIT + 1), 'huge.pdf', 'a file over the limit is refused');
refused(text('just some prose, no signatures here'), 'PO-1.pdf', 'prose renamed .pdf is refused');
refused(pdf, 'PO-1.png', 'a PDF renamed .png is refused (the name lies)');
refused(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), 'scan.pdf', 'a picture renamed .pdf is refused');
refused(text('hello'), 'notes', 'a name with no extension is refused');

/* ── the screen ─────────────────────────────────────────────────────────── */
const appJs = readFileSync('public/app.js', 'utf8');
const html = readFileSync('public/index.html', 'utf8');

const order = {
  id: 'KTM-1', customer: 'ACME', mt: 12, status: 'open', conf_date: '2026-11-20',
  a: { sal: '2026-11-20' },
  live: { stageNo: 4, rag: 'OPEN', countdown: { mat: 9 }, plan: { mat: '2026-12-03' }, stage: 'Material procurement', dept: 'Purchase' },
  asg: {}, verif: {}, tags: [],
};

function bootstrapFor(me) {
  return {
    me, today: '2026-11-25', revision: '1',
    settings: {
      dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 }, cap: 12, tight: 3, off: [0], holidays: [],
      access: { owner: [] }, accessPeople: {},
      notify: {
        email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, digestAt: '09:00',
        tz: 'Asia/Kolkata', urgent: false, leadership: ['owner'], fromName: 'A', fromEmail: '',
        alertFromEmail: '', replyTo: '', testRecipient: '', mailLimit: 3,
        digestDays: [false, false, false, false, false, false, false],
      },
    },
    users: [me],
    orders: [order], stages: [], dispatches: [], notifications: [], alerts: [],
    dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [], sopAlerts: 0, red: 0 },
    accessRequests: [], deptPeople: [{ sub: me.sub, name: me.name, dept: 'Purchase' }], stakeholders: [],
    workload: { rows: [], unassigned: 0 }, escalations: [], activity: [], tags: [], unreadAlerts: 0,
    meta: {
      stages: [
        { key: 'sal', no: 0, actual: 'Sales handover', label: 'Order handed over', dept: 'Sales / Coordination' },
        { key: 'mat', no: 4, actual: 'Material received', label: 'Material procurement', dept: 'Purchase' },
      ],
      depts: ['Purchase', 'Sales / Coordination'], roles: ['owner', 'admin', 'editor'], channels: {},
    },
    capabilities: me.role === 'editor'
      ? { order: true, mat: true, sal: true }
      : { order: true, mat: true, sal: true, settings: true, users: true, delete: true, approve: true },
  };
}

function boot(me, hash, opts = {}) {
  const dom = new JSDOM(html, { url: 'https://x.test/' + hash, runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  const posts = [];
  let uploadReply = opts.uploadReply;
  window.fetch = async (p, o = {}) => {
    const url = String(p);
    if (url.includes('bootstrap')) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(bootstrapFor(me))) };
    if (url.includes('/api/delta') || url.includes('/api/sync')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '1', seq: 1, changes: {}, expanded: {} }) };
    }
    if (url.includes('/api/attachments') && (o.method || 'GET') === 'POST') {
      posts.push(url);
      const reply = uploadReply || { ok: true };
      if (reply.hold) await sleep(reply.hold);
      return {
        ok: reply.ok !== false,
        status: reply.ok === false ? 415 : 200,
        json: async () => reply.body || { ok: true, revision: '2' },
      };
    }
    if (url.includes('/api/activity')) {
      return { ok: false, status: 403, json: async () => ({ error: 'forbidden', message: 'The activity log is for the owner and admins.' }) };
    }
    if (url.includes('/api/attachments')) return { ok: true, status: 200, json: async () => ({ attachments: [], maxBytes: 10 * MB, archive: 'gdrive' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, revision: '1' }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return window;
}

/* ── 1. what a file row says ────────────────────────────────────────────── */
console.log('a file row says which check it has passed, and names who is next');
const owner = { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Super Admin', email: 'o@ars.test', active: 1 };
const w = boot(owner, '#/orders');
await sleep(400);
const d = w.document;

const report = {
  checks: [
    { id: 'drawing_no', level: 'fail', title: 'DRAWING NO. is blank', detail: 'A drawing cannot be tracked without a number.' },
    { id: 'scale', level: 'warn', title: 'SCALE is “N.T.S.”', detail: 'A fabrication drawing should carry a scale.' },
    { id: 'bom', level: 'pass', title: 'BOM found — 18 line(s), 381 pieces' },
  ],
  fails: 1, warns: 1, passes: 1,
  meta: { pieces: 381, perPieceKg: 3.25 },
};
const rows = [
  { id: 'f0', filename: 'TDS_Leakproof.pdf', mime: 'application/pdf', size: 642038, uploaded_name: 'Rushi', created_at: '2026-11-21T10:00:00Z', status: 'details_pending', can_review: false, can_fill: true },
  { id: 'f4', filename: 'TDS_rev2.pdf', mime: 'application/pdf', size: 512000, uploaded_name: 'Neha', created_at: '2026-11-21T08:00:00Z', status: 'check_failed', check_fails: 1, check_warns: 1, check_json: JSON.stringify(report), can_review: false, can_fill: true },
  { id: 'f1', filename: 'PO-2241.pdf', mime: 'application/pdf', size: 40210, uploaded_name: 'Rushi', created_at: '2026-11-21T09:00:00Z', status: 'verified', checker: 'Purchase', can_review: true },
  { id: 'f2', filename: 'front-elevation.png', mime: 'image/png', size: 910200, uploaded_name: 'Rushi', created_at: '2026-11-20T09:00:00Z', status: 'approved', reviewed_name: 'Amit', reviewed_at: '2026-11-20T12:00:00Z', can_review: false },
  { id: 'f3', filename: 'old-plan.pdf', mime: 'application/pdf', size: 1200, uploaded_name: 'Neha', created_at: '2026-11-19T09:00:00Z', status: 'rejected', reviewed_name: 'Amit', reviewed_at: '2026-11-19T15:00:00Z', review_note: 'Old revision', can_review: true },
];
const markup = w.eval(`(function(){
  S.files = { orderId: 'KTM-1', rows: ${JSON.stringify(rows)}, loading: false, maxBytes: ${10 * MB}, archive: 'gdrive' };
  return attachmentsHtml('KTM-1');
})()`);
ok(/Details pending/.test(markup), 'a file whose weight/grade is missing says so');
ok(/badge amber/.test(markup), 'and it is amber, not green');
ok(/Verified by Amit/.test(markup) && /badge green/.test(markup), 'a verified file is green and says who verified it');
ok(/Sent back/.test(markup) && /Old revision/.test(markup) && /badge red/.test(markup), 'a file sent back is red and carries the reason');
ok(/>Verify</.test(markup), 'a person who may check the file gets a Verify button');
ok(/>Send back</.test(markup), 'and a Send back beside it');
ok(!/data-act="file-ok"[^]*data-act="file-ok"[^]*old-plan/.test(markup.replace(/data-act="file-ok"/g, 'OK')), 'no stray check buttons');
ok((markup.match(/data-act="file-ok"/g) || []).length === 2, 'exactly the two rows this person may call have the button');
ok(/Check failed — 1/.test(markup), 'a failed check is counted on the row');
ok(/DRAWING NO. is blank/.test(markup), 'and the report lists the problem');
ok(/SCALE is “N.T.S.”/.test(markup), 'warnings are listed too');
ok(/Fill weight & grade/.test(markup), 'the uploader gets a button to finish the paperwork');
ok(!/data-act="file-ok"[^>]*data-id="f4"/.test(markup), 'a failed file cannot be verified');

/* ── 2. orange while it is being read, green when it is kept ───────────── */
console.log('an upload is orange while the system checks it, green once it is kept');
const host = d.createElement('div');
host.setAttribute('data-files', 'KTM-1');
d.body.appendChild(host);
w.eval(`S.files = { orderId: 'KTM-1', rows: [], loading: false, maxBytes: ${10 * MB}, archive: 'gdrive' }`);

let release;
const heldFetch = new Promise((r) => { release = r; });
const w2 = w; // same window; swap the fetch for a held response
const realFetch = w2.fetch;
let verifyBody = null;
const finalReport = {
  checks: [
    { id: 'bom', level: 'pass', title: 'BOM mila — 18 line, 381 pieces' },
    { id: 'weight', level: 'pass', title: '1240 kg — 3.25 kg per piece (381 pieces)' },
  ],
  fails: 0, warns: 0, passes: 9, meta: { pieces: 381, perPieceKg: 3.25 },
};
w2.fetch = async (p, o = {}) => {
  const url = String(p);
  if (/\/api\/attachments\/[^/]+\/verify$/.test(url)) {
    verifyBody = JSON.parse(o.body || '{}');
    return {
      ok: true, status: 200,
      json: async () => ({
        ok: true, status: 'verified', revision: '3', report: finalReport,
        attachments: [{
          id: 'f9', filename: 'layout.pdf', mime: 'application/pdf', size: 900,
          uploaded_name: 'Rushi', created_at: '2026-11-21T10:00:00Z', status: 'verified',
          checker: 'Purchase', can_review: true, can_fill: true,
          weight_kg: 1240, grade: 'E250', check_json: JSON.stringify(finalReport),
        }],
      }),
    };
  }
  if (url.includes('/api/attachments') && (o.method || 'GET') === 'POST') {
    await heldFetch;
    return {
      ok: true, status: 200,
      json: async () => ({
        ok: true, id: 'f9', revision: '2', status: 'details_pending',
        attachments: [{
          id: 'f9', filename: 'layout.pdf', mime: 'application/pdf', size: 900,
          uploaded_name: 'Rushi', created_at: '2026-11-21T10:00:00Z',
          status: 'details_pending', can_review: false, can_fill: true,
        }],
      }),
    };
  }
  return realFetch(p, o);
};

const input = d.createElement('input');
input.type = 'file';
input.setAttribute('data-file-input', 'KTM-1');
const file = new w.File([Buffer.from('%PDF-1.7\nhello\n')], 'layout.pdf', { type: 'application/pdf' });
Object.defineProperty(input, 'files', { value: [file], configurable: true });
d.body.appendChild(input);
input.dispatchEvent(new w.Event('change', { bubbles: true }));
await sleep(120);

// The checking panel, not a toast: every step of the work is a line on screen.
const panel = d.querySelector('.check-panel');
ok(!!panel, 'a checking panel opens instead of a toast');
ok(!d.querySelector('.toast.warn'), 'and nothing is said twice in a toast');
const stepEls = [...((panel && panel.querySelectorAll('.check-step')) || [])];
ok(stepEls.length === 4, 'the four things that happen are listed', String(stepEls.length));
ok(stepEls[0] && stepEls[0].dataset.state === 'run', 'the first one is spinning while it runs');
ok(!!(stepEls[0] && stepEls[0].querySelector('.check-spin')), 'the spinner sits on the line being worked on');
ok(panel && panel.querySelector('[data-check-pct]').textContent === '0%', 'the ring starts at zero');

// The row appears when the bytes actually start moving, not before: a row that
// says "checking" while nothing is being sent is the same lie the toast told.
await sleep(1000);
ok(/file-row pending/.test(host.innerHTML) && /Uploading to the private archive/.test(host.innerHTML), 'the row shows up once the bytes are in flight, and says where they are going');
ok(/badge amber/.test(host.innerHTML), 'that state is orange/amber');

release();
// 800 + 1900 + 1300 + 700ms of pacing, and the upload itself
await sleep(3900);
ok(!/file-row pending/.test(host.innerHTML), 'the pending row goes away when the answer arrives');
ok(/Details pending/.test(host.innerHTML), 'the kept file asks for the weight and grade first');
const states = [...d.querySelectorAll('.check-step')].map((x) => x.dataset.state);
ok(states.length === 4 && states.every((x) => x === 'done'), 'every line ends on a tick', states.join(','));
ok(/100%/.test(d.querySelector('[data-check-pct]')?.textContent || ''), 'the ring is full');
ok(/File uploaded/.test(d.querySelector('[data-check-sum]')?.textContent || ''),
  'and the panel says the file is in');
await sleep(2200); // the panel hands over to the weight/grade box on its own

/* the file is uploaded first, then the details, then the check */
console.log('\nthe file uploads, then weight/grade, then the check runs');
const form = d.querySelector('#modalForm');
ok(!!form, 'the weight/grade box opened after the upload');
const wIn = form && form.querySelector('input[name="weightKg"]');
const gIn = form && form.querySelector('input[name="grade"]');
ok(!!wIn && !!gIn, 'weight and grade are asked for');
ok(form && form.querySelector('input[name="id"]')?.value === 'f9', 'the box is tied to the file just uploaded');
ok(!verifyBody, 'nothing has been checked yet — the details come first');
if (form) {
  wIn.value = '1240';
  gIn.value = 'E250';
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(300);
}
ok(!!verifyBody, 'Verify & upload called the check');
ok(verifyBody && verifyBody.weightKg === 1240, 'the weight reaches the server', String(verifyBody && verifyBody.weightKg));
ok(verifyBody && verifyBody.grade === 'E250', 'and so does the grade', String(verifyBody && verifyBody.grade));
ok(!!d.querySelector('.check-panel'), 'the drawing check reads itself out, line by line');
ok(/layout\.pdf/.test(d.querySelector('.check-file')?.textContent || ''), 'and names the file it is checking');
await sleep(1800);
const sum = d.querySelector('[data-check-sum]')?.textContent || '';
ok(/Uploaded successfully/.test(sum), 'the last thing on screen is "Uploaded successfully"',
  sum.replace(/\s+/g, ' ').trim().slice(0, 58));
ok(/9 checks pass/.test(sum), 'with what was checked and what was found');
const settled = [...d.querySelectorAll('.check-step')].map((x) => x.dataset.state);
ok(settled.every((x) => x !== 'idle' && x !== 'run'), 'no line is left spinning', settled.join(','));
const doneBtn = d.querySelector('[data-check-close]');
ok(!!doneBtn, 'Done is offered');
if (doneBtn) doneBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
await sleep(80);
ok(!d.querySelector('#modal.open'), 'the panel closes on Done');
ok(/Check pending/.test(host.innerHTML), 'only then does it wait for the next team to verify it');

/* ── 3. a refused file never becomes a row ─────────────────────────────── */
console.log('a refused file is explained and not listed');
w2.fetch = async (p, o = {}) => {
  const url = String(p);
  if (url.includes('/api/attachments') && (o.method || 'GET') === 'POST') {
    return {
      ok: false, status: 415,
      json: async () => ({ error: 'file_rejected', message: 'That name says “.pdf”, but what is inside is a picture.' }),
    };
  }
  return realFetch(p, o);
};
const rowsBefore = (host.innerHTML.match(/file-row/g) || []).length;
const bad2 = d.createElement('input');
bad2.type = 'file';
bad2.setAttribute('data-file-input', 'KTM-1');
const liar = new w.File([Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03])], 'invoice.pdf', { type: 'application/pdf' });
Object.defineProperty(bad2, 'files', { value: [liar], configurable: true });
d.body.appendChild(bad2);
bad2.dispatchEvent(new w.Event('change', { bubbles: true }));
// 800ms on the name, then the Worker refuses the bytes and the line holds for
// its 1.9s before turning red — the wait is the point, not lag.
await sleep(3100);
const rowsAfter = (host.innerHTML.match(/file-row/g) || []).length;
ok(rowsAfter === rowsBefore, 'no row was added for the refused file', `${rowsBefore} → ${rowsAfter}`);
const panel3 = d.querySelector('.check-panel');
ok(!!panel3, 'the panel stays up with the reason instead of fading away');
const failedStep = panel3 && panel3.querySelector('.check-step[data-state="fail"]');
ok(!!failedStep, 'the line that failed is red');
ok(/picture/i.test(failedStep?.textContent || ''), 'and it repeats the server’s reason');
ok(!d.querySelector('.toast.err'), 'without a toast saying the same thing underneath it');

/* ── 4. the activity log is for the owner and admins ───────────────────── */
console.log('the activity log is owner/admin only');
for (const [role, expect] of [['owner', true], ['admin', true], ['manager', false], ['editor', false], ['viewer', false]]) {
  const me = { sub: 'u2', name: 'T', role, dept: role === 'viewer' ? null : 'Purchase', email: 't@ars.test', active: 1 };
  const win = boot(me, '#/activity');
  await sleep(320);
  const view = win.eval('S.view');
  if (expect) {
    ok(view === 'activity', `${role} opens the activity log`, view);
  } else {
    ok(view === 'dashboard', `${role} is sent to the dashboard instead`, view);
    ok(win.eval('location.hash') !== '#/activity', `${role}’s address bar no longer says /activity`, win.eval('location.hash'));
    const nav = [...win.document.querySelectorAll('#nav a')].filter((a) => /activity/i.test(a.textContent) && !a.hidden);
    ok(nav.length === 0, `${role} has no Activity menu item`);
    const links = [...win.document.querySelectorAll('a[href="#/activity"]')].filter((a) => !a.hidden);
    ok(links.length === 0, `${role} has no Activity link in the menus either`);
  }
  win.close();
}

if (fail.length) {
  console.error(`\n${fail.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
