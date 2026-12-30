/* ── the work that leaves the gate ──────────────────────────────
 *
 * Galvanising and powder coating happen in somebody else's shed. The shop's
 * question is never "what is the status" - it is "how much of my steel is out,
 * and how much came back". So the block leads with three weights and the money
 * follows them, rather than a status field with the numbers buried behind it.
 *
 * Mirrors `src/outside.ts`, for the same reason `payState` mirrors `payPlan`:
 * the figure must move as the person types a weighment, and a round trip to
 * multiply two numbers is not a feature.
 */

const OUTSIDE_BASES = [
  { key: 'kg', label: 'By kg', unit: 'kg', note: 'The galvaniser weighs the steel going through the bath.' },
  { key: 'kwp', label: 'By kWp', unit: 'kWp', note: 'Charged against the array, not the steel.' },
  { key: 'nos', label: 'By piece', unit: 'Nos', note: 'Per part. Reads naturally for machining.' },
];

const OUTSIDE_STATES = {
  draft: { label: 'Being written', tone: 'mute' },
  out: { label: 'Out with the vendor', tone: 'warn' },
  back: { label: 'Back', tone: 'ok' },
  billed: { label: 'Billed', tone: 'info' },
  closed: { label: 'Closed', tone: 'mute' },
};

const oNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const oRound = (n, p = 2) => Math.round((Number(n) || 0) * (10 ** p)) / (10 ** p);
const oUnitOf = (basis) => (OUTSIDE_BASES.find((b) => b.key === basis) || OUTSIDE_BASES[0]).unit;

/** What this job is charging for, mirroring `outsideQty`. */
function oQty(job) {
  if (job.basis === 'nos') {
    if (oNum(job.back_nos) > 0) return oRound(oNum(job.back_nos), 3);
    if (oNum(job.sent_nos) > 0) return oRound(oNum(job.sent_nos), 3);
    return null;
  }
  if (job.basis === 'kwp') return oNum(job.kwp) > 0 ? oRound(oNum(job.kwp), 3) : null;
  if (oNum(job.back_kg) > 0) return oRound(oNum(job.back_kg), 3);
  if (oNum(job.sent_kg) > 0) return oRound(oNum(job.sent_kg), 3);
  return null;
}

function oQtyLabel(job) {
  if (job.basis === 'nos') {
    if (oNum(job.back_nos) > 0) return 'pieces back';
    if (oNum(job.sent_nos) > 0) return 'pieces sent';
    return 'pieces not counted';
  }
  if (job.basis === 'kwp') return oNum(job.kwp) > 0 ? 'capacity' : 'capacity not set';
  if (oNum(job.back_kg) > 0) return 'weight back';
  if (oNum(job.sent_kg) > 0) return 'weight sent';
  return 'not weighed';
}

/** The vendor's bill, mirroring `outsideCost`. No overhead: this is money out. */
function oCost(job) {
  const rate = oNum(job.rate);
  const gstPct = job.gst_pct === null || job.gst_pct === undefined || job.gst_pct === ''
    ? 18 : Math.min(100, Math.max(0, Number(job.gst_pct) || 0));
  const qty = oQty(job);
  const priced = qty !== null && rate > 0;
  const basic = priced ? oRound(rate * qty) : 0;
  const gst = oRound((basic * gstPct) / 100);
  return { rate, qty, basic, gstPct, gst, total: oRound(basic + gst), priced };
}

/** The missing weight, mirroring `outsideShrink`. */
function oShrink(job) {
  const sent = oNum(job.sent_kg);
  const back = oNum(job.back_kg);
  if (sent <= 0 || back <= 0) return { lostKg: null, lostPct: null, verdict: '', tone: 'none' };
  const lostKg = oRound(sent - back, 3);
  const lostPct = oRound((lostKg / sent) * 100);
  if (lostKg < 0) {
    return { lostKg, lostPct, tone: 'heavy',
      verdict: `${oRound(Math.abs(lostKg), 3)} kg came back heavier. Zinc, or the scale drifted.` };
  }
  if (lostPct <= 1) return { lostKg, lostPct, tone: 'ok', verdict: `${lostKg} kg stayed behind. Normal for a bath.` };
  if (lostPct <= 3) return { lostKg, lostPct, tone: 'watch', verdict: `${lostKg} kg gone, ${lostPct}%. Worth a word.` };
  if (lostPct <= 5) return { lostKg, lostPct, tone: 'bad', verdict: `${lostPct}% gone. Ask before paying.` };
  return { lostKg, lostPct, tone: 'bad', verdict: `${lostPct}% did not come back. Hold the bill.` };
}

/** Where the job is, mirroring `outsideState`: the numbers win over the button. */
function oState(job) {
  const sent = oNum(job.sent_kg) > 0 || oNum(job.sent_nos) > 0;
  const back = oNum(job.back_kg) > 0 || oNum(job.back_nos) > 0;
  if (!sent && !back) return 'draft';
  if (sent && !back) return 'out';
  if (back && !String(job.bill_no || '').trim()) return 'back';
  if (String(job.status || '') === 'closed') return 'closed';
  return 'billed';
}

function oNext(state) {
  return {
    draft: { key: 'out', label: 'Send out' },
    out: { key: 'back', label: 'It came back' },
    back: { key: 'billed', label: 'Enter the bill' },
    billed: { key: 'closed', label: 'Mark paid' },
  }[state] || null;
}

function oChip(state) {
  const meta = OUTSIDE_STATES[state] || OUTSIDE_STATES.draft;
  return `<span class="jw-chip ${meta.tone}">${esc(meta.label)}</span>`;
}

/** The jobs on this order, from the block's own cache. */
function oJobsOf(orderId) {
  const all = (S.outside && S.outside.rows) || [];
  return all.filter((j) => String(j.order_id) === String(orderId));
}

/**
 * The outside-process block on the order.
 *
 * Three weighments and a rate, in that order, because that is the order the
 * facts arrive in: steel goes out, steel comes back, the bill follows. The loss
 * sits between the first two rather than at the end, so it cannot be read as a
 * footnote to the money.
 */
