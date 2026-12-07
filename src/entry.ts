/**
 * Small deployment guard around the existing Worker.
 *
 * New attachment bytes must go to the private Google Drive archive. D1 remains
 * metadata-only. Existing locally stored attachments are still handled by the
 * original Worker, so this change does not make old files unreadable.
 */
import * as inner from './worker';

export * from './worker';

type AnyEnv = {
  GDRIVE_WEBHOOK_URL?: string;
  GDRIVE_BRIDGE_SECRET?: string;
} & Record<string, any>;

const base: any = (inner as any).default;

function driveReady(env: AnyEnv): boolean {
  const url = String(env.GDRIVE_WEBHOOK_URL || '').trim();
  const secret = String(env.GDRIVE_BRIDGE_SECRET || '').trim();
  if (!url || !secret) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    },
  });
}

async function fetch(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);

  // Fail before parsing multipart data or touching D1. This is deliberately a
  // narrow route guard: reads, downloads and deletions continue through the
  // existing code, including legacy D1/R2 files already referenced by orders.
  if (request.method === 'POST' && url.pathname === '/api/attachments' && !driveReady(env)) {
    return json(503, {
      error: 'archive_unavailable',
      message: 'File upload is temporarily unavailable because the private Drive archive is not configured.',
    });
  }

  return Promise.resolve(base.fetch(request, env, ctx));
}

const handler: Record<string, any> = { fetch };
for (const key of ['scheduled', 'queue', 'email', 'tail', 'trace']) {
  if (base && typeof base[key] === 'function') handler[key] = base[key].bind(base);
}

export default handler;
