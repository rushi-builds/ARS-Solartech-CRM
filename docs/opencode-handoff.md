# Handoff for OpenCode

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
> Every record this page asks for belongs to a **different** domain. If you are
> not certain which zone you are looking at, stop and ask.

> ### ⚠️ This page is historical - and partly superseded
>
> Written for an earlier deploy (`master` at `e4d6745`, Worker `055ae5e7`). That
> deploy is done. **Job 2 below, the TEST-001 cleanup, is already done** - do not
> run it again.
>
> **The live runbook is `DEPLOY.md`.** Where the two disagree, `DEPLOY.md` wins.
>
> In particular, this page names `arssolartech.in` as if it had been bought. It
> has **not** been. The domain is an open decision - read Step 2 of `DEPLOY.md`
> before touching any registrar or zone.

Two jobs, in the order that matters. Everything here runs against production.

---

## Job 1 - make email actually send

Full walkthrough: **`deploy-briefing.md`** in the repo root.

Where things stand:

- `master` is **`e4d6745`**
- the deployed version `055ae5e7` contains PR #12
- **it does not contain PR #13** (`e4d6745`) - that fixed two mails on one
  morning

So the sequence is: verify the domain → set the secrets → deploy → confirm the
cron → switch it on in Settings → prove it with Preview and Send now.

### Sender address

**`alerts@arssolartech.in`.** Once the domain is verified it is the only
address that will not bounce. `Reply-To` carries the human reply - not the
`From` address.

The sending domain is a **new** one, `arssolartech.in`, because
`arssolartech.com` is the live website and its DNS is not ours. The CRM itself
lives at `cloud.arssolartech.in`. People keep receiving mail at the address
already on their account - only the *sender* changes.

### Repro-check before you test

```bash
git log --oneline -1
# must say e4d6745 or newer. Anything older will send two mails on a
# morning that has a late step, and that is the bug #13 fixed.
```

### A local sending harness, if you want it before Resend is ready

`npm run smoke:mail-rules` and `npm run smoke:mail-day` run the real Worker
against a local provider that counts what arrives. They need no keys and send
nothing. That is how the rules were verified before this ever saw a real inbox.

---

## Job 2 - TEST-001 cleanup

The test customer and its order are still in production. Delete children first;
nothing cascades in D1 with foreign keys off.

### See what is there first

```bash
wrangler d1 execute DB --remote --command \
  "SELECT id, customer, status FROM orders ORDER BY id"
```

If the only order is a real one, **stop** - there is nothing to clean up.

### The cascade

Replace `'ARS-XXXX-XXX'` with the test order's id.

```bash
wrangler d1 execute DB --remote --command "
DELETE FROM order_stages   WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM dispatches     WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM notifications  WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM order_notes    WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM order_tags     WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM attachments    WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM alerts         WHERE order_id = 'ARS-XXXX-XXX';
DELETE FROM orders         WHERE id       = 'ARS-XXXX-XXX';
"
```

That list is `deleteOrder()` in `src/db.ts`, so it is the app's own idea of a
complete delete - not a guess.

Then the customer, and any attachment filed against the customer rather than
the order:

```bash
wrangler d1 execute DB --remote --command "
DELETE FROM attachments WHERE customer_id IN
  (SELECT id FROM customers WHERE name = 'Test Customer');
DELETE FROM customers   WHERE name = 'Test Customer';
"
```

**Never** run a bare `DELETE FROM orders`. D1 runs with foreign keys off, so it
leaves orphaned stages and dispatches behind, and the analytics quietly count
them.

### Verify, and reply with these four numbers

```bash
wrangler d1 execute DB --remote --command \
  "SELECT (SELECT COUNT(*) FROM orders)      AS orders,
          (SELECT COUNT(*) FROM order_stages) AS stages,
          (SELECT COUNT(*) FROM dispatches)   AS dispatches,
          (SELECT COUNT(*) FROM customers WHERE name='Test Customer') AS test_customers"
```

- `orders` - should be 1
- `stages` - no row may point at a missing order:
  `SELECT COUNT(*) FROM order_stages WHERE order_id NOT IN (SELECT id FROM orders)`
- `dispatches` - same orphan check
- `test_customers` - must be **0**

---

## One thing to be careful about

`settings` is a single JSON row. Do not hand-edit it to turn the briefing on -
use **Settings → Morning briefing** in the app. A hand-written value that misses
a field silently falls back to a default, which is how a 06:15 briefing becomes
a 09:00 one and looks like a bug for a week.

If you do need to inspect it:

```bash
wrangler d1 execute DB --remote --command "SELECT json FROM settings WHERE id = 1"
```