function outsideHtml(orderId) {
  const jobs = oJobsOf(orderId);
  const st = S.outside || {};
  if (!st.loaded && !st.loading) {
    // Kicked off here, answered into this block's own host. It does not repaint
    // the drawer, so calling it from inside the markup is safe.
    loadOutside(orderId);
    return '<p class="hint" style="padding:10px 0">Reading the job work…</p>';
  }
  if (st.loading && !jobs.length) return '<p class="hint" style="padding:10px 0">Reading the job work…</p>';
  if (st.error) return `<p class="hint" style="padding:10px 0">${esc(st.error)}</p>`;

  if (!jobs.length) {
    return `<div class="jw-empty">
      <p>Nothing has gone out for processing on this order.</p>
      <p class="hint">Galvanising, powder coating, machining - anything done in somebody else's shed goes out on a challan and comes back weighed.</p>
    </div>`;
  }

  // The order's steel, so the ledger can say how much of it is away.
  const o = (S.d.orders || []).find((x) => String(x.id) === String(orderId));
  const bomLines = ((S.d.bom && S.d.bom.orders && S.d.bom.orders[orderId]) || []);
  const orderKg = bomLines.reduce((n, l) => n + (Number(l.weight) || 0), 0) * 1 || 0;

  const sentKg = jobs.reduce((n, j) => n + oNum(j.sent_kg), 0);
  const backKg = jobs.reduce((n, j) => n + oNum(j.back_kg), 0);
  const away = jobs.filter((j) => oState(j) === 'out');
  // Only jobs that have actually been priced contribute. An unweighed job added
  // in as a zero turns "not weighed yet" into "no charge", and the bar is the one
  // place a reader looks for what this order has cost.
  const pricedJobs = jobs.filter((j) => oCost(j).priced);
  const money = pricedJobs.reduce((n, j) => n + oCost(j).total, 0);
  const unpriced = jobs.length - pricedJobs.length;
  const outKg = Math.max(0, oRound(sentKg - backKg, 3));
  const over = orderKg > 0 && sentKg > orderKg * 1.01;

  const rows = jobs.map((j) => {
    const state = oState(j);
    const cost = oCost(j);
    const shrink = oShrink(j);
    const next = oNext(state);
    return `<div class="jw-row" data-jw="${esc(j.id)}">
      <div class="jw-main">
        <div class="jw-line1">
          <b class="mono">${esc(j.no)}</b>
          ${oChip(state)}
          <span class="jw-proc">${esc(j.process)}</span>
          <span class="jw-vendor">${esc(j.vendor)}</span>
        </div>
        <div class="jw-weigh">
          <span><i>sent</i> <b>${j.sent_kg === null ? 'not weighed' : n1(j.sent_kg) + ' kg'}</b></span>
          <span class="jw-arrow">→</span>
          <span><i>back</i> <b>${j.back_kg === null ? 'not yet' : n1(j.back_kg) + ' kg'}</b></span>
          ${shrink.tone !== 'none' ? `<span class="jw-shrink ${shrink.tone}" title="${esc(shrink.verdict)}">${shrink.lostKg > 0 ? `${oRound(shrink.lostPct, 2)}% short` : 'heavier'}</span>` : ''}
          ${j.challan_no ? `<span class="jw-chal mono">${esc(j.challan_no)}</span>` : ''}
        </div>
        ${shrink.tone === 'bad' || shrink.tone === 'heavy' ? `<div class="jw-verdict ${shrink.tone}">${esc(shrink.verdict)}</div>` : ''}
      </div>
      <div class="jw-money">
        ${cost.priced
          ? `<b>${inr(cost.total)}</b><small>${oRound(cost.qty, 3)} ${esc(oUnitOf(j.basis))} × ${inr(cost.rate)}${cost.gstPct ? ` + ${oRound(cost.gstPct, 1)}% GST` : ''}</small>`
          : `<span class="hint">${esc(oQtyLabel(j))}</span>`}
      </div>
      <div class="jw-act">
        ${next ? `<button class="btn ghost small" data-act="jw-next" data-id="${esc(j.id)}" data-s="${next.key}">${esc(next.label)}</button>` : ''}
        <button class="btn ghost small" data-act="jw-edit" data-id="${esc(j.id)}">Edit</button>
      </div>
    </div>`;
  }).join('');

  return `
    <div class="jw-bar">
      <div class="jw-stat"><i>out at vendors</i><b>${n1(outKg)} kg</b></div>
      <div class="jw-stat"><i>returned</i><b>${n1(backKg)} kg</b></div>
      <div class="jw-stat"><i>vendor cost</i><b>${pricedJobs.length ? inr(money) : 'not billed yet'}</b></div>
      ${unpriced ? `<div class="jw-stat"><i>not priced</i><b>${unpriced}</b></div>` : ''}
      ${away.length ? `<div class="jw-stat warn"><i>away</i><b>${away.length}</b></div>` : ''}
    </div>
    ${over ? `<p class="jw-warn">${icon('warn')} More steel has gone out for processing (${n1(sentKg)} kg) than the order's sheet weighs (${n1(orderKg)} kg). One of the two is wrong.</p>` : ''}
    <div class="jw-list">${rows}</div>`;
}

/**
 * Read the jobs for this order, once per open.
 *
 * Repaints the block's own host rather than calling `render()`, for the same
 * reason the notes and files blocks do: this is reached from inside the drawer's
 * markup, and a global repaint from there is the app asking itself to start over
 * while it is still mid-paint. It also means the answer cannot land on whichever
 * screen happens to be showing if the drawer was closed while the request was
 * out.
 */
async function loadOutside(orderId, force) {
  if (!S.outside) S.outside = { rows: [], loaded: false, loading: false, error: '', asking: false };
  if (!force && S.outside.loaded && S.outside.orderId === orderId) return;
  // Already in flight: one request, not one per repaint.
  if (S.outside.asking && S.outside.orderId === orderId) return;
  S.outside = { ...S.outside, orderId, loading: true, error: '', asking: true };
  try {
    const res = await api(`/api/outside?order=${encodeURIComponent(orderId || '')}`);
    if (S.outside.orderId !== orderId) return;
    S.outside = { rows: res.jobs || [], loaded: true, loading: false, error: '', orderId, asking: false };
  } catch (e) {
    if (S.outside.orderId !== orderId) return;
    S.outside = { rows: [], loaded: true, loading: false, error: e.message, orderId, asking: false };
  }
  const host = document.querySelector(`[data-jw-body="${orderId}"]`);
  if (host) {
    host.__html = null;
    host.innerHTML = outsideHtml(orderId);
  }
}

/**
 * The form for one job.
 *
 * The basis decides which two boxes are shown, because asking a galvaniser for
 * pieces and a machinist for kilograms is how a form becomes a guess. The rate
 * label follows the basis, so it says "per kg" when it is per kg.
 */
function outsideFormHtml(job) {
  const j = job || { basis: 'kg', rate: '', gst_pct: 18, status: 'draft' };
  const basis = j.basis || 'kg';
  const unit = oUnitOf(basis);
  const weigh = basis === 'nos'
    ? `<label>Pieces sent<input data-jwf="sent_nos" type="number" step="1" min="0" value="${j.sent_nos ?? ''}" /></label>
       <label>Pieces back<input data-jwf="back_nos" type="number" step="1" min="0" value="${j.back_nos ?? ''}" /></label>
       <label>Installed kWp<input data-jwf="kwp" type="number" step="0.01" min="0" value="${j.kwp ?? ''}" disabled /></label>`
    : basis === 'kwp'
      ? `<label>Pieces sent<input data-jwf="sent_nos" type="number" step="1" min="0" value="${j.sent_nos ?? ''}" /></label>
         <label>Pieces back<input data-jwf="back_nos" type="number" step="1" min="0" value="${j.back_nos ?? ''}" /></label>
         <label>Installed kWp<input data-jwf="kwp" type="number" step="0.01" min="0" value="${j.kwp ?? ''}" disabled /></label>`
      : `<label>Weight sent (kg)<input data-jwf="sent_kg" type="number" step="0.001" min="0" value="${j.sent_kg ?? ''}" /></label>
         <label>Weight back (kg)<input data-jwf="back_kg" type="number" step="0.001" min="0" value="${j.back_kg ?? ''}" /></label>
         <label>Installed kWp<input data-jwf="kwp" type="number" step="0.01" min="0" value="${j.kwp ?? ''}" disabled /></label>`;

  return `
    <div class="jw-form">
      <label>Order<input data-jwf="order_id" value="${esc(j.order_id || '')}" ${job ? 'disabled' : ''} /></label>
      <label>Vendor<input data-jwf="vendor" value="${esc(j.vendor || '')}" placeholder="Who is doing it" /></label>
      <label>Process<input data-jwf="process" value="${esc(j.process || '')}" placeholder="Galvanising, powder coating…" /></label>
      <label>Priced by
        <select data-jwf="basis">
          ${OUTSIDE_BASES.map((b) => `<option value="${b.key}" ${b.key === basis ? 'selected' : ''}>${esc(b.label)}</option>`).join('')}
        </select>
      </label>
      <label>Rate <span class="jw-unit" data-jw-unit>per ${esc(unit)}</span>
        <input data-jwf="rate" type="number" step="0.01" min="0" value="${j.rate ?? ''}" /></label>
      <label>GST %<input data-jwf="gst_pct" type="number" step="0.5" min="0" max="100" value="${j.gst_pct ?? 18}" /></label>
      ${weigh}
      <label>Challan no<input data-jwf="challan_no" value="${esc(j.challan_no || '')}" /></label>
      <label>Sent on<input data-jwf="sent_on" type="date" value="${esc(j.sent_on || '')}" /></label>
      <label>Back on<input data-jwf="back_on" type="date" value="${esc(j.back_on || '')}" /></label>
      <label>Vendor bill no<input data-jwf="bill_no" value="${esc(j.bill_no || '')}" /></label>
      <label>Bill amount<input data-jwf="bill_amount" type="number" step="0.01" min="0" value="${j.bill_amount ?? ''}" /></label>
      <label class="jw-wide">Notes<input data-jwf="notes" value="${esc(j.notes || '')}" /></label>
    </div>`;
}

/** Read the form back, without guessing at blanks. */
function readOutsideForm(root) {
  const get = (k) => {
    const el = root.querySelector(`[data-jwf="${k}"]`);
    return el && !el.disabled ? el.value : undefined;
  };
  const num = (k) => {
    const v = get(k);
    if (v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    order_id: get('order_id'),
    vendor: get('vendor'),
    process: get('process'),
    basis: get('basis'),
    rate: num('rate'),
    gst_pct: num('gst_pct'),
    sent_kg: num('sent_kg'),
    back_kg: num('back_kg'),
    sent_nos: num('sent_nos'),
    back_nos: num('back_nos'),
    kwp: num('kwp'),
    challan_no: get('challan_no'),
    sent_on: get('sent_on'),
    back_on: get('back_on'),
    bill_no: get('bill_no'),
    bill_amount: num('bill_amount'),
    notes: get('notes'),
  };
}

/* ── what the lorry is carrying ─────────────────────────────────
 *
 * The manifest is edited where the lorry is: one row per part, add a row, take a
 * row off, and the footer counts the pieces the way the challan does.
 */
function shipLinesOf(dispatchId) {
  return ((S.d.ship && S.d.ship.lines && S.d.ship.lines[dispatchId]) || [])
    .concat(S.ship.dispatchId === dispatchId ? S.ship.lines : []);
}

/**
 * Edit what a lorry is carrying.
 *
 * A table rather than a form: a lorry holds five to twenty rows, and a form per
 * row is how a feature like this stops being used. Rows can be added, removed and
 * the footer counts the pieces the way the challan's own footer does.
 */
function shipEditModal(dispatchId) {
  const d = (S.d.dispatches || []).find((x) => x.id === dispatchId) || {};
  const start = shipLinesOf(dispatchId).map((l) => ({ ...l }));
  const rows = start.length ? start : [{ component: '', section: '', length_m: null, qty: 1, unit: 'Nos' }];
  // A lorry is almost always one finish - everything on it went through the same
  // bath. New rows inherit it so twelve parts do not mean twelve selections.
  shipFinish = (start.find((l) => l.finish) || {}).finish || '';
  shipRows = rows;
  modal({
    title: `What is on ${dispatchId}?`,
    sub: 'One row per part, the way the challan writes it. The total is what the customer counts at the gate.',
    wide: true,
    body: `<div class="ship-edit" data-ship-edit>
      ${shipEditRowsHtml()}
    </div>
    <div class="inline" style="margin-top:10px">
      <button type="button" class="btn ghost small" data-act="ship-add">+ Add a row</button>
      <button type="button" class="btn ghost small" data-act="ship-from-bom" data-id="${esc(dispatchId)}"
        title="Start from the order's sheet, with what is still to go">Fill from the BOM balance</button>
      <span class="hint" data-ship-total>${shipEditTotal()}</span>
    </div>`,
    submit: 'Save the pieces',
    submitClass: 'primary',
    onSubmit: async () => {
      const lines = readShipRows();
      await apiWithDelta(`/api/dispatches/${encodeURIComponent(dispatchId)}/lines`, 'PUT', { lines })
        .then((res) => {
          S.ship = { dispatchId: null, lines: [], loading: false, saving: false };
          toast(`${lines.length} line${lines.length === 1 ? '' : 's'} on the lorry`, 'ok', 'Packing list');
          return res;
        });
    },
  });
}

let shipRows = [];
/** The finish a newly added row starts with, taken from what is already on the lorry. */
let shipFinish = '';

/**
 * The finishes the shop actually sends steel out in.
 *
 * Free text would be more flexible and less useful: "HDG", "hdg" and "Hot dip"
 * are three keys for one thing, and the challan is read by a customer who
 * compares it against what arrived. A short fixed list with a blank for the
 * uncoated case, and a finish that is not on it is written in the remark.
 */
const SHIP_FINISHES = ['HDG', 'Powder', 'Mild steel', 'Painted'];

/**
 * One row per part, with everything the challan prints.
 *
 * `part_code`, `finish` and `remark` were missing from this form for a season
 * while the table, the API and the printed challan all carried them - so a yard
 * that put "SB-4471, Powder" on a paper slip could not put it on the sheet the
 * customer signs. The columns were already there; only the boxes were not.
 *
 * Six inputs on one line is a table, not a form: this is read left to right the
 * way the challan reads, and a part is added by pressing + and typing.
 */
function shipEditRowsHtml() {
  return `<div class="se-head">
    <span>Part code</span><span>Part</span><span>Section</span>
    <span class="num">L (m)</span><span class="num">Qty</span><span>Unit</span>
    <span>Finish</span><span>Remark</span><span></span></div>
  ${shipRows.map((r, i) => {
    const finish = String(r.finish || '');
    // A stored finish that is not on the list still has to survive an edit, so it
    // is offered as its own option rather than silently dropped on save.
    const extra = finish && !SHIP_FINISHES.includes(finish);
    return `<div class="se-row" data-row="${i}">
    <input data-se="part_code" value="${esc(r.part_code || '')}" placeholder="2PX3-01" aria-label="Part code" class="mono" />
    <input data-se="component" value="${esc(r.component || '')}" placeholder="Column 100x50x15" aria-label="Part" />
    <input data-se="section" value="${esc(r.section || '')}" placeholder="CLS 100X50X15" aria-label="Section" />
    <input data-se="length_m" value="${r.length_m ?? ''}" type="number" step="0.001" placeholder="1.600" aria-label="Length in metres" />
    <input data-se="qty" value="${r.qty ?? 0}" type="number" step="1" min="0" aria-label="Quantity" />
    <select data-se="unit" aria-label="Unit">
      ${['Nos', 'Mtr', 'Kg', 'Set'].map((u) => `<option value="${u}"${(r.unit || 'Nos') === u ? ' selected' : ''}>${u}</option>`).join('')}
    </select>
    <select data-se="finish" aria-label="Finish">
      <option value=""${finish ? '' : ' selected'}>-</option>
      ${SHIP_FINISHES.map((f) => `<option value="${esc(f)}"${finish === f ? ' selected' : ''}>${esc(f)}</option>`).join('')}
      ${extra ? `<option value="${esc(finish)}" selected>${esc(finish)}</option>` : ''}
    </select>
    <input data-se="remark" value="${esc(r.remark || '')}" placeholder="site B, fragile" aria-label="Remark" />
    <button type="button" class="icon-btn" data-act="ship-del" data-row="${i}" title="Remove this row">×</button>
  </div>`;
  }).join('')}`;
}

function readShipRows() {
  const host = document.querySelector('[data-ship-edit]');
  if (!host) return [];
  return [...host.querySelectorAll('.se-row')].map((row) => {
    const get = (k) => row.querySelector(`[data-se="${k}"]`)?.value || '';
    return {
      part_code: get('part_code').trim() || null,
      component: get('component').trim(),
      section: get('section').trim() || null,
      finish: get('finish').trim() || null,
      length_m: get('length_m') ? Number(get('length_m')) : null,
      qty: Number(get('qty')) || 0,
      unit: get('unit') || 'Nos',
      remark: get('remark').trim() || null,
    };
  }).filter((r) => r.component);
}

function shipEditTotal() {
  const rows = readShipRows();
  const pieces = rows.filter((r) => (r.unit || 'Nos') === 'Nos').reduce((n, r) => n + r.qty, 0);
  return `${rows.length} row${rows.length === 1 ? '' : 's'} · ${pieces} Nos`;
}

/**
 * The signature.
 *
 * Three fields, because that is what a POD is: a number, a name, a date. The date
 * defaults to today when a name is given, because the person typing it is holding
 * the paper and today is nearly always right.
 */
function podModal(dispatchId) {
  const d = (S.d.dispatches || []).find((x) => x.id === dispatchId) || {};
  const today = (S.d && S.d.today) || '';
  modal({
    title: 'Proof of delivery',
    sub: 'What the customer signed. This is what makes the load delivered rather than in transit.',
    body: `<div class="pod-form">
      <label class="field"><span>Signed by</span>
        <input data-pod="by" value="${esc(d.pod_by || '')}" placeholder="R. Jadhav, site engineer" /></label>
      <label class="field"><span>On</span>
        <input data-pod="date" type="date" value="${esc(d.pod_date || today)}" /></label>
      <label class="field"><span>POD / LR number</span>
        <input data-pod="no" value="${esc(d.pod_no || '')}" placeholder="Optional" /></label>
      ${d.pod_date ? `<button type="button" class="btn ghost small" data-act="pod-clear" data-id="${esc(dispatchId)}">Remove the signature</button>` : ''}
    </div>`,
    submit: 'Record delivery',
    submitClass: 'primary',
    onSubmit: async () => {
      const get = (k) => document.querySelector(`[data-pod="${k}"]`)?.value || '';
      await apiWithDelta(`/api/dispatches/${encodeURIComponent(dispatchId)}/pod`, 'POST', {
        pod_by: get('by').trim(),
        pod_date: get('date'),
        pod_no: get('no').trim(),
      }).then((res) => {
        toast('Delivery recorded', 'ok', 'Proof of delivery');
        return res;
      });
    },
  });
}

/* ── when the money comes in ──────────────────────────────────
 *
 * The order has carried a value since it was priced. This is when that value is
 * payable, and what has actually arrived against it.
 *
 * The arithmetic below is the same arithmetic as src/pay.ts, mirrored for the
 * same reason orderValue() is mirrored from money.ts: the card must move on the
 * press, and a round trip to divide a number by a hundred is not a feature. The
 * Worker's copy is the one that decides an invoice; this one decides a colour.
 */
const PAY_META = [
  { kind: 'advance', label: 'Advance with the order', short: 'Advance', when: 'buys the steel' },
  { kind: 'before_dispatch', label: 'Before dispatch', short: 'Before dispatch', when: 'lets the lorry out' },
  { kind: 'after_delivery', label: 'After delivery', short: 'After delivery', when: 'follows the signature' },
];

/** The terms on this order, read the way the Worker reads them. */
function payTerms(o) {
  const one = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : 0;
  };
  return {
    advance: one(o && o.pay_advance),
    before_dispatch: one(o && o.pay_before_dispatch),
    after_delivery: one(o && o.pay_after_delivery),
  };
}

/** Every payment recorded against this order, from the snapshot. */
function payRowsOf(orderId) {
  return ((S.d.payments && S.d.payments[orderId]) || []);
}

/**
 * The whole picture: agreed, worth, received.
 *
 * Mirrors `payPlan` in src/pay.ts. Amounts are rounded to the paisa, and a
 * milestone agreed at zero keeps a null amount only when the order is unpriced -
 * a zero-per-cent tranche on a priced order is worth nothing, which is a fact.
 */
function payState(o) {
  const terms = payTerms(o);
  const pct = Math.round((terms.advance + terms.before_dispatch + terms.after_delivery) * 100) / 100;
  const v = orderValue(o);
  const basic = v.rate === null ? null : v.basic;
  const gst = v.gst;
  const contract = basic === null ? null
    : Math.round((basic + (gst === null ? 0 : (basic * gst) / 100)) * 100) / 100;
  const rows = payRowsOf(o.id);
  const received = Math.round(rows.reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
  const milestones = PAY_META.map((m) => {
    const share = terms[m.kind] || 0;
    const amount = contract === null ? null : Math.round(((contract * share) / 100) * 100) / 100;
    const got = Math.round(rows.filter((r) => String(r.kind) === m.kind)
      .reduce((n, r) => n + (Number(r.amount) || 0), 0) * 100) / 100;
    let state = 'open';
    if (amount === null) state = 'unknown';
    else if (amount <= 0) state = 'open';
    else if (got >= amount - 0.005) state = 'paid';
    else if (got > 0) state = 'part';
    return { ...m, pct: share, amount, received: got, remaining: amount === null ? null : Math.round((amount - got) * 100) / 100, state };
  });
  const remaining = contract === null ? null : Math.round((contract - received) * 100) / 100;
  let state;
  if (contract === null) state = 'unpriced';
  else if (pct <= 0) state = 'unset';
  else if (Math.abs(pct - 100) >= 0.005) state = 'short';
  else if (received >= contract - 0.005) state = 'paid';
  else if (received > 0) state = 'part';
  else state = 'due';
  return { terms, pct, whole: Math.abs(pct - 100) < 0.005, basic, gst, contract, milestones, received, remaining, state };
}

/** A share as a person writes it: 10, 12.5, never 10.00. */
function pctLabel(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : String(v);
}

/**
 * The next thing to ask for, in one sentence.
 *
 * Three milestones in a table are decoration. The reason to put terms on the
 * order at all is that somebody can look at it and know what to chase - and a
 * milestone the order has not physically reached is not chased yet.
 */
function payChaseOf(o, p) {
  if (!p || p.state === 'unpriced' || p.state === 'unset' || p.state === 'paid') return null;
  const open = p.milestones.filter((m) => (m.state === 'part' || m.state === 'open')
    && m.remaining !== null && m.remaining > 0);
  if (!open.length) return null;
  const dispatched = (o.live && Number(o.live.dispatchedMt) > 0)
    || (S.d.dispatches || []).some((d) => d.order_id === o.id && d.adate);
  const delivered = (S.d.dispatches || []).some((d) => d.order_id === o.id && d.pod_date);
  const pick = open.find((m) => m.state === 'part')
    || open.find((m) => m.kind === 'advance')
    || (dispatched ? open.find((m) => m.kind === 'before_dispatch') : null)
    || (delivered ? open.find((m) => m.kind === 'after_delivery') : null);
  return pick || null;
}

/**
 * Whether the lorry may leave.
 *
 * The advance counts towards the same gate, so a customer who paid 60% up front
 * has nothing left to pay before dispatch. Read as a fact, not a rule: the shop
 * can always send a lorry when a director says so on the phone, so this draws a
 * warning and never a disabled button.
 */
function payGateCleared(p) {
  if (!p || p.state === 'unpriced' || p.state === 'unset') return true;
  const gate = p.milestones.find((m) => m.kind === 'before_dispatch');
  if (!gate || !gate.amount || gate.amount <= 0) return true;
  const advance = p.milestones.find((m) => m.kind === 'advance');
  return (advance?.received || 0) + (gate.received || 0) >= (advance?.amount || 0) + gate.amount - 0.005;
}

/** The chip that says where the money stands, in one word. */
function payChip(p) {
  if (p.state === 'unpriced') return `<span class="pay-chip plain">${icon('rupee')}Not priced</span>`;
  if (p.state === 'unset') return `<span class="pay-chip plain">${icon('rupee')}No terms yet</span>`;
  if (p.state === 'short') return `<span class="pay-chip warn">${icon('warn')}Adds to ${pctLabel(p.pct)}%</span>`;
  if (p.state === 'paid') return `<span class="pay-chip done">${icon('check')}Paid in full</span>`;
  if (p.state === 'part') return `<span class="pay-chip part">${icon('clock')}${inr(p.received)} of ${inr(p.contract)}</span>`;
  return `<span class="pay-chip due">${icon('clock')}${inr(p.contract)} due</span>`;
}

function payTermsButton(o) {
  const p = payState(o);
  if (!cap('order')) return payChip(p);
  const labels = p.pct > 0
    ? `${pctLabel(p.terms.advance)}/${pctLabel(p.terms.before_dispatch)}/${pctLabel(p.terms.after_delivery)}`
    : 'Set terms';
  return `<div class="inline">${payChip(p)}<button class="btn ghost small" data-act="pay-terms" data-id="${esc(o.id)}"
    title="How this customer pays - a share of the contract at each milestone">${icon('pencil')}<span>${esc(labels)}</span></button></div>`;
}

/**
 * The card.
 *
 * One chip, one sentence saying what is next, and then the three tranches. The
 * sentence is the point: a shop reads it and rings somebody. The table is what
 * they check it against.
 */
function payHtml(orderId) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const p = payState(o);
  const can = cap('order');
  const canPrice = canEditOrder(o);

  if (p.state === 'unpriced') {
    return `<div class="pay-empty">
      <span>This order has no rate yet, so there is nothing to invoice against it.</span>
      ${canPrice ? `<button class="btn small ghost" data-act="edit-order" data-id="${esc(orderId)}" style="margin-top:10px">${icon('pencil')} Price the order</button>` : ''}
    </div>`;
  }

  const chase = payChaseOf(o, p);
  const gate = payGateCleared(p);
  const rows = payRowsOf(orderId);
  const bar = p.contract && p.contract > 0
    ? Math.min(100, Math.round((p.received / p.contract) * 100))
    : 0;

  return `
  <div class="pay-top">
    <div class="pay-figs">
      <div><span>Contract</span><b>${inr(p.contract)}</b><small>${inr(p.basic)} + ${p.gst === null ? 'no GST' : pctLabel(p.gst) + '% GST'}</small></div>
      <div><span>Received</span><b>${inr(p.received)}</b><small>${rows.length} payment${rows.length === 1 ? '' : 's'} recorded</small></div>
      <div><span>${p.remaining < 0 ? 'Overpaid by' : 'Outstanding'}</span>
        <b class="${p.remaining < 0 ? 'good' : p.remaining > 0 ? 'owed' : ''}">${inr(Math.abs(p.remaining))}</b>
        <small>${p.remaining < 0 ? 'check the payments below' : 'still to come'}</small></div>
    </div>
    <div class="pay-bar" title="${esc(inr(p.received))} of ${esc(inr(p.contract))}">
      <i style="width:${bar}%"></i>
    </div>
  </div>

  ${chase ? `<div class="pay-chase">
      <span class="pay-chase-ico">${icon('clock')}</span>
      <span><b>${esc(chase.short)}</b> - ${inr(chase.remaining)} ${chase.state === 'part' ? 'still outstanding' : 'due'}${chase.kind === 'before_dispatch' ? ', and it is what holds the lorry' : chase.kind === 'after_delivery' ? ', against the signed POD' : ', before steel is bought'}.</span>
    </div>`
    : p.state === 'paid' ? `<div class="pay-chase done"><span class="pay-chase-ico">${icon('check')}</span><span>Paid in full - nothing left to ask for.</span></div>`
    : ''}

  ${!gate ? `<div class="pay-gate">${icon('warn')}<span>Before-dispatch money is not in yet. The lorry can still go - that is the shop's call - but the card will say so until it lands.</span></div>` : ''}

  <div class="pay-miles">
    ${p.milestones.map((m) => {
      const share = m.amount === null ? '-' : inr(m.amount);
      const canAdd = can && m.amount !== null && m.remaining !== null && m.remaining > 0;
      return `<div class="pay-mile ${m.state}">
        <div class="pm-head"><b>${esc(m.short)}</b><span class="pm-pct">${pctLabel(m.pct)}%</span></div>
        <div class="pm-bar"><i style="width:${m.amount && m.amount > 0 ? Math.min(100, Math.round((m.received / m.amount) * 100)) : 0}%"></i></div>
        <div class="pm-foot">
          <span>${m.received > 0 ? inr(m.received) : 'nothing'} of ${share}</span>
          ${m.state === 'paid' ? `<span class="pm-state done">${icon('check')}paid</span>`
            : m.remaining !== null && m.remaining > 0 ? `<span class="pm-state">${inr(m.remaining)} left</span>` : ''}
        </div>
        ${canAdd ? `<button class="btn ghost small pm-add" data-act="pay-add" data-id="${esc(orderId)}" data-kind="${esc(m.kind)}"
          title="Record money received against this tranche">+ Record</button>` : ''}
      </div>`;
    }).join('')}
  </div>

  ${rows.length ? `<div class="pay-rows">
    <div class="pr-head"><span>Received</span><span>Tranche</span><span>Reference</span><span class="num">Amount</span><span></span></div>
    ${rows.map((r) => `<div class="pr-row">
      <span>${r.paid_on ? fmt(r.paid_on) : '-'}</span>
      <span class="dim">${esc((PAY_META.find((m) => m.kind === r.kind) || {}).short || r.kind)}</span>
      <span class="dim">${esc(r.ref || '-')}</span>
      <span class="num">${inr(r.amount)}</span>
      ${cap('order') ? `<button class="icon-btn" data-act="pay-del" data-id="${esc(orderId)}" data-pay="${esc(r.id)}" title="Remove this payment">×</button>` : '<span></span>'}
    </div>`).join('')}
  </div>` : ''}`;
}

/** The three shares, as three numbers. */
function payTermsModal(orderId) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const t = payTerms(o);
  const any = t.advance + t.before_dispatch + t.after_delivery > 0;
  const start = any ? t : { advance: 10, before_dispatch: 50, after_delivery: 40 };
  const field = (k, label, hint, val) => `<label class="field">
    <span>${label}</span>
    <div class="pct-in"><input data-terms="${k}" type="number" min="0" max="100" step="0.5" value="${val}" /> <i>%</i></div>
    <small class="hint">${hint}</small></label>`;
  modal({
    title: 'How does this customer pay?',
    sub: 'A share of the contract at each milestone. The three have to add up to a hundred - anything else is a term that cannot be invoiced against.',
    body: `<div class="terms-form">
      ${field('advance', 'Advance with the order', 'Buys the steel.', start.advance)}
      ${field('before_dispatch', 'Before dispatch', 'What lets the lorry out of the yard.', start.before_dispatch)}
      ${field('after_delivery', 'After delivery', 'Against the signed POD.', start.after_delivery)}
      <div class="terms-sum" data-terms-sum></div>
      <div class="inline" style="margin-top:2px">
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="10,50,40">10 / 50 / 40</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="30,60,10">30 / 60 / 10</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="50,50,0">50 / 50 / 0</button>
        <button type="button" class="btn ghost small" data-act="pay-preset" data-v="0,0,100">On delivery</button>
      </div>
    </div>`,
    submit: 'Save terms',
    submitClass: 'primary',
    onSubmit: async (_data, form) => {
      const get = (k) => Number((form || document).querySelector(`[data-terms="${k}"]`)?.value) || 0;
      const terms = { advance: get('advance'), before_dispatch: get('before_dispatch'), after_delivery: get('after_delivery') };
      // A term that does not add up is saved anyway - it is the shop's commercial
      // record, and the card reports it as short rather than refusing the write.
      await apiWithDelta(`/api/orders/${encodeURIComponent(orderId)}/pay/terms`, 'PUT', { terms })
        .then((res) => {
          previewPatch(o, { pay_advance: terms.advance, pay_before_dispatch: terms.before_dispatch, pay_after_delivery: terms.after_delivery });
          toast('Terms saved', 'ok', 'Payment');
          return res;
        });
    },
  });
  // The sum follows the typing, so a term that does not add up is seen before it
  // is saved rather than after.
  const paintSum = () => {
    const host = document.querySelector('[data-terms-sum]');
    if (!host) return;
    const get = (k) => Number(document.querySelector(`[data-terms="${k}"]`)?.value) || 0;
    const total = Math.round((get('advance') + get('before_dispatch') + get('after_delivery')) * 100) / 100;
    const whole = Math.abs(total - 100) < 0.005;
    host.className = 'terms-sum' + (whole ? ' ok' : ' off');
    host.innerHTML = whole
      ? `${icon('check')} Adds to <b>100%</b> - a whole contract.`
      : `${icon('warn')} Adds to <b>${pctLabel(total)}%</b>${total > 100 ? ' - more than the contract' : ` - ${pctLabel(100 - total)}% short of it`}.`;
  };
  requestAnimationFrame(paintSum);
  document.addEventListener('input', (e) => {
    if (e.target && e.target.closest && e.target.closest('.terms-form')) paintSum();
  }, { once: true });
}

/** Record one transfer. */
function payAddModal(orderId, kind) {
  const o = (S.d.orders || []).find((x) => x.id === orderId) || {};
  const p = payState(o);
  const m = p.milestones.find((x) => x.kind === kind) || p.milestones[0];
  const today = (S.d && S.d.today) || '';
  modal({
    title: `Money received - ${m.short}`,
    sub: m.remaining !== null && m.remaining > 0
      ? `${inr(m.remaining)} is still outstanding on this tranche.`
      : 'This tranche is settled; anything recorded here is extra.',
    body: `<div class="pod-form">
      <label class="field"><span>Amount received</span>
        <input data-pay-field="amount" type="number" min="0" step="0.01"
          value="${m.remaining !== null && m.remaining > 0 ? m.remaining : ''}" placeholder="0.00" /></label>
      <label class="field"><span>Tranche</span>
        <select data-pay-field="kind">${PAY_META.map((x) =>
          `<option value="${x.kind}"${x.kind === kind ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <label class="field"><span>On</span>
        <input data-pay-field="paid_on" type="date" value="${esc(today)}" /></label>
      <label class="field"><span>Reference</span>
        <input data-pay-field="ref" placeholder="NEFT / UTR / cheque number" /></label>
    </div>`,
    submit: 'Record the payment',
    submitClass: 'primary',
    onSubmit: async () => {
      const get = (k) => document.querySelector(`[data-pay-field="${k}"]`)?.value || '';
      const amount = Number(get('amount')) || 0;
      if (!(amount > 0)) { toast('An amount above zero, please', 'err', 'Payment'); return; }
      await apiWithDelta(`/api/orders/${encodeURIComponent(orderId)}/payments`, 'POST', {
        kind: get('kind'), amount, paid_on: get('paid_on'), ref: get('ref').trim(),
      }).then((res) => {
        toast(`${inr(amount)} recorded`, 'ok', 'Payment');
        return res;
      });
    },
  });
}

