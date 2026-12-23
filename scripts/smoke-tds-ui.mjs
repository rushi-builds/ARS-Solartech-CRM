/**
 * The TDS & BOM card in the order drawer, the gate on the Design row, the
 * late-change banner, and the two dialogs that ask the questions the phase
 * exists for - who makes it, and how many days the redo takes.
 *
 * The Worker side of all of this is proved by smoke-tds-bom against a live
 * server; this file is the screen: which card draws, which button sits on it
 * in each state, which power sees it, and that the dialogs post the fields
 * the server reads.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM(
  '<!doctype html><html><body><div id="drawer"></div><div id="toasts"></div><div id="modal"></div></body></html>',
  { url: 'https://crm.test/', runScripts: 'dangerously' },
);
const { window } = dom;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
const calls = [];
window.fetch = async (path, opts = {}) => {
  const method = opts.method || 'GET';
  let body = null;
  try { body = opts.body ? JSON.parse(opts.body) : null; } catch { /* not json */ }
  calls.push({ path: String(path), method, body });
  if (method !== 'GET') return { ok: true, status: 200, json: async () => ({ ok: true, revision: '99', seq: 99 }) };
  return { ok: true, status: 200, json: async () => ({ revision: '99', seq: 99, expanded: {}, deleted: [] }) };
};
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);
// The dialogs paint optimistically through the app's own render(), which needs
// the full signed-in shell (#gate, #shell, the page hosts). This fixture has
// only the drawer and the dialog - so the repaint is a no-op here, exactly as
// smoke-every-act does it. Everything the dialogs themselves do - the fields
// they post, the toast, the close - runs for real.
window.eval('render = () => {}; renderNotifs = () => {};');

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); fails.push(label); }
};

