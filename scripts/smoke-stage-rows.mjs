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
const styles = readFileSync('public/styles.css', 'utf8');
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
      { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' },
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

  // The step is overdue: the words that say so belong with the state, not under
  // the date, because \"3d late\" is a fact about the step and not the calendar.
  order.a = { sal: '2026-11-04' };
  order.verif = {};
  order.live = { stageNo: 1, rag: 'AMBER', countdown: { des: -3 } };
  const late = stageRowHtml(order, stage, { des: '2026-11-21' });

  // The shop has paused the step, with a sentence saying why.
  order.hold = { des: { at: '2026-11-20', by: 'me', note: 'customer has not released the advance' } };
  const held = stageRowHtml(order, stage, { des: '2026-11-21' });
  delete order.hold;

  // Three people on one step: the row keeps one height, so two are written and
  // the third is counted, never cut off mid-name.
  order.live = { stageNo: 1, rag: 'GREEN', countdown: { des: 3 } };
  order.asg = { des: { sub: 'designer', name: 'R. Designer', all: [
    { sub: 'designer', name: 'R. Designer' },
    { sub: 'other', name: 'P. Other' },
    { sub: 'third', name: 'S. Third' },
  ] } };
  const three = stageRowHtml(order, stage, { des: '2026-12-03' });
  order.asg = { des: { sub: 'designer', name: 'R. Designer', all: [
    { sub: 'designer', name: 'R. Designer' },
    { sub: 'other', name: 'P. Other' },
  ] } };

  // The approval row: Approve in green, Need changes in red.
  const apr = stageRowHtml({ ...order, a: { sal: '2026-11-04', des: '2026-11-20' }, apr: { apr: { state: 'pending' } } },
    { key: 'apr', no: 2, label: 'Design approval', actual: 'Design TL', dept: 'Design' }, { apr: '2026-11-24' });

  // The picker is a multi-select. Ticking a second name has to keep the first,
  // leave the list open, and say both names on the button behind it - the bug
  // this guards is the one where the menu closed on every tick and the second
  // click landed on the name that was already there.
  const pickHost = document.createElement('div');
  const solo = { sub: 'designer', name: 'R. Designer', all: [{ sub: 'designer', name: 'R. Designer' }] };
  pickHost.innerHTML = stagePickHtml(order, stage, S.d.deptPeople, solo);
  document.body.appendChild(pickHost);
  const menuEl = pickHost.querySelector('.pick-menu');
  menuEl.hidden = false;
  const optFor = (sub) => Array.from(pickHost.querySelectorAll('.pick-opt[data-sub]')).find((b) => b.dataset.sub === sub);
  optFor('other').click();
  const multi = {
    bothTicked: optFor('designer').getAttribute('aria-selected') === 'true'
      && optFor('other').getAttribute('aria-selected') === 'true',
    stillOpen: !menuEl.hidden,
    firstAndCountOnButton: (() => {
      const t = pickHost.querySelector('.pick-btn').textContent;
      return t.includes('R. Designer') && t.includes('+1');
    })(),
  };
  optFor('other').click();
  multi.removesOnSecondClick = optFor('other').getAttribute('aria-selected') === 'false'
    && optFor('designer').getAttribute('aria-selected') === 'true';
  pickHost.remove();

  cap = original;
  return { html, head, completed, later, late, held, three, apr, multi };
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
  // # · Stage/Task · Status · Planned · Assigned · Done · Action: seven columns,
  // every one of them the width its content needs.
  // Progress is gone: a step's percentage was derived from its state chip, so
  // it was the same fact twice, drawn in a column of its own.
  const want = ['#', 'stage / task', 'status', 'planned date', 'assigned to', 'done date', 'action'];
  if (labels.length !== 7) problems.push('header has ' + labels.length + ' columns, expected 7');
  if (labels.includes('progress')) problems.push('the progress column is back in the header');
  want.forEach((w, i) => { if (labels[i] !== w) problems.push(`header column ${i + 1} is "${labels[i]}", expected "${w}"`); });
}

