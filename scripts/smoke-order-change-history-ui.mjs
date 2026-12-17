import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url:'https://crm.test/', runScripts:'dangerously' });
const w = dom.window;
w.fetch = async () => ({ ok:false, status:401, json:async () => ({error:'unauthorized'}) });
const script = w.document.createElement('script'); script.textContent = readFileSync('public/app.js','utf8'); w.document.body.appendChild(script);
const html = w.eval(`(() => {
 S.d = {me:{sub:'me'},users:[]}; cap = () => true;
 S.notes = {orderId:'ORDER-1',rows:[
  {id:'event:12',order_id:'ORDER-1',kind:'history',body:'Design changes requested: <script>unsafe</script>',author_name:'Reviewer',created_at:'2026-12-05T09:00:00Z'},
  {id:'event:13',order_id:'ORDER-1',kind:'design_history',body:'Design reopened',author_name:'Reviewer',created_at:'2026-12-05T09:01:00Z'},
  {id:'note-1',order_id:'ORDER-1',kind:'note',body:'Team note',author_name:'Designer',created_at:'2026-12-04T09:00:00Z'}]};
 return notesHtml('ORDER-1');
})()`);
const root = w.document.createElement('div'); root.innerHTML=html;
assert.match(root.textContent,/Change request/); assert.match(root.textContent,/Reviewer/); assert.match(root.textContent,/<script>unsafe<\/script>/);
assert.equal(root.querySelectorAll('script').length,0);
assert.equal(root.querySelector('[data-note="event:12"]'),null);
assert.match(root.textContent,/Design history/); assert.equal(root.querySelector('[data-note="event:13"]'),null);
assert(root.querySelector('[data-note="note-1"]'));
assert.match(root.textContent,/Earlier change requests may have shortened notes/);
dom.window.close(); console.log('ok - change requests render as safe, non-deletable timeline entries');
