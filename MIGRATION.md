# Move the CRM to the ARS account

**Done.** The Worker and its database live in the ARS account and answer on
**`https://cloud.arssolartech.co.in`**. The old account's
`ars-solartech-crm.ktmenergyexperts.workers.dev` name is gone with the old
Worker, so it is the wrong thing to test a deploy against - the commands further
down that still show it are the record of how the move was checked, not the
address to use today.

> ### ⛔ One application. Only this one.
>
> **`ars-solartech-crm`** — one Worker, one D1 database, both named
> `ars-solartech-crm`. That is the entire subject of this page.
>
> The old account also holds other, unrelated applications that belong there and
> stay there. They are not part of this migration and are **never** deleted,
> renamed, redeployed or inspected as part of it. They include, at the time of
> writing:
>
> ```
> qs-studio-rushi
> quotation-studio
> ```
>
> and anything else in that account that is not named `ars-solartech-crm`.
>
> The test is the name, not the dashboard list. If a row does not say
> `ars-solartech-crm`, this page has no instruction for it — leave it exactly as
> it is.
>
> `arssolartech.com` is never touched in either account. Not its DNS, not its
> nameservers, not its zone, not its mail.

One page, in order. Every command says what it should print, so a step that
half-works is caught before the next one starts.

**What moves:** the Worker, its D1 database and every row in it (including
attachments — there is no R2 bucket, so PO PDFs and drawings live in D1 and
travel in the export), the Durable Object, and the secrets.

**What does not move:** nothing automatically. Cloudflare has no "transfer
account" button for a Worker or a D1 database. The data is exported from one
account and imported into the other.

**Code does not change.** One value in `wrangler.jsonc` is edited: the
`database_id`. Nothing in `src/` or `public/`.

> **Status at the time of writing.** Done: Steps 1–5 (the data, the deploy, the
> secrets, the sign-in, the spreadsheet import). Live at
> `cloud.arssolartech.co.in`, on the ARS account, with Resend mail and Groq AI
> working. `wrangler.jsonc` already carries the ARS `account_id` — Step 6 is
> therefore complete and is kept below as a record of why the order mattered.
>
> **Outstanding: exactly one thing — the D1 database in the old account.** Read
> the warning at the top of Step 7 before running anything: the section as
> originally written tells you to delete it by uuid *without* the pin, which is
> no longer how this repository is configured.

---

## ⛔ Three ways this page goes wrong

**1. The wrong account — and `CLOUDFLARE_ACCOUNT_ID` does not save you.**

The obvious defence is to name the account on every command:

```bash
export CLOUDFLARE_ACCOUNT_ID="<the id>"
```

That is **not enough**, and this page used to claim it was. wrangler resolves the
account in this order (verified in the source of wrangler 4.165.0,
`getActiveAccountId`):

```
1. account_id in wrangler.jsonc        ← WINS, silently, over everything below
2. CLOUDFLARE_ACCOUNT_ID               ← only used when the config has none
3. the account you last picked in the dashboard / login
```

So the moment `account_id` is pinned in `wrangler.jsonc` — which Step 6 asks for —
the environment variable becomes **decoration** on every command. A `d1 delete`
run with the old account's id exported will still act on the pinned account, with
no warning, and `wrangler whoami` will agree with you because `whoami` reads the
same precedence.

**The rule that follows from this:**

- while the pin is absent, `CLOUDFLARE_ACCOUNT_ID` is the only thing keeping you
  honest — set it, and check the name `wrangler whoami` prints
- **while the pin is present, do not use `CLOUDFLARE_ACCOUNT_ID` to reach a
  different account.** It cannot. Either edit or remove the pin first, or use an
  API call with the account id hard-coded in the URL.
- for the **irreversible** commands — `d1 delete`, `wrangler delete` — use the
  API with the account id in the URL. Then nothing in the working tree can
  out-vote you:

```bash
curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/d1/database/<DB_UUID>"
# read .result.name and .result.uuid before the DELETE
```

