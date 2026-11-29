/**
 * The dispatch kit — the piece of paper that leaves with the lorry.
 *
 * It is the one screen in the app that is a document, so the checks are about
 * what a document has to be: the right numbers in the right places, the stages
 * it reached rather than the ones it was planned for, honest blanks instead of
 * dashes pretending to be data, and a warning when QC was never cleared.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="view" class="view"></div><div id="toast"></div></body></html>', {
  url: 'https://crm.test/#/orders',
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
  else { console.log('  FAIL ' + label + (detail ? ' — ' + detail : '')); fails.push(label); }
};

const order = {
  id: 'ARS-2627-001', customer: 'Bosch Solar', project: 'Pune plant roof 240 kWp', mt: 42, kwp: 240,
  structure_type: 'GI', conf_date: '2026-11-01', due_date: '2026-12-10',
  a: { sal: '2026-11-02', des: '2026-11-08' }, asg: {}, verif: {},
  live: { stageNo: 2, stage: 'Material procurement', dept: 'Purchase', rag: 'AMBER', progress: 50, countdown: {},
    plan: { des: '2026-11-06', mat: '2026-11-18' }, forecastDispatch: '2026-12-03', dispatchedMt: 21, daysOverdue: 0, sopFlag: '' },
  approval: 'pending', tags: [],
};
const dispatch = {
  id: 'd1-abc', order_id: 'ARS-2627-001', batch: 'B-1', qty: 21, pdate: '2026-11-18', adate: '2026-11-19',
  vehicle: 'MH12 AB 1234', transporter: 'VRL Logistics', invoice: 'INV-2291', eway: '3311 4477 8820',
  lr: 'VRL-90021', qc_ref: '', remarks: 'Load from bay 2',
};
const stages = [
  { key: 'sal', no: 0, label: 'Order handed over' },
  { key: 'des', no: 1, label: 'Design & BOM' },
  { key: 'mat', no: 3, label: 'Material procurement' },
  { key: 'qc', no: 5, label: 'QC inspection' },
];

const render = (over = {}) => window.eval(`(() => {
  cap = () => true;
  S.d = {
    me: { sub: 'u1', name: 'Ravi', role: 'owner' },
    today: '2026-11-21',
    meta: { stages: ${JSON.stringify(stages)} },
    orders: [${JSON.stringify(order)}],
    dispatches: [${JSON.stringify(dispatch)}],
    settings: { dur: { des: 3, pro: 7, prd: 4 } },
    users: [], deptPeople: [], notifications: [], alerts: [], dashboard: { kpis: {}, attention: [] }, accessRequests: [],
    ...${JSON.stringify(over)},
  };
  S.kit = { orderId: 'ARS-2627-001', dispatchId: 'd1-abc' };
  return viewKit();
})()`);

const box = (html) => {
  const el = window.document.createElement('div');
  el.innerHTML = html;
  return el;
};

console.log('\na document, with the numbers in it');
{
  const root = box(render());
  const text = root.textContent.replace(/\s+/g, ' ');
  ok(/ARS Solartech/.test(text), 'it carries the company, not just the order');
  ok(/Dispatch note/.test(text) && /Packing list/.test(text), 'and says what kind of paper it is');
  ok(/KIT\/ARS-2627-001\/B-1/.test(text), 'with a document number made of the order and the batch', text.slice(0, 120));
  ok(/Bosch Solar/.test(text) && /Pune plant roof/.test(text), 'the customer and the project');
  ok(/21 MT/.test(text), 'the quantity on this lorry, not the order total');
  ok(/MH12 AB 1234/.test(text) && /VRL Logistics/.test(text), 'the vehicle and the transporter');
  ok(/INV-2291/.test(text) && /3311 4477 8820/.test(text) && /VRL-90021/.test(text),
    'invoice, e-way bill and LR');
  ok(/Load from bay 2/.test(text), 'and the remarks somebody typed on the dispatch');
}

console.log('\nblanks are blanks, not dashes that look like data');
{
  const root = box(render());
  const rows = [...root.querySelectorAll('.kit-table tr')];
  const qc = rows.find((r) => /QC reference/.test(r.textContent));
  ok(qc && /not recorded/.test(qc.textContent), 'a number nobody filled in says so', qc && qc.textContent);
  ok(qc && !/—/.test(qc.textContent), 'rather than an em dash pretending to be a value');
}

console.log('\nthe stage list is what happened, not what was planned');
{
  const root = box(render());
  const items = [...root.querySelectorAll('.kit-stages li')];
  ok(items.length === stages.length, 'one line per stage', String(items.length));
  const done = items.filter((i) => i.classList.contains('done'));
  ok(done.length === 2, 'only the two that were actually done are ticked', String(done.length));
  ok(/pending/.test(items[items.length - 1].textContent), 'the rest say pending');
  ok(/QC has not been cleared/.test(root.textContent), 'an uncleared QC is called out on the sheet');
  const cleared = box(render({ orders: [{ ...order, a: { ...order.a, qc: '2026-11-20' } }] }));
  ok(!/QC has not been cleared/.test(cleared.textContent), 'and it goes away once QC is cleared');
}

console.log('\nthe sheet says what QC actually found, not just whether a box was ticked');
{
  // Twelve lines ticked, none failed, stage left alone: the inspection is the
  // record, so the paper is clear.
  const sheetClear = box(render({ orders: [{ ...order, qc: { n: 12, fails: 0, failed: [], at: '2026-11-20T09:15:00.000Z', by: 'Neha Joshi' } }] }));
  const t = sheetClear.textContent.replace(/\s+/g, ' ');
  ok(/QC cleared/.test(t), 'twelve passing lines clear the sheet even if the stage was never ticked');
  ok(!/QC has not been cleared/.test(t), 'so the red line is not printed over a passing inspection');
  ok(/Neha Joshi/.test(t), 'and it names who inspected it');
  ok([...sheetClear.querySelectorAll('.kit-stages li')].filter((i) => i.classList.contains('done')).length === 3,
    'the QC stage reads as done once the sheet is clear');

  // One failed line stops the lorry and says which line.
  const withFail = box(render({ orders: [{ ...order, qc: { n: 12, fails: 1, failed: ['weld_size'], at: '2026-11-20T09:15:00.000Z', by: 'Neha Joshi' } }] }));
  const f = withFail.textContent.replace(/\s+/g, ' ');
  ok(/QC found 1 failed line/.test(f), 'one failed line is reported as one');
  ok(/Weld size/.test(f), 'and the sheet names the failed item in words, not a key');
  ok(!/weld_size/.test(f), 'never the raw key');
  ok(/Do not load/.test(f), 'with the instruction the plant needs');
  ok(withFail.querySelector('.kit-qc.bad') && !withFail.querySelector('.kit-qc.ok'), 'drawn as a warning, not a clearance');
  ok([...withFail.querySelectorAll('.kit-stages li')].filter((i) => i.classList.contains('done')).length === 2,
    'and a failed inspection does not tick the QC stage');

  // Two failures read as two.
  const twoFails = box(render({ orders: [{ ...order, qc: { n: 9, fails: 2, failed: ['weld_size', 'galv'], at: '2026-11-20T09:15:00.000Z', by: 'Neha Joshi' } }] }));
  ok(/2 failed lines/.test(twoFails.textContent), 'two fails say lines, plural');
  ok(/Galvanising/.test(twoFails.textContent), 'and list both items');
}

console.log('\nfour people sign it');
{
  const root = box(render());
  const boxes = [...root.querySelectorAll('.kit-sign > div')];
  ok(boxes.length === 4, 'four signature boxes', String(boxes.length));
  const labels = boxes.map((b) => b.querySelector('span').textContent.trim());
  ok(/Despatched by/.test(labels[0]) && /QC cleared/.test(labels[1]) && /Loaded by/.test(labels[2]) && /Received by/.test(labels[3]),
    'despatched, QC, loaded, received', labels.join(' | '));
  ok(/customer, stamp/.test(boxes[3].textContent), 'the last one is for the customer, with a stamp');
}

console.log('\nand it can be printed, or left alone');
{
  const root = box(render());
  ok(!!root.querySelector('[data-act="kit-print"]'), 'a Print button, straight to the browser dialog');
  const back = root.querySelector('[data-act="kit-back"]');
  ok(back && back.getAttribute('data-id') === 'ARS-2627-001', 'and a way back to the order it belongs to');
  ok(!!root.querySelector('.kit-foot'), 'the sheet says when it was generated');
  ok(/Figures are the ones on the order/.test(root.textContent), 'and that the numbers are a snapshot, not a live view');
}

console.log('\na dispatch that no longer exists is not a blank page');
{
  const root = box(window.eval(`(() => { S.kit = { orderId: 'NOPE', dispatchId: 'x' };
    S.d = { me: {}, today: '2026-11-21', meta: { stages: [] }, orders: [], dispatches: [], settings: {} };
    return viewKit(); })()`));
  ok(/not on this workspace any more/.test(root.textContent), 'it says so');
  ok(!!root.querySelector('a[href="#/orders"]'), 'and offers the way out');
}

console.log('\nthe route carries the two ids, and the drawer links to it');
{
  window.location.hash = '#/kit/ARS-2627-001/d1-abc';
  const parsed = window.eval('routeFromHash(); ({ view: S.view, kit: S.kit })');
  ok(parsed.view === 'kit', 'a #/kit hash opens the kit view', parsed.view);
  ok(parsed.kit && parsed.kit.orderId === 'ARS-2627-001' && parsed.kit.dispatchId === 'd1-abc',
    'with both ids taken from the hash', JSON.stringify(parsed.kit));
  ok(!/#\/kit/.test(window.document.querySelector('#view').innerHTML), 'and nothing else tries to parse that hash');
  ok(/href="#\/kit\/\$\{encodeURIComponent\(o\.id\)\}/.test(app) || /#\/kit\//.test(app),
    'the dispatch row in the drawer links to it');
  window.location.hash = '#/orders';
}

console.log('\nit prints as paper');
{
  ok(/\.kit-sheet/.test(css) && /\.kit-head/.test(css) && /\.kit-sign/.test(css), 'the sheet is styled as a document');
  ok(/background: #ffffff/.test(css) && /color: #14161a/.test(css),
    'in the document\'s own black on white, not the app theme');
  ok(/body\[data-view="kit"\] \.sidebar/.test(css) && /body\[data-view="kit"\] \.topbar/.test(css),
    'the app chrome is hidden so the sheet is the page');
  ok(/@media print \{[\s\S]*?\.kit-bar, .toasts/.test(css), 'and printing drops the toolbar and the toasts');
  ok(/@page \{ size: A4/.test(css), 'on A4');
  ok(/break-inside: avoid/.test(css), 'without splitting the signatures across two pages');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
