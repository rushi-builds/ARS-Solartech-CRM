/**
 * Exercise stageRowHtml with realistic plan data so markup regressions and
 * missing inline icons are caught before they reach production.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://crm.test/',
  runScripts: 'dangerously',
});
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const result = window.eval(`(() => {
  const original = cap;
  cap = () => true;
  S.d = {
    me: { sub: 'me', role: 'owner' },
    deptPeople: [{ dept: 'Design', sub: 'designer', name: 'R. Designer' }],
    meta: { stages: [{ key: 'des', no: 1 }] },
  };
  const order = {
    id: 'TEST-1',
    a: {},
    asg: { des: { sub: 'designer', name: 'R. Designer' } },
    verif: {},
    live: { stageNo: 1, rag: 'GREEN', countdown: { des: 3 } },
  };
  const stage = { key: 'des', no: 1, actual: 'Design done', label: 'Design & BOM', dept: 'Design' };
  const html = stageRowHtml(order, stage, { des: '2026-12-03' });
  order.a.des = '2026-11-24';
  order.verif = { des: { sub: 'checker', name: 'R. Checker' } };
  const completed = stageRowHtml(order, stage, { des: '2026-12-03' });
  cap = original;
  return { html, completed };
})()`);

const host = window.document.createElement('div');
host.innerHTML = result.html;
const problems = [];
if (host.querySelector('.stage-row')?.classList.contains('current') !== true) problems.push('current stage is not highlighted');
if (!host.querySelector('.stage-meta')?.textContent.includes('R. Designer')) problems.push('assignee label missing');
/* The plan date lives in the date box for a pending step, not in the line above
   it: the box is where the day is read, and printing it twice made the line
   wrap. A finished step has no box, so there the plan stays in the line — that
   is what makes plan-vs-actual readable. */
/* The planned day is printed in its own chip and the invisible date input over
   it starts on that same day — a date the person picks replaces it. */
const chip = host.querySelector('.stage-day .plan-chip .plan-txt');
if (!chip) problems.push('planned-day chip missing');
else if (!/03 Dec 26/.test(chip.textContent)) problems.push('chip does not show the planned date (' + chip.textContent + ')');
const dateIn = host.querySelector('.stage-day input[type=date]');
if (!dateIn) problems.push('date box missing for a pending stage');
else if (dateIn.value !== '2026-12-03') problems.push('date box does not start on the planned date (' + dateIn.value + ')');
if (host.querySelector('.stage-meta')?.textContent.includes('plan')) problems.push('planned date is printed twice');
if (host.querySelector('.stage-day .plan-chip')?.classList.contains('static')) problems.push('a pending stage must stay pickable');
if (!host.querySelector('.stage-meta .stage-dept')) problems.push('department is not shown as a label');
// The label is a drawn box: it must sit beside the ellipsised sentence, never
// inside it, or a long label clips the box and the border ends mid-word.
if (host.querySelector('.stage-meta-txt .stage-dept')) problems.push('department label sits inside the ellipsised text and can be clipped');
if (!host.querySelector('.stage-act .btn.stage-done')) problems.push('Mark done is not the emphasised button');
if (!host.querySelector('.stage-assign select[data-assign-stage="des"]')) problems.push('assignee selector missing');
const done = host.querySelector('.stage-act .btn');
if (!done || !done.querySelector('svg') || !done.textContent.includes('Mark done')) problems.push('Mark done control markup incomplete');
if (host.querySelectorAll('.stage-row').length !== 1) problems.push('expected exactly one stage row');
const completedHost = window.document.createElement('div');
completedHost.innerHTML = result.completed;
if (!completedHost.querySelector('.stage-row.done .done-date')) problems.push('completed date/check markup missing');
const doneChip = completedHost.querySelector('.stage-row.done .plan-chip');
if (!doneChip) problems.push('a finished step should still show the planned day (plan vs actual)');
else if (!doneChip.classList.contains('static')) problems.push('the planned day on a finished step must not be editable');
else if (!/03 Dec 26/.test(doneChip.textContent)) problems.push('finished plan chip is empty (' + doneChip.textContent + ')');
if (completedHost.querySelector('input[type=date]')) problems.push('a finished step must not offer a date box');
const av = completedHost.querySelector('.stage-by .avatar.xs');
if (!av) problems.push('initials of whoever signed it off are missing');
else if (av.textContent.trim() !== 'RC') problems.push('initials are not from the signer (' + av.textContent.trim() + ')');
if (!/R\. Checker/.test(completedHost.querySelector('.stage-by')?.textContent || '')) problems.push('signer name missing beside the initials');
if (!completedHost.querySelector('.stage-by .stage-by-name')) problems.push('signer name is not wrapped for ellipsis');
if (!/Undo/.test(completedHost.querySelector('.stage-undo')?.textContent || '')) problems.push('undo control missing');
if (!completedHost.querySelector('.stage-row.done .stage-undo')) problems.push('undo control missing for a completed stage');
if (problems.length) {
  console.error('FAIL — stage row smoke test:');
  problems.forEach((problem) => console.error('  • ' + problem));
  process.exit(1);
}
console.log('ok — stage row renders plan, assignee, current status and working controls');
process.exit(0);
