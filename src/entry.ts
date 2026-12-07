/**
 * Thin security layer in front of worker.ts. Everything worker.ts exports is
 * re-exported unchanged; routes not listed here pass straight through.
 */
import * as inner from './worker';
import {
  LOGIN_THROTTLE_DDL,
  checkLogin,
  clearLoginFailures,
  noteLoginFailure,
  throttleMessage,
} from './throttle';
import { bootstrapAllowed, noteBootstrapAttempt } from './bootstrap';

export * from './worker';

type AnyEnv = { DB: D1Database; BOOTSTRAP_TOKEN?: string } & Record<string, any>;
const base: any = (inner as any).default;
const innerFetch = (request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> =>
  Promise.resolve(base.fetch(request, env, ctx));
const callerIp = (request: Request): string | null => request.headers.get('cf-connecting-ip') || null;

let throttleTableReady = false;
async function ensureThrottleTable(db: D1Database): Promise<void> {
  if (throttleTableReady) return;
  try {
    await db.batch(LOGIN_THROTTLE_DDL.map((sql) => db.prepare(sql)));
    throttleTableReady = true;
  } catch { /* fail open */ }
}

async function guardedLogin(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  let email = '';
  try {
    const body: any = await request.clone().json();
    email = String(body?.email ?? '').trim().toLowerCase().slice(0, 254);
  } catch { /* worker.ts answers malformed JSON */ }
  if (!email) return innerFetch(request, env, ctx);
  const ip = callerIp(request);
  await ensureThrottleTable(env.DB);
  const verdict = await checkLogin(env.DB, email, ip).catch(() => ({ blocked: false, retryAfter: 0 }));
  if (verdict.blocked) {
    return new Response(
      JSON.stringify({ error: 'too_many_attempts', message: throttleMessage(verdict.retryAfter) }),
      { status: 429, headers: {
        'content-type': 'application/json; charset=utf-8',
        'retry-after': String(verdict.retryAfter),
        'cache-control': 'private, no-store',
      } },
    );
  }
  const res = await innerFetch(request, env, ctx);
  try {
    if (res.status === 401) await noteLoginFailure(env.DB, email, ip);
    else if (res.status === 200) await clearLoginFailures(env.DB, email, ip);
  } catch { /* bookkeeping only */ }
  return res;
}

async function guardedSetup(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  let supplied = '';
  try {
    const body: any = await request.clone().json();
    supplied = String(body?.token ?? '');
  } catch { /* worker.ts answers malformed JSON */ }

  const allowed = await bootstrapAllowed(env, supplied);
  await noteBootstrapAttempt(env.DB, allowed ? 'allowed' : 'refused', callerIp(request));
  if (!allowed) {
    return new Response(
      JSON.stringify({ error: 'setup_token_required', message: 'The first account requires the setup token.' }),
      { status: 403, headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store',
      } },
    );
  }
  return innerFetch(request, env, ctx);
}

async function fetch(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === 'POST' && path === '/api/auth/login') return guardedLogin(request, env, ctx);
  if (request.method === 'POST' && path === '/api/auth/setup') return guardedSetup(request, env, ctx);
  return innerFetch(request, env, ctx);
}

const handler: Record<string, any> = { fetch };
for (const key of ['scheduled', 'queue', 'email', 'tail', 'trace']) {
  if (base && typeof base[key] === 'function') handler[key] = base[key].bind(base);
}
export default handler;
