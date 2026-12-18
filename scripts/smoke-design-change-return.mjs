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
  const base = { id:'ORDER-1', customer:'Client', status:'open', kwp:10, mt:1, a:{},
    asg:{des:{all:[{sub:'me',name:'Designer'}]}},
    apr:{apr:{state:'changes',note:'Correct the row\\nSecond line with <details> & measurements\\nThird line\\nLast detail must stay visible',by:'tl',at:'2026-12-05T09:00:00Z'}},
    live:{countdown:{},plan:{}} };
  S.d = { me:{sub:'me',role:'editor'}, orders:[base], deptPeople:[{sub:'tl',name:'Reviewer'}], users:[], meta:{stages:[]}, stageRequests:[] };
  cap = (key) => key === 'des'; S.dsgPicked = new Set(); S.designLate = false;
  S.designTab = 'mine'; const mine = viewDesign();
  S.designTab = 'changes'; const changes = viewDesign();
  const old = designChangeRequest({apr:{des:{state:'changes',note:'Older rework'}}});
  base.apr = {apr:{state:'pending'}}; base.a.des='2026-12-06';
  const resubmitted = designChangeRequest(base);
  return {mine, changes, oldNote:old.note, resubmitted};
})()`);
for (const html of [result.mine, result.changes]) {
  const root = w.document.createElement('div'); root.innerHTML = html;
  assert.match(root.textContent, /ORDER-1/);
  assert.match(root.textContent, /Changes needed/);
  assert.match(root.textContent, /Correct the row/);
  assert.match(root.textContent, /Reviewer/);
  const details = root.querySelector('.dsg-why-detail');
  assert(details && !details.open, 'full note starts collapsed');
  assert.equal(details.querySelector('summary').textContent, 'View full note');
  assert.match(details.querySelector('p').textContent, /Last detail must stay visible/);
  assert.match(details.querySelector('p').textContent, /<details> & measurements/);
  assert.equal(details.querySelectorAll('p details').length, 0, 'note markup is escaped');
  root.querySelector('summary').click();
  assert(details.open, 'native disclosure can be opened');
  w.__noteHost = root;
  w.eval(`patchHtml(window.__noteHost, window.__noteHost.innerHTML.replace('Client', 'Updated client'))`);
  assert(root.querySelector('.dsg-why-detail').open, 'an unrelated repaint keeps the note open');
  assert.match(root.querySelector('.dsg-why-detail p').textContent, /Last detail must stay visible/);
}
assert.equal(result.oldNote, 'Older rework');
assert.equal(result.resubmitted, null);
dom.window.close();
console.log('ok - approval return note appears in My work and Changes needed, legacy rework remains visible');
