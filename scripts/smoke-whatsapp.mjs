#!/usr/bin/env node
/**
 * A phone is a flaky thing to send to, and "sent" is not the same as "arrived".
 *
 * Three things a message channel owes the shop, and none of them existed:
 *
 *  1. **One retry.** A dropped connection is not a reason to tell a fitter that
 *     nothing was sent, and asking twice within the same send costs a second.
 *  2. **The truth when it still fails**, in the outbox row, with the option to
 *     mail those same words by hand - once, deliberately. Nothing becomes an
 *     email on its own: mail is for what somebody chose to mail, not a copy of
 *     every message that was ever queued.
 *  3. **What happened afterwards.** Meta posts `sent`, `delivered` and `read` to
 *     a URL; until now the row said "sent" for ever, and nobody knew whether a
 *     phone ever showed it. The webhook is signed, and the receipt is stored.
 *
 * Everything here runs against a real `wrangler dev`, with the provider faked by
 * a local server: the first attempt fails and the second succeeds, a number
 * ending in 0000 never works, and the receipts are posted with a real HMAC.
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
const PORT = 8846;
const PROVIDER_PORT = 8847;
const BASE = `http://127.0.0.1:${PORT}`;
const PROVIDER = `http://127.0.0.1:${PROVIDER_PORT}`;
const VERIFY = 'ars-verify-token';
const APPSECRET = 'ars-app-secret';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/* ── the provider, faked ────────────────────────────────────────────────── */
const seen = [];
let firstAttemptFailed = false;
const provider = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
    seen.push({ path: req.url, body, at: Date.now() });
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.url === '/resend') return send(200, { id: 'mail-1' });
    if (/\/messages$/.test(String(req.url || ''))) {
      const to = String(body.to || '');
      // A number that never joined: WhatsApp answers 4xx, and asking again is
      // the same answer. The row has to survive that too.
      if (to.endsWith('0000')) return send(400, { error: 'not_on_whatsapp' });
      // The ordinary flaky case: one timeout, then the message goes.
      if (!firstAttemptFailed) {
        firstAttemptFailed = true;
        return send(500, { error: 'temporary' });
      }
      return send(200, { messages: [{ id: 'wamid.ABC123' }] });
    }
    return send(404, {});
  });
});
await new Promise((r) => provider.listen(PROVIDER_PORT, '127.0.0.1', r));

