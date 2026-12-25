/**
 * The screen moves before the network answers.
 *
 * Every act on a stage - mark done, reopen, ask for changes, hold, resume,
 * claim, assign - used to wait for the server round trip before the row
 * changed, so the done date arrived a second after the click and a note asked
 * for changes looked lost. The row reads a step from `o.a`, `o.verif`, `o.apr`,
 * `o.hold` and `o.asg`; this holds every preview to writing *those* fields, and
 * holds every handler to previewing before it awaits.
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
  // render() paints the whole shell, which a bare test document does not have.
  // The previews are what is under test, so the repaint is stubbed and the row
  // is rendered directly from the record afterwards.
  const trueRender = render;
  render = () => {};
  S.d = {
    me: { sub: 'me', role: 'owner', name: 'Me' },
    today: '2026-11-25',
    deptPeople: [
      { dept: 'Design', sub: 'designer', name: 'R. Designer' },
      { dept: 'Design', sub: 'other', name: 'P. Other' },
    ],
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Sales handover', actual: 'Order confirmed', dept: 'Sales' },
      { key: 'des', no: 1, label: 'Design & BOM', actual: 'Designer', dept: 'Design' },
      { key: 'apr', no: 2, label: 'Design approval', actual: 'Design TL', dept: 'Design' },
      { key: 'mat', no: 3, label: 'Material procurement', actual: 'Material planning', dept: 'Purchase' },
    ] },
  };
  const order = () => ({
    id: 'TEST-1',
    a: { sal: '2026-11-04' },
    asg: { des: { sub: 'designer', name: 'R. Designer', all: [{ sub: 'designer', name: 'R. Designer' }] } },
    stageRequests: [], verif: {}, apr: {}, hold: {},
    live: { stageNo: 1, rag: 'GREEN', countdown: { des: 3 }, plan: { des: '2026-12-03' } },
  });
  const meta = (k) => S.d.meta.stages.find((s) => s.key === k);
  const rowOf = (k) => {
    const o = S.d.orders.find((x) => x.id === 'TEST-1');
    return stageRowHtml(o, meta(k), (o.live && o.live.plan) || {});
  };
  const fresh = () => {
    S.d.orders = [order()];
    S.optimistic = 0;
    return S.d.orders[0];
  };

  // 1. Mark done: the done date and the signer are on the row at once.
  fresh();
  previewStage('TEST-1', 'des', { actual: '2026-11-25' });
  const doneRow = rowOf('des');
  const done = {
    wroteDateMap: S.d.orders[0].a.des === '2026-11-25',
    sawDateInRow: /25 Nov 26/.test(doneRow) && /date-chip ok/.test(doneRow),
    signerRetained: S.d.orders[0].verif.des?.sub === 'me',
    signerNotDrawn: !/Done by|Completed by|by Me/i.test(doneRow),
  };

  // 2. Reopen: the date comes off the row, not off a list nobody reads.
  fresh();
  previewStage('TEST-1', 'des', { actual: '2026-11-25' });
  previewStage('TEST-1', 'des', { actual: null });
  const reopened = { noDate: !S.d.orders[0].a.des, dash: /date-none/.test(rowOf('des')) };

  // 3. A note asking for changes: the chip and the sentence, at once.
  fresh();
  previewStage('TEST-1', 'apr', { note: 'BOM row 3 missing' });
  const changesRow = rowOf('apr');
  const changes = {
    inRow: /BOM row 3 missing/.test(changesRow),
    chip: /Changes (Required|Needed|Requested)/.test(changesRow),
    inRecord: (S.d.orders[0].apr.apr || {}).state === 'changes',
  };

  // 4. On hold, and off it.
  fresh();
  previewStage('TEST-1', 'mat', { hold: true, note: 'advance not released' });
  const heldCell = (rowOf('mat').match(/stage-state[^]*?stage-plan/) || [''])[0];
  const held = { chip: /On Hold/.test(heldCell), note: /advance not released/.test(S.d.orders[0].hold.mat.note || '') };
  previewStage('TEST-1', 'mat', { hold: false });
  // The chip, not the row: the action menu on an open step always carries the
  // words "On Hold", so only the state cell can answer this one.
  const stateCell = (rowOf('mat').match(/stage-state[^]*?stage-plan/) || [''])[0];
  const resumed = !S.d.orders[0].hold.mat && !/On Hold/.test(stateCell) && /Not Started/.test(stateCell);

  // 5. Assigning: the names move now, the employee list is what names them.
  fresh();
  previewStage('TEST-1', 'des', { subs: ['designer', 'other'] });
  const whoRow = rowOf('des');
  const assign = {
    both: /R\\. Designer/.test(whoRow) && /\\+1|P\\. Other/.test(whoRow),
    names: (S.d.orders[0].asg.des.all || []).map((p) => p.name).join(','),
  };

  // 6. A failed act puts the record back exactly as it was.
  fresh();
  const before = JSON.stringify(S.d.orders[0]);
  const p = optimistic(() => { previewStage('TEST-1', 'des', { actual: '2026-11-25' }); });
  const movedWhilePending = JSON.stringify(S.d.orders[0]) !== before;
  p.rollback();
  const restored = JSON.stringify(S.d.orders[0]) === before;
  cap = original;
  render = trueRender;
  return { done, reopened, changes, held, resumed, assign, movedWhilePending, restored };
})()`);

const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };

/* ── mark done ──────────────────────────────────────────────── */
check(result.done.wroteDateMap, 'marking a step done does not write the done date the row reads');
check(result.done.sawDateInRow, 'the done date is not on the row in the same frame as the click');
check(result.done.signerRetained, 'the completion signer remains in workflow data');
check(result.done.signerNotDrawn, 'Project Progress does not draw the completion signer');

