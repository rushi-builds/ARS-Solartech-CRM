/**
 * Identity routes: sign-in and session lifecycle, the people
 * directory and profile reads, account 2FA, welcome, and
 * session revocation.
 *
 * Extracted from worker.ts (routes slice R3). Each register
 * function is called from worker.ts at exactly the position its
 * handlers used to occupy, so global route registration order is
 * unchanged. Handlers are verbatim.
 */
import type { Hono } from 'hono';
import type { Ctx } from './worker';
import { resolveStageTeam } from './assign';
import {
  LOGIN_FAILS, LOGIN_MAX_FAILS, LOGIN_OTP_MAX_SENDS, LOGIN_OTP_MAX_TRIES, LOGIN_OTP_TTL_MS, RESET_MAX_SENDS_PER_HOUR, RESET_MAX_TRIES, clearSessionCookie, completeSignIn, confirmPromotion, describeAgent, hashPassword, issueResetCode, loginBlocked, loginFailCount, maySignIn, newRecoveryCode, newTotpSecret, noteLoginFail, otpauthQr, otpauthUrl, passwordProblem, readSessionToken, resetAskAllowed, resetCode, sameOrigin, sameSecret, sendWelcome, sha256, standardPassword, startSession, totpVerify, typedPasswordProblem, validEmail, verifyPassword,
} from './auth';
import { mailOrigin, siteOrigin } from './cron';
import {
  assignStage, bumpLoginEmailCode, can, canEditAccess, capabilities, cleanDeptList, consumeLoginTicket, createAccessRequest, createLoginTicket, createUser, dashboard, decideAccessRequest, deleteSession, deleteUserAccount, departmentsOf, disableTotp, enableTotp, findUserByEmail, getAccessRequest, getLoginEmailCode, getSettings, getTwoStep, getUser, isDeptSuperAdmin, isRootAdmin, listAccessRequests, listAllSessions, listUserSessions, listUsers, logEvent, loginEmailCodesSince, noUsersYet, peekLoginTicket, purgeSessions, putLoginEmailCode, revokeOtherSessions, revokeSession, saveSettings, sessionUser, setMailPref, setPassword, setPhoto, setTotpSecret, setWelcomePending, spendLoginEmailCode, spendRecovery, takeLoginTicket, touchSession, touchSignIn, updateUser, workload,
} from './db';
import type { Role, User } from './db';
import { deliverMail } from './docs';
import type { Env } from './env';
import { date, deptName, str } from './helpers';
import { guard, jsonBody } from './http-helpers';
import { replyAddress, sendMail, senderFor } from './mail-send';
import { muteInSettings, notifyUser, unmuteInSettings } from './notify';
import { PAGES, STAGE_META, foldDept, sameDept, todayISO } from './plan';
import type { Settings, StageKey } from './plan';
import { PHOTO_MAX_CHARS, customUrlValue, instagramHandle, linkedinHandle, teamsHandle } from './profile';
import { receipt } from './receipt';
import { derivedData, escalations } from './roster';
import { registerOrderCoreRoutes } from './routes-orders';
import { leadIsOpen, leadSourceLabel, leadStageLabel, lostReasonLabel } from './sales';
import { ensureSchemaOnce } from './schema';
import { ROLES, deptChoicesFor, roleValue, snapshot } from './snapshot';
import { checkLogin, clearLoginFailures, noteLoginFailure, throttleMessage } from './throttle';
import { clearLoginFails } from './auth';

export function registerAuthRoutes(app: Hono<Ctx>) {
// Tells the login page whether it should show "create the admin account".
app.get('/api/auth/state', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  return c.json({ needsSetup: await noUsersYet(c.env.DB) });
});

// Only the public Everyone tick, never user-specific permissions or identity.
// Everyone is the intersection of the active floors shown on the access card;
// it is not a separate persisted switch. Individual access is checked at login.
app.get('/api/auth/sign-in-status', async (c) => {
  const revRow = await ensureSchemaOnce(c.env.DB);
  const settings = await getSettings(c.env.DB, revRow?.n, revRow?.events_seq);
  c.header('Cache-Control', 'no-store');
  if (!(settings.accessCustom || []).some((item) => item.key === 'login')) return c.json({ everyoneSignIn: true });
  const users = (await listUsers(c.env.DB)).filter((u) => u.active !== 0);
  const rules = settings.accessDept || {};
  const floors = new Set<string>();
  for (const name of [...Object.keys(rules), ...users.flatMap((u) => departmentsOf(u))]) {
    const key = foldDept(name).toLowerCase();
    if (key && !/^(super[\s_-]*admin|admin)$/i.test(key)) floors.add(key);
  }
  const everyoneSignIn = floors.size > 0 && [...floors].every((floor) => {
    const rule = Object.entries(rules).find(([name]) => foldDept(name).toLowerCase() === floor);
    if (rule && Array.isArray(rule[1])) return rule[1].includes('login');
    return users.some((u) => departmentsOf(u).some((d) => foldDept(d).toLowerCase() === floor)
      && ((settings.access || {})[u.role] || []).includes('login'));
  });
  return c.json({ everyoneSignIn });
});

// First run: the very first account becomes the owner (shown as "Admin").
app.post('/api/auth/setup', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  if (!(await noUsersYet(c.env.DB))) {
    return c.json({ error: 'setup_closed', message: 'An admin account already exists. Ask them for an account.' }, 403);
  }
  const body = await jsonBody(c);
  // Between the deploy finishing and the real owner typing their address, this
  // route would make an owner out of whoever asks - and the hostname is in DNS,
  // in certificate transparency logs and in every link ever shared. Set
  // `BOOTSTRAP_TOKEN` before the first deploy and the request must carry it.
  // Unset, nothing changes: that is what every test and every existing
  // workspace does.
  if (!(await sameSecret(c.env.BOOTSTRAP_TOKEN, body.token))) {
    return c.json({
      error: 'setup_token_required',
      message: 'This workspace needs its setup token to create the first account.',
    }, 403);
  }
  const email = validEmail(body.email);
  if (!email) return c.json({ error: 'bad_email', message: 'Enter a valid email address' }, 400);
  const problem = passwordProblem(body.password);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  const name = str(body.name, 80) || email.split('@')[0];
  const user = await createUser(c.env.DB, {
    sub: crypto.randomUUID(),
    email,
    name,
    dept: null,
    role: 'owner',
    passHash: await hashPassword(String(body.password)),
  });
  await logEvent(c.env.DB, { sub: user.sub, name: user.name }, 'user', user.sub, 'create',
    `Owner account ${email} created`);
  await startSession(c, user);
  // The first account is signed in by the act of creating it, so its "first
  // sign-in" is now rather than null until the next time they log in.
  await touchSignIn(c.env.DB, user.sub);
  c.set('user', user);
  return c.json({ ok: true, me: user, snapshot: await snapshot(c) });
});


function clearLoginFails(keys: string[]) {
  for (const k of keys) LOGIN_FAILS.delete(k);
}


app.post('/api/auth/login', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  const body = await jsonBody(c);
  const email = validEmail(body.email);
  const password = String(body.password ?? '');
  if (!email || !password) return c.json({ error: 'bad_credentials', message: 'Email and password are required' }, 400);

  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
  const throttleKeys = ['email:' + email, 'ip:' + ip];
  // Counted in D1 first, so the ceiling is the same in every isolate - the Map
  // below only exists as the microsecond answer for a loop that stays put.
  const counted = await checkLogin(c.env.DB, email, ip).catch(() => ({ blocked: false, retryAfter: 0 }));
  if (counted.blocked) {
    c.header('Retry-After', String(counted.retryAfter));
    return c.json({ error: 'too_many_attempts', message: throttleMessage(counted.retryAfter) }, 429);
  }
  const wait = loginBlocked(throttleKeys);
  if (wait > 0) {
    return c.json(
      { error: 'too_many_attempts', message: `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).` },
      429,
    );
  }

  const row = await findUserByEmail(c.env.DB, email);
  const ok = row ? await verifyPassword(password, row.pass_hash) : false;
  if (!row || !ok) {
    noteLoginFail(throttleKeys);
    await noteLoginFailure(c.env.DB, email, ip).catch(() => undefined);
    // A wrong password is usually somebody mistyping, and mailing the admin
    // about every typo is how a warning becomes noise. Three in five minutes on
    // an account that exists is a different thing, and the blocked case is
    // different again - those two are written to the audit log, where the event
    // sweep picks them up and mails the admin once a day about it.
    const n = loginFailCount('email:' + email);
    if (row && (n === 3 || n === LOGIN_MAX_FAILS)) {
      await logEvent(c.env.DB, { sub: row.sub, name: row.name }, 'session', row.sub, 'signin_fail',
        n === LOGIN_MAX_FAILS
          ? `Sign-in blocked for ${email} after ${n} wrong passwords in five minutes · ${describeAgent(c.req.header('user-agent') || null)}${ip && ip !== 'local' ? ' · ' + ip : ''}`
          : `${n} wrong passwords for ${email} in five minutes · ${describeAgent(c.req.header('user-agent') || null)}${ip && ip !== 'local' ? ' · ' + ip : ''}`);
    }
    return c.json({ error: 'bad_credentials', message: 'Wrong email or password' }, 401);
  }
  clearLoginFails(throttleKeys);
  // The D1 counter is cleared only when a session is actually handed out, at the
  // bottom of this route. Clearing it here would forgive a half-sign-in: someone
  // who knows the password and is guessing the six digits gets a fresh budget on
  // every attempt, and the code route's ceiling would never be reached.
  if (!row.active) return c.json({ error: 'account_disabled', message: 'This account is disabled' }, 403);

  await purgeSessions(c.env.DB);
  const user: User = {
    sub: row.sub,
    email: row.email,
    name: row.name,
    dept: row.dept,
    phone: row.phone,
    role: row.role,
    active: row.active,
    dept_admin: row.dept_admin,
    depts: row.depts,
  };
  // The designated super admin always comes back as owner, even if a row in an
  // older database still points at another role.
  if (isRootAdmin(user, c.env) && user.role !== 'owner') {
    await updateUser(c.env.DB, user.sub, { role: 'owner' });
    user.role = 'owner';
    await logEvent(c.env.DB, { sub: user.sub, name: user.name }, 'user', user.sub, 'role',
      'Super admin restored to Owner');
  }
  // An admin who added a "Login" access control means it: only ticked accounts
  // get a session. Admin and the designated recovery accounts remain available.
  const gate = await getSettings(c.env.DB);
  if (!(await maySignIn(c.env.DB, user, gate, c.env))) {
    await logEvent(c.env.DB, { sub: user.sub, name: user.name }, 'user', user.sub, 'signin',
      `${user.name || email} was turned away - Access denied (no Login tick)`);
    return c.json(
      {
        error: 'login_access',
        // Short on purpose: the screen shows "Access denied / Ask an admin for
        // access", and the tick that decided it is in the audit row below, not
        // in a sentence handed to whoever is standing at the door.
        message: 'Access denied.',
      },
      403,
    );
  }
  // A right password is half a sign-in when two-step is on. The ticket is a row
  // that can be used once in five minutes; the code is checked against it in
  // the next request, and only then is a session made.
  const two = await getTwoStep(c.env.DB, user.sub);
  if (two && Number(two.totp_on) === 1) {
    const ticket = await createLoginTicket(c.env.DB, user.sub);
    return c.json({ ok: false, two_step: true, ticket, name: user.name || '', email: user.email || '' });
  }
  await clearLoginFailures(c.env.DB, email, ip).catch(() => undefined);
  return completeSignIn(c, user, email);
});

/**
 * The second step: the six digits, or one of the recovery codes.
 *
 * The ticket is burnt before anything is decided, so a code cannot be replayed
 * from a browser's history - and a wrong code costs the ticket, which is the
 * right price: the password is already typed, and a fresh one is a reload away.
 */