/** Draw the drawer for one order, with the phase in whatever state is asked. */
const render = (opts = {}) => window.eval(`(() => {
  cap = () => ${opts.cap === false ? 'false' : 'true'};
  S.d = {
    me: { sub: 'u1', name: 'Ravi Sharma', role: ${JSON.stringify(opts.role || 'owner')}, dept: 'Sales', active: 1 },
    today: '2026-11-21',
    meta: { stages: [
      { key: 'sal', no: 0, label: 'Order handover', dept: 'Sales', actual: 'Handed over' },
      { key: 'des', no: 1, label: 'Design & BOM', dept: 'Design', actual: 'Design done' },
      { key: 'apr', no: 2, label: 'Design approval', dept: 'Design', actual: 'Approved' },
    ] },
    settings: { dur: { sal: 1, des: 3, apr: 2 } },
    users: [
      { sub: 'u1', name: 'Ravi Sharma', dept: 'Sales', role: 'owner', active: 1 },
      { sub: 'u2', name: 'Amol Sonar', dept: 'Design', role: 'staff', active: 1 },
    ],
    deptPeople: [
      { sub: 'u2', name: 'Amol Sonar', dept: 'Design', depts: ['Design'], role: 'staff', active: 1 },
      { sub: 'u3', name: 'Neha Kulkarni', dept: 'Design', depts: ['Design'], role: 'staff', active: 1 },
    ],
    dispatches: [],
    orders: [{
      id: 'A-1', customer: 'Bosch', project: 'Roof 120 kWp', mt: 25, tags: [],
      status: 'open',
      a: ${JSON.stringify(Object.assign({ sal: '2026-11-10' }, opts.a || {}))},
      asg: ${JSON.stringify(opts.asg || {})},
      verif: {}, apr: ${JSON.stringify(opts.apr || {})}, hold: {}, remarks: '',
      ${opts.tds ? `tds_state: ${JSON.stringify(opts.tds)},
      tds_revision: ${Number(opts.rev) || 1},
      tds_days: ${Number(opts.days) || 0},
      tds_note: ${JSON.stringify(opts.note || null)},
      tds_sub: 'u2', tds_name: 'Amol Sonar',
      tds_at: '2026-11-20T10:00:00.000Z', tds_by: 'u1',
      tds_history: ${JSON.stringify(opts.hist || [])},` : ''}
      ${opts.designReady ? "design_ready: 'yes'," : opts.toMake ? "design_ready: 'no'," : ''}
      ${opts.late ? `late_change: ${JSON.stringify(JSON.stringify(opts.late))},` : ''}
      live: { stageNo: 1, rag: 'AMBER', countdown: {}, plan: { des: '2026-11-18', apr: '2026-11-25', pf: '2026-12-20' }, prodDays: 6 },
    }],
  };
  S.notes = { orderId: 'A-1', rows: [], verdict: null };
  S.files = { orderId: 'A-1', rows: [], loading: false };
  S.optimistic = 0;
  S.open = null;
  const d = document.querySelector('#drawer');
  d.innerHTML = '';
  openDrawer('A-1');
  const heads = [...d.querySelectorAll('.drawer-sec-head h3')].map((h) => h.textContent.trim());
  const box = document.createElement('div');
  box.innerHTML = d.innerHTML;
  const desRow = [...box.querySelectorAll('.stage-row')]
    .find((r) => (r.querySelector('.stage-name') || {}).textContent === 'Design & BOM');
  return {
    heads,
    hasTds: heads.includes('TDS & BOM'),
    tdsCard: (() => {
      const cards = [...box.querySelectorAll('.card')];
      const card = cards.find((c) => (c.querySelector('h3') || {}).textContent === 'TDS & BOM');
      return card ? card.textContent : '';
    })(),
    tdsCardHtml: (() => {
      const cards = [...box.querySelectorAll('.card')];
      const card = cards.find((c) => (c.querySelector('h3') || {}).textContent === 'TDS & BOM');
      return card ? card.outerHTML : '';
    })(),
    // The stage's two parts sit as siblings after the Design & BOM row:
    // TDS & BOM first, MF & Design under it.
    desParts: (() => {
      const p = box.querySelector('.stage-parts');
      return p ? p.textContent : '';
    })(),
    desPartsBtns: [...box.querySelectorAll('.stage-parts [data-act]')].map((b) => b.dataset.act),
    queue: (() => { try { return window.eval('dashTdsPage()'); } catch { return ''; } })(),
    desPrimary: desRow ? (desRow.querySelector('.stage-parts .act-btn') || {}).className || '' : null,
    desFirstOpt: desRow && desRow.querySelector('.act-opt')
      ? { act: desRow.querySelector('.act-opt').dataset.act, wait: desRow.querySelector('.act-opt').dataset.wait || '' }
      : null,
    lateText: (() => {
      const card = [...box.querySelectorAll('.card')].find((c) => (c.querySelector('h3') || {}).textContent === 'Late change');
      return card ? card.textContent : null;
    })(),
    lateBtns: [...box.querySelectorAll('[data-act="late-change-decision"]')].map((b) => b.dataset.decision),
  };
})()`);

const tick = () => new Promise((r) => setTimeout(r, 40));

console.log('\nthe phase has a card of its own, between Details and Stages');
{
  const r = render({});
  ok(r.hasTds, 'the card draws for a person who may start it', r.heads.join(' | '));
  ok(r.heads.indexOf('Details') < r.heads.indexOf('TDS & BOM')
    && r.heads.indexOf('TDS & BOM') < r.heads.indexOf('Stages'),
    'and sits between Details and Stages, where it gates the drawing', r.heads.join(' | '));
  ok(/Sales opens it when the order is confirmed/.test(r.tdsCard),
    'with the sentence that says what the phase is for');
  ok(!/Start TDS|Hand to Sales|Approve|Need changes/.test(r.tdsCard),
    'the card itself offers no buttons now - it reads');
  ok(/Mark Done/.test(r.desParts) && r.desPartsBtns.includes('tds-start'),
    'the part wears the one Mark Done, which opens the phase', r.desPartsBtns.join(','));
  ok(/Not started/.test(r.desParts), 'the part wears its Not started chip', r.desParts);
  ok(/MF Design/.test(r.desParts), 'and the MF Design part sits under it', r.desParts);
}

