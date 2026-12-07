# Drive bridge hardening

## The problem

The Apps Script Web App is deployed "anyone with the link". The URL is effectively public, so `GDRIVE_BRIDGE_SECRET` is the only thing protecting the shop's complete drawing archive.

Three real gaps on the script side:

1. **Secret compared with `===`.** String comparison returns on the first wrong character, so response timing leaks how much of a guess was correct.
2. **`read` accepted any file id.** It returned any file the owning Google account can see, including personal files outside the CRM folder. Anyone with the secret plus a file id could read them.
3. **No size ceiling.** One request could ask for a 2 GB file and exhaust the Worker's 128 MB memory limit.

## What this PR changes

| File | Change |
|---|---|
| `docs/gdrive-bridge.gs` (new) | Hardened reference Apps Script: constant-time secret check, `ROOT_FOLDER` enforcement on every read, size caps, generic error messages, rotation support via `SECRET_OLD` |
| `src/gdrive.ts` | File id format validated before the call; response size capped; failure messages no longer echo the archive's raw text |
| `docs/security-drive-bridge.md` | This document |

Exported function signatures in `src/gdrive.ts` are unchanged, so no caller needs editing.

## Deploying the script side

1. Open the Apps Script project, paste `docs/gdrive-bridge.gs` over the existing code.
2. Project Settings > Script properties:
   - `SECRET` = the current value of `GDRIVE_BRIDGE_SECRET`
   - `ROOT_FOLDER` = the Drive folder id the CRM uploads into (from the folder URL)
3. Deploy > Manage deployments > edit the existing deployment > Deploy. Keep the same deployment so the URL does not change.
4. Upload a test file and open an existing one to confirm both paths still work.

**`ROOT_FOLDER` must be set.** Without it `read` returns "not allowed" for everything, and attachments stop opening.

## Rotating the secret without downtime

```
1. Script properties: SECRET_OLD = <current secret>
2. Script properties: SECRET     = <new secret>
3. wrangler secret put GDRIVE_BRIDGE_SECRET   (enter the new secret)
4. Confirm an upload and a download both work
5. Script properties: delete SECRET_OLD
```

Rotate now if the secret has ever been pasted into a chat, a screenshot, a log, or committed.

## Test before merging

```bash
npm run build
npm run smoke:gdrive
npm run smoke:attachments
npm run smoke:upload-scan
```

## Roll back

Restore the previous Apps Script code and redeploy. The `src/gdrive.ts` changes are validation only and are safe to leave in place.
