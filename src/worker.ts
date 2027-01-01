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
import { registerBroadcastRoutes, registerMailConsoleRoutes, registerNotificationRoutes } from './routes-comms';
import { registerDeptDispatchRoutes, registerAiRoutes, registerDispatchDeleteRoute } from './routes-ops';
import { registerSettingsRoutes, registerImportRoutes, registerSyncRoutes, registerInsightsRoutes, registerShareRoute } from './routes-misc';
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
        // blob: is the picked profile picture about to be cropped
        // (URL.createObjectURL). Without it the browser refuses to decode
        // the file on sight and every JPG/PNG/WebP upload fails.
        "img-src 'self' data: blob:",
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


// Ops routes (registerDeptDispatchRoutes) live in ./routes-ops (routes slice R7).
registerDeptDispatchRoutes(app);


// Ops routes (registerDispatchDeleteRoute) live in ./routes-ops (routes slice R8).
registerDispatchDeleteRoute(app);



// Misc routes (registerSettingsRoutes) live in ./routes-misc (routes slice R8).
registerSettingsRoutes(app);


// Identity routes (registerUsersRoutes) live in ./routes-identity (routes slice R3).
registerUsersRoutes(app);


// Misc routes (registerImportRoutes) live in ./routes-misc (routes slice R8).
registerImportRoutes(app);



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

// Comms routes (registerBroadcastRoutes) live in ./routes-comms (routes slice R6).
registerBroadcastRoutes(app);



// Misc routes (registerSyncRoutes) live in ./routes-misc (routes slice R8).
registerSyncRoutes(app);


// Comms routes (registerMailConsoleRoutes) live in ./routes-comms (routes slice R6).
registerMailConsoleRoutes(app);



// Ops routes (registerAiRoutes) live in ./routes-ops (routes slice R7).
registerAiRoutes(app);

// Identity routes (registerSessionRoutes) live in ./routes-identity (routes slice R3).
registerSessionRoutes(app);


// Misc routes (registerInsightsRoutes) live in ./routes-misc (routes slice R8).
registerInsightsRoutes(app);



// Comms routes (registerNotificationRoutes) live in ./routes-comms (routes slice R6).
registerNotificationRoutes(app);






/** Attachments for one order or one customer, without the blobs. */
// Document routes (registerDocumentRoutes) live in ./routes-docs (routes slice R5).
registerDocumentRoutes(app);


// Misc routes (registerShareRoute) live in ./routes-misc (routes slice R8).
registerShareRoute(app);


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
          const settings = await getSettings(env.DB, rev?.n, rev?.events_seq);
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