console.log('\na viewer with no power at all does not see it');
{
  const r = render({ cap: false, role: 'staff' });
  ok(!r.hasTds, 'no card on an order that never entered the phase', r.heads.join(' | '));
}

console.log('\nthe card says which part of the argument the shop is on');
{
  const r = render({
    tds: 'building', rev: 1, days: 0,
    hist: [{ at: '2026-11-20T10:00:00Z', by: 'u1', by_name: 'Ravi Sharma', action: 'start', revision: 1 }],
  });
  ok(/being made by the designer/.test(r.tdsCard), 'building reads in words', r.tdsCard.slice(0, 200));
  ok(/Amol Sonar/.test(r.tdsCard), 'with the designer who carries both parts');
  ok(/Mark Done/.test(r.desParts) && r.desPartsBtns.includes('tds-submit'),
    'and its Mark Done hands the finished TDS to Sales', r.desPartsBtns.join(','));
  ok(!/Start TDS|Hand to Sales/.test(r.tdsCard) && !/Start TDS|Hand to Sales/.test(r.desParts),
    'and no start or hand-off wording anywhere - Mark Done says it');
  ok(/Revision history/.test(r.tdsCard), 'the timeline of the argument is on the card');

  const s = render({ tds: 'sales' });
  ok(/with Sales to verify/.test(s.tdsCard), 'sales reads as waiting on Sales');
  ok(/Approve/.test(s.desParts) && /Need changes/.test(s.desParts),
    'the stage part offers approve and the changes ask');
  ok(/Approve/.test(s.queue) && /Need changes/.test(s.queue),
    'and the Sales TDS Approval queue carries both', s.queue.slice(0, 200));
  ok(!/Hand to Sales/.test(s.tdsCard) && !/Hand to Sales/.test(s.desParts),
    'and nothing to hand over while it is with Sales');

  const c = render({ tds: 'customer' });
  ok(/Approve/.test(c.queue), 'the queue still answers the legacy middle state');
  ok(/Need changes/.test(c.queue), 'and still the changes ask');

  const ch = render({ tds: 'changes', rev: 2, days: 3, note: '6 purlins in the drawing, 7 in the quote' });
  ok(/being redone after changes/.test(ch.tdsCard), 'changes reads as the redo');
  ok(/Mark Done/.test(ch.desParts) && ch.desPartsBtns.includes('tds-submit'),
    'the designer hands the revision back with the same Mark Done');
  ok(/Revision 1/.test(ch.desParts), 'the first send-back is Revision 1, as it is on the drawing', ch.desParts);
  ok(/6 purlins in the drawing/.test(ch.tdsCard), 'the note travels with it');
  ok(/3/.test(ch.tdsCard), 'and the days already promised');

  const p = render({ tds: 'passed', rev: 3, days: 5 });
  ok(/MF & Design follows/.test(p.tdsCard), 'passed says MF & Design follows');
  ok(!/Hand to Sales|Verified - send|Customer passed it|Need changes|Start TDS/.test(p.tdsCard),
    'and offers no more buttons - the phase is finished');
  ok(/Passed/.test(p.desParts), 'the stage part reads Passed', p.desParts);
  ok(!/Waiting for the TDS & BOM/.test(p.desParts),
    'and the MF part no longer waits once it passed');
}

console.log('\nthe Design row cannot be signed off while the phase is open');
{
  const gated = render({ tds: 'building' });
  ok(gated.desPartsBtns.includes('stage-blocked'),
    'the Mark Done on the Design part is blocked', gated.desPartsBtns.join(','));
  ok(gated.desFirstOpt && gated.desFirstOpt.act === 'stage-blocked'
    && gated.desFirstOpt.wait === 'the TDS & BOM',
    'and says what it waits for', JSON.stringify(gated.desFirstOpt));

  const open = render({});
  ok(open.desFirstOpt && open.desFirstOpt.act === 'stage-set',
    'an order that never entered the phase is not gated', JSON.stringify(open.desFirstOpt));

  const ready = render({ tds: 'building', designReady: true });
  ok(ready.desFirstOpt && ready.desFirstOpt.act === 'stage-set',
    'and neither is one whose design was ready-made', JSON.stringify(ready.desFirstOpt));
}

