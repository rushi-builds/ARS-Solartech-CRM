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
    apr:{apr:{state:'changes',note:'Correct the row',by:'tl',to:'me',rev:2,at:'2026-12-05T09:00:00Z'}},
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
  const fixed = root.querySelector('[data-act="stage-set"][data-stage="des"]');
  assert.equal((fixed?.textContent || '').trim(), 'Changes fixed - resubmit to TL');
  assert.equal(root.querySelector('[data-act="stage-reopen"][data-stage="des"]'), null,
    'resubmission is distinct from Undo');
  assert.equal(root.querySelector('[data-act="stage-changes"][data-stage="des"]'), null,
    'the designer is not offered the ordinary Need Changes action while fixing a return');
}
assert.equal(result.oldNote, 'Older rework');
assert.equal(result.resubmitted, null);
dom.window.close();
console.log('ok - approval return note appears in My work and Changes needed, legacy rework remains visible');
