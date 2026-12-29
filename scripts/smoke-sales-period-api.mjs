#!/usr/bin/env node
/** Real Worker + isolated local D1: the Members totals follow the selected period. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port = 8897, base = `http://127.0.0.1:${port}`;
const state = mkdtempSync(join(tmpdir(), 'ars-sales-period-'));
const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', 'wrangler.dev.jsonc', '--persist-to', state, '--port', String(port), '--ip', '127.0.0.1'], { env:{...process.env, WRANGLER_SEND_METRICS:'false'}, stdio:['ignore','pipe','pipe'] });
let logs = ''; worker.stdout.on('data', (b) => logs += b); worker.stderr.on('data', (b) => logs += b);
const cleanup = () => { try { worker.kill('SIGTERM'); } catch {} try { rmSync(state,{recursive:true,force:true}); } catch {} };
process.on('exit', cleanup);
let bad = 0; const ok = (x, label) => { console.log(`  ${x ? 'ok  ' : 'FAIL'} ${label}`); if (!x) bad++; };
try {
  let ready = false;
  for (let i=0; i<120; i++) { try { if ((await fetch(base + '/healthz')).ok) { ready=true; break; } } catch {} await new Promise((r) => setTimeout(r,500)); }
  if (!ready) throw new Error('Local Worker did not start: ' + logs.slice(-1000));
  const setup = await fetch(base+'/api/auth/setup', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({name:'Owner',email:'owner@example.com',password:'OwnerPass123!'}) });
  const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) throw new Error('Local setup did not return a session');
  const headers = { cookie, 'content-type':'application/json', origin:base, 'sec-fetch-site':'same-origin' };
  const now = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const orderIds = [];
  for (let i=0; i<11; i++) {
    const po_date = i<8 ? now : i<10 ? '2020-01-15' : '2099-01-01';
    const res = await fetch(base+'/api/orders', {method:'POST',headers,body:JSON.stringify({customer:`Local fixture ${i}`,mt:2,rate:1000,kwp:2,po_date})});
    if (!res.ok) throw new Error(`local order ${i} failed: ${res.status} ${await res.text()}`);
    const d = await res.json(); orderIds.push(d.id);
  }
  const get = async (query) => { const res = await fetch(base+'/api/sales/board'+query,{headers}); if (!res.ok) throw new Error(`board failed: ${res.status} ${await res.text()}`); return res.json(); };
  const all = await get('?period=all');
  const month = await get('?period=month');
  const custom = await get('?period=custom&from=2020-01-01&to=2020-12-31');
  const def = await get('');
  const sum = (d) => d.teams.reduce((n,p) => n+p.count,0) + d.unassignedOrders.length;
  ok(all.period.key === 'all' && all.total.count === 11 && all.bookCount === 11, 'All includes every order, including the future-dated one');
  ok(sum(all) === 11 && all.outsidePeriod === 0, 'all member counts plus any unassigned orders reconcile to the book');
  ok(month.total.count === 8 && sum(month) === 8 && month.outsidePeriod === 3, 'This month contains only the eight current orders');
  ok(custom.total.count === 2 && sum(custom) === 2, 'custom dates contain the two older orders');
  ok(def.period.key === 'all' && def.total.count === 11, 'the API defaults to All');
  ok(month.targetRing.booked === 16000, 'ring booked matches the current month orders');
  const last = await get('?period=last');
  ok(last.targetRing.booked === 16000, 'ring booked stays correct when the period is not this month');
  // A cancelled order must leave both the totals and the ring.
  const cancelRes = await fetch(base+'/api/orders/bulk', {method:'POST',headers,body:JSON.stringify({ids:[orderIds[0]],action:'status',value:'cancelled'})});
  ok(cancelRes.ok, 'an order can be cancelled through the bulk route');
  const month2 = await get('?period=month');
  ok(month2.total.count === 7 && month2.total.value === 14000, 'a cancelled order leaves the month totals');
  ok(month2.targetRing.booked === 14000, 'a cancelled order leaves the ring booked');
  // Enquiry value uses the shop rate derived from its own orders.
  const leadRes = await fetch(base+'/api/leads', {method:'POST',headers,body:JSON.stringify({prospect:'Test Lead',kwp:5,stage:'new'})});
  ok(leadRes.ok, 'an enquiry can be created');
  const leads = await (await fetch(base+'/api/leads',{headers})).json();
  const leadRow = (leads.leads || []).find((l) => l.prospect === 'Test Lead');
  ok(!!leadRow && leadRow.value_calc === 5000, 'enquiry value uses the shop rate from its own orders');
  ok(leads.funnel && leads.funnel.inPlayAmount === 5000, 'the funnel values the open enquiry the same way');
} catch(e) { console.error('  FAIL',e.stack || e); bad++; }
console.log(bad ? `\n${bad} failed` : '\nall checks passed'); cleanup(); process.exitCode = bad ? 1 : 0;
