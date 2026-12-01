# Ship it — one page, in order

> ### ⛔ `arssolartech.com` — do not touch, ever
>
> Not its DNS records, not its nameservers, not its website, not its Microsoft
> 365 mail records, and not any Cloudflare zone that carries it. It is live, it
> belongs to the business, and live mailboxes sit on it.
>
> - never add, edit or delete a record in a `arssolartech.com` zone
> - never change its nameservers, in either direction
> - never delete or "clean up" a `arssolartech.com` zone — if a dashboard shows
>   one, leave it alone and switch to the zone this page names
>
> Every record this page asks for belongs to a **different** domain. If you are
> not certain which zone you are looking at, stop and ask.

Everything is merged on `master`. Nothing below is a code change; it is the
sequence that turns the merged work into something people can use.

> **Handing this to OpenCode?** Give it `docs/opencode-go-live.md` instead of
> this page. Same deploy, but written as a brief with the post-merge work in it
> (QC sheet, dispatch kit, schema v13), the exact verification commands, and the
> report to send back. `deploy-briefing.md` and `docs/opencode-handoff.md` are
> historical — do not use those.

Two of the three steps need **you**: Step 1 needs Cloudflare access, and Step 2
needs a decision before it needs anything else. The last step is verification,
and it fails loudly, so nothing gets quietly half-done.

### Where the CRM actually answers

