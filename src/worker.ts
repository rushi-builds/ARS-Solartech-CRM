// ARS Solartech - Order to Dispatch Management System
// Cloudflare Worker: email + password auth, role-based JSON API and the SPA.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { SCHEMA_VERSION, ensureSchemaOnce, type RevisionRow } from './schema';


import { chatContext, roughTokens, type ChatFacts } from './ai-context';
import { LOGIN_FAILS, LOGIN_MAX_FAILS, LOGIN_OTP_MAX_SENDS, LOGIN_OTP_MAX_TRIES, LOGIN_OTP_TTL_MS, RESET_MAX_SENDS_PER_HOUR, RESET_MAX_TRIES, clearSessionCookie, completeSignIn, confirmPromotion, describeAgent, hashPassword, issueResetCode, loginBlocked, loginFailCount, maySignIn, newRecoveryCode, newTotpSecret, otpauthUrl, passwordProblem, passwordScore, readSessionToken, resetAskAllowed, resetCode, sameOrigin, sameSecret, sendWelcome, sha256, standardPassword, startSession, totpVerify, typedPasswordProblem, validEmail, verifyPassword } from './auth';
import { floorAssignmentGrant, designDelegationGrant, mayAssignStage, stageRequestFrom, isEligibleStageAssignee, openSalesHandover, tellDesignTeam, tellDesignFloor, openDesignAlreadyDone, resolveStageTeam, orderStatusStopsWorkflow, orderIsClosedOrComplete, rejectClosedOrderAction, workflowOrderForAction, closedWorkflowOrderIds, tellApprovers, answerStageRequest, nextDeptForOrder, assignForStage, handoffAlert, withReviewRights, tickDrawingApproval } from './assign';
import { checkLogin, clearLoginFailures, noteLoginFailure, throttleMessage } from './throttle';
import { buildDigest, buildEventMail, buildWelcomeMail, WELCOME_WORDS, type EventItem } from './mail';
import { SALES_WINDOW_MINUTES, shortHash } from './events';
import { aiNoticeIdeas, aiReady, type AiEnv } from './wording';
import { buildDelta } from './delta';
import { PAGE_ACTIONS, PAGES, ASSIGN_STAGES, DEFAULT_ACCESS, STAGE_META, STAGES, todayISO, workingDaysBetween, validDate, digestIsDue, adminReportIsDue, ACCESS_VERSION, withAccessVersion, seedCustomAccess, foldDept, sameDept, type AssignMode, type CompanySettings, type Settings, type StageKey } from './plan';
import { can, capabilities, cleanDeptList, departmentsOf, onSalesTeam, sharesDept, canSeeActivity, createAccessRequest, recordWaReceipt, queueNotification, getNotificationStatus, getTwoStep, createLoginTicket, bumpLoginEmailCode, consumeLoginTicket, getLoginEmailCode, loginEmailCodesSince, peekLoginTicket, putLoginEmailCode, spendLoginEmailCode, takeLoginTicket, setTotpSecret, enableTotp, spendRecovery, disableTotp, dashboard, decideAccessRequest, deleteDispatch, deleteOrder, enrich, ensureUser, createUser, deleteSession, findUserByEmail, getAccessRequest, isDeptSuperAdmin, isRootAdmin, canEditAccess, listAccessRequests, noUsersYet, purgeSessions, sessionUser, setPassword, getSettings, listDispatchRows, addDeptPerson, assignStage, deleteDeptPerson, listDeptPeople, listCustomers, getCustomer, saveCustomer, deleteCustomer, missingCustomers, nextId, fyPrefix, listOrderNotes, addOrderNote, deleteOrderNote, listOrderRows, scrubOrderDates, setOrderTags, deleteUserAccount, analytics, listBomConfigs, listBomLines, saveBomConfig, orderBomOf, applyBomConfig, clearOrderBom, paymentsOf, addPayment, deletePayment, listQuotes, getQuote, allQuoteLines, saveQuote, setQuoteStatus, markQuoteConverted, deleteQuote, listOutsideJobs, listLeads, getLead, createLead, updateLead, deleteLead, listLeadTouches, listSalesTargets, setSalesTarget, listConnections, getConnection, saveConnection, markConnection, recordIntake, listIntake, getOutsideJob, saveOutsideJob, setOutsideStatus, deleteOutsideJob, saveDispatchLines, dispatchLinesOf, setPod, listAttachments, countAttachments, saveAttachment, getAttachment, deleteAttachment, readAttachmentChunks, saveAttachmentChunk, reviewAttachment, departmentOf, listSavedViews, createSavedView, deleteSavedView, raiseAlert, listAlerts, unreadAlertCount, markAlertsRead, dismissAlert, clearAlerts, clearReadOutbox, readNotificationIds, markNotificationsRead, listFailedNotifications, resetNotification, listEvents, listEventEntities, listEventActors, listNotifications, listQcChecks, listStageRows, setOrderApproval, setMailPref, setPhoto, listUsers, getUser, setWelcomePending, logEvent, listUserSessions, listAllSessions, revokeSession, revokeSessionsFor, revokeOtherSessions, touchSession, touchSignIn, saveDispatch, saveOrder, saveQcChecks, saveSettings, saveStakeholder, setStage, updateUser, workload, createStageRequests, readAssignees, setStageApproval, setStageHold, type Action, type StageAssignee, type StageRequestKind, type Role, type User } from './db';
import { inspectFile , archiveNamedFile } from './files';
import { bomQuote, bomTotals, parseBomSheet, type BomLine } from './bom';
import { deliveryState, shipComplete, shipKey, shipLabel, shipPieces } from './ship';
import { csvOf, zipStore } from './backup';
import { DOC_FIELD_LABELS, DOC_NUMBERS, buildInvoice, buildOrderDoc, coverHtml, createShare, deliverMail, fileFor, getEdits, lastSends, listSends, markSend, readShare, recordSend, buildStatement, buildQuoteDoc, renderDoc, renderStatement, saveEdits } from './docs';
import { base64Of, bytesOf, driveConfigured, driveRead, driveUpload } from './gdrive';
import { frameAncestorsFor, httpsTarget, isHttpsRequest } from './https';
import { inr } from './money';
import { payTerm, payWhole, payPctLabel } from './pay';
import { quoteState, quoteNext, quoteDaysLeft, poCheck, quoteToOrderFields, quoteTotals, quoteExpiry } from './quote';
import { OUTSIDE_BASES, outsideLedger, outsideOverSent } from './outside';
import { LEAD_STAGES, LEAD_SOURCES, LOST_REASONS, CLOSE_REASONS, leadStageOf, leadIsOpen, leadStageLabel, leadSourceLabel, lostReasonLabel, leadValue, leadFunnel, lostBreakdown, repScoreboard, leadProblems, leadTimeline, sanitizeLeadParse, maskLeadContacts, groundLeadNumbers, LEAD_PARSE_COATINGS, LEAD_PARSE_STRUCTURES, LEAD_PARSE_TYPES } from './sales';
import { CHANNELS, channelOf, sourceFor, readArrival, placeArrival, mergeArrival, phoneKey, type Arrival } from './intake';
import { addMonthsTo, attributor, byOwner, bySource, calendarWeeks, colourFor, dealValue, deltaOf, salesTeamRows, periodRows, MEASURES, measureTotal, monthBuckets, monthsBetween, OWNER_COLOURS, ownerInk, inWindow, nextActionFor, pipelineCards, pipelineColumns, stageDwell, stageOdds, periodOf, previousPeriod, totalsOf, windowRows, type DealRow, type Measure, type Period } from './analytics';
import type { Env } from './env';
import { addr, claimMail, logMail, replyAddress, secretHint, sendMail, senderFor, timedFetch } from './mail-send';


export type Ctx = { Bindings: Env; Variables: { user: User; caps: Record<string, boolean>; revRow?: RevisionRow; sessionHash?: string } };
import { str, deptName, num, date } from './helpers';
import { companyWarnings, notifyWarnings, sameJson, sanitizeSettings, sameAccess, restrictAccess, restrictDeptAccess, restrictPeople } from './settings';

import { announceNoteMentions, deliverOne, mailSilent, muteInSettings, notifyUser, unmuteInSettings } from './notify';

import { siteOrigin, mailOrigin, runDigest, alertSweepDue, markAlertSwept, eventSweepNeedsRun, runAlertSweep, runEventSweep, runAdminReport } from './cron';
import { rosterFrom, deptRoster, headsFrom, escalations, derivedData } from './roster';
import type { Escalation } from './roster';
import { nudgeLive, revisionToken, receipt } from './receipt';
import { registerBackupRoutes } from './routes-backup';
import { registerOrderCoreRoutes, registerOrderPayRoutes, registerOrderTailRoutes } from './routes-orders';
import { registerAuthRoutes, registerUsersRoutes, registerWelcomeRoute, registerSessionRoutes } from './routes-identity';
import { registerOutsideRoutes, registerSalesLeadsRoutes, registerCustomerRoutes, registerStatementRoutes } from './routes-sales';
import { registerQuoteRoutes, registerDocumentRoutes } from './routes-docs';
import { orderConversation, buildAnyDoc, docIdOf } from './docs';
import { TDS_HUMAN, salesCap, tdsHistory, QC_RESULTS, DOC_KIND_OK, docStoreKind } from './docs';
import type { TdsEntry } from './docs';
import { aiActionOf } from './ai-context';
import { PHOTO_MAX_CHARS, instagramHandle, linkedinHandle, customUrlValue, teamsHandle, resolveUserRef } from './profile';
import { noteLoginFail } from './auth';
import { nowISO } from './helpers';
import { flagLateChange } from './assign';
import { BACKUP_TABLES, BACKUP_HIDDEN } from './backup';
import { MAX_FILE, D1_FALLBACK_MAX, D1_FILE_LIMIT, CHUNK_BYTES, safeName, archiveOcRef, archiveLabel, archiveOriginalName } from './files';
import { jsonBody, guard, guardWrite } from './http-helpers';
import { salesDenied, salesAct, resolveOrderOwner, shopRatePerKwp, resolveShopRatePerKwp, leadView, targetBoard, touchKindLabel, connectionView, tenDigits, LEAD_FORM_FIELDS, staleLead, CLOCK, isRealDay, followLead } from './sales';
import { outsideView } from './outside';
import { paymentView, orderBalance } from './pay';
import { ROLES, roleValue, deptChoicesFor, forClient, snapshot, bomLineOut, shipLineOut, expandDelta } from './snapshot';


const app = new Hono<Ctx>();

/**
 * Always https, before anything else looks at the request.
 *
 * Registered first on purpose: this has to run for the HTML, for the assets and
 * for `/api/*` alike, because `run_worker_first` puts every one of them through
 * this Worker. The one answer that must never happen is a 200 over plain http -
 * that is the page a browser calls "Not secure", and the workspace behind it is
 * the same workspace either way.
 */
app.use('*', async (c, next) => {
  const target = httpsTarget(c.req.raw);
  if (!target) return next();
  // HSTS is ignored on an http response, and still worth sending: a browser
  // that has already learned it will not even make this request next time.
  return new Response(null, {
    status: 308,
    headers: {
      location: target,
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'cache-control': 'public, max-age=300',
      'referrer-policy': 'strict-origin-when-cross-origin',
    },
  });
});

// Cheap hardening on every response. Headers coming back from the asset binding
// are immutable, so they are copied onto a fresh Response rather than edited.
app.use('*', async (c, next) => {
  await next();
  const h = new Headers(c.res.headers);
  if (!h.has('X-Content-Type-Options')) h.set('X-Content-Type-Options', 'nosniff');
  // X-Frame-Options cannot express "this other host may frame me" - it has no
  // allowlist - so on a preview request it is left off entirely and the CSP's
  // frame-ancestors decides. Everywhere else the old same-origin rule stands.
  if (!h.has('X-Frame-Options') && !frameAncestorsFor(c.req.raw).includes('e2b.app')) {
    h.set('X-Frame-Options', 'SAMEORIGIN');
  }
  if (!h.has('Referrer-Policy')) h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!h.has('Permissions-Policy')) h.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  if (!h.has('Content-Security-Policy')) {
    h.set(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        // Cloudflare's Web Analytics beacon is injected by the platform when
        // automatic setup is on. Allowing its two hosts stops the browser from
        // blocking it and logging a CSP error on every page load.
        "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
        // The live channel is a WebSocket on this same origin; without `wss:`
        // a browser that enforces connect-src kills it while https pages try to
        // upgrade, and live sync silently falls back to the seven-second poll.
        "connect-src 'self' https://cloudflareinsights.com wss: ws://localhost:* ws://127.0.0.1:*",
        // Anything this page ever loads by an http URL is fetched over https
        // instead, so one forgotten absolute URL cannot quietly split the page
        // between a secure document and an insecure subresource - which is what
        // makes a browser show a mixed-content warning on an otherwise correct
        // setup.
        "upgrade-insecure-requests",
        frameAncestorsFor(c.req.raw),
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );
  }
  // A browser only learns HSTS from an https response, so this is set exactly
  // where it can be read - and on every response, not only the first one, so a
  // visitor whose browser has not yet seen it is told again on the next page.
  if (isHttpsRequest(c.req.raw) && !h.has('Strict-Transport-Security')) {
    h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // Cache only the two files that carry a fingerprint in their URL (build.mjs
  // appends ?v=<hash>), and cache them hard: a changed file always arrives
  // under a changed URL, so the old copy can never be the one served. Everything
  // else - the HTML, /api/*, the health probe - stays fresh, and in particular
  // the HTML must never be cached, because that is what points at the hashes.
  //
  // `no-cache` rather than `no-store` for the uncached set: the browser may keep
  // a copy but has to revalidate, which costs one conditional request and saves
  // the whole document.
  const path = new URL(c.req.url).pathname;
  const isFingerprintedAsset = /\/(app\.js|styles\.css)$/.test(path) && !!c.req.query('v');
  if (isFingerprintedAsset) {
    // The asset layer may already have attached a Cache-Control; override it,
    // because a fingerprinted asset is safe to cache forever.
    h.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (!h.has('Cache-Control')) {
    h.set('Cache-Control', 'no-cache');
  }
  // This is an internal tool behind a sign-in, not a website. It should never be
  // in a search result: a customer looking up "ARS Solartech" finding a login
  // screen instead of the real site is both confusing and free reconnaissance.
  //
  // Only HTML carries the header. An asset-set-wide rule would also tag the
  // hashed JS and CSS and send a robots fetch down the same path as a browser.
  const type = h.get('Content-Type') || '';
  if (type.includes('text/html') && !h.has('X-Robots-Tag')) {
    h.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  // Say what these files actually are. Without an explicit charset a browser is
  // free to guess, and the guess is not always UTF-8 - the em dashes and the
  // rupee sign came back through a Latin-1 lens, which reads as mojibake in the
  // middle of otherwise correct English. Coding the charset, not hoping for it.
  const low = type.toLowerCase();
  if ((low.startsWith('text/') || low.startsWith('application/javascript')) && !low.includes('charset=')) {
    h.set('Content-Type', `${type}; charset=utf-8`);
  }
  // A WebSocket handshake must keep the socket attached to its 101. Rebuilding
  // that Response drops the `webSocket` property, and the constructor then
  // rejects status 101 - which surfaces as a 500 about status ranges, three
  // layers away from the actual cause. Pass upgrades through untouched.
  if (c.res.status === 101) return;
  c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers: h });
});


