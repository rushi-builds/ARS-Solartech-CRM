/**
 * The order book, drawn the way the shop drew it.
 *
 * The screen is the one place everybody in the office looks at every morning,
 * so it is checked as markup: the toolbar as pills with the two coloured
 * actions, the head with its three figures, and a row that answers the same
 * questions in the same order as the mock - id and milestones, customer and
 * project, weight with its unit, both dates, who holds it, forecast with the
 * late chip, buffer, progress bar, status.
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

const order = (over) => ({
  id: 'ARS-2627-001', customer: 'ECG Solar and Renewables', project: 'Solar Modules Mounting Structure',
  mt: 12, status: 'open', tags: [], asg: {}, verif: {},
  sales_owner: 'ketan',
  live: {
    rag: 'RED', stage: 'Sales handover', dept: 'Sales', stageNo: 0, progress: 25,
    daysLeft: -9, bufferDays: 0, forecastDispatch: '2026-12-17', plan: {},
  },
  conf_date: '2026-11-23', due_date: '2026-12-08',
  ...over,
});

window.eval(`
  S.q = ''; S.status = 'all'; S.rag = 'all'; S.stage = 'all';
  S.picked = new Set();
  S.d = {
    me: { sub: 'u1', name: 'Owner', role: 'owner', dept: 'Management' },
    orders: ${JSON.stringify([order({}), order({ id: 'ARS-2627-004', customer: 'ktm', project: '', mt: 0, live: { rag: 'CLOSED', stage: 'Closed', dept: 'Dispatched', stageNo: 7, progress: 100, daysLeft: null, bufferDays: null, forecastDispatch: '', plan: {} } })])},
    meta: { stages: [{ no: 0, label: 'Sales handover' }, { no: 1, label: 'Sales order' }, { no: 7, label: 'Dispatch' }] },
    capabilities: { order: true, disp: true, dsp: true, qc: true, settings: true, users: true, delete: true },
    settings: { tight: 3 }, users: [], notices: [], alerts: [],
  };
`);
const markup = window.eval('viewOrders()');
const d = window.document.createElement('div');
d.innerHTML = markup;

console.log('the toolbar is the mock: pills on the page, two colours on the right');
{
  const tool = d.querySelector('.ob-tool');
  ok(!!tool, 'the toolbar sits on the page, above the card');
  ok(!tool.closest('.card'), 'and is not boxed inside the card');
  ok(!!tool.querySelector('.ob-search svg'), 'the search box carries a magnifier');
  ok(/Search customer, project, order no/.test(tool.querySelector('.ob-search input').placeholder),
    'and says what it searches');
  const sels = [...tool.querySelectorAll('select.ob-sel')];
  ok(sels.length === 3, 'three filters', String(sels.length));
  ok(sels.map((s) => s.options[0].textContent).join(' / ') === 'All status / Any timeline / Any stage',
    'named the way the shop named them', sels.map((s) => s.options[0].textContent).join(' / '));
  ok(/2 shown/.test(tool.textContent), 'the count of what is shown');
  const green = tool.querySelector('.btn.accept');
  ok(!!green && /Import order/.test(green.textContent), 'Import order is the soft green button');
  ok(!!green && /data-act="import"/.test(green.outerHTML), 'and still opens the importer');
  const amber = tool.querySelector('.btn.amber');
  ok(!!amber && /New order/.test(amber.textContent), '+ New order is the soft amber button');
  ok(!!amber && /data-act="new-order"/.test(amber.outerHTML), 'and still opens the new-order form');
  // Exactly the mock, plus the one switch the dashboard's Delayed card needs:
  // "only the orders whose live step is past its date". Nothing else.
  const labels = [...tool.querySelectorAll('button, a')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());
  ok(labels.join(' | ') === 'Overdue step | Import order | + New order',
    'and the toolbar carries nothing but those three', labels.join(' | '));
  ok(!/Save view|\bReport\b|\bExport\b/.test(tool.textContent),
    'no Save view, Report or Export beside them');
}

console.log('\nthe three tools the mock drops are still reachable, in the palette');
{
  const find = (q) => window.eval(`paletteItems(${JSON.stringify(q)}).map((i) => i.label)`);
  ok(find('export').includes('Export orders'), 'Export orders is a command');
  ok(find('register').includes('Order register'), 'the A4 order register is a command');
  ok(find('save').includes('Save this view'), 'and saving the current filters is one too');
  ok(find('new order').includes('New order'), 'creating an order keeps its command as well');
}

console.log('\nthe head says the book, the count and the three figures');
{
  const head = d.querySelector('.order-book .ob-head');
  ok(!!head, 'the card head');
  ok(/Order book/.test(head.textContent), 'names the book');
  ok(/2 orders/.test(head.querySelector('h3').textContent), 'and counts them', head.querySelector('h3').textContent);
  ok(!!head.querySelector('.head-ico svg'), 'with the box glyph beside it');
  const stats = [...head.querySelectorAll('.stat')];
  ok(stats.length === 3, 'three figures', String(stats.length));
  ok(stats.map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | ')
    === '12MT to dispatch | 1open | 1past due',
    'the weight, the open count and the past-due count, each with its label',
    stats.map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  ok(!!head.querySelector('.stat.late'), 'and the past-due one can wear the red');
  ok(/\.order-book \.strip \.stat \{[^}]*border-left/.test(css), 'the figures are separated by hairlines');
}

console.log('\nthe sheet has the mock columns, in the mock order');
{
  const heads = [...d.querySelectorAll('.order-book thead th')].map((t) => t.textContent.trim()).filter(Boolean);
  ok(heads.join(' | ') === 'Order | Customer / project | MT | Confirmed | Due | With whom | Forecast dispatch | Buffer | Progress | Status',
    'eleven columns in the shop order', heads.join(' | '));
  ok(!!d.querySelector('.order-book thead th.pick input'), 'the pick-all box leads');
  ok(/\.order-book \.table-wrap th \{[^}]*text-transform: uppercase/.test(css), 'the head is small caps');
}

console.log('\na row answers the same questions in the same order');
{
  const row = d.querySelector('.order-book tbody tr');
  ok(!!row, 'a row');
  ok(!!row.querySelector('.oid') && /ARS-2627-001/.test(row.textContent), 'the order number, as itself');
  ok(!!row.querySelector('.oid') && !row.querySelector('.oid.mono'), 'in the table face, not as code');
  ok(!!row.querySelector('.cell-id .dots'), 'with its milestone dots right under it');
  ok(/ECG Solar and Renewables/.test(row.querySelector('.cust').textContent), 'the customer');
  ok(/Solar Modules Mounting Structure/.test(row.textContent), 'and the project under it');
  const mt = row.querySelector('td[data-label="MT"]');
  ok(!!mt && /12/.test(mt.textContent) && !!mt.querySelector('.unit') && /MT/.test(mt.querySelector('.unit').textContent),
    'the weight with its unit on the same line');
  ok(/23 Nov 26/.test(row.textContent) && /08 Dec 26/.test(row.textContent), 'both dates as day month year, short');
  ok(/Sales handover/.test(row.textContent) && /Sales/.test(row.textContent), 'who holds it, and which desk');
  ok(/17 Dec 26/.test(row.textContent), 'the forecast dispatch');
  ok(!!row.querySelector('.dleft') && /9d late/.test(row.querySelector('.dleft').textContent),
    'with the days-late chip under it', row.querySelector('.dleft') ? row.querySelector('.dleft').textContent : '');
  ok(!!row.querySelector('.badge.amber'), 'the buffer as a chip');
  const prog = row.querySelector('.prog');
  ok(!!prog && !!prog.querySelector('.bar i') && /25%/.test(prog.textContent), 'the progress bar and its number');
  ok(!!row.querySelector('.badge.red') && /Misses date/.test(row.textContent), 'and the status as a chip');
  ok(/\.order-book \.prog \.bar \{ width/.test(css), 'the bar is the width the mock draws');
}

console.log('\nthe closed order reads as closed, not as a late one');
{
  const rows = [...d.querySelectorAll('.order-book tbody tr')];
  const closed = rows[1];
  ok(!!closed && /ARS-2627-004/.test(closed.textContent), 'the second row');
  ok(/Closed/.test(closed.textContent) && !!closed.querySelector('.badge.green'), 'a green Closed chip');
  ok(!closed.querySelector('.dleft'), 'and no days-left chip on a finished order');
}

console.log('\nthe layout holds on a phone');
{
  ok(/#view table\.rows-as-cards td \{/.test(css), 'the rows still fold into cards');
  ok(/@media \(max-width: 760px\) \{\s*\.ob-search \{ max-width: none; \}/.test(css), 'and the toolbar stops stretching');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
