/**
 * The Design Board, drawn the way the shop drew it.
 *
 * This screen is the designers' working view of the Design & BOM step: the pool
 * of orders waiting to be picked up, a designer's own work with Start and
 * Submit, the TL's board of who is carrying what, the approvals queue, and a
 * full list. It reads the same order/stage data the Stages screen reads, so the
 * status here has to be derived from exactly the fields the pipeline stores -
 * and the two facts it adds (when design started, the revision count) have to
 * ride the snapshot the way every other order field does.
 *
 * The view is rendered from a snapshot written here, not from the network.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

let bad = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
// Signed out: boot stops at the gate, and this smoke drives the view itself.
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 300));

const TODAY = '2026-12-06';

// One order, shaped the way the Worker sends it: actuals (`a`), the stage
// assignees (`asg`), the approval verdict (`apr`), and the Design Board facts
// (`dboard`). `live.plan` carries the planned design date the deadline reads.
const order = (over) => ({
  id: 'ARS-2627-001', customer: 'ECG Solar', project: 'Rooftop RCC', structure_type: 'rooftop',
  mt: 12, conf_date: '2026-12-01', due_date: '2026-12-20', status: 'open',
  a: {}, asg: {}, apr: {}, verif: {},
  dboard: { started_at: null, started_by: null, revision: 0 },
  live: { plan: { des: '2026-12-10' }, rag: 'GREEN', stageNo: 1, daysLeft: 4, progress: 12 },
  ...over,
});

const designer = (sub, name) => ({ sub, name, email: `${sub}@x`, active: true, dept: 'Design', role: 'editor' });
const users = [
  designer('d1', 'Om Tale'),
  designer('d2', 'Rushikesh Dhumal'),
  { sub: 'tl', name: 'PT', email: 'tl@x', active: true, dept: 'Design', role: 'manager' },
  { sub: 's1', name: 'SC', email: 's1@x', active: true, dept: 'Sales', role: 'editor' },
];

// Snapshots for each role. The capabilities decide which tabs and buttons show,
// exactly as the server would send them.
const snapTL = {
  me: { sub: 'tl', name: 'PT', role: 'manager', dept: 'Design' },
  orders: [
    // pool: design open, nobody on it
    order({ id: 'ORD-1', customer: 'Patil', project: 'Rooftop', a: {}, asg: {}, apr: {}, dboard: { started_at: null, revision: 0 } }),
    // accepted: someone on it, not started
    order({ id: 'ORD-2', customer: 'Shinde', project: 'Tin shed', asg: { des: { all: [{ sub: 'd1', name: 'Om Tale' }] } } }),
    // active: started, in progress
    order({ id: 'ORD-3', customer: 'Kulkarni', project: 'Ground mount', asg: { des: { all: [{ sub: 'd1', name: 'Om Tale' }] } }, dboard: { started_at: '2026-12-03', started_by: 'd1', revision: 0 } }),
    // review: design done, waiting for TL
    order({ id: 'ORD-4', customer: 'Agale', project: 'Rooftop', a: { des: '2026-12-05' }, asg: { des: { all: [{ sub: 'd2', name: 'Rushikesh Dhumal' }] } }, apr: { apr: { state: 'pending' } } }),
    // changes: TL asked, note carried back
    order({ id: 'ORD-5', customer: 'Bhosle', project: 'Tin shed', a: { des: '2026-12-02' }, asg: { des: { all: [{ sub: 'd2', name: 'Rushikesh Dhumal' }] } }, apr: { apr: { state: 'changes', note: 'BOM row 3 - MS angle missing' } }, dboard: { started_at: '2026-11-30', revision: 2 } }),
    // done: approved
    order({ id: 'ORD-6', customer: 'Patil 2', project: 'Rooftop', a: { des: '2026-12-01', apr: '2026-12-04' }, asg: { des: { all: [{ sub: 'd1', name: 'Om Tale' }] } }, apr: { apr: { state: 'approved' } } }),
    // late: pool order whose design deadline passed
    order({ id: 'ORD-7', customer: 'Late Co', project: 'Rooftop', a: {}, asg: {}, apr: {}, dboard: { started_at: null, revision: 0 }, live: { plan: { des: '2026-12-01' }, rag: 'AMBER', stageNo: 1, daysLeft: -5, progress: 0 } }),
  ],
  users,
  capabilities: { apr: true, des: true, page_design_board: true },
  settings: { off: [0], holidays: [] },
  today: TODAY,
};

const snapDesigner = {
  me: { sub: 'd1', name: 'Om Tale', role: 'editor', dept: 'Design' },
  orders: snapTL.orders,
  users,
  capabilities: { des: true, page_design_board: true },
  settings: { off: [0], holidays: [] },
  today: TODAY,
};

const snapSales = {
  me: { sub: 's1', name: 'SC', role: 'editor', dept: 'Sales' },
  orders: snapTL.orders,
  users,
  capabilities: { page_design_board: true },
  settings: { off: [0], holidays: [] },
  today: TODAY,
};

function renderFor(snap) {
  window.eval(`S.designTab = null; S.designRole = ''; S.d = ${JSON.stringify(snap)};`);
  return window.eval('viewDesignBoard()');
}

console.log('status is derived from the stage data, not a stored field');
{
  const S = (o) => window.eval(`designStatus(${JSON.stringify(o)})`);
  ok(S(order({ a: {}, asg: {}, apr: {}, dboard: { started_at: null, revision: 0 } })) === 'pool',
    'no team, not started -> pool');
  ok(S(order({ asg: { des: { all: [{ sub: 'd1', name: 'Om' }] } } })) === 'accepted',
    'someone on it, not started -> accepted');
  ok(S(order({ asg: { des: { all: [{ sub: 'd1', name: 'Om' }] } }, dboard: { started_at: '2026-12-01', revision: 0 } })) === 'active',
    'started, not done -> active');
  ok(S(order({ a: { des: '2026-12-01' }, apr: { apr: { state: 'pending' } } })) === 'review',
    'design done, pending -> review');
  ok(S(order({ a: { des: '2026-12-01' }, apr: { apr: { state: 'changes' } } })) === 'changes',
    'design done, changes -> changes');
  ok(S(order({ a: { des: '2026-12-01' }, apr: { apr: { state: 'approved' } } })) === 'done',
    'design done, approved -> done');
}

console.log('\nthe TL sees the board, the pool, approvals and the full list');
{
  const d = window.document.createElement('div');
  d.innerHTML = renderFor(snapTL);

  // counters: pool 2 (ORD-1, ORD-7), in progress 2 (accepted+active), review 1, late 1 (ORD-7)
  const stats = [...d.querySelectorAll('.dstats .stat')];
  ok(stats.length === 4, 'four counters', String(stats.length));
  const statText = stats.map((s) => s.textContent.replace(/\s+/g, ' ').trim());
  ok(/2/.test(statText[0]) && /Pool/.test(statText[0]), 'pool count is 2', statText[0]);
  ok(/2/.test(statText[1]) && /In progress/.test(statText[1]), 'in progress is 2', statText[1]);
  ok(/1/.test(statText[2]) && /In review/.test(statText[2]), 'in review is 1', statText[2]);
  ok(/1/.test(statText[3]) && /Late/.test(statText[3]), 'late is 1', statText[3]);

  const tabs = [...d.querySelectorAll('.dtabs button')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());
  ok(tabs.length === 4, 'four tabs for the TL', String(tabs.length));
  ok(tabs[0] === 'Board', 'the board is the first tab', tabs[0]);

  // The board is the default tab: one column per designer.
  const cols = [...d.querySelectorAll('.dcol')];
  ok(cols.length === 2, 'two designer columns (the two Design people)', String(cols.length));
  ok(/Om Tale/.test(d.querySelector('.dboard').textContent), 'the board names a designer');
  ok(/1 open|2 open/.test(d.querySelector('.dboard').textContent), 'the board shows a per-designer open count');

  // Switch to approvals and check the actions.
  window.eval(`S.designTab = 'review';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const reviewCards = [...d.querySelectorAll('.djob')];
  ok(reviewCards.length === 1, 'one order awaiting approval', String(reviewCards.length));
  const approveBtn = [...reviewCards[0].querySelectorAll('button[data-act]')].find((b) => b.dataset.act === 'stage-set' && b.dataset.stage === 'apr');
  const changesBtn = [...reviewCards[0].querySelectorAll('button[data-act]')].find((b) => b.dataset.act === 'stage-changes');
  ok(!!approveBtn && /Approve/.test(approveBtn.textContent), 'Approve calls the apr stage-set');
  ok(!!changesBtn && /Need changes/.test(changesBtn.textContent), 'Need changes opens the note dialog');
}

console.log('\nthe designer sees the pool and their own work, with Start and Submit');
{
  const d = window.document.createElement('div');
  d.innerHTML = renderFor(snapDesigner);
  const tabs = [...d.querySelectorAll('.dtabs button')].map((b) => b.textContent.replace(/\d+$/, '').trim());
  ok(tabs.length === 3 && tabs[0] === 'Pool' && tabs[1] === 'My work', 'designer tabs: Pool, My work, All', tabs.join(' / '));

  // Pool: the designer gets an Accept button on a pooled order.
  window.eval(`S.designTab = 'pool';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const poolCards = [...d.querySelectorAll('.djob')];
  ok(poolCards.length === 2, 'two pooled orders', String(poolCards.length));
  const accept = [...poolCards[0].querySelectorAll('button[data-act]')].find((b) => b.dataset.act === 'stage-claim' && b.dataset.stage === 'des');
  ok(!!accept && /Accept/.test(accept.textContent), 'the designer can Accept a pooled order');

  // My work: Om is on ORD-2 (accepted) and ORD-3 (active). Start + Submit.
  window.eval(`S.designTab = 'mine';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const mineCards = [...d.querySelectorAll('.djob')];
  ok(mineCards.length === 2, 'two orders on this designer', String(mineCards.length));
  const started = mineCards.find((c) => /Kulkarni/.test(c.textContent));
  ok(!!started, 'the active order is on the plate');
  const startBtn = [...mineCards.find((c) => /Shinde/.test(c.textContent)).querySelectorAll('button[data-act]')].find((b) => b.dataset.act === 'design-start');
  ok(!!startBtn && /Start/.test(startBtn.textContent), 'an accepted order offers Start');
  const submitBtn = [...started.querySelectorAll('button[data-act]')].find((b) => b.dataset.act === 'stage-set' && b.dataset.stage === 'des');
  ok(!!submitBtn && /Submit to TL/.test(submitBtn.textContent), 'a started order offers Submit to TL');
}

console.log("\nthe changes order carries the TL's note back to the designer");
{
  window.eval(`S.designTab = 'all'; S.d = ${JSON.stringify(snapDesigner)};`);
  const d = window.document.createElement('div');
  d.innerHTML = window.eval('viewDesignBoard()');
  // Switch to My work to see the changes note (Om is not on ORD-5; Rushikesh is,
  // so render as Rushikesh to surface it).
  window.eval(`S.d.me = { sub: 'd2', name: 'Rushikesh Dhumal', role: 'editor', dept: 'Design' }; S.designTab = 'mine';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const changesCard = [...d.querySelectorAll('.djob')].find((c) => /Bhosle/.test(c.textContent));
  ok(!!changesCard, 'the changes order is on the designer');
  ok(!!changesCard.querySelector('.dnote'), 'the card shows the change-note panel');
  ok(/MS angle missing/.test(changesCard.textContent), "and the note is the TL's words");
  ok(/Drawing R2/.test(changesCard.textContent), 'the drawing revision number is shown');
}

console.log('\nsales sees the full list and nothing to do');
{
  const d = window.document.createElement('div');
  d.innerHTML = renderFor(snapSales);
  const tabs = [...d.querySelectorAll('.dtabs button')].map((b) => b.textContent.trim());
  ok(tabs.length === 1 && tabs[0] === 'All orders', 'sales gets only All orders', tabs.join(' / '));
  const rows = d.querySelectorAll('.dtw tbody tr');
  ok(rows.length === 7, 'every order is listed', String(rows.length));
  ok(!d.querySelector('button[data-act="stage-claim"]'), 'no accept button for sales');
  ok(!d.querySelector('button[data-act="design-start"]'), 'no start button for sales');
}

console.log('\nthe header, the counters and the tabs are drawn the way the shop drew them');
{
  window.eval(`S.d = ${JSON.stringify(snapTL)};`);
  const d = window.document.createElement('div');
  d.innerHTML = window.eval('viewDesignBoard()');

  // The hero: a badge, the "Design Desk" title and the "View as" switch.
  ok(!!d.querySelector('.dhero'), 'the board has a header');
  ok(!!d.querySelector('.dhi'), 'the header carries an icon badge');
  ok(/Design Desk/.test(d.querySelector('.dh1').textContent), 'the header says Design Desk', d.querySelector('.dh1').textContent);
  const segs = [...d.querySelectorAll('.dseg button')];
  ok(segs.length === 3, 'the header carries a three-way View-as switch', String(segs.length));
  ok(segs.some((b) => b.dataset.role === 'tl' && b.getAttribute('aria-pressed') === 'true'),
    'the Design TL persona is the pressed one for the TL account');

  // The counters carry their icon tiles.
  ok(d.querySelectorAll('.dstats .stat .si svg').length === 4, 'each counter has an icon tile');
  ok(/Pool/.test(d.querySelector('.dstats').textContent) && /In progress/.test(d.querySelector('.dstats').textContent)
    && /In review/.test(d.querySelector('.dstats').textContent) && /Late/.test(d.querySelector('.dstats').textContent),
    'the four counters are labelled');
}

console.log('\nthe View-as switch repaints the same snapshot for another persona');
{
  window.eval(`S.d = ${JSON.stringify(snapDesigner)};`);
  const d = window.document.createElement('div');
  d.innerHTML = window.eval('viewDesignBoard()');
  const designerSeg = [...d.querySelectorAll('.dseg button')].find((b) => b.dataset.role === 'designer');
  ok(designerSeg && designerSeg.getAttribute('aria-pressed') === 'true', 'the designer account starts on the Designer persona');
  window.eval(`S.designRole = 'tl';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const tlTabs = [...d.querySelectorAll('.dtabs button')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());
  ok(tlTabs.length === 4 && tlTabs[0] === 'Board', 'switching to the TL persona shows the board tabs', tlTabs.join(' / '));
  const tlSeg = [...d.querySelectorAll('.dseg button')].find((b) => b.dataset.role === 'tl');
  ok(tlSeg && tlSeg.getAttribute('aria-pressed') === 'true', 'the TL persona is the pressed one after switching');
}

console.log('\nthe stage pipeline and progress bar render from the status');
{
  window.eval(`S.d = ${JSON.stringify(snapTL)};`);
  // The review tab renders cards, so the Agale (review) card is reachable.
  window.eval(`S.designTab = 'review';`);
  const d = window.document.createElement('div');
  d.innerHTML = window.eval('viewDesignBoard()');
  const reviewRow = [...d.querySelectorAll('.djob')].find((c) => /Agale/.test(c.textContent));
  ok(!!reviewRow.querySelector('.dstp'), 'a card carries the stage pipeline');
  ok(/TL approval/.test(reviewRow.textContent), 'the pipeline names the TL step');
  ok(reviewRow.classList.contains('s-review'), 'the card carries its status class for the stripe');
  ok(!!reviewRow.querySelector('.chip.c-review'), 'the card carries the status chip');
  ok(!!reviewRow.querySelector('.dstk .dav'), 'the card carries the designer avatars');
  // The board carries the in-progress Kulkarni card in d1's column.
  window.eval(`S.designTab = 'board';`);
  d.innerHTML = window.eval('viewDesignBoard()');
  const activeCard = [...d.querySelectorAll('.djob')].find((c) => /Kulkarni/.test(c.textContent));
  ok(!!activeCard.querySelector('.dpbar'), 'an in-progress card carries a progress bar');
  ok(/Working/.test(activeCard.textContent), 'and says how long it has been working');
}

console.log('\nthe design board is a registered page, tickable in Access control');
{
  const pages = window.eval('ACCESS_PAGES.map(p => p[0])');
  ok(pages.includes('page_design_board'), 'page_design_board is in ACCESS_PAGES');
  const pageOf = window.eval('PAGE_OF_VIEW.design');
  ok(pageOf === 'page_design_board', 'the design view maps to page_design_board');
  const inNav = window.eval('VIEWS.design && VIEWS.design.title');
  ok(inNav === 'Design Board', 'the view has a title for the sidebar');
}

console.log('\nthe css carries the board, its cards and its colour story');
{
  ok(/\.dboard\s*\{/.test(css), 'the board container is styled');
  ok(/\.dhero\s*\{/.test(css), 'the header is styled');
  ok(/\.dseg\s*\{/.test(css), 'the View-as switch is styled');
  ok(/\.djob\s*\{/.test(css), 'a job card is styled');
  ok(/\.djob::before/.test(css), 'the job card carries its left colour stripe');
  ok(/\.dstp\s*\{/.test(css), 'the stage pipeline is styled');
  ok(/\.dpbar\s*\{/.test(css), 'the progress bar is styled');
  ok(/\.dstk\s*\{/.test(css), 'the avatar stack is styled');
  ok(/\.dcol\s*\{/.test(css), 'the designer columns are styled');
  ok(/\.c-done\s*\{/.test(css), 'the done chip has a colour');
  ok(/\.s-changes/.test(css), 'the changes state has a colour');
  ok(/\.dempty\s*\{/.test(css), 'the empty state is styled');
}

console.log(`\n${bad ? 'FAILED' : 'all checks passed'} (${bad} failing)`);
process.exit(bad ? 1 : 0);
