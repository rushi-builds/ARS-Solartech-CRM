# First-owner setup protection

`POST /api/auth/setup` creates the first account with full `owner` control whenever the users table is empty. The hostname is public, so on a fresh deployment whoever reaches that route first can claim the CRM.

## Behaviour

| `BOOTSTRAP_TOKEN` | Result |
|---|---|
| Unset | Exactly the current behaviour; existing deploys and smoke tests keep working. |
| Set | Setup requires a matching `token` in the JSON body. Wrong/missing token returns 403. |

The comparison is constant-time. Attempts are written to `bootstrap_attempts`, because before the first user exists there is no normal audit identity.

## Fresh-deploy procedure

```bash
openssl rand -hex 24
wrangler secret put BOOTSTRAP_TOKEN
# deploy, then create the owner with { ..., "token": "the generated value" }
wrangler secret delete BOOTSTRAP_TOKEN
```

The production database already has users, so its setup route is already closed and this changes nothing there.

## Test

```bash
npm run build
npm run smoke:login-gate
npm run smoke:welcome
bash scripts/all-smokes.sh
```

## Merge order

This PR is stacked on `security/login-throttle-d1`. Merge the login-throttle PR first, then change this PR's base to `master` and merge it. It only adds `src/bootstrap.ts`, updates the shared `src/entry.ts`, and adds this document.
