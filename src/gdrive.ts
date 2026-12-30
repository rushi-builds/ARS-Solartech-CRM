/**
 * The private file archive: a Google Apps Script bridge in front of a Drive
 * account this shop owns.
 *
 * Why it exists: D1 is a database, not a file server. A drawing set is 2-10 MB,
 * a D1 row holds about 2 MB, and the workspace only gets 5 GB in total - so
 * every megabyte of PDF parked in D1 is a megabyte not available to orders,
 * stages and the audit trail. The bytes live in Drive from now on; D1 keeps a
 * name, a size, a mime type and a Drive file id, which is a few hundred bytes.
 *
 * The bridge is an Apps Script Web App deployed "execute as me, anyone with the
 * link" - the link is public, the secret is the lock, so `GDRIVE_BRIDGE_SECRET`
 * must be long and random, and it lives in the Worker's secrets, never in the
 * repository or in the page.
 *
 * Protocol (JSON over POST, `text/plain` so nothing needs a preflight):
 *
 *   upload   { secret, folder, fileName, mimeType, base64 }
 *            → { ok: true, fileId } | { ok: false, error }
 *   read     { secret, action: 'read', fileId }
 *            → { ok: true, base64, mimeType?, name? } | { ok: false, error }
 *
 * There is deliberately no delete call: a file removed from the CRM is removed
 * from the CRM, and stays in the archive. Drive is the tamper-proof copy, so the
 * bridge is never asked to trash anything.
 *
 * Two details that cost an afternoon if they are missed:
 *
 *  - Apps Script answers `/exec` with a 302 to `script.googleusercontent.com`.
 *    `redirect: 'follow'` is explicit here because a bridge "call" that only
 *    ever came back as an empty HTML page was the first version of this.
 *  - Apps Script fails with HTML, not JSON: over quota, wrong deployment,
 *    permission changed. Every response is parsed defensively, and a page that
 *    is not JSON is an error, not an upload.
 */

export interface DriveEnv {
  GDRIVE_WEBHOOK_URL?: string;
  GDRIVE_BRIDGE_SECRET?: string;
}

export type DriveFailure = {
  ok: false;
  /** `unreachable` = the bridge did not answer; `refused` = it said no. */
  reason: 'not_configured' | 'unreachable' | 'refused' | 'bad_response';
  message: string;
};

export type DriveOk<T> = { ok: true } & T;

const UPLOAD_TIMEOUT = 60_000;
const READ_TIMEOUT = 45_000;

/** Shortest bridge secret accepted. A short secret on a public URL is a guessable lock. */
export const MIN_BRIDGE_SECRET = 24;

/**
 * The bridge URL must be https. The one exception is a loopback address
 * (127.0.0.1, localhost, ::1), which only exists on a developer machine or in
 * the smoke tests' stand-in bridge: a deployed Worker cannot reach a loopback
 * address at all, so the exception cannot weaken production.
 */
export function bridgeUrlAcceptable(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:') return true;
    if (u.protocol !== 'http:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

/**
 * True only for a *securely* configured bridge: an https (or loopback) bridge
 * and a secret long enough to be a lock rather than a guess. Anything else is
 * treated as "no archive", which is the honest answer - and the upload path
 * then keeps the file locally instead of sending it to a lock anybody can open.
 */
export function driveConfigured(env: DriveEnv | undefined): boolean {
  const url = String(env?.GDRIVE_WEBHOOK_URL || '').trim();
  const secret = String(env?.GDRIVE_BRIDGE_SECRET || '').trim();
  return bridgeUrlAcceptable(url) && secret.length >= MIN_BRIDGE_SECRET;
}

/** base64 of a byte array, in slices: `String.fromCharCode(...10MB)` overflows. */
export function base64Of(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function bytesOf(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function bridge<T>(env: DriveEnv, payload: Record<string, unknown>, timeout: number): Promise<DriveOk<T> | DriveFailure> {
  if (!driveConfigured(env)) {
    return { ok: false, reason: 'not_configured', message: 'No file archive is configured' };
  }
  const url = String(env.GDRIVE_WEBHOOK_URL).trim();
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      // `text/plain` keeps this a simple request: Apps Script reads the body from
      // `e.postData.contents` either way, and a JSON content type can turn the
      // call into a preflighted one.
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: String(env.GDRIVE_BRIDGE_SECRET || ''), ...payload }),
      // /exec redirects to script.googleusercontent.com; without this the caller
      // gets the redirect's empty body and concludes the bridge is down.
      redirect: 'follow',
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    const timedOut = e instanceof Error && /abort|timeout/i.test(e.name + e.message);
    return {
      ok: false,
      reason: 'unreachable',
      message: timedOut ? 'The file archive took too long to answer' : 'The file archive could not be reached',
    };
  }
  const text = await res.text().catch(() => '');
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Apps Script's own error page (quota, bad deployment) arrives as HTML.
    return {
      ok: false,
      reason: 'bad_response',
      message: `The file archive answered ${res.status} with a page that is not JSON`,
    };
  }
  // A 500 from the bridge is a refusal even when it answers with JSON: reading
  // the body alone would let an error page that happens to say `ok:true` through.
  if (!res.ok || !body || body.ok !== true) {
    return { ok: false, reason: 'refused', message: String(body?.error || 'The file archive refused that request') };
  }
  return { ok: true, ...(body as T) };
}

/**
 * Send one file to the archive. `folder` is a path like `Orders/ARS-2627-001`,
 * created by the bridge if it is missing.
 */
export async function driveUpload(
  env: DriveEnv,
  file: { base64: string; fileName: string; mimeType: string; folder: string; dedupeScope?: string; dedupeFingerprint?: string },
): Promise<DriveOk<{ fileId: string }> | DriveFailure> {
  const out = await bridge<{ fileId?: string }>(env, {
    folder: file.folder,
    fileName: file.fileName,
    mimeType: file.mimeType,
    base64: file.base64,
    ...(file.dedupeScope ? { dedupeScope: file.dedupeScope } : {}),
    ...(file.dedupeFingerprint ? { dedupeFingerprint: file.dedupeFingerprint } : {}),
  }, UPLOAD_TIMEOUT);
  if (!out.ok) return out as DriveFailure;
  // Older bridges treat a slash-delimited path as one flat folder and silently
  // ignore deduplication. Never claim the new archive is working with one.
  if (file.dedupeScope && ((out as any).archiveVersion !== 3 || (out as any).folder !== file.folder)) {
    return { ok: false, reason: 'bad_response', message: 'The file archive bridge needs its nested-folder update' };
  }
  const fileId = String((out as any).fileId || '');
  if (!fileId) {
    return { ok: false, reason: 'bad_response', message: 'The file archive did not return a file id' };
  }
  return { ok: true, fileId };
}

/** Fetch one file back out of the archive, base64-encoded. */
export async function driveRead(
  env: DriveEnv,
  fileId: string,
): Promise<DriveOk<{ base64: string; mimeType: string | null; name: string | null }> | DriveFailure> {
  const out = await bridge<{ base64?: string; mimeType?: string; name?: string }>(env, {
    action: 'read',
    fileId,
  }, READ_TIMEOUT);
  if (!out.ok) return out as DriveFailure;
  const b64 = String((out as any).base64 || '');
  if (!b64) return { ok: false, reason: 'bad_response', message: 'The file archive returned an empty file' };
  return {
    ok: true,
    base64: b64,
    mimeType: (out as any).mimeType ? String((out as any).mimeType) : null,
    name: (out as any).name ? String((out as any).name) : null,
  };
}