/* ── reopen ─────────────────────────────────────────────────── */
check(result.reopened.noDate, 'reopening does not take the date off the record');
check(result.reopened.dash, 'reopening leaves the old done date on the row');

/* ── need changes ───────────────────────────────────────────── */
check(result.changes.inRecord, 'a changes note is not written where the row reads it');
check(result.changes.chip, 'the row does not wear "Changes Needed" at once');
check(result.changes.inRow, 'the note itself is not on the row at once');

/* ── hold / resume ──────────────────────────────────────────── */
check(result.held.chip, 'putting a step on hold leaves the row looking open');
check(result.held.note, 'the reason for the hold is not on the record');
check(result.resumed, 'resuming a step does not clear the hold at once');

/* ── assign ─────────────────────────────────────────────────── */
check(result.assign.names === 'R. Designer,P. Other', 'the preview does not carry both names (' + result.assign.names + ')');
check(result.assign.both, 'the names are not on the row at once');

/* ── rollback ───────────────────────────────────────────────── */
check(result.movedWhilePending, 'the row does not move while the request is in flight');
check(result.restored, 'a failed act does not put the record back exactly as it was');

/* ── no handler waits for the network before it paints ──────── */
// Each act that changes a step has to preview it *before* its first await.
const actBlocks = ['stage-set', 'stage-clear', 'stage-resume', 'stage-claim', 'stage-start-first', 'look-approve'];
for (const name of actBlocks) {
  const at = source.indexOf(`'${name}': async (el) => {`);
  if (at < 0) { problems.push(name + ' is no longer an act'); continue; }
  const block = source.slice(at, at + 900);
  const paint = block.indexOf('optimistic(');
  const wait = block.indexOf('await ');
  if (paint < 0) problems.push(name + ' still waits for the server before the row moves');
  else if (wait >= 0 && wait < paint) problems.push(name + ' paints after it waits');
}

// The two dialogs close before they await, so the click is never held open.
for (const name of ['stage-changes', 'stage-hold']) {
  const at = source.indexOf(`'${name}':`);
  const block = source.slice(at, at + 3600);
  const close = block.indexOf('closeModal()');
  const wait = block.indexOf('await apiWithDelta');
  if (!block.includes('optimistic(')) problems.push(name + ' never previews its own note');
  if (close < 0 || wait < 0 || close > wait) problems.push(name + ' keeps the dialog open until the request comes back');
}

// The picker previews the team, without a full repaint that would close it.
if (!source.includes('previewStage(order, stage, { subs });')) {
  problems.push('ticking a name does not move the state chip with it');
}
if (!/refreshRowState\(pick, order, stage\);\s*\n\s*try \{/.test(source)) {
  problems.push('the chip is not repainted in the same frame as the tick');
}
// No act may write to the raw stage rows - that is the record, not the screen.
if (source.includes('stages: (o.stages || []).map')) {
  problems.push('a preview still writes the raw stage rows instead of the row fields');
}

if (problems.length) {
  console.error('FAIL - instant smoke test:');
  problems.forEach((p) => console.error('  • ' + p));
  process.exit(1);
}
console.log('ok - every stage act paints the row before the network answers');
process.exit(0);
