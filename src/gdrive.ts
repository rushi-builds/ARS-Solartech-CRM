/**
 * Private file archive client. File bytes live in Google Drive; D1 stores only
 * metadata and the returned Drive file id.
 */
export interface DriveEnv {
  GDRIVE_WEBHOOK_URL?: string;
  GDRIVE_BRIDGE_SECRET?: string;
}

export type DriveFailure = {
  ok: false;
  reason: 'not_configured' | 'unreachable' | 'refused' | 'bad_response';
  message: string;
};

export type DriveOk<T> = { ok: true } & T;

const UPLOAD_TIMEOUT = 60_000;
const READ_TIMEOUT = 45_000;

/** True only for a securely configured bridge. */
export function driveConfigured(env: DriveEnv | undefined): boolean {
  const url = String(env?.GDRIVE_WEBHOOK_URL || '').trim();
  const secret = String(env?.GDRIVE_BRIDGE_SECRET || '').trim();
  try {
    return new URL(url).protocol === 'https:' && secret.length >= 24;
  } catch {
    return false;
  }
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
    return { ok: false, reason: 'not_configured', message: 'The Drive file archive is not configured securely' };
  }

  const url = String(env.GDRIVE_WEBHOOK_URL).trim();
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: String(env.GDRIVE_BRIDGE_SECRET || ''), ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    const timedOut = e instanceof Error && /abort|timeout/i.test(e.name + e.message);
    return {
      ok: false,
      reason: 'unreachable',
      message: timedOut ? 'The Drive file archive took too long to answer' : 'The Drive file archive could not be reached',
    };
  }

  const text = await res.text().catch(() => '');
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    return {
      ok: false,
      reason: 'bad_response',
      message: `The Drive file archive answered ${res.status} with an invalid response`,
    };
  }
  if (!res.ok || !body || body.ok !== true) {
    return { ok: false, reason: 'refused', message: String(body?.error || 'The Drive file archive refused that request') };
  }
  return { ok: true, ...(body as T) };
}

/**
 * Send one file to Drive. Failure is deliberately thrown instead of returned.
 * The existing upload route previously interpreted a returned failure as a
 * reason to store the bytes in D1/R2. A rejected upload now exits that route
 * immediately, before any binary fallback can run. Legacy reads remain intact.
 */
export async function driveUpload(
  env: DriveEnv,
  file: { base64: string; fileName: string; mimeType: string; folder: string },
): Promise<DriveOk<{ fileId: string }>> {
  const out = await bridge<{ fileId?: string }>(env, {
    folder: file.folder,
    fileName: file.fileName,
    mimeType: file.mimeType,
    base64: file.base64,
  }, UPLOAD_TIMEOUT);
  if (!out.ok) throw new Error(out.message);

  const fileId = String((out as any).fileId || '').trim();
  if (!fileId) throw new Error('The Drive file archive did not return a file id');
  return { ok: true, fileId };
}

/** Fetch one legacy/current file back out of Drive, base64-encoded. */
export async function driveRead(
  env: DriveEnv,
  fileId: string,
): Promise<DriveOk<{ base64: string; mimeType: string | null; name: string | null }> | DriveFailure> {
  const out = await bridge<{ base64?: string; mimeType?: string; name?: string }>(env, {
    action: 'read',
    fileId,
  }, READ_TIMEOUT);
  if (!out.ok) return out;
  const b64 = String((out as any).base64 || '');
  if (!b64) return { ok: false, reason: 'bad_response', message: 'The Drive file archive returned an empty file' };
  return {
    ok: true,
    base64: b64,
    mimeType: (out as any).mimeType ? String((out as any).mimeType) : null,
    name: (out as any).name ? String((out as any).name) : null,
  };
}