// Public readiness probe (registered before the auth guard on purpose).
// Also runs the idempotent schema bootstrap so a fresh deployment is usable.
app.get('/healthz', async (c) => {
  // Uptime checkers should keep polling this, even though the whole origin is
  // closed to crawlers.
  c.header('X-Robots-Tag', 'noindex');
  try {
    await ensureSchemaOnce(c.env.DB);
    return c.json({ ok: true, db: 'ready', at: new Date().toISOString() });
  } catch (err) {
    // The probe answers one question for a stranger: is it up. The database's
    // own complaint goes to the log, where it belongs - a D1 error string can
    // name tables and queries, and this endpoint needs no login.
    console.error('HEALTHZ db error', (err as any)?.stack || err);
    return c.json({ ok: false, db: 'error' }, 500);
  }
});

// ---------------------------------------------------------------- auth (public)


// Identity routes (registerAuthRoutes) live in ./routes-identity (routes slice R3).
registerAuthRoutes(app);



// Document routes (registerQuoteRoutes) live in ./routes-docs (routes slice R5).
registerQuoteRoutes(app);


// ---------------------------------------------------------------- the work that leaves the gate


// Sales routes (registerOutsideRoutes) live in ./routes-sales (routes slice R4).
registerOutsideRoutes(app);



// Sales routes (registerSalesLeadsRoutes) live in ./routes-sales (routes slice R4).
registerSalesLeadsRoutes(app);


// ---------------------------------------------------------------- when the money comes in


// Order routes (registerOrderPayRoutes) live in ./routes-orders (routes slice R2).
registerOrderPayRoutes(app);


// ---------------------------------------------------------------- department people
app.post('/api/dept-people', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c);
  const dept = deptName(body.dept);
  if (!dept) return c.json({ error: 'dept_required', message: 'Pick a department first' }, 400);
  const name = str(body.name, 80);
  const email = str(body.email, 120);
  const phone = str(body.phone, 30);
  if (!name && !email && !phone) {
    return c.json({ error: 'name_required', message: 'Enter a name, email or mobile' }, 400);
  }
  const me: User = c.get('user');
  await addDeptPerson(c.env.DB, { id: crypto.randomUUID(), dept, name, email, phone });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dept', dept, 'person_add',
    `${name || email || phone} added to ${dept}`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.delete('/api/dept-people/:id', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const id = c.req.param('id');
  const me: User = c.get('user');
  await deleteDeptPerson(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dept', id, 'person_remove', 'Department contact removed');
  return c.json({ ok: true, ...await receipt(c) });
});

// ---------------------------------------------------------------- dispatches
app.post('/api/dispatches', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const body = await jsonBody(c);
  const orderId = str(body.order_id, 40);
  if (!orderId) return c.json({ error: 'order_required' }, 400);
  const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(orderId).first();
  if (!order) return c.json({ error: 'order_not_found' }, 404);
  const qty = num(body.qty);
  if (qty === null || qty <= 0) return c.json({ error: 'qty_required' }, 400);

  const id = str(body.id, 40) || (await nextId(c.env.DB, 'DSP-', 'dispatches'));
  await saveDispatch(c.env.DB, { ...body, id, order_id: orderId, qty }, c.get('user').sub, true);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'create',
    `${qty} MT for ${orderId}${body.invoice ? ' (invoice ' + body.invoice + ')' : ''}`);
  return c.json({ ok: true, id, ...await receipt(c) });
});

/**
 * Import a lorry sheet.
 *
 * The dispatch log is filled from paperwork that already exists - a row per
 * invoice in the transporter's sheet, or in the shop's own. Typing fourteen
 * rows by hand is how a log ends up a week behind, so the same CSV that the
 * office keeps can be handed over as is: an order id, a quantity and an
 * invoice are enough to record a dispatch, and the rest is filled in when it
 * is known.
 *
 * Rows are checked one at a time and reported one at a time. A bad row does not
 * stop the import and does not get a guessed order id: it comes back in
 * `problems` with the reason, and the rows around it are saved.
 */
app.post('/api/dispatches/import', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  const u: User = c.get('user');
  const dryRun = body.dryRun === true;
  const created: string[] = [];
  const problems: { row: number; text: string; reason: string }[] = [];
  // One read for the order book, not one per row: an import of two hundred
  // rows would otherwise be two hundred queries.
  const known = new Set(
    ((await c.env.DB.prepare('SELECT id FROM orders').all<{ id: string }>()).results || []).map((r) => r.id),
  );
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const orderId = str(r.order_id, 40).toUpperCase();
    const label = `${orderId || 'row ' + (i + 1)}${r.invoice ? ' · ' + String(r.invoice).slice(0, 20) : ''}`;
    if (!orderId) {
      problems.push({ row: i + 1, text: label, reason: 'No order id' });
      continue;
    }
    if (!known.has(orderId)) {
      problems.push({ row: i + 1, text: label, reason: `Order ${orderId} is not in the order book` });
      continue;
    }
    const qty = num(r.qty);
    if (qty === null || qty <= 0) {
      problems.push({ row: i + 1, text: label, reason: 'Quantity must be a number above zero' });
      continue;
    }
    for (const k of ['pdate', 'adate']) {
      if (r[k] && !validDate(r[k])) {
        problems.push({ row: i + 1, text: label, reason: `${k} "${String(r[k]).slice(0, 24)}" is not a date` });
      }
    }
    if (dryRun) continue;
    try {
      const id = await nextId(c.env.DB, 'DSP-', 'dispatches');
      await saveDispatch(c.env.DB, {
        id,
        order_id: orderId,
        batch: str(r.batch, 40),
        qty,
        pdate: validDate(r.pdate) ? r.pdate : null,
        adate: validDate(r.adate) ? r.adate : null,
        vehicle: str(r.vehicle, 40),
        transporter: str(r.transporter, 80),
        invoice: str(r.invoice, 60),
        eway: str(r.eway, 40),
        lr: str(r.lr, 40),
        remarks: str(r.remarks, 300),
      }, u.sub, true);
      created.push(id);
    } catch {
      problems.push({ row: i + 1, text: label, reason: 'Could not be saved' });
    }
  }
  const summary = dryRun
    ? `${rows.length} rows checked, ${problems.length} problem(s)`
    : `${created.length} dispatch${created.length === 1 ? '' : 'es'} imported, ${problems.length} problem(s)`;
  if (!dryRun) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', null, 'import', summary);
  }
  return c.json({
    ok: true,
    dryRun,
    checked: rows.length,
    created: created.length,
    ids: created,
    problems,
    ...(dryRun ? {} : await receipt(c)),
  });
});