app.post('/api/auth/login/2fa', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  const body = await jsonBody(c);
  const ticket = String(body.ticket || '');
  const code = String(body.code || '').trim();
  if (!ticket || !code) return c.json({ error: 'bad_code', message: 'Enter the six digits from the app, or a recovery code' }, 400);
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
  // Looked at before it is burnt: an emailed code is worth five tries inside one
  // ticket, and a ticket that burnt on the first wrong digit would send the
  // person back to their password for every typo. A one-time code from an app is
  // still burnt on the first attempt, exactly as before.
  const peeked = await peekLoginTicket(c.env.DB, ticket);
  if (!peeked) {
    return c.json({ error: 'ticket_expired', message: 'That took too long. Sign in again.' }, 401);
  }
  const row = await getTwoStep(c.env.DB, peeked.sub);
  if (!row) return c.json({ error: 'ticket_expired', message: 'Sign in again.' }, 401);
  const keys = ['2fa:' + row.sub, 'ip:' + ip];
  // The six digits are the guessable part of the sign-in, so this route is
  // counted by the same D1 ceiling as the password. Without that, a wrong code
  // plus a fresh password login would hand out an unlimited number of guesses.
  const counted = await checkLogin(c.env.DB, String(row.email || row.sub), ip)
    .catch(() => ({ blocked: false, retryAfter: 0 }));
  if (counted.blocked) {
    c.header('Retry-After', String(counted.retryAfter));
    return c.json({ error: 'too_many_attempts', message: throttleMessage(counted.retryAfter) }, 429);
  }
  const wait = loginBlocked(keys);
  if (wait > 0) {
    return c.json({ error: 'too_many_attempts', message: `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).` }, 429);
  }

  // The mailed code first: six digits, tied to this ticket, five tries, ten
  // minutes. It is the answer for the person whose phone is in a drawer or whose
  // app is on the handset they left at home.
  if (/^\d{6}$/.test(code)) {
    const mailed = await getLoginEmailCode(c.env.DB, ticket);
    if (mailed && !mailed.used_at && Date.parse(mailed.expires_at) >= Date.now()) {
      if (Number(mailed.attempts) >= LOGIN_OTP_MAX_TRIES) {
        await spendLoginEmailCode(c.env.DB, ticket);
        return c.json({ error: 'code_expired', message: 'That code has been tried too often. Ask for a new one.' }, 401);
      }
      if (await verifyPassword(code, mailed.code_hash)) {
        await spendLoginEmailCode(c.env.DB, ticket);
        await consumeLoginTicket(c.env.DB, ticket);
        await clearLoginFailures(c.env.DB, String(row.email || row.sub), ip).catch(() => undefined);
        if (!row.active) return c.json({ error: 'account_disabled', message: 'This account is disabled' }, 403);
        const who: User = await getUser(c.env.DB, row.sub);
        return completeSignIn(c, who, String(row.email || ''), 'code sent by email');
      }
      await bumpLoginEmailCode(c.env.DB, ticket);
      await noteLoginFailure(c.env.DB, String(row.email || row.sub), ip).catch(() => undefined);
      return c.json({ error: 'bad_code', message: 'That code is not right. Check the email, or ask for a new one.' }, 401);
    }
  }

  // Otherwise a code from the app (or a recovery code) - and the ticket is spent
  // by the attempt, so it cannot be replayed.
  const taken = await takeLoginTicket(c.env.DB, ticket);
  if (!taken) {
    return c.json({ error: 'ticket_expired', message: 'That took too long. Sign in again.' }, 401);
  }
  const secret = String(row.totp_secret || '');
  let how = '';
  if (await totpVerify(secret, code)) {
    how = 'two-step code';
  } else {
    // A recovery code is a way back in when the phone is in a drawer: one use,
    // hashed at rest exactly like a password.
    let list: string[] = [];
    try { list = JSON.parse(String(row.totp_recovery || '[]')); } catch { list = []; }
    const typed = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const hash = await sha256(typed);
    const idx = list.indexOf(hash);
    if (idx >= 0) {
      list.splice(idx, 1);
      await spendRecovery(c.env.DB, row.sub, list);
      how = `recovery code, ${list.length} left`;
      await logEvent(c.env.DB, { sub: row.sub, name: row.name }, 'session', row.sub, 'signin',
        `${row.name || row.email} signed in with a recovery code · ${list.length} left`);
    }
  }
  if (!how) {
    noteLoginFail(keys);
    await noteLoginFailure(c.env.DB, String(row.email || row.sub), ip).catch(() => undefined);
    await logEvent(c.env.DB, { sub: row.sub, name: row.name }, 'session', row.sub, 'signin_fail',
      `${row.name || row.email} typed a wrong two-step code · ${describeAgent(c.req.header('user-agent') || null)}${ip && ip !== 'local' ? ' · ' + ip : ''}`);
    return c.json({ error: 'bad_code', message: 'That code is not right (or has just changed). Sign in again.' }, 401);
  }
  clearLoginFails(keys);
  await clearLoginFailures(c.env.DB, String(row.email || row.sub), ip).catch(() => undefined);
  if (!row.active) return c.json({ error: 'account_disabled', message: 'This account is disabled' }, 403);
  const user: User = await getUser(c.env.DB, row.sub);
  return completeSignIn(c, user, String(row.email || ''), how);
});

/**
 * "Email me a code instead."
 *
 * The authenticator app is the strong factor, but it is also the one people lose:
 * a new phone, a wiped handset, an app restored without its secrets. A code to
 * the account's own mailbox is a second, weaker-but-real factor - it needs the
 * inbox, not just the password - and it is the only thing standing between that
 * person and a lockout.
 *
 * It is deliberately small: tied to the ticket it was asked for, six digits, ten
 * minutes, five tries, five sends an hour per account, and it is spent by the
 * same sign-in it completes. The address is only ever echoed back masked, so the
 * screen can say where the code went without telling a stranger who works here.
 */
