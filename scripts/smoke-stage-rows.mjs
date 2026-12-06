/**
 * Exercise the stage table with realistic plan data so markup regressions and
 * missing inline icons are caught before they reach production.
 *
 * The row is a small table now - header, then six cells on every row - so the
 * things worth guarding are the ones that make it a table and not a pile:
 * the header exists and names all six columns, every row carries all six cells,
 * the planned date is read-only, and the picker is ours (not a native select).
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const result = window.eval(`(() => {
  const original = cap;
  cap = () => true;
  S.d = {
    me: { sub: 'me', role: 'owner' },
    today: '2026-11-25',
    deptPeople: [
      { dept: 'Design', sub: 'designer', name: 'R. Designer' },
      { dept: 'Design', sub: 'other', name: 'P. Other' },
      // Purchase with the Design tick: Access control says what a person may do,
      // not who belongs in somebody else's list.
      { dept: 'Purchase', sub: 'buyer', name: 'P. Buyer', can: ['des'] },
      { dept: 'Management', sub: 'boss', name: 'B. Owner', role: 'admin', can: ['des'] },
    ],
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
      { key: 'des', no: 1 },
      { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' },
    ] },
  };
  const order = {
    id: 'TEST-1',
    // The hand-over is behind us, so Design is the step the order sits on.
    a: { sal: '2026-11-04' },
    // Two people on one step: the plant's normal case, and the reason the field
    // is a list rather than a single name.
    asg: { des: { sub: 'designer', name: 'R. Designer', all: [
      { sub: 'designer', name: 'R. Designer' },
      { sub: 'other', name: 'P. Other' },
    ] } },
    stageRequests: [],
    verif: {},
    live: { stageNo: 1, rag: 'GREEN', countdown: { des: 3 } },
  };
  const stage = { key: 'des', no: 1, actual: 'Design TL', label: 'Design & BOM', dept: 'Design' };
  const html = stageRowHtml(order, stage, { des: '2026-12-03' });
  const head = stageHeadHtml();
  // A step further down the line, while Design is still open above it.
  const later = stageRowHtml(order, { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' }, { mat: '2026-12-11' });
  order.a.des = '2026-11-24';
  order.verif = { des: { sub: 'checker', name: 'R. Checker' } };
  const completed = stageRowHtml(order, stage, { des: '2026-12-03' });
  cap = original;
  return { html, head, completed, later };
})()`);

const box = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};

const problems = [];

/* ── the header ─────────────────────────────────────────────── */
const headHost = box(result.head);
const head = headHost.querySelector('.stage-head');
if (!head) problems.push('column header row missing');
else {
  const labels = Array.from(head.querySelectorAll('span')).map((s) => s.textContent.trim().toLowerCase());
  // Seven columns: the state got one of its own, because that is the only way
  // the chips line up from row to row.
  // Six columns: the team column went, and its width went to the stage name and
  // the assignees - the two things that were being cut off.
  // # · Stage/Task · Status · Planned · Assigned · Done · Progress · Action:
  // eight columns, the status among them, the numbers on a rail of their own.
  const want = ['#', 'stage / task', 'status', 'planned date', 'assigned to', 'done date', 'progress', 'action'];
  if (labels.length !== 8) problems.push('header has ' + labels.length + ' columns, expected 8');
  want.forEach((w, i) => { if (labels[i] !== w) problems.push(`header column ${i + 1} is "${labels[i]}", expected "${w}"`); });
}

/* ── a pending stage ────────────────────────────────────────── */
const host = box(result.html);
const row = host.querySelector('.stage-row');
if (!row) problems.push('no stage row rendered');
if (!row.classList.contains('current')) problems.push('current stage is not highlighted');
const cells = ['.stage-rail', '.stage-cell', '.stage-state', '.stage-plan', '.stage-done-cell', '.stage-who', '.stage-progress', '.stage-act'];
cells.forEach((c) => { if (!row.querySelector(c)) problems.push('pending row is missing its ' + c + ' cell'); });

