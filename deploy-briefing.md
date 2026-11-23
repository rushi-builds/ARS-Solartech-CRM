# Deploy the daily briefing — OpenCode runbook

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

> ### ⚠️ This page is historical — and partly superseded
>
> Written for an earlier deploy (`master` at `e4d6745`, Worker `055ae5e7`). That
> deploy is done, and the TEST-001 cleanup in `docs/opencode-handoff.md` is done.
>
> **The live runbook is `DEPLOY.md`.** Where the two disagree, `DEPLOY.md` wins.
>
> In particular, this page names `arssolartech.in` as if it had been bought. It
> has **not** been. The domain is an open decision — read Step 2 of `DEPLOY.md`
> before touching any registrar or zone.

Needs Cloudflare access (yours, not mine). Work top to bottom; each step says
how to tell it worked.

**Two names, and they are not interchangeable:**

| | Value | What it is for |
|---|---|---|
| CRM address | `cloud.arssolartech.in` | where staff sign in |
| Sending domain | `arssolartech.in` | where the briefing is sent from |

The new domain exists because `arssolartech.com` is the live website and its
DNS is not ours to touch. Nothing about the CRM data changes: people keep
receiving mail at the address already on their account.

---

## 0. Buy the domain and put the CRM on it

Do this first — it is the piece that cannot be done from Resend.