console.log('\nTDS & BOM first, then MF Design - and the count never contradicts the row');
{
  const at = (order) => JSON.parse(window.eval(`(() => {
    const o = Object.assign({ id: 'T-1', a: {}, asg: {}, verif: {}, apr: {}, live: {} }, ${JSON.stringify(order)});
    return JSON.stringify({ holds: tdsHoldsDesign(o), settled: tdsSettled(o) });
  })()`));
  ok(at({ design_ready: 'no' }).holds, 'a drawing somebody has to make waits for a TDS nobody opened yet');
  ok(!at({}).holds, 'an order from before the question was asked does not');
  ok(!at({ design_ready: 'yes' }).holds && at({ design_ready: 'yes' }).settled, 'a drawing that was ready counts both parts');
  ok(!at({ design_ready: 'no', tds_state: 'passed' }).holds, 'and a passed sheet opens the drawing');
  ok(!at({ design_ready: 'no', apr: { apr: { state: 'changes' } } }).holds, 'a drawing sent back for changes may be signed again');
  ok(at({ a: { des: '2026-11-20' } }).settled, 'Design done is 2 / 2, never 1 / 2');
}

console.log('\na designer on the step is the TDS being made');
{
  const team = { des: { sub: 'u2', name: 'Amol Sonar', all: [{ sub: 'u2', name: 'Amol Sonar' }] } };
  const on = render({ toMake: true, asg: team });
  ok(/being made by the designer/.test(on.desParts) && on.desPartsBtns.includes('tds-submit') && !on.desPartsBtns.includes('tds-start'),
    'nobody has to start it: Mark Done hands it to Sales', on.desParts);
  ok(/Waiting for TDS & BOM/.test(on.desParts), 'and the drawing says it waits, not In Progress', on.desParts);
  ok(/Amol Sonar/.test(on.tdsCard), 'the card names him');
  const none = render({ toMake: true });
  ok(/Not started/.test(none.desParts), 'with nobody on it, it has not started');
  const passed = render({ toMake: true, tds: 'passed', asg: team });
  ok(!/Waiting for TDS/.test(passed.desParts) && /Passed\s*Marked Done/.test(passed.desParts),
    'a passed sheet reads Marked Done and the drawing is on its turn', passed.desParts);
  ok(passed.desPartsBtns.filter((x) => x === 'stage-set').length === 1, 'and only MF Design carries the Mark Done of the drawing', passed.desPartsBtns.join(','));
}

{
  const back = render({ toMake: true, tds: 'passed', apr: { apr: { state: 'changes', note: 'purlin spacing', rev: 2 } } });
  ok(/MF Design\s*Changes needed\s*Revision 2/.test(back.desParts), 'a drawing the TL sent back says so, with its round', back.desParts);
}

console.log('\nthe button is green only when it reads Marked Done or Approved');
{
  const rows = window.eval(`(() => {
    const kept = [cap, S.d.me]; const out = [];
    const asg = { sub: 'u2', name: 'Amol', all: [{ sub: 'u2', name: 'Amol' }] };
    const base = (x) => ({ id: 'G', status: 'open', a: { sal: 'x' }, asg: { des: asg, apr: asg }, verif: {}, apr: {}, hold: {}, live: { countdown: {}, plan: {} }, design_ready: 'no', ...x });
    const cases = [base({ asg: {} }), base({}), base({ tds_state: 'sales' }), base({ tds_state: 'changes', tds_revision: 2 }), base({ tds_state: 'passed' }),
      base({ tds_state: 'passed', a: { sal: 'x', des: 'x' } }), base({ tds_state: 'passed', a: { sal: 'x', des: 'x', apr: 'x' }, apr: { apr: { state: 'approved' } } })];
    for (const designer of [false, true]) {
      if (designer) { S.d.me = { sub: 'u2', role: 'editor' }; cap = (k) => k === 'des' || k === 'das'; }
      cases.forEach((o, n) => S.d.meta.stages.forEach((m) => {
        const d = document.createElement('div'); d.innerHTML = stageRowHtml(o, m, {});
        d.querySelectorAll('.act-btn').forEach((b) => out.push({ n, designer, key: m.key, text: b.textContent.trim(), green: b.classList.contains('ok') && !b.classList.contains('blocked') }));
      }));
    }
    [cap, S.d.me] = kept; return out;
  })()`);
  const wrong = rows.filter((x) => x.green !== /^(Marked Done|Approved)$/.test(x.text));
  ok(rows.length > 40 && !wrong.length, 'on every row, for the owner and for the designer', JSON.stringify(wrong.slice(0, 4)));
  const sent = rows.filter((x) => x.designer && x.n === 2 && x.key === 'des');
  ok(sent[0].text === 'Marked Done' && sent[1].text === 'Mark Done', 'a designer who handed the TDS over sees it Marked Done, the drawing still to do', JSON.stringify(sent));
}