/* ── a pending stage ────────────────────────────────────────── */
const host = box(result.html);
const row = host.querySelector('.stage-row');
if (!row) problems.push('no stage row rendered');
if (!row.classList.contains('current')) problems.push('current stage is not highlighted');
const cells = ['.stage-rail', '.stage-cell', '.stage-state', '.stage-plan', '.stage-done-cell', '.stage-who', '.stage-act'];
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
  // One line, whatever the team: the first name, then how many more are on it.
  // Two names stacked in the field made a shared step look like another control.
  if (!/\+1/.test(pickBtn.textContent)) problems.push('a shared step does not count the second person');
  if (pickBtn.querySelectorAll('.who-line').length !== 1) problems.push('the field grew a second line for a shared step');
  if (!/P\. Other/.test(pickBtn.querySelector('.who-line')?.getAttribute('title') || '')) {
    problems.push('the other names on the step are not in the field title');
  }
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
const tally = row.querySelector('.stage-act .stage-tally');
if (tally) {
  // The Design step's control is its real tally - the two parts done - and
  // the step's actions stay behind the same click, in the menu.
  if (!/^\d+ \/ 2 Done$/.test(tally.textContent.trim())) problems.push('the tally does not read N / 2 Done (' + tally.textContent.trim() + ')');
  if (tally.dataset.act !== 'act-menu-open') problems.push('the tally is not a menu');
} else if (!doneBtn) problems.push('Mark done control missing');
else {
  if (!doneBtn.classList.contains('ok')) problems.push('Mark done is not in the green style');
  if (!doneBtn.querySelector('svg')) problems.push('Mark done has no icon');
  if (!/Mark Done/.test(doneBtn.textContent)) problems.push('Mark Done label missing');
  if (doneBtn.dataset.act !== 'act-menu-open') problems.push('the action is not a menu');
  if (!doneBtn.querySelector('svg:last-child')) problems.push('the menu has no caret');
}
// No progress cell on any row - the state chip is the only place a step's
// state is written, and the drawer header carries the order's own progress.
if (row.querySelector('.stage-progress')) problems.push('the row still carries a progress bar');
if (row.querySelector('.pg-txt, .pg-bar')) problems.push('a progress number/bar survived on the row');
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
if (doneWho.length !== 1) problems.push('a shared finished step should stay one line, got ' + doneWho.length);
if (!/\+1/.test(doneRow.querySelector('.stage-who')?.textContent || '')) problems.push('a shared finished step does not count the other person');
if (!/R\. Designer/.test(doneRow.querySelector('.stage-who')?.textContent || '')) problems.push('the team is not listed on a finished step');
// ...and the person who signed it is with the day they signed it - date and
// name are one fact, in one cell.
const doneBy = doneRow.querySelector('.stage-done-cell .done-by');
if (doneBy?.textContent.trim() !== 'by R. Checker') problems.push('the signer is not under the done date (' + (doneBy?.textContent || '') + ')');
// A finished step reads its state on the button - Marked Done - and an admin
// reopens it from the menu, with a reason - never by a stray Undo beside the tick.
const undo = doneRow.querySelector('.stage-act .act-btn');
const undoTally = doneRow.querySelector('.stage-act .stage-tally');
if (undo) {
  if (/Undo/.test(undo.textContent || '')) problems.push('the Undo button is back beside a done step');
  if (!/Marked Done/.test(undo.textContent || '')) problems.push('a done step does not read Marked Done (' + (undo.textContent || '') + ')');
} else if (!undoTally) problems.push('the done step has no action control');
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
  // Every open row carries the same control - the shop read an empty action cell
  // as a broken table.
  const laterBtn = late.querySelector('.stage-act .act-btn');
  if (!laterBtn) problems.push('a step further down the line has no action control');
  else if (!/Mark Done/.test(laterBtn.textContent)) problems.push('a later step does not offer Mark Done (' + laterBtn.textContent + ')');
  const laterOpts = Array.from(late.querySelectorAll('.stage-act .act-opt')).map((o) => o.dataset.act);
  if (!laterOpts.includes('stage-hold')) problems.push('a later step has no On Hold in its menu');
  if (late.classList.contains('current')) problems.push('a step that has not come up yet is drawn as current');
}