app.patch('/api/dispatches/:id', async (c) => {
  const denied = guard(c, 'disp');
  if (denied) return denied;
  const id = c.req.param('id');
  const body = await jsonBody(c);
  await saveDispatch(c.env.DB, { ...body, id }, c.get('user').sub, false);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'update', `${u.name || 'user'} updated dispatch ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});

app.delete('/api/dispatches/:id', async (c) => {
  const denied = guard(c, 'delete');
  if (denied) return denied;
  const id = c.req.param('id');
  await deleteDispatch(c.env.DB, id);
  const u: User = c.get('user');
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'dispatch', id, 'delete', `${u.name || 'user'} deleted dispatch ${id}`);
  return c.json({ ok: true, ...await receipt(c) });
});


app.put('/api/settings', async (c) => {
  const body = await jsonBody(c);
  let s = sanitizeSettings(body);
  const u: User = c.get('user');
  // The Access matrix is independently grantable. Its holder may save the
  // matrix without also gaining authority over planning or company settings.
  const before = await getSettings(c.env.DB);
  if (!(c.get('caps') as Record<string, boolean>)?.settings) {
    if (!canEditAccess(u, before.accessPeople, before.accessDept)) return guard(c, 'settings');
    const matrixKeys = new Set(['access', 'accessDept', 'accessPeople', 'accessGrants', 'profileDepts', 'accessCustom', 'accessVersion']);
    for (const key of Object.keys(before)) {
      if (!matrixKeys.has(key) && body[key] !== undefined && !sameJson(body[key], (before as any)[key])) {
        return c.json({ error: 'forbidden', message: 'You cannot change planning or company settings' }, 403);
      }
    }
    s = { ...before, access: s.access, accessDept: s.accessDept, accessPeople: s.accessPeople,
      accessGrants: s.accessGrants, profileDepts: s.profileDepts, accessCustom: s.accessCustom };
  }
  // Without the Users power (a department super admin on a lower role) the
  // access matrix cannot move Users/Settings/Delete/Approval or the top roles.
  // The mail server, the senders, the letterhead and the firm's own details are
  // the Admin login's plumbing - the same people Access control belongs to. The
  // planning form does not show them to an owner any more, and hiding a tab is
  // not a permission: without this, an owner's tab could still be pointed at
  // another server through the API with one hand-made request.
  // A workspace with no Admin account yet has nobody else to set the mail up:
  // the account that ran the setup is an owner, and it must be able to configure
  // its own shop. From the day an Admin exists, the plumbing is the admin's.
  const admins = (await listUsers(c.env.DB)).filter((x) => x.active && String(x.role) === 'admin').length;
  const canPlumb = canEditAccess(u, before.accessPeople, before.accessDept) || admins === 0;
  if (!canPlumb) {
    s.notify = before.notify;
    s.company = before.company;
  }
  // An older tab, or a card that only edits the plan, does not send this key at
  // all. Treating "absent" as "empty" would wipe every personal list on an
  // unrelated save, so only an explicit value replaces what is stored.
  // Absent keys keep what is stored. An older tab, or a card that only edits the
  // "Send it later" is a note about where the reminder lives, not a mail
  // setting of its own: a card that does not send it (the planning form, an
  // older tab) keeps the list instead of emptying it.
  if (!body || !body.notify || body.notify.welcomeHold === undefined) {
    s.notify = { ...s.notify, welcomeHold: before.notify.welcomeHold || [] };
  }
  // plan, does not send these at all - treating "absent" as "empty" would wipe
  // every personal list, or every custom role, on an unrelated save.
  if (!body || body.access === undefined) s.access = before.access;
  if (!body || body.accessPeople === undefined) s.accessPeople = before.accessPeople;
  // The department rules are a third way to answer the same question, so a card
  // that does not send them must not delete them either.
  if (!body || body.accessDept === undefined) s.accessDept = before.accessDept || {};
  // Same rule for the invented controls: a card that does not send them (the
  // planning form, an older tab) must not delete every one of them.
  if (!body || body.accessCustom === undefined) s.accessCustom = before.accessCustom || [];
  // A card that does not send the per-person grants (an older tab, a settings
  // form) must not wipe them either.
  if (!body || body.accessGrants === undefined) s.accessGrants = before.accessGrants || {};
  // The same for which departments a card shows.
  if (!body || body.profileDepts === undefined) s.profileDepts = before.profileDepts || {};
  // The firm's own details are edited on one card only; every other save posts
  // the rest of Settings without them and must not blank the invoice header.
  if (!body || body.company === undefined) s.company = before.company;
  // The mail tab and the planning tab are two cards with one row of truth
  // between them. A card sends only the keys it owns; a key it did not send is
  // unchanged, not empty. Without this, saving the plan posted defaults for the
  // mail settings it never showed - the same value written from two places, and
  // whichever saved last won.
  if (!body || body.notify === undefined) s.notify = before.notify;
  if (!body || body.stageSla === undefined) s.stageSla = (before.stageSla || {}) as any;
  if (!body || body.assign === undefined) s.assign = (before.assign || {}) as any;
  // A save that does not carry the switch leaves it where it was - unless that
  // save is the old per-step table arriving with "least busy" in it, which is the
  // switch being asked for in the only language that record knows.
  if (!body || body.autoAssign === undefined) {
    const legacy = ASSIGN_STAGES.some((k) => ['busy', 'named'].includes(String(body?.assign?.[k]?.mode || '')));
    if (!legacy) s.autoAssign = before.autoAssign === true;
  }
  if (!body || body.dur === undefined) s.dur = before.dur;
  if (!body || body.cap === undefined) s.cap = before.cap;
  if (!body || body.tight === undefined) s.tight = before.tight;
  if (!body || body.off === undefined) s.off = before.off;
  if (!body || body.holidays === undefined) s.holidays = before.holidays;
  // Who may edit the matrix, and the rule the Settings screen draws from.
  //
  // The owner always may. So may the Super Admin department - the old rule, kept
  // because a department is how this app says "this person runs the workspace".
  // But the *role* has to count too: an account with the Users power can already
  // create a person and set that person's role, which is more than the matrix
  // does, so refusing it the matrix was a limit that protected nothing and only
  // produced the worst kind of screen - a tick that saves, shows, and changes
  // nothing for the people it was meant for. Anyone who may hand out access may
  // say what that access is.
  // Access control is the Admin login's, plus anybody an admin has ticked the
  // Users power for. An Owner does not get it by role any more - and a
  // department name is a place in the plant, not a set of keys.
  const mayEditMatrix = canEditAccess(u, before.accessPeople, before.accessDept);
  if (!mayEditMatrix) {
    s.access = before.access;
    s.accessPeople = before.accessPeople;
    s.accessDept = before.accessDept || {};
    s.accessCustom = before.accessCustom || [];
    s.accessGrants = before.accessGrants || {};
    s.profileDepts = before.profileDepts || {};
    // Say so, instead of saving the plan and quietly dropping the matrix - that
    // silent drop is what made the form look like it had worked.
    //
    // A key the caller did not send is "unchanged", not "empty": the planning
    // card posts only the plan, and comparing its absent `accessPeople` against
    // the stored lists would refuse a perfectly ordinary save with a message
    // about access control.
    const asked = sanitizeSettings(body);
    const sentAccess = !body || body.access === undefined ? null : !sameAccess(before.access, asked.access);
    const sentPeople = !body || body.accessPeople === undefined ? null : !sameAccess(before.accessPeople, asked.accessPeople);
    const sentCustom = !body || body.accessCustom === undefined
      ? null
      : JSON.stringify(before.accessCustom || []) !== JSON.stringify(asked.accessCustom || []);
    const sentDept = !body || body.accessDept === undefined
      ? null
      : JSON.stringify(before.accessDept || {}) !== JSON.stringify(asked.accessDept || {});
    const sentGrants = body && body.accessGrants !== undefined &&
      JSON.stringify(before.accessGrants || {}) !== JSON.stringify(asked.accessGrants || {});
    const sentProfiles = body && body.profileDepts !== undefined &&
      JSON.stringify(before.profileDepts || {}) !== JSON.stringify(asked.profileDepts || {});
    if (sentAccess === true || sentPeople === true || sentCustom === true || sentDept === true || sentGrants || sentProfiles) {
      return c.json(
        {
          error: 'matrix_locked',
          message: 'You do not have access to change Access control. Your other settings were not saved.',
        },
        403,
      );
    }
  } else if (!can(u, 'users', before.access, before.accessPeople, before.accessDept)) {
    s.access = restrictAccess(before.access, s.access);
    s.accessPeople = restrictPeople(before.accessPeople, s.accessPeople);
    // Handing somebody a floor is handing out access: it keeps the Users power,
    // the same as the matrix does. Everyone else's rows survive untouched.
    s.accessGrants = before.accessGrants || {};
    s.profileDepts = before.profileDepts || {};
    // Same rule for a department: the powerful actions survive only where they
    // already were, so nobody can hand their department more than they hold.
    s.accessDept = restrictDeptAccess(before.accessDept || {}, s.accessDept || {});
  }
  // A control the admin has just invented arrives ticked for everybody.
  //
  // The other reading - "it exists, nobody holds it, so nobody may use it" - is
  // how adding "Login" shut the whole plant out of the CRM on the afternoon it
  // was added. A restriction is an untick somebody makes; a control nobody has
  // is a door nobody can open, which is not what "add an access control" means.
  // Everything is seeded: the roles, the department rules and the personal
  // lists, because each of the three can replace the others.
  const beforeKeys = new Set((before.accessCustom || []).map((d) => d && d.key).filter(Boolean));
  const addedKeys = (s.accessCustom || []).map((d) => d && d.key).filter((k) => !!k && !beforeKeys.has(k));
  if (addedKeys.length) {
    const seeded = seedCustomAccess(s.access, s.accessDept, s.accessPeople, addedKeys);
    s.access = seeded.access;
    s.accessDept = seeded.accessDept;
    s.accessPeople = seeded.accessPeople;
    // Per-person floor grants also replace floor rules, so a new control must
    // start enabled there too, just like it does in personal and role lists.
    s.accessGrants = Object.fromEntries(Object.entries(s.accessGrants || {}).map(([sub, floors]) =>
      [sub, Object.fromEntries(Object.entries(floors || {}).map(([floor, list]) =>
        [floor, [...new Set([...list, ...addedKeys])]]))]));
  }
  /* The departments on an account are written in one place, and this is it.
   *
   * Access control gives somebody a floor by granting them work there; the rest
   * of the app - assignment, hand-over alerts, the team list, the workload -
   * asks the account's own department list, so granting adds the floor to it and
   * taking the grant back removes it again. Nothing else is touched: a floor
   * somebody already worked by hand stays exactly where it is.
   *
   * The same pass keeps the card list honest: a department that is no longer on
   * an account cannot be shown on that person's card.
   */
  {
    const granted: Record<string, Record<string, string[]>> = { ...(s.accessGrants || {}) };
    const shown: Record<string, string[]> = {};
    const people = await listUsers(c.env.DB);
    for (const person of people) {
      const mine = granted[person.sub] || {};
      const had = (before.accessGrants && before.accessGrants[person.sub]) || {};
      let effectiveDepts = departmentsOf(person);
      if (Object.keys(mine).length || Object.keys(had).length) {
        const was = effectiveDepts;
        // A floor that was granted and is not granted now was taken back here, so
        // it leaves with the grant. Anything else on the account stays.
        const target = was.filter((d) => !Object.keys(had).some((k) => sameDept(k, d))
          || Object.keys(mine).some((k) => sameDept(k, d)));
        for (const floor of Object.keys(mine)) {
          if (!target.some((d) => sameDept(d, floor))) target.push(floor);
        }
        const same = target.length === was.length
          && target.every((d) => was.some((x) => x.toLowerCase() === d.toLowerCase()));
        if (!same) await updateUser(c.env.DB, person.sub, { dept: person.dept ?? null, depts: target });
        effectiveDepts = target;
      }
      const askShow = (s.profileDepts && s.profileDepts[person.sub]) || [];
      if (askShow.length) {
        const keep = askShow.filter((d) => effectiveDepts.some((x) => sameDept(x, d)));
        if (keep.length) shown[person.sub] = keep;
      }
    }
    s.accessGrants = granted;
    s.profileDepts = shown;
  }
  await saveSettings(c.env.DB, s, u.sub);
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'settings', '1', 'update',
    `Design ${s.dur.des}d, approval ${s.dur.apr}d, procurement ${s.dur.pro}d, capacity ${s.cap} MT/day`);
  // Who may do what is not a planning number. A change to the permission matrix
  // gets its own audit row, because it is the one settings save that can hand
  // somebody the power to delete an order - and it is what the security mail
  // reads. Only an actual change is written, so the ordinary weekly tweak of a
  // lead time stays one row.
  const matrixMoved = ['access', 'accessPeople', 'accessDept', 'accessGrants', 'profileDepts', 'accessCustom']
    .filter((k) => !sameJson((before as unknown as Record<string, unknown>)[k], (s as unknown as Record<string, unknown>)[k]));
  if (matrixMoved.length) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'access', null, 'access-changed',
      `Permission matrix updated by ${u.name || u.email || 'an admin'} (${matrixMoved.join(', ')})`);
  }
  /* A door that closes has to close behind the people already through it.
   *
   * Taking the Login tick away used to mean "from their next sign-in", which for
   * somebody who stays signed in all day is the same as "never". Every account
   * whose door is now shut loses its sessions on the spot, and the audit trail
   * says so once, with their names, because this is the one save that can empty
   * a room.
   */
  if (matrixMoved.length) {
    const shut: User[] = [];
    for (const row of await listUsers(c.env.DB)) {
      if (!row.active) continue;
      if (await maySignIn(c.env.DB, row, s, c.env)) continue;
      await revokeSessionsFor(c.env.DB, row.sub);
      shut.push(row);
    }
    if (shut.length) {
      if (c.env.LIVE) {
        try {
          const live = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
          await live.fetch('https://live.internal/revoke', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ subs: shut.map((row) => row.sub) }), signal: AbortSignal.timeout(5000) });
        } catch (e) { console.error('live access revocation failed', e); }
      }
      await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'access', null, 'login-revoked',
        `Access denied and signed out: ${shut.map((r) => r.name || r.email || r.sub).join(', ')}`);
    }
  }

  /* The planning numbers are not a row: they are the arithmetic every order is
   * read through. Saving them changes each order's planned dates, its RAG and
   * its countdown, and the dashboard on top of that - but the delta could only
   * name the settings row, so every open tab kept the old dates beside a new
   * setting until somebody reloaded.
   *
   * `replan` is the marker that says "nothing you hold is still true": the
   * next poll answers with a full snapshot. It is only written when a key that
   * actually feeds the planner moves, so a mail toggle or a role tick still
   * costs one settings row and nothing else. */
  const PLAN_KEYS = ['dur', 'cap', 'tight', 'off', 'holidays'];
  const moved = PLAN_KEYS.filter((k) =>
    JSON.stringify((before as unknown as Record<string, unknown>)[k] ?? null)
    !== JSON.stringify((s as unknown as Record<string, unknown>)[k] ?? null));
  if (moved.length) {
    await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'replan', null, 'settings',
      `Planning inputs changed (${moved.join(', ')}): design ${before.dur.des}→${s.dur.des}d, `
      + `procurement ${before.dur.pro}→${s.dur.pro}d, production ${before.cap}→${s.cap} MT/day`);
  }
  // The settings above are already safe to store; this only tells the person
  // which of the values they typed did not survive, so nothing important
  // quietly goes back to a default.
  const warnings = [...notifyWarnings(body), ...companyWarnings(body)];
  return c.json({ ok: true, warnings, settings: s, ...await receipt(c) });
});

// ---------------------------------------------------------------- stakeholders
app.put('/api/stakeholders', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const u: User = c.get('user');
  for (const [i, r] of rows.entries()) {
    const dept = str(r.dept, 60);
    if (!dept) continue;
    await saveStakeholder(c.env.DB, {
      dept,
      person: str(r.person, 80) || undefined,
      phone: str(r.phone, 30) || undefined,
      email: str(r.email, 120) || undefined,
      scope: str(r.scope, 200) || undefined,
      sort: i,
    });
  }
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'stakeholder', null, 'update',
    `${rows.length} department contacts saved`);
  return c.json({ ok: true, ...await receipt(c) });
});

// Identity routes (registerUsersRoutes) live in ./routes-identity (routes slice R3).
registerUsersRoutes(app);


// ---------------------------------------------------------------- bulk import
app.post('/api/import', async (c) => {
  const denied = guard(c, 'order');
  if (denied) return denied;
  const body = await jsonBody(c);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  const u: User = c.get('user');
  const dryRun = body.dryRun === true;
  let created = 0;
  const skipped: string[] = [];
  const problems: { row: number; text: string; reason: string }[] = [];
  // Orders that arrived with no drawing: one mail to the design floor at the end
  // of the batch, not one per row.
  const waiting: { id: string; customer: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const customer = str(r.customer, 200);
    const label = String(r.customer || r.project || r.id || `row ${i + 1}`).slice(0, 80);
    if (!customer) {
      skipped.push(label);
      problems.push({ row: i + 1, text: label, reason: 'No customer name' });
      continue;
    }
    // Dates are the usual culprit in a sheet export: Excel gives serial numbers
    // and dd/mm/yyyy strings. Anything unreadable is imported as "no date" and
    // reported, rather than silently dropped or crashing the plan later.
    for (const k of ['po_date', 'conf_date', 'due_date']) {
      if (r[k] && !validDate(r[k])) problems.push({ row: i + 1, text: label, reason: `${k} "${String(r[k]).slice(0, 24)}" is not a date` });
    }
    if (r.mt !== undefined && r.mt !== '' && !Number.isFinite(Number(r.mt))) {
      problems.push({ row: i + 1, text: label, reason: `mt "${String(r.mt).slice(0, 24)}" is not a number` });
    }
    if (dryRun) continue;
    try {
      const id = await nextId(c.env.DB, fyPrefix(), 'orders');
      await saveOrder(
        c.env.DB,
        id,
        {
          customer,
          project: r.project,
          structure_type: r.structure_type,
          kwp: r.kwp,
          mt: r.mt,
          po_date: r.po_date,
          conf_date: r.conf_date,
          due_date: r.due_date,
          priority: r.priority || 'Medium',
          sales_owner: r.sales_owner,
          o_des: r.o_des,
          o_pro: r.o_pro,
          o_prd: r.o_prd,
          remarks: r.remarks,
          // The value the OC printed. Without these two lines an imported order
          // arrived "not priced" even when the file had its taxable amount.
          rate: r.rate,
          gst: r.gst,
          grand_total: r.grand_total,
          document_values: r.document_values,
          // The OC number the file printed, kept beside our own id.
          ref: r.ref,
          status: 'open',
          // The two intake answers, when the sheet carries them.
          design_ready: r.design_ready === 'yes' ? 'yes' : r.design_ready === 'no' ? 'no' : undefined,
        },
        u.sub,
        true,
      );
      // An imported order was taken by the person who imported it, so the
      // hand-over is done on arrival here too - same rule as the form.
      await openSalesHandover(c.env.DB, id, u);
      // A sheet that names its designers puts them on Design at import, the same
      // way the form's chips do. A name that matches no active account is left
      // for the office to assign rather than guessed.
      const namedDesigners = String(r.designers || '')
        .split(/[,;/|]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
      const team: StageAssignee[] = [];
      for (const ref of namedDesigners) {
        const target = await resolveUserRef(c.env.DB, ref);
        if (isEligibleStageAssignee(target, 'des')) team.push({ sub: target!.sub, name: target!.name || target!.email || null });
      }
      if (team.length) await assignStage(c.env.DB, id, 'des', team, u.sub);
      // The sheet's own answer decides it here too: a batch whose drawings are
      // already made does not open on Design. "Already made" with no designer
      // named is not that answer - it is an order whose drawing nobody can
      // vouch for, so it opens in the pool and the row says why.
      if (String(r.design_ready || '') === 'yes') {
        if (team.length) {
          await openDesignAlreadyDone(c, id, u, str(r.conf_date, 20) || null);
        } else {
          waiting.push({ id, customer });
          problems.push({
            row: i + 1,
            text: label,
            reason: 'design marked done but no designer matched - left open in Design',
          });
        }
      } else {
        // "No" means the drawing is work. The row has to exist for it to be work
        // on: without it the order appeared in the book with no Design step at
        // all, so it never reached the Design desk and nobody was told. The form
        // has always done this through openSalesHandover; the import did not.
        const desMeta = STAGE_META.find((m) => m.key === 'des') || { key: 'des', label: 'Design & BOM', dept: 'Design' };
        const auto = await assignForStage(c.env.DB, id, desMeta, await getSettings(c.env.DB), await listUsers(c.env.DB), u)
          .catch(() => null);
        if (auto) {
          await tellDesignTeam(c, id, customer, [{ sub: auto.sub, name: auto.name || auto.email || null }], u).catch(() => {});
        } else {
          waiting.push({ id, customer });
        }
      }
      created++;
    } catch (err) {
      // A row that fails to save must say why. "1 skipped" with no reason sent
      // somebody hunting through a PDF for a mistake the database had made.
      const why = String((err && (err as any).message) || err || 'save failed').slice(0, 140);
      skipped.push(`${customer} (save failed)`);
      problems.push({ row: i + 1, text: label, reason: `save failed: ${why}` });
    }
  }
  // The whole batch, in one mail. A dry run tells nobody anything: it wrote
  // nothing, so there is nothing to take.
  if (!dryRun && waiting.length) await tellDesignFloor(c, waiting, u).catch(() => {});
  const summary = dryRun
    ? `${rows.length} rows checked, ${problems.length} problem(s)`
    : `${created} orders imported, ${skipped.length} skipped`;
  await logEvent(c.env.DB, { sub: u.sub, name: u.name }, 'order', null, dryRun ? 'import_check' : 'import', summary);
  return c.json({
    ok: true,
    dryRun,
    checked: rows.length,
    created,
    skipped,
    problems: problems.slice(0, 100),
    snapshot: dryRun ? undefined : await snapshot(c),
  });
});

// ---------------------------------------------------------------- import-file archive
app.post('/api/import-files', async (c) => {
  // Require Drive configured; import files go to Drive only, no D1 fallback.
  if (!driveConfigured(c.env)) {
    return c.json({ error: 'archive_unavailable', message: 'Import file archive not configured' }, 503);
  }
  const denied = guard(c, 'order');
  if (denied) return denied;
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'bad_request', message: 'Expected a file upload' }, 400);

  const file = form.get('file');
  if (!file || typeof file === 'string') return c.json({ error: 'bad_request', message: 'No file was sent' }, 400);

  const declared = (file as File).size || 0;
  const limit = 25 * 1024 * 1024; // 25 MB for import files
  if (declared > limit) {
    return c.json(
      { error: 'too_large', message: `Import files up to 25 MB are allowed` },
      413,
    );
  }

  const filename = safeName((file as File).name);
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const seen = inspectFile(bytes, filename, limit);
  if (!seen.ok) {
    return c.json({ error: 'file_rejected', message: seen.reason || 'That file was refused.' }, 415);
  }
  const mime = seen.mime;

  // Look up the system order number from the OC reference, so the file name
  // carries the order id (e.g. 001, 024) before the OC reference.
  const ocRef = String(form.get('oc_ref') || '').trim();
  let orderNum = String(form.get('order_num') || '').trim();
  if (!orderNum && ocRef) {
    try {
      const row = await c.env.DB.prepare('SELECT id FROM orders WHERE ref = ?').bind(ocRef).first<{ id: string | null }>();
      const m = String(row?.id || '').match(/ARS-\d+-(\d+)/);
      if (m) orderNum = m[1];
    } catch {}
  }

  // The bridge must support slash-separated paths (see README) before this is deployed.
  const sent = await driveUpload(c.env, {
    base64: base64Of(bytes),
    fileName: archiveOriginalName(filename, ocRef, orderNum),
    mimeType: mime,
    folder: 'ARS Software Cloud Data/OC and Imported Orders',
    dedupeScope: 'import-original',
  });
  if (!sent.ok) {
    // Never acknowledge an archive that did not save the bytes. The import
    // screen keeps the form open so the user can retry without creating orders.
    return c.json({ ok: false, error: 'archive_unavailable', message: (sent as any).message || 'Archive unavailable' }, 502);
  }

  return c.json({ ok: true, storage: 'gdrive', fileId: String(sent.fileId), folder: 'ARS Software Cloud Data/OC and Imported Orders', name: filename, size: bytes.length });
});


// ---------------------------------------------------------------- event mail
/**
 * The sweep that turns "something happened" into one mail to the right person.
 *
 * Three rules decide everything here, and they are the same three everywhere:
 *
 *   1. **One fact, one mail.** Every send claims a row keyed by the fact, so a
 *      five-minute cron, an overlapping cron and a manual run cannot post the
 *      same thing twice. A claim is permanent; a failed send stays claimable.
 *   2. **Volume is decided here, not by whoever is typing.** Security warnings
 *      always go out (a ceiling on mail must never silence a warning); normal
 *      ones ride an hourly round-up; sales is batched into half hours and twice
 *      a day; a "this is your step" mail is at most three a day per person.
 *   3. **Nothing historical.** The first run after a deploy records where the
 *      audit log had got to and mails nothing, because a new deployment
 *      announcing last week's events is the worst possible first impression.
 *
 * The source of truth is the audit log the app already writes. A separate
 * outbox was considered and rejected: it would be a second record of what
 * happened, and the two would drift.
 */


async function mailCountByPrefix(db: D1Database, sub: string, day: string, prefix: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM mail_log WHERE sub = ? AND day = ? AND kind LIKE ?')
    .bind(sub, day, prefix.replace(/[%_]/g, '') + '%')
    .first<{ n: number }>();
  return Number(row?.n) || 0;
}




/**
 * Run the event sweep by hand.
 *
 * Settings → Mail gets a button for this because the alternative is waiting for
 * something to go wrong at nine in the morning to find out whether the warning
 * path works. It reports what it decided, not just what it sent, so an operator
 * can see "first run, nothing historical" instead of a silent zero.
 */
// Backup routes live in ./routes-backup (routes pilot slice R1).
registerBackupRoutes(app);

/**
 * One message from the office, to everybody (or one department).
 *
 * The admin's own channel, and deliberately a separate route from the briefing:
 * a person writing to the team is not a scheduled job, and the two must not share
 * a claim or a counter. Three properties matter more than the feature:
 *
 *   · **not a repeat machine** - the claim key is a hash of the sender, the
 *     subject, the message and the day, so pressing Send twice, or the browser

 *     retrying, produces one envelope per person, not two;
 *   · **not a way around a mute** - somebody who switched mail off does not get
 *     it, because "off" has to mean off everywhere;
 *   · **not silent when mail is paused** - with the master switch off this refuses
 *     and says so, rather than reporting a send that never left.
 */
app.post('/api/mail/broadcast', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as any));
  const subject = String(str(body?.subject, 120) || '').trim().slice(0, 110) || 'A message from the office';
  const message = String(body?.message ?? '').replace(/\r/g, '').trim().slice(0, 1500);
  if (message.length < 5) {
    return c.json({ error: 'bad_request', message: 'Write the message first - a subject alone is not a message.' }, 400);
  }
  const dept = String(str(body?.dept, 60) || '').trim();
  const settings = await getSettings(c.env.DB);
  if (!settings.notify.email) {
    return c.json({ error: 'mail_off', message: 'Mail is paused. Switch the system on before sending to the team.' }, 400);
  }
  const users = await listUsers(c.env.DB);
  const muted = new Set((settings.notify.mailMute || []).map(String));
  const targets = users.filter((u) => u.active && u.email && !muted.has(String(u.sub)) &&
    (!dept || departmentsOf(u).some((d) => sameDept(d, dept))));
  if (!targets.length) {
    return c.json({ error: 'nobody', message: dept ? `Nobody in ${dept} has an address that takes mail.` : 'Nobody has an address that takes mail.' }, 400);
  }
  const today = todayISO();
  const id = shortHash(`${me.sub}|${dept}|${subject}|${message}|${today}`);
  const out = { sent: 0, failed: 0, skipped: 0, people: targets.length, today };
  for (const u of targets) {
    const payload = buildEventMail(u, settings, {
      kind: 'message',
      label: 'From the office',
      subject,
      title: subject,
      items: [],
      note: message,
      // Who wrote it, so a message carries the same accountability as any other
      // mail that leaves the building.
      foot: `Sent by ${me.name || me.email || 'an admin'} from Settings.`,
      origin: mailOrigin(c.env, c),
    });
    if (!payload) continue;
    const claimKind = `bc:${id}`;
    const claimed = await claimMail(c.env.DB, { sub: u.sub, day: today, kind: claimKind, to: payload.to });
    if (!claimed) { out.skipped += 1; continue; }
    const r = await sendMail(c.env, settings, payload, `bc:${id}:${u.sub}`, undefined, {
      sub: u.sub, kind: 'admin', day: today,
    });
    await logMail(c.env.DB, {
      sub: u.sub, day: today, kind: claimKind, to: payload.to,
      subject: payload.subject, status: r.status, error: r.error,
    });
    if (r.status === 'sent') out.sent += 1; else out.failed += 1;
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'broadcast',
    `Message to ${dept || 'everyone'}: ${subject.slice(0, 60)} - ${out.sent} sent, ${out.failed} failed`);
  return c.json({ ok: true, ...out, ...await receipt(c) });
});

app.post('/api/mail/events/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const result = await runEventSweep(c.env, c.env.DB, { force: true });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'event_sweep',
    `${result.security} security, ${result.sales} new-order, ${result.turn} hand-off mail(s) - ${result.failed} failed`);
  return c.json({ ok: true, ...result, ...await receipt(c) });
});

app.post('/api/alerts/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as any));
  // A plain HTTP request has no ExecutionContext in every runner, so only pass
  // it on when it exists; the sweep awaits its own sends either way.
  let ctx: ExecutionContext | undefined;
  try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
  const result = await runAlertSweep(c.env, c.env.DB, { dryRun: body?.dryRun === true, ctx });
  if (!body?.dryRun) {
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'sweep',
      `${result.raised} alert(s) raised, ${result.delivered} message(s) sent`);
  }
  return c.json({ ok: true, ...result });
});

// ---------------------------------------------------------------- escalations + alerts
// Raises alerts to the department super admins (or the management team when a
// department has none) for every stage that crossed the escalation window.
app.post('/api/escalations/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const data = await derivedData(c.env.DB);
  const list = data.escalations as Escalation[];
  const users = data.users as User[];
  const fallback = users.filter((u) => u.active && ['owner', 'admin', 'manager'].includes(u.role));
  const deptAdmins = new Map<string, User[]>();
  for (const u of users) {
    if (!u.active || !isDeptSuperAdmin(u)) continue;
    for (const dept of departmentsOf(u)) {
      const key = foldDept(dept);
      deptAdmins.set(key, [...(deptAdmins.get(key) || []), u]);
    }
  }
  const seen = new Set<string>();
  let alerts = 0;
  for (const e of list) {
    const people = deptAdmins.get(foldDept(e.dept)) || fallback;
    for (const p of people) {
      const key = p.sub + '|' + e.id;
      if (seen.has(key)) continue;
      seen.add(key);
      alerts += await notifyUser(
        c,
        p,
        `${e.level}: ${e.customer}`,
        `${e.stage} is ${e.days} day${e.days === 1 ? '' : 's'} overdue${e.assignee ? ' with ' + e.assignee : ''} on ${e.id}.`,
        e.id,
      );
    }
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', null, 'escalation',
    `${list.length} overdue order(s) checked, ${alerts} alert(s) queued`);
  return c.json({ ok: true, orders: list.length, alerts, ...await receipt(c) });
});


app.get('/api/delta', async (c) => {
  const db = c.env.DB;
  // The row the guard already read. Without it a poll reads it twice; with it,
  // a poll with nothing to report reads exactly one row in total.
  const revRow = c.get('revRow') as RevisionRow | undefined;
  const today = todayISO();
  const clientDay = c.req.query('day');
  const cursor = {
    rev: String(c.req.query('rev') || ''),
    // Date-derived order status and dashboard totals must all be recomputed at
    // midnight, even if no database row changed while the tab was open.
    seq: clientDay && clientDay !== today ? 0 : Number(c.req.query('seq')),
  };
  const delta = await buildDelta(
    db,
    cursor,
    today,
    () => snapshot(c),
    revRow ? { rev: revRow.n ?? 0, seq: revRow.events_seq ?? 0 } : undefined,
  );

  // A delta is a fragment: it only means anything applied on top of the state a
  // client already holds. Caching it, or letting a shared cache answer a second
  // caller with it, would hand one user's rows to another.
  c.header('Cache-Control', 'private, no-store');
  if (delta.note !== 'delta') return c.json(delta);
  const expanded = await expandDelta(c, delta.changes || {});
  // `deleted` is a list of instructions, not rows: keep it out of `expanded` so
  // the two never disagree about what a key means.
  const deleted = delta.changes?.deleted;
  // Members who no longer exist. Kept beside `deleted` because both are
  // instructions to remove a row the client already holds, not rows to add.
  const deletedUsers = delta.changes?.deletedUsers;

  // If a *different* client is asking, this call is itself the proof that a
  // change is waiting for the others - nudge them rather than waiting for their
  // next poll. Doing it here means every write path is covered by construction:
  // a mutation, a cron job and a second browser all end up in this route.
  if ((delta.note === 'delta' && expanded && Object.keys(expanded).length) || deleted?.length) {
    let ctx: ExecutionContext | undefined;
    try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
    // Awaited deliberately: without an ExecutionContext a floating promise is
    // dropped, and the push would never leave the Worker.
    await nudgeLive(c.env, ctx, delta.revision);
  }
  return c.json({ ...delta, expanded, deleted, deletedUsers });
});

app.get('/api/revision', async (c) => {
  const me: User = c.get('user');
  // Answered from the row the guard read: one row, no extra query.
  const revRow = c.get('revRow') as RevisionRow | undefined;
  const token = revRow ? String(revRow.n ?? 0) : await revisionToken(c.env.DB);
  return c.json({ token, today: todayISO(), sub: me.sub });
});

// Send one alert to yourself to prove the channels work.
/**
 * Send today's briefing now, to everybody or to one person, whatever the clock
 * says. This is the button that makes the feature testable: nobody should have
 * to wait until 09:00 tomorrow to find out whether their mail is broken.
 */
/**
 * What the cron does, exposed as a route so it can be tested without waiting an
 * hour. It honours the same rules: nothing if the briefing is off, nothing if
 * this person already had theirs today.
 */
app.post('/api/digest/cron', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const settings = await getSettings(c.env.DB);
  const due = digestIsDue(settings);
  if (!settings.notify.digest) return c.json({ ok: false, skipped: 'briefing is off' });
  const result = await runDigest(c.env, c.env.DB);
  return c.json({ ok: true, due, ...result });
});

app.post('/api/digest/run', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const result = await runDigest(c.env, c.env.DB, { force: true });
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'digest',
    `${result.sent} briefing(s) sent, ${result.failed} failed`);
  return c.json({ ok: true, ...result });
});

/**
 * The exact email one person would receive, rendered and returned as HTML
 * instead of sent. Nothing leaves the building, so the layout can be checked
 * without spending a real message or trusting that the provider is configured.
 */
/**
 * "Send test" from the Settings card.
 *
 * Exactly one mail, to the person who clicked, and nobody else. It deliberately
 * bypasses the daily ceiling - a human is asking for one mail - but it does not
 * bypass the master switch, because a test that ignores the switch would prove
 * the provider works while the workspace is paused, which is the wrong thing to
 * prove. The result is returned inline so the button can report what happened
 * instead of leaving the operator to check an inbox.
 */
app.post('/api/mail/test', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can send a test mail' }, 403);
  }
  const db = c.env.DB;
  const [settings, orders, stages, dispatches, users] = await Promise.all([
    getSettings(db), listOrderRows(db), listStageRows(db), listDispatchRows(db), listUsers(db),
  ]);
  const today = todayISO();
  const roster = await deptRoster(db);
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  const payload = buildDigest(me, enriched, settings, users, today, { origin: mailOrigin(c.env, c) });
  if (!payload) {
    return c.json({ error: 'nothing_to_send', message: 'No briefing has anything in it today, so there is nothing to test with.' }, 200);
  }
  const testFrom = `${senderFor(c.env, settings, 'digest').name} <${senderFor(c.env, settings, 'digest').email}>`;
  const r = await sendMail(c.env, settings, payload, `test:${me.sub}:${today}:${Date.now()}`, testFrom, {
    sub: me.sub, kind: 'digest', day: today, bypassLimit: true,
  });
  return c.json({
    ok: r.status === 'sent',
    status: r.status,
    error: r.error,
    to: payload.to,
    subject: payload.subject,
    from: senderFor(c.env, settings, 'digest'),
    replyTo: replyAddress(c.env, settings),
  });
});

/**
 * Today's mail, one line per person.
 *
 * "His mail did not come" is answered from data rather than from the code: this
 * says, for each account, whether today's mail was sent, is still going, or
 * failed and with which provider error - and says nothing at all for a person
 * who was skipped because there was nothing to read.
 */
app.get('/api/mail/today', async (c) => {
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can read the mail log' }, 403);
  }
  const settings = await getSettings(c.env.DB);
  // The shop's day, the same one the sweep filed its rows under - not the
  // server's. Reading a different calendar here is how the card said "pending"
  // about a mail that had already gone out.
  const day = todayISO();
  const rows = await c.env.DB
    .prepare('SELECT sub, kind, to_addr, status, error, sent_at FROM mail_log WHERE day = ? ORDER BY sent_at DESC')
    .bind(day)
    .all();

  // A blank line in the log is not an answer. Somebody with no row today was
  // either switched off, skipped because there was nothing to read, or simply
  // not reached yet - and those three need three different fixes.
  //
  // This used to answer that by rebuilding every order, stage and dispatch the
  // plant has and running the whole briefing for each person, on a card that is
  // open for hours at a time: about 1,900 rows every five minutes per admin, to
  // learn three words. The sweep now records the skip it actually made (kind
  // `digest_quiet`), so the card reads the log and the roster and nothing else.
  const users = await listUsers(c.env.DB);
  const mute = new Set((settings.notify.mailMute || []).map(String));
  const bySub = new Map((rows.results || []).filter((r: any) => r.kind === 'digest').map((r: any) => [String(r.sub), r]));
  const quietSubs = new Set((rows.results || []).filter((r: any) => r.kind === 'digest_quiet').map((r: any) => String(r.sub)));
  const people = users
    .filter((u) => u.active && u.email)
    .map((u) => {
      const row: any = bySub.get(String(u.sub));
      let status = row ? String(row.status) : '';
      let error = row?.error || null;
      if (!status) {
        // Two different silences, two different fixes: an admin switched them
        // off, or they switched themselves off. Saying which is the difference
        // between a support call and a shrug.
        if (u.mail_off) status = 'self';
        else if (mute.has(String(u.sub))) status = 'muted';
        else if (quietSubs.has(String(u.sub))) status = 'quiet';
        else status = 'pending';
      }
      return { sub: u.sub, name: u.name || u.email, to: u.email, status, error, sent_at: row?.sent_at || null };
    })
    .sort((a, b) => ('sent,failed,sending,pending,quiet,muted'.indexOf(a.status) - 'sent,failed,sending,pending,quiet,muted'.indexOf(b.status))
      || String(a.name).localeCompare(String(b.name)));
  // The quiet marker is bookkeeping, not a mail: it must not show up in a list
  // of things that were sent.
  return c.json({ day, rows: (rows.results || []).filter((r: any) => r.kind !== 'digest_quiet'), people });
});

/**
 * The dispatch log: what actually left, when, to whom, as which sender, and
 * whether it worked. This is the data behind "View Dispatch Logs".
 *
 * Admin-only: it contains every recipient address and every provider error
 * message, which is more than a normal account needs to see.
 */
app.get('/api/mail/logs', async (c) => {
  const caps = c.get('caps') as Record<string, boolean>;
  if (!caps.settings && !caps.users) {
    return c.json({ error: 'forbidden', message: 'Only an admin can read the dispatch log' }, 403);
  }
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 50));
  const rows = await c.env.DB
    .prepare(
      `SELECT at, kind, to_addr, from_addr, reply_to, subject, status, error, detail
         FROM dispatch_logs ORDER BY id DESC LIMIT ?`,
    )
    .bind(limit)
    .all();
  const counts = await c.env.DB
    .prepare(
      `SELECT status, COUNT(*) AS n FROM (SELECT status FROM dispatch_logs ORDER BY id DESC LIMIT 500) GROUP BY status`,
    )
    .all();
  return c.json({
    logs: rows.results || [],
    summary: Object.fromEntries((counts.results || []).map((r: any) => [r.status, r.n])),
    limit,
  });
});

app.get('/api/digest/preview', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const wantSub = c.req.query('sub');
  if (wantSub && wantSub !== me.sub && !caps.users) {
    return c.json({ error: 'forbidden', message: 'You can only preview your own briefing' }, 403);
  }
  const [settings, orders, stages, dispatches, users] = await Promise.all([
    getSettings(c.env.DB),
    listOrderRows(c.env.DB),
    listStageRows(c.env.DB),
    listDispatchRows(c.env.DB),
    listUsers(c.env.DB),
  ]);
  const roster = await deptRoster(c.env.DB);
  const today = todayISO();
  const enriched = enrich(orders, stages, dispatches, settings, headsFrom(roster), today);
  const who = wantSub ? users.find((u) => u.sub === wantSub) : users.find((u) => u.sub === me.sub) || me;
  if (!who) return c.json({ error: 'not_found' }, 404);
  const payload = buildDigest(who, enriched, settings, users, today, { origin: mailOrigin(c.env, c) });
  if (!payload) return c.json({ error: 'no_email', message: 'That account has no email address' }, 400);
  if (c.req.query('format') === 'text') return c.text(payload.text);
  if (c.req.query('format') === 'json') {
    return c.json({ subject: payload.subject, to: payload.to, ...payload.summary, text: payload.text });
  }
  return new Response(payload.html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
});

// Identity routes (registerWelcomeRoute) live in ./routes-identity (routes slice R3).
registerWelcomeRoute(app);


/**
 * What the welcome mail will look like, with the words as they are typed.
 *
 * A preview, not a send: no code is minted, nothing is logged, and the sample
 * person is clearly a sample. Without this the only way to see a template was to
 * mail somebody and ask them to read it back.
 */
app.get('/api/mail/welcome/preview', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const settings = await getSettings(c.env.DB);
  const me: User = c.get('user');
  const sender = senderFor(c.env, settings, 'admin');
  const payload = buildWelcomeMail({
    to: 'amit.design@example.com',
    name: 'Amit Pawar',
    email: 'amit.design@example.com',
    role: 'Editor',
    dept: 'Design',
    origin: mailOrigin(c.env, c),
    password: standardPassword('Amit Pawar', 'amit.design@example.com'),
    cc: [],
    sentBy: `${sender.name} <${sender.email}>`,
    addedBy: me.name || me.email || '',
    firm: settings.notify.fromName || 'ARS Solartech',
    subject: settings.notify.welcomeSubject,
    message: WELCOME_WORDS,
    day: todayISO(),
  });
  return c.json({
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
    sample: {
      name: 'Amit Pawar',
      email: 'amit.design@example.com',
      password: standardPassword('Amit Pawar', 'amit.design@example.com'),
    },
  });
});

/**
 * A welcome to everybody at once.
 *
 * The reason this exists: a workspace that has been running for months has
 * accounts nobody was ever mailed about, and the shop wants each of those people
 * to have the same mail a new joiner gets - their own role, their own
 * department, and their own way to set a password.
 *
 * One mail per person, one code each, sent in order so the provider is not
 * flooded. Nothing is written when the master switch is off: the answer says so
 * instead of pretending eleven mails went out.
 */
app.post('/api/mail/welcome', async (c) => {
  const denied = guard(c, 'users');
  if (denied) return denied;
  const me: User = c.get('user');
  const db = c.env.DB;
  const settings = await getSettings(c.env.DB);
  if (!c.env.RESEND_API_KEY) {
    return c.json({ error: 'no_key', message: 'RESEND_API_KEY is not set on the Worker - nothing can be mailed.' + secretHint('RESEND_API_KEY') }, 400);
  }
  if (!settings.notify.email) {
    return c.json({ error: 'mail_off', message: 'Email is switched off in Settings -> Email & AI Dispatch. Switch it on, then send.' }, 409);
  }
  const body = await jsonBody(c).catch(() => ({} as any));
  const only = Array.isArray(body?.subs) ? new Set(body.subs.map((v: any) => String(v))) : null;
  // `pending` is the honest batch: only the people who have not been told yet,
  // so pressing it twice does not mail the same person twice.
  const pendingOnly = body?.pending === true;
  const roster = await listUsers(db);
  const everyone = roster
    .filter((u) => u.email && u.active)
    .filter((u) => !only || only.has(u.sub))
    .filter((u) => !pendingOnly || !!u.welcome_pending);
  const origin = mailOrigin(c.env, c);
  const out: { to: string; name: string; status: string; error: string | null }[] = [];
  let sent = 0;
  let failed = 0;
  let skipped = roster.filter((u) => !u.email || !u.active).length;
  for (const u of everyone.slice(0, 100)) {
    // Everybody on the list is mailed, the owner's account included: "send the
    // welcome to everyone" cannot quietly mean "except him". The owner's stored
    // password is not touched - that login must not depend on a mailbox - so its
    // mail carries a set-password code instead of the office word.
    const root = isRootAdmin(u, c.env);
    const password = root ? '' : standardPassword(u.name, u.email);
    if (!root) await setPassword(db, u.sub, await hashPassword(password));
    const r = await sendWelcome(c.env, settings, u, {
      origin,
      addedBy: me.name || me.email || '',
      resend: true,
      password,
      typedPassword: !root,
    });
    if (r.status === 'sent') { sent += 1; await setWelcomePending(db, u.sub, false); }
    else {
      // Refused sends stay owed, so the strip on Users still names them and one
      // press reaches exactly those people.
      failed += 1;
      await setWelcomePending(db, u.sub, true);
    }
    out.push({ to: u.email, name: u.name || '', status: r.status, error: r.error });
  }
  // The batch prunes the same list: whoever it actually reached is no longer
  // waiting in Settings -> Mail either.
  const told = out.filter((p) => p.status === 'sent').map((p) => String(p.to || '').toLowerCase());
  const heldNow = settings.notify.welcomeHold || [];
  if (heldNow.length && told.length) {
    const gone = new Set(roster.filter((u) => told.includes(String(u.email || '').toLowerCase())).map((u) => u.sub));
    const left = heldNow.filter((x) => !gone.has(x));
    if (left.length !== heldNow.length) {
      const now = await getSettings(c.env.DB);
      now.notify = { ...now.notify, welcomeHold: left };
      await saveSettings(c.env.DB, now, me.sub);
    }
  }
  const waiting = pendingOnly ? Math.max(0, everyone.length - sent) : 0;
  await logEvent(db, { sub: me.sub, name: me.name }, 'notify', null, 'welcome-all',
    `Welcome mail to the team: ${sent} sent, ${failed} failed, ${skipped} skipped (no address or switched off)`);
  return c.json({
    ok: failed === 0,
    sent, failed, skipped,
    pending: waiting,
    total: everyone.length,
    // No codes and no passwords in this answer - it lands on an admin's screen,
    // and a credential that leaves one inbox belongs to nobody.
    people: out,
    ...await receipt(c),
  });
});

/**
 * Try the failed sends again. Used after filling in a missing key or fixing a
 * phone number - the alert itself was never lost, only the delivery was.
 */
app.post('/api/notifications/retry', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const settings = await getSettings(c.env.DB);
  const rows = await listFailedNotifications(c.env.DB, me.sub);
  let sent = 0;
  let still = 0;
  for (const n of rows) {
    if (n.channel === 'email' && !settings.notify.email) { still++; continue; }
    if (n.channel === 'whatsapp' && !settings.notify.whatsapp) { still++; continue; }
    if (n.channel === 'webhook' && !settings.notify.webhook) { still++; continue; }
    await resetNotification(c.env.DB, n.id);
    await deliverOne(c.env, settings, n);
    const after = await getNotificationStatus(c.env.DB, n.id);
    if (after === 'sent') sent++; else still++;
  }
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', null, 'retry',
    `${sent} message(s) re-sent, ${still} still failing`);
  return c.json({ ok: true, sent, still, ...await receipt(c) });
});

/**
 * Send one failed message again, by a channel a person chose.
 *
 * WhatsApp is the channel that fails on a real phone - a number that never
 * joined, a 24-hour window, a template Meta did not approve. The honest answer
 * to that is not "quietly mail a copy of everything": mail is for what somebody
 * decided to mail. So a failed row can be handed to email here, once, by the
 * person looking at it.
 *
 * The row keeps its history: `channel` becomes the channel that actually
 * carried it, and the failure it replaced stays in `error` on the audit row.
 */
app.post('/api/notifications/:id/resend', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const body = await jsonBody(c).catch(() => ({} as Record<string, any>));
  const channel = String((body && body.channel) || 'email');
  if (channel !== 'email') return c.json({ error: 'bad_channel', message: 'Only email can be chosen by hand today' }, 400);
  const settings = await getSettings(c.env.DB);
  if (!settings.notify.email) {
    return c.json({ error: 'email_off', message: 'Email is switched off in Settings -> Mail, so there is nowhere to send it.' }, 400);
  }
  if (!c.env.RESEND_API_KEY) {
    return c.json({ error: 'no_key', message: 'RESEND_API_KEY is not set on the Worker' + secretHint('RESEND_API_KEY') }, 400);
  }
  const id = c.req.param('id');
  const row = await c.env.DB
    .prepare('SELECT id, at, channel, target, title, body, status, error, sub, order_id, wa_id FROM notifications WHERE id = ?')
    .bind(id)
    .first<any>();
  if (!row) return c.json({ error: 'not_found', message: 'That message is not in the outbox' }, 404);
  // Where it goes: the account it was queued for, or the address in the row.
  let to = '';
  if (row.sub) {
    const u = (await listUsers(c.env.DB)).find((x) => String(x.sub) === String(row.sub));
    to = String((u && u.email) || '').trim();
  }
  if (!to && /^[^@\s]+@[^@\s]+$/.test(String(row.target || ''))) to = String(row.target).trim();
  if (!to) {
    return c.json({
      error: 'no_address',
      message: 'There is no email address for that message - the person has none on their account, and the row carries only a phone number.',
    }, 400);
  }
  // The email is the same words, with a line that says where it came from.
  const send = {
    ...row,
    channel: 'email',
    target: to,
    body: `${row.body || ''}\n\n(mailed instead of WhatsApp: ${row.error || 'the message did not go through'})`,
  };
  await c.env.DB.prepare("UPDATE notifications SET status = 'queued', channel = 'email', target = ? WHERE id = ?").bind(to, id).run();
  await deliverOne(c.env, settings, send);
  const after = await getNotificationStatus(c.env.DB, id);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', row.order_id || null, 'resend',
    `${me.name || 'user'} sent message ${id} by email instead of ${row.channel}`);
  if (after !== 'sent') {
    return c.json({ error: 'send_failed', message: 'The mail provider refused it too - see the outbox row for the reason.' }, 502);
  }
  return c.json({ ok: true, channel: 'email', to, ...await receipt(c) });
});

app.post('/api/notifications/test', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const me: User = c.get('user');
  const settings = await getSettings(c.env.DB);
  const recipient = settings.notify.testRecipient || me.email;
  const testMe = recipient && recipient !== me.email ? { ...me, email: recipient } : me;
  const channels = await notifyUser(c, testMe, 'ARS test alert', 'If you received this, your notification channel is wired correctly.', null);
  return c.json({ ok: true, channels, ...await receipt(c) });
});


// ---------------------------------------------------------------- AI assistant
// Floating assistant. Data goes to an OpenAI-compatible endpoint with the
// owner's own key (server-side only); the browser never sees the key.
app.post('/api/ai/chat', async (c) => {
  const key = c.env.OPENAI_API_KEY;
  if (!key) {
    return c.json(
      { error: 'ai_not_configured', message: 'The assistant is not switched on. Add OPENAI_API_KEY to the Worker secrets, then reload.' },
      400,
    );
  }
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const message = str(body.message, 4000);
  if (!message) return c.json({ error: 'empty', message: 'Type a question first' }, 400);
  // A hard ceiling per person per day. The assistant is the owner's own key, and
  // an uncapped chat box is an uncapped bill. Counted from the audit trail, so it
  // needs no new table and resets with the day the office is on.
  // Configurable so a deployment (or a test) can tighten it without a rebuild.
  const AI_DAY_LIMIT = Math.max(1, Number((c.env as any).AI_DAY_LIMIT) || 250);
  const aiDay = todayISO();
  const aiDayEnd = new Date(`${aiDay}T00:00:00.000Z`);
  aiDayEnd.setUTCDate(aiDayEnd.getUTCDate() + 1);
  const askedToday = await c.env.DB
    .prepare("SELECT COUNT(*) AS n FROM events WHERE actor_sub = ? AND entity = 'ai' AND action = 'chat' AND at >= ? AND at < ?")
    .bind(me.sub, aiDay, aiDayEnd.toISOString().slice(0, 10))
    .first<{ n: number }>();
  if ((askedToday?.n || 0) >= AI_DAY_LIMIT) {
    return c.json({
      error: 'ai_limit',
      message: `You have used today's ${AI_DAY_LIMIT} questions. Ask again tomorrow - the rest of the app is not limited.`,
    }, 429);
  }

  const history = Array.isArray(body.history)
    ? body.history.slice(-6).map((m: any) => ({
      role: m && m.role === 'assistant' ? 'assistant' : 'user',
      content: String((m && m.content) || '').slice(0, 600),
    }))
    : [];

  const t = message.trim().toLowerCase();
  // Short, or it is not one: "hello, kitne order late hai" is a question.
  const isGreeting = t.split(/\s+/).length <= 3 && /^(hi|hello|hey|hiya|yo|hola|namaste|sup|ok|okay|thanks|thank you|bye|good (morning|evening|afternoon|night))\b/.test(t);
  // A greeting is the only thing that skips the data. "aaj ki date" is three
  // words and a real question, and the old `t.length <= 8` rule answered it with
  // an empty snapshot - which is how the assistant became famous for not knowing
  // what day it was.
  const quick = isGreeting;
  let today = todayISO();
  let snap: any = null;
  if (!quick) {
    const data = await derivedData(c.env.DB);
    today = data.today;
    snap = {
      today: data.today, settings: data.settings, deptPeople: data.people,
      dashboard: data.dashboard, orders: data.orders.map(forClient),
      workload: data.workload, escalations: data.escalations,
    };
  }
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const weekday = dayNames[new Date(today + 'T00:00:00Z').getUTCDay()] || '';
  const clock = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 16);
  const myCaps = (c.get('caps') || {}) as Record<string, boolean>;
  let facts: ChatFacts | null = null;
  if (snap) {
    // Who did what, and on which day, is the answer to "kis bande ne kya kiya".
    // Without the Activity screen a person gets their own actions and no more.
    const fullTrail = canSeeActivity(me, snap.settings.access, snap.settings.accessPeople, snap.settings.accessDept);
    facts = {
      today, day: weekday, clock, fullTrail,
      me: { name: me.name, role: me.role, depts: departmentsOf(me), can: Object.keys(myCaps).filter((k) => myCaps[k]) },
      kpis: snap.dashboard.kpis as any,
      orders: snap.orders,
      people: snap.deptPeople.filter((p) => p.sub).map((p) => ({ sub: p.sub, name: p.name || p.email, dept: p.dept, stages: p.can || [] })),
      workload: snap.workload.rows,
      escalations: snap.escalations,
      activity: (await listEvents(c.env.DB, fullTrail ? { limit: 40 } : { limit: 40, actor: me.sub })).map((e: any) => ({
        day: String(e.at || '').slice(0, 10),
        time: String(e.at || '').slice(11, 16),
        who: e.actor_name || 'system',
        action: e.action,
        what: e.detail,
        on: e.entity_id || e.entity,
      })),
    };
  }

  // Any OpenAI-compatible endpoint works; the default is OpenAI itself, so no
  // third-party host is baked into the deployment.
  const base = String(c.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const primary = String(c.env.AI_MODEL || 'openai/gpt-oss-120b');
  const fallback = String(c.env.AI_FALLBACK_MODEL || (c.env as any).AI_MODEL1 || 'openai/gpt-oss-20b');
  /**
   * The model a greeting goes to.
   *
   * "hi" spent two minutes on a reasoning model, which is absurd: there is
   * nothing to reason about. An instant model answers a greeting in a few
   * hundred milliseconds, and because the name is configuration (`AI_MODEL_FAST`)
   * a deployment on a provider that does not know it simply fails over to the
   * primary below instead of being stuck with this one.
   */
  const instant = String((c.env as any).AI_MODEL_FAST || 'openai/gpt-oss-20b');

  /**
   * The system prompt, short and long.
   *
   * The long one teaches the JSON action contract; it is about 700 tokens of
   * instruction before the model has read a single word of the question, and
   * that is most of the wait on a short question. The short one is for questions
   * whose answer is a sentence.
   */
  // Not one changing character in here, the clock included: a provider that caches
  // a repeated opening reads it faster and does not count it against the limit.
  const SYSTEM_LONG = () =>
    'You are Buffy, the ARS software assistant inside the "Order to Dispatch" app. ' +
    'The snapshot below starts with NOW, the date and time. Use that date for every question about ' +
    'today, tomorrow, yesterday, "aaj", "kal", the day name or the date - answer those in plain ' +
    'words, never as JSON. ' +
    'You both answer and act. ' +
    'RULES: be short and factual (two or three sentences); name the order id, the stage, the department ' +
    'and the dates; never invent an order, a person, a date or a number; if the snapshot does not hold ' +
    'the answer, say so in one line and ask for the one detail you need. ' +
    'Each list says how many of how many rows it shows; for "how many" use the whole-book totals, never a count of rows. ' +
    'YOU ALSO KNOW THINGS beyond this app. Answer general solar and structure questions from your own ' +
    'knowledge - kWp and unit maths, module and inverter sizing, DC/AC ratio, MMS and module-mounting ' +
    'structures, roof vs ground mount, wind and snow load, galvanised vs painted steel, tilt and spacing, ' +
    'cable and earthing practice, net metering, ALMM/BIS and HSN/GST basics - and say plainly that it is ' +
    'general guidance when it is not read from the app. You also know how this app works, so answer ' +
    '"yeh kaise hota hai" questions: WHERE THE APP KEEPS THINGS: Dashboard (today, late orders, approvals); ' +
    'Orders (search, filters, New order, Import Excel, the order drawer with all stages); Customers (master ' +
    'with GSTIN); Dispatch (batches, lorry, invoice); Planning (working days, capacity, holidays, ' +
    'overrides); Reports (A4 registers, per-order sheet and PDF); Activity (the audit trail: who changed ' +
    'what and when, searchable by person, day and phrase); Users & roles (accounts, roles, departments, ' +
    'access requests); Settings (mail, AI, the access matrix by department). ' +
    'HOW WORK FLOWS: Sales handover (sal) -> Design (des) -> Drawing approval (apr) -> Materials (mat) -> ' +
    'Production start (ps) -> Production done (pf) -> QC (qc) -> Dispatch ready (dsp) -> Dispatch log (disp). ' +
    'A stage can hold two or three people (ticked in "Assigned to"); whoever is on it may mark it done. ' +
    'Somebody outside that team can only be ASKED (request) and the work is theirs after they accept. ' +
    'Sales handover is ticked automatically when an order is created, with the creator\'s name. ' +
    'At intake the form asks whether the drawing is ready and which designers are on it. ' +
    'ROLES: Owner (everything by role), Admin (accounts and the access matrix), Manager (approvals and ' +
    'every team), Editor (works its own department), Viewer (reads). Custom roles inherit the Editor ' +
    'scope. Access control can grant a person or a whole department any action or screen; a Management ' +
    'person works another department\'s step only when that grant exists. ' +
    'WHO DID WHAT: the "activity" list is the audit trail - person, day, time and what changed. Use it for ' +
    'questions like "kal kisne kya kiya", "Rushikesh ne aaj kya kiya" or "is order par kaun kaam kiya". ' +
    'If canSeeActivity is true the list is the whole plant\'s trail. If it is false the list holds only this ' +
    'account\'s own actions: answer from it, and say in one line that the full trail needs Activity access. ' +
    'When the user asks you to DO something - open a screen or an order, create, change or delete ' +
    'anything, mark a stage done or reopen it, assign somebody, ask somebody to take work, add a note, ' +
    'record a dispatch - reply with ONLY one JSON object and no prose and no code fences: ' +
    '{"act":"<action>","desc":"<one short human line saying what you are doing>","params":{...}} ' +
    'or {"actions":[{...},{...}]} when it genuinely takes more than one step. ' +
    'ACTIONS: open->{order_id}; goto->{page} (dashboard|orders|customers|dispatch|reports|users|settings|activity|planning|mail); ' +
    'create_order->{customer,project,structure_type,kwp,mt,po_date,conf_date,due_date,priority,sales_owner,remarks,design_ready,designers:[sub]}; ' +
    'update_order->{id plus the fields to change}; delete_order->{id}; ' +
    'set_stage->{id,stage,date} (date null reopens the stage); assign_stage->{id,stage,subs:[sub]}; ' +
    'request_stage->{id,stage,subs:[sub],kind:"assign"|"transfer"}; ' +
    'create_customer->{name,contact,phone,email,gstin,city,state,pincode,address,notes}; update_customer->{id plus fields}; ' +
    'create_dispatch->{order_id,batch,qty,pdate,adate,vehicle,transporter,invoice,eway,lr,qc_ref,remarks}; ' +
    'create_user->{email,password,name,role,dept,phone}; update_user->{sub plus role/dept/active/phone/password}; delete_user->{sub}; ' +
    'add_note->{order_id,body,verdict:"pass"|"fail"|"review"}. ' +
    'STAGES: sal=sales handover, des=design, apr=drawing approval, mat=materials, ps=production start, ' +
    'pf=production done, qc=QC, dsp=dispatch ready, disp=dispatch log. ' +
    'Every date is YYYY-MM-DD. People are in the "people" list with their sub and the stages they may ' +
    'work - match a spoken name to that list and send that full name wherever an action says sub, or the id in [brackets] when one is shown. If a value an action needs ' +
    'is missing, ask one short question instead of guessing. ' +
    'The account you are talking to is the one in signedInAs; you can never do more than its "can" list, ' +
    'and the server will refuse anything beyond it.';
  const SYSTEM_SHORT = () =>
    `You are Buffy, the ARS software assistant. Today is ${weekday}, ${today}. ` +
    'Answer in one or two short sentences of plain English and never invent an order, a person or a date. ' +
    'If the user asks for something to be done, reply with the JSON action object instead of prose.';

  // What one request may weigh. Groq's base allowance is 8,000 tokens a minute for
  // each model, question and answer together; `AI_TPM` raises it on a larger plan.
  const reserve = quick ? 200 : 700;
  const allowance = Math.min(9000, (Number((c.env as any).AI_TPM) || 8000) * 0.7);
  const build = (tight: boolean) => {
    const system = quick ? SYSTEM_SHORT() : SYSTEM_LONG();
    let talk = tight ? [] : [...history];
    const fixed = () => roughTokens(system) + roughTokens(message) + reserve + talk.reduce((n: number, m: any) => n + roughTokens(m.content), 0);
    while (talk.length && fixed() > allowance - 800) talk = talk.slice(1);
    const room = tight ? 1500 : Math.max(1500, Math.min(20000, Math.floor((allowance - fixed()) * 2.4)));
    return [
      { role: 'system', content: system },
      ...(facts ? [{ role: 'system', content: 'ARS snapshot:\n' + chatContext(facts, message, room) }] : []),
      ...talk,
      { role: 'user', content: message },
    ];
  };

  const ask = async (m: string, ms: number, tight: boolean) => timedFetch(base + '/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: m,
        temperature: 0.2,
        // Reasoning models burn most of the output budget on internal thinking;
        // low effort + a small cap keeps a short answer inside the token window
        // and off the long reasoning loop. Other models reject the field outright,
        // so it is only sent to the ones that understand it.
        ...(/gpt-oss|deepseek-r1|\bo1|\bo3/i.test(m) ? { reasoning_effort: 'low' } : {}),
        max_tokens: reserve,
        messages: build(tight),
      }),
    }, ms);
  try {
    // A greeting is answered by the instant model, a real question by the primary.
    // Every attempt has a hard deadline of its own, so the worst case is about
    // half a minute - the two minutes this used to take came from a 45-second
    // attempt, a pause, and a second 45-second attempt after a question that had
    // already been answered badly once.
    // A model name that appears twice is one model: on a provider whose only fast
    // model is also its fallback (which is what this deployment runs), the old
    // list asked the same endpoint the same question twice before giving up. The
    // person paid for that in seconds and learned nothing.
    const order = [...new Set(quick ? [instant, primary, fallback] : [primary, fallback])];
    let res: Response | null = null;
    let used = order[0];
    let tight = false;
    let wait = 0;
    for (const model of order) {
      used = model;
      res = await ask(model, quick ? 12000 : 20000, tight);
      const status = res.status;
      if (res.ok) break;
      // A refused key is the same refusal on every model. Retrying it only makes
      // the person wait twice as long for the same sentence.
      if (status === 401 || status === 403) break;
      // Too big: the next try carries the essentials only. Too often: the next
      // model has an allowance of its own, and we remember how long this one asked for.
      if (status === 413) tight = true;
      if (status === 429) { const s = Number(res.headers.get('retry-after')) || 60; wait = wait ? Math.min(wait, s) : s; }
    }
    if (!res) return c.json({ error: 'ai_failed', message: 'The assistant could not be reached.' }, 502);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) {
        return c.json({
          error: 'ai_key_rejected',
          message: 'The assistant provider refused the key on the Worker. Check OPENAI_API_KEY (and AI_BASE_URL if you use another provider).',
        }, 502);
      }
      // The provider's own words name its account and its limits. They belong in the
      // log, not in the chat box.
      console.error('AI provider refused:', res.status, detail.slice(0, 300));
      if (res.status === 429 || res.status === 413) {
        const when = !wait ? 'in a minute' : wait < 90 ? `in ${Math.ceil(wait)} seconds` : `in about ${Math.ceil(wait / 60)} minutes`;
        return c.json({ error: 'ai_busy', message: `The assistant is busy. Ask again ${when}.` }, 503);
      }
      return c.json({ error: 'ai_failed', message: 'The assistant is not answering right now. Try again in a moment.' }, 502);
    }
    const data: any = await res.json();
    const raw = String(data?.choices?.[0]?.message?.content || '');
    if (!raw.trim()) return c.json({ error: 'ai_failed', message: 'The assistant gave no answer. Ask once more.' }, 502);
    const action = aiActionOf(raw);
    if (action) {
      // The model asked for a change: its words were the summary of the deed,
      // not an answer. The browser runs the call, so the person watches it happen.
      const first: any = 'actions' in action ? (action.actions || [])[0] : action;
      await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'chat', `asked to ${String(first && first.act)}`);
      return c.json({
        ok: true,
        reply: (first && first.desc) || 'Working on it…',
        action,
        meta: { model: used, act: first && first.act },
      });
    }
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'chat', message.slice(0, 120));
    return c.json({ ok: true, reply: raw.slice(0, 8000), meta: { model: used } });
  } catch (e) {
    console.error('AI chat error:', String((e as Error)?.stack || (e as Error)?.message || e));
    // A deadline we imposed is not a provider fault: say what happened in words
    // the person can act on instead of surfacing "The operation was aborted".
    const name = (e as Error)?.name || '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return c.json(
        { error: 'ai_timeout', message: 'The assistant took too long to answer. Try a shorter question, or ask again in a moment.' },
        504,
      );
    }
    return c.json({ error: 'ai_failed', message: String((e as Error)?.message || e) }, 502);
  }
});

