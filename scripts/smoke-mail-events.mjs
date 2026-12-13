/**
 * The rules behind event mail: what is worth telling somebody, to whom, and how
 * often.
 *
 * These are the decisions, not the drawing. A wrong decision here is invisible
 * in a screenshot and expensive in an inbox - a manager learning about a
 * password change, an admin reading the same warning forty times because a
 * script is guessing, or a "your turn" mail arriving for a step that was
 * already late and already had its own alert.
 *
 * The rendering is checked once at the end, because escaping a customer name is
 * the one part of drawing that can be a security bug.
 */
import { build } from 'esbuild';

async function load(entry, exported) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', external: ['cloudflare:workers'], logLevel: 'silent',
  });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  return mod[exported];
}

const securityFactOf = await load('src/events.ts', 'securityFactOf');
const securityRecipients = await load('src/events.ts', 'securityRecipients');
const securityMailKey = await load('src/events.ts', 'securityMailKey');
const turnIsWorthMailing = await load('src/events.ts', 'turnIsWorthMailing');
const bucketKey = await load('src/events.ts', 'bucketKey');
const turnMailKey = await load('src/events.ts', 'turnMailKey');
const noticeFor = await load('src/plan.ts', 'noticeFor');
const buildEventMail = await load('src/mail.ts', 'buildEventMail');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};
const row = (entity, action, extra = {}) => ({
  id: 1, at: '2026-11-21T09:00:00Z', actor_sub: 'u-owner', actor_name: 'Owner',
  entity, entity_id: 'x', action, detail: '', ...extra,
});

console.log('\nordinary work is not an incident');
ok(securityFactOf(row('order', 'create')) === null, 'a new order is not a security fact');
ok(securityFactOf(row('order', 'stage_done')) === null, 'a finished step is not a security fact');
ok(securityFactOf(row('session', 'signin', { detail: 'Ravi signed in · Chrome · 1.2.3.4' })) === null,
  'a normal sign-in is not an incident');
ok(securityFactOf(row('access', 'mail-off')) === null, 'somebody muting their own mail is not an incident');
ok(securityFactOf(row('attachment', 'upload')) === null, 'an upload is not an incident');

console.log('\nand the things that are, are judged by how fast they matter');
{
  const created = securityFactOf(row('user', 'create', { detail: 'Owner created ravi@x.com' }));
  ok(created?.type === 'account_created' && created?.severity === 'high',
    'a new account is a high fact', JSON.stringify(created));
  ok(securityFactOf(row('user', 'role'))?.type === 'role_changed', 'a role change is a fact');
  ok(securityFactOf(row('user', 'password'))?.severity === 'high', 'a password change is high');
  ok(securityFactOf(row('user', 'delete'))?.type === 'account_removed', 'a removed account is a fact');
  const guessed = securityFactOf(row('session', 'signin_fail', { detail: '3 wrong passwords for ravi@x.com' }));
  ok(guessed?.type === 'signin_failures' && guessed?.severity === 'high',
    'repeated wrong passwords are high', JSON.stringify(guessed));
  const refused = securityFactOf(row('user', 'signin', { detail: 'Ravi was turned away - no Login access' }));
  ok(refused?.type === 'signin_refused' && refused?.severity === 'normal', 'a refused sign-in is normal');
  ok(securityFactOf(row('access', 'request'))?.severity === 'normal', 'an access request is normal');
  ok(securityFactOf(row('access', 'approved'))?.type === 'access_decided', 'an access decision is a fact');
  // The planning numbers change every week; mailing the owners about each save
  // is noise with no decision in it. Who may do what is the exception, and it is
  // high: the matrix is the one setting that hands somebody real power.
  ok(securityFactOf(row('settings', 'update')) === null, 'an ordinary settings save is not a fact');
  const matrix = securityFactOf(row('access', 'access-changed', { actor_name: 'Owner', entity_id: null,
    detail: 'Permission matrix updated by Owner (access)' }));
  ok(matrix?.type === 'access_changed' && matrix?.severity === 'high',
    'but a change to who may do what is a high fact', JSON.stringify(matrix));
  const about = securityFactOf(row('user', 'create', { actor_name: 'Owner', entity_id: 'ravi@x.com', detail: '' }));
  ok(/ravi@x\.com/.test(about?.about || '') && /Owner/.test(about?.about || ''),
    'the line names what it is about and who did it', about?.about);
  const opaque = securityFactOf(row('user', 'create', { actor_name: 'Owner', entity_id: 'a1b2c3d4e5f6a7b8' }));
  ok(!/a1b2c3d4e5f6a7b8/.test(opaque?.about || ''), 'an opaque id is not printed at a person', opaque?.about);
}

