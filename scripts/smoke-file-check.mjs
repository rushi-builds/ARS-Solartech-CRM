/**
 * A file that gets attached is checked twice, and both checks are visible.
 *
 *  1. Nothing "aaltu faltu" is kept. The Worker reads the bytes, not the name
 *     and not `File.type`, so a renamed program, a web page, an SVG, an empty
 *     file or a name that lies about its contents never reaches storage.
 *  2. The upload is orange while the bytes are being read and a plain file row
 *     once they are kept. One checklist panel scans it ONCE - the name, the
 *     bytes, this order and the row - and there is no form behind it: no weight,
 *     no grade, no second report. The one decision left is a person's: Verify
 *     (which finishes Drawing approval) or Send back with a reason. A refusal is
 *     a red line in that panel, and no row is added.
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
    // The screens are ticks now (`page_*`) and the trail is one of them: the
    // Activity page belongs to the admin and the owner only, which is what the
    // checks below are about.
    capabilities: {
      order: true, mat: true, sal: true,
      ...(me.role === 'editor' ? {} : { settings: true, users: true, delete: true, approve: true }),
      page_dashboard: true, page_orders: true, page_dispatch: true, page_reports: true,
      page_customers: true, page_capacity: true, page_analytics: true, page_settings: true,
      page_users: me.role !== 'editor',
      page_activity: me.role === 'owner' || me.role === 'admin',
      page_sessions: me.role === 'owner' || me.role === 'admin',
    },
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

const rows = [
  { id: 'f1', filename: 'PO-2241.pdf', mime: 'application/pdf', size: 40210, uploaded_name: 'Rushi', created_at: '2026-11-21T09:00:00Z', status: 'uploaded', checker: 'Purchase', can_review: true },
  // Rows written by the old two-step flow still exist in a live workspace. They
  // are waiting for exactly the same person, so they must not be stranded.
  { id: 'f0', filename: 'TDS_Leakproof.pdf', mime: 'application/pdf', size: 642038, uploaded_name: 'Rushi', created_at: '2026-11-21T10:00:00Z', status: 'details_pending', can_review: true },
  { id: 'f4', filename: 'TDS_rev2.pdf', mime: 'application/pdf', size: 512000, uploaded_name: 'Neha', created_at: '2026-11-21T08:00:00Z', status: 'check_failed', can_review: true },
  { id: 'f2', filename: 'front-elevation.png', mime: 'image/png', size: 910200, uploaded_name: 'Rushi', created_at: '2026-11-20T09:00:00Z', status: 'approved', reviewed_name: 'Amit', reviewed_at: '2026-11-20T12:00:00Z', can_review: false },
  { id: 'f3', filename: 'old-plan.pdf', mime: 'application/pdf', size: 1200, uploaded_name: 'Neha', created_at: '2026-11-19T09:00:00Z', status: 'rejected', reviewed_name: 'Amit', reviewed_at: '2026-11-19T15:00:00Z', review_note: 'Old revision', can_review: true },
];
const markup = w.eval(`(function(){
  S.files = { orderId: 'KTM-1', rows: ${JSON.stringify(rows)}, loading: false, maxBytes: ${10 * MB}, archive: 'gdrive' };
  return attachmentsHtml('KTM-1');
})()`);
ok(/Awaiting verify|Verification overdue/.test(markup), 'a stored file waits for its one human decision');
ok(/badge amber|badge red/.test(markup), 'and it is amber or red, never green');
ok(/Purchase has to look at it/.test(markup), 'and it names the team that owns the next step');
// The clock is back on the row: a decision has a date, and the date is the
// plant's own two working days, not a number somebody typed.
ok(/Verify by \d{2} \w{3} \d{2}|Was due \d{2} \w{3} \d{2}/.test(markup),
  'and the wait has a date on it');
ok((markup.match(/Verify by/g) || []).length + (markup.match(/Verification overdue/g) || []).length === 3,
  'a row from the old flow carries the same clock, and is not stranded',
  String((markup.match(/Verify by/g) || []).length + (markup.match(/Verification overdue/g) || []).length));
ok(/Verified by Amit/.test(markup) && /badge green/.test(markup), 'a verified file is green and says who verified it');
ok(/Sent back/.test(markup) && /Old revision/.test(markup) && /badge red/.test(markup), 'a file sent back is red and carries the reason');
ok(/>Verify</.test(markup), 'a person who may check the file gets a Verify button');
ok(/>Send back</.test(markup), 'and a Send back beside it');
ok((markup.match(/data-act="file-ok"/g) || []).length === 4,
  'exactly the four rows awaiting a decision have the button',
  String((markup.match(/data-act="file-ok"/g) || []).length));
ok(!/data-act="file-ok"[^>]*data-id="f2"/.test(markup), 'a file already verified is not offered again');
ok(!/Fill weight & grade|Fix & re-check|Check failed|DRAWING NO\./.test(markup),
  'no weight / grade / report wording is left on any row');
const closedMarkup = w.eval(`(() => {
  const before = S.d.orders[0];
  S.d.orders[0] = { ...before, status: 'closed' };
  const html = attachmentsHtml('KTM-1');
  S.d.orders[0] = before;
  return html;
})()`);
ok(!/data-act="file-ok"|data-act="file-no"/.test(closedMarkup),
  'a closed order shows no file review actions');
const completeMarkup = w.eval(`(() => {
  const before = S.d.orders[0];
  S.d.orders[0] = { ...before, a: { sal: '2026-11-20', des: '2026-11-21', apr: '2026-11-22',
    mat: '2026-11-23', pf: '2026-11-24', qc: '2026-11-25', dsp: '2026-11-26' },
    live: { ...before.live, rag: 'CLOSED' } };
  const html = attachmentsHtml('KTM-1');
  S.d.orders[0] = before;
  return html;
})()`);
ok(!/data-act="file-ok"|data-act="file-no"/.test(completeMarkup),
  'a workflow-complete order shows no file review actions');

/* ── 2. one click: an upload, and then a file ──────────────────────────── */
console.log('an upload is one click - a moving row while the bytes go, then a file');
const host = d.createElement('div');
host.setAttribute('data-files', 'KTM-1');
d.body.appendChild(host);
w.eval(`S.files = { orderId: 'KTM-1', rows: [], loading: false, maxBytes: ${10 * MB}, archive: 'gdrive' }`);