**2. The same database name in both accounts.**

`d1 delete <name>` resolves by **name**, not by uuid:

```js
const db = await getDatabaseByNameOrBinding(config, accountId, name);
await fetchResult(config, `/accounts/${accountId}/d1/database/${db.uuid}`, {method: 'DELETE'});
```

The migration keeps the name `ars-solartech-crm` in both accounts on purpose —
the uuid is what identifies a database, the name is only a label. That makes
`d1 delete ars-solartech-crm` a command whose target depends entirely on which
account won the precedence contest above.

For anything irreversible, delete by **uuid**, in a URL that also names the
account, after reading the response twice.

**3. Two live Workers sending mail.** `runDigest()` dedupes with `mail_log`,
which lives **inside the database**. Two Workers on two databases each keep their
own log, so each decides its own briefing is due — and the people who get one
mail a day get two. That is the exact bug the app was built to avoid.

So the old Worker is stopped **at the moment the new one starts taking real use**,
not hours later. Step 4 handles this.

---

## Step 1 — Prove the new account is reachable, then copy its ID

Two things have to be true before any data moves: the account exists, and the
identity running `wrangler` is a member of it. Both are checked here, because a
wrong or incomplete account ID fails later in a confusing way:

```
Could not route to /client/v4/accounts/<id>/d1/database,
perhaps your object identifier is invalid? [code: 7003]
```

That message means one of two things, and it does not say which: the ID has a
typo, or that identity is not a member of the account the ID belongs to.

### 1a. Copy the ID properly, not by reading a screenshot

An account ID is **exactly 32 lowercase hex characters**. Read off an image, one
character goes missing and the result is an ID that looks plausible and routes
nowhere. Copy it from the dashboard's copy control, or from the command output —
never retyped by hand, never from a screenshot.

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler whoami
```

Use the `--json` form when in doubt, and read the id you actually copied:

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler whoami --json
```

Check the length before believing it:

```bash
echo -n "$ARS" | wc -c
#    32
```

### 1b. `wrangler whoami` does not list every account

It lists **the accounts this login is a member of**. An account that exists but
was never shared with this login will not appear at all — not because it is
missing, but because this identity cannot see it.

So an account absent from `wrangler whoami` is a **membership question**, not a
typo question. Fix it in the dashboard, as the owner of the new account:

```
dash.cloudflare.com → ARS account → Manage Account → Members → Invite members
→ the email this machine's wrangler is logged in as → Administrator
```

Then, on this machine:

```bash
npx wrangler logout
npx wrangler login
npx wrangler whoami
#    the ARS account must appear, by name
```

Confirm the name **and** the id, not one of them:

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler whoami
#    Account Name: ARS Solartech      ← the name you expect
#    (no error)                       ← the id is one this login can reach
```

An error here means Step 1b is not finished. Do not go on to Step 2 with an
account you cannot reach: nothing in Step 3 works, and Step 4 would deploy into
whatever account happened to be reachable instead.

### 1c. Do not "normalise" a suspicious id

If the id is 31 characters or 33, it is wrong. Do not pad it, do not drop a
character, do not re-register the account, and do not pick a different account
because it happens to be reachable. Go back to the dashboard and copy it again.

Two accounts with half the pieces in each is the hardest state to recover from.

---

## Step 2 — Take the data out (read-only, old account)

The only step that must run in the KTM account. Nothing here writes.

```bash
export KTM="<the KTM Account ID>"
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 list
```

`d1 list` must show `ars-solartech-crm`. If it does not, `$KTM` is the wrong id —
fix that before going on.

Export. Note the argument is the **database name**, not the binding:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 export ars-solartech-crm \
  --remote --output ars-crm-$(date +%Y%m%d).sql
```

Prove the file is complete — a truncated export that looks fine is the failure
this whole page exists to avoid:

```bash
ls -l ars-crm-*.sql
grep -c "INSERT INTO" ars-crm-*.sql
```

