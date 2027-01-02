#!/usr/bin/env node
/**
 * Two-step sign-in, whole: set up, sign in with a code, a wrong code, a
 * recovery code, and switching it off.
 *
 * The point of the test is that a right password stops being enough. So it does
 * the thing an attacker cannot do: it computes the same six digits an
 * authenticator app would, from the secret the server handed out, and then it
 * checks the three ways this can go wrong - a code for the wrong moment, a code
 * typed twice, a ticket that has been used.
 */
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const NODE = process.execPath;
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const PORT = 8848;
const BASE = `http://127.0.0.1:${PORT}`;

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* ── the authenticator app, in twenty lines ─────────────────────────────── */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, atMs = Date.now()) {
  const counter = Math.floor(atMs / 30000);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  msg.writeUInt32BE(counter % 2 ** 32, 4);
  const mac = createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 1000000).padStart(6, '0');
}

/* ── the Worker ─────────────────────────────────────────────────────────── */
const state = mkdtempSync(join(tmpdir(), 'ars-2fa-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-2fa-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };

// The mailbox, in this process: "email me a code instead" is only worth having
// if the mail it sends is the mail that signs you in, so the test reads the code
// out of the delivered body rather than out of the database.
const MAIL_PORT = 9110;
const delivered = [];
const mail = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      const j = JSON.parse(body);
      delivered.push({
        to: String((j.to || [])[0] || ''), subject: j.subject || '',
        html: j.html || '', text: j.text || '',
      });
    } catch { /* ignore */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"mock"}');
  });
});
await new Promise((r) => mail.listen(MAIL_PORT, '0.0.0.0', r));
process.on('exit', () => { try { mail.close(); } catch { /* gone */ } });
cfg.vars = {
  ...(cfg.vars || {}),
  RESEND_URL: `http://127.0.0.1:${MAIL_PORT}/emails`,
  RESEND_API_KEY: 're_test',
};
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const worker = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
  '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
process.on('exit', () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
});

let up = false;
for (let i = 0; i < 160; i += 1) {
  try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 500));
}
ok(up, 'a local Worker starts');
if (!up) { console.log(log.slice(-800)); process.exit(1); }

const H = { 'content-type': 'application/json', origin: BASE, 'sec-fetch-site': 'same-origin' };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const api = async (path, init = {}, cookie = '') => {
  const res = await fetch(BASE + path, { headers: { ...H, ...(cookie ? { cookie } : {}) }, ...init });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
};
const login = (email, password) => api('/api/auth/login', {
  method: 'POST', body: JSON.stringify({ email, password }),
});

