/**
 * The bell, and what its colours are claiming.
 *
 * An alert's dot is a claim about urgency. Handoffs and files sent back used to
 * fall through to blue - the colour of "nothing to do here" - which made the two
 * kinds of alert that most need a person look like a newsletter. This holds the
 * mapping, and holds it against the worker: every kind the server can raise has
 * to have a tone, so a new one cannot quietly arrive as blue.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-comms.ts', 'utf8') + readFileSync('src/cron.ts', 'utf8') + readFileSync('src/assign.ts', 'utf8');
const mailSend = readFileSync('src/mail-send.ts', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM(
  '<!doctype html><html><body><div id="notifList"></div><div id="notifCount"></div><div id="notifSub"></div></body></html>',
  { url: 'https://crm.test/', runScripts: 'dangerously' },
);
const { window } = dom;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = source;
window.document.body.appendChild(script);

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); fails.push(label); }
};

// Every kind the bell can show. `overdue` and `due_today` are built from a
// condition rather than a literal, so they are named here as well.
const mailSource = readFileSync('src/mail.ts', 'utf8');

/**
 * Every kind of *mail* the Worker can send, read out of its own type.
 *
 * The scrape below collects every `kind: '...'` literal in the Worker, which is
 * how a new bell kind gets caught - but mail is drawn by the mailbox, not by the
 * bell, and a mail kind needs no colour. The list is parsed from `MailKind` and
 * from the event-mail input rather than written out here, because a hand-kept
 * list is exactly what made this file fail twice: the mail system grew and the
 * list did not.
 */
function quotedKinds(src, re) {
  const m = re.exec(src);
  if (!m) return [];
  return [...m[1].matchAll(/'([a-z_-]+)'/g)].map((x) => x[1]);
}
const mailKinds = new Set([
  ...quotedKinds(mailSend, /type MailKind =([^;]+);/),
  ...quotedKinds(mailSource, /export type EventMailInput = \{[\s\S]*?kind:\s*([^;]+);/),
]);

const kinds = [...worker.matchAll(/kind:\s*'([a-z_]+)'/g)].map((m) => m[1]);
const unique = [...new Set([...kinds, 'overdue', 'due_today'])]
  .filter((k) => !mailKinds.has(k))
  .filter((k) => !['mail', 'mail-on', 'digest_quiet', 'file_approved', 'file_rejected', 'history'].includes(k)); // history is an order conversation entry, not an alert

console.log('\nthe two vocabularies are read, not guessed');
ok(mailKinds.has('security') && mailKinds.has('sales') && mailKinds.has('turn') && mailKinds.has('digest'),
  'every mail kind is recognised as mail', [...mailKinds].join(','));
ok(mailKinds.size >= 8, 'and the list is not empty by accident', String(mailKinds.size));

console.log('\nevery kind of alert has a tone of its own');
ok(unique.length >= 4, 'the bell shows more than one kind', unique.join(', '));
for (const k of unique) {
  const explicit = window.eval(`Object.prototype.hasOwnProperty.call(ALERT_TONE, ${JSON.stringify(k)})`);
  const tone = window.eval(`alertTone(${JSON.stringify(k)})`);
  ok(explicit, `"${k}" is mapped to ${tone} on purpose, not by falling through`);
}

console.log('\nand the tone says what the alert asks of you');
ok(window.eval('alertTone("overdue")') === 'red', 'already broken is red');
ok(window.eval('alertTone("file_sent_back")') === 'red', 'work sent back is red - it has to be redone');
ok(window.eval('alertTone("handoff")') === 'amber', 'a stage that just became yours is amber, not blue');
ok(window.eval('alertTone("due_today")') === 'amber', 'due today is amber');
ok(window.eval('alertTone("something_new")') === 'blue', 'an unknown kind still gets a colour instead of nothing');

console.log('\nand the bell draws them that way');
{
  const info = window.eval(`(() => {
    cap = () => false;
    S.d = {
      me: { sub: 'u1', role: 'editor' },
      today: '2026-11-21',
      dashboard: { kpis: {}, attention: [] },
      orders: [], meta: { stages: [] }, dispatches: [], users: [], deptPeople: [],
      settings: { notify: {} }, notifications: [], accessRequests: [],
      accessRequests: [],
      notifications: [],
      alerts: [
        { id: 'a1', kind: 'handoff', title: 'Production is next: Production started', body: 'Bosch', unread: true, order_id: 'A-1' },
        { id: 'a2', kind: 'file_sent_back', title: 'Sent back: bom.pdf', body: 'Amol sent it back', unread: true, order_id: 'A-1' },
        { id: 'a3', kind: 'due_today', title: 'Due today', body: 'Sana', unread: false, order_id: 'A-1' },
        { id: 'a4', kind: 'overdue', title: '3 days late', body: 'Ravi', unread: false, order_id: 'A-1' },
      ],
    };
    renderNotifs();
    return [...document.querySelectorAll('#notifList .notif-item')]
      .map((el) => ({ cls: el.className, title: el.querySelector('.n-title').textContent }));
  })()`);
  const byTitle = (t) => info.find((x) => x.title === t) || { cls: '' };
  ok(/\bamber\b/.test(byTitle('Production is next: Production started').cls), 'a handoff is amber in the bell');
  ok(/\bred\b/.test(byTitle('Sent back: bom.pdf').cls), 'a sent-back file is red in the bell');
  ok(/\bamber\b/.test(byTitle('Due today').cls), 'due today is amber');
  ok(/\bred\b/.test(byTitle('3 days late').cls), 'overdue is red');
  ok(info.filter((x) => /\bblue\b/.test(x.cls)).length === 0, 'and nothing that needs a person is blue', info.map((x) => x.cls).join(' | '));
}

console.log('\nhandling an alert does not fetch the whole workspace again');
{
  const calls = await window.eval(`(async () => {
    const log = [];
    api = async (path, method) => {
      log.push((method || 'GET') + ' ' + path);
      return method === 'DELETE' ? { ok: true, removed: 1, revision: 'r2', seq: 9 } : { ok: true, unread: 0 };
    };
    syncFetchDelta = async () => {
      log.push('delta');
      return { revision: 'r2', seq: 9, expanded: { alerts: [] }, deleted: [] };
    };
    S.d = { ...S.d, revision: 'r1', seq: 1 };
    await ACTIONS['alert-read']({ dataset: { id: 'a1' } });
    await ACTIONS['alert-dismiss']({ dataset: { id: 'a2' } });
    return log;
  })()`);
  const boot = calls.filter((c) => /bootstrap/.test(c));
  ok(boot.length === 0, 'marking one read and dismissing one never pulls /api/bootstrap', calls.join(' | '));
  ok(calls.filter((c) => c === 'delta').length === 2, 'each click costs one delta, not a snapshot', calls.join(' | '));
  ok(calls.length <= 4, 'four requests at most for two clicks', String(calls.length));
  ok(/removed, \.\.\.await receipt\(c\)/.test(worker),
    'the dismiss route returns a receipt, which is what makes the delta possible');
}

console.log('\nwith a dot in that colour, not just a class');
for (const tone of ['red', 'amber', 'blue']) {
  ok(new RegExp(`\\.notif-item\\.${tone} \\.n-dot`).test(css), `.notif-item.${tone} .n-dot has a colour`);
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
