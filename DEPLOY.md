# Ship it — one page, in order

Everything is merged on `master`. Nothing below is a code change; it is the
sequence that turns the merged work into something people can use.

Two of the three steps need **you** (Cloudflare access and a payment). The third
step is verification, and it fails loudly, so nothing gets quietly half-done.

---

## Step 1 — Deploy the code (5 minutes)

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
curl -s https://ars-solartech-crm.ktmenergyexperts.workers.dev/healthz
#    {"ok":true,"db":"ready","at":"…"}

# 2. the security headers are actually on the page now
curl -sI https://ars-solartech-crm.ktmenergyexperts.workers.dev/ | grep -i x-robots-tag
#    X-Robots-Tag: noindex, nofollow, noarchive

# 3. realtime is wired
curl -s https://ars-solartech-crm.ktmenergyexperts.workers.dev/live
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

## Step 2 — Buy the domain (10 minutes, then a wait)

Only needed for **email**. The CRM works without it on the workers.dev address.

1. Buy **`arssolartech.in`** — explicitly *not* `arssolartech.com`, whose DNS is
   not ours to touch and whose website is live.
2. Prefer a registrar other than the one holding `.com`, or a separate account,
   so there is no way to touch the old zone by accident.
3. Turn **auto-renew on**. A lapsed domain silently stops every mail.
4. Buy nothing else — no website builder, no "premium DNS", no mailbox plan.

Then put it on Cloudflare (free plan is enough):

5. `dash.cloudflare.com` → **Add a domain** → `arssolartech.in`.
6. Copy the two nameservers it gives you into the registrar's nameserver fields,
   replacing the registrar's own.
7. Wait for **Active** — usually minutes, up to 24 hours.

**Verify:**

```bash
dig +short NS arssolartech.in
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

Then in the app: **Settings → Morning briefing → From address** →
`alerts@arssolartech.in` → Save.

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