app.post('/api/auth/login/otp', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  const body = await jsonBody(c);
  const ticket = String(body.ticket || '');
  if (!ticket) return c.json({ error: 'ticket_expired', message: 'Sign in again to get a code.' }, 401);
  const peeked = await peekLoginTicket(c.env.DB, ticket);
  if (!peeked) return c.json({ error: 'ticket_expired', message: 'That took too long. Sign in again.' }, 401);
  const row = await getTwoStep(c.env.DB, peeked.sub);
  if (!row || !row.email) return c.json({ error: 'ticket_expired', message: 'Sign in again.' }, 401);
  if (!row.active) return c.json({ error: 'account_disabled', message: 'This account is disabled' }, 403);

  const settings = await getSettings(c.env.DB);
  // Only the mail key decides this. A sign-in code is not an alert: it must not
  // switch itself off because somebody turned the daily briefing mail down.
  if (!c.env.RESEND_API_KEY) {
    return c.json({
      error: 'mail_off',
      message: 'Email codes are off on this workspace. Use the code from your authenticator app, or a recovery code.',
    }, 503);
  }

  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
  const counted = await checkLogin(c.env.DB, String(row.email), ip).catch(() => ({ blocked: false, retryAfter: 0 }));
  if (counted.blocked) {
    c.header('Retry-After', String(counted.retryAfter));
    return c.json({ error: 'too_many_attempts', message: throttleMessage(counted.retryAfter) }, 429);
  }
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  if ((await loginEmailCodesSince(c.env.DB, row.sub, since)) >= LOGIN_OTP_MAX_SENDS) {
    return c.json({ error: 'too_many_codes', message: 'A code was asked for five times in the last hour. Try again later, or use the app.' }, 429);
  }

  const code = resetCode();
  await putLoginEmailCode(c.env.DB, ticket, row.sub, await hashPassword(code), LOGIN_OTP_TTL_MS);

  const name = row.name || row.email;
  const open = mailOrigin(c.env, c);
  const text = `Hello ${name},

Someone signing in as ${row.email} asked for a code instead of using the authenticator app.

Your code: ${code}

It expires in 10 minutes, works once, and is only good for that one sign-in.
${open ? `\nSign in: ${open}\n` : ''}If this was not you, ignore this mail - nobody can use the code without this inbox, and your password has not changed.

This is an automatically generated email - please do not reply to it.`;
  // A local escaper: the mail module keeps its own private, and a name and an
  // address in this body are a person's - never trusted into markup raw.
  const h = (v: unknown) => String(v ?? '').replace(/[&<>"]/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
  const from = senderFor(c.env, settings, 'security');
  const sent = await deliverMail(c.env, {
      from: from.name ? `${from.name} <${from.email}>` : from.email,
      to: [String(row.email)],
      replyTo: replyAddress(c.env, settings, 'security'),
      subject: `Your ARS Solartech sign-in code: ${code}`,
      attachments: [],
      text,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a1d23;font-size:14px;line-height:1.6">
        <p style="margin:0 0 10px">Hello ${h(name)},</p>
        <p style="margin:0 0 10px">Someone signing in as <b>${h(String(row.email))}</b> asked for a code instead of using the authenticator app.</p>
        <p style="margin:18px 0;font-size:30px;font-weight:700;letter-spacing:8px;font-family:ui-monospace,Consolas,monospace">${h(code)}</p>
        <p style="margin:0 0 10px;color:#4a5260">It expires in 10 minutes, works once, and is only good for that one sign-in.</p>
        ${open ? `<p style="margin:0 0 10px"><a href="${h(open)}" style="color:#b45309">Open ARS Solartech</a></p>` : ''}
        <p style="margin:18px 0 0;color:#6b7480;font-size:12px">If this was not you, ignore this mail - nobody can use the code without this inbox, and your password has not changed.</p>
      </div>`,
  });
  if (!sent.ok) {
    return c.json({
      error: 'mail_failed',
      message: 'The code could not be sent. Use the authenticator app, or a recovery code.',
    }, 502);
  }
  await logEvent(c.env.DB, { sub: row.sub, name: row.name }, 'session', row.sub, 'signin_code',
    `${row.name || row.email} asked for a sign-in code by email`);
  // Masked: enough to recognise your own address, not enough to learn somebody
  // else's from a sign-in screen.
  const [who, domain] = String(row.email).split('@');
  const masked = `${who.slice(0, 1)}${'•'.repeat(Math.max(1, Math.min(4, who.length - 1)))}@${domain || ''}`;
  return c.json({ ok: true, to: masked, expires_in: Math.round(LOGIN_OTP_TTL_MS / 1000) });

});

app.post('/api/auth/logout', async (c) => {
  const token = readSessionToken(c.req.raw);
  if (token) {
    const hash = await sha256(token);
    // How long this session was open, read before the row goes. Without it the
    // audit log can say somebody signed in but never that they left, and "who
    // is on right now" then has to guess.
    const row = await c.env.DB
      .prepare('SELECT s.sub, s.created_at, u.name, u.email FROM sessions s LEFT JOIN users u ON u.sub = s.sub WHERE s.token_hash = ?')
      .bind(hash)
      .first<{ sub: string; created_at: string; name: string | null; email: string | null }>();
    await deleteSession(c.env.DB, hash);
    if (row) {
      const mins = Math.max(0, Math.round((Date.now() - Date.parse(row.created_at)) / 60000));
      const how = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
      await logEvent(c.env.DB, { sub: row.sub, name: row.name }, 'session', row.sub, 'signout',
        `${row.name || row.email || 'A user'} signed out · was live ${how}`);
    }
  }
  c.header('Set-Cookie', clearSessionCookie(siteOrigin(c)));
  return c.json({ ok: true });
});


/** Six digits, from the platform's own CSPRNG (never Math.random). */


app.post('/api/auth/forgot', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  const body = await jsonBody(c);
  const email = validEmail(body.email);
  if (!email) return c.json({ error: 'bad_email', message: 'Enter the email address you sign in with' }, 400);

  const db = c.env.DB;
  const settings = await getSettings(db);
  // Whether this workspace can send mail at all is not a secret about a person,
  // and the screen needs it: without a mailbox the honest answer is "ask an
  // admin", not a code that will never arrive.
  const canMail = !!c.env.RESEND_API_KEY && !!settings.notify.email;
  if (!canMail) return c.json({ ok: true, mail: 'off' });

  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
  if (!resetAskAllowed('ip:' + ip) || !resetAskAllowed('email:' + email)) {
    return c.json({ ok: true, mail: 'sent' });   // silent: no hint, no spam
  }

  const user = await findUserByEmail(db, email);
  if (!user || !user.active || !user.email) return c.json({ ok: true, mail: 'sent' });

  // A person asking six times in an hour is either stuck or testing us. Five
  // codes is plenty; beyond that we answer the same way and send nothing.
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await db
    .prepare('SELECT COUNT(*) AS n FROM password_resets WHERE sub = ? AND created_at > ?')
    .bind(user.sub, since)
    .first<{ n: number }>();
  if ((recent?.n || 0) >= RESET_MAX_SENDS_PER_HOUR) return c.json({ ok: true, mail: 'sent' });

  const code = await issueResetCode(db, user.sub);
  const now = new Date();

  const name = user.name || user.email;
  const open = mailOrigin(c.env, c);
  const text = `Hello ${name},

Someone asked to reset the password for your ARS Solartech account (${user.email}).

Your code: ${code}

It expires in 10 minutes and can be used once. Enter it on the sign-in screen with a new password.
${open ? `\nOpen ARS: ${open}/#/dashboard\n` : ''}
If this was not you, ignore this mail - your password has not changed, and nobody can use the code without this inbox.

This is an automatically generated email - please do not reply to it.`;

  const sent = await sendMail(
    c.env,
    settings,
    {
      to: user.email,
      subject: `Your ARS Solartech code: ${code}`,
      text,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.65;color:#111827;max-width:520px">
        <p>Hello ${user.name ? user.name.replace(/</g, '&lt;') : 'there'},</p>
        <p>Someone asked to reset the password for your ARS Solartech account (${user.email.replace(/</g, '&lt;')}).</p>
        <p style="font-size:13px;color:#6b7280;margin:0 0 4px">Your code</p>
        <p style="font-family:ui-monospace,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:.24em;margin:0 0 12px">${code}</p>
        <p>It expires in 10 minutes and can be used once. Enter it on the sign-in screen with a new password.</p>
        ${open ? `<p><a href="${open}/#/dashboard" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 18px;border-radius:8px">Open ARS</a></p>` : ''}
        <p>If this was not you, ignore this mail - your password has not changed, and nobody can use the code without this inbox.</p>
        <p style="font-size:11.5px;color:#6b7280;border-top:1px solid #eef0f3;padding-top:10px"><b>This is an automatically generated email - please do not reply to it.</b></p>
      </div>`,
    },
    `reset:${user.sub}:${now.toISOString()}`,
    undefined,
    { sub: user.sub, kind: 'reset', day: todayISO(), bypassLimit: true },
  );
  return c.json({ ok: true, mail: sent.status === 'sent' ? 'sent' : 'off' });
});


app.post('/api/auth/reset', async (c) => {
  await ensureSchemaOnce(c.env.DB);
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);
  const body = await jsonBody(c);
  const email = validEmail(body.email);
  const code = String(body.code ?? '').replace(/\D/g, '');
  const next = String(body.next ?? '');
  if (!email) return c.json({ error: 'bad_email', message: 'Enter the email address you sign in with' }, 400);
  if (code.length !== 6) return c.json({ error: 'bad_code', message: 'The code is six digits, from the email' }, 400);
  const problem = passwordProblem(next);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);

  const db = c.env.DB;
  const user = await findUserByEmail(db, email);
  // One answer for every way a code can be wrong - unknown address, expired,
  // already used, six digits of nonsense. Telling them apart would turn this
  // endpoint into a way to ask which addresses exist.
  const wrong = () => c.json({ error: 'bad_code', message: 'That code is not valid any more. Ask for a new one.' }, 400);
  if (!user || !user.active) return wrong();

  const row = await db
    .prepare(
      `SELECT id, code_hash, expires_at, attempts FROM password_resets
        WHERE sub = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(user.sub)
    .first<{ id: string; code_hash: string; expires_at: string; attempts: number }>();
  if (!row) return wrong();
  if (new Date(row.expires_at).getTime() < Date.now()) return wrong();
  if (Number(row.attempts) >= RESET_MAX_TRIES) return wrong();

  const good = await verifyPassword(code, row.code_hash);
  if (!good) {
    await db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    return c.json({ error: 'bad_code', message: 'That code does not match. Check the email and try again.' }, 400);
  }

  await setPassword(db, user.sub, await hashPassword(next));
  // Every session dies, this browser included: the whole point of the code is
  // that whoever had the old password is now out.
  await revokeOtherSessions(db, user.sub, '');
  await db
    .prepare('UPDATE password_resets SET used_at = ? WHERE sub = ? AND used_at IS NULL')
    .bind(new Date().toISOString(), user.sub)
    .run();
  await logEvent(db, { sub: user.sub, name: user.name }, 'user', user.sub, 'password',
    `${user.name || user.email} reset their password with an emailed code`);
  return c.json({ ok: true, email: user.email });
});

// ---------------------------------------------------------------- live channel
/**
 * The WebSocket endpoint.
 *
 * Registered *before* the `/api/*` guard on purpose: a Hono middleware that
 * returns a JSON body cannot also hand back a 101, and the upgrade response
 * must be a bare 101 with the socket attached. So this route authenticates the
 * cookie itself, exactly as the guard does, and hands the identity to the
 * Durable Object - which never reads a cookie and never trusts the query string
 * for anything but a display name.
 */
app.get('/live', async (c) => {
  if (!c.env.LIVE) return c.json({ error: 'live_not_configured' }, 503);
  const token = readSessionToken(c.req.raw);
  const user = token ? await sessionUser(c.env.DB, await sha256(token)) : null;
  if (!user) return c.json({ error: 'signin_required' }, 401);
  if (!(await maySignIn(c.env.DB, user, await getSettings(c.env.DB), c.env))) return c.json({ error: 'login_access' }, 401);
  // Same origin check as every other state-changing call, except a WebSocket
  // handshake carries no body and some proxies drop Origin; `Sec-Fetch-Site`
  // covers the case where it is missing.
  if (!sameOrigin(c.req.raw, siteOrigin(c))) return c.json({ error: 'bad_origin' }, 403);

  const target = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
  const url = new URL(c.req.url);
  url.pathname = '/ws';
  // Only a display name travels in the query; the identity is the cookie.
  const name = `${user.name || user.email || 'user'}`.slice(0, 60);
  const q = new URLSearchParams({ sub: user.sub, name });
  return target.fetch(new Request(`${url.origin}/ws?${q}`, c.req.raw));
});


// ---------------------------------------------------------------- auth guard
app.use('/api/*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  // A provider's callback is not a person's request. Meta's receipts carry no
  // session and cannot: they are authenticated by their own signature, checked
  // in the route itself, and the route answers 401 to anything unsigned.
  if (new URL(c.req.url).pathname.startsWith('/api/webhooks/')) return next();
  // The enquiry intake is the same kind of request: a website form or IndiaMART
  // posting from its own server, with no session. It authenticates with the
  // channel's key, checked in the route, and answers 403 to anything without it.
  if (new URL(c.req.url).pathname.startsWith('/api/intake/')) return next();
  // The row itself, not just a yes/no: it carries the change counter and the
  // newest audit id, so the poll below does not pay for a second read of a row
  // this request has already paid for.
  const revRow = await ensureSchemaOnce(c.env.DB);
  if (revRow) c.set('revRow', revRow);

  const token = readSessionToken(c.req.raw);
  // Hashed once, not three times. The same token is checked against the
  // session, stored on the context for the routes that revoke things, and
  // written against "last active" - and this middleware runs on every single
  // request the app makes, including the seven-second poll. Three SHA-256s of
  // one string is small, but it is pure loss on the path of every save.
  const tokenHash = token ? await sha256(token) : '';
  const user = tokenHash ? await sessionUser(c.env.DB, tokenHash) : null;
  if (!user) {
    // Save the client a second round trip: the 401 itself says whether the
    // very first admin account still has to be created.
    return c.json({ error: 'signin_required', message: 'Sign in required', needsSetup: await noUsersYet(c.env.DB) }, 401);
  }
  c.set('user', user);
  c.set('sessionHash', tokenHash);
  // "Last active" on the devices screen. Written on the requests a person makes,
  // never on the poll: a read that writes costs a row read *and* a row written,
  // every seven seconds, for a timestamp no one looks at more than once a day.
  //
  // Not awaited, either. The column is read once a day by a human and written at
  // most once an hour (the UPDATE itself skips anything newer), so making a save
  // wait for a second write to say "somebody is still here" is a round trip
  // spent on nothing the person who pressed Save can see.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && tokenHash) {
    const seen = touchSession(c.env.DB, tokenHash, new Date().toISOString());
    let ctx: ExecutionContext | undefined;
    try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(seen);
    else await seen;
  }
  // Permissions come from the matrix an admin edits in Settings, resolved once
  // per request so every guard below sees the same answer.
  const settings = await getSettings(c.env.DB, revRow?.n, revRow?.events_seq);
  if (!(await maySignIn(c.env.DB, user, settings, c.env))) return c.json({ error: 'login_access', message: 'Access denied.' }, 401);
  c.set('caps', capabilities(user, settings.access, settings.accessPeople, (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants));
  await next();
});

// Every state change must come from this site's own pages.
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    // A sender posting an enquiry is not a browser on this site, so it has no
    // Origin to match. It is guarded by its own token instead - see the route.
    const path = new URL(c.req.url).pathname;
    if (!path.startsWith('/api/intake/') && !sameOrigin(c.req.raw, siteOrigin(c))) {
      return c.json({ error: 'bad_origin' }, 403);
    }
  }
  await next();
});





// ---------------------------------------------------------------- session
app.get('/api/me', async (c) => {
  // This endpoint returns the caller's card only; the workspace payload is served
  // separately by `/api/bootstrap`. Avoid rebuilding and discarding that snapshot.
  const env = c.env as Env;
  const db = env.DB;
  const cached: User = c.get('user');
  const [fresh, settings, users] = await Promise.all([
    getUser(db, cached.sub),
    getSettings(db),
    listUsers(db),
  ]);
  const user: User = fresh || cached;
  const mayEditMatrix = canEditAccess(user, settings.accessPeople, settings.accessDept);
  const caps = capabilities(user, settings.access, settings.accessPeople,
    (settings.accessCustom || []).map((d) => d.key), settings.accessDept, settings.accessGrants);
  const accessRequests = await listAccessRequests(db, 60, caps.users ? undefined : user.sub);
  return c.json({
    me: { ...user, accessControl: mayEditMatrix },
    capabilities: caps,
    meta: {
      stages: STAGE_META,
      pages: PAGES,
      depts: deptChoicesFor(users),
      roles: ROLES,
      accessRoles: Object.keys(settings.access),
      customRoles: [...new Set(users.map((u) => u.role))].filter((r) => r && !ROLES.includes(r)),
      pendingRequests: accessRequests.filter((r) => r.status === 'pending').length,
      aiConfigured: !!env.OPENAI_API_KEY,
      channels: {
        email: !!env.RESEND_API_KEY,
        whatsapp: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID),
        webhook: !!settings.notify.webhook,
      },
    },
  });
});

app.get('/api/bootstrap', async (c) => c.json(await snapshot(c)));

