/**
 * Every act in the app, held to the same promise: the screen moves on the
 * press, not on the answer.
 *
 * "Mark done is fast now" is not the same as "everything is fast". This walks
 * every write in the actions table - all 170 of them - and asks one question of
 * each: is there a paint before the first `await`? A write that waits for the
 * Worker before it shows anything is exactly the second of dead screen the shop
 * complained about, and it does not matter whether the row is a stage, a note, a
 * holiday or a switch on the Users screen.
 *
 * Two things are allowed to paint by hand instead of through `optimistic()`:
 *  · code that writes the record and repaints itself (a note thread, a file card),
 *  · a job rather than a click - a test mail, a backfill, a whole-run digest.
 *    Those must say `Working at once:` AND answer the press (disable the button
 *    or toast) before they wait, so the screen is never the thing that is slow.
 */
import { readFileSync } from 'node:fs';

const src = readFileSync('public/app.js', 'utf8');
const problems = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) problems.push(label);
};

/* ── read the actions table, entry by entry ────────────────────────────── */
function actionsBody(text) {
  const start = text.indexOf('const ACTIONS = {');
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error('ACTIONS has no end');
}

const body = actionsBody(src);
const entries = [];
const re = /\n  '([a-z0-9-]+)':\s*(async\s*)?\(([^)]*)\)\s*=>\s*/g;
let m;
while ((m = re.exec(body))) entries.push({ name: m[1], at: m.index, args: m[3] || '' });

const acts = entries.map((e, i) => ({
  name: e.name,
  args: e.args,
  text: body.slice(e.at, i + 1 < entries.length ? entries[i + 1].at : body.length),
}));

ok(acts.length > 150, 'the actions table is read whole', `${acts.length} acts`);