/**
 * A few notice lines to choose from, from a theme the admin types.
 *
 * Suggestions only: this endpoint saves nothing. The picked line goes through
 * the ordinary notices save, which is validated like any other - so the model
 * can propose, but it cannot write to the team's mail on its own.
 */
app.post('/api/ai/notices', async (c) => {
  const denied = guard(c, 'settings');
  if (denied) return denied;
  const body = await jsonBody(c).catch(() => ({} as any));
  // `str()` returns undefined for a missing field, and `.trim()` on undefined is
  // a 500 where the person deserves a sentence telling them what to type.
  const theme = String(str(body?.theme, 80) || '').trim();
  if (!theme) {
    return c.json({ error: 'bad_request', message: 'Give a theme first - for example "lunch", "Diwali" or "safety".' }, 400);
  }
  const settings = await getSettings(c.env.DB);
  const configured = aiReady(c.env);
  if (!configured) {
    // Not an error the operator can fix by trying again: say what is missing.
    return c.json({ ok: true, configured: false, ideas: [] });
  }
  const ideas = await aiNoticeIdeas(c.env as AiEnv, {
    theme,
    existing: (settings.notify.notices || []).map((n) => n.text),
    count: 3,
  });
  return c.json({ ok: true, configured: true, ideas });
});

// ---------------------------------------------------------------- ai act
// The assistant proposes an action; this endpoint validates permissions
// server-side and executes it, so the AI can never do what the signed-in user
// could not do themselves.
app.post('/api/ai/act', async (c) => {
  const me: User = c.get('user');
  const caps: Record<string, boolean> = c.get('caps') || {};
  const body: any = await jsonBody(c).catch(() => ({}));
  const act: string = String(body.act || '');
  const desc: string = str(body.desc, 200) || '';
  const p = body.params || {};

  if (!act) return c.json({ error: 'bad_request', message: 'No action specified' }, 400);

  const run = async (): Promise<{ ok: boolean; id?: string; snapshot?: any }> => {
    const openWorkflowOrder = async (id: string) => {
      const state = await workflowOrderForAction(c, id);
      if (!state.order) return null;
      if (state.response) {
        throw new Error('ORDER_CLOSED: This order is closed or complete and no longer accepts workflow actions.');
      }
      return state.order;
    };
    switch (act) {
      case 'create_order': {
        if (!caps.order) throw new Error('You cannot create orders');
        const id = str(p.id, 40) || (await nextId(c.env.DB, fyPrefix(), 'orders'));
        const exists = await c.env.DB.prepare('SELECT 1 AS x FROM orders WHERE id = ?').bind(id).first();
        if (exists) return { ok: false, id };
        await saveOrder(c.env.DB, id, { ...p, status: str(p.status) || 'open' }, me.sub, true);
        // Designers named at intake are put on the Design step, exactly like the
        // form's chips - a name or a sub, resolved to the account.
        const named = Array.isArray(p.designers)
          ? p.designers
          : (typeof p.designers === 'string' ? String(p.designers).split(/[,;]/) : []);
        const seeded: StageAssignee[] = [];
        for (const ref of [...new Set(named.map((x: any) => String(x || '').trim()).filter(Boolean))].slice(0, 8) as string[]) {
          const target = await resolveUserRef(c.env.DB, ref);
          if (isEligibleStageAssignee(target, 'des')) seeded.push({ sub: target!.sub, name: target!.name || target!.email || null });
        }
        if (seeded.length) await assignStage(c.env.DB, id, 'des', seeded, me.sub);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'create', desc || `AI created order ${id}`);
        return { ok: true, id };
      }
      case 'update_order': {
        if (!caps.order) throw new Error('You cannot update orders');
        const id = str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const existing = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
        if (!existing) return { ok: false, id };
        const { id: _, ...fields } = p;
        const currentStatus = String(existing.status || '').trim().toLowerCase();
        const requestedStatus = fields.status === undefined ? null : String(fields.status || '').trim().toLowerCase();
        if (orderStatusStopsWorkflow(existing) && requestedStatus !== null && requestedStatus !== currentStatus) {
          throw new Error('ORDER_CLOSED: This order is closed or cancelled and cannot be reopened.');
        }
        const changesDesign = fields.design_ready !== undefined || fields.designers !== undefined;
        if (changesDesign) {
          if (requestedStatus !== null && orderStatusStopsWorkflow({ status: requestedStatus })) {
            throw new Error('ORDER_CLOSED: A closed or cancelled order cannot receive a Design change.');
          }
          await openWorkflowOrder(id);
        }
        await saveOrder(c.env.DB, id, fields, me.sub, false);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'update', desc || `AI updated order ${id}`);
        return { ok: true, id };
      }
      case 'set_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        if (!caps[stage as Action]) throw new Error(`You cannot set ${stage}`);
        const id = str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
        if (!order) return { ok: false, id };
        const d = p.date === null || p.date === '' ? null : validDate(p.date) || todayISO();
        const settings = await getSettings(c.env.DB);
        const stageRows = await c.env.DB.prepare('SELECT stage, actual_date FROM order_stages WHERE order_id = ?').bind(id).all<any>();
        if (orderIsClosedOrComplete(order, stageRows.results || [])) {
          throw new Error('ORDER_CLOSED: This order is closed or complete and no longer accepts workflow actions.');
        }
        const actuals: any = {};
        for (const r of stageRows.results || []) if (r.actual_date) actuals[r.stage] = r.actual_date;
        const enriched = enrich([order], [{ order_id: id, stage, actual_date: d } as any], [], settings, {})[0];
        const plan: any = enriched.live.plan;
        const planned = plan ? plan[stage] : null;
        const full = me.role === 'owner' || me.role === 'admin' || me.role === 'manager';
        const onIt = readAssignees(
          await c.env.DB
            .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
            .bind(id, stage)
            .first<any>(),
        );
        if (d && onIt.length && !onIt.some((p) => p.sub === me.sub) && !full) {
          throw new Error(`${onIt.map((p) => p.name || p.sub).join(', ')} is handling this stage`);
        }
        await setStage(c.env.DB, id, stage, d, planned ?? null, me.sub, me.name);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, d ? 'stage_done' : 'stage_reopen', desc || `AI set stage ${stage}`);
        return { ok: true, id };
      }
      case 'assign_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await openWorkflowOrder(id);
        if (!order) return { ok: false, id };
        const hadRow = await c.env.DB
          .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
          .bind(id, stage)
          .first<any>();
        const current = readAssignees(hadRow);
        // One step, up to twelve people - the same team the drawer draws.
        const wanted = (Array.isArray(p.subs) ? p.subs : (p.sub ? [p.sub] : []))
          .map((s: any) => String(s || '').trim()).filter(Boolean);
        if (!mayAssignStage(me, stage, caps, current, wanted)) {
          throw new Error(stage === 'des'
            ? 'You cannot assign Design work to somebody else'
            : `You cannot assign ${stage}`);
        }
        const people: StageAssignee[] = [];
        for (const ref of [...new Set(wanted)].slice(0, 12)) {
          // A name or an email is resolved to the account; the model need not
          // know an opaque sub to put work on somebody.
          const target = await resolveUserRef(c.env.DB, ref);
          if (!target || !target.active) throw new Error(`No active account matches "${String(ref).slice(0, 40)}"`);
          if (!isEligibleStageAssignee(target, stage)) {
            throw new Error('Pick an active team member from this stage’s department');
          }
          people.push({ sub: target.sub, name: target.name || target.email || null });
        }
        // Who was already on it, so re-saving the same team pages nobody twice.
        const had = new Set(current.map((person) => person.sub));
        await assignStage(c.env.DB, id, stage, people, me.sub);
        // The same mail the drawer's picker sends. Without it the work moved in
        // the database and nobody was told - which is how a stage sits for a day.
        const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
        for (const person of people) {
          if (had.has(person.sub)) continue;
          const target = await getUser(c.env.DB, person.sub);
          if (target) {
            await notifyUser(c, target, `Task assigned: ${label}`, `${id} · ${label} is now on you. Open ARS for the planned date.`, id);
          }
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'assign', desc || `AI assigned ${stage}`);
        return { ok: true, id };
      }
      case 'request_stage': {
        const stage = p.stage as StageKey;
        if (!(STAGES as readonly string[]).includes(stage)) throw new Error('Bad stage');
        if (!caps[stage as Action] && !caps.order && !floorAssignmentGrant(me, stage, caps)
          && !(stage === 'des' && designDelegationGrant(me, caps))) throw new Error(`You cannot ask for ${stage}`);
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await openWorkflowOrder(id);
        if (!order) return { ok: false, id };
        const row = await c.env.DB
          .prepare('SELECT assigned_sub, assigned_name, assigned_list FROM order_stages WHERE order_id = ? AND stage = ?')
          .bind(id, stage)
          .first<any>();
        const onStage = readAssignees(row);
        const wanted = (Array.isArray(p.subs) ? p.subs : (p.sub ? [p.sub] : [])).map((s: any) => String(s || '').trim()).filter(Boolean);
        const targets: StageAssignee[] = [];
        for (const ref of [...new Set(wanted)].slice(0, 8)) {
          const target = await resolveUserRef(c.env.DB, ref);
          if (!target || !target.active) throw new Error(`No active account matches "${String(ref).slice(0, 40)}"`);
          if (onStage.some((x) => x.sub === target.sub)) continue;
          if (!isEligibleStageAssignee(target, stage)) {
            throw new Error('Pick an active team member from this stage’s department');
          }
          targets.push({ sub: target.sub, name: target.name || target.email || null });
        }
        if (!targets.length) throw new Error('Pick somebody who is not already on this step');
        const kind: StageRequestKind = p.kind === 'transfer' ? 'transfer' : 'assign';
        const from = stageRequestFrom(kind, onStage, me);
        const made = await createStageRequests(c.env.DB, id, stage, kind, from, targets, { sub: me.sub, name: me.name });
        const label = STAGE_META.find((m) => m.key === stage)?.label || stage;
        for (const person of targets) {
          const target = await getUser(c.env.DB, person.sub);
          if (target) {
            await notifyUser(c, target, `Work request: ${label}`, `${id} · ${label} needs a hand. Open ARS to accept or decline.`, id);
          }
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'request', desc || `AI asked for ${stage}`);
        return { ok: true, id: made.created[0] || id };
      }
      case 'delete_order': {
        if (!caps.delete) throw new Error('You cannot delete orders');
        const id = str(p.id, 40) || str(p.order_id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
        if (!order) return { ok: false, id };
        await deleteOrder(c.env.DB, id);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'delete', desc || `AI deleted order ${id}`);
        return { ok: true, id };
      }
      case 'create_customer': {
        if (!caps.order) throw new Error('You cannot add customers');
        const name = str(p.name, 160);
        if (!name) throw new Error('Customer name required');
        const id = str(p.id, 40) || ('CUS-' + crypto.randomUUID().slice(0, 8).toUpperCase());
        await saveCustomer(c.env.DB, id, { ...p, name }, true);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'customer', id, 'create', desc || `AI added customer ${name}`);
        return { ok: true, id };
      }
      case 'update_customer': {
        if (!caps.order) throw new Error('You cannot update customers');
        const id = str(p.id, 40) || str(p.customer_id, 40);
        if (!id) throw new Error('Customer id required');
        const row = await c.env.DB.prepare('SELECT id FROM customers WHERE id = ?').bind(id).first();
        if (!row) throw new Error('Customer not found');
        const { id: _drop, customer_id: _drop2, ...fields } = p;
        await saveCustomer(c.env.DB, id, fields, false);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'customer', id, 'update', desc || `AI updated customer ${id}`);
        return { ok: true, id };
      }
      case 'add_note': {
        const id = str(p.order_id, 40) || str(p.id, 40);
        if (!id) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(id).first();
        if (!order) return { ok: false, id };
        const body = str(p.body, 4000) || str(p.note, 4000);
        if (!body) throw new Error('Note text required');
        const verdict = ['pass', 'fail', 'review'].includes(String(p.verdict)) ? String(p.verdict) : null;
        // No explicit kind: addOrderNote already defaults to an ordinary note,
        // and a `kind: '…'` literal here reads to the bell's smoke test as a new
        // alert kind that needs a colour of its own.
        const noteId = await addOrderNote(c.env.DB, {
          orderId: id, body, authorSub: me.sub, authorName: me.name || 'AI', verdict,
        });
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'order', id, 'note', desc || `AI added a note`);
        return { ok: true, id: noteId };
      }
      case 'delete_user': {
        if (!caps.users) throw new Error('You cannot delete users');
        const target = await resolveUserRef(c.env.DB, p.sub || p.email || p.name || p.id);
        if (!target) throw new Error('User not found');
        const sub = target.sub;
        if (sub === me.sub) throw new Error('You cannot delete your own account');
        if (isRootAdmin(target, c.env)) throw new Error('The super admin account cannot be deleted');
        if (target.role === 'owner') {
          const owners = await c.env.DB
            .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1")
            .first<{ n: number }>();
          if ((owners?.n || 0) <= 1) throw new Error('There must always be one active Owner account');
        }
        await deleteUserAccount(c.env.DB, sub);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'delete', desc || `AI removed an account`);
        return { ok: true, id: sub };
      }
      case 'create_dispatch': {
        if (!caps.disp) throw new Error('You cannot create dispatches');
        const orderId = str(p.order_id, 40);
        if (!orderId) throw new Error('Order id required');
        const order = await c.env.DB.prepare('SELECT id FROM orders WHERE id = ?').bind(orderId).first();
        if (!order) return { ok: false, id: orderId };
        const qty = Number(p.qty);
        if (!qty || qty <= 0) throw new Error('Quantity must be greater than zero');
        const id = str(p.id, 40) || (await nextId(c.env.DB, 'DSP-', 'dispatches'));
        await saveDispatch(c.env.DB, { ...p, id, order_id: orderId, qty }, me.sub, true);
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'dispatch', id, 'create', desc || `AI created dispatch ${id}`);
        return { ok: true, id };
      }
      case 'create_user': {
        if (!caps.users) throw new Error('You cannot create users');
        const email = validEmail(p.email);
        if (!email) throw new Error('Valid email required');
        const problem = passwordProblem(p.password);
        if (problem) throw new Error(problem);
        if (await findUserByEmail(c.env.DB, email)) throw new Error('Email already has an account');
        const role: Role = roleValue(p.role) || 'viewer';
        const wanted = cleanDeptList(p.depts !== undefined ? p.depts : p.dept);
        const dept = wanted.length ? wanted[0] : deptName(p.dept);
        const depts = wanted.length ? wanted : (dept ? [dept] : []);
        const user = await createUser(c.env.DB, {
          sub: crypto.randomUUID(),
          email,
          name: str(p.name, 80) || email.split('@')[0],
          dept,
          depts,
          phone: str(p.phone, 30) || null,
          role,
          passHash: await hashPassword(String(p.password)),
        });
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', user.sub, 'create', desc || `AI created user ${email}`);
        return { ok: true, id: user.sub };
      }
      case 'update_user': {
        if (!caps.users) throw new Error('You cannot update users');
        const target = await resolveUserRef(c.env.DB, p.sub || p.email || p.name || p.id);
        if (!target) throw new Error('User not found');
        const sub = target.sub;
        const patch: { dept?: string | null; depts?: string[] | null; role?: Role; active?: number; phone?: string | null; deptAdmin?: number } = {};
        // An automation that names a department is changing the primary, not the
        // whole story: the floors the person also works stay on the card.
        if (p.depts !== undefined) {
          patch.depts = cleanDeptList(p.depts);
          patch.dept = patch.depts[0] ?? null;
        } else if (p.dept !== undefined) {
          const one = deptName(p.dept);
          const rest = departmentsOf(target).filter((d) => !one || !sameDept(d, one));
          patch.dept = one;
          patch.depts = one ? [one, ...rest] : [];
        }
        if (p.role !== undefined) patch.role = roleValue(p.role);
        if (p.active !== undefined) patch.active = p.active ? 1 : 0;
        if (p.phone !== undefined) patch.phone = str(p.phone, 30) || null;
        if (p.dept_admin !== undefined) patch.deptAdmin = p.dept_admin ? 1 : 0;
        await updateUser(c.env.DB, sub, patch);
        if (p.password) {
          const problem = passwordProblem(p.password);
          if (problem) throw new Error(problem);
          await setPassword(c.env.DB, sub, await hashPassword(p.password));
        }
        await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'user', sub, 'update', desc || `AI updated user ${sub}`);
        return { ok: true, id: sub };
      }
      default:
        throw new Error(`Unknown action: ${act}`);
    }
  };

  let result: { ok: boolean; id?: string };
  try {
    result = await run();
  } catch (err) {
    const why = (err as Error)?.message || 'Action failed';
    await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'act_failed', `${act}: ${why}`);
    // Every action throws "You cannot …" when the account lacks the power. That
    // is a refusal, and a refusal is a 403 - a 400 sends whoever is debugging
    // looking for a malformed request that was never malformed.
    if (why.startsWith('ORDER_CLOSED:')) {
      return c.json({ ok: false, error: 'order_closed', message: why.slice('ORDER_CLOSED:'.length).trim() }, 409);
    }
    const refused = /^You cannot/i.test(why);
    return c.json({ ok: false, error: why }, refused ? 403 : 400);
  }

  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'ai', null, 'act', `${act} ${desc ? '- ' + desc : ''}`);
  return c.json({ ok: true, ...(result.id ? { id: result.id } : {}), ...await receipt(c) });
});
// Identity routes (registerSessionRoutes) live in ./routes-identity (routes slice R3).
registerSessionRoutes(app);