// Recompute only the order-derived panels after a delta. The client already has
// its patched rows; returning a whole bootstrap here reread every ancillary
// table (BOM, notes, QC, alerts, payments) merely to refresh three summaries.
app.get('/api/derived', async (c) => {
  const data = await derivedData(c.env.DB);
  return c.json({ today: data.today, dashboard: data.dashboard, workload: data.workload, escalations: data.escalations });
});

// A visible, active browser marks the current quarter-minute. The key is per
// user and UTC minute, not tab or device, so concurrent tabs cannot double count.
// Client activity is an estimate, not attendance or evidence of productivity.
app.post('/api/me/active-usage', async (c) => {
  const me: User = c.get('user');
  const slot = Math.floor(Date.now() / 15000);
  const minute = Math.floor(slot / 4);
  const bit = 1 << (slot % 4);
  await c.env.DB.prepare(`INSERT INTO profile_usage (sub, minute, slots) VALUES (?, ?, ?)
    ON CONFLICT(sub, minute) DO UPDATE SET slots = profile_usage.slots | excluded.slots`)
    .bind(me.sub, minute, bit).run();
  return c.json({ ok: true });
});

// Calibrate client activity to server time; device clocks may be incorrect.
app.get('/api/me/usage-clock', (c) => c.json({ now: Date.now(), sub: (c.get('user') as User).sub }));

// Up to 30 one-second bits in each half-minute. OR makes retries, tabs and
// devices idempotent. Reject stale/future seconds rather than inventing time.
app.post('/api/me/active-usage-seconds', async (c) => {
  const me: User = c.get('user');
  const body = await c.req.json().catch(() => ({})) as { minutes?: unknown };
  if (!body || !Array.isArray(body.minutes) || body.minutes.length > 4) return c.json({ error: 'invalid_usage' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const writes = [], accepted = [];
  for (const item of body.minutes) {
    const { minute, low, high } = item || {};
    if (![minute, low, high].every(Number.isSafeInteger) || low < 0 || high < 0 || low >= 2 ** 30 || high >= 2 ** 30) return c.json({ error: 'invalid_usage' }, 400);
    if (minute < Math.floor((now - 180) / 60) || minute > Math.floor(now / 60)) continue;
    let validLow = 0, validHigh = 0;
    for (let i = 0; i < 60; i++) {
      const second = minute * 60 + i;
      if (second < now - 180 || second >= now) continue;
      if (i < 30 && (low & (1 << i))) validLow |= 1 << i;
      if (i >= 30 && (high & (1 << (i - 30)))) validHigh |= 1 << (i - 30);
    }
    if (validLow || validHigh) {
      writes.push(c.env.DB.prepare(`INSERT INTO profile_usage_seconds (sub, minute, low, high) VALUES (?, ?, ?, ?)
        ON CONFLICT(sub, minute) DO UPDATE SET low = profile_usage_seconds.low | excluded.low, high = profile_usage_seconds.high | excluded.high`)
        .bind(me.sub, minute, validLow, validHigh));
      accepted.push({ minute, low: validLow, high: validHigh });
    }
  }
  if (writes.length) await c.env.DB.batch(writes);
  return c.json({ ok: true, accepted });
});

// Recorded completions for the floors the viewer may open. Never infer a
// previous team from today's assignment and never expose another floor's work.
app.get('/api/users/:sub/profile-work-history', async (c) => {
  const caps: Record<string, boolean> = c.get('caps') || {};
  const allowed = [
    ['sal', 'page_orders'], ['des', 'page_design'], ['apr', 'page_design'], ['mat', 'page_purchase'],
    ['ps', 'page_production'], ['pf', 'page_production'], ['qc', 'page_qc'], ['dsp', 'page_dispatchdesk'],
  ].filter((pair) => caps.page_orders || caps[pair[1]]).map((pair) => pair[0]);
  if (!allowed.length && !caps.page_sales) return c.json({ error: 'forbidden' }, 403);
  const sub = c.req.param('sub');
  if (!(await getUser(c.env.DB, sub))) return c.json({ error: 'not_found' }, 404);
  const marks = (allowed.length ? allowed : ['']).map(() => '?').join(',');
  const rows = await c.env.DB.prepare(`SELECT e.id, e.entity_id AS orderId, e.at, e.actor_name AS actor,
      json_extract(e.detail, '$.stage') AS stage, json_extract(e.detail, '$.after') AS doneOn
    FROM events e JOIN orders o ON o.id = e.entity_id
    WHERE e.entity = 'order' AND e.action IN ('design_stage_history', 'work_stage_history')
      AND e.at >= o.created_at AND json_valid(e.detail)
      AND json_extract(e.detail, '$.stage') IN (${marks})
      AND json_extract(e.detail, '$.after') IS NOT NULL
      AND (json_extract(e.detail, '$.assigned_sub') = ? OR EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(json_extract(e.detail, '$.team'))
          THEN json_extract(e.detail, '$.team') ELSE '[]' END) member
        WHERE CASE WHEN json_valid(member.value) THEN json_extract(member.value, '$.sub') ELSE NULL END = ?
      ) OR (json_extract(e.detail, '$.team') IS NULL AND json_extract(e.detail, '$.assigned_sub') IS NULL AND e.actor_sub = ?))
    ORDER BY e.id DESC`).bind(...(allowed.length ? allowed : ['']), sub, sub, sub).all<any>();
  // Assignment snapshots contain only stages this viewer can open and only
  // entries involving the requested person. They are evidence, not backfill.
  const assigned = await c.env.DB.prepare(`SELECT e.id, e.entity_id AS orderId, e.at, e.actor_name AS actor,
      json_extract(e.detail, '$.stage') AS stage, json_extract(e.detail, '$.before') AS beforeTeam,
      json_extract(e.detail, '$.before_sub') AS beforeSub, json_extract(e.detail, '$.after') AS afterTeam,
      json_extract(e.detail, '$.offered_at') AS offeredAt, json_extract(e.detail, '$.offered_by') AS offeredBy
    FROM events e JOIN orders o ON o.id = e.entity_id
    WHERE e.entity = 'order' AND e.action = 'work_team_history' AND e.at >= o.created_at
      AND json_valid(e.detail) AND json_extract(e.detail, '$.stage') IN (${marks})
      AND (json_extract(e.detail, '$.before_sub') = ? OR EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(json_extract(e.detail, '$.before')) THEN json_extract(e.detail, '$.before') ELSE '[]' END) member
        WHERE CASE WHEN json_valid(member.value) THEN json_extract(member.value, '$.sub') ELSE NULL END = ?) OR EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(json_extract(e.detail, '$.after')) THEN json_extract(e.detail, '$.after') ELSE '[]' END) member
        WHERE CASE WHEN json_valid(member.value) THEN json_extract(member.value, '$.sub') ELSE NULL END = ?)) ORDER BY e.id DESC`)
    .bind(...(allowed.length ? allowed : ['']), sub, sub, sub).all<any>();
  // Accepted requests predate assignment snapshots. Show them as offers, not
  // as proof that today's team has been unchanged since acceptance.
  const offers = await c.env.DB.prepare(`SELECT r.order_id AS orderId, r.stage, r.created_at AS offeredAt,
      r.decided_at AS acceptedAt, u.name AS offeredBy
    FROM stage_requests r JOIN orders o ON o.id = r.order_id LEFT JOIN users u ON u.sub = r.created_by
    WHERE r.to_sub = ? AND r.status = 'accepted' AND r.decided_at IS NOT NULL
      AND r.created_at >= o.created_at AND r.stage IN (${marks}) ORDER BY r.decided_at DESC`)
    .bind(sub, ...(allowed.length ? allowed : [''])).all<any>();
  const leads = caps.page_sales ? await c.env.DB.prepare(`SELECT l.id, l.no, l.prospect, l.stage, l.source, l.owner_name,
      l.created_at, l.closed_at, l.lost_reason, l.lost_note, u.name AS recorded_by
    FROM leads l LEFT JOIN users u ON u.sub = l.created_by WHERE l.owner_sub = ? ORDER BY l.updated_at DESC`).bind(sub).all<any>() : { results: [] };
  return c.json({ completions: rows.results || [], assignments: assigned.results || [], offers: offers.results || [],
    leads: (leads.results || []).map((l: any) => ({ ...l, open: leadIsOpen(l.stage), stage_label: leadStageLabel(l.stage),
      source_label: l.source ? leadSourceLabel(l.source) : null, lost_label: l.lost_reason ? lostReasonLabel(l.lost_reason) : null })) });
});

app.get('/api/users/:sub/profile-activity', async (c) => {
  const denied = guard(c, 'profile_activity');
  if (denied) return denied;
  const sub = c.req.param('sub');
  const login = await c.env.DB.prepare('SELECT first_login_at, last_login_at FROM users WHERE sub = ?').bind(sub).first<any>();
  if (!login) return c.json({ error: 'not_found' }, 404);
  // Expand legacy 15-second estimates into the same bitmap before unioning,
  // so overlapping old and new clients cannot count a second twice.
  // Aggregate in D1, returning one row per day rather than every active minute.
  const bitCount = (column: string) => Array.from({ length: 30 }, (_, i) => `(((${column}) & ${2 ** i}) != 0)`).join(' + ');
  const low = `(low | CASE WHEN (slots & 1) != 0 THEN 32767 ELSE 0 END | CASE WHEN (slots & 2) != 0 THEN 1073709056 ELSE 0 END)`;
  const high = `(high | CASE WHEN (slots & 4) != 0 THEN 32767 ELSE 0 END | CASE WHEN (slots & 8) != 0 THEN 1073709056 ELSE 0 END)`;
  const rows = await c.env.DB.prepare(`WITH minutes AS (
      SELECT minute, slots, 0 AS low, 0 AS high FROM profile_usage WHERE sub = ?
      UNION ALL SELECT minute, 0 AS slots, low, high FROM profile_usage_seconds WHERE sub = ?
    ), combined AS (
      SELECT minute, MAX(slots) AS slots, MAX(low) AS low, MAX(high) AS high FROM minutes GROUP BY minute
    ) SELECT date(minute * 60, 'unixepoch', '+05:30') AS day,
      SUM(${bitCount(low)} + ${bitCount(high)}) AS seconds
    FROM combined GROUP BY day ORDER BY day DESC`).bind(sub, sub).all<any>();
  const days = rows.results || [];
  return c.json({ firstSignIn: login.first_login_at || null, lastSignIn: login.last_login_at || null,
    today: todayISO(), days, totalSeconds: days.reduce((n: number, r: any) => n + Number(r.seconds || 0), 0) });
});

/**
 * One person's photograph.
 *
 * Not under `/api/` on purpose. Everything under that prefix is answered with
 * `private, no-store`, which is right for a snapshot and wrong for a 12 KB
 * picture that is drawn in six places: it would be re-downloaded on every
 * repaint. Here the answer is `immutable` for a week, keyed by `photo_at`, and
 * a new upload is a new key - so a face changes exactly once.
 *
 * The check is the same session the API uses; a photograph of a colleague is
 * for people signed in to this workspace, not for the open internet.
 */
app.get('/avatar/:sub', async (c) => {
  const token = readSessionToken(c.req.raw);
  if (!token) return c.json({ error: 'signin_required' }, 401);
  const me = await sessionUser(c.env.DB, await sha256(token));
  if (!me) return c.json({ error: 'signin_required' }, 401);
  const row = await c.env.DB
    .prepare('SELECT photo, photo_at FROM users WHERE sub = ?')
    .bind(c.req.param('sub'))
    .first<{ photo: string | null; photo_at: string | null }>();
  if (!row || !row.photo) {
    // A person without a photo is not an error worth a page: the initials the
    // client already has are the answer, and a 404 is cached just the same.
    c.header('Cache-Control', 'private, max-age=300');
    return c.body(null, 404);
  }
  const etag = `"${row.photo_at || ''}"`;
  if (c.req.header('If-None-Match') === etag) {
    c.header('Cache-Control', 'private, max-age=604800, immutable');
    c.header('ETag', etag);
    return c.body(null, 304);
  }
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(row.photo);
  if (!m) {
    c.header('Cache-Control', 'private, max-age=300');
    return c.body(null, 404);
  }
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  c.header('Content-Type', m[1]);
  c.header('Cache-Control', 'private, max-age=604800, immutable');
  c.header('ETag', etag);
  return c.body(bytes);
});


/** The designers picked at intake, on the Design step before anyone is asked. */
async function seedStageTeam(db: D1Database, id: string, stage: StageKey, subs: any, by: User) {
  const people = await resolveStageTeam(db, stage, subs);
  if (people.length) await assignStage(db, id, stage, people, by.sub);
}

// Order routes (registerOrderCoreRoutes) live in ./routes-orders (routes slice R2).
registerOrderCoreRoutes(app);
}

export function registerUsersRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- users
app.post('/api/users', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const body = await jsonBody(c);
  const email = validEmail(body.email);
  if (!email) return c.json({ error: 'bad_email', message: 'Enter a valid email address' }, 400);
  // Only a password that was actually typed is measured. No password is the
  // normal case on this route: the office rule (`Amit@123`) gives the account its
  // word, and measuring the empty request instead of that rule refused every
  // account created without one.
  const givenPassword = String(body.password ?? '').trim();
  const problem = typedPasswordProblem(givenPassword);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  if (await findUserByEmail(c.env.DB, email)) {
    return c.json({ error: 'email_taken', message: `${email} already has an account` }, 409);
  }
  const role: Role = roleValue(body.role) || 'viewer';
  // The departments this person works in. `depts` wins when it is sent; `dept`
  // on its own is the old one-department form and still works, because the
  // directory's inline dropdown posts exactly that.
  const wantedDepts = cleanDeptList(body.depts !== undefined ? body.depts : body.dept);
  const dept = wantedDepts.length ? wantedDepts[0] : deptName(body.dept);
  const depts = wantedDepts.length ? wantedDepts : (dept ? [dept] : []);
  const phone = str(body.phone, 30);
  const name = str(body.name, 80) || email.split('@')[0];
  const deptAdmin = !!body.dept_admin;
  if (deptAdmin && !dept) {
    return c.json({ error: 'dept_required', message: 'Pick a department before making someone its super admin' }, 400);
  }
  // An account created with the keys in its hand is the same promotion as one
  // moved into them later, so it is asked the same question.
  const grantsKeys = role === 'owner' || role === 'admin' || isDeptSuperAdmin({ dept, dept_admin: deptAdmin ? 1 : 0 });
  if (grantsKeys) {
    const deniedPw = await confirmPromotion(c, body.confirm,
      role === 'owner' ? 'the Owner' : role === 'admin' ? 'an Admin' : 'a department super admin');
    if (deniedPw) return deniedPw;
  }
  const me: User = c.get('user');
  // Nobody has to invent a password: the office rule gives the account its own
  // (`Amit@123`), and the same word goes into the welcome mail two lines later.
  const password = givenPassword || standardPassword(name, email);
  const user = await createUser(c.env.DB, {
    sub: crypto.randomUUID(),
    email,
    name,
    dept,
    depts,
    phone,
    role,
    deptAdmin,
    passHash: await hashPassword(password),
  });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', user.sub, 'create',
    `${name} added as ${role}${dept ? ' · ' + dept : ''}${deptAdmin ? ' · department super admin' : ''}`);

  // The welcome is part of creating the account, not a second thing to remember:
  // an account nobody told about is an account nobody signs in with. Waiting for
  // it (rather than firing and forgetting) means the answer carries the truth -
  // sent, failed with the provider's reason, or off because mail is off.
  const settings = await getSettings(c.env.DB);
  // Held: the account exists, nobody is mailed, and the person is written down
  // as still waiting so one send from Users afterwards reaches exactly them.
  const held = body.mail !== false && settings.notify.holdWelcome === true;
  const welcome = body.mail === false || held
    ? null
    : await sendWelcome(c.env, settings, user, {
        password,
        origin: mailOrigin(c.env, c),
        addedBy: me.name || me.email || '',
      });
  // A welcome that went out is not owed; one that was held, or that the provider
  // refused, still is.
  const owesWelcome = body.mail !== false && (!welcome || welcome.status !== 'sent');
  if (owesWelcome) await setWelcomePending(c.env.DB, user.sub, true);
  if (held) {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', user.sub, 'welcome',
      `Welcome mail to ${email} held with the rest of the batch`);
  } else if (welcome) {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', user.sub, 'welcome',
      welcome.status === 'sent'
        ? `Welcome mail sent to ${email} (${welcome.mode === 'password' ? 'with the password' : 'with a set-password code'})`
        : `Welcome mail to ${email} not sent: ${welcome.error || welcome.status}`);
  }
  const userOut = owesWelcome ? { ...user, welcome_pending: 1 } : user;
  return c.json({ ok: true, user: userOut, welcome, held, ...await receipt(c) });
});

