# Session revocation on account changes

## Expected behaviour

When any of the following happens, every session for that user is immediately invalidated:

- Account disabled (`active = 0`)
- Role changed (demotion or any re-assignment)
- Password changed by an admin

An affected user who had an open tab is redirected to the login screen on their next API call (HTTP 401). There is no grace period.

## Implementation

`revokeSessionsFor(db, sub)` in `src/db.ts` runs `DELETE FROM sessions WHERE sub = ?`. It must be called on the three paths above inside `src/worker.ts`.

## How to verify

```bash
OWNER_EMAIL=owner@example.com OWNER_PASS=yourpassword \
  BASE=http://localhost:8787 \
  node scripts/smoke-session-revocation.mjs
```

All six checks should print PASS. If the "session rejected after account disabled", "session rejected after role demote" or "session rejected after admin password change" checks fail, the Worker is not calling `revokeSessionsFor` on that path.

## If a check fails

Search `src/worker.ts` for the route that handles that change and confirm it calls `await revokeSessionsFor(c.env.DB, targetSub)` before returning the success response. The function is already imported in `worker.ts`.
