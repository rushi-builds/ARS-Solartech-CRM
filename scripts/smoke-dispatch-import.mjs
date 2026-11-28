/**
 * Importing the lorry sheet.
 *
 * The dispatch log is filled from paperwork that already exists — an invoice
 * per lorry, in the transporter's sheet or the office's own. Typing fourteen
 * rows is how a log ends up a week behind, so the CSV the office keeps can be
 * handed over as it is.
 *
 * Three things have to be true, and a screenshot cannot show any of them:
 * the headers are matched by the words that appear in those sheets (not by our
 * column names), a row that cannot be saved says why instead of vanishing, and
 * the write goes to the import route rather than fourteen separate creates.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const app = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="toast"></div><div id="modal"></div></body></html>', {
  url: 'https://crm.test/#/dispatch',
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
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
  if (!cond) fails.push(label);
};

console.log('\nthe dispatch page offers a way in');
{
  window.eval(`(() => {
    S.d = { me: { sub: 'u1', name: 'Ravi', role: 'owner' }, today: '2026-11-28', meta: { stages: [], depts: [] },
      dispatches: [], orders: [], settings: {}, users: [] };
    cap = () => true;
    document.querySelector('#app') || document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    document.querySelector('#app').innerHTML = viewDispatch();
  })()`);
  const btn = window.document.querySelector('[data-act="import-dispatches"]');
  ok(!!btn, 'an Import button beside Export and + Dispatch entry', btn && btn.textContent.trim());
  ok(/Import/.test(btn.textContent), 'named for what it does');
}

console.log('\nthe office sheet is read as it is');
{
  const rows = window.eval(`parseDispatchCsv(${JSON.stringify(
    'Order No,Invoice No,Qty (MT),Vehicle No,Actual Date,E-way Bill,LR No,Transporter\n' +
    'ars-2627-001,INV-1001,4.2,"MH 12 AB 1234",26/11/2026,331122104488,LR-9,VRL\n' +
    'ARS-2627-002,INV-1002,12,MH14CD5678,2026-11-27,,LR-10,Gati\n',
  )})`);
  ok(rows.length === 2, 'two rows from two lines', String(rows.length));
  ok(rows[0].order_id === 'ARS-2627-001', 'the order id is upper-cased, so it matches the order book', rows[0].order_id);
  ok(rows[0].qty === 4.2, 'the quantity is a number, whatever the column is called', String(rows[0].qty));
  ok(rows[0].invoice === 'INV-1001' && rows[0].eway === '331122104488' && rows[0].lr === 'LR-9',
    'the invoice and both pieces of paperwork come with it');
  ok(rows[0].vehicle === 'MH 12 AB 1234', 'a quoted vehicle number keeps its spaces', rows[0].vehicle);
  ok(rows[0].adate === '2026-11-26', 'and dd/mm/yyyy is read as a date, not as a string', String(rows[0].adate));
  ok(rows[1].adate === '2026-11-27', 'a plain ISO date works beside it', String(rows[1].adate));
  ok(rows[1].batch === '', 'a column the sheet does not have is simply empty, not shifted');

  const blank = window.eval(`parseDispatchCsv('Order,Invoice,Qty\\n,,')`);
  ok(blank.length === 0, 'an empty line is not a dispatch');
}

console.log('\nimporting sends one request, and shows what it refused');
{
  window.eval(`(() => {
    window.__calls = [];
    apiWithDelta = async (path, method, body) => {
      window.__calls.push({ path, method, body });
      return {
        ok: true, created: 1, ids: ['DSP-002'],
        problems: [{ row: 3, text: 'NOPE-1 · INV-2002', reason: 'Order NOPE-1 is not in the order book' }],
        revision: '2', seq: 2, changes: {},
      };
    };
    apply = () => {};
    render = () => {};
    toast = (m) => { window.__toast = m; };
    window.__modalTitles = [];
    const realModal = modal;
    modal = (o) => { window.__modalTitles.push(o.title); if (o.title === 'Rows that need a look') window.__problemsHtml = o.body; return realModal(o); };
    ACTIONS['import-dispatches']();
  })()`);
  const form = window.document.querySelector('#modalForm');
  ok(!!form && /Paste rows/.test(form.textContent), 'the import dialog opens with a box to paste into');
  ok(!!window.document.querySelector('#dspTpl'), 'and a column template to download');

  window.document.querySelector('textarea[name=csv]').value =
    'Order,Invoice,Qty\nARS-2627-001,INV-2001,3.5\nNOPE-1,INV-2002,1\n';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

  await new Promise((r) => setTimeout(r, 120));
  const calls = window.eval('window.__calls');
  ok(calls.length === 1 && calls[0].path === '/api/dispatches/import' && calls[0].method === 'POST',
    'one call to the import route, not one per row', JSON.stringify(calls.map((c) => c.path)));
  ok(calls[0].body.rows.length === 2, 'carrying every parsed row', String(calls[0].body && calls[0].body.rows.length));
  ok(/1 dispatch imported/.test(window.eval('window.__toast') || ''), 'the toast counts what landed', window.eval('window.__toast'));
  const titles = window.eval('window.__modalTitles');
  ok(titles.includes('Rows that need a look'), 'and the rows that did not are shown, not swallowed');
  ok(/is not in the order book/.test(window.eval('window.__problemsHtml') || ''),
    'each with the reason the server gave');
}

console.log('\nthe server checks before it writes');
{
  ok(/app\.post\('\/api\/dispatches\/import'/.test(worker), 'there is an import route');
  ok(/app\.post\('\/api\/dispatches\/import', async \(c\) => \{\s*const denied = guard\(c, 'disp'\);/.test(worker),
    'guarded by the dispatch power');
  ok(/Order \$\{orderId\} is not in the order book/.test(worker),
    'an order it does not know is refused by name');
  ok(/Quantity must be a number above zero/.test(worker), 'and a row with no quantity is refused with a reason');
  ok(/problems\.push\(\{ row: i \+ 1/.test(worker), 'a bad row does not stop the good ones');
  ok(/'dispatch', null, 'import'/.test(worker), 'and the import leaves one line in the audit trail');
  ok(!/UPDATE dispatches SET/.test(worker.slice(worker.indexOf("/api/dispatches/import"), worker.indexOf('/api/dispatches/:id'))),
    'nothing already recorded is overwritten');
}

console.log('\nand it is styled');
for (const sel of ['.dsp-problems', '.dsp-problem']) {
  ok(css.includes(sel), `${sel} has a rule`);
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
