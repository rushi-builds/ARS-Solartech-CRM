# Deploy the daily briefing — OpenCode runbook

Needs Cloudflare access (yours, not mine). Code is merged to `master` as
**`e4d6745`**. Work top to bottom; each step says how to tell it worked.

---

## 1. Verify the domain in Resend

Dashboard → **Domains** → **Add Domain** → `arssolartech.com`.

Add every DNS record it gives you, then press **Verify**.

**If the domain is managed in GoDaddy** (it is: nameservers
`ns55/ns56.domaincontrol.com`), this is where it usually goes wrong:

1. GoDaddy → **My Products → DNS** → `arssolartech.com` → **Add New Record**
2. Match the Resend table **exactly** — the same **Type**, **Name**, **Value**
   and, for MX, the same **Priority**. A single wrong character fails the check.
3. **Do not add the domain to Resend as `send.arssolartech.com`.** Resend wants
   the bare domain `arssolartech.com` and creates the `send` subdomain record
   itself. Adding it as a subdomain gives a verified-looking entry that cannot
   send from `@arssolartech.com`.
4. GoDaddy sometimes appends the domain to the Name field. It shows you a
   preview like `resend._domainkey.arssolartech.com` — that is correct. If it
   ever shows the domain twice, delete and re-add.
5. **Never delete an existing MX record** on the root domain. Resend's MX is for
   `send.arssolartech.com`, a separate name — if you are replacing a root MX
   record, something is wrong; stop and re-read the Resend table.
6. Existing TXT records for the root domain are usually website verification
   tokens. Add alongside, do not replace. A domain may have several TXT records.

Then, in Resend, **Verify**:

| Record | What it does | If you skip it |
|---|---|---|
| `MX` + `TXT` (SPF) on `send.arssolartech.com` | authorises Resend to send | mail lands in spam, or is refused |
| `TXT` `resend._domainkey` (DKIM) | proves the mail is really from you | Gmail/Outlook distrust it |
| `TXT` `_dmarc` (recommended) | tells providers what to do with forgeries | slightly worse deliverability |

**Done when** the dashboard shows **Verified** with green SPF and DKIM. DNS can
take minutes to a few hours.

> Resend will not accept any address on a domain that is not verified. Until
> this is green there is nothing to test — this step is the whole feature.

### One more thing before you verify

`alerts@arssolartech.com` must be a **mailbox that exists and is read** — set it
up in GoDaddy **Email & Office** (or forward it to `rushi@arssolartech.com`).

Resend only needs the *domain*, but a row of bounce-backs from a full mailbox is
the fastest way to lose the domain's sending reputation. If nobody will watch
that address, do not create it — use a real mailbox and set `Reply-To` instead.

### Which sender address?

**`alerts@arssolartech.com`.** Not a preference — once the domain is verified it
is the only choice that will not bounce.

- `noreply@` is wrong: people must be able to answer the mail and reach a human.
  Use `Reply-To` for that (step 2).
- A Gmail address is wrong: it fails the domain check, and even if it passed it
  would land in spam for everyone.

### Every person needs their own address

One briefing per person per day means one address per person. If two people
share `info@arssolartech.com`, the second account is refused with
`email_taken` — the claim is keyed by person, so a shared address would get two
briefings a day.

**`SMTP+alias` works and is the tidy answer.** `ravi+crm@arssolartech.com`
reaches Ravi's mailbox and stays distinct in the CRM. Verified end to end: the
address is stored intact, it receives its own briefing, and `From` is unchanged.

Work out now, before the first send, which address each of the six accounts
uses. Doing it afterwards means editing users and deleting `mail_log` rows.

---

## 2. Give the Worker the key

```bash
cd ARS-Solartech-CRM
wrangler secret put RESEND_API_KEY     # paste the re_… key from Resend → API Keys
wrangler secret put NOTIFY_FROM        # paste exactly: ARS Solartech <alerts@arssolartech.com>
wrangler secret put REPLY_TO           # rushi@arssolartech.com — not optional in spirit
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
curl -s https://ars-solartech-crm.ktmenergyexperts.workers.dev/healthz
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
- **From address** `alerts@arssolartech.com`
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
| `provider 422 … from address` | From is not on the verified domain | set From to `alerts@arssolartech.com` |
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
