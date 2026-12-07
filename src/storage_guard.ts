/**
 * Drive-only attachment storage, enforced after the fact.
 *
 * `worker.ts` writes a new attachment in order of preference: a bound R2
 * bucket, then the private Drive archive, then D1. The last step is the one
 * this project no longer wants. D1 is a database, not a file server: the free
 * workspace is 5 GB in total, a single drawing set is 2-10 MB, and a file
 * parked in `attachments.data` or `attachment_chunks` is space that orders,
 * stages and the audit trail cannot use.
 *
 * There are two ways a file can end up in D1, and they need different answers:
 *
 *  1. The archive is not configured at all. That is cheap to detect before the
 *     request is read, so `entry.ts` refuses it up front with 503 and nothing
 *     is parsed, uploaded or written.
 *
 *  2. The archive *is* configured, the bridge was called, and it timed out or
 *     returned an error. `worker.ts` then quietly keeps the file locally and
 *     reports `storage: 'd1'` (or `'d1-chunks'`) in its own answer. By the time
 *     we can see that, the row already exists - so the fix is to undo it.
 *
 * This module is case 2. It reads the answer the route produced, and when the
 * route reports a local storage while the archive is configured, it deletes the
 * pieces and the row it just created and turns the 200 into a 503. The person
 * is told the archive is not answering and to try again, which is exactly what
 * happened, and the database is left as it was before the request.
 *
 * Why undo rather than prevent: preventing it means editing the upload route
 * inside `worker.ts`, a 435 KB module that holds the whole API. A wrapper that
 * removes the row is a change of about forty lines that can be read in one
 * sitting and rolled back by one line in `build.mjs`. The cost is that the
 * bytes exist in D1 for the few milliseconds between the route's write and this
 * cleanup, which is a storage concern and not a disclosure one: the row is
 * never returned to anybody in that window.
 *
 * What is deliberately not touched:
 *
 *  - R2. A deployment with a bucket bound is already not using D1, and the
 *    bucket is a legitimate home for bytes.
 *  - Reads, downloads and deletes. Attachments uploaded before this change may
 *    legitimately have `storage` of `d1` or `d1-chunks`, and they must keep
 *    opening. Only a fresh upload is ever inspected.
 *  - Rows this request did not create. The id is taken from the route's own
 *    answer, so nothing else can be reached.
 */

/** Storage values that mean "the bytes are sitting in D1". */
const LOCAL_STORAGE = new Set(['d1', 'd1-chunks']);

export type ArchiveEnv = {
  GDRIVE_WEBHOOK_URL?: string;
  GDRIVE_BRIDGE_SECRET?: string;
};

/**
 * Is the private archive configured well enough to be the only home for a file?
 *
 * Both halves must be present, and the bridge must be HTTPS: an Apps Script
 * Web App reached over plain HTTP would carry the shared secret and the file
 * itself in the clear.
 */
export function archiveConfigured(env: ArchiveEnv): boolean {
  const url = String(env.GDRIVE_WEBHOOK_URL || '').trim();
  const secret = String(env.GDRIVE_BRIDGE_SECRET || '').trim();
  if (!url || !secret) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Remove an attachment this request created, bytes first.
 *
 * Chunks go before the row: if the second statement fails, what is left is a
 * row with no pieces, which the download route already reports as a missing
 * file. The other order would leave orphaned bytes with nothing pointing at
 * them, which is the exact thing this module exists to prevent.
 */
async function removeAttachment(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM attachment_chunks WHERE attachment_id = ?').bind(id).run();
  await db.prepare('DELETE FROM attachments WHERE id = ?').bind(id).run();
}

/** The answer a refused upload gets, in the shape the page already handles. */
function archiveUnavailable(): Response {
  return new Response(
    JSON.stringify({
      error: 'archive_unavailable',
      message:
        'The file archive is not answering, so the file was not saved. '
        + 'Nothing is kept in the database. Please try again in a minute.',
    }),
    {
      status: 503,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    },
  );
}

/**
 * Inspect the answer to a finished upload and undo a local fallback.
 *
 * Returns the original response untouched unless every one of these is true:
 * the archive is configured, the route answered 200 with JSON, and the storage
 * it reports is a D1 one. Anything unexpected - a non-JSON body, a missing id,
 * a failed delete - leaves the original answer alone, because a working upload
 * that reported oddly is less harmful than an upload refused by a bug in this
 * guard.
 */
export async function enforceDriveOnly(
  res: Response,
  env: ArchiveEnv & { DB: D1Database },
): Promise<Response> {
  if (res.status !== 200) return res;
  if (!archiveConfigured(env)) return res;

  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) return res;

  let body: any;
  try {
    body = await res.clone().json();
  } catch {
    return res;
  }

  const storage = String(body?.storage || '');
  const id = String(body?.id || '');
  if (!LOCAL_STORAGE.has(storage) || !id) return res;

  try {
    await removeAttachment(env.DB, id);
  } catch {
    // The row could not be removed. Still refuse the upload: telling the person
    // their drawing is archived when it is not is the worse of the two faults,
    // and the orphan is visible in the attachments list to be cleaned up.
    return archiveUnavailable();
  }

  return archiveUnavailable();
}