console.log('\nthe admin hears about it - and the owner does not');
{
  const people = [
    { sub: 'u1', email: 'owner@x.com', role: 'owner', active: true },
    { sub: 'u2', email: 'admin@x.com', role: 'admin', active: true },
    { sub: 'u3', email: 'manager@x.com', role: 'manager', active: true },
    { sub: 'u4', email: 'design@x.com', role: 'editor', active: true },
    { sub: 'u5', email: '', role: 'admin', active: true },
    { sub: 'u6', email: 'gone@x.com', role: 'admin', active: false },
  ];
  const all = securityRecipients(people, [], 'high', null).map((r) => r.sub);
  ok(all.includes('u2') && all.length === 1, 'the admin, and only the admin', all.join(','));
  ok(!all.includes('u1'), 'the owner carries the company, not the workspace, so no');
  ok(!all.includes('u3') && !all.includes('u4'), 'a manager and an editor are not told either');
  ok(!all.includes('u5'), 'an account with no address is skipped');
  ok(!all.includes('u6'), 'a switched-off account is skipped');

  // A second admin hears what the first one did; the actor never hears his own.
  const two = [...people, { sub: 'u7', email: 'admin2@x.com', role: 'admin', active: true }];
  const notActor = securityRecipients(two, [], 'high', 'u2').map((r) => r.sub);
  ok(!notActor.includes('u2') && notActor.includes('u7'),
    'the person who did it is not mailed their own action', notActor.join(','));

  const muted = securityRecipients(people, ['u2'], 'normal', null).map((r) => r.sub);
  ok(muted.length === 0, 'a muted admin is left out of the hourly round-up');
  const mutedHigh = securityRecipients(people, ['u2'], 'high', null).map((r) => r.sub);
  ok(mutedHigh.includes('u2'), 'but never out of a warning that matters', mutedHigh.join(','));

  // No admin account at all: nobody gets system mail. The owner used to be the
  // fallback, and that is exactly the envelope he asked us to stop sending - an
  // owner who receives every database hiccup learns to filter the sender, and
  // then misses the one that mattered. A workspace with no admin is a workspace
  // with nobody running the machine, and it is told so in Settings.
  const onlyOwner = [{ sub: 'u1', email: 'owner@x.com', role: 'owner', active: true },
    { sub: 'u4', email: 'design@x.com', role: 'editor', active: true }];
  const fallback = securityRecipients(onlyOwner, [], 'high', null).map((r) => r.sub);
  ok(fallback.length === 0,
    'with no admin at all nobody is mailed, not even the owner', fallback.join(','));

  // ...but the moment an admin exists, the owner is out of it for good.
  const withAdmin = [...onlyOwner, { sub: 'u2', email: 'admin@x.com', role: 'admin', active: true }];
  const withAdminOut = securityRecipients(withAdmin, [], 'high', null).map((r) => r.sub);
  ok(withAdminOut.join(',') === 'u2', 'and is dropped again the moment there is an admin', withAdminOut.join(','));
}

