#!/usr/bin/env node
/** Exercise create, import, edit and reload against an isolated local D1. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port = 8894, base = `http://127.0.0.1:${port}`;
const state = mkdtempSync(join(tmpdir(), 'ars-grand-total-'));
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
  const request = async (path, method, body) => { const r = await fetch(base+path,{method,headers,...(body ? {body:JSON.stringify(body)} : {})}); if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`); return r.json(); };
  const created = await request('/api/orders','POST',{customer:'Manual Fixture', mt:2, grand_total:123456.78});
  const documentValues = {taxable: 42000, tax: 8000.25, lines:[{description:'Fixture', quantity:10, unit:'kw', rate:4200, taxes:'IGST 18%'}]};
  await request('/api/import','POST',{rows:[{customer:'Imported Fixture',mt:1,grand_total:50000.25, document_values:documentValues},{customer:'Unknown Fixture',mt:1}]});
  const orders = () => request('/api/bootstrap','GET').then((r) => r.orders || []);
  let all = await orders();
  let manual = all.find((o) => o.id === created.id);
  let imported = all.find((o) => o.customer === 'Imported Fixture');
  let unknown = all.find((o) => o.customer === 'Unknown Fixture');
  ok(manual?.grand_total === 123456.78, 'new order grand total persists in bootstrap');
  ok(imported?.grand_total === 50000.25, 'imported grand total persists in bootstrap');
  const savedSource = JSON.parse(imported?.document_values || '{}');
  ok(savedSource.taxable === 42000 && savedSource.tax === 8000.25 && savedSource.lines?.[0]?.unit === 'kw' && savedSource.lines?.[0]?.rate === 4200 && savedSource.lines?.[0]?.taxes === 'IGST 18%', 'source amounts and line rates survive import and reload');
  ok(unknown?.grand_total == null, 'unknown remains null rather than zero');
  ok(manual?.rate == null && imported?.rate == null && imported?.gst == null, 'source amounts do not change per-MT rate or GST');
  await request(`/api/orders/${encodeURIComponent(imported.id)}`,'PATCH',{document_values:{...savedSource,taxable:43000}});
  all = await orders(); imported = all.find((o) => o.customer === 'Imported Fixture');
  ok(JSON.parse(imported?.document_values || '{}').taxable === 43000, 'source values can be corrected and reloaded');
  await request(`/api/orders/${encodeURIComponent(created.id)}`,'PATCH',{grand_total:98765.43});
  all = await orders(); manual = all.find((o) => o.id === created.id);
  ok(manual?.grand_total === 98765.43, 'edited total survives reload');
  await request(`/api/orders/${encodeURIComponent(created.id)}`,'PATCH',{grand_total:''});
  all = await orders(); manual = all.find((o) => o.id === created.id);
  ok(manual?.grand_total == null, 'a cleared total remains unknown');
} catch(e) { console.error('  FAIL',e.stack || e); bad++; }
console.log(bad ? `\n${bad} failed` : '\nall checks passed'); cleanup(); process.exitCode = bad ? 1 : 0;