- the file is **tens of KB**, not zero and not a few hundred bytes
- `INSERT INTO` appears many times — that is the data

Now record the counts, to compare on the other side:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 execute DB --remote --command \
  "SELECT (SELECT COUNT(*) FROM users)        AS users,
          (SELECT COUNT(*) FROM orders)       AS orders,
          (SELECT COUNT(*) FROM order_stages) AS stages,
          (SELECT COUNT(*) FROM events)       AS events,
          (SELECT COUNT(*) FROM attachments)  AS files"
```

Write the five numbers down, and keep the `.sql` file somewhere real — not a
downloads folder that gets cleared. Until Step 5 passes, it is the only copy of
the business data outside Cloudflare — and the only recovery path if a delete in
Step 7 ever resolves to the wrong account. Copy it somewhere that is not a
downloads folder.

### Take the full secret inventory, now — the old Worker is about to be deleted

Secrets are **not** in the export and **not** account-wide. Step 4 deletes the
old Worker, and with it the old secrets. If the values are not written down
before that, they are gone, and a Resend API key can only be replaced by logging
into Resend and making a new one.

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler secret list ars-solartech-crm
```

That prints **names only**, never values — Cloudflare does not return a secret's
value, not even to the account owner. So for each name it prints, ask the owner
for the value, or fetch it from the service that issued it (Resend → API Keys →
create a new one). Store them somewhere safe, not in chat.

The list may contain more than mail credentials. Anything in it is part of the
application and has to be set again in the new account, because deleting the
Worker deletes all of it:

| Name | What stops working without it |
|---|---|
| `RESEND_API_KEY` | the morning briefing and alert mail — fails loudly, with a recorded `failed` row |
| `NOTIFY_FROM`, `REPLY_TO` | who the mail appears from, and where a reply goes |
| `OPENAI_API_KEY` | the floating assistant — `POST /api/ai/chat` returns `ai_not_configured` |
| `AI_BASE_URL`, `AI_MODEL` | optional; without them the assistant uses `https://api.openai.com/v1` and `gpt-4o-mini` |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_URL` | WhatsApp alerts — the app reports the channel as unavailable instead of failing |
| `RESEND_URL` | optional override; the public Resend API is used without it |

None of these break the app when missing. Each one disables exactly one feature,
and the app reports it — `aiConfigured: !!OPENAI_API_KEY` in the bootstrap
payload is what turns the assistant's entry point off. That is a working app with
one feature switched off, not a broken deployment.

**So copy the whole list, not the three mail names.** Getting the values back
means going to whoever issued them:

- OpenAI key → `platform.openai.com` → API keys → create a replacement
- Resend key → `resend.com` → API keys → create a replacement
- the rest are configuration, not credentials — the owner knows the values, or can
  read them from the old deployment before Step 4b if they still have access to
  whoever set it up

If the list came back **empty**, mail and the assistant were never switched on.
That is the expected state today: no domain is verified in Resend. An empty list
means the migration cannot lose a credential, because there is none.

### One setting travels in the database, and it matters

`settings.notify.digest` — the morning briefing on/off switch — is a row in the
same database. So whatever the old app had, the new app will have. If the
briefing was **on**, the new Worker starts sending on its own first cron tick
after deploy.

That is not a reason to change anything here; it is the reason Step 4b deletes the
old Worker in the same session. If a completely quiet window is wanted, turn the
briefing **off in the old app** before the export, and switch it back on in the
new app after Step 5.

---

## Step 3 — Create the database in the new account, and import

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler d1 create ars-solartech-crm
```

It prints a `database_id`. Put it in `wrangler.jsonc`:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "ars-solartech-crm",
    "database_id": "<the new id from that command>"
  }
]
```

The name stays the same on purpose; the id is what identifies it, and the old one
lives in a different account where it cannot collide.

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler d1 execute DB --remote \
  --file=./ars-crm-YYYYMMDD.sql
```