console.log('\na TL who gives a drawing away does not stay on it');
{
  const ticks = (meOn, target, apr = true) => window.eval(`(() => {
    const kept = [cap, toast, queueAssignSave, paintPick, S.d];
    cap = (k) => k === 'apr' ? ${apr} : true; toast = () => {}; queueAssignSave = () => {}; paintPick = () => {};
    S.d = { ...S.d, me: { sub: 'tl' } };
    try {
      const pick = document.createElement('div'); pick.className = 'pick';
      pick.innerHTML = ['tl', 'u2'].map((x) => '<button class="pick-opt" data-stage="des" data-sub="' + x + '" aria-selected="' + (x === 'tl' && ${meOn}) + '"></button>').join('');
      ACTIONS['assign-toggle'](pick.querySelector('[data-sub="${target}"]'));
      return [...pick.querySelectorAll('[aria-selected="true"]')].map((x) => x.dataset.sub).join(',');
    } finally { [cap, toast, queueAssignSave, paintPick, S.d] = kept; }
  })()`);
  ok(ticks(true, 'u2') === 'u2', 'his name comes off with the tick', ticks(true, 'u2'));
  ok(ticks(false, 'tl') === 'tl', 'ticking himself still puts him on');
  ok(ticks(true, 'u2', false) === 'tl,u2', 'a designer adding a colleague still shares the step', ticks(true, 'u2', false));
}

console.log('\nthe badge over the stages agrees with the due date');
{
  const badge = (order) => window.eval(`stageBadgeHtml(Object.assign({ id: 'T-1', status: 'open', a: {}, live: {} }, ${JSON.stringify(order)}))`)
    .replace(/<[^>]+>/g, '').trim();
  const cases = [
    [{ live: { rag: 'GREEN' } }, 'On schedule'],
    [{ live: { rag: 'AMBER' } }, 'At risk - little time to spare'],
    [{ live: { rag: 'RED', daysOverdue: 0 } }, 'Will miss due date'],
    [{ live: { rag: 'RED', daysOverdue: 4, stage: 'Design' } }, '4 day(s) overdue at Design'],
    [{ live: { rag: 'NOT PLANNED' } }, 'Not planned yet'],
    [{ live: { rag: 'RED', held: true } }, 'Paused - nothing is counting'],
    [{ due_date: '2026-11-25', a: { dsp: '2026-12-20' }, live: { rag: 'CLOSED' } }, 'Completed 25 day(s) late'],
    [{ due_date: '2026-11-25', a: { dsp: '2026-11-25' }, live: { rag: 'CLOSED' } }, 'Completed on time'],
    [{ status: 'closed', live: { rag: 'RED', daysOverdue: 9 } }, 'Completed'],
    [{ status: 'cancelled', live: { rag: 'GREEN' } }, 'Cancelled'],
  ];
  for (const [order, want] of cases) { const got = badge(order); ok(got === want, want, got); }
  const bar = window.eval(`(() => { const kept = S.d; S.d = { meta: { stages: ['sal','des','apr','mat','ps','pf','qc','dsp'].map((key) => ({ key })) } };
    try { return orderProgressHtml({ a: { sal: 'x', des: 'x', apr: 'x', mat: 'x', ps: 'x' } }); } finally { S.d = kept; } })()`);
  ok(/5 of 8 done/.test(bar) && /63%/.test(bar), 'and the drawer says how far the order has got', bar);
}