app.patch('/api/users/:sub', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const sub = c.req.param('sub');
  const target = await getUser(c.env.DB, sub);
  if (!target) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  const me: User = c.get('user');

  // Only the account itself may replace the designated super admin's password.
  if (isRootAdmin(target, c.env) && typeof body.password === 'string' && body.password && me.sub !== target.sub) {
    return c.json({ error: 'protected_account', message: 'Only that account can change its own password' }, 403);
  }
  const role = body.role === undefined ? undefined : (roleValue(body.role) ?? undefined);
  // Either key may arrive: `depts` is the list, `dept` is the primary alone.
  const askedDepts = body.depts === undefined ? undefined : cleanDeptList(body.depts);
  const dept = askedDepts === undefined
    ? (body.dept === undefined ? undefined : deptName(body.dept))
    : (askedDepts.length ? askedDepts[0] : null);
  const deptsPatch = askedDepts === undefined
    ? (body.dept === undefined ? undefined : (deptName(body.dept) ? [deptName(body.dept) as string] : []))
    : askedDepts;
  const active = body.active === undefined ? undefined : body.active ? 1 : 0;
  const phone = body.phone === undefined ? undefined : str(body.phone, 30);
  const deptAdmin = body.dept_admin === undefined ? undefined : body.dept_admin ? 1 : 0;
  if (deptAdmin === 1 && !(dept === undefined ? target.dept : dept)) {
    return c.json({ error: 'dept_required', message: 'Pick a department before making someone its super admin' }, 400);
  }

  // The rest of the profile. `undefined` means "not in this request", which is
  // how a role change from the directory cannot wipe a job title typed on the
  // profile card a minute earlier.
  const name = body.name === undefined ? undefined : str(body.name, 80);
  // `str` answers null for whitespace, so the check is on the request, not on
  // the trimmed value: a name sent as spaces is an empty name, not "no name".
  if (body.name !== undefined && !name) {
    return c.json({ error: 'bad_name', message: 'A person needs a name' }, 400);
  }
  const email = body.email === undefined ? undefined : validEmail(body.email);
  if (body.email !== undefined && !email) {
    return c.json({ error: 'bad_email', message: 'Enter a valid email address' }, 400);
  }
  if (email && email !== String(target.email || '').toLowerCase()) {
    const taken = await findUserByEmail(c.env.DB, email);
    if (taken && taken.sub !== target.sub) {
      return c.json({ error: 'email_taken', message: `${email} already has an account` }, 409);
    }
  }
  const jobTitle = body.job_title === undefined ? undefined : str(body.job_title, 60);
  // Instagram is stored as a bare handle when the admin typed "@name" or a
  // profile URL, so the card can link to one predictable place.
  const instagramRaw = body.instagram === undefined ? undefined : str(body.instagram, 120);
  const instagram = instagramRaw === undefined ? undefined : instagramHandle(instagramRaw);
  const linkedinRaw = body.linkedin === undefined ? undefined : str(body.linkedin, 200);
  const linkedin = linkedinRaw === undefined ? undefined : linkedinHandle(linkedinRaw);
  const teamsRaw = body.teams === undefined ? undefined : str(body.teams, 200);
  const teams = teamsRaw === undefined ? undefined : teamsHandle(teamsRaw);
  const customLabel = body.custom_label === undefined ? undefined : str(body.custom_label, 40);
  const customUrlRaw = body.custom_url === undefined ? undefined : str(body.custom_url, 300);
  const customUrl = customUrlRaw === undefined ? undefined : customUrlValue(customUrlRaw);
  if (customUrlRaw && !customUrl) {
    return c.json({ error: 'bad_url', message: 'That is not a link - paste a full address, like arssolartech.in' }, 400);
  }
  // The initials-face colour, as on /api/me: a hue they picked, or null for
  // the one their name picks. Bounded the same way, for the same reason.
  const avaHue = body.ava_hue === undefined ? undefined : (body.ava_hue === null ? null : Number(body.ava_hue));
  if (avaHue !== undefined && avaHue !== null && (!Number.isInteger(avaHue) || avaHue < 0 || avaHue > 359)) {
    return c.json({ error: 'bad_ava_hue', message: 'That is not a colour' }, 400);
  }
  const avaColor = body.ava_color === undefined ? undefined : (body.ava_color === null ? null : String(body.ava_color).trim().toLowerCase());
  if (avaColor !== undefined && avaColor !== null && !/^#[0-9a-f]{6}$/.test(avaColor)) {
    return c.json({ error: 'bad_ava_color', message: 'That is not a colour' }, 400);
  }

  // The designated super admin keeps full control of the workspace for good.
  if (isRootAdmin(target, c.env)) {
    if (role && role !== 'owner') {
      return c.json({ error: 'protected_account', message: 'The super admin account always stays Owner' }, 400);
    }
    if (active === 0) {
      return c.json({ error: 'protected_account', message: 'The super admin account cannot be disabled' }, 400);
    }
  }

  if (target.role === 'owner' && (role && role !== 'owner')) {
    const owners = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1").first<{ n: number }>();
    if ((owners?.n || 0) <= 1) return c.json({ error: 'last_owner', message: 'There must always be one active Owner account' }, 400);
  }

  // Your own Admin role is fixed: you cannot demote yourself from Admin/Owner.
  if (target.sub === me.sub && (target.role === 'admin' || target.role === 'owner') && role && role !== 'admin' && role !== 'owner') {
    return c.json({ error: 'protected_account', message: 'Your own Admin or Owner role is fixed and cannot be changed from here' }, 403);
  }

  if (target.sub === me.sub && active === 0) {
    return c.json({ error: 'self_disable', message: 'You cannot disable your own account' }, 400);
  }

  // Promotion, and only promotion, needs the actor's own password.
  const nextRole = role === undefined ? target.role : role;
  const promoted = role !== undefined && role !== target.role && (nextRole === 'owner' || nextRole === 'admin');
  const nextDept = dept === undefined ? target.dept : dept;
  const nextDeptAdmin = deptAdmin === undefined ? !!target.dept_admin : deptAdmin === 1;
  const becomesSuper = !isDeptSuperAdmin(target)
    && isDeptSuperAdmin({ dept: nextDept, dept_admin: nextDeptAdmin ? 1 : 0 });
  if (promoted || becomesSuper) {
    const deniedPw = await confirmPromotion(c, body.confirm,
      promoted
        ? (nextRole === 'owner' ? 'the Owner' : 'an Admin')
        : 'a department super admin');
    if (deniedPw) return deniedPw;
  }

  // Validate the password *before* writing anything: a rejected password used
  // to leave the role/department change behind, so a 400 still changed the user.
  const newPassword = typeof body.password === 'string' && body.password ? body.password : null;
  if (newPassword) {
    const problem = passwordProblem(newPassword);
    if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  }

  await updateUser(c.env.DB, sub, { role, dept, depts: deptsPatch, active, phone, deptAdmin, name, email, jobTitle, instagram, linkedin, teams, customLabel, customUrl, avaHue, avaColor });
  // A department taken off the account takes its grant with it: the ticks would
  // otherwise sit there for work the person no longer has any part of.
  if (deptsPatch !== undefined) {
    const settings = await getSettings(c.env.DB);
    const mine = settings.accessGrants && settings.accessGrants[sub];
    if (mine) {
      const left: Record<string, string[]> = {};
      for (const [floor, ticks] of Object.entries(mine)) {
        if (deptsPatch.some((d) => sameDept(d, floor))) left[floor] = ticks;
      }
      if (Object.keys(left).length !== Object.keys(mine).length) {
        settings.accessGrants = { ...settings.accessGrants, [sub]: left };
        if (!Object.keys(left).length) delete settings.accessGrants[sub];
        await saveSettings(c.env.DB, settings, me.sub);
      }
    }
    // The card cannot keep showing a department the person no longer works.
    const shown = settings.profileDepts && settings.profileDepts[sub];
    if (shown) {
      const keep = shown.filter((d) => deptsPatch.some((x) => sameDept(x, d)));
      if (keep.length !== shown.length) {
        if (keep.length) settings.profileDepts = { ...settings.profileDepts, [sub]: keep };
        else delete (settings.profileDepts || {})[sub];
        await saveSettings(c.env.DB, settings, me.sub);
      }
    }
  }
  if (newPassword) {
    await setPassword(c.env.DB, sub, await hashPassword(newPassword));
    // A password reset must actually lock the old holder out. Keep the caller's
    // own session when they reset themselves, drop everything else.
    const keepSelf = me.sub === sub ? String(c.get('sessionHash') || '') : '';
    const n = keepSelf
      ? await revokeOtherSessions(c.env.DB, sub, keepSelf)
      : await revokeOtherSessions(c.env.DB, sub, '');
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'password',
      `Password reset for ${target.name || target.email || sub}${n ? `, ${n} session(s) signed out` : ''}`);
  }
  // Profile edits get their own line in the audit trail: "role=…" does not say
  // that the address or the phone number on the card changed.
  if ([name, email, phone, jobTitle, instagram, linkedin, teams, customLabel, customUrl, avaHue, avaColor].some((v) => v !== undefined)) {
    const touched = [
      name !== undefined ? `name=${name || '-'}` : '',
      email !== undefined ? `email=${email || '-'}` : '',
      phone !== undefined ? `phone=${phone || '-'}` : '',
      jobTitle !== undefined ? `job title=${jobTitle || '-'}` : '',
      instagram !== undefined ? `instagram=${instagram || '-'}` : '',
      linkedin !== undefined ? `linkedin=${linkedin || '-'}` : '',
      teams !== undefined ? `teams=${teams || '-'}` : '',
      customUrl !== undefined ? `link=${customUrl || '-'}` : '',
      avaHue !== undefined ? `colour=${avaHue ?? 'auto'}` : '',
      avaColor !== undefined ? `own colour=${avaColor ?? 'auto'}` : '',
    ].filter(Boolean).join(', ');
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'profile',
      `${target.name || target.email || sub}: ${touched}`);
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'update',
    `${target.name || target.email || sub}: role=${role ?? target.role}, dept=${dept ?? '-'}, active=${active ?? target.active}${deptAdmin !== undefined ? ', dept admin=' + (deptAdmin ? 'yes' : 'no') : ''}`);
  // The row as it now stands. The browser patches its own copy from this, so a
  // role or department change shows on the screen that made it immediately
  // instead of waiting for the next read.
  return c.json({ ok: true, user: await getUser(c.env.DB, sub), ...await receipt(c) });
});

