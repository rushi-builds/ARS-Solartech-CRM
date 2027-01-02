// ---------------------------------------------------------------- what the assistant is shown
/**
 * The chat used to send eighty orders, the whole workload, every escalation and
 * forty log lines with every question. On a provider that allows 8,000 tokens a
 * minute that was one refused question after another, and on the others it was
 * simply slow: a model reads everything it is given before it says a word.
 *
 * So the question decides. Counts cover the whole book, so "how many" is always
 * right; the rows are the ones the question is about, then the late ones, for as
 * long as there is room. Every list says how many of how many it is showing.
 */
import { str } from './helpers';

export type ChatFacts = {
  today: string;
  day: string;
  clock: string;
  me: { name?: string | null; role?: string | null; depts?: string[]; can?: string[] };
  kpis: Record<string, unknown>;
  orders: any[];
  people: { sub?: string | null; name?: string | null; dept?: string | null; stages?: string[] }[];
  workload: any[];
  escalations: any[];
  activity: { day: string; time: string; who: string; action: string; what?: string | null; on?: string | null }[];
  fullTrail: boolean;
  /** The Sales & CRM book. `null`: this account may not see it (the assistant says so instead of guessing);
   * `undefined`: the caller did not provide it. */
  leads?: LeadFacts | null;
  /** What each person created, per day, for the last two weeks (from the event log). `own` = this person's actions only. */
  added?: AddedFacts;
};

/** Whole-book enquiry numbers, worked out by the same helpers the Sales page uses, plus compact rows. */
export type LeadFacts = {
  total: number; open: number; won: number; lost: number; winRate: number | null;
  stages: { label: string; n: number }[];
  overdue: number; dueToday: number; noDate: number; hot: number;
  newThisMonth: number; wonThisMonth: number; lostThisMonth: number;
  pipeline: { value: number; mt: number; kwp: number };
  wonValue: number;
  rows: { no: string; prospect: string; stage: string; open: boolean; priority?: string | null; kwp?: number | null; mt?: number | null;
    value?: number | null; next?: string | null; overdue?: boolean; owner?: string | null; city?: string | null; structure?: string | null }[];
};

export type AddedFacts = {
  own: boolean;
  rows: { day: string; who: string; orders: number; enquiries: number; customers: number; dispatches: number }[];
};

/** Close enough, and on the high side: Devanagari costs about a token a letter. */
export function roughTokens(text: string): number {
  let wide = 0;
  for (const ch of text) if (ch.charCodeAt(0) > 0x7f) wide++;
  return Math.ceil((text.length - wide) / 3 + wide);
}

const ASKS = {
  activity: /kis\s?ne|kaun\s?ne|\bwho\b|kya\s+kiya|kay\s+kel|\bkoni\b|activity|history|chang|badla|\blog\b|yesterday|\bkal\b|किसने|कोणी|क्या किया|काय केल|\bkaal\b/i,
  people: /assign|request|\bdedo\b|\bde\s?do\b|\bteam\b|people|person|member|designer|account|\buser|\bkaun\b|\bkon\b|\bwho\b|\bkise\b|department|किसे|कौन|कोण|टीम/i,
  workload: /workload|\bload\b|busy|\bfree\b|khali|kitna\s+kaam|kiti\s+kaam|काम/i,
  escalations: /escalat|\blate\b|delay|overdue|stuck|atka|\bder\b|deri|ushir|उशीर|देर|लेट|अटक/i,
  leads: /enquir|inquir|\blead|prospect|pipeline|\bcrm\b|\bsales\b|quotat|follow.?up|\bcalls?\b|\bhot\b|\bwon\b|\blost\b|conversion|win\s?rate|chaukashi|puchtach|\u092a\u0942\u091b\u0924\u093e\u091b|\u091a\u094c\u0915\u0936\u0940|\u0932\u0940\u0921/i,
  added: /\bwho\b|kisne|kaun|\badded?\b|\bcreated?\b|\bentered\b|banaye|banaya|daale|daala|jode|joda|kitne\b|how many|kitna|\bcount\b/i,
};

const flat = (v: unknown, n = 60) => String(v ?? '').replace(/[\s|]+/g, ' ').trim().slice(0, n);

