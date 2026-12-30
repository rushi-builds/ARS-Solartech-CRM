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
import { registerDeptDispatchRoutes, registerAiRoutes } from './routes-ops';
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


// Ops routes (registerDeptDispatchRoutes) live in ./routes-ops (routes slice R7).
registerDeptDispatchRoutes(app);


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

// Comms routes (registerBroadcastRoutes) live in ./routes-comms (routes slice R6).
registerBroadcastRoutes(app);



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

// Comms routes (registerMailConsoleRoutes) live in ./routes-comms (routes slice R6).
registerMailConsoleRoutes(app);



// Ops routes (registerAiRoutes) live in ./routes-ops (routes slice R7).
registerAiRoutes(app);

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


// Comms routes (registerNotificationRoutes) live in ./routes-comms (routes slice R6).
registerNotificationRoutes(app);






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
