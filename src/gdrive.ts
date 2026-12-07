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
// 25 MiB of file data is about 33.4 MiB after base64, plus a small JSON shell.
// Stop before the Worker's 128 MiB memory cap can become the archive's limit.
const MAX_BRIDGE_RESPONSE_CHARS = 36 * 1024 * 1024;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;

/** True when both halves of the bridge are configured. */
export function driveConfigured(env: DriveEnv | undefined): boolean {
  return Boolean(String(env?.GDRIVE_WEBHOOK_URL || '').trim() && String(env?.GDRIVE_BRIDGE_SECRET || '').trim());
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
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_BRIDGE_RESPONSE_CHARS) {
    return { ok: false, reason: 'bad_response', message: 'The file archive returned too much data' };
  }
  const text = await res.text().catch(() => '');
  if (text.length > MAX_BRIDGE_RESPONSE_CHARS) {
    return { ok: false, reason: 'bad_response', message: 'The file archive returned too much data' };
  }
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
  if (!body || body.ok !== true) {
    // The script returns generic errors on purpose. Do not echo arbitrary text
    // from a compromised bridge into the UI or logs.
    const known = new Set(['not allowed', 'bad request', 'no file', 'file too large', 'archive error']);
    const raw = String(body?.error || '');
    return { ok: false, reason: 'refused', message: known.has(raw) ? raw : 'The file archive refused that request' };
  }
  return { ok: true, ...(body as T) };
}

/**
 * Send one file to the archive. `folder` is a path like `Orders/ARS-2627-001`,
 * created by the bridge if it is missing.
 */
export async function driveUpload(
  env: DriveEnv,
  file: { base64: string; fileName: string; mimeType: string; folder: string },
): Promise<DriveOk<{ fileId: string }> | DriveFailure> {
  const out = await bridge<{ fileId?: string }>(env, {
    folder: file.folder,
    fileName: file.fileName,
    mimeType: file.mimeType,
    base64: file.base64,
  }, UPLOAD_TIMEOUT);
  if (!out.ok) return out;
  const fileId = String((out as any).fileId || '');
  if (!DRIVE_ID.test(fileId)) {
    return { ok: false, reason: 'bad_response', message: 'The file archive did not return a valid file id' };
  }
  return { ok: true, fileId };
}

/** Fetch one file back out of the archive, base64-encoded. */
export async function driveRead(
  env: DriveEnv,
  fileId: string,
): Promise<DriveOk<{ base64: string; mimeType: string | null; name: string | null }> | DriveFailure> {
  if (!DRIVE_ID.test(String(fileId || ''))) {
    return { ok: false, reason: 'refused', message: 'The file archive refused that request' };
  }
  const out = await bridge<{ base64?: string; mimeType?: string; name?: string }>(env, {
    action: 'read',
    fileId,
  }, READ_TIMEOUT);
  if (!out.ok) return out;
  const b64 = String((out as any).base64 || '');
  if (!b64) return { ok: false, reason: 'bad_response', message: 'The file archive returned an empty file' };
  if (b64.length > MAX_BRIDGE_RESPONSE_CHARS) {
    return { ok: false, reason: 'bad_response', message: 'The file archive returned too much data' };
  }
  return {
    ok: true,
    base64: b64,
    mimeType: (out as any).mimeType ? String((out as any).mimeType).slice(0, 120) : null,
    name: (out as any).name ? String((out as any).name).replace(/[\\/\r\n\t]/g, '_').slice(0, 180) : null,
  };
}