/* ── how long is left, under the state ──────────────────────── */
{
  const st = row.querySelector('.stage-state');
  if (!/3d left/.test(st?.textContent || '')) problems.push('the countdown is not under the state (' + (st?.textContent || '') + ')');
  if (/\dd (left|late)/.test(row.querySelector('.stage-plan')?.textContent || '')) {
    problems.push('the countdown is still sitting under the planned date');
  }
  const lateRow = box(result.late).querySelector('.stage-row');
  if (!/3d late/.test(lateRow.querySelector('.stage-state')?.textContent || '')) {
    problems.push('an overdue step does not say how late it is, under its state');
  }
  if (!lateRow.querySelector('.stage-state .cd.late')) problems.push('the late line has no late styling');
}

/* ── on hold ────────────────────────────────────────────────── */
{
  const heldRow = box(result.held).querySelector('.stage-row');
  if (!heldRow.classList.contains('held')) problems.push('a held row is not marked held');
  const chip = heldRow.querySelector('.stage-state .stage-chip');
  if (!chip || !chip.classList.contains('hold')) problems.push('a held step does not wear the hold chip');
  else if (!/On Hold/.test(chip.textContent)) problems.push('the hold chip does not say On Hold (' + chip.textContent + ')');
  else if (!chip.querySelector('svg')) problems.push('the hold chip has no pause icon');
  if (!/on hold/i.test(heldRow.querySelector('.stage-state')?.textContent || '')) {
    problems.push('a held step does not say it is on hold under its state');
  }
  const opts = Array.from(heldRow.querySelectorAll('.stage-act .act-opt'));
  if (!opts.some((o) => o.dataset.act === 'stage-resume')) problems.push('a held step cannot be resumed');
  if (opts.some((o) => o.dataset.act === 'stage-hold')) problems.push('a held step still offers to hold itself again');
}

/* ── the action menu is coloured by what it does ─────────────── */
{
  const doneOpt = row.querySelector('.stage-act .act-opt[data-act="stage-set"]');
  if (!doneOpt || !doneOpt.classList.contains('ok')) problems.push('Mark Done is not green in the menu');
  const holdOpt = row.querySelector('.stage-act .act-opt[data-act="stage-hold"]');
  if (!holdOpt) problems.push('the menu has no On Hold');
  else if (!holdOpt.classList.contains('hold')) problems.push('On Hold is not in its own warm tone');
  if (!holdOpt.querySelector('svg')) problems.push('On Hold has no icon');
  const changes = box(result.apr).querySelector('.stage-act .act-opt[data-act="stage-changes"]');
  if (!changes) problems.push('the approval row has no Need Changes');
  else if (!changes.classList.contains('bad')) problems.push('Need Changes is not red in the menu');
}

/* ── three people on one step, one height ───────────────────── */
{
  const threeRow = box(result.three).querySelector('.stage-row');
  const lines = threeRow.querySelectorAll('.stage-who .who-line');
  if (lines.length !== 1) problems.push('three names are written as ' + lines.length + ' lines, expected 1');
  if (!threeRow.querySelector('.stage-who .who-more')) problems.push('the other people on the step are not counted');
  else if (!/\+2/.test(threeRow.querySelector('.stage-who .who-more').textContent)) problems.push('the count is not +2');
  if (!/S\. Third/.test(threeRow.querySelector('.stage-who .who-stack')?.getAttribute('title') || '')) {
    problems.push('the hidden third name is not in the cell title');
  }
}