1. Buy **`arssolartech.in`** at any registrar (GoDaddy is fine for buying; we
   are only not touching the old name's DNS).
2. Add the domain to **Cloudflare** (free plan is enough) and change the
   nameservers at the registrar to the two Cloudflare gives you.
3. **Workers → `ars-solartech-crm` → Settings → Domains & Routes → Add →
   Custom Domain → `cloud`.**

**Done when** `https://cloud.arssolartech.in/healthz` returns
`{"ok":true,"db":"ready"}`. That single call proves the domain, the certificate,
the Worker and D1 all agree.

Nothing in the code needs to change for this. Cookies are host-only and the
origin guard reads the request's own origin, so a new hostname just works —
verified by running the Worker on a different host and checking sign-in.

---

## 1. Verify the domain in Resend

Dashboard → **Domains** → **Add Domain** → **`arssolartech.in`** — the **bare**
domain. Not `cloud.arssolartech.in`, not `send.arssolartech.in`.

One verification covers the whole domain, so the mail address below needs no
separate setup.

Add every DNS record it gives you, then press **Verify**.

**If the DNS is in Cloudflare** (it will be, from step 0), this is where people
usually go wrong:

1. Cloudflare → the domain → **DNS → Records → Add record**
2. Match the Resend table **exactly** — same **Type**, **Name**, **Value**, and
   for MX the same **Priority**. One wrong character fails the check.
3. **Cloudflare proxies by default.** Every record Resend gives you must be set
   to **DNS only** (grey cloud, not orange). Resend does TXT lookups; a proxied
   record answers from Cloudflare's edge and verification fails with a confusing
   "record not found".
4. Cloudflare appends the domain to the Name field and shows a preview like
   `resend._domainkey.arssolartech.in`. That is correct. If the domain appears
   twice, delete and re-add the record.
5. **Never delete an existing MX record on the root.** Resend's MX belongs to
   `send.arssolartech.in`, a separate name. If you find yourself replacing a
   root MX, stop — that is not what Resend asked for.
6. Add TXT records **alongside** existing ones, never instead of them. A domain
   may hold several TXT records at the same name.

| Record | What it does | If you skip it |
|---|---|---|
| `MX` + `TXT` (SPF) on `send.arssolartech.in` | authorises Resend to send | mail lands in spam, or is refused |
| `TXT` `resend._domainkey` (DKIM) | proves the mail is really from you | Gmail/Outlook distrust it |
| `TXT` `_dmarc` (recommended) | tells providers what to do with forgeries | slightly worse deliverability |

**Done when** the dashboard shows **Verified** with green SPF and DKIM. DNS can
take minutes to a few hours; if it fails, wait ten minutes and press Verify
again rather than editing records.

> Resend will not accept any address on a domain that is not verified. Until
> this is green there is nothing to test — this step is the whole feature.

### Which sender address?

**`alerts@arssolartech.in`.** Not a preference — once the domain is verified it
is the only choice that will not bounce.

- `noreply@` is wrong: people must be able to answer the mail and reach a human.
  Use `Reply-To` for that (step 2).
- A Gmail address is wrong: it fails the domain check, and even if it passed it
  would land in spam for everyone.
- **Do not send from `@arssolartech.com`.** That domain is not ours to verify,
  and a From address on an unverified domain fails outright.

### A brand-new domain starts with no reputation

Expect the first few messages to land in spam. That is normal for any new
sending domain and it settles by itself, because the volume here is tiny — a
handful of mails a morning:

- get SPF, DKIM and DMARC all green before the first real send
- send the very first test to your own inbox, and press **Not spam** if it
  lands there — that is what builds the reputation
- do not raise the volume; the one-a-day rule is what keeps it clean

If deliverability is still poor after a week of normal use, the fix is content
and volume, never sending more.

### Every person needs their own address

One briefing per person per day means one address per person. If two people
share `info@…`, the second account is refused with `email_taken` — the claim is
keyed by person, so a shared address would get two briefings a day.

**People keep the address already on their account.** This change touches the
*sending* domain, not where anyone receives mail. Nothing here needs a new
mailbox for staff.

If a user has no address of their own, **`SMTP+alias` works and is the tidy
answer** — `ravi+crm@arssolartech.in` reaches Ravi's mailbox and stays distinct
in the CRM. Verified end to end: the address is stored intact, it receives its
own briefing, and `From` is unchanged.

---

## 2. Give the Worker the key

```bash
cd ARS-Solartech-CRM
wrangler secret put RESEND_API_KEY     # paste the re_… key from Resend → API Keys
wrangler secret put NOTIFY_FROM        # paste exactly: ARS Solartech <alerts@arssolartech.in>
wrangler secret put REPLY_TO           # an inbox you actually read — not optional in spirit
```

`From` is `alerts@…`, a mailbox nobody reads. **`Reply-To` is the only way a
person who answers the briefing reaches a human.** Leave it unset and every
reply disappears.

**Done when** `wrangler secret list` shows all three.

> The Settings screen can carry the From address instead. The secrets are the
> fallback, so setting them means a fresh deploy sends correctly even before
> anyone opens Settings.

---

## 3. Deploy

```bash
git checkout master && git pull
npm ci
npm run build
wrangler deploy
```

**Done when** a new Version ID is printed and:

```bash
curl -s https://cloud.arssolartech.in/healthz
# {"ok":true,"db":"ready"}
```

There is **one** deploy to do — `e4d6745` already contains everything,
including the ordering fix described at the end of this file.

---

## 4. Confirm the hourly cron

Cloudflare dashboard → **Workers → ars-solartech-crm → Triggers → Cron
Triggers**. It must read **`0 * * * *`**.

It used to be `30 3 * * *`, which is only correct for one timezone. The hourly
trigger is what lets each person's briefing fire at *their* local hour, and what
makes a skipped run catch up the same day.

---

## 5. Turn it on in the app

Sign in as the owner → **Settings** → **Morning briefing**:

- tick **Send a daily briefing**
- tick **Also mail the important stuff the moment it slips**
- **Send at** `09:00`, **Time zone** `Asia/Kolkata`
- **From address** `alerts@arssolartech.in`
- leave the leadership roles on Owner / Admin / Manager
- **Save alert settings**

Also tick **Email to the account address** in the Alerts card above — the
briefing needs the email channel on.

**Done when** the toast says *Alert settings saved* with no warning. If it says
*Saved, with a change: …*, that field was rejected and the default was kept —
fix it and save again.

---

## 6. Prove it before anyone waits for 9 AM

Two buttons on that card:

- **Preview my briefing** — opens what *you* would receive. Sends nothing.
- **Send now (test)** — really sends to everyone with an address.

**Done when** the toast reads *Briefing sent to N people*, N matches the number
of active accounts with an email, and a real inbox shows:

1. in the **inbox**, not spam
2. From **ARS Solartech**
3. own work, then department, then all live orders
4. the owner sees every department; a designer sees only their own

Then confirm the tick goes quiet:

```bash
wrangler d1 execute DB --remote --command \
  "SELECT day, kind, status, error FROM mail_log ORDER BY sent_at DESC LIMIT 10"
```

Expect `status = 'sent'`, no `error`, and **one** row of `kind = 'digest'` per
person per day. A second `digest` row on the same day is a bug — send it back.

---

## What the rules are, so nobody reports them as bugs

| Rule | Detail |
|---|---|
| One briefing per person per day | even though the cron fires 24 times |
| Urgent mail waits for the briefing | so a late step is not announced twice in one morning |
| Overdue mail | once when it slips, then at most once a week |
| "Due today" nudge | once |
| Failed send | retried every hour until it succeeds |
| Preview | never sends anything |

Measured locally over a full day of 24 ticks: **5 mails for 3 people**, all in
the first tick, the other 23 silent.

The in-app bell and the order board still show an overdue step every day. Only
*mail* is rationed — that was the instruction.

---

## If something goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| Toast: *Sent 0, failed N* | no/invalid `RESEND_API_KEY` | step 2, then redeploy |
| `provider 403 … domain is not verified` | step 1 incomplete | finish DNS, wait, press Verify |
| `provider 422 … from address` | From is not on the verified domain | set From to `alerts@arssolartech.in` |
| Nothing arrived at 9 AM | email off, briefing off, or cron still `30 3 * * *` | steps 4 and 5 |
| Arrived in spam | SPF/DKIM not green | redo step 1 |
| Two mails on one morning | running a build from before `e4d6745` | `git log -1` and redeploy |

`mail_log.status` is `sent`, `failed` or `sending`. `sending` means the Worker
died mid-send — harmless, the next tick retries it. `error` carries the
provider's own message.

---

## What `e4d6745` changed, so you know what you are deploying

One cron tick does both the sweep and the digest. The sweep ran first, so a late
step arrived as its own `Overdue` mail a moment before the briefing that already
listed it — two mails about one fact, before the working day. The urgent mail
now waits for the briefing; anything that slips after the briefing still gets
its own mail.

`smoke:mail-day` is the regression test: 24 ticks, 5 mails, briefing first.

---

## Still outstanding from earlier

See `docs/opencode-handoff.md` for the TEST-001 cleanup, with the exact cascade
and the four numbers to report back.