/**
 * One mailbox, two switches - and this is the admin's.
 *
 * The directory used to show a "mail off" badge and nothing else: an admin
 * could see that somebody was off but not tell whose decision it was, and could
 * not do anything about it without opening Settings and finding the row in a
 * folded list. This endpoint is the missing half of that screen.
 *
 * It only ever touches the admin's mute list. A person who switched their own
 * mail off cannot have it switched on by somebody else: their choice is not an
 * admin's to reverse, which is why that case answers 409 with the request path
 * in the message.
 */
app.post('/api/users/:sub/mail', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const sub = c.req.param('sub');
  const target = await getUser(c.env.DB, sub);
  if (!target) return c.json({ error: 'not_found' }, 404);
  const body = await jsonBody(c);
  // Absent means "on": the button that matters most is the way back.
  const on = body.on !== false;
  const me: User = c.get('user');
  if (on && target.mail_off) {
    return c.json(
      {
        error: 'mail_self_off',
        message: 'They switched their own work email off. Only they can switch it back on - or approve the request they send.',
      },
      409,
    );
  }
  const changed = on
    ? await unmuteInSettings(c.env.DB, sub, me.sub)
    : await muteInSettings(c.env.DB, sub, me.sub);
  const who = target.name || target.email || sub;
  if (changed) {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub,
      on ? 'mail-resumed' : 'mail-muted',
      `${who}: work email switched ${on ? 'back on' : 'off'} by ${me.name || me.email || 'an admin'}`);
  }
  return c.json({
    ok: true,
    changed,
    user: await getUser(c.env.DB, sub),
    // The saved settings come back with the answer so the directory repaints
    // its chips from the same write that changed them, without waiting a poll.
    settings: await getSettings(c.env.DB),
    ...await receipt(c),
  });
});

// ---------------------------------------------------------------- user likes & removal
/**
 * The heart on a profile card.
 *
 * One row per (viewer, profile) pair, so a like is a fact rather than a counter
 * that can drift, and taking it back is the same statement in reverse. This is
 * deliberately not written to the revision counter: a like changes no row the
 * workspace already holds, and waking every open tab for it would spend reads
 * to redraw a number only the open card shows.
 */
app.get('/api/users/:sub/likes', async (c) => {
  const sub = c.req.param('sub');
  const target = await getUser(c.env.DB, sub);
  if (!target) return c.json({ error: 'not_found' }, 404);
  const me: User = c.get('user');
  const row = await c.env.DB
    .prepare(
      `SELECT (SELECT COUNT(*) FROM user_likes WHERE to_sub = ?) AS likes,
              EXISTS(SELECT 1 FROM user_likes WHERE to_sub = ? AND from_sub = ?) AS liked`,
    )
    .bind(sub, sub, me.sub)
    .first<{ likes: number; liked: number }>();
  return c.json({ ok: true, likes: Number(row?.likes || 0), liked: !!row?.liked });
});

app.post('/api/users/:sub/likes', async (c) => {
  const sub = c.req.param('sub');
  const target = await getUser(c.env.DB, sub);
  if (!target) return c.json({ error: 'not_found' }, 404);
  const me: User = c.get('user');
  const had = await c.env.DB
    .prepare('SELECT 1 AS x FROM user_likes WHERE from_sub = ? AND to_sub = ?')
    .bind(me.sub, sub)
    .first<{ x: number }>();
  if (had) {
    await c.env.DB.prepare('DELETE FROM user_likes WHERE from_sub = ? AND to_sub = ?').bind(me.sub, sub).run();
  } else {
    await c.env.DB
      .prepare('INSERT INTO user_likes (from_sub, to_sub, created_at) VALUES (?, ?, ?)')
      .bind(me.sub, sub, new Date().toISOString())
      .run();
  }
  const row = await c.env.DB
    .prepare('SELECT COUNT(*) AS n FROM user_likes WHERE to_sub = ?')
    .bind(sub)
    .first<{ n: number }>();
  return c.json({ ok: true, liked: !had, likes: Number(row?.n || 0) });
});

/**
 * Remove a member. This is the one destructive user action, so the server owns
 * the three refusals the screen cannot be trusted to enforce: never yourself,
 * never the designated super admin, and never the last active Owner.
 */
app.delete('/api/users/:sub', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const sub = c.req.param('sub');
  const target = await getUser(c.env.DB, sub);
  if (!target) return c.json({ error: 'not_found' }, 404);
  const me: User = c.get('user');
  if (target.sub === me.sub) {
    return c.json({ error: 'self_delete', message: 'You cannot delete your own account' }, 400);
  }
  if (isRootAdmin(target, c.env)) {
    return c.json({ error: 'protected_account', message: 'The super admin account cannot be deleted' }, 403);
  }
  if (target.role === 'owner') {
    const owners = await c.env.DB
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1")
      .first<{ n: number }>();
    if ((owners?.n || 0) <= 1) {
      return c.json({ error: 'last_owner', message: 'There must always be one active Owner account' }, 400);
    }
  }
  await deleteUserAccount(c.env.DB, sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'delete',
    `${target.name || target.email || sub} removed by ${me.name || me.email || 'an admin'}`);
  return c.json({ ok: true, deletedUser: sub, ...await receipt(c) });
});

// ---------------------------------------------------------------- access requests
app.post('/api/access-requests', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const askRole = str(body.role, 40) ? roleValue(body.role) : null;
  if (str(body.role, 40) && !askRole) {
    return c.json({ error: 'bad_role', message: 'That role name is not allowed' }, 400);
  }
  const askDept = deptName(body.dept);
  if (!askRole && !askDept) {
    return c.json({ error: 'nothing_requested', message: 'Pick a role or a department to request' }, 400);
  }
  const open = await c.env.DB
    // Only a role/department ask blocks another one. Somebody waiting on a
    // mail decision still has every right to ask for the access they need.
    .prepare("SELECT 1 AS x FROM access_requests WHERE sub = ? AND status = 'pending' AND kind = 'access'")
    .bind(me.sub)
    .first();
  if (open) {
    return c.json({ error: 'already_pending', message: 'You already have a request waiting for approval' }, 409);
  }
  const note = str(body.note, 300);
  await createAccessRequest(c.env.DB, {
    id: crypto.randomUUID(),
    sub: me.sub,
    email: me.email,
    name: me.name,
    ask_role: askRole,
    ask_dept: askDept,
    note,
  });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'access', me.sub, 'request',
    `${me.name || me.email || 'user'} requested ${askRole || 'access'}${askDept ? ' · ' + askDept : ''}${note ? ' - ' + note : ''}`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.post('/api/access-requests/:id/decision', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const id = c.req.param('id');
  const req = await getAccessRequest(c.env.DB, id);
  if (!req || req.status !== 'pending') {
    return c.json({ error: 'not_pending', message: 'That request is no longer open' }, 404);
  }
  const body = await jsonBody(c);
  const approve = body.decision === 'approve';
  const note = str(body.note, 300);
  const me: User = c.get('user');
  const who = req.name || req.email || req.sub;

  // A mail ask is not an access ask: approving it means "stay off", denying it
  // means "mail comes back on". Both still close the request, so nothing can
  // sit in an admin's list forever.
  if (req.kind === 'mail') {
    const target = await getUser(c.env.DB, req.sub);
    if (!target) return c.json({ error: 'user_gone', message: 'That account no longer exists' }, 404);
    if (approve) {
      await setMailPref(c.env.DB, req.sub, true, req.note || null);
    } else {
      // "Turn mail back on" has to mean on. If an admin had also unticked them
      // in Settings, clearing only their own switch would leave them silent
      // with a card that says otherwise.
      await setMailPref(c.env.DB, req.sub, false);
      await unmuteInSettings(c.env.DB, req.sub, me.sub);
    }
    await decideAccessRequest(c.env.DB, id, approve ? 'approved' : 'denied', me.sub, note);
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'access', req.sub,
      approve ? 'mail-kept' : 'mail-resumed',
      approve
        ? `${who}: mail stays off - ${me.name || me.email || 'an admin'} agreed${note ? ' - ' + note : ''}`
        : `${who}: mail switched back on by ${me.name || me.email || 'an admin'}${note ? ' - ' + note : ''}`);
    return c.json({ ok: true, ...await receipt(c) });
  }

  // The mirror ask: "I was switched off in Settings, please switch me back on."
  // Approving removes them from the mute list; denying leaves them silent and
  // says so, which is the whole point of there being a request at all.
  if (req.kind === 'mail-on') {
    const target = await getUser(c.env.DB, req.sub);
    if (!target) return c.json({ error: 'user_gone', message: 'That account no longer exists' }, 404);
    const by = me.name || me.email || 'an admin';
    if (approve) {
      await unmuteInSettings(c.env.DB, req.sub, me.sub);
      await setMailPref(c.env.DB, req.sub, false);
    }
    await decideAccessRequest(c.env.DB, id, approve ? 'approved' : 'denied', me.sub, note);
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'access', req.sub,
      approve ? 'mail-resumed' : 'mail-kept',
      approve
        ? `${who}: work email switched back on by ${by}${note ? ' - ' + note : ''}`
        : `${who} asked for work email back - ${by} kept it off${note ? ' - ' + note : ''}`);
    return c.json({ ok: true, ...await receipt(c) });
  }

  if (approve) {
    const target = await getUser(c.env.DB, req.sub);
    if (!target) return c.json({ error: 'user_gone', message: 'That account no longer exists' }, 404);
    const role = req.ask_role ? roleValue(req.ask_role) : null;
    await updateUser(c.env.DB, req.sub, {
      role: role || undefined,
      dept: req.ask_dept || undefined,
    });
  }
  await decideAccessRequest(c.env.DB, id, approve ? 'approved' : 'denied', me.sub, note);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'access', req.sub,
    approve ? 'approved' : 'denied',
    `${who}: request ${approve ? 'approved' : 'denied'}${req.ask_role ? ' · role ' + req.ask_role : ''}${req.ask_dept ? ' · ' + req.ask_dept : ''}${note ? ' - ' + note : ''}`);
  return c.json({ ok: true, ...await receipt(c) });
});