console.log('\nand one fact is one mail');
{
  const fact = { type: 'account_created', severity: 'high', label: 'New account created', about: 'ravi@x.com · by Owner', detail: '', id: 7, at: '' };
  const a = securityMailKey('u2', '2026-11-21', fact);
  const b = securityMailKey('u2', '2026-11-21', { ...fact, id: 99 });
  ok(a === b, 'the same fact twice is one mail, whatever the audit row id', `${a} / ${b}`);
  ok(a !== securityMailKey('u2', '2026-11-22', fact), 'tomorrow it is a new day, so it may be said again');
  ok(a !== securityMailKey('u1', '2026-11-21', fact), 'and a different person is a different mail');
  ok(a !== securityMailKey('u2', '2026-11-21', { ...fact, about: 'suresh@x.com' }),
    'a different account is a different warning');
  ok(securityMailKey('u2', '2026-11-21', fact, '09').includes(':') && a.length < 64,
    'the key stays short enough for a claim row');
}

console.log('\na step is only announced while it can still be done');
{
  ok(turnIsWorthMailing(3) === true, 'three days left: worth a mail');
  ok(turnIsWorthMailing(0) === false, 'due today: it has its own alert, so no second mail');
  ok(turnIsWorthMailing(-2) === false, 'already late: same');
  ok(turnIsWorthMailing(null) === false, 'no planned date: nothing to count down, so nothing to announce');
  ok(turnIsWorthMailing(NaN) === false, 'a broken number announces nothing');
  ok(turnMailKey('u1', '2026-11-21', 'ARS-1', 'des') === turnMailKey('u1', '2026-11-21', 'ARS-1', 'des'),
    'the same step is the same key');
  ok(turnMailKey('u1', '2026-11-21', 'ARS-1', 'des') !== turnMailKey('u1', '2026-11-21', 'ARS-1', 'apr'),
    'but the next step is a new fact');
}

console.log('\nfive orders in one sitting are one mail');
{
  const k1 = bucketKey('2026-11-21T09:01:00Z', 30);
  const k2 = bucketKey('2026-11-21T09:29:00Z', 30);
  const k3 = bucketKey('2026-11-21T09:31:00Z', 30);
  ok(k1 === k2, 'two orders inside one half hour share a window', `${k1} / ${k2}`);
  ok(k1 !== k3, 'and the next half hour is a new one', `${k1} / ${k3}`);
  ok(bucketKey('not a date', 30) === 'unknown', 'a broken timestamp cannot crash a sweep');
}

console.log('\na notice does not come back every week');
{
  const mk = (text, days) => ({ id: 'n' + text.length, text, days, on: true });
  const settings = {
    notify: {
      notices: [mk('Clear the small things today.', [5]), mk('Send the answer you have.', [5])],
      noticeAuto: false, digestAt: '09:00', tz: 'Asia/Kolkata',
    },
  };
  const first = noticeFor(settings, 5, '2026-11-20', []);
  ok(first === 'Clear the small things today.' || first === 'Send the answer you have.', 'a Friday line is chosen', first);
  const second = noticeFor(settings, 5, '2026-11-27', [first]);
  ok(second !== first && second, 'the next Friday gets the other line, not the same one', second);
  const third = noticeFor(settings, 5, '2026-12-04', [first, second]);
  ok(third === first || third === second, 'when both have been used it starts again rather than going silent', third);
  ok(noticeFor(settings, 2, '2026-11-24', []) === '', 'and a Tuesday carries nothing when the line is for Fridays');
}

console.log('\nthe app line follows the same rule');
{
  const settings = { notify: { notices: [], noticeAuto: true, digestAt: '09:00', tz: 'Asia/Kolkata' } };
  const a = noticeFor(settings, 5, '2026-11-20', []);
  const b = noticeFor(settings, 5, '2026-11-27', [a]);
  ok(!!a && !!b, 'a Friday still gets a line');
  ok(a !== b, 'but not the one it had last week', `${a} || ${b}`);
  ok(noticeFor(settings, 3, '2026-11-25', []) === '', 'and the app never writes on a Wednesday');
}