// ---------------------------------------------------------------- who is on
/**
 * Who has a tab open right now.
 *
 * The socket already broadcasts this to every tab, so this endpoint is not how
 * the panel normally updates - it is the answer for a screen that is open when
 * the socket is not (a laptop that just woke, a proxy eating upgrades) and for
 * the Refresh button, which must not have to wait for a heartbeat to say
 * something true. A Durable Object that is asleep costs one wake; if it cannot
 * be reached, an empty list is honest - the sockets on every tab still are.
 */
app.get('/api/presence', async (c) => {
  if (!c.env.LIVE) return c.json({ here: [], live: false });
  try {
    const target = c.env.LIVE.get(c.env.LIVE.idFromName('workspace'));
    const res = await target.fetch('https://live.internal/presence', {
      signal: AbortSignal.timeout(3000),
    });
    const body = (await res.json()) as { here?: unknown[] };
    return c.json({ here: Array.isArray(body.here) ? body.here : [], live: true });
  } catch {
    return c.json({ here: [], live: false });
  }
});

// ---------------------------------------------------------------- activity
/** A `YYYY-MM-DD` query value, or nothing - a half-typed date must not filter. */
function dayOrUndefined(v: string | undefined): string | undefined {
  const d = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
}

app.get('/api/activity', async (c) => {
  const caps = (c.get('caps') || {}) as Record<string, boolean>;
  if (!caps.page_activity) {
    return c.json({ error: 'forbidden', message: 'The activity log is not one of your screens.' }, 403);
  }
  const limit = Math.min(500, Math.max(1, Number(c.req.query('limit')) || 200));
  // The audit trail is the first place anyone looks after a mistake, so it can
  // be narrowed to one entity, one person, or a phrase - and paged backwards.
  const events = await listEvents(c.env.DB, {
    limit,
    entity: c.req.query('entity') || undefined,
    actor: c.req.query('actor') || undefined,
    q: c.req.query('q') || undefined,
    from: dayOrUndefined(c.req.query('from')),
    to: dayOrUndefined(c.req.query('to')),
    before: Number(c.req.query('before')) || undefined,
  });
  return c.json({
    activity: events,
    entities: await listEventEntities(c.env.DB),
    actors: await listEventActors(c.env.DB),
    nextBefore: events.length ? (events[events.length - 1] as any).id : null,
  });
});