const chip = row.querySelector('.stage-plan .date-chip .date-txt');
if (!chip) problems.push('planned-date chip missing');
else if (!/03 Dec 26/.test(chip.textContent)) problems.push('planned chip does not show the plan (' + chip.textContent + ')');
// The plan is the promise to the customer; nothing on the row may change it.
if (row.querySelector('.stage-plan input')) problems.push('the planned date still carries a date input');
if (row.querySelector('.stage-plan button, .stage-plan label')) problems.push('the planned date is still clickable');
if (row.querySelector('.stage-plan .date-chip')?.getAttribute('contenteditable')) problems.push('planned date is editable');

// The department is the sub-name now, on its own line under the title.
if (!/\(Design TL\)/.test(row.querySelector('.stage-sub')?.textContent || '')) problems.push('the step does not say who does it');
if (!row.querySelector('.stage-done-cell .date-none')) problems.push('an open step should show a dash for the done date');

if (!row.querySelector('.stage-who .pick')) problems.push('assignee picker missing');
if (row.querySelector('.stage-who select')) problems.push('the picker is still a native select (it cannot be rounded)');
const pickBtn = row.querySelector('.stage-who .pick-btn');
if (!pickBtn) problems.push('picker button missing');
else {
  if (!pickBtn.querySelector('svg')) problems.push('picker button has no chevron/user icon');
  if (!/R\. Designer/.test(pickBtn.textContent)) problems.push('picker does not show the current person');
  // The step is shared, and a shared step says so by naming both people, one
  // per line - "R. Designer +1" made the office ask who the other one was.
  if (!/P\. Other/.test(pickBtn.textContent)) problems.push('a shared step does not list the second person');
  if (/\+\d/.test(pickBtn.textContent)) problems.push('the picker still counts people instead of naming them');
  if (pickBtn.getAttribute('aria-haspopup') !== 'listbox') problems.push('picker does not advertise itself as a list');
}
const menu = row.querySelector('.stage-who .pick-menu');
if (!menu) problems.push('picker list missing');
else {
  if (!menu.hasAttribute('hidden')) problems.push('picker list should start closed');
  const opts = Array.from(menu.querySelectorAll('.pick-opt'));
  if (opts.length !== 3) problems.push('picker should offer clear + 2 people, got ' + opts.length);
  opts.forEach((o) => {
    if (o.dataset.act !== 'assign-toggle') problems.push('picker option does not tick a name (' + o.dataset.act + ')');
    if (!o.dataset.order || !o.dataset.stage) problems.push('picker option does not say which order/stage');
  });
  const clear = opts.find((o) => o.dataset.sub === '');
  if (!clear) problems.push('picker cannot clear the assignment');
  else if (clear.dataset.clear !== '1') problems.push('the clear option does not say what it clears');
  // Both names on the step are ticked, not just the first.
  const ticked = opts.filter((o) => o.getAttribute('aria-selected') === 'true');
  if (ticked.length !== 2) problems.push('only ' + ticked.length + ' of 2 people on the step are shown as on it');
}

// One control per row: the label says the one thing this row is asking for, and
// the rest of the step's actions live behind its caret.
const doneBtn = row.querySelector('.stage-act .act-btn');
if (!doneBtn) problems.push('Mark done control missing');
else {
  if (!doneBtn.classList.contains('ok')) problems.push('Mark done is not in the green style');
  if (!doneBtn.querySelector('svg')) problems.push('Mark done has no icon');
  if (!/Mark Done/.test(doneBtn.textContent)) problems.push('Mark Done label missing');
  if (doneBtn.dataset.act !== 'act-menu-open') problems.push('the action is not a menu');
  if (!doneBtn.querySelector('svg:last-child')) problems.push('the menu has no caret');
}
// Progress is a number with a bar, on every row.
const pg = row.querySelector('.stage-progress');
if (!pg) problems.push('progress cell missing');
else {
  if (!/%/.test(pg.querySelector('.pg-txt')?.textContent || '')) problems.push('progress has no percentage');
  if (!pg.querySelector('.pg-bar .pg-fill')) problems.push('progress has no bar');
}
// The numbers sit on a rail, so the eight steps read as one journey.
if (!row.querySelector('.stage-rail .stage-dot')) problems.push('the rail dot is missing');
if (host.querySelectorAll('.stage-row').length !== 1) problems.push('expected exactly one stage row');
// The title is the work; the state is the chip; the sub-name - who does it -
// sits under the title in brackets.
if (!/Design & BOM/.test(row.querySelector('.stage-name')?.textContent || '')) problems.push('stage title missing');
const metaTxt = row.querySelector('.stage-sub')?.textContent || '';
if (!/\(Design TL\)/.test(metaTxt)) problems.push('sub-name is not shown in brackets under the title (' + metaTxt + ')');
const stateChip = row.querySelector('.stage-chip');
if (!stateChip) problems.push('the row has no state chip');
else if (!/In Progress/.test(stateChip.textContent)) problems.push('a shared step is not "In Progress" (' + stateChip.textContent + ')');
else if (!stateChip.querySelector('svg')) problems.push('the status chip has no icon');

