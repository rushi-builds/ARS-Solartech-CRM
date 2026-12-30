#!/usr/bin/env node
/**
 * The password in a welcome mail, and the one rule behind it.
 *
 * The shop's rule is a single line - first name, capital letter, `@123` - and it
 * is the whole reason nobody types a password anywhere any more. For the rule to
 * be worth printing it has to be the password the account actually carries, so
 * what this file proves is the agreement between the two:
 *
 *   · the rule itself, on real names (and on a name that is missing);
 *   · the mail prints that word beside the login id, once, with the keep-safe line;
 *   · every sender - one person, the batch, a fresh account - sets the account to
 *     the same word it mails, in that order, so the mail can never lie;
 *   · the owner's own account is mailed too, with a code instead of a password;
 *   · the answer to the sender carries the status, never another person's word.
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const appJs = readFileSync('public/app.js', 'utf8');
const worker = readFileSync('src/routes-identity.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-comms.ts', 'utf8');

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const load = async (entry) => {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm',
    platform: 'neutral', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};

/* ── 1. the rule ───────────────────────────────────────────────────────── */
console.log('one rule, and it reads the name the shop already writes');
const { standardPassword, typedPasswordProblem, passwordProblem } = await load('src/auth.ts');
{
  ok(standardPassword('Amit Pawar') === 'Amit@123', 'first name, capital letter, @123', standardPassword('Amit Pawar'));
  ok(standardPassword('ktm') === 'Ktm@123', 'a name typed in lower case is tidied, not copied', standardPassword('ktm'));
  ok(standardPassword('RUSHIKESH') === 'Rushikesh@123', 'and so is one typed in capitals', standardPassword('RUSHIKESH'));
  ok(standardPassword('Rahul-sharma') === 'Rahul@123', 'a hyphenated name gives the first word', standardPassword('Rahul-sharma'));
  ok(standardPassword('', 'info@arssolartech.co.in') === 'Info@123',
    'no name: the address in front of the @ does the job', standardPassword('', 'info@arssolartech.co.in'));
  ok(standardPassword('', '') === 'User@123', 'and with neither, a word that cannot crash the create', standardPassword('', ''));
  ok(standardPassword('  ', '  ') === 'User@123', 'blank whitespace is not a name', standardPassword('  ', '  '));
  ok(/^[A-Z]/.test(standardPassword('amit pawar')), 'always a capital at the front, so the mail reads like a name');
  ok(standardPassword('Amit').endsWith('@123'), 'and always the same tail, so one line explains every account');
}