/* ══════════════════════════════════════════════════════════════════
   QUOTATIONS - the paper before the order
   ══════════════════════════════════════════════════════════════════
   The workspace began at a confirmed order, so everything upstream of it
   lived in WhatsApp and somebody's head. That works until a customer says
   "we agreed a different rate in March".

   The arithmetic here mirrors src/quote.ts for the same reason the payment
   card mirrors pay.ts: the sheet must total as the person types. The Worker's
   copy is the one that decides an invoice.
*/
const QUOTE_STATES = {
  draft: { label: 'Draft', tone: 'plain' },
  sent: { label: 'Sent', tone: 'part' },
  accepted: { label: 'Accepted', tone: 'done' },
  po_received: { label: 'PO received', tone: 'done' },
  converted: { label: 'Entered as order', tone: 'done' },
  expired: { label: 'Expired', tone: 'warn' },
  lost: { label: 'Lost', tone: 'bad' },
};

/** A quote line's worth, exactly as the engine does it. */
function qLineAmount(l) {
  const qty = Number(l && l.qty);
  const rate = Number(l && l.rate);
  if (!Number.isFinite(qty) || !Number.isFinite(rate) || qty <= 0 || rate <= 0) return 0;
  return Math.round(qty * rate * 100) / 100;
}

/** Overhead before GST, rounded once per step - the same order src/quote.ts uses. */
function qTotals(lines, ohpPct, gstPct) {
  const ohp = Math.min(100, Math.max(0, Number(ohpPct) || 0));
  const gst = gstPct === null || gstPct === undefined || gstPct === ''
    ? 18 : Math.min(50, Math.max(0, Number(gstPct) || 0));
  const basic = Math.round((lines || []).reduce((s, l) => s + qLineAmount(l), 0) * 100) / 100;
  const ohpAmt = Math.round((basic * ohp) / 100 * 100) / 100;
  const taxable = Math.round((basic + ohpAmt) * 100) / 100;
  const gstAmt = Math.round((taxable * gst) / 100 * 100) / 100;
  return { basic, ohpPct: ohp, ohp: ohpAmt, taxable, gstPct: gst, gst: gstAmt, total: Math.round((taxable + gstAmt) * 100) / 100 };
}