/* ── the Worker, with the provider pointed at the fake ──────────────────── */
const state = mkdtempSync(join(tmpdir(), 'ars-wa-'));
const cfg = JSON.parse(readFileSync(join(ROOT, 'wrangler.dev.jsonc'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
cfg.name = 'ars-whatsapp-smoke';
cfg.main = join(ROOT, 'src', 'worker.ts');
cfg.assets = { ...(cfg.assets || {}), directory: join(ROOT, 'public') };
cfg.vars = {
  ...(cfg.vars || {}),
  WHATSAPP_URL: PROVIDER,
  WHATSAPP_TOKEN: 'test-token',
  WHATSAPP_PHONE_ID: '1234567890',
  WHATSAPP_VERIFY_TOKEN: VERIFY,
  WHATSAPP_APP_SECRET: APPSECRET,
  RESEND_URL: `${PROVIDER}/resend`,
  RESEND_API_KEY: 'test-resend-key',
};
writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));

const worker = spawn(NODE, [WRANGLER, 'dev', '--config', join(state, 'w.jsonc'),
  '--persist-to', join(state, 's'), '--port', String(PORT), '--ip', '127.0.0.1'],
{ cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = '';
worker.stdout.on('data', (d) => { log += d; });
worker.stderr.on('data', (d) => { log += d; });
const stopAll = () => {
  try { worker.kill('SIGTERM'); } catch { /* gone */ }
  try { provider.close(); } catch { /* gone */ }
  try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
};
process.on('exit', stopAll);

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

try {
  const setup = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({
    name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!',
  }) });
  const owner = cookieOf({ headers: setup.headers });
  const boot = (await api('/api/bootstrap', {}, owner)).json;
  ok(setup.status === 200 && !!owner, 'the workspace is set up');

  // The owner is the person we send to, so the number is theirs.
  await api(`/api/users/${encodeURIComponent(boot.me.sub)}`, {
    method: 'PATCH', body: JSON.stringify({ phone: '9890009011' }),
  }, owner);

  const putSettings = (patch) => api('/api/settings', {
    method: 'PUT', body: JSON.stringify({ ...(patch.base || boot.settings), ...patch.set }),
  }, owner);

  const withWhatsApp = await putSettings({ set: {
    notify: { ...boot.settings.notify, email: false, whatsapp: true, webhook: '' },
  } });
  ok(withWhatsApp.status === 200, 'WhatsApp is switched on', String(withWhatsApp.status));

  /* ── 1. one retry, and the provider's own id kept ─────────────────────── */
  console.log('\nwhen the first attempt drops');
  const test1 = await api('/api/notifications/test', { method: 'POST', body: '{}' }, owner);
  ok(test1.status === 200, 'a test message is queued and sent', String(test1.status));
  const msgCalls = seen.filter((s) => /\/messages$/.test(String(s.path || '')));
  ok(msgCalls.length === 2, 'the provider was asked twice, and the second time it went', `${msgCalls.length} calls`);
  ok(msgCalls.every((s) => s.body.type === 'text' && !!s.body.text?.body), 'the same message both times',
    msgCalls[0]?.body?.text?.body || '');

  const after1 = (await api('/api/bootstrap', {}, owner)).json;
  const sent1 = (after1.notifications || []).find((n) => n.channel === 'whatsapp' && n.status === 'sent');
  ok(!!sent1, 'the row says it went', JSON.stringify((after1.notifications || []).map((n) => [n.channel, n.status])));
  ok(!!sent1?.wa_id, 'and it kept the provider id a receipt will name', String(sent1?.wa_id || ''));
  ok(!sent1?.wa_status, 'no receipt yet, so nothing is claimed about the phone');

  /* ── 2. a number that will never work: no silent email ────────────────── */
  console.log('\nand when the number is not on WhatsApp');
  await api(`/api/users/${encodeURIComponent(boot.me.sub)}`, {
    method: 'PATCH', body: JSON.stringify({ phone: '9890000000' }),
  }, owner);
  const before = seen.filter((s) => s.path === '/resend').length;
  const test2 = await api('/api/notifications/test', { method: 'POST', body: '{}' }, owner);
  ok(test2.status === 200, 'the send is attempted', String(test2.status));
  const after2 = (await api('/api/bootstrap', {}, owner)).json;
  const failedRow = (after2.notifications || []).find((n) => n.channel === 'whatsapp' && n.status === 'failed');
  ok(!!failedRow, 'the row says it failed');
  ok(/WhatsApp returned/.test(failedRow?.error || ''), 'with the provider\'s own reason', failedRow?.error || '');
  ok(seen.filter((s) => s.path === '/resend').length === before,
    'and nothing was mailed behind anybody\'s back - a copy of every message is not a feature');

  /* ── 3. the words can be mailed by hand, once ─────────────────────────── */
  console.log('\nmailing those same words by hand');
  // Mail has to be switched on for that: handing a message to a channel the
  // workspace has not configured is a 400 with a way out, which is next.
  const offMail = await api(`/api/notifications/${encodeURIComponent(failedRow.id)}/resend`,
    { method: 'POST', body: JSON.stringify({ channel: 'email' }) }, owner);
  ok(offMail.status === 400 && offMail.json?.error === 'email_off',
    'with mail switched off it says so instead of pretending', offMail.json?.message || '');
  const now = (await api('/api/bootstrap', {}, owner)).json;
  await putSettings({ base: now.settings, set: {
    notify: { ...now.settings.notify, email: true, whatsapp: true, webhook: '' },
  } });
  const resend = await api(`/api/notifications/${encodeURIComponent(failedRow.id)}/resend`,
    { method: 'POST', body: JSON.stringify({ channel: 'email' }) }, owner);
  ok(resend.status === 200 && resend.json?.ok === true, 'the person can hand it to email',
    `HTTP ${resend.status} ${resend.json?.message || ''}`);
  const mailed = seen.filter((s) => s.path === '/resend');
  ok(mailed.length === 1, 'exactly one mail left', `${mailed.length}`);
  ok(/mailed instead of WhatsApp/i.test(JSON.stringify(mailed[0]?.body || {})),
    'and it says on its face where it came from');
  const after3 = (await api('/api/bootstrap', {}, owner)).json;
  const moved = (after3.notifications || []).find((n) => n.id === failedRow.id);
  ok(moved?.channel === 'email' && moved?.status === 'sent', 'the outbox row moves to the channel that carried it',
    `${moved?.channel} ${moved?.status}`);

  /* ── 4. what happened afterwards ──────────────────────────────────────── */
  console.log('\nand whether the phone ever showed it');
  const handshakeUrl = `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(VERIFY)}&hub.challenge=84213`;
  const yes = await api(handshakeUrl);
  ok(yes.status === 200 && yes.text.trim() === '84213', 'the handshake echoes Meta\'s challenge', yes.text.trim());
  const no = await api(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`);
  ok(no.status === 403, 'a wrong token gets nothing', String(no.status));

  const receipt = (status) => JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.ABC123', status, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }],
  });
  const unsigned = await api('/api/webhooks/whatsapp', { method: 'POST', body: receipt('delivered') });
  ok(unsigned.status === 401, 'a callback with no signature is refused', String(unsigned.status));

  const sign = (body) => 'sha256=' + createHmac('sha256', APPSECRET).update(body).digest('hex');
  const body = receipt('delivered');
  const delivered = await api('/api/webhooks/whatsapp', {
    method: 'POST', body, headers: { ...H, 'x-hub-signature-256': sign(body) },
  });
  ok(delivered.status === 200 && delivered.json?.kept === 1, 'a signed one is kept',
    `HTTP ${delivered.status} kept=${delivered.json?.kept}`);

  const afterR = (await api('/api/bootstrap', {}, owner)).json;
  const rowR = (afterR.notifications || []).find((n) => n.id === sent1.id);
  ok(rowR?.wa_status === 'delivered', 'and the outbox says delivered, not just sent', String(rowR?.wa_status || ''));

  const body2 = receipt('read');
  await api('/api/webhooks/whatsapp', { method: 'POST', body: body2, headers: { ...H, 'x-hub-signature-256': sign(body2) } });
  const afterRead = (await api('/api/bootstrap', {}, owner)).json;
  const rowRead = (afterRead.notifications || []).find((n) => n.id === sent1.id);
  ok(rowRead?.wa_status === 'read', 'and read when it is read', String(rowRead?.wa_status || ''));
} catch (e) {
  console.error('smoke threw:', e && (e.stack || e.message));
  console.error(log.slice(-1500));
  fails.push('threw');
}

if (fails.length) {
  console.error('\nFAIL - whatsapp and receipts:');
  fails.forEach((f) => console.error('  • ' + f));
  process.exit(1);
}
console.log('\nok - one retry, the truth when it fails, mail by hand, and receipts that arrive later');
process.exit(0);