/* ── the menu is the same three lines on every row ───────────── */
{
  const labels = Array.from(row.querySelectorAll('.stage-act .act-opt')).map((o) => o.textContent.trim());
  const want = ['Mark Done', 'On Hold', 'Need Changes'];
  want.forEach((w, i) => {
    if (labels[i] !== w) problems.push(`menu line ${i + 1} is "${labels[i] || '-'}", expected "${w}"`);
  });
  if (!row.querySelector('.stage-act .act-opt[data-act="stage-set"]')) problems.push('the menu does not open the same act as the button');
  if (!row.querySelector('.stage-act .act-opt[data-act="stage-hold"]')) problems.push('the menu has no On Hold');
  const changes = row.querySelector('.stage-act .act-opt[data-act="stage-changes"]');
  if (!changes) problems.push('the menu has no Need Changes');
  else if (!changes.dataset.stage) problems.push('Need Changes does not say which step it is about');
  else if (!changes.classList.contains('bad')) problems.push('Need Changes is not red');

  // A row whose work above it is still open keeps the same three lines, but the
  // Mark Done line knows which step it is waiting for.
  const lateMenu = Array.from(box(result.later).querySelectorAll('.stage-act .act-opt'));
  const lateFirst = lateMenu[0];
  if (!lateFirst) problems.push('a later row has no menu');
  else {
    if (lateFirst.textContent.trim() !== 'Mark Done') problems.push('a later row does not start its menu with Mark Done');
    if (lateFirst.dataset.act !== 'stage-blocked') problems.push('a later row can be signed off before the step above it');
    if (!/Design & BOM/.test(lateFirst.dataset.wait || '')) {
      problems.push('a blocked step does not name the step it is waiting for (' + (lateFirst.dataset.wait || '') + ')');
    }
    if (!lateMenu[1] || lateMenu[1].textContent.trim() !== 'On Hold') problems.push('a later row has no On Hold second');
    if (!lateMenu[2] || lateMenu[2].textContent.trim() !== 'Need Changes') problems.push('a later row has no Need Changes third');
  }
}

/* ── the picker is a multi-select ───────────────────────────── */
{
  if (!result.multi.bothTicked) problems.push('ticking a second name drops the first');
  if (!result.multi.stillOpen) problems.push('the picker closes on every tick, so a team cannot be picked');
  if (!result.multi.firstAndCountOnButton) problems.push('the button behind the picker does not name the first person and count the rest');
  if (!result.multi.removesOnSecondClick) problems.push('clicking a ticked name again does not take them off');
}

/* ── one field, one size, on every row ──────────────────────── */
{
  // The assigned-to box is the widest thing in the row after the name, and it
  // used to size itself to the name inside it: a short name made a short card
  // and the column came out ragged. One width, one height, whoever is on it.
  if (!/\.stage-who \.pick-btn \{[^}]*width: 100%/.test(styles)) problems.push('the assigned-to button does not fill its column');
  if (!/\.stage-who \.pick-btn \{[^}]*min-height: 32px/.test(styles)) problems.push('the assigned-to button has no one height');
  if (!/\.stage-who \.who-stack \{[^}]*min-height: 32px/.test(styles)) problems.push('the names on a done row are not the same box as the picker');
  if (!/\.stage-who \.pick-btn > svg:last-child \{[^}]*margin-left: auto/.test(styles)) problems.push('the caret does not sit at the field edge');
  if (!/\.stage-who > \.pick,[\s\S]{0,120}width: 100%/.test(styles)) problems.push('the picker wrapper does not fill the cell');
  // One card, not two: the names inside the picker carry no box of their own,
  // and the column is narrow enough that the field does not look half empty.
  if (!/\.stage-who \.pick-stack \{[^}]*border: 0/.test(styles)) problems.push('the names inside the picker draw a second box');
}