// ---------------------------------------------------------------- self password
app.post('/api/auth/password', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const row = await findUserByEmail(c.env.DB, me.email || '');
  if (!row || !(await verifyPassword(String(body.current ?? ''), row.pass_hash))) {
    return c.json({ error: 'bad_password', message: 'Current password is wrong' }, 400);
  }
  const problem = passwordProblem(body.next);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  if (String(body.next) === String(body.current ?? '')) {
    return c.json({ error: 'same_password', message: 'That is the password you already use' }, 400);
  }
  await setPassword(c.env.DB, me.sub, await hashPassword(String(body.next)));
  // A changed password has to end the sessions it was protecting. Keeping them
  // alive is how "somebody knew my old password" stays true after the change.
  const keep = String(c.get('sessionHash') || '');
  const signedOut = await revokeOtherSessions(c.env.DB, me.sub, keep);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', me.sub, 'password',
    `${me.name || me.email || 'someone'} changed their password${signedOut ? `, ${signedOut} other device(s) signed out` : ''}`);
  return c.json({ ok: true, signedOut });
});

/**
 * A person editing their own row.
 *
 * Deliberately tiny: a name and a phone number. Role, department, the active
 * flag and the password stay behind the Users power, because those are things an
 * admin hands out - this is the difference between "ask an admin to fix my name"
 * and "it is my name".
 *
 * The body is a whitelist, not a filter. A `PATCH` that carried `role: 'owner'`
 * would otherwise be one typo away from a promotion.
 */
/* ── two-step sign-in: setting it up, and switching it off ──────────────
 * Nobody is enrolled by anybody else: a secret that an admin generated for you
 * is a secret that admin still has. The person starts it, an app proves it with
 * a code, and only then is it on. Recovery codes are shown once and stored as
 * hashes - the same rule the passwords follow.
 */


async function twoStepState(c: any) {
  const me: User = c.get('user');
  const row = await getTwoStep(c.env.DB, me.sub);
  let left = 0;
  try { left = (JSON.parse(String(row?.totp_recovery || '[]')) as string[]).length; } catch { left = 0; }
  return { on: Number(row?.totp_on) === 1, recovery_left: left, has_secret: !!row?.totp_secret };
}

app.get('/api/account/2fa', async (c) => c.json({ ...await twoStepState(c) }));

app.post('/api/account/2fa/start', async (c) => {
  const me: User = c.get('user');
  const state = await twoStepState(c);
  if (state.on) {
    // Not an error the screen should show: the account is already protected, so
    // the honest answer is "you are done", and the tab refreshes itself out of
    // the setup card instead of printing this sentence where the key goes.
    return c.json({ ok: true, already_on: true, message: 'Two-step sign-in is already on for this account.' });
  }
  const body = await jsonBody(c).catch(() => ({} as any));
  // The same key until it is proved, unless the caller asks for a new one.
  //
  // It used to be a fresh secret on every request, which is correct for an
  // abandoned attempt and wrong the moment somebody opens the card twice: the
  // app holds the first key, the database holds the second, and every code the
  // app shows is wrong - which reads as "two-step is broken" rather than "the
  // key changed".
  if (state.has_secret && body?.newKey !== true) {
    const row = await getTwoStep(c.env.DB, me.sub);
    if (row?.totp_secret) {
      return c.json({
        ok: true,
        secret: row.totp_secret,
        otpauth: otpauthUrl(String(row.totp_secret), me.email || me.sub),
        qr: await otpauthQr(String(row.totp_secret), me.email || me.sub),
        account: me.email || me.sub,
        reused: true,
      });
    }
  }
  const secret = newTotpSecret();
  await setTotpSecret(c.env.DB, me.sub, secret);
  return c.json({
    ok: true,
    secret,
    // What an authenticator app reads. The settings screen shows the secret in
    // groups of four so it can be typed by hand when a camera is not to hand.
    otpauth: otpauthUrl(secret, me.email || me.sub),
    // The same URI as a QR picture beside the key, for a phone camera.
    qr: await otpauthQr(secret, me.email || me.sub),
    account: me.email || me.sub,
  });
});

app.post('/api/account/2fa/confirm', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const row = await getTwoStep(c.env.DB, me.sub);
  const secret = String(row?.totp_secret || '');
  if (!secret) return c.json({ error: 'not_started', message: 'Start the setup first - there is no secret to check yet.' }, 400);
  if (!(await totpVerify(secret, body.code))) {
    return c.json({ error: 'bad_code', message: 'That code is not right. Check the phone\'s clock and try the next one.' }, 400);
  }
  const codes: string[] = Array.from({ length: 8 }, () => newRecoveryCode());
  const hashed = await Promise.all(codes.map((x) => sha256(x.replace(/[^A-Z0-9]/gi, '').toUpperCase())));
  await enableTotp(c.env.DB, me.sub, hashed);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', me.sub, '2fa',
    `${me.name || me.email} switched on two-step sign-in`);
  // The only time these are ever readable. They are not stored in clear.
  return c.json({ ok: true, recovery: codes, ...await receipt(c) });
});