// ---------------------------------------------------------------- analytics
app.get('/api/analytics', async (c) => {
  // Computed from the same snapshot data everyone else sees, so the numbers can
  // never disagree with the order list on the next tab. Read in one batch: five
  // independent tables, and the old sequential try/catch chain paid for five
  // round trips in a row before the arithmetic could start.
  const db = c.env.DB;
  const [orders, stages, dispatches, settings, people, users] = await Promise.all([
    listOrderRows(db).catch(() => [] as any[]),
    listStageRows(db).catch(() => [] as any[]),
    listDispatchRows(db).catch(() => [] as any[]),
    getSettings(db).catch(() => ({}) as any),
    listDeptPeople(db).catch(() => [] as any[]),
    listUsers(db).catch(() => [] as any[]),
  ]);
  try {
    const enriched = enrich(orders, stages, dispatches, settings, headsFrom(rosterFrom(people, users)), todayISO());
    try { return c.json({ analytics: analytics(enriched, settings) }); } catch { /* fall through */ }
  } catch { /* enrich */ }
  return c.json({ analytics: { orders: orders.length, stages: stages.length, dispatches: dispatches.length, settings } });
});


// ---------------------------------------------------------------- notifications
/**
 * Everything in one person's bell. Deliberately per-account: the alerts table is
 * keyed by sub, the outbox is filtered by sub, and the read flags are per person,
 * so clearing your bell never touches anybody else's.
 */