/* ── one width, one middle ─────────────────────────────────── */
{
  // The user's note on the table: the boxes under the titles were three widths
  // and the titles sat over the left edge of them, so the table read as a form.
  // Every control is now one width, every title sits in the middle of its own
  // column, and the two dates and the action are the same box as each other.
  const block = styles.match(/\.stage-head, \.stage-row \{([^}]*)\}/);
  const grid = block ? block[1].match(/grid-template-columns:\s*([^;]+);/) : null;
  // Split the tracks on the spaces *outside* minmax(), so a track stays one
  // track instead of two halves.
  const splitTracks = (t) => {
    const out = []; let depth = 0; let cur = '';
    for (const ch of t.trim()) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  };
  const tracks = grid ? splitTracks(grid[1]) : [];
  // rail · name · status · planned · assigned · done · action
  if (tracks.join(' ') !== '24px 162px 120px 124px 200px 124px 134px') {
    problems.push('the stage table columns are not the seven the row is drawn on (' + tracks.join(' ') + ')');
  }
  // No track eats the slack. A flexible column opens a hole after the step's
  // name (or before the dates), and one hole is all it takes for the row to
  // stop looking evenly spaced.
  if (tracks.some((t) => /fr|%|auto/.test(t))) {
    problems.push('a column is still flexible, so the seams cannot be equal (' + tracks.join(' ') + ')');
  }
  if (tracks.length === 7) {
    if (tracks[3] !== tracks[5]) problems.push('the planned and done dates are different widths');
    if (parseInt(tracks[6], 10) >= 136) problems.push('the action box did not get narrower than it was');
    // The people field is the roomiest control: a full name has to read in it.
    if (parseInt(tracks[4], 10) < 190) problems.push('the name field is too narrow for a full name (' + tracks[4] + ')');
    if (parseInt(tracks[1], 10) > 175) problems.push('the step-name column is wide enough to open a hole after it');
    // The columns plus their seams have to add up to the drawer: a table that
    // ends short leaves the last box floating in the middle of the row.
    const sum = tracks.reduce((n, t) => n + parseInt(t, 10), 0) + 12 * 6;
    if (sum < 940) problems.push('the columns do not fill the row (' + sum + 'px)');
  }
  if (!/justify-content: space-between/.test(block ? block[1] : '')) {
    problems.push('the few leftover pixels are not shared equally between the seams');
  }
  if (!/grid-template-columns: 24px[^;]*;\s*\n\s*column-gap: 12px;/.test(styles)) {
    problems.push('the table does not use one gap for every seam');
  }
  // The band has no border, the rows do - so its padding is 6/13px to keep the
  // header tracks on the same pixels as the row tracks.
  if (!/\.stage-head \{[^}]*padding: 8px 13px 8px 6px/.test(styles)) {
    problems.push('the header band is offset from the rows it names');
  }
  // Every title is centred over its own box; the step's name reads from the left.
  if (!/\.stage-head span \{[^}]*text-align: center/.test(styles)) problems.push('the column titles are not centred over their boxes');
  if (!/\.stage-head span:nth-child\(2\) \{ text-align: left; \}/.test(styles)) problems.push('the step name is centred instead of reading from the left');
  if (/\.stage-head span:last-child \{[^}]*text-align: right/.test(styles)) problems.push('the action title is still pushed to the right edge');
  // The cells hold the same line: the dates and the action fill their column,
  // the name picker, the state and the bar sit in the middle of theirs.
  if (!/\.stage-plan \.date-chip,\s*\n\s*\.stage-done-cell \.date-chip \{ width: 100%; justify-content: center; \}/.test(styles)) {
    problems.push('the two dates are not the same box as the action');
  }
  if (!/\.stage-state \{ justify-items: center; text-align: center; \}/.test(styles)) problems.push('the state is not centred in its column');
  if (!/\.stage-who \{ justify-content: center; \}/.test(styles)) problems.push('the assigned-to field is not centred in its column');
  if (!/\.stage-act \{ display: flex; justify-content: center; \}/.test(styles)) problems.push('the action is not centred in its column');
  if (/\.stage-progress|\bp\.pg-bar\b|\.pg-txt/.test(styles)) problems.push('the progress bar styles are still in the sheet');
  // The done date's dash is a middle, not a left margin.
  if (!/\.stage-done-cell \{ text-align: center; \}/.test(styles)) problems.push('the done date (and its dash) is not centred');
  // ...and the phone card, which has no titles, reads from the left again.
  if (!/\.stage-state \{ grid-area: state; justify-items: start; text-align: left; \}/.test(styles)) {
    problems.push('the phone card keeps the table\'s centring on the state');
  }
  if (!/\.stage-plan \{ text-align: left; \}/.test(styles)) problems.push('the phone card centres the date under nothing');
  if (!/\.stage-plan \.date-chip \{ width: auto; justify-content: flex-start; \}/.test(styles)) {
    problems.push('the phone card stretches the date chip across the line');
  }
}

if (problems.length) {
  console.error('FAIL - stage row smoke test:');
  problems.forEach((problem) => console.error('  • ' + problem));
  process.exit(1);
}
console.log('ok - stage table renders header, plan, done, picker and actions');
process.exit(0);