`ERROR` lines about objects that already exist are **normal and harmless** — a
few `CREATE TABLE` / `CREATE INDEX` land on tables that are already there. What
must **not** appear is an error on an `INSERT`.

The check that decides whether this worked — same five numbers as Step 2:

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler d1 execute DB --remote --command \
  "SELECT (SELECT COUNT(*) FROM users)        AS users,
          (SELECT COUNT(*) FROM orders)       AS orders,
          (SELECT COUNT(*) FROM order_stages) AS stages,
          (SELECT COUNT(*) FROM events)       AS events,
          (SELECT COUNT(*) FROM attachments)  AS files"
```

**If any number is lower, stop here.** Deploying on a partial import makes the
missing rows much harder to find later — the app looks fine and simply lacks
history.

Drop the old sessions: they are signed against the old hostname and cannot work
on the new one, so keeping them only invites a confusing half-login.

```bash
CLOUDFLARE_ACCOUNT_ID="$ARS" npx wrangler d1 execute DB --remote \
  --command "DELETE FROM sessions"
```

Everyone signs in once more on the new address. Expected, not a fault.

---

## Step 4 — Deploy, set the secrets, then stop the old Worker

### 4a. Deploy

```bash
export CLOUDFLARE_ACCOUNT_ID="$ARS"
npm ci
npm run build
npx wrangler deploy
```

The Durable Object migration (`v1`) applies on its own. If it asks, accept —
`new_sqlite_classes` is the only kind the free plan allows.

Secrets do not travel with a deployment and are not account-wide. Set the ones
written down in Step 2:

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put NOTIFY_FROM
npx wrangler secret put REPLY_TO
```

`REPLY_TO` is not optional — without it a reply to a briefing goes nowhere.

**Set every name that Step 2 listed**, not only the mail ones. The assistant is
switched off by a missing `OPENAI_API_KEY` just as quietly as mail is by a
missing `RESEND_API_KEY`, and the symptom — a feature that is simply gone — is
easier to miss than an error.

```bash
# only for names the old account listed
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put AI_BASE_URL      # optional
npx wrangler secret put AI_MODEL         # optional
npx wrangler secret put WHATSAPP_TOKEN   # only if WhatsApp was in use
npx wrangler secret put WHATSAPP_PHONE_ID
```

If Step 2 found no secrets, set none now. Mail stays off, the assistant stays off,
the app works, and the only consequence is two dormant features — which is
exactly today's state. Adding a `NOTIFY_FROM` with no key behind it does nothing
except invite a failed send later.

Do not invent a `NOTIFY_FROM`. It must be an address on a domain that is
**verified in Resend**, and no domain is verified yet. Leave it unset until that
is decided (`DEPLOY.md`, Step 2).

**Verify, all three:**

```bash
curl -s  https://ars-solartech-crm.$ARS_SUBDOMAIN.workers.dev/healthz
#    {"ok":true,"db":"ready","at":"…"}

curl -sI https://ars-solartech-crm.$ARS_SUBDOMAIN.workers.dev/ | grep -i x-robots-tag
#    X-Robots-Tag: noindex, nofollow, noarchive

curl -s  https://ars-solartech-crm.$ARS_SUBDOMAIN.workers.dev/live
#    {"error":"signin_required"}
```

`$ARS_SUBDOMAIN` is what the deploy just printed. It is almost certainly **not**
`ktmenergyexperts` — that workers.dev name belonged to the old account and does
not move.

### 4b. Stop the old Worker — same session, not later

```bash
unset CLOUDFLARE_ACCOUNT_ID
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler delete ars-solartech-crm
```

That removes the old Worker, its cron and its Durable Object storage. The old D1
database is **not** deleted yet — Step 5 keeps it until a human has signed in.

Do it now, not tonight. From 4a onwards there are two Workers that both think a
briefing is theirs to send.

Confirm it is really gone rather than assuming:

```bash
curl -sI https://ars-solartech-crm.ktmenergyexperts.workers.dev/ | head -1
#    404 or 522 — not 200
```

Still 200 means something is still deployed. Stop and find out what.

---

## Step 5 — A human signs in, then the old data goes

Sign in to the new address in a browser. **The owner does this, not an agent** —
the password stays out of chat.

The order `ARS-2627-001` must be there with its stages, notes and history. **That
is the real proof the data arrived** — row counts alone do not prove the app can
read it back.

Only after that:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 list
```

Read the name it prints before confirming anything:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 delete ars-solartech-crm
```

### Before deleting the old database — where did the Worker really write?

The browser showing the new order proves the **new** Worker is reading the new
database. It does not prove that it is the only thing that was ever written to.
A deploy can succeed while its D1 binding still resolves to the old database, and
the app then looks perfect while adding rows somewhere else.

The new Worker's own database shows it in seconds. Find the id of the database the
**deployed** Worker actually uses:

```
dash.cloudflare.com → ARS account → Workers & Pages → ars-solartech-crm
→ Settings → Bindings (or "D1 Databases") → the database_id shown there
```

It must be the **migrated** database — the uuid Step 3 created, which is also the
`database_id` committed in `wrangler.jsonc` after the migration. Do not match it
against a uuid written on this page: this page is reused for other migrations and
a stale uuid is worse than no uuid. Read the one you committed.

If it says anything else, **stop**: the Worker is writing to a database nobody is
looking at, and deleting the old one would destroy the only copy of those writes.

This check is not theoretical. A migration that followed an earlier version of
this page lost its newly created database to exactly this class of mistake — a
delete that resolved to a different account than the operator believed — and was
recovered only because the export from Step 2 still existed. Keep that file until
this page is finished, and until a human has signed in and seen real data.

Then read the old database one last time and compare its counts with Step 3. If a
number is **higher** than it was, something wrote there after the export:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 execute DB --remote --command \
  "SELECT (SELECT COUNT(*) FROM users)        AS users,
          (SELECT COUNT(*) FROM orders)       AS orders,
          (SELECT COUNT(*) FROM order_stages) AS stages,
          (SELECT COUNT(*) FROM events)       AS events,
          (SELECT COUNT(*) FROM attachments)  AS files"