app.get('/api/notifications', async (c) => {
  const me: User = c.get('user');
  const caps = c.get('caps') as Record<string, boolean>;
  const [alerts, outbox, readIds] = await Promise.all([
    listAlerts(c.env.DB, me.sub),
    listNotifications(c.env.DB, 40, caps.users ? undefined : me.sub),
    readNotificationIds(c.env.DB, me.sub),
  ]);
  return c.json({
    alerts: alerts.map((a) => ({ ...a, unread: !a.read_at })),
    // An admin can see the whole outbox, but a message addressed to someone else
    // is not "unread for me" - otherwise the bell would never go quiet.
    outbox: outbox.map((n) => ({ ...n, unread: n.sub === me.sub && !readIds.has(n.id), mine: n.sub === me.sub })),
    unread: alerts.filter((a) => !a.read_at).length + outbox.filter((n) => n.sub === me.sub && !readIds.has(n.id)).length,
  });
});

app.post('/api/notifications/read', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
  await markNotificationsRead(c.env.DB, me.sub, ids);
  await markAlertsRead(c.env.DB, me.sub, body.alertId ? String(body.alertId) : undefined);
  return c.json({ ok: true, unread: await unreadAlertCount(c.env.DB, me.sub) });
});

app.post('/api/notifications/clear', async (c) => {
  const me: User = c.get('user');
  const body = await jsonBody(c);
  // Two different things people mean by "clear": tidy up what I have read
  // (safe default), or empty the whole bell (explicit).
  const everything = body.all === true;
  const removed = await clearAlerts(c.env.DB, me.sub, !everything);
  const reads = await clearReadOutbox(c.env.DB, me.sub, everything);
  await logEvent(c.env.DB, { sub: me.sub, name: me.name }, 'notify', me.sub, everything ? 'clear_all' : 'clear_read',
    `${me.name || me.email} cleared ${removed} alert(s) and ${reads} read receipt(s)`);
  return c.json({ ok: true, removed });
});