const WRITE = /apiWithDelta\(|\bapi\(|\bpost\(|\bdel\(|api\b/;
// A paint is any of the app's own ways of moving a record on the spot. `toast`
// and `render` are here because a few acts (a link being copied, a device being
// signed out) answer the press in words rather than in rows, and words on the
// same frame are still an answer.
const PAINT_BEFORE = /optimistic\(|paintThen\(|previewStage\(|previewOrderHold\(|previewPatch\(|decideRequestLocally\(|paintFiles\(|closeModal\(|classList\.toggle\(|toast\(|render\(\)|refreshAccessCard\(\)/;
// Answering the press can be a toast, a disabled button, or a line of text that
// changes under the pointer - all three are the screen saying "taken".
// `el.disabled = true` guarded by an `if` is still the press being answered, so
// the guard is stripped before the pattern looks - otherwise the only way to
// pass is to write the unguarded form, and an unguarded field is a crash the
// moment the element is gone.
const ANSWERED = /toast\(|el\.disabled\s*=\s*true|textContent\s*=/;
const LONG = /Working at once:/;

const writes = acts.filter((a) => WRITE.test(a.text));
ok(writes.length > 60, 'most of the app writes something', `${writes.length} writes of ${acts.length} acts`);

const waiters = [];
const jobs = [];
for (const a of writes) {
  const firstAwait = a.text.search(/\bawait\b/);
  if (firstAwait < 0) continue;                       // validation that returns early
  const paint = a.text.search(PAINT_BEFORE);
  const long = LONG.test(a.text);
  const answered = ANSWERED.test(a.text.slice(0, firstAwait).replace(/if\s*\(\s*el\s*\)\s*/g, ''));
  if (paint >= 0 && paint < firstAwait) continue;      // paints first: the point of the test
  if (long && answered) { jobs.push(a.name); continue; }
  waiters.push(a.name);
}

ok(waiters.length === 0, 'no act waits for the answer before it shows anything',
  waiters.length ? 'WAITERS: ' + waiters.join(' | ') : 'every write paints first');
console.log(`       (${jobs.length} declared as jobs: ${jobs.join(', ')})`);

/* ── the ones the shop presses all day, named one by one ───────────────── */
const daily = ['stage-set', 'stage-clear', 'stage-reopen', 'stage-changes', 'stage-hold', 'stage-resume',
  'stage-claim', 'stage-start-first', 'stage-request', 'look-approve', 'order-hold', 'order-hold-release',
  'add-note', 'del-note', 'untag-order', 'del-dispatch', 'delete-order', 'toggle-user', 'approve-order',
  'add-holiday', 'del-holiday', 'alerts-read-all', 'alert-read', 'alert-dismiss', 'alerts-clear',
  'save-settings', 'save-company', 'mail-save', 'save-stakeholders',
  'add-access-key', 'del-access-key', 'del-access-role', 'req-approve', 'req-deny', 'file-ok', 'doc-edit-save'];
for (const name of daily) {
  const a = acts.find((x) => x.name === name);
  if (!a) { problems.push(`the ${name} act is gone`); continue; }
  const firstAwait = a.text.search(/\bawait\b/);
  const paint = a.text.search(PAINT_BEFORE);
  ok(paint >= 0 && (firstAwait < 0 || paint < firstAwait), `${name} paints before it asks`);
}

/* ── a modal closes on the click, not on the answer ────────────────────── */
const modals = acts.filter((a) => /modal\(\{/.test(a.text) && /onSubmit/.test(a.text));
let slowModal = [];
for (const a of modals) {
  const sub = a.text.slice(a.text.indexOf('onSubmit'));
  const firstAwait = sub.search(/\bawait\b/);
  const early = sub.search(/closeModal\(\)|Working at once/);
  if (firstAwait >= 0 && (early < 0 || early > firstAwait)) slowModal.push(a.name);
}
ok(slowModal.length === 0, 'every dialog that saves closes on the press',
  slowModal.length ? slowModal.join(', ') : `${modals.length} dialogs`);

/* ── the machinery they all use is still the machinery ─────────────────── */
ok(/async function paintThen\(/.test(src), 'paintThen() exists: paint, ask, roll back on refusal');
ok(/function previewStage\(/.test(src) && /function previewOrderHold\(/.test(src),
  'and the stage and order previews are still the ones the rows read');
ok(/function optimistic\(mutator, opts\)/.test(src) && /opts && opts\.quiet/.test(src),
  'with one snapshot behind all of them - and a quiet mode for a card that repaints itself');

/* ── and proved at run time: the state moves while the server is still
      thinking. Every request in this block hangs for ever, so anything that
      waited for an answer would never move at all. ─────────────────────── */
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body><input id="holidayDate" value="2026-12-25"></body></html>',
  { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.fetch = () => new Promise(() => {});            // never answers, on purpose
window.confirm = () => true;
const script = window.document.createElement('script');
script.textContent = src;
window.document.body.appendChild(script);

const runtime = window.eval(`(() => {
  render = () => {};
  renderNotifs = () => {};
  cap = () => true;
  const quiet = () => {};
  toast = quiet;
  const order = () => ({
    id: 'O1', customer: 'ACME', tags: ['urgent', 'hold'], a: {}, asg: {}, verif: {}, apr: {}, hold: {},
    approval: 'pending', live: { held: false, stage: 'Design & BOM', stageNo: 1, countdown: {}, plan: {} },
  });
  S.d = {
    me: { sub: 'u1', role: 'owner', name: 'Owner', email: 'o@ars.test' },
    today: '2026-11-21',
    orders: [order()],
    users: [{ sub: 'u9', name: 'Ed Editor', active: 1 }],
    alerts: [{ id: 'a1', read_at: null }, { id: 'a2', read_at: '2026-11-20' }],
    unreadAlerts: 1,
    dispatches: [{ id: 'D1', order_id: 'O1', qty: 2 }, { id: 'D2', order_id: 'O1', qty: 3 }],
    accessRequests: [{ id: 'r1', status: 'pending' }],
    stageRequests: [],
    stakeholders: [],
    settings: { holidays: ['2026-11-01'], access: {}, accessCustom: [], notify: {} },
    meta: { stages: [], pendingRequests: 1 },
    deptPeople: [], usersMeta: {},
  };
  S.notes = { orderId: null, rows: [], verdict: null };
  S.files = { orderId: 'O1', rows: [], loading: false };
  S.customers = { rows: [{ id: 'c1', name: 'ACME' }, { id: 'c2', name: 'Beta' }], missing: [] };
  S.sessions = { rows: [{ id: 's1', sub: 'u9' }, { id: 's2', sub: 'u9' }] };
  S.optimistic = 0;

  const out = {};

  // A tag comes off the row.
  ACTIONS['untag-order']({ dataset: { id: 'O1', tag: 'urgent' } });
  out.untag = (S.d.orders[0].tags || []).join(',') === 'hold';

  // A note is in the thread, and the box is empty for the next one.
  document.body.insertAdjacentHTML('beforeend',
    '<div data-notes="O1"></div><textarea data-note-input="O1">Customer called about the crane</textarea><span data-note-count="O1"></span>');
  ACTIONS['add-note']({ dataset: { id: 'O1' }, disabled: false });
  out.note = (S.notes.rows[0] && S.notes.rows[0].body) === 'Customer called about the crane'
    && document.querySelector('[data-note-input="O1"]').value === '';

  // The switch on the Users screen.
  ACTIONS['toggle-user']({ dataset: { id: 'u9', active: '1' } });
  out.toggle = Number(S.d.users[0].active) === 0;

  // A holiday is in the calendar.
  ACTIONS['add-holiday']();
  out.holiday = (S.d.settings.holidays || []).includes('2026-12-25');

  // An order leaves the book.
  ACTIONS['delete-order']({ dataset: { id: 'O1' } });
  out.orderGone = !S.d.orders.some((o) => o.id === 'O1');

  // A dispatch entry leaves the log.
  ACTIONS['del-dispatch']({ dataset: { id: 'D1' } });
  out.dispatchGone = !S.d.dispatches.some((d) => d.id === 'D1');

  // The bell stops counting.
  ACTIONS['alerts-read-all']();
  out.bell = Number(S.d.unreadAlerts) === 0;

  // An access request is decided on the card.
  ACTIONS['req-approve']({ dataset: { id: 'r1', kind: '' }, disabled: false });
  out.request = (S.d.accessRequests[0] || {}).status === 'approved';

  // A customer leaves the master.
  ACTIONS['del-customer']({ dataset: { id: 'c1', name: 'ACME' } });
  out.customerGone = !(S.customers.rows || []).some((c) => c.id === 'c1');

  // A device leaves the list.
  ACTIONS['revoke-session']({ dataset: { id: 's1' }, disabled: false });
  out.deviceGone = !(S.sessions.rows || []).some((r) => r.id === 's1');

  // A custom access control is in the list.
  document.body.insertAdjacentHTML('beforeend', '<input data-access-new value="Store entry">');
  ACTIONS['add-access-key']();
  out.accessKey = (S.d.settings.accessCustom || []).some((d) => d.key === 'store_entry');

  return out;
})()`);

for (const [key, label] of [
  ['untag', 'a tag comes off the row'],
  ['note', 'a note is in the thread with the box cleared'],
  ['toggle', 'the account switch moves'],
  ['holiday', 'a holiday is in the calendar'],
  ['orderGone', 'a deleted order leaves the book'],
  ['dispatchGone', 'a deleted lorry leaves the log'],
  ['bell', 'the bell stops counting'],
  ['request', 'an access request is decided on the card'],
  ['customerGone', 'a deleted customer leaves the master'],
  ['deviceGone', 'a revoked device leaves the list'],
  ['accessKey', 'a new access control is in the list'],
]) {
  ok(runtime[key] === true, label);
}

if (problems.length) {
  console.error('\nFAIL - every act:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
console.log('\nok - every write answers the press before it asks the server');
process.exit(0);
