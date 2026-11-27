/**
 * The order drawer, section by section.
 *
 * Every block in the drawer is the same shape now — a card with an icon, an
 * eyebrow naming the kind of thing, a heading and a count where a count means
 * something — so the checks here are about that shape and about the words
 * inside it: the notes thread, the dispatch list and its way in, the three
 * two clean buttons at the bottom — and no planning card repeating what Settings
 * already says, and the one action at
 * the bottom that cannot be undone.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="drawer"></div><div id="toast"></div></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
});
const { window } = dom;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ notes: [], rows: [] }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { console.log('  FAIL ' + label + (detail ? ' — ' + detail : '')); fails.push(label); }
};

const render = (opts = {}) => window.eval(`(() => {
  cap = () => ${opts.canDelete ? 'true' : 'false'};
  S.d = {
    me: { sub: 'u1', name: 'Ravi Sharma', role: 'owner' },
    today: '2026-11-21',
    meta: { stages: [{ key: 'des', no: 1, label: 'Design & BOM', dept: 'Design', actual: 'Design done' },
                     { key: 'pro', no: 2, label: 'Procurement', dept: 'Procurement', actual: 'PO released' }] },
    settings: { dur: { des: 3, pro: 7, prd: 4 } },
    users: [{ sub: 'u1', name: 'Ravi Sharma', role: 'owner' }],
    dispatches: ${opts.dispatches ? `[{ id: 'd1', order_id: 'A-1', batch: 'B-1', qty: 12.5, adate: '2026-11-19', invoice: 'INV-77', vehicle: 'MH12AB1234', transporter: 'VRL', eway: '3311 2210 4488', lr: 'LR-9', qc_ref: '' }]` : '[]'},
    orders: [{ id: 'A-1', customer: 'Bosch', project: 'Roof 120 kWp', mt: 25, tags: ['LateProductionTag'],
      a: ${opts.lateDone ? "{ pf: '2026-11-12' }" : '{}'}, asg: {}, verif: {}, remarks: '',
      live: { stageNo: 2, rag: 'AMBER', countdown: {}, plan: { des: '2026-11-18', pro: '2026-11-25', pf: ${opts.futureDue ? "'2026-12-20'" : "'2026-11-10'"} }, prodDays: 6 },
      o_des: 5, o_pro: null, o_prd: null }],
  };
  S.notes = { orderId: 'A-1', rows: ${opts.notes ? `[
    { id: 'n1', order_id: 'A-1', author_name: 'Ravi Sharma', created_at: '2026-11-20T10:00:00Z', body: 'Customer asked for Friday.', kind: 'note' },
    { id: 'n2', order_id: 'A-1', author_name: 'Amol Sonar', created_at: '2026-11-20T11:30:00Z', body: 'Design released.', kind: 'update' }]` : '[]'} };
  const d = document.querySelector('#drawer');
  d.innerHTML = '';
  openDrawer('A-1');
  return { html: d.innerHTML, row: orderRow(S.d.orders[0]) };
})()`);

console.log('\nthe drawer is one shape, repeated');
{
  const { html, row } = render({ canDelete: true });
  const box = window.document.createElement('div');
  box.innerHTML = html;
  const drawer = box;

  const heads = [...drawer.querySelectorAll('.drawer-sec-head h3')].map((h) => h.textContent.trim());
  for (const title of ['Notes & updates', 'Files', 'Details', 'Stages', 'QC inspection', 'Dispatches']) {
    ok(heads.includes(title), 'a card head says "' + title + '"', heads.join(' | '));
  }
  ok([...drawer.querySelectorAll('.drawer-sec-head .h-eyebrow')].length >= 6,
    'each head names what kind of thing it is (Conversation, Logistics, Order)');
  ok(!heads.includes('Overrides used'), 'and the planning card that repeated Settings is gone', heads.join(' | '));
  ok(drawer.querySelector('.note-compose .avatar'), 'the composer shows who is writing');
  ok(/Add a note for the team/.test(drawer.querySelector('.note-compose textarea').placeholder),
    'and the box says what a note is for');
  ok(!!drawer.querySelector('[data-act="add-note"]'), 'with a Post button');

  // A photo can be taken from the drawer, not only chosen from a folder.
  const cams = [...drawer.querySelectorAll('input[data-file-input][capture="environment"]')];
  ok(cams.length === 1, 'the Files head has one camera input', String(cams.length));
  ok(cams[0] && cams[0].getAttribute('accept') === 'image/*', 'restricted to pictures');
  ok(!!drawer.querySelector('[data-file-input][capture="environment"]')
    && /Photo/.test(drawer.querySelector('.drawer-sec-head .inline').textContent),
    'and a button that says so');

  // QC inspection sits between the stages and the lorries: the part is checked
  // before it is loaded.
  const heads2 = [...drawer.querySelectorAll('.drawer-sec-head h3')].map((h) => h.textContent.trim());
  ok(heads2.indexOf('QC inspection') === heads2.indexOf('Stages') + 1,
    'the QC card comes straight after the stages', heads2.join(' | '));

  // Dispatches, empty
  ok(/No dispatch recorded yet\./.test(drawer.textContent), 'an empty dispatch list says so in words');
  const adders = [...drawer.querySelectorAll('[data-act="new-dispatch"]')];
  ok(adders.length >= 1, 'and offers + Add', String(adders.length));
  ok(adders.some((b) => /\+ Add/.test(b.textContent)), 'named + Add');
  ok(!!drawer.querySelector('.empty .empty-ico'), 'the empty state has an icon, not a bare line of text');

  // The bottom: two buttons, both of them meant.
  ok(!drawer.querySelector('.ov-grid') && !drawer.querySelector('.ov-tile'),
    'no override tiles: the numbers live in Settings, and repeating them here made the card look editable');
  const foot = drawer.querySelector('.drawer-foot');
  ok(!!foot, 'the drawer ends in a footer');
  ok(!!foot.querySelector('[data-act="edit-order"]'), 'with Edit order');
  ok(!!foot.querySelector('[data-act="delete-order"]'), 'beside Delete order');
  ok(!foot.querySelector('[data-act="close-drawer"]'),
    'and no third button in the footer that only repeats the × in the header');
  ok(!!foot.querySelector('.btn.danger'), 'delete is the red one, so it is not pressed by muscle memory');
  ok((foot.textContent.match(/delete/i) || []).length === 1, 'and says it once');

  // Tag chips
  const tag = drawer.querySelector('.tag');
  ok(tag && /LateProductionTag/.test(tag.textContent), 'tags are drawn as pills, not bare words');
  ok(tag && tag.getAttribute('data-act') === 'untag-order', 'and know they can come off');

  // Production late is worked out, not typed: the plan says 10 Nov, the
  // production row is empty, today is the 21st.
  const late = drawer.querySelector('.late-production-tag');
  ok(!!late, 'an order whose production slipped says so in the header');
  ok(late && /Production late/.test(late.textContent), 'in those words');
  ok(late && /11d/.test(late.textContent), 'with the number of days, not just a colour');
  ok(late && /2026-11-10/.test(late.getAttribute('title')), 'and the date it was due in the tooltip');
  // A <tr> has to be parsed inside a table or the browser drops the cells.
  const rowBox = window.document.createElement('table');
  rowBox.innerHTML = '<tbody>' + row + '</tbody>';
  ok(!!rowBox.querySelector('.late-production-tag'), 'the same tag rides on the order row');
  ok(!!rowBox.querySelector('[data-label="Status"] .late-production-tag'),
    'inside Status, where the eye already asks "is this ok?"');
}

console.log('\na person without the delete power never sees the zone');
{
  const box = window.document.createElement('div');
  box.innerHTML = render({ canDelete: false }).html;
  ok(!box.querySelector('.danger-zone'), 'no danger zone for them');
  ok(!box.querySelector('[data-act="delete-order"]'), 'and no delete anywhere in the drawer');
}

console.log('\nthe notes read as a thread');
{
  const box = window.document.createElement('div');
  box.innerHTML = render({ notes: true, canDelete: true }).html;
  const cards = [...box.querySelectorAll('.note-card')];
  ok(cards.length === 2, 'one card per note', String(cards.length));
  ok(cards.every((c) => c.querySelector('.note-ava') && c.querySelector('.note-head b')),
    'each with a face and a name');
  ok(/Customer asked for Friday\./.test(cards[0].textContent), 'and the note itself');
  ok(!!box.querySelector('.note-head .note-kind'), 'a stage event is marked as an update, not dressed as a note');
  ok(!!box.querySelector('.note-x'), 'an admin can remove one');
}

console.log('\ndispatches read as lorries, not a spreadsheet');
{
  const box = window.document.createElement('div');
  box.innerHTML = render({ dispatches: true, canDelete: true }).html;
  const row = box.querySelector('.disp-row');
  ok(!!row, 'a dispatch is a row in a list');
  ok(/B-1/.test(row.textContent) && /12\.5 MT/.test(row.textContent), 'with its batch and quantity');
  ok(/19 Nov/.test(row.textContent) && /MH12AB1234/.test(row.textContent) && /VRL/.test(row.textContent),
    'and the date, vehicle and transporter on one line', row.textContent.replace(/\s+/g, ' '));

  // The paperwork was saved and never shown: the invoice hid inside a sentence
  // and the e-way bill and LR were dropped entirely.
  const papers = [...row.querySelectorAll('.disp-paper')].map((p) => p.textContent.replace(/\s+/g, ' '));
  ok(papers.some((p) => /Invoice\s*INV-77/.test(p)), 'with the invoice as its own chip', papers.join(' | '));
  ok(papers.some((p) => /E-way\s*3311 2210 4488/.test(p)), 'the e-way bill, which was never shown before');
  ok(papers.some((p) => /LR\s*LR-9/.test(p)), 'and the LR');
  ok(papers.length === 3, 'but no chip for a document that was not filled in', papers.join(' | '));
  ok(!!row.querySelector('[data-act="del-dispatch"]'), 'removable by somebody with the power');
  ok(!box.querySelector('.table-wrap'), 'and no table to scroll sideways');
}

console.log('\nthe tag is honest — marking production done removes it');
{
  const row = render({ lateDone: true }).row;
  ok(!/late-production-tag/.test(row), 'no tag once Production is marked done');
  // ...and nothing to say when the date has not arrived yet.
  ok(!/late-production-tag/.test(render({ futureDue: true }).row), 'and none before it is due');
}

console.log('\nand it is styled');
for (const sel of ['.drawer-sec-head', '.count-pill', '.note-compose', '.note-card', '.note-ava',
  '.disp-row', '.disp-paper', '.drawer-foot', '.empty-ico', '.late-production-tag']) {
  ok(css.includes(sel), sel + ' has a rule');
}
ok((css.match(/^\.tag \{/gm) || []).length === 1, 'tags are defined once, not three times');
ok(/\.note-x \{/.test(css) && /\.note-card:hover \.note-x/.test(css), 'the delete × only appears when you mean it');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall checks passed`);
// jsdom keeps the app's clock interval alive; nothing else is pending here.
process.exit(0);
