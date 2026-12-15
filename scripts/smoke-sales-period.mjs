#!/usr/bin/env node
/** Exercise the actual period selector, request ordering and Members counts. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
let bad = 0;
const ok = (value, message) => { console.log(`  ${value ? 'ok  ' : 'FAIL'} ${message}`); if (!value) bad++; };
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), { url: 'https://crm.test/', runScripts: 'dangerously' });
const w = dom.window;
w.WebSocket = class { send() {} close() {} };
w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
const pending = [];
const fixtures = (period, count) => ({
  ok: true, period: { key: period, label: period === 'all' ? 'All' : period === 'month' ? 'This month' : 'Custom' },
  measure: 'value', total: { count, value: 0, tons: 0, kwp: 0 }, bookCount: 10, outsidePeriod: 10 - count,
  unassignedOrders: [], owners: [{ sub:'p', name:'Sample', colour:0, count }],
  teams: [{ sub:'p', name:'Sample', byDept:true, count, value:0, tons:0, kwp:0 }], members: [], colours: [],
});
w.fetch = async (url) => {
  const s = String(url);
  if (!s.includes('/api/sales/board?')) return { ok: false, status: 401, json: async () => ({error: 'unauthorized'}) };
  return new Promise((resolve) => pending.push({ url: s, resolve: (obj) => resolve({ ok:true, status:200, json:async () => obj }) }));
};
const script = w.document.createElement('script'); script.textContent = readFileSync('public/app.js', 'utf8'); w.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 50));
w.document.body.innerHTML = '<main id="out"></main><div id="toasts"></div>';
w.eval(`S.view = 'sales'; S.dash = {...S.dash, tab:'members', data:${JSON.stringify(fixtures('all', 10))}, loading:false};
  render = () => { document.getElementById('out').innerHTML = dashMembersPage(S.dash); }; render();`);
const select = () => w.document.querySelector('.sc-select');
const change = (value) => { select().value = value; select().dispatchEvent(new w.Event('change', { bubbles:true })); };
const tick = () => new Promise((r) => setTimeout(r, 25));
const text = () => w.document.querySelector('#out').textContent.replace(/\s+/g, ' ');
console.log('\nperiod picker and members');
ok(w.eval('S.dash.period') === 'all' && select().value === 'all', 'All is selected by default');
ok([...select().options].map((x) => x.textContent).join('|') === 'All|This month|Last month|Last 6 months|This year|Custom dates', 'requested choices are in order, with Custom last');
ok(!w.document.querySelector('.sc-any') && /10 orders/.test(text()), 'all ten orders appear and there is no separate custom button');
const click = new w.MouseEvent('click', { bubbles:true, cancelable:true });
select().dispatchEvent(click);
ok(!click.defaultPrevented, 'the click delegate does not block the native select');
change('month'); await tick();
ok(pending.at(-1)?.url.includes('period=month') && /Loading sales data/.test(text()) && !/10 orders in this period/.test(text()), 'change requests the actual selected period and hides stale totals');
pending.at(-1).resolve(fixtures('month', 8)); await tick();
ok(select().value === 'month' && /8 orders in this period/.test(text()) && /This month/.test(text()), 'month response and label agree');
change('all'); await tick();
ok(pending.at(-1)?.url.includes('period=all'), 'All requests all orders');
pending.at(-1).resolve(fixtures('all', 10)); await tick();
ok(select().value === 'all' && /10 orders in this period/.test(text()) && !/outside this period/.test(text()), 'All shows ten, not eight');
change('custom'); await tick();
ok(select().value === 'custom' && !!w.document.querySelector('#dashFrom') && !!w.document.querySelector('#dashTo') && /Choose both dates/.test(text()), 'custom appears inside the picker and waits for dates');
w.document.querySelector('#dashFrom').value='2026-11-01'; w.document.querySelector('#dashTo').value='2026-12-01';
w.document.querySelector('[data-act="dash-apply"]').dispatchEvent(new w.MouseEvent('click', { bubbles:true, cancelable:true })); await tick();
ok(pending.at(-1)?.url.includes('period=custom') && pending.at(-1)?.url.includes('from=2026-11-01') && pending.at(-1)?.url.includes('to=2026-12-01'), 'Apply sends the chosen custom dates');
pending.at(-1).resolve(fixtures('custom', 5)); await tick();
ok(/5 orders in this period/.test(text()), 'custom results are displayed');
change('month'); await tick(); const old = pending.at(-1);
change('all'); await tick(); const latest = pending.at(-1);
latest.resolve(fixtures('all',10)); await tick(); old.resolve(fixtures('month',8)); await tick();
ok(select().value === 'all' && /10 orders in this period/.test(text()) && !/8 orders in this period/.test(text()), 'a slow old response cannot overwrite a newer selection');
// The real view must not auto-load old dates if Custom is chosen while a
// previous period is still loading.
w.eval(`S.d = {capabilities:{}, me:{}, settings:{}}; S.dash = {...S.dash, data:null, period:'all', loading:true, error:'', customPending:false, tab:'members'};
  render = () => { document.getElementById('out').innerHTML = viewSalesDash(); }; render();`);
const beforeCustom = pending.length;
change('custom'); await tick();
ok(w.eval('S.dash.customPending') && pending.length === beforeCustom && !!w.document.querySelector('#dashFrom'), 'custom remains editable even if selected during an in-flight load');
console.log(bad ? `\n${bad} failed` : '\nall checks passed');
w.close(); process.exit(bad ? 1 : 0);
