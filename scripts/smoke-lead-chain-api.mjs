import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'), state=mkdtempSync(join(tmpdir(),'ars-quote-chain-'));
const base='http://127.0.0.1:8896'; let proc, logs='';
async function start(dir) {
 proc=spawn(process.execPath,[join(root,'node_modules/wrangler/bin/wrangler.js'),'dev','--config','wrangler.dev.jsonc','--persist-to',state,'--port','8896','--ip','127.0.0.1'],{cwd:join(root,dir),env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:['ignore','pipe','pipe']});
 proc.stdout.on('data', b=>logs+=b);proc.stderr.on('data',b=>logs+=b);
 for(let i=0;i<120;i++){try{if((await fetch(base+'/healthz')).ok)return;}catch{} await new Promise(r=>setTimeout(r,500));}throw Error('Worker failed to start: '+logs.slice(-1500));
}
async function stop(){if(!proc)return;const p=proc;proc=null;if(p.exitCode===null){p.kill('SIGTERM');await new Promise(r=>p.once('exit',r));}}
async function req(path,method='GET',data,cookie='') {const res=await fetch(base+path,{method,headers:{'content-type':'application/json',origin:base,'sec-fetch-site':'same-origin',cookie},body:data===undefined?undefined:JSON.stringify(data)});const text=await res.text();let json;try{json=JSON.parse(text);}catch{throw Error(path+' non-JSON: '+text.slice(0,300));}return {status:res.status,json,res};}
function ok(x,m){if(!x)throw Error(m);console.log('  ok   '+m);}
try{
 await start('.');
 const setup=await req('/api/auth/setup','POST',{name:'Owner',email:'owner@example.com',password:'OwnerPass123!'});const cookie=(setup.res.headers.get('set-cookie')||'').split(';')[0];ok(!!cookie,'owner session on isolated D1');
 const lead=await req('/api/leads','POST',{prospect:'Local customer',phone:'9820011111'},cookie);ok(lead.status===200,'existing enquiry created');
 const before=await req('/api/quotes','POST',{customer:'Existing quote',lines:[{description:'Structure',qty:1,rate:100}]},cookie);ok(before.status===200,'quotation saved');
 const old=await req('/api/quotes/'+before.json.id,'GET',undefined,cookie);ok(old.status===200 && old.json.quote.customer==='Existing quote','quotation can be read');
 const q=await req('/api/quotes','POST',{customer:'Local customer',lead_id:lead.json.id,lines:[{description:'Structure',qty:1,rate:100}]},cookie);ok(q.status===200,'linked quotation saved: '+JSON.stringify(q.json));
 const afterQuote=await req('/api/leads/'+lead.json.id,'GET',undefined,cookie);ok(afterQuote.json.lead.stage==='quoted','quotation moves enquiry to Quoted');
 const dbFiles=readdirSync(state,{recursive:true}).filter(p=>String(p).includes('d1') && String(p).endsWith('.sqlite') && !String(p).endsWith('metadata.sqlite'));
 ok(dbFiles.length===1,'local D1 database isolated for fault injection: '+JSON.stringify(dbFiles));
 const db=new DatabaseSync(join(state,dbFiles[0]));
 db.exec("CREATE TRIGGER test_fail_order BEFORE INSERT ON orders BEGIN SELECT RAISE(ABORT, 'test forced order failure'); END");
 const failed=await req('/api/quotes/'+q.json.id+'/convert','POST',{id:'TEST-FAIL'},cookie);
 ok(failed.status>=500,'injected order insert failure reaches caller');
 const unchanged=await req('/api/quotes/'+q.json.id,'GET',undefined,cookie);
 ok(!unchanged.json.quote.order_id && unchanged.json.quote.status!=='converted','failed transaction leaves quote unconverted');
 db.exec('DROP TRIGGER test_fail_order');
 const historyLead=await req('/api/leads','POST',{prospect:'History fault fixture'},cookie);
 db.exec("CREATE TRIGGER test_fail_touch BEFORE INSERT ON lead_touches WHEN NEW.kind = 'stage' BEGIN SELECT RAISE(ABORT, 'test forced history failure'); END");
 const historyQuote=await req('/api/quotes','POST',{customer:'History fault fixture',lead_id:historyLead.json.id,lines:[{description:'Structure',qty:1,rate:100}]},cookie);
 ok(historyQuote.status===200 && historyQuote.json.leadSync==='failed','history failure is reported without losing the saved quote');
 const historyState=await req('/api/leads/'+historyLead.json.id,'GET',undefined,cookie);
 ok(historyState.json.lead.stage==='new' && !historyState.json.touches.some(t=>t.kind==='stage'),'history failure rolls back stage change');
 db.exec('DROP TRIGGER test_fail_touch');
 const auditQuote=await req('/api/quotes','POST',{customer:'Audit fault fixture',lines:[{description:'Structure',qty:1,rate:100}]},cookie);
 db.exec("CREATE TRIGGER test_fail_audit BEFORE INSERT ON events WHEN NEW.entity = 'order' AND NEW.action = 'create' BEGIN SELECT RAISE(ABORT, 'test forced audit failure'); END");
 const auditResult=await req('/api/quotes/'+auditQuote.json.id+'/convert','POST',{id:'TEST-AUDIT'},cookie);
 ok(auditResult.status===200 && auditResult.json.orderId==='TEST-AUDIT' && /audit/.test(auditResult.json.warning || ''),'audit failure reports that order was saved');
 db.exec('DROP TRIGGER test_fail_audit');
 const auditRetry=await req('/api/quotes/'+auditQuote.json.id+'/convert','POST',{id:'TEST-AUDIT-OTHER'},cookie);
 ok(auditRetry.status===409 && auditRetry.json.orderId==='TEST-AUDIT','audit failure retry does not create a duplicate');
 const handoverQuote=await req('/api/quotes','POST',{customer:'Handover fault fixture',lines:[{description:'Structure',qty:1,rate:100}]},cookie);
 db.exec("CREATE TRIGGER test_fail_handover BEFORE INSERT ON order_stages WHEN NEW.stage = 'sal' BEGIN SELECT RAISE(ABORT, 'test forced handover failure'); END");
 const handoverAttempt=await req('/api/quotes/'+handoverQuote.json.id+'/convert','POST',{id:'TEST-HANDOVER'},cookie);
 ok(handoverAttempt.status===200 && !!handoverAttempt.json.warning,'handover failure reports the saved order and warning');
 db.exec('DROP TRIGGER test_fail_handover');
 const handoverRetry=await req('/api/quotes/'+handoverQuote.json.id+'/convert','POST',{id:'TEST-HANDOVER-OTHER'},cookie);
 ok(handoverRetry.status===409 && handoverRetry.json.orderId==='TEST-HANDOVER','handover retry reports existing order');
 const stages=db.prepare("SELECT stage FROM order_stages WHERE order_id = ? AND stage IN ('sal','des')").all('TEST-HANDOVER');
 ok(stages.some(x=>x.stage==='sal') && stages.some(x=>x.stage==='des'),'retry repairs sales handover and design stage');
 db.close();
 const pair=await Promise.all(['TEST-ORDER-A','TEST-ORDER-B'].map(id=>req('/api/quotes/'+q.json.id+'/convert','POST',{id},cookie)));
 ok(pair.filter(x=>x.status===200).length===1 && pair.filter(x=>x.status===409).length===1,'simultaneous conversions yield one success and one refusal: '+JSON.stringify(pair.map(x=>({status:x.status,json:x.json}))));
 const converted=pair.find(x=>x.status===200).json;const finalQuote=await req('/api/quotes/'+q.json.id,'GET',undefined,cookie);ok(finalQuote.json.quote.order_id===converted.orderId && finalQuote.json.quote.status==='converted','quotation points at winning order');
 const finalLead=await req('/api/leads/'+lead.json.id,'GET',undefined,cookie);ok(finalLead.json.lead.stage==='won' && finalLead.json.lead.order_id===converted.orderId,'enquiry is won and linked to winning order');
 const repeat=await req('/api/quotes/'+q.json.id+'/convert','POST',{id:'TEST-ORDER-C'},cookie);ok(repeat.status===409 && repeat.json.orderId===converted.orderId,'retry reports existing order');
 const u=await req('/api/users','POST',{name:'Sales User',email:'sales@example.com',password:'EditorPass123!',role:'editor',dept:'Sales / Coordination',mail:false},cookie);ok(u.status===200,'sales test account created');
 const admin=await req('/api/users','POST',{name:'Admin User',email:'admin@example.com',password:'AdminPass123!',role:'admin',dept:'Management',confirm:'OwnerPass123!',mail:false},cookie);ok(admin.status===200,'admin test account created');
 const al=await req('/api/auth/login','POST',{email:'admin@example.com',password:'AdminPass123!'});const ac=(al.res.headers.get('set-cookie')||'').split(';')[0];ok(!!ac,'admin signs in');
 const settings=await req('/api/bootstrap','GET',undefined,ac);
 const personal={...settings.json.settings.accessPeople,[u.json.user.sub]:['page_sales','page_orders','page_quotations','quote_read','quote_write','order']};
 const grant=await req('/api/settings','PUT',{...settings.json.settings,accessPeople:personal},ac);ok(grant.status===200,'test permissions configured');
 const sl=await req('/api/auth/login','POST',{email:'sales@example.com',password:'EditorPass123!'});const sc=(sl.res.headers.get('set-cookie')||'').split(';')[0];ok(!!sc,'sales test account signs in');
 const sb=await req('/api/bootstrap','GET',undefined,sc);ok(sb.json.capabilities.quote_write && sb.json.capabilities.order && !sb.json.capabilities.lwon && !sb.json.capabilities.lfup,'test user has quotation/order rights without enquiry movement');
 const restrictedLead=await req('/api/leads','POST',{prospect:'Permission fixture'},cookie);const restrictedQ=await req('/api/quotes','POST',{customer:'Permission fixture',lead_id:restrictedLead.json.id,lines:[{description:'Structure',qty:1,rate:100}]},sc);
 ok(restrictedQ.status===200 && restrictedQ.json.leadSync==='no_tick','quotation without Follow-up right leaves enquiry unchanged: '+JSON.stringify(restrictedQ.json));
 const restrictedBefore=await req('/api/leads/'+restrictedLead.json.id,'GET',undefined,cookie);ok(restrictedBefore.json.lead.stage==='new','quotation did not change enquiry stage');
 const restrictedOrder=await req('/api/quotes/'+restrictedQ.json.id+'/convert','POST',{id:'TEST-RESTRICTED'},sc);
 ok(restrictedOrder.status===200 && restrictedOrder.json.leadSync==='no_tick','order without Close-deal right leaves enquiry unchanged');
 const restrictedAfter=await req('/api/leads/'+restrictedLead.json.id,'GET',undefined,cookie);ok(restrictedAfter.json.lead.stage==='new' && !restrictedAfter.json.lead.order_id,'order did not bypass enquiry permissions');
 console.log('all D1 route checks passed');
}catch(e){await new Promise(r=>setTimeout(r,500));console.error('FAIL',e.stack||e);console.error(logs.slice(-5000));process.exitCode=1;}finally{await stop();rmSync(state,{recursive:true,force:true});}