console.log('\na late change waits on Production, and Production answers it');
{
  const pending = render({
    late: {
      state: 'pending', stage: 'apr', note: 'customer wants a cable gutter',
      by: 'u2', by_name: 'Amol Sonar', at: '2026-11-20T10:00:00.000Z',
    },
  });
  ok(pending.lateText !== null, 'the banner draws');
  ok(/waiting on Production/.test(pending.lateText), 'and says who answers it');
  ok(/cable gutter/.test(pending.lateText), 'with the change that was asked for');
  ok(pending.lateBtns.join(',') === 'accept,reject',
    'with the two answers - pause, or continue', pending.lateBtns.join(','));

  const decided = render({
    late: {
      state: 'decided', stage: 'apr', note: 'customer wants a cable gutter',
      by: 'u2', by_name: 'Amol Sonar', at: '2026-11-20T10:00:00.000Z',
      decision: 'accept', decision_note: 'stopping the batch for the gutter',
      decided_by: 'u4', decided_by_name: 'Vikas', decided_at: '2026-11-20T11:00:00.000Z',
    },
  });
  ok(decided.lateText !== null && /pauses for the change/.test(decided.lateText),
    'a decided one reads as the answer', decided.lateText);
  ok(/stopping the batch for the gutter/.test(decided.lateText), 'with the note Production wrote');
  ok(decided.lateBtns.length === 0, 'and no buttons left to press', String(decided.lateBtns));
}

console.log('\nneed-changes asks the days, and the days go with the note');
{
  render({ tds: 'sales' });
  window.eval(`ACTIONS['tds-changes']({ dataset: { id: 'A-1' } })`);
  const host = window.document.querySelector('#modal');
  ok(host.classList.contains('open'), 'the dialog opens');
  const form = host.querySelector('#modalForm');
  const note = form && form.querySelector('[name="note"]');
  const days = form && form.querySelector('[name="days"]');
  ok(!!note && !!days, 'with a box for the note and a field for the days');
  ok(days && days.min === '0' && days.max === '60', 'the days are bounded 0 to 60', days && `${days.min}-${days.max}`);
  note.value = '6 purlins in the drawing, 7 in the quote - fix the BOM';
  days.value = '3';
  calls.length = 0;
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  const post = calls.find((c) => c.method === 'POST' && c.path.includes('/tds/changes'));
  ok(!!post, 'the dialog posts to the phase', JSON.stringify(calls.map((c) => c.method + ' ' + c.path)));
  ok(post && post.body && post.body.days === 3 && /purlins/.test(post.body.note || ''),
    'carrying the note and the number of days', post && JSON.stringify(post.body));
  ok(!host.classList.contains('open'), 'and the dialog is gone once the answer is in');
}

console.log('\nstart names the designer who carries both parts');
{
  render({});
  window.eval(`ACTIONS['tds-start']({ dataset: { id: 'A-1' } })`);
  const host = window.document.querySelector('#modal');
  ok(host.classList.contains('open'), 'the start dialog opens');
  const form = host.querySelector('#modalForm');
  const pick = form && form.querySelector('[name="sub"]');
  ok(!!pick, 'with the picker for a designer');
  const names = pick ? [...pick.options].map((o) => o.textContent) : [];
  ok(names.join(',') === 'Amol Sonar,Neha Kulkarni',
    'offering the Design floor, not the whole book', names.join(','));
  pick.value = 'u3';
  calls.length = 0;
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  const post = calls.find((c) => c.method === 'POST' && c.path.includes('/tds/start'));
  ok(!!post && post.body && post.body.sub === 'u3', 'the choice is what gets posted',
    post && JSON.stringify(post.body));
}

console.log('\nand it is styled');
{
  ok(css.includes('.tds-actions'), '.tds-actions has a rule');
  ok(css.includes('.tds-history'), '.tds-history has a rule');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