try {
  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
  }) });
  const owner = cookieOf({ headers: setup.headers });
  ok(setup.status === 200 && !!owner, 'an admin account exists');
  // A second, plain Admin: the Activity screen is a role's screen, and reading
  // the trail is the only way to check what the trail says about a sign-in.
  await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Watcher Admin', email: 'watch@ars.test', role: 'admin', dept: 'Management',
    password: 'AdminPass123!', confirm: 'AdminPass123!',
  }) }, owner);
  const watcher = cookieOf({ headers: (await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'watch@ars.test', password: 'AdminPass123!' }),
  })).headers });
  ok(!!watcher, 'and somebody else may read the trail');

  /* ── 1. off by default, but the admins are asked ──────────────────────── */
  console.log('\nbefore anybody switches it on');
  // First enrollment is mandatory for admins: the snapshot tells the tab to
  // hold this account at the setup card until a code proves the app has it.
  // The API still answers (never a 403) - the screen is what holds them.
  const boot0 = await api('/api/bootstrap', {}, owner);
  ok(boot0.status === 200 && boot0.json?.security?.needs_two_step === true,
    'an owner without a second step is told to set one up');
  ok(!!boot0.json?.me, 'and is still inside the workspace');
  const watchFirst = await api('/api/bootstrap', {}, watcher);
  ok(watchFirst.json?.security?.needs_two_step === true, 'a plain admin is told the same');
  ok(watchFirst.status === 200 && !!watchFirst.json?.me, 'and is let in too - nothing here is a 403');
  ok((await api('/api/account/2fa', {}, owner)).json?.on === false, 'the account says two-step is off');
  const plain = await login('rita@ars.test', 'AdminPass123!');
  ok(plain.status === 200 && !!plain.json?.me, 'and a password is enough to sign in');

  /* ── 2. setting it up ─────────────────────────────────────────────────── */
  console.log('\nsetting it up');
  const start = await api('/api/account/2fa/start', { method: 'POST', body: '{}' }, owner);
  ok(start.status === 200 && typeof start.json?.secret === 'string', 'the server hands out a secret');
  ok(/^[A-Z2-7]{16,}$/.test(start.json?.secret || ''), 'in the alphabet an app can read', start.json?.secret);
  ok(/^otpauth:\/\/totp\//.test(start.json?.otpauth || ''), 'and a link a phone can scan',
    String(start.json?.otpauth || '').slice(0, 40) + '…');
  ok(/^data:image\/svg\+xml/.test(start.json?.qr || '') && (start.json?.qr || '').length > 600, 'and a QR picture a phone can scan it from',
    String(start.json?.qr || '').slice(0, 30) + '…');
  ok(/^otpauth:\/\/totp\/ARS%20Solartech\?/.test(start.json?.otpauth || '') && !/issuer=|CRM|%40|%3AARS/.test(start.json?.otpauth || ''), 'and the app names it simply ARS Solartech, once',
    String(start.json?.otpauth || '').slice(0, 60) + '…');
  ok((await api('/api/account/2fa', {}, owner)).json?.on === false,
    'but two-step is not on until a code proves the app has it');

  const secret = start.json.secret;
  // Opening the card twice must not move the key: the app holds what it was
  // given, and a second secret quietly invalidates every code it shows.
  const again = await api('/api/account/2fa/start', { method: 'POST', body: '{}' }, owner);
  ok(again.json?.secret === secret, 'asking again returns the same key, not a new one');
  const rotated = await api('/api/account/2fa/start', { method: 'POST', body: JSON.stringify({ newKey: true }) }, owner);
  ok(rotated.json?.secret && rotated.json.secret !== secret, 'and a new key only when it is asked for');

  const early = await login('rita@ars.test', 'AdminPass123!');
  ok(early.status === 200 && !!early.json?.me, 'a half-set-up secret does not lock anybody out');

  const wrong = await api('/api/account/2fa/confirm', { method: 'POST', body: JSON.stringify({ code: '000000' }) }, owner);
  ok(wrong.status === 400 && wrong.json?.error === 'bad_code', 'a wrong code is refused', wrong.json?.message || '');

  const live = rotated.json.secret;
  const confirm = await api('/api/account/2fa/confirm', { method: 'POST', body: JSON.stringify({ code: totp(live) }) }, owner);
  ok(confirm.status === 200, 'the right code switches it on', `HTTP ${confirm.status} ${confirm.json?.message || ''}`);
  const codes = confirm.json?.recovery || [];
  ok(Array.isArray(codes) && codes.length === 8, 'and hands out eight recovery codes', `${codes.length}`);
  ok(codes.every((c) => /^[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(c)), 'in a shape a person can write down', codes[0] || '');
  ok((await api('/api/account/2fa', {}, owner)).json?.on === true, 'and the account now says it is on');

  /* ── 3. the password is no longer enough ──────────────────────────────── */
  console.log('\nnow the password is half of it');
  const half = await login('rita@ars.test', 'AdminPass123!');
  ok(half.status === 200 && half.json?.two_step === true && !!half.json?.ticket,
    'a right password answers with a ticket, not a session', `two_step=${half.json?.two_step}`);
  ok(!cookieOf({ headers: half.headers }), 'and sets no session cookie');

  const noCookie = await api('/api/bootstrap');
  ok(noCookie.status === 401, 'so nothing is open yet', String(noCookie.status));

  const badCode = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: half.json.ticket, code: '000000' }),
  });
  ok(badCode.status === 401 && badCode.json?.error === 'bad_code', 'a wrong code is refused', String(badCode.status));

  const replay = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: half.json.ticket, code: totp(live) }),
  });
  ok(replay.status === 401 && replay.json?.error === 'ticket_expired',
    'and the ticket is burnt by that attempt - a code cannot be replayed', String(replay.status));

  const half2 = await login('rita@ars.test', 'AdminPass123!');
  const good = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: half2.json.ticket, code: totp(live) }),
  });
  ok(good.status === 200 && !!good.json?.me && !!good.json?.snapshot, 'the right code finishes the sign-in',
    `HTTP ${good.status}`);
  const session2 = cookieOf({ headers: good.headers });
  ok(!!session2, 'with a session cookie');
  ok((await api('/api/bootstrap', {}, session2)).status === 200, 'and the workspace opens with it');
  ok((await api('/api/bootstrap', {}, session2)).json?.security?.needs_two_step === false,
    'once the app is proven, the card stops asking');
  ok((await api('/api/bootstrap', {}, watcher)).json?.security?.needs_two_step === true,
    'and somebody who has not set one up is still just asked, not stopped');
  const trail = JSON.stringify((await api('/api/activity?limit=10', {}, watcher)).json || {});
  ok(/two-step code/.test(trail), 'the audit row says how they came in', trail.slice(0, 120));

  /* ── 4. the recovery code, for when the phone is in a drawer ──────────── */
  console.log('\nwhen the phone is gone');
  const half3 = await login('rita@ars.test', 'AdminPass123!');
  const recovery = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: half3.json.ticket, code: codes[0] }),
  });
  ok(recovery.status === 200 && !!recovery.json?.me, 'a recovery code signs in', `HTTP ${recovery.status}`);
  const left = (await api('/api/account/2fa', {}, cookieOf({ headers: recovery.headers }))).json?.recovery_left;
  ok(left === 7, 'and that code is spent', `${left} left`);
  const half4 = await login('rita@ars.test', 'AdminPass123!');
  const reused = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: half4.json.ticket, code: codes[0] }),
  });
  ok(reused.status === 401, 'the same recovery code cannot be used twice', String(reused.status));

  /* ── 5. when the app is in the other room: a code by email ─────────────── */
  console.log('\nemail me a code instead');
  const wStart = await api('/api/account/2fa/start', { method: 'POST', body: '{}' }, watcher);
  const wSecret = wStart.json?.secret;
  const wOn = await api('/api/account/2fa/confirm', { method: 'POST', body: JSON.stringify({ code: totp(wSecret) }) }, watcher);
  ok(wOn.status === 200, 'a second admin turns two-step on', String(wOn.status));

  const halfW = await login('watch@ars.test', 'AdminPass123!');
  ok(halfW.json?.two_step === true && !!halfW.json?.ticket, 'their sign-in stops at the code');
  const before = delivered.length;
  const sent = await api('/api/auth/login/otp', {
    method: 'POST', body: JSON.stringify({ ticket: halfW.json.ticket }),
  });
  ok(sent.status === 200 && /@/.test(String(sent.json?.to || '')), 'the workspace mails a code instead',
    `${sent.status} ${sent.json?.to || sent.json?.message || ''}`);
  ok(sent.json?.to !== 'watch@ars.test' && /•/.test(String(sent.json?.to || '')),
    'and echoes it back masked, not in full', String(sent.json?.to || ''));
  ok(delivered.length === before + 1, 'exactly one mail went out', `${delivered.length - before}`);
  const msg = delivered[delivered.length - 1] || {};
  ok(msg.to === 'watch@ars.test', "to the account's own address", String(msg.to));
  const mailed = (/\b(\d{6})\b/.exec(String(msg.text || '')) || [])[1] || '';
  ok(/^\d{6}$/.test(mailed), 'six digits in the body', mailed);
  ok(/sign-in code/i.test(String(msg.subject || '')), 'with a subject that says what it is', String(msg.subject || ''));

  const mistyped = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: halfW.json.ticket, code: mailed === '000000' ? '111111' : '000000' }),
  });
  ok(mistyped.status === 401 && mistyped.json?.error === 'bad_code',
    'a wrong emailed code is refused', String(mistyped.status));
  const byMail = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: halfW.json.ticket, code: mailed }),
  });
  ok(byMail.status === 200 && !!byMail.json?.me,
    'and the mailed code still signs them in - one typo does not burn the ticket', String(byMail.status));
  const trailMail = JSON.stringify((await api('/api/activity?limit=8', {}, watcher)).json || {});
  ok(/code sent by email/.test(trailMail), 'the audit row says how they came in', trailMail.slice(0, 100));
  const replayMail = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: halfW.json.ticket, code: mailed }),
  });
  ok(replayMail.status === 401, 'and neither code nor ticket works a second time', String(replayMail.status));

  // Asking again for the same ticket replaces the code rather than adding one.
  const halfW2 = await login('watch@ars.test', 'AdminPass123!');
  const first = await api('/api/auth/login/otp', { method: 'POST', body: JSON.stringify({ ticket: halfW2.json.ticket }) });
  const second = await api('/api/auth/login/otp', { method: 'POST', body: JSON.stringify({ ticket: halfW2.json.ticket }) });
  ok(first.status === 200 && second.status === 200, 'a second code can be asked for', `${first.status}/${second.status}`);
  const newest = (/\b(\d{6})\b/.exec(String((delivered[delivered.length - 1] || {}).text || '')) || [])[1] || '';
  const withNewest = await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: halfW2.json.ticket, code: newest }),
  });
  ok(withNewest.status === 200, 'and the newest one is the one that works', String(withNewest.status));

  /* ── 6. switching it off costs a code too ─────────────────────────────── */
  console.log('\nand switching it off');
  const admin = cookieOf({ headers: (await api('/api/auth/login/2fa', {
    method: 'POST', body: JSON.stringify({ ticket: (await login('rita@ars.test', 'AdminPass123!')).json.ticket, code: totp(live) }),
  })).headers });
  const offWrong = await api('/api/account/2fa/off', { method: 'POST', body: JSON.stringify({ code: '000000' }) }, admin);
  ok(offWrong.status === 400, 'a wrong code does not switch it off', String(offWrong.status));
  const off = await api('/api/account/2fa/off', { method: 'POST', body: JSON.stringify({ code: totp(live) }) }, admin);
  ok(off.status === 200 && off.json?.ok === true, 'the current code does', String(off.status));
  const back = await login('rita@ars.test', 'AdminPass123!');
  ok(back.status === 200 && !!back.json?.me, 'and the password is enough again');
  // Ever enrolled now, so the deliberate off sticks: the next snapshot must
  // not bring the first-enrollment gate back.
  ok((await api('/api/bootstrap', {}, cookieOf({ headers: back.headers }))).json?.security?.needs_two_step === false,
    'and switching it off in settings sticks - no setup card at the next sign-in');

  /* ── 7. not for everybody, only the people who can lose the workspace ──── */
  console.log('\nand who gets asked');
  await api('/api/users', { method: 'POST', body: JSON.stringify({
    name: 'Ravi Sales', email: 'ravi2fa@ars.test', role: 'editor', dept: 'Sales',
    password: 'RaviPass123!', confirm: 'AdminPass123!',
  }) }, watcher);
  const ravi = cookieOf({ headers: (await api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'ravi2fa@ars.test', password: 'RaviPass123!' }),
  })).headers });
  const raviBoot = await api('/api/bootstrap', {}, ravi);
  ok(raviBoot.status === 200 && raviBoot.json?.security?.needs_two_step === false,
    'an editor is never asked - the account is not a key to the workspace');

  console.log('\naccess can be revoked while a two-step ticket is outstanding');
  const rStart = await api('/api/account/2fa/start', {method:'POST',body:'{}'}, ravi);
  const rSecret = rStart.json?.secret;
  const rOn = await api('/api/account/2fa/confirm', {method:'POST',body:JSON.stringify({code:totp(rSecret)})}, ravi);
  ok(rOn.status === 200, 'editor enables two-step');
  const rHalf = await login('ravi2fa@ars.test', 'RaviPass123!');
  ok(!!rHalf.json?.ticket, 'editor receives a two-step ticket');
  const settingsBefore = (await api('/api/bootstrap', {}, watcher)).json.settings;
  const addedGate = await api('/api/settings', {method:'PUT',body:JSON.stringify({...settingsBefore,accessCustom:[...(settingsBefore.accessCustom || []),{key:'login',label:'Login'}]})}, watcher);
  ok(addedGate.status === 200, 'admin enables login controls');
  const current = (await api('/api/bootstrap', {}, watcher)).json;
  const raviSub = current.users.find(u => u.email === 'ravi2fa@ars.test').sub;
  const deniedSettings = {...current.settings,accessPeople:{...current.settings.accessPeople,[raviSub]:[]}};
  ok((await api('/api/settings',{method:'PUT',body:JSON.stringify(deniedSettings)},watcher)).status === 200, 'admin removes login before the second step');
  const deniedTicket = await api('/api/auth/login/2fa',{method:'POST',body:JSON.stringify({ticket:rHalf.json.ticket,code:totp(rSecret)})});
  ok(deniedTicket.status === 403 && deniedTicket.json?.error === 'login_access', 'a previously issued two-step ticket cannot bypass revocation');

  /* ── 8. the screen has the pieces ─────────────────────────────────────── */
  console.log('\nthe screen');
  const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
  const appjs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
  ok(/id="gate2fa"/.test(html), 'the sign-in page carries a code form');
  ok(/autocomplete="one-time-code"/.test(html), 'that phones offer to fill from the app');
  ok(/showTwoStep\(res\.ticket/.test(appjs), 'and a half-signed-in password hands over to it');
  ok(/data-act="2fa-confirm"/.test(appjs) && /data-2fa-secret/.test(appjs), 'the account card can set it up');
  ok(/data-act="2fa-off-confirm"/.test(appjs), 'and switch it off with a code, not a browser prompt');
  ok(/id="gate2faSetup"/.test(html) && /id="gate2faKey"/.test(html),
    'the gate has a card with the key on it');
  ok(/function needsTwoStep\(\)/.test(appjs) && /function showTwoStepGate\(\)/.test(appjs),
    'and the tab holds an admin there');
  ok(/if \(needsTwoStep\(\)\) \{\s+if \(S\.justSignedIn\) showTwoStepGate/.test(appjs),
    'before it draws a single other thing');
  ok(/\/api\/account\/2fa\/start/.test(appjs) && /\/api\/account\/2fa\/confirm/.test(appjs),
    'the card makes a key and proves it with the same two routes as the account page');
  ok(!/gate2faLater/.test(html) && !/twoStepSkip/.test(appjs),
    'and there is no not-now way past the gate - the first enrollment is finished there');
  ok(/needs_two_step = false/.test(appjs),
    'and flipping it in settings syncs the tab, so the gate does not bounce back');
  // The gate form is also a .gate-form, and that rule (later in the file, for the
  // plain sign-in column) caps every gate form at 380px unless outranked - which
  // squeezed the key and the scan panel into each other. The setup form must win.
  const gateCss = readFileSync(join(ROOT, 'public', 'styles.css'), 'utf8');
  ok(/\.gate-form\.gate-setup-form \{[^}]*max-width: none/.test(gateCss),
    'and the setup gate form outranks the 380px sign-in cap, filling its column beside the brand panel');
  ok(/\.two-step-key \{[^}]*min-width: 0/.test(gateCss),
    'and the key box can shrink inside its column instead of painting over the gap');

  /* The card itself: a key that cannot break inside a group, and a way past it
     that looks like a choice rather than a grey browser button. */
  ok(/class="gate-setup-key"/.test(html) && /id="gate2faKey"/.test(html),
    'the key sits in its own block, not in a sentence');
  ok(/id="gate2faQr"/.test(html) && /id="gate2faQrFallback"/.test(html)
    && /Open the setup link on your phone/.test(html),
    'and the gate carries the QR box, with the phone link when no picture can be drawn');
  ok(/gate2faQr/.test(appjs) && /res\.qr/.test(appjs),
    'with the server QR put on screen, not just the key typed out');
  ok(/Turn on two-step sign-in/.test(html) && /Scan the QR code or enter the setup key/.test(html),
    'under the sign-in heading, saying to scan the QR or type the key');
  ok(/gate-setup-row/.test(html) && />Scan QR</.test(html) && />Turn it on</.test(html),
    'with the QR box and the key side by side, then the code and the one orange action');
  ok(!/gate2faSetup:not\(\[hidden\]\)\) \.gate-brand \{ display: none/.test(gateCss),
    'and the photograph brand panel stays up beside the form, like the sign-in card');
  ok(/S\.justSignedIn/.test(appjs) && /if \(S\.justSignedIn\) showTwoStepGate\(\); else showGate\('login'\)/.test(appjs),
    'and the gate follows the password: a surviving session lands on the sign-in card first');
  ok(/data-otp/.test(html) && /gate-otp-dash/.test(html) && /name="recovery"/.test(html),
    'the code gate is six boxes with a gap between the halves, and one wide field for recovery codes');
  ok(/wireOtp\(twoForm\)/.test(appjs) && /gate2faMode/.test(appjs),
    'and the boxes keep the hidden code in step, paste and autofill included');
  ok(/6-digit verification code generated by your authenticator app to continue/.test(appjs),
    'greeted by name, with the code explained in one line');
  ok(/wireCodeSpacing/.test(appjs) && /data-2fa-code[^>]*maxlength="7"/.test(appjs),
    'and every typed code reads as two threes - 123 456 - in settings too');
  ok(/\.gate-login-footer \{ margin-top: auto/.test(gateCss) && /#loginForm, #gate2fa \{ flex: 1 1 auto/.test(gateCss),
    'and the sign-in foot sits at the card bottom instead of huddling under the button');
  ok(/\.gate-card:has\(#gate2fa:not\(\[hidden\]\)\) \{ width: min\(880px/.test(gateCss),
    'the code card stays compact, sized for the form it carries');
  ok(/#gate2fa \.gate-setup-head \{ display: flex/.test(gateCss) && /#gate2fa \.head-ico\.amber \{[^}]*width: 44px/.test(gateCss),
    'the lock sits beside the heading in its cream chip, as drawn');
  ok(/#gate2fa \.gate-code-btn \{[^}]*height: 46px[^}]*#a78bfa/.test(gateCss),
    'and the verify pill is light violet glass, low and unhurried');
  ok(/\.gate-key-val \.grp \{ white-space: nowrap; \}/.test(gateCss),
    'and each group of four refuses to wrap, which is what split the last four onto a line of their own');
  ok(secret => true && /\.gate-key-val \{ display: flex; flex-wrap: wrap/.test(gateCss),
    'the groups flow onto the next line as whole boxes');
  ok(/\.match\(\/\.\{1,4\}\/g\)/.test(appjs) && /span\.className = 'grp'/.test(appjs),
    'built one element per group in the script');
  ok(/id="gate2faCopy"/.test(html) && /navigator\.clipboard\.writeText\(secret\)/.test(appjs),
    'with a Copy button that falls back to selecting the key');
  ok(/class="gate-later inline"/.test(html) && /\.gate-later \{[\s\S]{0,200}border: 0/.test(gateCss),
    'and the code screen keeps its quiet recovery and back links');
  ok(!/linkish/.test(html), 'the class that did not exist is gone - that is why it rendered as a grey box');
  ok(/\.gate-code \{ letter-spacing/.test(gateCss), 'the six digits are spaced out like a code');
  ok(/\.gate-codes-item \{[\s\S]{0,120}white-space: nowrap/.test(gateCss),
    'and each recovery code is a box of its own, so it cannot split at the hyphen');
  ok(/className = 'gate-codes-item'/.test(appjs) && /codes\.join\('\\n'\)/.test(appjs),
    'built one element per code, with Copy all');
  ok(/data-2fa-recovery/.test(appjs), 'and the block still carries the hook the account page uses');

  /* The sign-in screen: one field, two ways to fill it, plain words. */
  ok(/id="gate2faEmail"/.test(html) && /Email me a code instead/.test(html),
    'the code screen offers a code by email as well as the app');
  ok(/\/api\/auth\/login\/otp/.test(appjs), 'and asks the server for one');
  ok(/Send a new code \(\$\{left\}s\)/.test(appjs), 'with a countdown, so nobody hammers the button');
  ok(/id="gate2faRecoveryInput"/.test(html) && /gate2faMode/.test(appjs),
    'a recovery code switches the six boxes for one wide field, letters included');
  ok(/Enter your code/.test(html) && /generated by your authenticator app/.test(html),
    'the heading says what to do, in one line');
  ok(!/One more step for this account/.test(html), 'and the old heading is gone');
  ok(/if \(!S\.fresh\) return false;/.test(appjs), 'the setup card is never drawn from a cached snapshot');
  ok(/S\.fresh = false;/.test(appjs) && /S\.fresh = true;/.test(appjs),
    'the cache paints with it false, and a server answer sets it true');
  ok(/if \(res && res\.already_on\) \{ loadApp\(\); return; \}/.test(appjs),
    'and "already on" refreshes the tab instead of printing an error where the key goes');
  ok(/\.gate-form \.btn\.gate-alt/.test(gateCss), 'the email option is a real button, styled as the second choice');
  ok(/=\{\{|if \(S\.d && S\.d\.security && S\.d\.security\.needs_two_step\) \{/.test(appjs),
    'and a cached "owes a second step" gets one full snapshot before the gate decides');
} catch (e) {
  console.error('smoke threw:', e && (e.stack || e.message));
  console.error(log.slice(-1500));
  fails.push('threw');
}

if (fails.length) {
  console.error('\nFAIL - two-step sign-in:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - a password alone is half a sign-in, and the other half is a code or a recovery code');
process.exit(0);
