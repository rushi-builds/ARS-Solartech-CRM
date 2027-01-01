/**
 * The order drawer, section by section.
 *
 * Every block in the drawer is the same shape now - a card with an icon, an
 * eyebrow naming the kind of thing, a heading and a count where a count means
 * something - so the checks here are about that shape and about the words
 * inside it: the notes thread, the dispatch list and its way in, the three
 * two clean buttons at the bottom - and no planning card repeating what Settings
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
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); fails.push(label); }
};

const render = (opts = {}) => window.eval(`(() => {
  const canDelete = ${opts.canDelete ? 'true' : 'false'};
  const canOrder = ${opts.canOrder === undefined ? (opts.canDelete ? 'true' : 'false') : (opts.canOrder ? 'true' : 'false')};
  cap = (key) => key === 'assign_control' ? ${opts.assignControl ? 'true' : 'false'} : key === 'order' ? canOrder : key === 'delete' ? canDelete : (canOrder || canDelete);
  S.d = {
    me: { sub: 'u1', name: 'Ravi Sharma', role: 'owner' },
    today: '2026-11-21',
    meta: { stages: [{ key: 'des', no: 1, label: 'Design & BOM', dept: 'Design', actual: 'Design done' },
                     { key: 'pro', no: 2, label: 'Procurement', dept: 'Procurement', actual: 'PO released' }] },
    settings: { dur: { des: 3, pro: 7, prd: 4 } },
    users: [{ sub: 'u1', name: 'Ravi Sharma', role: 'owner', dept: 'Sales', active: 1 },
            { sub: 'u2', name: 'Amol Sonar', role: 'staff', dept: 'Design', active: 1 }],
    dispatches: ${opts.dispatches ? `[{ id: 'd1', order_id: 'A-1', batch: 'B-1', qty: 12.5, adate: '2026-11-19', invoice: 'INV-77', vehicle: 'MH12AB1234', transporter: 'VRL', eway: '3311 2210 4488', lr: 'LR-9', qc_ref: '' }]` : '[]'},
    orders: [{ id: 'A-1', created_by: '${opts.creator === false ? 'u2' : 'u1'}', customer: 'Bosch', project: 'Roof 120 kWp', mt: 25, kwp: 120, rate: null, tags: ['LateProductionTag'],
      a: ${opts.lateDone ? "{ pf: '2026-11-12' }" : '{}'}, asg: {}, verif: {}, remarks: 'Site delivery after 3 PM',
      live: { stageNo: 2, rag: 'AMBER', countdown: {}, plan: { des: '2026-11-18', pro: '2026-11-25', pf: ${opts.futureDue ? "'2026-12-20'" : "'2026-11-10'"} }, prodDays: 6 },
      o_des: 5, o_pro: null, o_prd: null }],
  };
  S.notes = { orderId: 'A-1', rows: ${opts.notes ? `[
    { id: 'n1', order_id: 'A-1', author_name: 'Ravi Sharma', created_at: '2026-11-20T10:00:00Z', body: 'Customer asked for Friday.', kind: 'note', verdict: 'pass' },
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
  for (const title of ['Notes & updates', 'Files', 'Bill of material', 'Job work', 'Payment', 'Dispatches', 'Stages']) {
    ok(heads.includes(title), 'a card head says "' + title + '"', heads.join(' | '));
  }
  ok([...drawer.querySelectorAll('.drawer-sec-head .h-eyebrow')].length >= 6,
    'each supporting card names what kind of thing it is (Conversation, Logistics, Order)');
  ok(!heads.includes('Details'), 'standalone Order Details is gone', heads.join(' | '));
  ok(!heads.includes('Overrides used'), 'and the planning card that repeated Settings is gone', heads.join(' | '));
  ok(!!drawer.querySelector('.order-summary-card'), 'the key order facts live in one summary card');
  ok(/Roof 120 kWp/.test(drawer.querySelector('.order-summary-card')?.textContent || ''), 'the project is the summary title');
  ok(/Bosch/.test(drawer.querySelector('.order-summary-card')?.textContent || ''), 'the customer is retained in the order summary');
  ok(/Remarks/.test(drawer.querySelector('.order-summary-remarks')?.textContent || ''), 'remarks are retained in the summary, not a standalone section');
  const additional = drawer.querySelector('details.drawer-details');
  ok(!!additional && !additional.open, 'supporting records start collapsed under Additional records');
  ok(!!additional?.querySelector('[data-files="A-1"]') && !!additional?.querySelector('[data-bom-body="A-1"]')
    && !!additional?.querySelector('[data-jw-body="A-1"]') && !!additional?.querySelector('[data-pay-body="A-1"]')
    && !!additional?.querySelector('[data-act="new-dispatch"]'),
    'Files, BOM, Job work, Payment and Dispatches stay inside the collapsed section');
  // One box, one button in its corner. A face per composer and four controls in
  // a row was a form, and a note is a line.
  ok(!drawer.querySelector('.note-compose .avatar'), 'the box is just a box - no face to repeat the header');
  ok(/Add a shared note/.test(drawer.querySelector('.note-compose textarea').placeholder),
    'and it says what an entry is for');
  const post = drawer.querySelector('[data-act="add-note"]');
  ok(!!post && /Add entry/.test(post.textContent), 'with a button that names what it adds', post && post.textContent.trim());
  ok(['pass', 'fail', 'review'].join(',') ===
    [...drawer.querySelectorAll('[data-act="note-verdict"]')].map((c) => c.dataset.v).join(','),
    'the three verdicts are there, one click away');
  ok(!drawer.querySelector('.note-tools').classList.contains('chips-open'),
    'but they stay folded away until the word Verdict is clicked');
  const menu = drawer.querySelector('[data-act="note-verdict-menu"]');
  ok(!!menu && /Verdict/.test(menu.textContent), 'which is what that little button is for', menu && menu.textContent.trim());
  ok(menu.getAttribute('aria-expanded') === 'false', 'and it says it is closed');

  // One way in, and it is the file picker: the camera input is gone from every
  // screen because the phone already offers camera-or-gallery itself.
  const cams = [...drawer.querySelectorAll('input[data-file-input][capture]')];
  ok(cams.length === 0, 'the Files head has no camera input', String(cams.length));
  ok(drawer.querySelectorAll('input[data-file-input]').length === 1, 'one attach control, with one picker');
  ok(/^\.pdf/.test((drawer.querySelector('input[data-file-input]') || {}).accept || ''),
    'and it takes drawings, PDFs and sheets, not only photos');
  ok(!/Photo/.test(drawer.querySelector('.drawer-sec-head .inline').textContent),
    'with no separate Photo button left beside it');

  // Progress carries the QC summary and, for whoever may assign, the assignee
  // picker; inspection actions live on the QC desk, not in the order drawer.
  const progress = drawer.querySelector('.progress-card');
  ok(![...drawer.querySelectorAll('.drawer-sec-head h3')].some((h) => /QC inspection/i.test(h.textContent)),
    'the drawer has no separate, editable QC inspection card');
  ok(!!progress?.querySelector('.progress-insight'), 'Project Progress starts with its read-only insight strip');
  ok(!!progress?.querySelector('.progress-qc [data-qc-summary="A-1"]'), 'the QC summary is compactly visible above the stages');
  // The one control Project Progress may carry is the assignee picker itself,
  // and only inside the Assigned To cell for whoever may assign there.
  ok(![...progress.querySelectorAll('button, input, select, .act-menu, [data-act]')]
      .some((el) => !el.closest('.stage-who')),
    'Project Progress contains no workflow actions beside the assignee picker');
  ok(!/Done by|Completed by/i.test(progress?.textContent || ''), 'Project Progress shows no completion signer name');

  // Dispatches, empty
  ok(/No dispatch recorded yet\./.test(drawer.textContent), 'an empty dispatch list says so in words');
  const adders = [...drawer.querySelectorAll('[data-act="new-dispatch"]')];
  ok(adders.length >= 1, 'and offers + Add', String(adders.length));
  ok(adders.some((b) => /\+ Add/.test(b.textContent)), 'named + Add');
  ok(!!drawer.querySelector('.empty .empty-ico'), 'the empty state has an icon, not a bare line of text');

  // The footer is for navigation and the destructive action; editing belongs
  // to the summary, where creator eligibility can be shown in context.
  ok(!drawer.querySelector('.ov-grid') && !drawer.querySelector('.ov-tile'),
    'no override tiles: the numbers live in Settings, and repeating them here made the card look editable');
  const foot = drawer.querySelector('.drawer-foot');
  ok(!!foot, 'the drawer ends in a footer');
  ok(!!drawer.querySelector('.order-summary-card [data-act="edit-order"]'), 'the creator edit control sits in the order summary');
  ok(!foot.querySelector('[data-act="edit-order"]'), 'the footer does not repeat Edit order');
  ok(!!foot.querySelector('[data-act="delete-order"]'), 'the footer keeps Delete order');
  ok(!foot.querySelector('[data-act="close-drawer"]'),
    'and no third button in the footer that only repeats the × in the header');
  ok(!!foot.querySelector('.btn.danger'), 'delete is the red one, so it is not pressed by muscle memory');
  // Report opened the A4 sheet, but as a ghost it drew no border at all beside
  // the destructive action, so it read as a stray word rather than a control.
  const reportLink = foot.querySelector('a[href^="#/report/order/"]');
  ok(!!reportLink && reportLink.classList.contains('btn') && !reportLink.classList.contains('ghost'),
    'Report is a real outlined button beside them, not a floating word',
    reportLink ? reportLink.className : 'missing');
  ok(!!reportLink && /Report/.test(reportLink.textContent) && !!reportLink.querySelector('svg'),
    'with its icon and its name');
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
  ok(!!rowBox.querySelector('[data-label="Status"] .badge.red'), 'the same warning rides on the order row, as the one status pill');
  ok(/Production late \u00b7 11d/.test(rowBox.querySelector('[data-label="Status"]').textContent),
    'inside Status, where the eye already asks "is this ok?"');
}

console.log('\na person without the delete power never sees the zone');
{
  const box = window.document.createElement('div');
  box.innerHTML = render({ canDelete: false }).html;
  ok(!box.querySelector('.danger-zone'), 'no danger zone for them');
  ok(!box.querySelector('[data-act="delete-order"]'), 'and no delete anywhere in the drawer');
}

console.log('\nSales order edits belong to the creator');
{
  const creator = window.document.createElement('div');
  creator.innerHTML = render({ canDelete: false, canOrder: true, creator: true }).html;
  ok(!!creator.querySelector('.order-summary-card [data-act="edit-order"]'),
    'the creator with the order capability can edit from the summary');
  const colleague = window.document.createElement('div');
  colleague.innerHTML = render({ canDelete: false, canOrder: true, creator: false }).html;
  ok(!colleague.querySelector('[data-act="edit-order"]'),
    'another order-capable user sees no Edit order control');
  const noCapability = window.document.createElement('div');
  noCapability.innerHTML = render({ canDelete: false, canOrder: false, creator: true }).html;
  ok(!noCapability.querySelector('[data-act="edit-order"]'),
    'the creator still needs the order capability');
}

console.log('\nthe notes read as a ledger, and a finding is not buried in it');
{
  const box = window.document.createElement('div');
  box.innerHTML = render({ notes: true, canDelete: true }).html;
  const rows = [...box.querySelectorAll('.note-row')];
  ok(rows.length === 2, 'one row per entry', String(rows.length));
  ok(rows.every((c) => c.querySelector('.note-head b') && c.querySelector('.note-head span')),
    'each with a name and a time on one line');
  ok(rows.every((c) => c.querySelector('.note-ava')), 'and a face so the thread reads as people, not a log');
  ok(rows.every((c) => c.querySelector('.note-dept')), 'with the department beside the name');
  ok(/Customer asked for Friday\./.test(rows[0].textContent), 'and the entry itself');
  ok(!!box.querySelector('.note-head .note-kind'), 'a stage event is marked as an update, not dressed as a note');
  ok(!!box.querySelector('.note-x'), 'an admin can remove one');
  // The reason this card was rebuilt: a verdict is the thing you scan for.
  const badge = box.querySelector('.note-row .v-badge');
  ok(!!badge && /^Pass$/.test(badge.textContent.trim()), 'a verdict shows as a badge, not as a sentence', badge && badge.textContent.trim());
  ok(badge.classList.contains('v-pass') && box.querySelector('.note-row.has-verdict'),
    'and the row it belongs to is marked');
  ok(box.querySelectorAll('.note-list').length === 1,
    'the thread is one list, a card per entry, not a table');

  // Every verdict the API accepts has a badge that renders it.
  const all = window.eval(`(() => {
    S.notes = { orderId: 'A-1', rows: ['pass','fail','review',null].map((v, i) => ({
      id: 'x' + i, order_id: 'A-1', author_name: 'Ravi', created_at: '2026-11-20T10:00:00Z',
      body: 'line ' + i, kind: 'note', verdict: v })) };
    return notesHtml('A-1');
  })()`);
  const b = window.document.createElement('div');
  b.innerHTML = all;
  const labels = [...b.querySelectorAll('.v-badge')].map((x) => x.textContent.trim());
  ok(labels.join('|') === 'Pass|Fail|Under review', 'pass, fail and under review all read as words', labels.join('|'));
  ok(b.querySelectorAll('.note-row').length === 4 && b.querySelectorAll('.note-row.has-verdict').length === 3,
    'a plain entry stays plain - no empty badge, no colour edge');
}

console.log('\nthe verdict is one click away, and it travels with the entry');
{
  // The real panel, in the real document: the clicks must travel through the
  // app's own handler, not a copy of its markup. The panel remembers the string
  // it last painted, so that has to be forgotten first or the repaint is
  // skipped and there is nothing to click.
  window.eval(`S.open = null; const h = document.querySelector('#drawer'); h.__html = null; h.innerHTML = '';`);
  render({ notes: true, canDelete: true });
  const drawer = window.document.querySelector('#drawer');
  const menu = drawer.querySelector('[data-act="note-verdict-menu"]');
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const tick = () => new Promise((r) => setTimeout(r, 40));

  ok(!drawer.querySelector('.note-tools').classList.contains('chips-open'), 'the three start folded');
  click(menu);
  await tick();
  ok(drawer.querySelector('.note-tools').classList.contains('chips-open'),
    'clicking Verdict opens Pass / Fail / Under review in place');

  const fail = drawer.querySelector('.v-chip.v-fail');
  click(fail);
  await tick();
  ok(fail.classList.contains('is-on') && fail.getAttribute('aria-pressed') === 'true',
    'and choosing one marks it chosen');
  ok(/Fail/.test(menu.textContent), 'the small button now says what was chosen', menu.textContent.trim());
  ok(window.eval('S.notes.verdict') === 'fail', 'the choice is remembered outside the DOM, so a repaint cannot lose it');

  // Post it: the entry carries the verdict back from the server, and the count
  // under the box says how many there are.
  const realFetch = window.fetch;
  window.fetch = async (p, o = {}) => {
    if (String(p).includes('/notes') && o.method === 'POST') {
      const sent = JSON.parse(o.body || '{}');
      return {
        ok: true, status: 200,
        json: async () => ({
          notes: [
            { id: 'n9', order_id: 'A-1', author_name: 'Ravi Sharma', created_at: '2026-11-25T09:00:00Z',
              body: sent.body, kind: 'note', verdict: sent.verdict },
          ],
          revision: '2', seq: 2, changes: {},
        }),
      };
    }
    return realFetch(p, o);
  };
  drawer.querySelector('[data-note-input="A-1"]').value = 'Galvanising is thin at the base plate';
  click(drawer.querySelector('[data-act="add-note"]'));
  await tick();
  await tick();
  window.fetch = realFetch;
  const row = drawer.querySelector('.note-row');
  ok(!!row && /Fail/.test(row.querySelector('.v-badge')?.textContent || ''),
    'the posted entry comes back with its verdict on it');
  ok(/Galvanising/.test(row.textContent), 'and the words that were written');
  ok(/1 entry/.test(drawer.querySelector('.note-count').textContent),
    'the count under the box is a sentence, not a bare number',
    drawer.querySelector('.note-count').textContent.trim());
}

console.log('\n@ in a note finds the team, not one guessed name');
{
  window.eval(`S.open = null; const h = document.querySelector('#drawer'); h.__html = null; h.innerHTML = '';`);
  render({ notes: true, canDelete: true });
  const drawer = window.document.querySelector('#drawer');
  window.eval(`S.d.users = [
    { sub: 'u1', name: 'Ravi Sharma', dept: 'Sales', role: 'owner', active: 1 },
    { sub: 'u2', name: 'Amol Sonar', dept: 'Design', role: 'staff', active: 1 },
    { sub: 'u3', name: 'Rahul Patil', dept: 'Production', role: 'staff', active: 1 },
  ];`);
  const box = drawer.querySelector('[data-note-input="A-1"]');
  const type = (v) => {
    box.value = v;
    box.setSelectionRange(v.length, v.length);
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  type('@Ra');
  const menu = drawer.querySelector('.note-compose .note-mentions');
  ok(!!menu, 'typing @ and a letter opens the team list');
  const names = [...menu.querySelectorAll('.note-mention')].map((b) => b.dataset.name);
  ok(names.length === 2 && names.includes('Ravi Sharma') && names.includes('Rahul Patil'),
    'and every matching name is offered, not one guessed pick', names.join(' | '));
  ok(!names.includes('Amol Sonar'), 'a name that does not match stays out of the way');

  const first = menu.querySelector('.note-mention');
  first.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  ok(box.value === '@' + first.dataset.name + ' ',
    'choosing one writes @Name and leaves the caret after it', box.value);
  ok(!drawer.querySelector('.note-mentions'), 'and closes the list');

  type('Hi @');
  ok(!!drawer.querySelector('.note-mentions'), 'a bare @ offers the whole team');
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  ok(!drawer.querySelector('.note-mentions'), 'Escape closes the list');
  ok(window.eval('S.open') === 'A-1', 'and does not close the drawer around it');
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

console.log('\nthe tag is honest - marking production done removes it');
{
  const row = render({ lateDone: true }).row;
  ok(!/late-production-tag/.test(row), 'no tag once Production is marked done');
  // ...and nothing to say when the date has not arrived yet.
  ok(!/late-production-tag/.test(render({ futureDue: true }).row), 'and none before it is due');
}

console.log('\nand it is styled');
for (const sel of ['.drawer-sec-head', '.count-pill', '.note-compose', '.note-row', '.note-count',
  '.note-verdict', '.note-chips', '.v-chip', '.v-badge', '.file-ring', '.note-ava', '.note-dept',
  '.note-tool', '.note-send', '.note-pill', '.note-mentions', '.note-mention',
  '.order-summary-card', '.order-summary-metrics', '.drawer-details', '.progress-insight', '.progress-qc',
  '.disp-row', '.disp-paper', '.drawer-foot', '.empty-ico', '.late-production-tag']) {
  ok(css.includes(sel), sel + ' has a rule');
}
ok((css.match(/^\.tag \{/gm) || []).length === 1, 'tags are defined once, not three times');
ok(/\.note-x \{/.test(css) && /\.note-row:hover \.note-x/.test(css), 'the delete × only appears when you mean it');
ok(/\.note-row \{[\s\S]*?border-radius: 12px/.test(css), 'each entry is its own rounded card');
ok(!/\.note-row \+ \.note-row \{ border-top/.test(css),
  'and the hairline-only thread is gone, not half left behind');
ok(/\.note-tools\.chips-open \.note-chips \{ display: inline-flex/.test(css),
  'the verdict chips are folded until asked for');
ok(/\.note-compose:focus-within/.test(css), 'and the whole box lights up when you type in it, not a bare input');
ok(/\.note-send \{[\s\S]*?background: #111d30/.test(css), 'the commit button is the one dark thing in the box');
ok(/\.note-mentions \{[\s\S]*?max-height/.test(css), 'the @ list scrolls inside the card instead of clipping');

console.log('\nthe verdict is stored, not just drawn');
{
  const schema = readFileSync('src/schema.ts', 'utf8');
  const db = readFileSync('src/db.ts', 'utf8');
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-orders.ts', 'utf8');
  ok(/ALTER TABLE order_notes ADD COLUMN verdict TEXT/.test(schema),
    'a live database gains the column by itself - no hand-run DDL');
  ok(/INSERT INTO order_notes \([^)]*verdict\)/.test(db) && /note\.verdict \|\| null/.test(db),
    'the insert writes it');
  ok(/body\.verdict === 'pass' \|\| body\.verdict === 'fail' \|\| body\.verdict === 'review'/.test(worker),
    'and the Worker accepts exactly three words, nothing free-typed');
  ok(/verdict,/.test(worker) && /kind: body\.kind === 'update'/.test(worker),
    'while a note without one stays a note');
}

console.log('\na read-only account gets the conversation, not a composer');
{
  // `cap` is stubbed false for every action, which is a Viewer: the role with
  // no powers at all. The Worker refuses these writes either way (guardWrite),
  // but the screen must not offer a box that can only come back a 403.
  const box = window.document.createElement('div');
  box.innerHTML = render({ notes: true }).html;
  ok(!box.querySelector('.note-compose'), 'no composer to type into');
  ok(!box.querySelector('[data-act="add-note"]'), 'and no Add entry button');
  ok(!box.querySelector('[data-act="tag-order"]'), 'no Tag button anywhere in the drawer');
  ok(box.querySelectorAll('.tag[data-act="untag-order"]').length === 0,
    'a tag still shows, but it is a label rather than a remove button');
  ok(box.querySelectorAll('.note-row').length === 2 && !!box.querySelector('.note-list'),
    'the conversation itself is still there to read',
    String(box.querySelectorAll('.note-row').length));
}

console.log('\nassign control reaches the tracker itself');
{
  // No tick, no floor right: the Assigned To cell stays the read-only stack.
  const plainBox = window.document.createElement('div');
  plainBox.innerHTML = render({}).html;
  ok(!plainBox.querySelector('.stage-row .pick'), 'without the right, the tracker draws no picker');
  ok(!!plainBox.querySelector('.stage-row .stage-assignee-empty, .stage-row .who-stack'),
    'and the cell still says who works the step, or that nobody does');

  // With Assign control the tracker draws the desk picker on any step, but
  // its list stays the step's own department: Design offers Amol, while the
  // Procurement step offers its own floor and not him.
  render({ assignControl: true });
  window.eval(`(() => {
    S.d.deptPeople = [
      { sub: 'u1', name: 'Ravi Sharma', dept: 'Sales', account: true, active: true, can: [] },
      { sub: 'u2', name: 'Amol Sonar', dept: 'Design', account: true, active: true, can: ['des'] },
      { sub: 'u3', name: 'Neha Purchase', dept: 'Procurement', account: true, active: true, can: [] },
      { sub: 'u4', name: 'Tarul TL', dept: 'Design', account: true, active: true, can: ['des', 'apr'] },
    ];
    S.d.meta.stages.push({ key: 'apr', no: 3, label: 'Drawing Approval', dept: 'Design', actual: 'Drawing approved' });
    openDrawer('A-1', true);
  })()`);
  const heldBox = window.document.createElement('div');
  heldBox.innerHTML = window.document.querySelector('#drawer').innerHTML;
  const pickers = heldBox.querySelectorAll('.stage-row .stage-who .pick');
  ok(pickers.length >= 1, 'with Assign control the tracker draws the picker', String(pickers.length));
  const amolDes = heldBox.querySelector('[data-act="assign-toggle"][data-stage="des"][data-sub="u2"]');
  ok(!!amolDes && /Amol Sonar/.test(amolDes.textContent), 'and the Design step offers the designer', amolDes?.textContent.trim());
  ok(!heldBox.querySelector('[data-act="assign-toggle"][data-stage="pro"][data-sub="u2"]'),
    'but the Procurement step does not offer him');
  const nehaPro = heldBox.querySelector('[data-act="assign-toggle"][data-stage="pro"][data-sub="u3"]');
  ok(!!nehaPro && /Neha Purchase/.test(nehaPro.textContent), 'and instead offers its own floor', nehaPro?.textContent.trim());
  ok(!heldBox.querySelector('[data-act="stage-request"]'), 'and nobody is demoted to asking');
  const tarulApr = heldBox.querySelector('[data-act="assign-toggle"][data-stage="apr"][data-sub="u4"]');
  ok(!!tarulApr && /Tarul TL/.test(tarulApr.textContent), 'and Drawing Approval offers the TL who carries the apr tick', tarulApr?.textContent.trim());
  ok(!heldBox.querySelector('[data-act="assign-toggle"][data-stage="apr"][data-sub="u2"]'),
    'but not every designer on the floor');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall checks passed`);
// jsdom keeps the app's clock interval alive; nothing else is pending here.
process.exit(0);
