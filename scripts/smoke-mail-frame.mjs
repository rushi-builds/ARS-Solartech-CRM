/**
 * Every mail in this shop is the same letterhead.
 *
 * The office sent one welcome mail they approved, and then asked for "yeh format
 * bas, andar ka context change" - so a briefing, an alert, an event note and the
 * admin report all wear the same card: the mark at the top, one line saying what
 * this is, the day, a pale key, and the same closing sentence.
 *
 * Two mails from one company must never look like two companies, so this checks
 * the *frame* of every family, not their words.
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

const buildWelcomeMail = await load('src/mail.ts', 'buildWelcomeMail');
const buildDigest = await load('src/mail.ts', 'buildDigest');
const buildUrgentMail = await load('src/mail.ts', 'buildUrgentMail');
const buildEventMail = await load('src/mail.ts', 'buildEventMail');
const buildAdminReport = await load('src/mail.ts', 'buildAdminReport');
const greetingAt = await load('src/mail.ts', 'greetingAt');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${extra ? '  - ' + extra : ''}`); fails.push(label); }
};

const user = { sub: 'u1', name: 'Ravi Patil', email: 'ravi@ars.test', role: 'editor', dept: 'Sales', active: 1 };
const settings = () => ({
  dur: { des: 5, apr: 2, pro: 7, qc: 1, dsp: 1 }, cap: 8, tight: 3, off: [0], holidays: [],
  notify: {
    email: true, digest: true, digestAt: '09:00', tz: 'Asia/Kolkata', fromName: 'ARS Solartech',
    mailMute: [], notices: [], routes: {}, digestDays: [],
  },
  access: { owner: [] }, accessDept: {}, accessPeople: {}, accessCustom: [], company: { name: 'ARS Solartech', bank: {} },
});
const origin = 'https://cloud.arssolartech.co.in';

const mails = [];
mails.push(['briefing', buildDigest(user, [], settings(), [user], '2026-12-02', { first: true, origin })]);
mails.push(['welcome', buildWelcomeMail({
  email: 'ravi@ars.test', name: 'Ravi Patil', role: 'editor', dept: 'Sales', origin,
  password: 'Sunrise-2026', day: '2026-12-02', sentBy: 'ARS Solartech CRM',
})]);
mails.push(['alert', buildUrgentMail(user, 'Overdue: Sunrise Solar at Production', 'The step was due yesterday.',
  'ARS-2627-001', settings(), 'overdue', -2, origin)]);
mails.push(['event', buildEventMail(user, settings(), {
  kind: 'turn', label: 'Your turn', subject: 'Your turn: QC inspection',
  title: 'QC inspection is waiting on you', items: [{ head: 'Sunrise Solar', sub: 'QC inspection · due today' }],
  note: 'Open the order to record the result.', foot: 'Sent by ARS Solartech CRM', orderId: 'ARS-2627-001', origin,
})]);
mails.push(['admin report', buildAdminReport(settings(), {
  since: '2026-12-01T00:00:00Z',
  signins: [{ name: 'Ravi', detail: 'Chrome · 10.0.0.1', at: '2026-12-02T04:00:00Z' }],
  requests: [], mail: { sent: 12, failed: 0, failures: [], senders: ['noreply@arssolartech.co.in'] },
  risk: { late: 1, unassigned: 0, worst: [{ customer: 'Sunrise Solar', step: 'Production', days: -2 }] },
  gaps: [], volume: { orders: 2, dispatches: 1, documents: 3 },
  totals: { people: 8, orders: 12, customers: 6, events: 40 },
}, '2026-12-02', origin)]);

console.log('\nevery mail wears the same letterhead');
for (const [name, payload] of mails) {
  ok(!!payload && !!payload.html, `${name}: has html`);
  const html = (payload && payload.html) || '';
  ok(html.startsWith('<!doctype html><html><head><meta charset="utf-8">'), `${name}: the same page opens`);
  ok(/background:#eff1f4/.test(html), `${name}: on the same grey page`);
  ok(/border-radius:12px;overflow:hidden/.test(html), `${name}: in the same card`);
  ok(/<img src="https:\/\/cloud\.arssolartech\.co\.in\/mail-logo\.png" alt="ARS Solartech" width="120" height="73"/.test(html),
    `${name}: the original logo is a public HTTPS image with meaningful alt text`);
  ok(!/font-size:22px;line-height:22px;font-weight:800;letter-spacing:-\.7px;color:#e0231f">ARS</.test(html),
    `${name}: no text-only substitute`);
  ok(/·&nbsp; /.test(html), `${name}: one line saying what the mail is`);
  if (name !== 'briefing') {
    ok(/automatically generated email, please do not reply to it/.test(html), `${name}: and the same closing line`);
    ok(/padding:14px 26px;border-top:1px solid #eef1f4/.test(html), `${name}: in the same footer band`);
  }
}

// Cron can run without a request; its logo still needs an absolute HTTPS URL.
const noOrigin = buildWelcomeMail({ email: user.email, name: user.name, password: 'test' }).html;
ok(/src="https:\/\/cloud\.arssolartech\.co\.in\/mail-logo\.png"/.test(noOrigin),
  'a mail without an origin still has a public logo');

console.log('\nthe key is the drawing\'s key, not a gold slab');
for (const [name, payload] of mails) {
  const html = (payload && payload.html) || '';
  if (!/href="https:\/\/cloud\.arssolartech\.co\.in/.test(html)) { ok(true, `${name}: no button, nothing to draw`); continue; }
  ok(/bgcolor="#eef1f5"/.test(html), `${name}: pale key`);
  ok(/&rarr;/.test(html), `${name}: with the drawing's arrow`);
  ok(!/linear-gradient\(135deg,#ffd479/.test(html), `${name}: and no gold gradient left`);
}

console.log('\nthe welcome mail is the drawing itself');
{
  const html = buildWelcomeMail({
    email: 'ravi@ars.test', name: 'Ravi Patil', role: 'editor', dept: 'Sales', origin,
    password: 'Sunrise-2026', day: '2026-12-02',
  }).html;
  // A welcome goes out when the account is made, so its greeting cannot name a
  // time of day: "Good morning" at four in the afternoon is the first thing the
  // person reads and the last thing they believe.
  ok(/Hello, Ravi Patil/.test(html), 'a time-neutral greeting heads the mail',
    (html.match(/<h1[^>]*>([^<]{0,60})/) || ['', ''])[1]);
  ok(!/Good morning|Good afternoon|Good evening/.test(html),
    'and no half of the day is named anywhere in it');
  ok(/YOUR SIGN-IN DETAILS|Your sign-in details/i.test(html), 'the sign-in card is there');
  ok(/Login ID:/.test(html) && /Password:/.test(html), 'with the ID and the password');
  ok(/WHAT YOU WILL FIND|What you will find/i.test(html), 'the "what you will find" block is there');
  ok(/Orders/.test(html) && /My work/.test(html) && /Documents/.test(html) && /Daily briefing/.test(html),
    'all four lines of it');
  ok(/Click the button above to open\./.test(html), 'and the line under the key');
  ok(/2026-12-02/.test(html), 'the day sits in the header');
}

console.log('\nthe briefing greets the hour it was written for, not the clock that ran it');
{
  // The sweep can fire in any isolate at any minute; what decides the greeting
  // is the hour the office picked for the briefing.
  ok(greetingAt('09:00') === 'Good morning', 'a nine o clock briefing says good morning', greetingAt('09:00'));
  ok(greetingAt('14:30') === 'Good afternoon', 'a two thirty one says good afternoon', greetingAt('14:30'));
  ok(greetingAt('19:00') === 'Good evening', 'and a seven o clock one says good evening', greetingAt('19:00'));
  ok(greetingAt('') === 'Good morning' && greetingAt(null) === 'Good morning',
    'an unset hour falls back to the morning');
  ok(greetingAt('nonsense') === 'Good morning', 'and so does a value that is not a time');
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