console.log('\na server that breaks tells the admin, and only the admin');
{
  // The row the last-resort error handler writes: entity `system`, the path as
  // the entity id, the message in the detail.
  const fact = securityFactOf({
    id: 91, at: '2026-12-02T05:10:00Z', actor_sub: null, actor_name: null,
    entity: 'system', entity_id: '/api/orders', action: 'error',
    detail: 'GET /api/orders - D1_ERROR: no such table [a1b2c3d4]',
  });
  ok(!!fact, 'a failed request is a fact');
  ok(fact.type === 'system_error', 'filed as a system error');
  ok(fact.severity === 'high', 'and urgent enough to be mailed at once');
  ok(fact.about === '/api/orders', 'the path is the signature', fact.about);
  ok(/D1_ERROR/.test(fact.detail), 'the message rides along for the admin to read');
  ok(securityFactOf({ id: 1, at: '', entity: 'order', action: 'update' }) === null,
    'and ordinary work still mails nobody');

  // One warning per two hours per signature: a crash loop is one fact repeating,
  // not four hundred envelopes.
  const at = (h, m) => `2026-12-02T${String(h).padStart(2, '0')}:${m}:00Z`;
  const k1 = securityMailKey('u2', '2026-12-02', fact, bucketKey(at(4, 10), 120));
  const k2 = securityMailKey('u2', '2026-12-02', fact, bucketKey(at(5, 50), 120));
  const k3 = securityMailKey('u2', '2026-12-02', fact, bucketKey(at(6, 10), 120));
  ok(k1 === k2, 'the same fault inside one two-hour window is one mail');
  ok(k1 !== k3, 'but the next window it is told again', `${k1} vs ${k3}`);
}

console.log('\nthe mail itself');
{
  const settings = { notify: { fromName: 'ARS Solartech', digestAt: '09:00', tz: 'Asia/Kolkata' } };
  const user = { sub: 'u2', email: 'admin@x.com', name: 'Rita Sharma', role: 'admin', dept: 'Management', active: true };
  const mail = buildEventMail(user, settings, {
    kind: 'security', label: 'Security',
    subject: 'New account created - ravi@x.com',
    title: 'New account created',
    items: [{ head: 'ravi@x.com · by Owner', sub: 'Created with role Editor' }],
    note: 'This goes to the admin only.',
    foot: 'Activity has the full trail.',
  });
  ok(!!mail && mail.to === 'admin@x.com', 'an event mail is addressed to the person it is for');
  ok(/New account created/.test(mail.html) && /ravi@x\.com/.test(mail.html), 'and carries the fact');
  ok(/Rita, this is in the CRM/.test(mail.text), 'and greets them by name in the text part');
  ok(/This goes to the admin only/.test(mail.text), 'and says who it is for and why');
  ok(mail.summary.mine === 1, 'the summary counts the fact');

  const nasty = buildEventMail(user, settings, {
    kind: 'sales', label: 'New order', subject: 'x', title: 'New order',
    items: [{ head: '<script>alert(1)</script>', sub: 'Sunrise & Sons <b>' }],
  });
  ok(!/<script>/.test(nasty.html) && /&lt;script&gt;/.test(nasty.html),
    'a customer name cannot inject markup into a mail');
  ok(!/<b>$/.test(nasty.html), 'and neither can the sub line');

  const noEmail = buildEventMail({ ...user, email: '' }, settings, {
    kind: 'turn', label: 'Your turn', subject: 'x', title: 'x', items: [{ head: 'a' }],
  });
  ok(noEmail === null, 'nobody without an address is "mailed" nothing');

  const many = buildEventMail(user, settings, {
    kind: 'security', label: 'Security', subject: 's', title: 't',
    items: Array.from({ length: 20 }, (_, i) => ({ head: 'fact ' + i })),
  });
  ok((many.html.match(/fact /g) || []).length === 12, 'a runaway list is capped at twelve lines');
}

console.log(`\n${n} checks, ${fails.length} failed`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
