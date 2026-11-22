# Deploy the daily briefing — OpenCode runbook

Everything below needs Cloudflare access (yours, not mine). The code is already
merged to `master` as **`bd541ae`** (PR #12). Nothing else should need touching.

Work top to bottom; each step says how to tell it worked.

---

## 1. Verify the domain in Resend

Dashboard → **Domains** → **Add Domain** → `arssolartech.com`.

Resend gives you DNS records. Add all of them at your DNS host, then press
**Verify**:

| Record | What it does | If you skip it |
|---|---|---|
| `MX` + `TXT` (SPF) on `send.arssolartech.com` | authorises Resend to send | mail lands in spam, or is refused |
| `TXT` `resend._domainkey` (DKIM) | proves the mail is really from you | Gmail/Outlook distrust it |
| `TXT` `_dmarc` (recommended) | tells providers what to do with forgeries | slightly worse deliverability |

**Done when** the dashboard says **Verified** and shows a green tick for SPF and
DKIM. This can take a few minutes to a few hours for DNS to propagate.

> Do not send from `@gmail.com` or any domain you do not own. Resend only
> accepts its own `onboarding@resend.dev` until a domain is verified, so this
> step is the one that makes the feature actually work.

---

## 2. Give the Worker the key

```bash
cd ARS-Solartech-CRM
wrangler secret put RESEND_API_KEY
# paste the key from Resend → API Keys (it starts with re_)
```

Then the sender address as a plain variable:

```bash
wrangler secret put NOTIFY_FROM
# paste exactly: ARS Solartech <alerts@arssolartech.com>
```

Optional, only if replies should go somewhere other than the From address:

```bash
wrangler secret put REPLY_TO
# paste: rushi@arssolartech.com
```

**Done when** `wrangler secret list` shows `RESEND_API_KEY` and `NOTIFY_FROM`.

> The Settings screen can carry the From address instead of these secrets. The
> env values are the fallback, so setting them means a fresh deployment sends
> correctly even before anyone opens Settings.

---

## 3. Deploy

```bash
git checkout master && git pull
npm ci
npm run build
wrangler deploy
```

**Done when** the deploy prints a new Version ID and:

```bash
curl -s https://ars-solartech-crm.ktmenergyexperts.workers.dev/healthz
# {"ok":true,"db":"ready"}
```

---

## 4. Confirm the hourly cron replaced the old 3:30 one

```bash
wrangler deployments list | head -5
curl -s https://ars-solartech-crm.ktmenergyexperts.workers.dev/healthz
```

In the Cloudflare dashboard: **Workers → ars-solartech-crm → Triggers → Cron
Triggers**. It must read **`0 * * * *`**.

It used to be `30 3 * * *`, which only works for one timezone. The hourly
trigger is what lets each person's briefing fire at *their* local hour, and it
is also what makes a skipped run catch up the same day.

---

## 5. Turn it on in the app

Sign in as the owner → **Settings** → **Morning briefing**:

- tick **Send a daily briefing**
- tick **Also mail the important stuff the moment it slips**
- set **Send at** — default `09:00`, **Time zone** `Asia/Kolkata`
- **From address** `alerts@arssolartech.com`
- leave the leadership roles as Owner / Admin / Manager unless told otherwise
- **Save alert settings**

Also tick **Email to the account address** in the Alerts card above it — the
briefing needs the email channel on as well.

**Done when** the toast says *Alert settings saved* with no warning. If it says
*Saved, with a change: …*, the value it names was rejected and the default was
kept — fix that field and save again.

---

## 6. Prove it works before anyone waits for 9 AM

Two buttons on the same card:

- **Preview my briefing** — opens what *you* would receive. No mail sent.
- **Send now (test)** — actually sends to everyone who has an address.

**Done when** the toast reads *Briefing sent to N people* and N equals the number
of active accounts with an email. Then check a real inbox and confirm:

1. it arrived in the **inbox**, not spam
2. From shows **ARS Solartech**
3. the person sees their own work, their department, then all live orders
4. the owner/admin sees every department

If it went to spam, stop and re-check step 1 (SPF and DKIM must both be green).

---

## What the rules are, so nobody reports them as bugs

| Rule | Detail |
|---|---|
| One briefing per person per day | even if the cron runs repeatedly |
| Overdue mail | once when it slips, then at most once a week |
| "Due today" nudge | once |
| Failed send | retried every hour until it succeeds |
| Preview button | never sends anything |

The in-app bell and the order board still show an overdue step every single day.
Only *mail* is rationed — that was the explicit instruction.

---

## If something goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| Toast: *Sent 0, failed N* | no/invalid `RESEND_API_KEY` | re-run step 2, redeploy |
| `provider 403 … domain is not verified` | step 1 incomplete | finish DNS, wait, press Verify |
| `provider 422 … from address` | From is not on the verified domain | set From to `alerts@arssolartech.com` |
| Nothing arrived at 9 AM | email channel off, briefing off, or cron still `30 3 * * *` | steps 4 and 5 |
| Arrived in spam | SPF/DKIM not green | redo step 1 |

Every send is recorded. To see what happened:

```bash
wrangler d1 execute DB --remote --command \
  "SELECT day, kind, status, error FROM mail_log ORDER BY sent_at DESC LIMIT 20"
```

`status` is `sent`, `failed`, or `sending`. A row stuck on `sending` means the
Worker died mid-send — harmless, the next hourly run retries it. `error` carries
the provider's own message.

---

## Still outstanding from earlier

**TEST-001 cleanup** — the test customer and its cascade. Run the commands from
the earlier message (children first, then `customers WHERE name='Test Customer'`),
then verify:

```bash
wrangler d1 execute DB --remote --command \
  "SELECT COUNT(*) AS orders FROM orders"          # expect 1
wrangler d1 execute DB --remote --command \
  "SELECT COUNT(*) AS left_over FROM customers WHERE name='Test Customer'"  # expect 0
```

Report both numbers back so it can be closed out.
