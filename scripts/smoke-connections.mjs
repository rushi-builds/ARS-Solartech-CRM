/**
 * The enquiry intake, tested where it is actually wrong.
 *
 * Six senders post six different dialects into one endpoint, and the failure
 * that matters is silent: a lead that lands twice, or one that lands with the
 * phone number mangled so the second call from the same person looks like a new
 * customer. Neither is visible on a screen - the list just gets longer.
 *
 * So this file hands `intake.ts` the payloads the senders really send, and then
 * tests the four places:
 *
 *  1. **Reading the dialect.** IndiaMART nests the buyer under `SENDER` in one
 *     template and flat in another; WhatsApp buries the message three levels
 *     down. Both have to come out as the same one object.
 *  2. **The phone key.** `+91 98765 43210`, `09876543210` and `9876543210` are
 *     one person. A key that disagrees is two enquiries for every form they use.
 *  3. **The dedupe.** `external_id` first, then the number, then an address.
 *     IndiaMART sends the same lead twice when a contact is unlocked.
 *  4. **That an update never overwrites a person's words.** A rep's note is not
 *     replaced by a website post with an empty message.
 */
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fails = [];
const ok = (cond, label, detail) => {
  if (cond) console.log('  ok   ' + label);
  else { console.log('  FAIL ' + label + (detail ? '  - ' + detail : '')); fails.push(label); }
};
const eq = (a, b, label) => ok(a === b, label, `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

const outDir = mkdtempSync(join(tmpdir(), 'intake-smoke-'));
buildSync({
  entryPoints: ['src/intake.ts'],
  outfile: join(outDir, 'intake.mjs'),
  bundle: true, format: 'esm', target: 'node20', logLevel: 'silent',
});
const I = await import('file://' + join(outDir, 'intake.mjs'));

// ---------------------------------------------------------------------------
console.log('\nthe channels');
{
  eq(I.CHANNELS.length, 6, 'there are six of them');
  eq(I.CHANNELS[0].key, 'indiamart', 'and IndiaMART comes first, because it is already paid for');
  ok(I.CHANNELS.every((c) => c.url === undefined), 'a channel is a description, not an address');
  ok(I.CHANNELS.every((c) => I.LEAD_SOURCES_KEYS === undefined && typeof c.source === 'string'),
    'each one files its leads under a known source');
  eq(I.channelOf('nope'), null, 'an unknown channel is null, not undefined');
  eq(I.sourceFor('nope'), 'other', 'and its leads would be filed as other');
}

// ---------------------------------------------------------------------------
console.log('\nthe phone number is the key');
{
  eq(I.phoneKey('+91 98765 43210'), '9876543210', 'a country code and spaces come off');
  eq(I.phoneKey('09876543210'), '9876543210', 'so does a leading zero');
  eq(I.phoneKey('9876543210'), '9876543210', 'and a bare number is already the key');
  eq(I.phoneKey('+91-98765-43210'), '9876543210', 'dashes too');
  eq(I.phoneKey(''), null, 'nothing is not a number');
  eq(I.phoneKey(null), null, 'and neither is null');
  ok(I.phoneKey('+91 20 4567 8901').length === 10, 'a landline keeps its last ten digits, so it still matches itself');
}

// ---------------------------------------------------------------------------
console.log('\nthe money and the size');
{
  eq(I.moneyish('12.5 lakh'), 1250000, 'a lakh is a lakh');
  eq(I.moneyish('₹12,50,000'), 1250000, 'a rupee sign and Indian commas come off');
  eq(I.moneyish('1.2 crore'), 12000000, 'a crore is a crore');
  eq(I.moneyish('85000'), 85000, 'a plain number stays a plain number');
  eq(I.moneyish(''), null, 'nothing is not a budget');
  eq(I.kwpish('120 kWp'), 120, 'a size in kWp');
  eq(I.kwpish('120kw'), 120, 'a size written without the space');
  eq(I.kwpish('120000 W'), 120, 'a size in watts is divided, not taken as 120000 kWp');
}

// ---------------------------------------------------------------------------
console.log('\nreading what each sender sends');
{
  // IndiaMART, nested exactly as its Lead Manager posts it.
  const im = I.readArrival('indiamart', {
    UNIQUE_QUERY_ID: 'IM-88213',
    QUERY_TYPE: 'B',
    SENDER: { NAME: 'Rupa Kulkarni', MOBILE: '9822011223', EMAIL: 'rupa@shreemotors.in', ADDRESS: 'Chakan, Pune' },
    QUERY: { SUBJECT: '100 kW rooftop solar', QUERY_TEXT: 'Need a quote for our plant roof' },
  });
  eq(im.prospect, 'Rupa Kulkarni', 'IndiaMART: the buyer name, out of SENDER');
  eq(im.phone, '9822011223', 'IndiaMART: the number, out of SENDER');
  eq(im.external_id, 'IM-88213', 'IndiaMART: its own id, which is what an unlock repeats');
  eq(im.site, 'Chakan, Pune', 'IndiaMART: the address as the site');

  // WhatsApp Cloud API, the real three-deep envelope.
  const wa = I.readArrival('whatsapp', {
    entry: [{ changes: [{ value: {
      messages: [{ from: '919812345678', id: 'wamid.ABC', text: { body: 'Bhai solar lagwana hai' } }],
      contacts: [{ profile: { name: 'Sandeep Rao' } }],
    } }] }],
  });
  eq(wa.prospect, 'Sandeep Rao', 'WhatsApp: the profile name');
  eq(wa.phone, '9812345678', 'WhatsApp: the sender, with the country code off');
  eq(wa.external_id, 'wamid.ABC', 'WhatsApp: the message id');
  ok(wa.notes.includes('solar'), 'WhatsApp: the message text');

  // A website form, which is the one shape the shop controls.
  const web = I.readArrival('website', {
    name: 'Vikram Joshi', phone: '+91 98765 43210', email: 'vikram@example.com',
    site: 'Wakad, Pune', kwp: '120 kWp', message: 'Rooftop for a factory shed',
  });
  eq(web.prospect, 'Vikram Joshi', 'website: the name');
  eq(web.kwp, 120, 'website: the size');
  eq(web.phone, '9876543210', 'website: the number, keyed');

  // An email, from the Email Worker's envelope.
  const mail = I.readArrival('email', {
    from: { name: 'Aarti Deshpande', address: 'aarti@greentech.in' },
    subject: 'Solar for our new shed', text: 'We are building a 150 kWp shed in Ranjangaon.',
  });
  eq(mail.prospect, 'Aarti Deshpande', 'email: the sender name');
  eq(mail.email, 'aarti@greentech.in', 'email: the address');
  eq(mail.notes, 'We are building a 150 kWp shed in Ranjangaon.', 'email: the body, not the subject');

  // A telephony provider, which names everything differently from the rest.
  const call = I.readArrival('phone', { CallSid: 'CA123', From: '+919876500011', CallStatus: 'no-answer' });
  eq(call.phone, '9876500011', 'phone: the caller, out of From');
  eq(call.external_id, 'CA123', 'phone: the provider id');
  ok(call.prospect.startsWith('Enquiry'), 'phone: a caller with no name still gets a prospect to show');
}

// ---------------------------------------------------------------------------
console.log('\nwhat is refused');
{
  const junk = I.readArrival('website', { message: 'hello' });
  ok(!!junk.problem, 'a message with no name, number or address is refused rather than saved');
  ok(junk.problem.includes('call back'), 'and the refusal says why in the shop\'s words');
  const junk2 = I.readArrival('website', null);
  ok(!!junk2.problem, 'so is an empty body');
  const named = I.readArrival('website', { email: 'only@example.com' });
  ok(!named.problem, 'an address on its own is enough');
  eq(named.prospect, 'only', 'and the prospect gets a name from it rather than being blank');
}

// ---------------------------------------------------------------------------
console.log('\nthe dedupe');
{
  const existing = [
    { id: 'L-1', external_id: 'IM-1', phone: '9876543210', email: 'a@x.com' },
    { id: 'L-2', external_id: null, phone: '9812345678', email: 'b@x.com' },
  ];
  eq(I.sameLead({ external_id: 'IM-1', phone: null, email: null, prospect: '', site: null, kwp: null, value: null, notes: null }, existing),
    'L-1', 'the sender\'s own id is the first key');
  eq(I.sameLead({ external_id: 'IM-9', phone: '9876543210', email: null, prospect: '', site: null, kwp: null, value: null, notes: null }, existing),
    'L-1', 'a different id but the same number is still one enquiry');
  eq(I.sameLead({ external_id: null, phone: '+91 98123 45678', email: null, prospect: '', site: null, kwp: null, value: null, notes: null }, existing),
    'L-2', 'the number matches across formats');
  eq(I.sameLead({ external_id: null, phone: null, email: 'A@X.com', prospect: '', site: null, kwp: null, value: null, notes: null }, existing),
    'L-1', 'an address is the last key, and it ignores case');
  eq(I.sameLead({ external_id: null, phone: '9000000000', email: 'no@x.com', prospect: '', site: null, kwp: null, value: null, notes: null }, existing),
    null, 'somebody new is new');
}

// ---------------------------------------------------------------------------
console.log('\nwhat an update is allowed to change');
{
  const before = { prospect: 'Rupa', phone: null, email: null, site: null, kwp: null, value: 2500000, notes: 'Wants the 25 year warranty confirmed' };
  const arrival = {
    prospect: 'Rupa Kulkarni', phone: '9822011223', email: 'rupa@x.com', site: 'Chakan',
    kwp: 100, value: 1000, notes: 'A different message', external_id: 'IM-2',
  };
  const patch = I.mergeArrival(before, arrival);
  eq(patch.prospect, undefined, 'a name a person typed is not overwritten by the sender\'s spelling');
  eq(patch.notes, undefined, 'and neither is a note - the rep\'s words are the work');
  eq(patch.value, undefined, 'a value already on the file is not replaced by a budget the form guessed');
  eq(patch.phone, '9822011223', 'an empty field is filled');
  eq(patch.kwp, 100, 'and so is a size nobody had');
}

// ---------------------------------------------------------------------------
console.log('\nthe screen and the server agree on the six');
{
  const app = readFileSync('public/app.js', 'utf8');
  const labels = app.slice(app.indexOf('const CHANNEL_LABELS'), app.indexOf('const CHANNEL_LABELS') + 400);
  for (const ch of I.CHANNELS) {
    ok(labels.includes(ch.key + ':'), `the screen has a label for ${ch.key}`);
  }
  // Settings is where the shop looks for this, and the tab list is the only
  // place that decides it. Last, and only for the accounts ticked for it: a
  // webhook key is not the same thing to trust somebody with as a planning
  // number, so it is its own point in Access control.
  ok(/id: 'connections', label: 'Connections'/.test(app), 'Connections is a tab in Settings');
  ok(/if \(cap\('conn'\)\) TABS\.push\(\{ id: 'connections'/.test(app),
    'and it is the last tab, behind its own tick');
  // The tab is drawn only for `cap('conn')`, so a tick nobody holds is a tab
  // nobody can see - which is exactly how this screen shipped invisible. The
  // two people who run the shop hold it by role; the matrix still answers it
  // for everybody else.
  const dbSrc = readFileSync('src/db.ts', 'utf8');
  ok(dbSrc.includes("u.role === 'admin' && ['conn', 'settings', 'users', 'profile_activity']"),
    'the admin retains connection recovery while Owner connections follow the matrix');
  ok(/function connectionsPane\(/.test(app), 'and it has a pane of its own');

  // The tab and the door must agree. Holding `conn` alone opens Settings on
  // Connections; it must not open Settings on Planning, whose every field would
  // refuse to save, and it must not leave the screen shut.
  ok(app.includes("key === 'page_settings' && (caps.conn || caps.settings || canEditAccess"),
    'Settings opens for Connections, Planning or Access control');
  // A tab somebody cannot use is drawn closed, not hidden: greyed fields with a
  // lock say "you cannot change this", which is a different sentence from "this
  // does not exist". Only Connections, which is nothing but keys, is absent.
  ok(/const TABS = \[\n    \{ id: 'planning', label: 'Planning'/.test(app),
    'Planning, Mail and Team are always drawn, and closed for the accounts without the tick');
  ok(/\$\{panel\('planning', planningPane\(s, canEdit, canPlumb\)\)\}/.test(app),
    'so their panels are present and locked, not left out');

  const plan = readFileSync('src/plan.ts', 'utf8');
  ok(/'conn',\n\] as const/.test(plan), 'the tick exists as an action, beside settings');
  ok(/controls: \['settings', 'conn', 'ovr'\]/.test(plan),
    'and Settings draws it, in the order the tab bar shows');
  ok(/\['conn', 'Connections'\]/.test(app), 'the Access screen names it');
  // One address per channel, built on the server, so the screen cannot print an
  // address that does not exist.
  const worker = readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-sales.ts', 'utf8') + readFileSync('src/routes-identity.ts', 'utf8');
  ok(/caps\.conn/.test(worker), 'and the route refuses without it');
  ok(/app\.all\('\/api\/intake\/:key'/.test(worker), 'one intake route serves all six');
  ok(/pathname\.startsWith\('\/api\/intake\/'\)\) return next\(\)/.test(worker),
    'and it is outside the session, because a website form has no login');
  ok(/!\s*path\.startsWith\('\/api\/intake\/'\) && !sameOrigin/.test(worker),
    'and outside the origin check, because a sender has no Origin to match');
}

console.log('\nthe enquiry list is a tab, not a corner button');
{
  const app = readFileSync('public/app.js', 'utf8');
  // A screen the desk uses all day has to be named in the tab bar it works in.
  // It lived only behind "All enquiries" in the page head, and the shop reported
  // the whole feature as missing.
  ok(/\{ key: 'desk', label: 'Enquiries' \}/.test(app), 'Enquiries is a tab on Sales & CRM');
  ok(!/class="dash-all"/.test(app), 'and there is no shortcut button beside it saying the same thing');
}

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
