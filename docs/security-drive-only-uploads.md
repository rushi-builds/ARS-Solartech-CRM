# Drive-only attachment upload guard

## Behaviour

New `POST /api/attachments` requests are accepted only when both `GDRIVE_WEBHOOK_URL` and `GDRIVE_BRIDGE_SECRET` are configured and the bridge URL is HTTPS.

If Drive is not configured, the Worker returns HTTP 503 before parsing the multipart body or writing to D1. The existing application then handles configured uploads normally. Existing attachment reads and deletes are unchanged, including legacy files that were stored in D1 or R2 before this guard.

## Required deployment settings

Set both values as Worker secrets:

```bash
npx wrangler secret put GDRIVE_WEBHOOK_URL
npx wrangler secret put GDRIVE_BRIDGE_SECRET
```

Deploy the hardened Apps Script bridge from PR #252 before enabling this change.

## Checks

```bash
node scripts/check-drive-only-guard.mjs
npm run build
npm run smoke:gdrive
npm run smoke:attachments
```

Also verify manually:

1. Remove one Drive secret in staging. A new upload must return HTTP 503 and create no attachment row or chunk.
2. Restore the secret. Upload a PDF and confirm `drive_file_id` is present.
3. Confirm `attachment_chunks` remains unchanged.
4. Download one legacy locally stored attachment and one Drive attachment.

## Rollback

Change `build.mjs` back to `entryPoints: ['src/worker.ts']` and redeploy. No schema change or data migration is involved.
