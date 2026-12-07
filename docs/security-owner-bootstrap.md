# First-owner setup protection

## The problem

`POST /api/auth/setup` creates the first account with the `owner` role, which is full control over the CRM. It is open whenever the `users` table is empty.

That is correct behaviour (someone has to be first), but on a fresh deploy there is a window between the Worker going live and you creating your account. The hostname is not secret: it is in DNS and in public certificate transparency logs. Anyone who reaches the URL inside that window becomes the owner of the system.

## What this PR changes

An optional `BOOTSTRAP_TOKEN` secret. When it is set, the setup request must carry a matching `token` field. When it is not set, behaviour is identical to today.

| `BOOTSTRAP_TOKEN` | Behaviour |
|---|---|
| Not set | Exactly as now. Existing deployments and smoke tests are unaffected. |
| Set | Setup refused with 403 unless the request carries the matching token. |

The comparison is constant-time, so response timing does not reveal how much of the token a guess got right. Every attempt is written to a `bootstrap_attempts` table, because at that moment there is no user to attribute a normal audit event to.

## Using it on the next fresh deploy

```bash
# 1. Generate a token
openssl rand -hex 24

# 2. Set it before the first deploy
wrangler secret put BOOTSTRAP_TOKEN

# 3. Create the owner account with it
curl -X POST https://cloud.arssolartech.co.in/api/auth/setup \
  -H 'content-type: application/json' \
  -H 'origin: https://cloud.arssolartech.co.in' \
  -d '{"email":"you@arssolartech.co.in","password":"<strong password>","name":"Your Name","token":"<the token>"}'

# 4. After the owner exists, the door is closed anyway. Remove the token:
wrangler secret delete BOOTSTRAP_TOKEN
```

## The current production database

An owner already exists there, so `/api/auth/setup` is already closed and this changes nothing today. It matters for any future fresh deployment, a staging copy, or a restore into an empty database.

## Check the existing deployment now

```bash
curl -s https://cloud.arssolartech.co.in/api/auth/state
```

Expect `{"needsSetup":false}`. If it ever answers `true` on the live site, the user table is empty and anyone can claim ownership: set a token and create the owner immediately.

## Test before merging

```bash
npm run build
npm run smoke:login-gate
npm run smoke:welcome
bash scripts/all-smokes.sh
```

## Roll back

Delete the secret with `wrangler secret delete BOOTSTRAP_TOKEN`, or in `build.mjs` point `entryPoints` back at `src/worker.ts`.