app.delete('/api/notifications/:id', async (c) => {
  const me: User = c.get('user');
  const removed = await dismissAlert(c.env.DB, me.sub, c.req.param('id'));
  // A receipt, like every other write: without it the browser has no revision to
  // fetch a delta against, so the only way to see the alert gone was to pull the
  // entire workspace again - all the orders, all the dispatches - to drop a row.
  return c.json({ ok: true, removed, ...await receipt(c) });
});





/** Attachments for one order or one customer, without the blobs. */
// Document routes (registerDocumentRoutes) live in ./routes-docs (routes slice R5).
registerDocumentRoutes(app);


/**
 * The link the customer opens.
 *
 * No session, no snapshot, no redirect: a token in, a PDF out. It is the only
 * public route in the app, so it is deliberately the narrowest one - a bad or
 * expired token is a 404 with no detail, and the response can never be cached by
 * anything between here and the customer.
 */
app.get('/s/:token', async (c) => {
  const row = await readShare(c.env.DB, c.req.param('token'));
  if (!row) {
    return new Response('This link is not valid any more. Ask us for a fresh one.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive' },
    });
  }
  const out = await renderDoc(c.env, row.doc_kind, row.doc_id).catch((e: any) => {
    console.error('share pdf failed', e && (e.stack || e.message));
    return null;
  });
  if (!out) return new Response('This document is not available.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  return new Response(out.bytes as unknown as BodyInit, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${fileFor(row.doc_no)}"`,
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      'referrer-policy': 'no-referrer',
    },
  });
});

// ---------------------------------------------------------------- static SPA
// notFound(), not app.all('*'): a catch-all also swallows every route Hono would
// otherwise resolve, which silently skipped the headers middleware and the
// "API 404 must be JSON" behaviour for anything that is not an /api route.
app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  // A path that was meant to be the API has to answer as the API. Handing it the
  // app shell is a 200 that every caller parses as a broken answer - and a wrong
  // URL then hides behind a page that still looks fine. An old tab, a cached
  // script or a probe should be told plainly that the route is not there.
  if (path === '/api' || path.startsWith('/api/')) {
    return c.json({ error: 'not_found', message: 'No such API route' }, 404);
  }
  if (path.startsWith('/s/')) {
    return c.text('This link is not valid any more. Ask us for a fresh one.', 404, {
      'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive',
    });
  }
  return c.env.ASSETS.fetch(c.req.raw);
});
// Last-resort handler.
//
// Two different things arrive here and they must not be answered the same way.
// A thrown HTTPException is deliberate - a body that is not JSON is a 400, not
// a crash - and Hono's own handler knows that; a custom one has to say so, or
// every malformed request is reported to the person, and to us, as a 500.
//
// Everything else is our fault, not the caller's. The stack and the message stay
// in the log, with a short reference that also goes to the browser: a D1 error
// message can name a table, a query and sometimes a row, and none of that
// belongs on a screen in the office, let alone one a customer is looking at.
app.onError(async (err, c) => {
  if (err instanceof HTTPException) {
    const res = err.getResponse();
    return c.newResponse(res.body, res);
  }
  const ref = crypto.randomUUID().slice(0, 8);
  console.error('UNCAUGHT', ref, c.req.method, c.req.path, (err as any)?.stack || err);
  // One audit row per failed request, filed under `system`. The sweep reads it
  // and mails the admin - this is the only path by which a database error, a
  // bad binding or a code fault reaches a human without somebody opening the
  // dashboard. The path is stored as the entity id because that is the
  // signature: the same endpoint failing twelve times is one fact that repeats,
  // not twelve.
  try {
    const line = String((err as any)?.message || err || 'error').replace(/\s+/g, ' ').slice(0, 240);
    await logEvent(c.env.DB, { sub: null, name: null }, 'system', c.req.path.slice(0, 120), 'error',
      `${c.req.method} ${c.req.path.slice(0, 120)} - ${line} [${ref}]`);
  } catch {
    // The database is the likeliest thing to be down here. Losing the notice is
    // acceptable; losing the 500 response is not.
  }
  return c.json({
    error: 'internal',
    message: `Something went wrong on our side and nothing was saved by that request. Try again; if it keeps happening, quote ${ref}.`,
    ref,
  }, 500);
});


// The runtime finds Durable Object classes by this export.
export { LiveDurableObject } from './live';

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    return app.fetch(request, env);
  },

  /**
   * The five-minute tick.
   *
   * It runs often rather than once a day for two reasons. The workspace chooses
   * its own timezone and its own minute, and a fixed cron cannot be correct for
   * every timezone - an hourly grid on UTC lands on :30 in India, so a 09:00
   * setting used to arrive at 09:30. Five minutes puts every whole minute in
   * reach. And urgent alerts are checked on the same tick, so a stage that goes
   * late is mailed within minutes instead of up to an hour later.
   *
   * The five-minute tick is for mail timing; the full order sweep runs there
   * only when urgent alerts are enabled, and otherwise runs on the hourly tick.
   * The briefing is written once per person per day, logged in mail_log.
   *
   * Everything here is idempotent for the day: alerts are keyed per person per
   * order per day, and the briefing is logged in mail_log before it is sent.
   */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        try {
          const rev = await ensureSchemaOnce(env.DB);
          const settings = await getSettings(env.DB);
          const { due, date, hour, minute } = digestIsDue(settings);

          if (await alertSweepDue(env.DB, rev, date)) {
            const sweep = await runAlertSweep(env, env.DB);
            console.log('alert sweep', JSON.stringify({ cron: event.cron, ...sweep, alerts: undefined }));
            const after = await env.DB.prepare('SELECT n FROM revision WHERE id = 1').first<{ n: number }>();
            await markAlertSwept(env.DB, Number(after?.n ?? rev?.n ?? 0), date);
          }

          // Event mail rides the same tick: a security fact or a new order is
          // mailed within five minutes, and the claim rules make a repeated tick
          // harmless. It is skipped entirely when the master switch is off, so a
          // paused workspace writes nothing to the audit log it does not need.
          if (settings.notify.email && await eventSweepNeedsRun(env.DB, settings)) {
            const events = await runEventSweep(env, env.DB);
            console.log('event mail', JSON.stringify({ cron: event.cron, ...events }));
          }

          if (due && settings.notify.digest) {
            const digest = await runDigest(env, env.DB);
            console.log('digest', JSON.stringify({ cron: event.cron, date, hour, minute, ...digest, results: undefined }));
          } else {
            console.log('digest skipped', JSON.stringify({ cron: event.cron, date, hour, minute, due, enabled: settings.notify.digest }));
          }

          // The admin report rides the same tick and the same weekdays, at its
          // own minute if one was set. It is separate from the briefing, so
          // switching the briefing off does not silently switch off the one mail
          // that reports a broken sender.
          const adminDue = adminReportIsDue(settings);
          const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
          const onDay = Array.isArray(settings.notify.digestDays) && settings.notify.digestDays.length === 7
            ? settings.notify.digestDays[weekday] !== false
            : true;
          if (settings.notify.adminReport && settings.notify.email && adminDue.due && onDay) {
            const report = await runAdminReport(env, env.DB);
            console.log('admin report', JSON.stringify({ cron: event.cron, ...report }));
          }
        } catch (e) {
          console.error('scheduled run failed', (e as Error)?.stack || e);
        }
      })(),
    );
  },
};