```

Higher is not automatically a problem — but the extra rows exist only there, so
they must be carried over before the database is deleted. Stop and report the
numbers rather than deleting on top of a difference.

Then verify the old account is clean of this application:

```bash
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 list
CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler deployments list
```

Keep the `.sql` file anyway for a while. It costs nothing and it is a real backup.

---

## Step 6 — Pin the account, LAST  ✅ done

> **Already applied.** `wrangler.jsonc` pins
> `"account_id": "e01fba682066aaeeabbe41fc5a148466"`. Nothing to run here. Note
> that this means any *remaining* command touching another account cannot rely
> on `CLOUDFLARE_ACCOUNT_ID` — see Step 7.

**Do this only after every deletion on this page is finished.** Pinning earlier is
what makes the other steps lie to you — see the precedence list at the top of this
page. A pin turns `CLOUDFLARE_ACCOUNT_ID` into a no-op for this project, and the
rest of the page depends on it working.

When the old account holds nothing of this application any more, add next to
`"name"` in `wrangler.jsonc`:

```jsonc
"account_id": "<the ARS Account ID>"
```

and commit it together with the new `database_id`.

What the pin buys: a deploy from the wrong login **fails** instead of succeeding
quietly into the wrong account. That is exactly the hazard this page opened with.

What the pin costs, and why the order matters:

- `CLOUDFLARE_ACCOUNT_ID` no longer selects an account for this project. Anything
  that relied on it — including a cleanup command copied from an earlier step —
  will act on the pinned account instead.
- `wrangler whoami` will keep reporting the pinned account, so it can no longer be
  used to confirm which account a command will touch.

That trade is worth making **once the destructive work is over**, and only then.
For any future cross-account work, remove the pin first, or use the API with the
account id in the URL.

---

## Step 7 — Two deletions in the old account. Nothing else.

The instruction is narrow, so this step is narrow. In the KTM account, **exactly two
things are deleted**, both of them this CRM's:

1. the Worker `ars-solartech-crm` (already gone from Step 4b)
2. the D1 database `ars-solartech-crm` (already gone from Step 5)

**Everything else in that account stays.** Its zones, its DNS records, its
website, its mail, its other Workers, its other databases, its billing settings.
KTM Energy Experts uses that account for its own business and nothing of KTM's is
touched by this migration — not one record, not one zone, not one setting.

There is no "cleanup" in this step. If a page or a dashboard suggests something
else can be tidied, that something is **not** this CRM's and it is left alone.

### Delete by uuid over the API, not by name on the command line

> ### ⚠️ This is the one step where the pin is a hazard, not a guard
>
> Step 6 is **already done** in this repository, and the pin wins over
> `CLOUDFLARE_ACCOUNT_ID` silently. So every `wrangler` command below —
> including `CLOUDFLARE_ACCOUNT_ID="$KTM" npx wrangler d1 list` in the verify
> block — resolves to the **ARS** account, not the KTM one. It will look like it
> worked and it will have inspected the wrong account.
>
> There is therefore exactly **one safe way to do this deletion: the API, with
> the account id and the database uuid both in the URL.** Nothing from the
> working tree or the environment takes part in the request, so it cannot mean
> anything but what it says. The CLI forms below work only if the pin is removed
> first, and should not be used while it is in place.
>
> `d1 delete <name>` resolves the database by **name inside the resolved account**
> (see the top of this page). That name exists in both accounts. It must not be
> used for this deletion.

Two ways to be certain the command cannot pick the wrong one:

**Read first.** Both the id and the name come back in the response. If either is
not what was expected, stop — do not delete:

```bash
curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database/$OLD_UUID"
#    .result.name  must be ars-solartech-crm
#    .result.uuid  must be $OLD_UUID
#    .result.file_size should be non-zero
```

**Then delete, with the account and the uuid both in the URL.** Neither the
working tree, nor `wrangler.jsonc`, nor any exported variable takes part in this
call — the request can only mean one database:

```bash
curl -s -X DELETE -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database/$OLD_UUID"
```

Record `$OLD_UUID` from Step 2, and confirm it is the **old** one before running
either command. If Step 6 has not been done, the CLI form works too — but only
with the pin absent and `wrangler whoami` checked immediately before.

### Verify — this is the whole of Step 7

```bash
# wrangler cannot verify the old account while the pin is in place — the pin
# wins over CLOUDFLARE_ACCOUNT_ID, so these commands would inspect the ARS
# account and report success for the wrong reason. Ask the API instead, with
# the account id in the URL where nothing can override it.

curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database" \
  | grep -c 'ars-solartech-crm'
#    0 — and any other databases still listed in .result[].name

curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/workers/scripts" \
  | grep -c 'ars-solartech-crm'
#    0

curl -sI https://ars-solartech-crm.ktmenergyexperts.workers.dev/ | head -1
#    404 or 522 — not 200
```

Those three lines passing means the CRM is gone from the old account and exists
in only one place. That is the definition of done for this page. The account
itself is not emptied, and it should not be.

---

## What this page deliberately does not do

- **It does not touch any domain.** `arssolartech.com` is never touched, in either
  account — no record, no nameserver, no zone. The custom domain and the sending
  domain are a separate decision on a separate page (`DEPLOY.md`, Step 2).
- **It does not move Resend.** If Resend is its own account, the secrets in Step
  4a must come from whichever Resend account owns the verified sending domain, or
  from a new one. Neither `NOTIFY_FROM` nor `REPLY_TO` works against an
  unverified domain.
- **It does not delete the `.sql` file.** Keep it until the browser in Step 5
  shows the real order.
