/**
 * The QC inspection, line by line.
 *
 * The sheet is a record first: twelve fixed lines, one of three verdicts on
 * each, one note for the whole inspection, and photos that are files on the
 * order. The checks here are the ones that decide whether that record is honest
 * - that a verdict lands before the request does, that pressing the verdict
 * already on clears the line instead of pretending to save, that a line held for
 * review is not read as cleared, and that somebody the server did not authorise
 * cannot tick anything at all.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
const schema = readFileSync('src/schema.ts', 'utf8');
const sql = readFileSync('schema.sql', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="toast"></div></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
const { window } = dom;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); fails.push(label); }
};

// A sheet that is half done, with one line failed and its reason written down.
const seed = (over = {}, order = {}) => window.eval(`(() => {
  window.__puts = [];
  api = async (path, method, body) => {
    if (method === 'PUT') { window.__puts.push({ path, body }); return { ok: true, items: (body.items || []).map((i) => ({ ...i, checked_name: 'Ravi' })) }; }
    return { items: [], photos: [], can_check: true };
  };
  S.d = { orders: [Object.assign({ id: 'A-1', status: 'open', a: {}, live: {} }, ${JSON.stringify(order)})] };
  S.qc = Object.assign({
    orderId: 'A-1',
    canCheck: true,
    loading: false,
    photos: [],
    note: 'Leg length 4 mm against 6 mm on the drawing - re-cut the two rafter brackets.',
    items: [
      { item: 'mtc', result: 'pass', note: '', checked_name: 'Ravi' },
      { item: 'dim', result: 'pass', note: '', checked_name: 'Ravi' },
      { item: 'weld_size', result: 'fail', note: '', checked_name: 'Ravi' },
      { item: 'galv', result: 'review', note: '', checked_name: 'Ravi' },
    ],
  }, ${JSON.stringify(over)});
  document.body.innerHTML = '<div id="toast"></div><div data-qc="A-1"><div data-qc-body="A-1">' + qcHtml('A-1') + '</div></div>';
  return document.querySelector('[data-qc-body="A-1"]').innerHTML;
})()`);

const box = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};
const clickIn = (root, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

console.log('\ntwelve lines, every one with a verdict');
{
  const root = box(seed());
  const items = [...root.querySelectorAll('.qc-item')];
  ok(items.length === 12, 'the sheet has twelve lines', String(items.length));
  ok(items.every((it) => it.querySelectorAll('.qc-btn').length === 3), 'each with Pass / Fail / Review');
  ok(items.every((it) => /pass/i.test(it.textContent) && /fail/i.test(it.textContent) && /review/i.test(it.textContent)),
    'the three words on every row');
  ok(items.every((it) => it.querySelector('.qc-label')), 'and a name for what was checked');
  ok(!items.some((it) => it.querySelector('small')), 'with no hint line under it to read around');
  const pass = root.querySelector('[data-qc-item="mtc"] .qc-btn.pass');
  ok(pass && pass.classList.contains('on') && pass.getAttribute('aria-pressed') === 'true',
    'a checked line shows which verdict it carries');
  ok(!root.querySelector('[data-qc-item="dim"] .qc-btn.fail.on'), 'and only that one');
}

console.log('\na failed line keeps its reason');
{
  const root = box(seed());
  const row = root.querySelector('[data-qc-item="weld_size"]');
  ok(row.classList.contains('is-fail'), 'the line is marked as failed, not just coloured text');
  const note = root.querySelector('[data-qc-sheet-note]');
  ok(note && /Leg length 4 mm/.test(note.value), 'with the reason in the inspection note', note && note.value);
  ok(root.querySelectorAll('[data-qc-sheet-note]').length === 1, 'one note for the whole sheet, not one per line');
  ok(/1 failed/.test(root.textContent), 'the header counts the failures');
  ok(/Fix and re-check before the QC stage is cleared/.test(root.textContent),
    'and says what a failure means for the stage');
}

console.log('\nthe verdict lands before the request does');
{
  seed();
  const btn = window.document.querySelector('[data-qc-item="edges"] .qc-btn.pass');
  // No await: the paint has to have happened on this tick.
  window.eval(`ACTIONS['qc-set'](${JSON.stringify({ dataset: { id: 'A-1', item: 'edges', result: 'pass' } })})`);
  const after = window.document.querySelector('[data-qc-item="edges"]');
  ok(after.classList.contains('is-pass'), 'the line turns green on the click');
  ok(window.document.querySelector('[data-qc-item="edges"] .qc-btn.pass.on'),
    'with the verdict already pressed');
  await new Promise((r) => setTimeout(r, 30));
  const puts = window.eval('window.__puts');
  ok(puts.length === 1 && puts[0].path.endsWith('/api/orders/A-1/qc'), 'and one sheet is written', JSON.stringify(puts.map((p) => p.path)));
  ok(puts[0].body.items.length === 5, 'the whole sheet travels, not the changed line', String(puts[0].body.items.length));
  ok(puts[0].body.items.every((i) => i.item && i.result), 'every line with its key and verdict');
}

console.log('\nand pressing the verdict already on takes the line back');
{
  seed();
  window.eval(`ACTIONS['qc-set'](${JSON.stringify({ dataset: { id: 'A-1', item: 'mtc', result: 'pass' } })})`);
  await new Promise((r) => setTimeout(r, 30));
  const row = window.document.querySelector('[data-qc-item="mtc"]');
  ok(!/is-pass/.test(row.className), 'the line is unchecked again', row.className);
  const puts = window.eval('window.__puts');
  ok(puts[0].body.items.filter((i) => i.item === 'mtc').length === 0, 'and the sheet no longer carries it');
}

console.log('\none save at a time - an un-tick cannot come back a second later');
{
  seed();
  // A slow first save: the second click happens while it is in flight, which is
  // exactly what a person does when the first one felt slow.
  window.eval(`(() => {
    window.__release = [];
    window.__puts = [];
    api = (path, method, body) => new Promise((res) => {
      window.__puts.push({ path, body });
      window.__release.push(() => res({ ok: true, items: (body.items || []).map((i) => ({ ...i })) }));
    });
  })()`);
  const act = (item, result) => window.eval(`ACTIONS['qc-set'](${JSON.stringify({ dataset: { id: 'A-1', item, result } })})`);
  act('edges', 'pass');
  act('edges', 'pass');
  const rowAfter = window.document.querySelector('[data-qc-item="edges"]');
  ok(!rowAfter.classList.contains('is-pass'), 'the second click takes the line back at once');

  const release = window.eval('window.__release');
  ok(release.length === 1, 'and only one write is in flight, not two racing', String(release.length));
  release[0]();
  await new Promise((r) => setTimeout(r, 30));
  const release2 = window.eval('window.__release');
  ok(release2.length === 2, 'the newer state goes out as one follow-up write', String(release2.length));
  release2[1]();
  await new Promise((r) => setTimeout(r, 40));

  const puts = window.eval('window.__puts');
  const last = puts[puts.length - 1];
  ok(!last.body.items.some((i) => i.item === 'edges'), 'and the last write is the un-ticked sheet');
  ok(!window.eval(`S.qc.items.some(i => i.item === 'edges')`), 'the sheet in memory agrees');
  const dom = window.document.querySelector('[data-qc-item="edges"]');
  ok(!dom.classList.contains('is-pass') && !dom.querySelector('.qc-btn.pass.on'),
    'and the row is still un-ticked after both answers have landed - nothing snaps back', dom.className);
}

console.log('\nevery line at once, from one row of three buttons');
{
  const root = box(seed());
  const bulk = [...root.querySelectorAll('.qc-all')].map((b) => (b.textContent || '').trim());
  ok(bulk.join('|') === 'All pass|All fail|All review', 'three buttons above the sheet', bulk.join('|'));
  ok(!!root.querySelector('.qc-bulk'), 'in their own row, above the twelve lines');
  ok(!!root.querySelector('.qc-bulk > .qc-bulk-btns')
    && root.querySelectorAll('.qc-bulk-btns > .qc-all').length === 3,
    'lined up in the same column as the per-line verdicts, not floating under the sentence');
  ok(/\.qc-bulk \{[^}]*justify-content: space-between/.test(css),
    'the label stays left and the three words sit right');

  seed();
  const act = (item, result) => window.eval(`ACTIONS['qc-set'](${JSON.stringify({ dataset: { id: 'A-1', item, result } })})`);
  void act;
  window.eval(`ACTIONS['qc-all'](${JSON.stringify({ dataset: { id: 'A-1', result: 'pass' } })})`);
  const rows = [...window.document.querySelectorAll('.qc-item')];
  ok(rows.length === 12 && rows.every((r) => r.classList.contains('is-pass')), 'one click passes all twelve');
  await new Promise((r) => setTimeout(r, 40));
  const puts = window.eval('window.__puts');
  ok(puts.length === 1 && puts[0].body.items.length === 12,
    'in one write, not twelve', `${puts.length} write(s), ${puts[0] ? puts[0].body.items.length : 0} line(s)`);
  ok(/All clear/.test(window.document.querySelector('[data-qc-body="A-1"]').textContent),
    'and the sheet reads as clear');
}

console.log('\na check of the shop\'s own, after the twelve');
{
  const root = box(seed());
  const add = root.querySelector('.qc-add');
  ok(!!add && !!add.querySelector('[data-qc-new-label]'), 'the sheet ends with a way to add a line');
  ok(/Add your own check/.test(add.querySelector('[data-qc-new-label]').placeholder), 'and says what it is for');
  ok(root.querySelectorAll('.qc-item').length === 12, 'the twelve fixed lines are untouched by it');

  seed();
  window.document.querySelector('[data-qc-new-label="A-1"]').value = 'Site welding at column C4';
  window.eval(`ACTIONS['qc-add-line'](${JSON.stringify({ dataset: { id: 'A-1' } })})`);
  const rows = [...window.document.querySelectorAll('.qc-item')];
  ok(rows.length === 13, 'the line is on the sheet', String(rows.length));
  const custom = rows[rows.length - 1];
  ok(/Site welding at column C4/.test(custom.textContent), 'with the words that were typed');
  ok(custom.classList.contains('is-custom'), 'and marked as theirs');
  ok(custom.querySelectorAll('.qc-btn').length === 3, 'carrying the same three verdicts');
  await new Promise((r) => setTimeout(r, 40));
  const put = window.eval('window.__puts').pop();
  const added = put.body.items.find((i) => i.label === 'Site welding at column C4');
  ok(!!added && added.result === 'pending', 'it is saved before it is judged, so a reload cannot lose it', JSON.stringify(added));
  ok(!!custom.querySelector('[data-act="qc-remove-line"]'), 'and it can be taken off the sheet');

  // Judging it, then un-judging it, leaves the line waiting rather than gone.
  const key = added.item;
  const act = (item, result) => window.eval(`ACTIONS['qc-set'](${JSON.stringify({ dataset: { id: 'A-1', item, result } })})`);
  act(key, 'fail');
  const row = window.document.querySelector(`[data-qc-item="${key}"]`);
  ok(row.classList.contains('is-fail'), 'a custom line takes a verdict like any other');
  act(key, 'fail');
  ok(window.document.querySelector(`[data-qc-item="${key}"]`).classList.contains('is-custom') &&
    !window.document.querySelector(`[data-qc-item="${key}"]`).classList.contains('is-fail'),
    'and pressing it again leaves the check waiting, not deleted');
  ok(window.eval(`S.qc.items.some(i => i.item === '${key}' && i.result === 'pending')`), 'state agrees');
}

console.log('\nclosed, cancelled and workflow-complete QC sheets stay readable but cannot be changed');
{
  const done = Object.fromEntries(['sal', 'des', 'apr', 'mat', 'pf', 'qc', 'dsp'].map((stage) => [stage, '2026-11-20']));
  for (const [label, order] of [
    ['closed', { status: 'closed' }],
    ['cancelled', { status: 'cancelled' }],
    ['complete', { a: done, live: { rag: 'GREEN' } }],
  ]) {
    const root = box(seed({ canCheck: true }, order));
    ok(root.querySelectorAll('.qc-static-verdict').length === 12 && !root.querySelector('.qc-btn'),
      `${label} checklist verdicts are static, not actionable`);
    ok(!root.querySelector('.qc-bulk, .qc-add, [data-qc-sheet-note], [data-qc-photo], [data-act="qc-remove-line"]'),
      `${label} checklist has no bulk, custom, note, photo or remove controls`);
    ok(!!root.querySelector('.qc-sheet-note') && /Leg length 4 mm/.test(root.textContent || ''),
      `${label} QC notes and verdicts remain readable`);
  }
}

console.log('\nsomebody without the QC power reads it and changes nothing');
{
  const root = box(seed({ canCheck: false }));
  ok([...root.querySelectorAll('.qc-btn')].every((b) => b.disabled), 'every verdict is disabled');
  ok(!root.querySelector('[data-qc-sheet-note]'), 'there is no note field to type into');
  ok(root.querySelector('.qc-sheet-note'), 'a note that exists is still readable as text');
  ok(root.querySelector('[data-qc-item="galv"]').classList.contains('is-review'), 'and a held line reads as review');
  ok(!root.querySelector('[data-qc-photo]'), 'and no way to add a photo');
  const bar = root.querySelector('.qc-bar i');
  ok(bar && /width:\s*3[0-9]%/.test(bar.getAttribute('style') || ''),
    'the progress is still shown - four of twelve', bar && bar.getAttribute('style'));
  ok(/1 line failed/.test(root.textContent), 'and so is the failure, because it is a record');
}

console.log('\nphotos belong to the inspection');
{
  const root = box(seed({
    photos: [{ id: 'f1', filename: 'joint.jpg', size: 2048, kind: 'qc', uploaded_name: 'Ravi' }],
  }));
  const shot = root.querySelector('.qc-shot');
  ok(!!shot, 'a photo is drawn in the card');
  ok(shot && /\/api\/attachments\/f1\/file/.test(shot.getAttribute('href')), 'and opens the file it points at');
  ok(shot && shot.querySelector('img'), 'as a thumbnail');
  const pickers = [...root.querySelectorAll('[data-qc-photo]')];
  ok(pickers.length === 1, 'one way in, and it is the file picker', String(pickers.length));
  ok(pickers.every((i) => i.getAttribute('accept') === 'image/*'), 'restricted to pictures');
  ok(pickers.every((i) => !i.hasAttribute('capture')),
    'and no camera button anywhere: the phone offers its own choice');
}

console.log('\nthe server keeps the sheet, and says who may tick it');
{
  ok(/app\.get\('\/api\/orders\/:id\/qc'/.test(worker), 'there is a route to read the sheet');
  ok(/app\.put\('\/api\/orders\/:id\/qc'/.test(worker), 'and one to write it');
  ok(/const denied = guard\(c, 'qc'\);/.test(worker), 'which is guarded by the QC power, not by being signed in');
  ok(/can_check: !!caps\.qc/.test(worker), 'and tells the client whether to offer the buttons');
  ok(/f\.kind === 'qc'/.test(worker), 'the photos are the attachments marked as QC');
  ok(/result\)\) continue/.test(worker) && /QC_RESULTS/.test(worker), 'a verdict outside pass / fail / na is refused');
  ok(/CREATE TABLE IF NOT EXISTS qc_checks/.test(schema) && /CREATE TABLE IF NOT EXISTS qc_checks/.test(sql),
    'the table is in both the runtime schema and schema.sql');
  // Any version from the one that added qc_checks onward must repair itself; the
  // exact number is not the point, a stale one is.
  const ver = Number((/SCHEMA_VERSION = (\d+)/.exec(schema) || [])[1]);
  ok(ver >= 14, 'and the schema version moved past 13, so a live database gets the table', String(ver));
  ok(/logs?Event|logEvent\(c\.env\.DB, \{ sub: u\.sub/.test(worker) && /QC inspection on/.test(worker),
    'a completed sheet leaves a line in the audit trail');
  ok(/ALTER TABLE qc_checks ADD COLUMN label TEXT/.test(schema), 'a live database gains the label column on its own');
  ok(/'pending'/.test(worker) && /QC_RESULTS/.test(worker), 'a line can wait for a verdict without losing the line');
  ok(/WHERE result <> 'pending'/.test(readFileSync('src/db.ts', 'utf8')),
    'and a waiting line is not counted as a check somebody made');
  ok(!/capture=/.test(app), 'no camera input anywhere in the app - the phone offers its own choice');
}

console.log('\nand it is styled');
for (const sel of ['.qc', '.qc-score', '.qc-bar', '.qc-verdict', '.qc-list', '.qc-item', '.qc-seg',
  '.qc-btn', '.qc-static-verdict', '.qc-note-box textarea', '.qc-photos', '.qc-shot']) {
  ok(css.includes(sel), sel + ' has a rule');
}
ok(/\.qc-item\.is-fail/.test(css) && /\.qc-btn\.fail\.on/.test(css), 'a failure is drawn as a failure');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