| | |
|---|---|
| **live address** | **`https://cloud.arssolartech.co.in`** - this is the one to open, check and give to the office |
| Worker | `ars-solartech-crm`, in the **ARS account** (`ars-oms` is that account's workers.dev name) |
| custom domain | `cloud.arssolartech.co.in`, a **Production** domain on the Worker, zone `arssolartech.co.in` |

The old `ars-solartech-crm.ktmenergyexperts.workers.dev` address belongs to the
**old account** and no longer serves this app: that Worker was migrated, so the
old name is dead. In the new account both workers.dev toggles (Production and
Preview) are **off**, which is deliberate - the app is meant to be reached on its
own domain, not on a `workers.dev` name. Cloudflare still prints
`ars-solartech-crm.ars-oms.workers.dev` under **Domains** with the switch beside
it; if anyone ever turns that switch on, that URL starts working too, and turning
it off again does not touch the custom domain.

So: every `curl`, every `verify:deploy`, every "is it live" question in this page
uses **`cloud.arssolartech.co.in`**. A check that points at a workers.dev name
will fail even when the deploy is perfect.

---

## Go-live day - the 15-minute order

Do these in this order. The point of the order is that at every step you can
stop, and what is already live is still good.

**1. Prove the code before it goes anywhere (5 min).** Every smoke, on this
machine, one command:

```bash
npm ci
npm run build
npm run smoke:all          # ends with bad=0 - every script, every check
```

If anything fails, stop. Nothing below is worth doing on a tree that is not
green - and the failure is printed, not buried.

**2. Take a backup that is not a hope (2 min).** Cloudflare keeps a Time Travel
history of D1 for 30 days anyway; an export is the second copy and it costs one
command:

```bash
npx wrangler d1 export ars-solartech-crm --remote --output backup-$(date +%F-%H%M).sql
ls -lh backup-*.sql          # it should be measured in KB, not 0
```

**3. Deploy (1 min).**

```bash
git pull && npm ci && npm run build
npx wrangler deploy
```

**4. Prove the live one, not the local one (2 min).** This checks the build that
is actually serving - fingerprints, the commit it came from, and the locks: the
readiness probe, the security headers, the 401 to a stranger, a guessed customer
link, and a sign-in posted from another site.

```bash
npm run verify:deploy      # the default host is cloud.arssolartech.co.in
# ends with: the deploy is live, current, and the locks are on
```

The host is a default on purpose: the live address is the custom domain, and the
`workers.dev` switches on this Worker are off, so a check aimed at a workers.dev
name would report a healthy deploy as broken.

**5. Open it on a phone as well as a desktop.** Sign in, open one order, press
the pencil, type a word, press Save, then press Download on both reports. If
that works on a phone on mobile data, the office will be fine.

**If something is wrong, roll the Worker back first, ask questions second:**

```bash
npx wrangler versions list
npx wrangler rollback <version-id>        # the previous Worker, live again in seconds
```

Data is separate from code. A bad import or a wrong bulk edit is undone with D1
Time Travel; the Worker rollback does not touch it:

```bash
npx wrangler d1 time-travel info ars-solartech-crm --remote
npx wrangler d1 time-travel restore ars-solartech-crm --remote --timestamp <ISO-time>
```

**If the owner is locked out** (forgotten password, and no reset mail is
configured), an account can be re-enabled from a terminal. Nothing else needs to
change, and passwords are never readable - only re-settable:

```bash
# who exists, and who is switched off
npx wrangler d1 execute ars-solartech-crm --remote --command "SELECT email, role, active FROM users"

# switch one back on
npx wrangler d1 execute ars-solartech-crm --remote --command "UPDATE users SET active = 1 WHERE email = 'rushi@arssolartech.com'"
```

Then use **Forgot password** on the sign-in screen, or ask another admin to set
a new one. Do not hand-edit `pass_hash`.

**Cookies.** The session is a first-party `HttpOnly` cookie, so nothing needs to
be allowed "for third parties". If a browser is set to block all cookies for the
site, the sign-in screen now says so in words instead of pretending the password
was wrong.

---



## Step 1 — Deploy the code (5 minutes)

> **Normally this step runs itself.** `.github/workflows/deploy.yml` deploys on
> every merge to `master`, then asks the live Worker the three questions below.
> It needs one repository secret, `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit,
> D1: Edit), added under Settings -> Secrets and variables -> Actions. Until that
> secret exists the job is green and says it skipped, and the commands below are
> the manual path.

The live Worker is still on the build from before delta sync, realtime, the
security headers and `noindex`. None of it is in production yet.

```bash
git pull
npm ci
npm run build
npx wrangler deploy
```

`wrangler` applies the Durable Object migration on its own. If it asks about the
`v1` migration, accept it — `new_sqlite_classes` is the only kind the free plan
allows.

**Verify, all three:**

```bash
# 1. the deployment is the new one, and the database is reachable
curl -s https://cloud.arssolartech.co.in/healthz
#    {"ok":true,"db":"ready","at":"…"}

# 2. the security headers are actually on the page now
curl -sI https://cloud.arssolartech.co.in/ | grep -i x-robots-tag
#    X-Robots-Tag: noindex, nofollow, noarchive

# 3. realtime is wired
curl -s https://cloud.arssolartech.co.in/live
#    {"error":"signin_required"}   ← correct: it refuses an anonymous socket
```

Then the test that matters, in **two browser windows**:

1. Sign in as yourself in both.
2. Open the same order in one.
3. Change a remark in the other and save.

The first window updates **within about a second**, without a reload. If it takes
up to a minute instead, the socket is down and the poll is carrying it — the chip
in the top bar will say `reconnecting`, and that is the thing to look at.

> If the socket fails and the poll carries on, **no data is lost**. That is the
> design: push makes it fast, the poll makes it correct.

---

## Step 2 — The domain (decision pending; the CRM does not need it)

Only needed for **email**. The CRM works without it on the workers.dev address.

**This step is blocked on the owner, not on a command.** There are two routes and
only the owner can pick one:

| Route | What it costs | What it risks |
|---|---|---|
| **New, empty domain** (e.g. `arssolartech.in`) | ~₹800/year | nothing — no website, no mailboxes, nothing to break |
| **The domain already owned** (`arssolartech.co.in`) | nothing to buy | it already carries a live website behind Cloudflare **and** live GoDaddy mailboxes; one wrong record breaks both |

The second route also currently answers **Cloudflare Error 1001** on its apex,
which means a Cloudflare zone exists for it but is not serving it. That has to be
understood before anything new is added there — not guessed at.

Do not start this step until the owner has chosen. Whichever route is chosen, the
rule at the top of this page still applies: **`arssolartech.com` is never
touched**, and it is not a candidate for either route.

Once a domain is chosen:

1. Turn **auto-renew on**. A lapsed domain silently stops every mail.
2. Buy nothing else — no website builder, no "premium DNS", no mailbox plan.
3. If the chosen domain is the one already on GoDaddy, **leave its nameservers
   where they are**; add records in place instead. Moving nameservers would
   relocate the website and the mailboxes at the same moment.

Then, if the zone is not already on Cloudflare (free plan is enough):

4. `dash.cloudflare.com` → **Add a domain** → the chosen domain.
5. Copy the two nameservers it gives you into the registrar's nameserver fields,
   replacing the registrar's own.
6. Wait for **Active** — usually minutes, up to 24 hours.

**Verify:**

```bash
dig +short NS <chosen-domain>
#    two *.ns.cloudflare.com names
```

---

## Step 3 — Put the CRM on the domain, and turn email on (20 minutes)

**CRM address:**

1. Cloudflare → **Workers & Pages** → `ars-solartech-crm` → **Settings** →
   **Domains & Routes** → **Add** → **Custom Domain** → `cloud`.
2. Done when this answers:

```bash
curl -s https://cloud.arssolartech.in/healthz
#    {"ok":true,"db":"ready",…}
```

Nothing in the code changes for this. Cookies are host-only and the origin guard
reads the request's own origin, so a new hostname just works.

**Email sender:**

3. Resend → **Domains** → **Add Domain** → `arssolartech.in` — the **bare**
   domain. Not `cloud.`, not `send.`
4. Add every DNS record it lists, in Cloudflare → DNS → Records, matching
   **Type, Name, Value and MX priority** exactly.
   - **Every one must be "DNS only" (grey cloud).** A proxied record answers from
     Cloudflare's edge, and verification fails with a misleading "record not
     found". This is the step that goes wrong most often.
   - Never replace a root MX record. Resend's MX belongs to
     `send.arssolartech.in`, a different name.
5. Press **Verify** until SPF and DKIM are green.

**Secrets and settings:**

```bash
npx wrangler secret put RESEND_API_KEY    # from Resend → API Keys
npx wrangler secret put NOTIFY_FROM      # ARS Solartech <alerts@arssolartech.in>
npx wrangler secret put REPLY_TO         # an inbox a human actually reads
```

Then in the app: **Settings → Email & AI Dispatch → From address** →
`alerts@arssolartech.in` → Save.

**Forgotten passwords use the same mailbox.** The sign-in screen's "Forgot your
password?" mails a six-digit code that is valid for ten minutes and can be used
once; using it signs every device out. It needs `RESEND_API_KEY` **and** the
Email channel switched on — with either missing, the screen says "ask an admin
to reset it" instead of sending a code that can never arrive. Codes are stored
hashed, so nobody can read one out of the database, and asking for one never
reveals whether an address has an account.

**The welcome mail.** Creating an account sends it in the same request: who added
them, what the CRM is for in four lines, the sign-in email, the role and the
department, one button into the dashboard, and the line saying it is automatic
and not to be replied to. It goes out from the **admin address**
(`admin@arssolartech.co.in` by default) and the **office inbox is copied**
(`info@arssolartech.co.in` by default) - both are fields in Settings -> Email &
AI Dispatch, under "Welcome mail".

A brand new account can be handed the password the admin just typed, because that
is the only moment a password exists in readable form. An account that already
existed cannot: every password is stored as a one-way hash, so a welcome sent
later carries a six-digit code to *set* a new password instead. That is not a
limitation to work around - it is the reason a stolen database does not hand
anybody a login.

For the accounts that were created before this mail existed, open
**Settings -> Email & AI Dispatch -> Welcome mail -> Send a welcome to everyone**.
One mail per person, each with their own role, department and code. Or one person
at a time from their profile card: **Send welcome**.

Links in every mail (`MAIL_ORIGIN` in `wrangler.jsonc`) point at the custom
domain, and each one opens the exact screen the mail is about - an order link
opens that order, after signing in if necessary. A cron has no request to read an
origin from, which is why the address is written in the config once.

**Verify:**

- Settings → **Send now** → the mail arrives.
- If it lands in spam, press **Not spam**. A new domain has no reputation; at six
  mails a day that fixes itself within days. Do not raise the volume to fix it.
- Then check the log — there must be exactly one `digest` row per person per day:

```bash
npx wrangler d1 execute DB --remote --command \
  "SELECT day, kind, status, error FROM mail_log ORDER BY sent_at DESC LIMIT 10"
```

---

## Step 4 — The one check worth doing at the end

Everything above can be verified with a command. The last thing is a human one,
and it only needs doing once, when you are ready:

Open the CRM in **two browser windows**, both signed in. Open the same order in
one. In the other, change a remark and save.

The first window should update **within about a second, without a reload**.

If it takes up to a minute instead, the live socket is down and the poll is
carrying it. **Nothing is lost or broken** — the top bar says `auto` instead of
`live` in that case, and the socket reconnects on its own.

That is the whole test. It is not a gate on anything else.

## Schema: bump the version when you add a column

`src/schema.ts` carries `SCHEMA_VERSION`. **Whenever `DDL` or `ALTERS` gains a
statement, bump it.** The Worker's fast path is one statement reading three
single rows — `users`, the `revision` counter and `schema_meta.version` — and a
database whose version is behind is repaired in full on its next request (every
`CREATE TABLE IF NOT EXISTS`, every `ALTER TABLE ... ADD COLUMN`, every trigger),
after which the new version is written and the fast path resumes.

Skipping the bump is how a live workspace ended up with an `attachments` table
from an older release and every upload failing with
`table attachments has no column named status: SQLITE_ERROR`, on code that was
correct. The repair costs one slow request per workspace, once.

`npm run smoke:schema` pins all of it: a current database runs nothing, a stale
one gets every column, and the version is written only after the statements run.

## Caching: nothing needs to be disabled, and one thing must not be

"Do the changes show?" is not a caching problem in this app, and the fix for it
is not a `_headers` file. Three facts cover it:

1. `index.html` is served `Cache-Control: no-cache`, so a browser always
   revalidates it. A stale `index.html` is the only way an old app can be
   loaded, and it cannot happen.
2. `app.js` and `styles.css` are requested with `?v=<sha256 of the file>`, and
   `build.mjs` rewrites both hashes on every build. A new build is a **different
   URL**, so the year-long cache on the old one is irrelevant — it can never be
   served in place of the new one.
3. `npm run verify:deploy` compares the live fingerprints *and* the commit the
   live `/version.json` names with this build, and fails loudly when they differ.

So a `_headers` file adding `Cache-Control: no-store` — for `/assets/*`, which
does not exist in this project (assets live at the root of `public/`), or for
everything — would either do nothing or make every reload fetch 279 KB of
`app.js`, 101 KB of CSS and 1.4 MB of PDF.js again. The "deploy did nothing"
incident it is meant to prevent was a **stale build being deployed**, which no
cache header can fix: the served fingerprints matched no commit in the
repository.

That policy is pinned by `npm run smoke:asset-cache` (immutable for a
fingerprinted asset, revalidation for everything else). If a future change wants
to disable caching, it has to explain what the fingerprint is not already doing.

## The D1 row budget (free plan: 5,000,000 rows read a day)

The app is chatty by design — every open tab asks "anything new?" on a timer,
because a screen that lags behind its colleague is the thing people complain
about. On the free plan that budget has to be spent deliberately, so the
arithmetic is written down here rather than discovered from a Cloudflare warning.

Cloudflare sent that warning three times in a week, at 80% of the daily limit.
The causes were all small queries repeated a great many times, and none of them
were visible in the UI:

| what | rows per unit | what it cost |
|---|---|---|
| the schema probe, before it was fixed | ~50 (a `COUNT(*)` over `sqlite_master` walks every table, index and trigger) | ~600,000 a day per open tab — the warning |
| the repair after a version bump, before | ~44 queries (36 `ALTER`s issued blind, each one failing) | fine on a quiet request, fatal on a busy one — see rule 5 |
| the same probe when `revision.n` happened to be 0 | ~5,000 (the full repair: 30 CREATEs, 45 ALTERs, 45 triggers) on **every request** | unbounded: a quiet database could never satisfy the fast path |
| one poll, nothing changed, before | ~8 (session, user, settings, counter, head) | ~100,000 a day per tab |
| **one poll, nothing changed, now** | **3** (schema row, session row, settings row) | **~4,300 a day per tab** with the socket open (60s safety-net poll), ~37,000 without it (7s) |
| a delta after one save, before | ~1,900 (every stage row, every dispatch row, every tag in the plant) | ~380,000 a day at 200 saves |
| **a delta after one save, now** | **under 20** (the changed order, its 8 stages, its dispatches, its tags) | ~4,000 a day at 200 saves |
| the mail card, before | ~1,900 every five minutes while Settings is open | ~550,000 a day per admin |
| **the mail card, now** | **~40** (`mail_log` for the day, plus the roster) | ~2,000 a day |
| one full snapshot (`/api/bootstrap`) | ~1,500 at 100 orders | load only — and the first poll after a load is now a delta, not a second snapshot |
| the hourly cron (sweep, plus the digest once a day) | ~2,000 | ~50,000 |

Four rules follow, and all four are enforced by `npm run smoke:db-budget`:

1. **Nothing on the poll path may scan a table.** The whole schema check is one
   primary-key row of `revision`, which carries the change counter, the schema
   version and the newest audit id together — so the poll does not read any of
   them twice, and `/api/revision` is answered from the same row.
2. **A save may only read the rows it touched.** A delta expands the changed
   order ids through `order_id IN (...)`, never by listing the table. Adding a
   `listStageRows(db)` back into `expandDelta` is a regression that costs about
   1,200 rows per save, per open tab.
3. **An event that changes nothing anyone holds must not send a snapshot.**
   Attachments, AI slips and session revokes are mapped to an empty delta scope;
   an unknown writer still forces a full snapshot, because being slow is better
   than being wrong.
4. **Nothing may rebuild the order book to render a label.** The mail card's
   "skipped, nothing to read" is recorded by the sweep as `mail_log` kind
   `digest_quiet` — bookkeeping, never a mail, so it cannot claim the one-per-day
   slot — instead of being re-derived from 1,900 rows of orders on a timer.
5. **The first request after a deploy must stay well under 50 queries.** The
   free plan allows 50 D1 queries per Worker invocation, and the repair runs
   inside a real request — one that also has to serve a page. It used to issue
   all 36 `ALTER TABLE ... ADD COLUMN` statements blind and swallow the failures,
   leaving almost nothing for the page: a 500 on the deploy's first load, blamed
   on the deploy. It now reads the shape once (`pragma_table_info`), batches the
   idempotent `CREATE`s, and runs only the columns that are genuinely missing —
   **12 queries** on the upgrade this release needs, 10 on any later check. If
   that pragma is unavailable it falls back to the old path: slower, never wrong.

`/api/bootstrap` sends `seq` with the snapshot on purpose. Without it a freshly
loaded tab has no cursor, its first poll asks without one and is answered with
the whole workspace: a second full read per page load that no screen ever shows.

If usage climbs again, look at `dash.cloudflare.com → Workers & Pages → D1 →
{rows read}`, and check these numbers before changing anything else. The three
that used to dominate were the probe on every poll, the full-table reads behind a
single save, and the mail card's five-minute rebuild.

## What is already done and does not need touching

| | |
|---|---|
| Order book, dispatch, stages, approvals, customers | working in production |
| Live sync: delta payloads, optimistic UI, live timestamps | merged, needs Step 1 |
| Realtime push + presence | merged, needs Step 1 |
| `noindex` + security headers | merged, needs Step 1 |
| Morning briefing rules and tests | merged; only the sender is blocked on Step 2 |
| TEST-001 cleanup | done and verified |

## Deliberately not done

Nothing in the product is unfinished. The only open items are the two that need
your accounts and your payment, which is what this page is for.