let release;
const heldFetch = new Promise((r) => { release = r; });
const w2 = w; // same window; swap the fetch for a held response
const realFetch = w2.fetch;
let verifyBody = null;
w2.fetch = async (p, o = {}) => {
  const url = String(p);
  if (/\/api\/attachments\/[^/]+\/verify$/.test(url)) {
    verifyBody = JSON.parse(o.body || '{}');
    return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
  }
  if (url.includes('/api/attachments') && (o.method || 'GET') === 'POST') {
    await heldFetch;
    return {
      ok: true, status: 200,
      json: async () => ({
        ok: true, id: 'f9', revision: '2', status: 'uploaded', checker: 'Purchase',
        attachments: [{
          id: 'f9', filename: 'layout.pdf', mime: 'application/pdf', size: 900,
          uploaded_name: 'Rushi', created_at: '2026-11-21T10:00:00Z', status: 'uploaded',
          checker: 'Purchase', can_review: true,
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

// The row shows up when the bytes actually start moving, not before.
await sleep(1000);
ok(/file-row pending/.test(host.innerHTML) && /Uploading to the private archive/.test(host.innerHTML),
  'the row shows up once the bytes are in flight, and says where they are going');
ok(/badge amber/.test(host.innerHTML), 'that state is orange/amber');
// The circle with the clock in it, the way the row used to show it: one pass,
// and it settles into the file's final state when the answer lands.
ok(/class="file-ring"/.test(host.innerHTML), 'a ring in place of the kind cell while it uploads');
ok(/class="ring-track"/.test(host.innerHTML) && /class="ring-sweep"/.test(host.innerHTML),
  'two circles - the track and the sweep that turns');
ok(/class="ring-t">\d+s</.test(host.innerHTML), 'with the real seconds in the middle',
  (/class="ring-t">([^<]*)</.exec(host.innerHTML) || [])[1]);
ok(/Uploading/.test(host.innerHTML) && !/· \d+s/.test(host.innerHTML),
  'the seconds are in the ring, not repeated in the sentence beside it');
// The checklist scan the shop asked for: one panel, opened with the upload and
// closed when the answer lands - not a second screen to sit through afterwards.
ok(!!d.querySelector('.check-panel'), 'the one checklist scan is on screen while the bytes go up');
ok([...d.querySelectorAll('.check-step')].length === 4,
  'with four lines, one per check that really runs', String(d.querySelectorAll('.check-step').length));
ok(!d.querySelector('.check-step input, .check-step select'),
  'and nothing to fill in on any of them');
ok(!/%/.test(host.innerHTML), 'no invented percentage on the row - the clock is the real one');

release();
await sleep(400);
ok(!/file-row pending/.test(host.innerHTML) && !/file-ring/.test(host.innerHTML),
  'the pending row and its ring go away when the answer arrives - one scan, then the verdict');
ok(/Awaiting verify|Verification overdue/.test(host.innerHTML) && /Purchase has to look at it/.test(host.innerHTML),
  'and the file is on the order, waiting for the next team');
ok(/Verify by \d{2} \w{3} \d{2}|Was due \d{2} \w{3} \d{2}/.test(host.innerHTML),
  'with the verification date on the row');
ok(!verifyBody, 'nothing asked for a weight, a grade or a check');
const panels = [...d.querySelectorAll('.check-step')];
ok(panels.length === 4 && panels.every((li) => li.dataset.state === 'done' || li.dataset.state === 'warn'),
  'every line of the scan settled on a tick, none left spinning',
  panels.map((li) => li.dataset.state).join(','));
ok(/Purchase can verify it/.test(d.querySelector('[data-check-sum]')?.textContent || ''),
  'and the panel names who verifies it next',
  (d.querySelector('[data-check-sum]')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70));
const doneBtn = d.querySelector('[data-check-close]');
if (doneBtn) doneBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
await sleep(80);
ok(!d.querySelector('.check-panel'), 'Done closes it, and the row behind is already the file');
ok(!d.querySelector('#modal.open'), 'the order is still the screen you are looking at');
ok(w.eval('typeof FILES_HELD') === 'undefined', 'nothing is held in memory waiting for a second step');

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
await sleep(400);
const rowsAfter = (host.innerHTML.match(/file-row/g) || []).length;
ok(rowsAfter === rowsBefore, 'no row was added for the refused file', `${rowsBefore} → ${rowsAfter}`);
const redLine = [...d.querySelectorAll('.check-step[data-state="fail"]')]
  .map((li) => li.textContent).join(' ');
ok(/picture/i.test(redLine), 'the refusal is a red line, in the words the server used',
  redLine.replace(/\s+/g, ' ').trim().slice(0, 70));
ok(/Not attached/.test(d.querySelector('[data-check-sum]')?.textContent || ''),
  'and the panel says plainly that nothing was attached');
const closeIt = d.querySelector('[data-check-close]');
if (closeIt) closeIt.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
await sleep(60);
ok(!d.querySelector('.check-panel'), 'with no panel left over');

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
