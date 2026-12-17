import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://crm.test/', runScripts: 'dangerously' });
const w = dom.window;
w.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = w.document.createElement('script');
script.textContent = readFileSync('public/app.js', 'utf8');
w.document.body.appendChild(script);
const result = w.eval(`(() => {
  const base = { id:'CLOSED-1', customer:'Client', sales_owner:'Asha', status:'closed', a:{des:'2026-12-01',mat:'2026-12-02',pf:'2026-12-03',qc:'2026-12-04',dsp:'2026-12-05'}, verif:{des:{sub:'me'},mat:{sub:'me'},pf:{sub:'me'},qc:{sub:'me'},dsp:{sub:'me'}}, asg:{}, apr:{}, live:{countdown:{},plan:{}} };
  S.d = { me:{sub:'me',role:'editor'}, orders:[base], deptPeople:[], users:[], meta:{stages:[],depts:[]}, stageRequests:[] };
  cap = () => false;
  const reopened = {id:'REOPENED-1', customer:'Old Client', sales_owner:'Ravi', status:'open', a:{}, asg:{}, apr:{}, live:{countdown:{},plan:{}}};
  S.d.orders.push(reopened);
  S.myDesignHistory = {sub:'me',loading:false,rows:[{orderId:'REOPENED-1',submittedOn:'2026-12-01'}],error:''};
  S.floorHistory = Object.fromEntries(['purchase','production','qc','dispatch'].map(view => [view,{sub:'me',loading:false,rows:[{orderId:'REOPENED-1',submittedOn:'2026-12-01'}],error:''}]));
  S.designTab = 'mine'; S.workFilter = {design:'completed', purchase:'completed', production:'completed', qc:'completed', dispatch:'completed'};
  S.deskTab = {purchase:'mine', production:'mine', qc:'mine', dispatch:'mine'};
  return {design:viewDesign(),purchase:viewDesk('purchase'),production:viewDesk('production'),qc:viewDesk('qc'),dispatch:viewDesk('dispatch')};
})()`);
for (const [view, html] of Object.entries(result)) {
  const container = w.document.createElement('div'); container.innerHTML = html;
  assert(container.querySelector('[data-filter="active"]'), `${view}: active filter`);
  assert.equal(container.querySelector('[data-filter="completed"]').getAttribute('aria-pressed'), 'true', `${view}: completed selected`);
  assert.match(container.textContent, /CLOSED-1/, `${view}: closed completion shown`);
  assert.match(container.textContent, /Asha/, `${view}: sales owner shown`);
  assert(!container.querySelector('.set-tab[data-tab="recorded"]'), `${view}: no extra main tab`);
  assert(container.querySelector('[data-act="open-order"][data-id="CLOSED-1"]'), `${view}: order opens`);
  assert.match(container.textContent, /REOPENED-1/); assert.match(container.textContent, view === 'design' ? /Previously submitted/ : /Previously completed/); assert.match(container.textContent, /Reopened/);
}
dom.window.close();
console.log('ok - all five desks show recorded completions under My Work without an extra main tab');