/** Rupees the way the office says them, in plain letters: the model reads Rs, not a symbol it may mangle. */
const rs = (n: number) => (n >= 1e7 ? `Rs ${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `Rs ${(n / 1e5).toFixed(2)} L` : `Rs ${Math.round(n)}`);

export function chatContext(f: ChatFacts, question: string, maxChars: number): string {
  const q = question.toLowerCase();
  const words = [...new Set(q.match(/[a-z0-9\u0900-\u097f]{3,}/g) || [])];
  const named = (s: unknown) => { const t = String(s || '').toLowerCase().split(/[^a-z0-9\u0900-\u097f]+/); return t.some((x) => x.length > 3 && words.includes(x)); };
  const idAsked = (id: string) => {
    const low = id.toLowerCase();
    const tail = (low.match(/(\d+)$/) || [])[1] || '';
    return q.includes(low) || (tail.length > 1 && words.concat(q.match(/\b\d{2}\b/g) || []).some((w) => w === tail || (/^\d+$/.test(w) && Number(w) === Number(tail))));
  };

  // ---- counts, over every order there is
  const open = f.orders.filter((o) => o.status === 'open' && o.live?.rag !== 'CLOSED');
  const stages = new Map<string, { n: number; late: number }>();
  for (const o of open) {
    const s = stages.get(o.live.stage) || { n: 0, late: 0 };
    s.n++; if (o.live.daysOverdue > 0) s.late++;
    stages.set(o.live.stage, s);
  }

  // ---- the rows this question is about come first
  const openSet = new Set(open);
  const ranked = f.orders.map((o, i) => {
    const people = Object.values(o.asg || {}).map((a: any) => a?.name).filter(Boolean).join(' ');
    let score = openSet.has(o) ? 5 : 0;
    if (idAsked(String(o.id))) score += 1000;
    if (named(o.customer) || named(o.project)) score += 300;
    if (named(people)) score += 100;
    if (named(o.live?.stage) || named(o.live?.dept)) score += 60;
    if (openSet.has(o)) score += Math.min(40, Math.max(0, Number(o.live?.daysOverdue) || 0));
    return { o, i, score };
  }).sort((a, b) => b.score - a.score || String(a.o.due_date || '9').localeCompare(String(b.o.due_date || '9')) || a.i - b.i);
  const orderLines = ranked.map(({ o }) => [
    o.id, flat(o.customer, 40), flat(o.project, 30), openSet.has(o) ? o.live?.stage : 'Closed', o.due_date || '-', o.live?.forecastDispatch || '-',
    Number(o.live?.daysOverdue) > 0 && openSet.has(o) ? `${o.live.daysOverdue}d late` : flat(o.live?.ragLabel, 16), flat(o.approval, 16) || '-', o.mt ? `${o.mt} MT` : '-',
    Object.entries(o.asg || {}).filter(([, a]: any) => a?.name).map(([k, a]: any) => `${k}:${flat(a.name, 24)}`).join(', ') || 'nobody',
  ].join(' | '));

  // The server accepts a name for an action, so the long id is only spent on a shared one.
  const count = new Map<string, number>();
  for (const p of f.people) { const k = String(p.name || '').toLowerCase(); count.set(k, (count.get(k) || 0) + 1); }
  const people = [...f.people].sort((a, b) => Number(named(b.name)) - Number(named(a.name)))
    .map((p) => `${flat(p.name, 40)}${(count.get(String(p.name || '').toLowerCase()) || 0) > 1 ? ` [${p.sub}]` : ''} | ${p.dept || '-'} | ${(p.stages || []).join(',')}`);
  const personAsked = f.people.some((p) => named(p.name));

  const load = [...f.workload].sort((a, b) => Number(named(b.name)) - Number(named(a.name)) || b.open - a.open)
    .map((w) => `${flat(w.name, 40)} | ${w.open} open | ${w.late} late | ${w.done} done in 30 days`);
  const esc = [...f.escalations].sort((a, b) => b.days - a.days).map((e) => `${e.id} | ${flat(e.customer, 40)} | ${e.stage} | ${flat(e.assignee, 30) || 'nobody'} | ${e.days} days | ${e.level}`);
  const acts = [...f.activity].sort((a, b) => Number(named(b.who) || named(b.on)) - Number(named(a.who) || named(a.on)))
    .map((a) => `${a.day} ${a.time} | ${flat(a.who, 30)} | ${a.action} | ${flat(a.what, 90)} | ${flat(a.on, 24)}`);

  // ---- enquiries: the whole book counted, and the rows the question is about
  const L = f.leads || null;
  const leadRows = L ? L.rows.map((r, i) => {
    let score = r.open ? 5 : 0;
    if (idAsked(String(r.no))) score += 1000;
    if (named(r.prospect)) score += 300;
    if (r.open && r.overdue) score += 40;
    if (r.open && /^(high|hot)$/i.test(String(r.priority || ''))) score += 10;   // High; old rows say Hot
    return { r, i, score };
  }).sort((a, b) => b.score - a.score || String(a.r.next || '9').localeCompare(String(b.r.next || '9')) || a.i - b.i) : [];
  const leadLines = leadRows.map(({ r }) => [
    r.no, flat(r.prospect, 40), r.stage, r.priority || '-', r.kwp ? `${r.kwp} kWp` : '-', r.mt ? `${r.mt} MT` : '-',
    r.value ? rs(r.value) : '-', r.next ? `${r.next}${r.overdue ? ' (overdue)' : ''}` : (r.open ? 'no date' : '-'),
    flat(r.owner, 24) || '-', flat(r.city, 24) || '-', flat(r.structure, 20) || '-',
  ].join(' | '));
  const leadNamed = leadRows.length > 0 && leadRows[0].score >= 300;
  const enquiryTotals = f.leads === null
    ? 'enquiries: not visible to this account (Sales & CRM needs its own access) - say so, do not guess'
    : L ? `enquiries (whole book): total=${L.total}, open=${L.open}, won=${L.won}, lost=${L.lost}${L.winRate === null ? '' : `, win rate=${L.winRate}%`}; follow-ups overdue=${L.overdue}, due today=${L.dueToday}, no date=${L.noDate}; high priority open=${L.hot}; new this month=${L.newThisMonth}, won this month=${L.wonThisMonth}, lost this month=${L.lostThisMonth}; open pipeline=${rs(L.pipeline.value)} (${L.pipeline.mt} MT, ${L.pipeline.kwp} kWp); won value=${rs(L.wonValue)}; open by stage: ${L.stages.map((x) => `${x.label} ${x.n}`).join(', ') || 'none'}`
    : '';

  // ---- who created what: today in one line, the fortnight as a list
  const addedRows = (f.added && f.added.rows) || [];
  const dayCounts = (day: string) => {
    const mine = addedRows.filter((r) => r.day === day);
    const part = (key: 'orders' | 'enquiries' | 'customers' | 'dispatches') => {
      const n = mine.reduce((t, r) => t + r[key], 0);
      const who = mine.filter((r) => r[key] > 0).map((r) => `${flat(r.who, 24)} ${r[key]}`).join(', ');
      return `${key} ${n}${who ? ` (${who})` : ''}`;
    };
    return (['orders', 'enquiries', 'customers', 'dispatches'] as const).map((k) => part(k)).join('; ');
  };
  const addedToday = f.added ? `added today${f.added.own ? ' (this account only)' : ''}: ${dayCounts(f.today)}` : '';
  const addedLines = addedRows.map((r) => [r.day, flat(r.who, 24), r.orders, r.enquiries, r.customers, r.dispatches].join(' | '));

  let out = [
    `NOW: ${f.day}, ${f.today}, ${f.clock} IST`,
    `signedInAs: ${flat(f.me.name)} | ${f.me.role || ''} | ${(f.me.depts || []).join(', ')} | can: ${(f.me.can || []).join(',').slice(0, 500)}`,
    `canSeeActivity: ${f.fullTrail}`,
    `totals (whole book): ${Object.entries(f.kpis || {}).map(([k, v]) => `${k}=${v}`).join(', ')}`,
    `open orders by stage (whole book): ${[...stages].map(([k, v]) => `${k} ${v.n}${v.late ? ` (${v.late} late)` : ''}`).join(', ') || 'none'}`,
    ...(enquiryTotals ? [enquiryTotals] : []),
    ...(addedToday ? [addedToday] : []),
  ].join('\n').slice(0, Math.max(600, maxChars));

  type Part = { key: string; head: string; lines: string[]; share: number };
  const wants = (k: keyof typeof ASKS) => ASKS[k].test(question);
  const orders: Part = { key: 'orders', head: 'id | customer | project | stage | due | forecast | status | approval | weight | assigned', lines: orderLines, share: 0.7 };
  const rest: (Part & { on: boolean })[] = [
    { key: 'activity', head: 'when | who | action | what | on', lines: acts, share: 0.45, on: wants('activity') },
    { key: 'people', head: 'name | department | stages they may work', lines: people, share: 0.4, on: wants('people') || personAsked },
    { key: 'workload', head: 'name | open | late | done', lines: load, share: 0.3, on: wants('workload') || personAsked },
    { key: 'escalations', head: 'order | customer | stage | with | overdue | level', lines: esc, share: 0.3, on: wants('escalations') },
    { key: 'added', head: 'day | person | orders | enquiries | customers | dispatches (each person\'s own creations)', lines: addedLines, share: 0.4, on: wants('added') },
    { key: 'enquiries', head: 'no | company | stage | priority | size | steel | value | next call | owner | city | structure', lines: leadLines, share: 0.5, on: wants('leads') || leadNamed },
  ];
  const exact = ranked[0] && ranked[0].score >= 300;
  const asked = rest.filter((p) => p.on);
  const plan: Part[] = exact ? [{ ...orders, share: 0.45 }, ...asked] : [...asked, orders];
  plan.push(...rest.filter((p) => !p.on));
  const room = Math.max(0, maxChars - out.length);
  for (const p of plan) {
    if (!p.lines.length) continue;
    const cap = Math.min(maxChars - out.length, Math.floor(room * p.share));
    let used = p.key.length + p.head.length + 34;
    const kept: string[] = [];
    for (const l of p.lines) { if (used + l.length + 1 > cap) break; used += l.length + 1; kept.push(l); }
    if (kept.length) out += `\n\n${p.key} (${kept.length} of ${p.lines.length}): ${p.head}\n${kept.join('\n')}`;
  }
  return out;
}

// ------------------------------------------------------- appended from worker.ts (split slice 10)
/**
 * The actions the assistant may ask for, and the client may then run.
 *
 * `open` and `goto` never reach the database: the browser answers them by
 * navigating, which is what "yeh order khol do" means in a chat box.
 */
const AI_ACTS = new Set([
  'open', 'goto',
  'create_order', 'update_order', 'delete_order', 'import_orders',
  'clear_photo', 'delete_enquiry',
  'set_stage', 'assign_stage', 'request_stage',
  'create_customer', 'update_customer',
  'create_dispatch',
  'create_enquiry',
  'update_enquiry',
  'follow_up_enquiry',
  'move_enquiry',
  'create_user', 'update_user', 'delete_user',
  'add_note',
]);

/**
 * The JSON action a model answer carries, if it carries one.
 *
 * A model wraps JSON in backticks, in a sentence or in both, so this walks the
 * braces instead of trusting the whole string to parse. Anything that is not a
 * known action is discarded: a hallucinated verb must reach the browser as a
 * plain sentence, never as a call.
 */
export function aiActionOf(raw: string): { act: string; desc: string; params: any } | { actions: any[] } | null {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let end = -1;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end < 0) return null;
  let obj: any;
  try { obj = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const list = Array.isArray(obj?.actions)
    ? obj.actions
    : (obj && typeof obj.act === 'string' ? [obj] : null);
  if (!list) return null;
  const clean = list
    .filter((a: any) => a && typeof a.act === 'string' && AI_ACTS.has(String(a.act)))
    .map((a: any) => ({
      act: String(a.act),
      desc: str(a.desc, 200) || '',
      params: a.params && typeof a.params === 'object' ? a.params : {},
    }));
  if (!clean.length) return null;
  return clean.length === 1 ? clean[0] : { actions: clean };
}