/* ── a finished stage ───────────────────────────────────────── */
const doneHost = box(result.completed);
const doneRow = doneHost.querySelector('.stage-row.done');
if (!doneRow) problems.push('done row is not marked done');
if (!doneRow.querySelector('.stage-dot.ok svg')) problems.push('a finished step should show a tick on the rail, not a number');
const doneChip = doneRow.querySelector('.stage-done-cell .date-chip.ok');
if (!doneChip) problems.push('done-date chip missing');
else if (!/24 Nov 26/.test(doneChip.textContent)) problems.push('done chip shows the wrong day (' + doneChip.textContent + ')');
const planChip = doneRow.querySelector('.stage-plan .date-chip');
if (!planChip) problems.push('a finished step should still show the planned day (plan vs actual)');
else if (!/03 Dec 26/.test(planChip.textContent)) problems.push('finished plan chip is empty (' + planChip.textContent + ')');
if (doneRow.querySelector('.stage-who .pick')) problems.push('a finished step must not offer the picker');
// Every name on the step is stacked in Assigned to, one per line.
const doneWho = doneRow.querySelectorAll('.stage-who .who-line');
if (doneWho.length !== 2) problems.push('a shared finished step should list both names, got ' + doneWho.length);
if (!/R\. Designer/.test(doneRow.querySelector('.stage-who')?.textContent || '')) problems.push('the team is not listed on a finished step');
// ...and the person who signed it is with the day they signed it - date and
// name are one fact, in one cell.
const doneBy = doneRow.querySelector('.stage-done-cell .done-by');
if (doneBy?.textContent.trim() !== 'by R. Checker') problems.push('the signer is not under the done date (' + (doneBy?.textContent || '') + ')');
// A finished step is reopened by an admin, with a reason - never by a stray
// Undo beside the tick.
const undo = doneRow.querySelector('.stage-act .act-btn');
if (/Undo/.test(undo?.textContent || '')) problems.push('the Undo button is back beside a done step');
if (!/Reopen/.test(undo?.textContent || '')) problems.push('an admin has no Reopen on a done step');
const undoList = doneRow.querySelector('.stage-act .act-list');
if (!undoList) problems.push('the done step has no action menu');
else if (!undoList.querySelector('.act-opt')) problems.push('the action menu has no options');
else if (!undoList.querySelector('.act-opt[data-act="stage-reopen"]')) problems.push('Reopen is not wired to the reopen act');

if (!/Done/.test(doneRow.querySelector('.stage-chip')?.textContent || '')) problems.push('a finished step has no done chip');

/* ── the department's own people, and nobody else ────────────── */
{
  const text = row.querySelector('.stage-who')?.textContent || '';
  if (/P\. Buyer/.test(text)) problems.push('a Purchase person is offered on the Design step');
  if (/B\. Owner/.test(text)) problems.push('an admin account is offered as a step assignee');
}

/* ── a later step waits its turn ─────────────────────────────── */
{
  const laterHost = box(result.later);
  const late = laterHost.querySelector('.stage-row');
  const chip = late.querySelector('.stage-chip')?.textContent || '';
  if (!/Not Started/.test(chip)) problems.push('a step below an open one is not "Not Started" (' + chip + ')');
  if (late.querySelector('.stage-act .stage-btn')) problems.push('a step that has not come up yet offers a button');
  if (late.classList.contains('current')) problems.push('a step that has not come up yet is drawn as current');
}

if (problems.length) {
  console.error('FAIL - stage row smoke test:');
  problems.forEach((problem) => console.error('  • ' + problem));
  process.exit(1);
}
console.log('ok - stage table renders header, plan, done, picker and actions');
process.exit(0);
