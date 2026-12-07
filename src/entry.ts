/**
 * The Worker's real entry point: a thin layer in front of worker.ts.
 *
 * Why a wrapper instead of editing worker.ts: that file is the whole API in one
 * module, and security changes are easier to review, test and roll back when
 * they sit in a file of their own. Everything worker.ts exports is re-exported
 * unchanged (the Durable Object class, the scheduled handler), and every request
 * that is not listed below goes straight through untouched.
 *
 * Rolling back is one line in build.mjs: point entryPoints at src/worker.ts.
 */
import * as inner from './worker';
import {
  LOGIN_THROTTLE_DDL,
  checkLogin,
  clearLoginFailures,
  noteLoginFailure,
  throttleMessage,
} from './throttle';

export * from './worker';

type AnyEnv = { DB: D1Database } & Record<string, any>;

const base: any = (inner as any).default;

function innerFetch(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  return Promise.resolve(base.fetch(request, env, ctx));
}

/**
 * The caller's address. Only CF-Connecting-IP is trusted: X-Forwarded-For is a
 * header the client can write, so keying a lockout on it lets an attacker
 * pick a fresh identity for every guess.
 */
function callerIp(request: Request): string | null {
  return request.headers.get('cf-connecting-ip') || null;
}

let throttleTableReady = false;
async function ensureThrottleTable(db: D1Database): Promise<void> {
  if (throttleTableReady) return;
  try {
    await db.batch(LOGIN_THROTTLE_DDL.map((sql) => db.prepare(sql)));
    throttleTableReady = true;
  } catch {
    // Fail open: a missing table must never stop a correct password.
  }
}

async function guardedLogin(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  let email = '';
  try {
    const body: any = await request.clone().json();
    email = String(body?.email ?? '').trim().toLowerCase().slice(0, 254);
  } catch {
    // Not JSON: worker.ts answers that with its own 400.
  }
  if (!email) return innerFetch(request, env, ctx);

  const ip = callerIp(request);
  await ensureThrottleTable(env.DB);

  const verdict = await checkLogin(env.DB, email, ip).catch(() => ({ blocked: false, retryAfter: 0 }));
  if (verdict.blocked) {
    return new Response(
      JSON.stringify({ error: 'too_many_attempts', message: throttleMessage(verdict.retryAfter) }),
      {
        status: 429,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'retry-after': String(verdict.retryAfter),
          'cache-control': 'private, no-store',
        },
      },
    );
  }

  const res = await innerFetch(request, env, ctx);
  try {
    if (res.status === 401) await noteLoginFailure(env.DB, email, ip);
    else if (res.status === 200) await clearLoginFailures(env.DB, email, ip);
  } catch {
    // Bookkeeping only; the answer the person gets is already decided.
  }
  return res;
}

async function fetch(request: Request, env: AnyEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === 'POST' && url.pathname === '/api/auth/login') {
    return guardedLogin(request, env, ctx);
  }
  return innerFetch(request, env, ctx);
}

const handler: Record<string, any> = { fetch };
for (const key of ['scheduled', 'queue', 'email', 'tail', 'trace']) {
  if (base && typeof base[key] === 'function') handler[key] = base[key].bind(base);
}

export default handler;