app.post('/api/account/2fa/off', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const row = await getTwoStep(c.env.DB, me.sub);
  const secret = String(row?.totp_secret || '');
  const on = Number(row?.totp_on) === 1;
  if (!on) return c.json({ ok: true, already_off: true });
  // Switching it off is a security decision, so it costs a code - the current
  // one, or a recovery code if the phone is gone.
  let ok = await totpVerify(secret, body.code);
  if (!ok) {
    let list: string[] = [];
    try { list = JSON.parse(String(row.totp_recovery || '[]')); } catch { list = []; }
    const typed = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const idx = list.indexOf(await sha256(typed));
    if (idx >= 0) { list.splice(idx, 1); await spendRecovery(c.env.DB, me.sub, list); ok = true; }
  }
  if (!ok) return c.json({ error: 'bad_code', message: 'Enter the current six digits, or a recovery code, to switch it off.' }, 400);
  await disableTotp(c.env.DB, me.sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', me.sub, '2fa',
    `${me.name || me.email} switched off two-step sign-in`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.patch('/api/me', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const cols: [string, string | number | null][] = [];
  if (body.name !== undefined) {
    const name = str(body.name, 80);
    if (!name) return c.json({ error: 'bad_name', message: 'A name cannot be empty' }, 400);
    cols.push(['name', name]);
  }
  if (body.phone !== undefined) cols.push(['phone', str(body.phone, 30)]);
  // The rest of a person's own profile. These are about them, not about their
  // powers - role, department and access are an admin's call and stay on
  // /api/users - so the card's pencil can edit the same fields an admin can,
  // without handing anybody a way to promote themselves.
  for (const [key, max] of [['job_title', 60], ['instagram', 120], ['linkedin', 200], ['teams', 200]] as [string, number][]) {
    if (body[key] !== undefined) cols.push([key, str(body[key], max)]);
  }
  // One link of their own, with a word in front of it. `custom_url` is checked
  // rather than trusted: a card that renders any string as a link is how a
  // profile ends up pointing at `javascript:`.
  if (body.custom_label !== undefined) cols.push(['custom_label', str(body.custom_label, 40)]);
  if (body.custom_url !== undefined) {
    const raw = str(body.custom_url, 300);
    const url = customUrlValue(raw);
    if (raw && !url) {
      return c.json({ error: 'bad_url', message: 'That is not a link - paste a full address, like arssolartech.in' }, 400);
    }
    cols.push(['custom_url', url]);
  }
  // Their palette. Two values only: this app opens light by default and the
  // person can choose dark - following the operating system was tried and
  // removed, because a dark-mode laptop opening a plant's CRM dark is a
  // surprise, not a preference.
  if (body.theme !== undefined) {
    const t = String(body.theme ?? '').trim().toLowerCase();
    if (t && t !== 'light' && t !== 'dark') {
      return c.json({ error: 'bad_theme', message: 'Theme is light or dark' }, 400);
    }
    cols.push(['theme', t || null]);
  }

  // Their initials-face colour. A hue (0-359) they picked, or null to go back
  // to the colour their name picks - the same "clearing is a real edit" rule
  // the profile fields above follow. Anything else is refused, so the column
  // can only ever hold a colour the screen could have offered.
  if (body.ava_hue !== undefined) {
    const h = body.ava_hue === null ? null : Number(body.ava_hue);
    if (h !== null && (!Number.isInteger(h) || h < 0 || h > 359)) {
      return c.json({ error: 'bad_ava_hue', message: 'That is not a colour' }, 400);
    }
    cols.push(['ava_hue', h]);
  }

  // Their own colour from the picker, full #rrggbb. It outranks the hue
  // shortcut above; null clears it and the hue (or the name) takes over again.
  // Strictly shaped here so the column can only ever hold a colour a face
  // can wear - never markup, never a style string.
  if (body.ava_color !== undefined) {
    const col = body.ava_color === null ? null : String(body.ava_color).trim().toLowerCase();
    if (col !== null && !/^#[0-9a-f]{6}$/.test(col)) {
      return c.json({ error: 'bad_ava_color', message: 'That is not a colour' }, 400);
    }
    cols.push(['ava_color', col]);
  }

  // The picture. It is not an ordinary column either: uploading one also
  // stamps `photo_at`, which is the cache key the browser holds for a week, and
  // the size cap is enforced here because a browser-side resize can be skipped
  // by anyone with a console.
  let photoGiven = false;
  let photoSet: string | null = null;
  if (body.photo !== undefined) {
    photoGiven = true;
    const raw = typeof body.photo === 'string' ? body.photo.trim() : '';
    if (raw && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw)) {
      return c.json({ error: 'bad_photo', message: 'That is not a picture ARS can show - use a JPG, PNG or WebP' }, 400);
    }
    if (raw.length > PHOTO_MAX_CHARS) {
      return c.json({ error: 'photo_too_big', message: 'That photo is too large. Crop it smaller and try again.' }, 400);
    }
    photoSet = raw || null;
  }

  // Their own mail switch. It is not a profile column, so it is handled before
  // the update below and answers even when nothing else changed - a person
  // turning mail off is not sending an empty form.
  let mailGiven = false;
  let mailChanged: boolean | null = null;
  // 'all' or 'digest'. Bounded here so nothing else can land in the column, and
  // kept separate from `mailOff` because they answer two different questions.
  let modeGiven = false;
  if (body.mailMode !== undefined) {
    modeGiven = true;
    const mode = String(body.mailMode || '') === 'digest' ? 'digest' : 'all';
    await c.env.DB.prepare('UPDATE users SET mail_mode = ?, updated_at = ? WHERE sub = ?')
      .bind(mode, new Date().toISOString(), me.sub).run();
  }
  if (body.mailOff !== undefined) {
    mailGiven = true;
    const off = body.mailOff === true || body.mailOff === 1 || body.mailOff === '1' || body.mailOff === 'on';
    const note = str(body.note, 300);
    const db = c.env.DB;
    const cur = await getUser(db, me.sub);
    const wasOff = !!cur?.mail_off;
    const flipped = off !== wasOff;
    if (flipped) {
      mailChanged = off;
      await setMailPref(db, me.sub, off, note);
    }
    const who = me.name || me.email || 'Someone';
    if (off) {
      // Not silent: a request lands in Access control, which is where an admin
      // already looks when somebody wants something from them, and the admins
      // get the ordinary notification on top of it. One open ask at a time -
      // pressing the switch twice is a person, not two requests.
      const pending = await db
        .prepare("SELECT id FROM access_requests WHERE sub = ? AND kind = 'mail' AND status = 'pending'")
        .bind(me.sub)
        .first<{ id: string }>();
      if (!pending) {
        await createAccessRequest(db, {
          id: crypto.randomUUID(),
          sub: me.sub,
          email: me.email,
          name: me.name,
          ask_role: null,
          ask_dept: null,
          note: note || null,
          kind: 'mail',
        });
        await logEvent(db, { sub: me.sub, name: me.name }, 'access', me.sub, 'mail-off',
          flipped
            ? `${who} switched email notifications off${note ? ' - ' + note : ''}`
            : `${who} asked again to keep email notifications off${note ? ' - ' + note : ''}`);
        // The request above is the part that cannot go missing - it sits in
        // Access control until somebody acts. This is the courtesy on top: a
        // notification to the people who can decide, capped so that a
        // workspace with twenty admins does not turn one switch into twenty
        // emails, and with the settings read once instead of once per person.
        const admins = (await listUsers(db))
          .filter((u) => u.active && (u.role === 'owner' || u.role === 'admin') && u.sub !== me.sub)
          .slice(0, 5);
        if (admins.length) {
          const notifySettings = await getSettings(db);
          for (const a of admins) {
            await notifyUser(c, a, `${who} switched email off`,
              `${who} will get no work email from ARS until it is switched back on.` +
              `${note ? ' Reason: ' + note : ''} Open Access control to keep it off or turn it back on.`,
              null, notifySettings);
          }
        }
      }
    } else {
      // Turning it back on closes their own open ask instead of leaving an
      // admin to approve something that no longer applies.
      const withdrawn = await db
        .prepare("UPDATE access_requests SET status = 'withdrawn', decided_at = ?, decided_by = ? WHERE sub = ? AND kind = 'mail' AND status = 'pending'")
        .bind(new Date().toISOString(), me.sub, me.sub)
        .run();
      if (flipped) {
        await logEvent(db, { sub: me.sub, name: me.name }, 'access', me.sub, 'mail-on',
          `${who} switched email notifications back on${Number((withdrawn as any)?.meta?.changes ?? 0) ? ' (their open ask was withdrawn)' : ''}`);
      }
      // An admin may have switched them off in Settings. Their own switch then
      // says "on" while nothing arrives - the worst kind of quiet. Asking for it
      // back is a request, not a preference change, because the answer is not
      // theirs to write.
      const settingsNow = await getSettings(db);
      const mutedByAdmin = (settingsNow.notify.mailMute || []).some((x) => String(x) === String(me.sub));
      if (mutedByAdmin) {
        const asked = await db
          .prepare("SELECT id FROM access_requests WHERE sub = ? AND kind = 'mail-on' AND status = 'pending'")
          .bind(me.sub)
          .first<{ id: string }>();
        if (!asked) {
          await createAccessRequest(db, {
            id: crypto.randomUUID(),
            sub: me.sub,
            email: me.email,
            name: me.name,
            ask_role: null,
            ask_dept: null,
            note: note || null,
            kind: 'mail-on',
          });
          await logEvent(db, { sub: me.sub, name: me.name }, 'access', me.sub, 'mail-ask-on',
            `${who} asked for work email to be switched back on${note ? ' - ' + note : ''}`);
          const admins = (await listUsers(db))
            .filter((u) => u.active && (u.role === 'owner' || u.role === 'admin') && u.sub !== me.sub)
            .slice(0, 5);
          for (const a of admins) {
            await notifyUser(c, a, `${who} wants work email back`,
              `${who} has asked for work email to be switched back on. It was switched off in Settings, not by them.` +
              `${note ? ' Note: ' + note : ''}`, null, settingsNow);
          }
        }
      }
    }
  }

  // Written after the columns so one request that changes a name and a face is
  // still one row update each - and an audit line that mentions both.
  if (photoGiven) await setPhoto(c.env.DB, me.sub, photoSet);

  if (!cols.length) {
    // Only a request that carried nothing at all is a bad request: "mail is
    // already off, leave it off" is a real answer, not an error.
    if (!mailGiven && !photoGiven && !modeGiven) return c.json({ error: 'bad_request', message: 'Nothing to change' }, 400);
    if (photoGiven) {
      await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', me.sub, 'photo',
        `${me.name || me.email || 'Someone'} ${photoSet ? 'added a profile photo' : 'removed their profile photo'}`);
    }
    return c.json({ ok: true, user: await getUser(c.env.DB, me.sub), mailOff: mailChanged, ...await receipt(c) });
  }

  const sets = cols.map(([k]) => `${k} = ?`).join(', ');
  const db = c.env.DB;
  await db
    .prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE sub = ?`)
    .bind(...cols.map(([, v]) => v), new Date().toISOString(), me.sub)
    .run();
  // One audit row: it is what the Activity screen shows, and what tells the
  // other tabs on the network to pick the new name up without a reload.
  // The line the card reads says *what* changed, not just that something did:
  // "phone=98765…" next to the name settles an argument about a wrong number
  // the way "updated their profile" never can. Photo and mail-only changes
  // carry no columns and keep the old plain sentence.
  const who = cols.some(([k]) => k === 'name') ? cols.find(([k]) => k === 'name')![1] : me.name || me.email;
  const touched = cols.map(([k, v]) => `${k}=${v ?? '-'}`).join(', ').slice(0, 300);
  await logEvent(db, { sub: me.sub, name: me.name }, 'user', me.sub, 'profile',
    `${who} updated their profile${touched ? `: ${touched}` : ''}`);
  return c.json({ ok: true, user: await getUser(db, me.sub), ...await receipt(c) });
});
}

export function registerWelcomeRoute(app: Hono<Ctx>) {
/**
 * A welcome for one person, again.
 *
 * For the account that was created before this mail existed, or the one whose
 * inbox ate it. It can only ever be the code shape: whatever password that person
 * had is stored as a hash, so the honest mail offers a fresh start rather than a
 * password nobody can read back.
 */
app.post('/api/users/:sub/welcome', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const target = await getUser(c.env.DB, c.req.param('sub'));
  if (!target) return c.json({ error: 'not_found' }, 404);
  if (!target.email) return c.json({ error: 'no_email', message: 'That account has no email address' }, 400);
  if (!target.active) {
    return c.json({ error: 'inactive', message: 'That account is switched off - switch it back on first' }, 409);
  }
  const settings = await getSettings(c.env.DB);
  const me: User = c.get('user');
  // Every account gets its welcome, the owner's included - "send them a
  // welcome" is a promise about the person, not about their role. The one
  // difference is the shape of the way in: the owner's login must not depend on
  // a mailbox, so its stored password is left exactly as it is and the mail
  // carries a set-password code instead of the office word.
  const root = isRootAdmin(target, c.env);
  const password = root ? '' : standardPassword(target.name, target.email);
  if (!root) await setPassword(c.env.DB, target.sub, await hashPassword(password));
  const r = await sendWelcome(c.env, settings, target, {
    origin: mailOrigin(c.env, c),
    addedBy: me.name || me.email || '',
    resend: true,
    password,
    typedPassword: !root,
  });
  await setWelcomePending(c.env.DB, target.sub, r.status !== 'sent');
  // A mail that has actually gone stops being "waiting for later".
  if (r.status === 'sent') {
    const now = await getSettings(c.env.DB);
    const held = now.notify.welcomeHold || [];
    if (held.includes(target.sub)) {
      now.notify = { ...now.notify, welcomeHold: held.filter((x) => x !== target.sub) };
      await saveSettings(c.env.DB, now, me.sub);
    }
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', target.sub, 'welcome',
    r.status === 'sent'
      ? `Welcome mail sent to ${target.email} with ${root ? 'a set-password code' : 'the standard password'}`
      : `Welcome mail to ${target.email} not sent: ${r.error || r.status}`);
  return c.json({ ok: r.status === 'sent', status: r.status, error: r.error, mode: r.mode, to: target.email });
});
}

export function registerSessionRoutes(app: Hono<Ctx>) {
// ---------------------------------------------------------------- sessions
app.get('/api/sessions', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const rows = caps.users ? await listAllSessions(c.env.DB) : await listUserSessions(c.env.DB, me.sub);
  const current = String(c.get('sessionHash') || '');
  return c.json({
    sessions: rows.map((r) => ({
      id: r.id,
      device: describeAgent(r.user_agent),
      ip: r.ip,
      created_at: r.created_at,
      last_seen: r.last_seen,
      expires_at: r.expires_at,
      // How long this one has been open. Computed on the server so two tabs do
      // not disagree about it, and so a sleeping laptop's clock cannot turn a
      // long session into a short one.
      minutes: Math.max(0, Math.round((Date.now() - Date.parse(r.created_at)) / 60000)),
      current: current.startsWith(r.id),
      // The account this device belongs to. Without it the devices screen could
      // print a name but never group two tabs of one person, and the live panel
      // had nothing to join presence onto.
      sub: r.sub,
      user: caps.users && r.email ? { email: r.email, name: r.name } : undefined,
    })),
    scope: caps.users ? 'all' : 'own',
  });
});

app.post('/api/sessions/revoke', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const body = await jsonBody(c);
  const id = String(body.id || '');
  if (!id) return c.json({ error: 'bad_request', message: 'Which session?' }, 400);
  if (!caps.users && !(await listUserSessions(c.env.DB, me.sub)).some((r) => r.id.startsWith(id))) {
    return c.json({ error: 'forbidden', message: 'That session is not yours' }, 403);
  }
  const n = await revokeSession(c.env.DB, id, caps.users ? undefined : me.sub);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'session', id, 'revoke',
    `${me.name || me.email} signed out a device`);
  return c.json({ ok: true, revoked: n });
});

app.post('/api/sessions/revoke-others', async (c) => {
  const me: User = c.get('user');
  const keep = String(c.get('sessionHash') || '');
  const n = await revokeOtherSessions(c.env.DB, me.sub, keep);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'session', me.sub, 'revoke_others',
    `${me.name || me.email} signed out of ${n} other device${n === 1 ? '' : 's'}`);
  return c.json({ ok: true, revoked: n });
});
}