/* ── 2. the mail prints the word it was handed ─────────────────────────── */
console.log('\nthe mail carries one password, beside the login it belongs to');
const { buildWelcomeMail } = await load('src/mail.ts');
{
  const m = buildWelcomeMail({
    to: 'amit@arssolartech.com', name: 'Amit Pawar', email: 'amit@arssolartech.com',
    role: 'editor', dept: 'Design', origin: 'https://cloud.arssolartech.co.in',
    password: 'Amit@123', code: null, codeMinutes: 30, cc: '',
    sentBy: 'ARS Solartech <noreply@arssolartech.co.in>', addedBy: 'Rushikesh',
    firm: 'ARS Solartech', day: '2026-11-21',
  });
  ok(m.html.includes('Amit@123'), 'the word is in the card');
  ok((m.html.match(/Amit@123/g) || []).length === 1, 'exactly once, so it cannot be scraped twice',
    String((m.html.match(/Amit@123/g) || []).length));
  ok(m.html.includes('amit@arssolartech.com'), 'and the login id is right beside it');
  ok(/Keep your credentials safe/.test(m.html), 'with the line that says what to do with it');
  ok(!/\{\{/.test(m.html), 'no unfilled placeholder survived into the mail');
  ok(m.text.includes('Amit@123'), 'the plain-text copy carries it too, for a client that hides HTML');
  ok(m.text.includes('amit@arssolartech.com'), 'and the login id beside it');

  // The owner's own account gets its welcome like everybody else - it is just
  // never handed a password by a batch, because that login must not depend on a
  // mailbox. It is the shape of the way in that changes, not whether it is mailed.
  const batchWords = worker.slice(worker.indexOf("app.post('/api/mail/welcome'"));
  ok(/const root = isRootAdmin\(u, c\.env\)/.test(batchWords), 'the batch names the owner account');
  ok(/if \(!root\) await setPassword\(db, u\.sub/.test(batchWords),
    'and leaves its stored password alone');
  ok(!/keeps its own password|status: 'skipped'/.test(batchWords),
    'no account is stepped past for being the owner');
  ok(/status: r\.status/.test(batchWords), 'everyone on the list is mailed, and reported per person');
}

/* ── 3. every sender sets the account before it mails ──────────────────── */
console.log('\nthe account is set to the word the mail prints, in that order');
{
  const route = worker.slice(worker.indexOf("app.post('/api/users/:sub/welcome'"), worker.indexOf("app.get('/api/mail/welcome/preview'"));
  const set = route.indexOf('await setPassword(');
  const mail = route.indexOf('await sendWelcome(');
  ok(set > -1 && mail > -1 && set < mail, 'one person: the password is set first, then mailed',
    `set@${set} mail@${mail}`);
  ok(/const password = root \? '' : standardPassword\(target\.name, target\.email\)/.test(route),
    'and it is the rule, from the one place the rule lives');
  ok(/password,/.test(route) && /typedPassword: !root/.test(route),
    'the builder is told a real word is being carried - except for the owner, who gets a code');
  ok(!/protected_account/.test(route) && !/keeps its own password/.test(route),
    'the owner account is no longer refused its welcome');
  ok(!/welcomeDraft|sealed/.test(route), 'and nothing is written down to be sent later');

  const batch = worker.slice(worker.indexOf("app.post('/api/mail/welcome'"));
  const bSet = batch.indexOf('await setPassword(db, u.sub');
  const bMail = batch.indexOf('await sendWelcome(');
  ok(bSet > -1 && bMail > -1 && bSet < bMail, 'the batch: set first, mailed second, per person', `set@${bSet} mail@${bMail}`);
  ok(/standardPassword\(u\.name, u\.email\)/.test(batch), 'through the same rule, so nobody gets a second pattern');
  ok(/setWelcomePending\(db, u\.sub, true\)/.test(batch),
    'a refused send stays owed, so the strip on Users still names that person');

  const create = worker.slice(worker.indexOf("app.post('/api/users'"), worker.indexOf("app.patch('/api/users/:sub'"));
  ok(/standardPassword\(/.test(create), 'a new account gets the rule when no password is typed');
  ok(/const password = givenPassword \|\| standardPassword\(name, email\)/.test(create),
    'and a password typed on purpose still wins, so an admin is not boxed in');

  // The account that could not be created, with eleven characters in the field
  // that said "at least 8": the browser left the rule's own word to the server,
  // and the server measured the empty request instead of the rule.
  ok(passwordProblem(undefined) === 'Password must be at least 8 characters',
    'measuring an absent password is what said "at least 8 characters"');
  ok(typedPasswordProblem(undefined) === null, 'an absent password is not a weak one');
  ok(typedPasswordProblem('') === null && typedPasswordProblem('   ') === null, 'nor is a blank one');
  ok(typedPasswordProblem('Vishal@123') === null, 'and the word the rule fills in passes when it is typed');
  ok(typedPasswordProblem('abc') === 'Password must be at least 8 characters',
    'a typed password that is really short is still refused');
  ok(/typedPasswordProblem\(givenPassword\)/.test(create),
    'the create route measures only a password that was given');

  // The whole case from the screenshot, in one line: the field shows the rule's
  // word for Vishal Patil, the browser sends no password, and the server accepts
  // the request and sets exactly the word that was on screen.
  ok(standardPassword('Vishal Patil', 'support@arsolartech.com') === 'Vishal@123',
    'Vishal Patil reads Vishal@123 in the field', standardPassword('Vishal Patil'));
  ok(typedPasswordProblem(undefined) === null && standardPassword('Vishal Patil') === 'Vishal@123',
    'so leaving it alone creates the account with that word, instead of a password error');
}

/* ── 4. the screen asks for nothing ────────────────────────────────────── */
console.log('\nnothing on the screen asks a human to invent a password');
{
  // The field is back, because the office asked for it: pre-filled by the rule,
  // never required, and stepped aside the moment somebody types their own.
  const addForm = appJs.slice(appJs.indexOf('function addUserModal'), appJs.indexOf('function customRoleModal'));
  ok(/name="password"[^>]*data-auto-pw-input/s.test(addForm), 'the Add-user form carries a password field');
  ok(!/name="password"[^>]*required/.test(addForm), 'which nobody has to fill in');
  ok(/data-auto-pw-input/.test(addForm), 'it is pre-filled by the rule, beside the name');
  ok(/const autoPwField = form\.querySelector\('\[data-auto-pw-input\]'\)/.test(appJs)
    && /autoPwField\.value = standardPassword\(/.test(appJs),
    'the word in it follows the name, and stops following once it is typed over');
  ok(/function standardPassword\(/.test(appJs), 'the screen can say the rule before the send');
  const person = appJs.slice(appJs.indexOf("'welcome-person'"), appJs.indexOf("'mail-logs'"));
  ok(!/password.*required/.test(person), 'the per-person button asks for no password');
  ok(!/modal\(/.test(person), 'and does not open a form at all: the rule already knows the word');
  ok(/\/welcome`/.test(person), 'it still posts to that person, and only that person');
  ok(/data-act="welcome-all"/.test(appJs), 'the batch has one button of its own');
  ok(/data-notify="holdWelcome"/.test(appJs), 'and one switch decides whether new accounts are mailed at once');
  ok(!/welcomeMessage/.test(appJs) || !/data-notify="welcomeMessage"/.test(appJs),
    'the words are not editable on the screen any more');
  const fromDom = appJs.slice(appJs.indexOf('function mailNotifyFromDom'), appJs.indexOf('const MAIL_TOGGLES'));
  ok(/welcomePassword: true/.test(fromDom), 'and the password can never be switched out of a welcome by a stored setting');
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