/** The date an offer stops being real. Null when it never went out. */
function qExpiry(sentOn, days) {
  const sent = String(sentOn || '').slice(0, 10);
  const n = Number(days);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sent) || !Number.isFinite(n) || n <= 0) return null;
  const at = Date.parse(`${sent}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  return new Date(at + Math.min(365, Math.floor(n)) * 86400000).toISOString().slice(0, 10);
}

/** What this quote is today. Expiry is a fact of the calendar, not a status. */
function qState(q, today) {
  const status = String((q && q.status) || 'draft');
  if (status === 'converted') return 'converted';
  if (['lost', 'accepted', 'po_received', 'draft'].includes(status)) return status;
  const until = qExpiry(q.sent_on, q.valid_days);
  if (until && today && today > until) return 'expired';
  return 'sent';
}

/** The one sentence that says what to do next. */
function qNext(q, today) {
  const state = qState(q, today);
  const until = qExpiry(q.sent_on, q.valid_days);
  const left = until && today ? Math.round((Date.parse(until + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000) : null;
  switch (state) {
    case 'draft': return { text: 'Not sent yet. Nothing here is promised to anybody.', tone: 'neutral' };
    case 'sent':
      if (left === null) return { text: 'Sent with no validity written on it. Add one so it can expire.', tone: 'warn' };
      if (left < 0) return { text: 'Ran out of validity. Reissue before quoting this price again.', tone: 'bad' };
      if (left === 0) return { text: 'Last day of validity. Chase them today.', tone: 'warn' };
      if (left <= 3) return { text: `Valid ${left} more day${left === 1 ? '' : 's'}. Chase them.`, tone: 'warn' };
      return { text: `Valid for ${left} more days. Chase when it gets close.`, tone: 'neutral' };
    case 'expired': return { text: "The offer has lapsed. Reissue at today's rate before it is quoted again.", tone: 'bad' };
    case 'accepted': return { text: 'Accepted. Get the PO number and enter the order from here.', tone: 'good' };
    case 'po_received': return { text: 'PO in hand. Enter the order from here, and check the PO value first.', tone: 'good' };
    case 'converted': return { text: 'Entered as an order. Nothing more to do on this sheet.', tone: 'good' };
    case 'lost': return { text: 'Lost. Kept so the same price is not quoted again by mistake.', tone: 'bad' };
    default: return { text: '', tone: 'neutral' };
  }
}

/** Does the PO answer the quotation? A rupee of rounding is not a disagreement. */
function qPoCheck(q) {
  const poValue = q.po_value === null || q.po_value === undefined || q.po_value === '' ? null : Math.round(Number(q.po_value) * 100) / 100;
  const quoteValue = q.total === null || q.total === undefined ? null : Math.round(Number(q.total) * 100) / 100;
  if (poValue === null || !(poValue > 0)) return { state: 'none', poValue: null, quoteValue, delta: null };
  if (quoteValue === null) return { state: 'ok', poValue, quoteValue: null, delta: null };
  const delta = Math.round((poValue - quoteValue) * 100) / 100;
  return { state: Math.abs(delta) <= 1 ? 'ok' : 'differs', poValue, quoteValue, delta };
}

function qChip(q, today) {
  const state = qState(q, today);
  const meta = QUOTE_STATES[state] || QUOTE_STATES.draft;
  return `<span class="q-chip ${meta.tone}">${esc(meta.label)}</span>`;
}

/** Read the list once. */
async function loadQuotes(force) {
  const Q = S.quotes;
  if (Q.loading || (Q.fresh && !force)) return;
  S.quotes = { ...Q, loading: true, error: '' };
  if (S.view === 'quotes') render();
  try {
    const res = await api('/api/quotes');
    S.quotes = { rows: res.quotes || [], fresh: true, loading: false, failed: false, error: '' };
  } catch (e) {
    S.quotes = { rows: [], fresh: false, loading: false, failed: true, error: e.message };
  }
  if (S.view === 'quotes') render();
}

/** The band across the top: what is live, what is running out, what is in hand. */
function quotesBand(rows, today) {
  const live = rows.filter((q) => qState(q, today) === 'sent');
  const soon = live.filter((q) => {
    const until = qExpiry(q.sent_on, q.valid_days);
    if (!until || !today) return false;
    const left = Math.round((Date.parse(until + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
    return left >= 0 && left <= 3;
  });
  const inHand = rows.filter((q) => ['po_received', 'accepted'].includes(qState(q, today)));
  const openValue = live.concat(inHand).reduce((s, q) => s + (Number(q.total) || 0), 0);
  return `
  <div class="grid cols-4">
    ${kpiTile('Open offers', live.length, 'sent and still valid', 'accent')}
    ${kpiTile('Runs out soon', soon.length, 'three days or less', soon.length ? 'amber' : 'green')}
    ${kpiTile('Waiting on a PO', inHand.length, 'accepted, or PO noted', inHand.length ? 'blue' : 'green')}
    ${kpiTile('On the table', inr(openValue), 'offered, not yet an order', 'blue')}
  </div>`;
}

/** One row. The action it offers is the next thing to do, not a menu. */
function quoteRowHtml(q, today) {
  const state = qState(q, today);
  const next = qNext(q, today);
  const po = qPoCheck(q);
  const can = cap('quote_write');
  const tone = next.tone === 'bad' ? 'bad' : next.tone === 'warn' ? 'warn' : next.tone === 'good' ? 'good' : '';
  return `<div class="q-row ${state}">
    <div class="q-main">
      <div class="q-top">
        <span class="q-no mono">${esc(q.no)}</span>
        ${qChip(q, today)}
        ${po.state === 'differs' ? `<span class="q-chip warn" title="The PO is ${inr(Math.abs(po.delta))} ${po.delta > 0 ? 'more' : 'less'} than the quotation">${icon('warn')}PO differs</span>` : ''}
      </div>
      <div class="q-cust">${esc(q.customer)}${q.project ? `<span class="dim"> · ${esc(q.project)}</span>` : ''}</div>
      <div class="q-meta">
        ${q.mt ? `<span>${n1(q.mt)} MT</span>` : ''}
        ${q.kwp ? `<span>${n1(q.kwp)} kWp</span>` : ''}
        <span>${(q.lines || 0)} line${q.lines === 1 ? '' : 's'}</span>
        ${q.po_no ? `<span>PO ${esc(q.po_no)}</span>` : ''}
      </div>
      <div class="q-next ${tone}">${esc(next.text)}</div>
    </div>
    <div class="q-money">
      <b>${inr(q.total)}</b>
      <small>${q.sent_on ? 'sent ' + fmt(q.sent_on) : 'not sent'}</small>
    </div>
    <div class="q-acts">
      ${state === 'converted'
        ? `<a class="btn ghost small" href="#/orders" title="Order ${esc(q.order_id || '')}">${icon('box')}<span>Order</span></a>`
        : `<button class="btn ghost small" data-act="quote-open" data-id="${esc(q.id)}">${icon('pencil')}<span>${can ? 'Edit' : 'View'}</span></button>`}
      <a class="btn ghost small" href="#/report/quote/${encodeURIComponent(q.id)}" title="The PDF the customer receives">${icon('file')}<span>Sheet</span></a>
      ${can && cap('order') && state !== 'converted' && state !== 'lost'
        ? `<button class="btn ghost small" data-act="quote-enter" data-id="${esc(q.id)}" title="Enter the order from this sheet">${icon('check')}<span>Enter order</span></button>` : ''}
      ${can && state !== 'converted' ? `<button class="icon-btn" data-act="quote-del" data-id="${esc(q.id)}" title="Delete this quotation">×</button>` : ''}
    </div>
  </div>`;
}


