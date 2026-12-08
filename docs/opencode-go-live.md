# Go live - the brief to hand OpenCode

> ### ⛔ `arssolartech.com` - do not touch, ever
>
> Not its DNS records, not its nameservers, not its website, not its Microsoft
> 365 mail records, and not any Cloudflare zone that carries it. It is live, it
> belongs to the business, and live mailboxes sit on it.
>
> - never add, edit or delete a record in a `arssolartech.com` zone
> - never change its nameservers, in either direction
> - never delete or "clean up" a `arssolartech.com` zone - if a dashboard shows
>   one, leave it alone and switch to the zone this page names
>
> Every record this page names belongs to a **different** domain. If you are not
> certain which zone you are looking at, stop and ask.

This page exists because `DEPLOY.md` is the runbook and `deploy-briefing.md`
and `docs/opencode-handoff.md` are **historical** (both say so at the top). What
was merged after those were written - the QC inspection sheet, the dispatch kit,
and schema v15 - is not covered by any of them.

Current state this brief assumes:

| | value |
|---|---|
| deploy from | `master`, at or after `6bae11e` (PR #113, #114, #115, #116, #117 and this one merged) |
| schema version | **17** (`revision.schema_version`), adds `orders.rate` and `orders.gst` (the price an invoice is computed from) on top of v16's `qc_checks.label` |
| Worker name | `ars-solartech-crm` |
| production URL | `https://cloud.arssolartech.co.in` - live, custom domain on the Worker, zone `arssolartech.co.in` |
| `workers.dev` | off in the ARS account, both Production and Preview - the custom domain is the address |

---

## 1. Paste this into OpenCode

```text
You are deploying the ARS Solartech CRM to Cloudflare production.
Repo: rushi-builds/ARS-Solartech-CRM. Read docs/opencode-go-live.md first and
follow it exactly; DEPLOY.md is the runbook, deploy-briefing.md and
docs/opencode-handoff.md are historical and must not be followed.

Hard rules, no exceptions:
- arssolartech.com is untouchable: no DNS, no nameservers, no zone cleanup.
- Do not wipe, re-create, or delete any production D1 database or table.
- Do not run schema.sql against the remote database. The Worker repairs its own
  schema on the next request; a hand-run CREATE/ALTER only races that.
- Do not deploy wrangler.dev.jsonc, and do not deploy from a dirty tree.
- Do not buy a domain, touch a registrar, or add DNS records. That decision is
  the owner's and is still open (DEPLOY.md Step 2).
- Never print a secret value in the log. Set secrets, confirm the name, move on.

Sequence:
1. git fetch && checkout master && pull. Confirm git log -1 is 6bae11e or newer.
2. npm ci
3. npm run check:config && npm run smoke:schema   -> both must end green
4. npm run build                                  -> note the "build: <sha>" line
5. npx wrangler deploy                            -> accept the v1 Durable Object
                                                     migration if prompted
6. Verify, all of them, and paste the actual output of each:
   a. curl -s <host>/healthz                      -> {"ok":true,"db":"ready",...}
   b. curl -sI <host>/ | grep -i x-robots-tag     -> noindex, nofollow, noarchive
   c. curl -s <host>/live                         -> {"error":"signin_required"}
   d. npm run verify:deploy -- <host>             -> fingerprints match this build
   e. npx wrangler d1 execute DB --remote --command
        "SELECT n, schema_version, events_seq FROM revision WHERE id = 1"
      -> schema_version must be 17
   f. npx wrangler d1 execute DB --remote --command
        "SELECT name FROM sqlite_master WHERE type='table' AND name='qc_checks'"
      -> one row: qc_checks
7. Report: deployment id + version, the "build: <sha>" line, the six outputs
   above, and anything that needed a secret you did not have.
```

Then stop and report. Everything below is the detail behind those seven steps.

---

## 2. Why each check, and what "wrong" looks like

**(a) `/healthz`** runs `ensureSchemaOnce` before answering, so a green healthz
is also the proof that the v16 repair ran on the live database. `"db":"error"`
means D1 is unreachable or the repair threw - read the message it returns, it is
the actual SQL error.

**(b) `X-Robots-Tag`** is served by the Worker for every request
(`run_worker_first: true`). If it is missing, the deploy you are looking at is
not this code - the asset layer answered instead.

**(c) `/live`** must refuse an anonymous socket. If it accepts one, the
Durable Object binding did not deploy.

**(d) `verify:deploy`** compares the live fingerprint in `index.html` with the
one `npm run build` just wrote, and the commit in `/version.json` with this
working tree. It fails loudly when a *stale build* was deployed - which is the
incident this check exists for. Pass the host explicitly; its default is the
old domain.

**(e) and (f) together are the only honest answer to "is the new work live?"**
Version 17 is the schema the invoice needs: the rate and GST percent live on the
order, and every money figure on a document is computed from those two columns.
If it is still 16, the first
request that hits the live database will repair it - hit `/healthz` again and
re-read the row. If it stays 15 after that, the repair is failing: stop and
report the error rather than hand-running DDL against production.

## 3. The app-level check for the three new things

The build check proves the *code* is live. These prove the *features* answer:

```bash
HOST=https://cloud.arssolartech.co.in

# the QC sheet exists and refuses anonymous callers (401, not 404)
curl -s -o /dev/null -w '%{http_code}\n' $HOST/api/orders/ARS-1/qc

# the kit route and the inspection buttons are in the served app.js
curl -s $HOST/app.js | grep -c 'qc-set'        # expect >= 1
curl -s $HOST/app.js | grep -c 'viewKit'       # expect >= 1
```

A `404` on the QC route means an old build is live, whatever the Worker version
says. Then, signed in, one human pass:

1. Open any order → **QC inspection** in the drawer → tick a line, add a note,
   attach a photo. Reload: still there.
2. Each dispatch row has **Kit** → the sheet opens, Print opens the browser
   dialog, and **Save as PDF** produces one A4 page.
3. The sheet's QC line reads the inspection: all-pass says *QC cleared*, a
   failure names the item and says *do not load*.

## 4. Secrets - set them only if you hold the value

| secret | what it is | without it |
|---|---|---|
| `OPENAI_API_KEY` | **holds the Groq key**, despite the name - the Worker speaks the OpenAI request shape and `AI_BASE_URL` points at Groq | AI dispatch card says not configured |
| `RESEND_API_KEY` | mail delivery | briefings and password-reset codes are not sent; the in-app bell still works |
| `NOTIFY_FROM` | `ARS Solartech <alerts@arssolartech.in>` | falls back to a default sender |
| `REPLY_TO` | an inbox a human reads | replies go nowhere useful |
| `GDRIVE_WEBHOOK_URL` | Apps Script bridge in front of the shop's Drive | uploads store in D1 instead of Drive, and the badge says so |
| `GDRIVE_BRIDGE_SECRET` | shared secret with that bridge, at least 24 characters | treated as no archive, so uploads stay local |
| `BOOTSTRAP_TOKEN` | one-time lock on the first-owner route, set only on a fresh database | nothing; the route is open to whoever asks first |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | optional channel | not offered |

```bash
npx wrangler secret put RESEND_API_KEY     # etc - one per line, prompt for value
npx wrangler secret list                   # names only, never values
```

Non-secret config already lives in `wrangler.jsonc` (`AI_BASE_URL`, `AI_MODEL`,
`AI_FALLBACK_MODEL`) because it has to survive a deploy from a clean checkout.
Do not move it into a secret.

## 5. What is owner-blocked, and must be left alone

- **The domain.** Two routes, only the owner picks: a new empty domain (~₹800)
  or the one already owned, which carries a live website *and* live GoDaddy
  mailboxes. Until the owner answers, the CRM runs on workers.dev and email
  cannot be switched on. Do not start this step.
- **Resend domain verification** needs DNS access to the selected domain, which
  does not exist until the above is decided.
- These are decisions, not tasks. Reporting "blocked on owner" is the correct
  outcome for them.

## 6. Failure modes seen in this repo, and the fix

| symptom | cause | fix |
|---|---|---|
| `Couldn't find a custom worker` / deploy does nothing | built from a dirty or wrong branch | `git status` clean, on `master`, then `npm run build` again |
| live page looks old after a green deploy | a stale `dist/` was deployed | `npm run build` then deploy; confirm with `verify:deploy` |
| `cannot find package 'esbuild'` | `npm ci` skipped | `npm ci` |
| deploy asks about the `v1` migration | first Durable Object for this Worker | accept - `new_sqlite_classes` is the only kind the free plan allows |
| `/healthz` returns `"db":"error"` | schema repair failed on live D1 | paste the error; do **not** hand-run DDL on production |
| mail does not arrive, log says queued | `RESEND_API_KEY` set but the channel is off in Settings | Settings → Email & AI Dispatch → switch on, then **Send now** |
| the local dev server dies with `SQLITE_CANTOPEN` | local miniflare state, not production | `rm -rf .wrangler/state && npm run db:local` - never do this to remote |

## 7. What to send back

One message, no prose padding:

```
deployment:   <wrangler deploy output id> · build <sha>
healthz:      {"ok":true,"db":"ready",...}
headers:      X-Robots-Tag: noindex, nofollow, noarchive
live socket:  {"error":"signin_required"}
verify:deploy:<n> ok, 0 failed
schema:       n=..., schema_version=17, events_seq=...
qc_checks:    present
qc route:     401 (signin required)
app.js:       qc-set x<n>, viewKit x<n>
secrets:      set: <names> / missing: <names>
blocked:      domain (owner), resend verification (needs domain)
```

If any line cannot be filled honestly, say which and why. A deploy that reports
"done" while `verify:deploy` is red is worse than one that reports blocked.
