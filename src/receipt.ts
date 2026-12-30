/**
 * After a mutation: the revision every save answers with, and the
 * nudge that wakes the open tabs instead of leaving them to poll.
 *
 * Extracted verbatim from worker.ts (split slice 4). Routes answer
 * `receipt(c)`; the live channel itself is in `./live`.
 */
import type { Env } from './env';
import { can } from './db';
import { newestSeq, revisionValue } from './delta';
import { date } from './helpers';

/**
 * Wakes the live channel after a write.
 *
 * `ctx.waitUntil` is what keeps this free: the response goes back to the user
 * immediately and the fan-out happens alongside it, so a slow or sleeping
 * Durable Object never adds a millisecond to a save. Failure is swallowed on
 * purpose - the poll is still there, and losing a nudge is not losing data.
 */
export function nudgeLive(env: Env, ctx: ExecutionContext | undefined, revision: string): Promise<void> {
  if (!env.LIVE) return Promise.resolve();
  const send = async () => {
    try {
      const target = env.LIVE!.get(env.LIVE!.idFromName('workspace'));
      const head = await newestSeq(env.DB);
      await target.fetch('https://live.internal/broadcast', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rev: revision, seq: head }),
        // A sleeping object wakes in milliseconds; if it does not, the nudge is
        // worthless anyway and must not hold the caller's request open.
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      // The delta is still on the server; the next poll or reconnect finds it.
      console.error('live nudge failed', (e as Error)?.message || e);
    }
  };
  // `waitUntil` keeps the response ahead of the fan-out, so a sleeping Durable
  // Object never adds latency to a save. Where no context exists the promise
  // must be *returned* and awaited: a floating promise is cancelled the moment
  // the request finishes, and the nudge silently never arrives - which is
  // exactly how this failed the first time.
  if (ctx && typeof ctx.waitUntil === 'function') { ctx.waitUntil(send()); return Promise.resolve(); }
  return send();
}

// ---------------------------------------------------------------- live sync
/**
 * Change token for the live-sync poll. One row is read from `revision`, which
 * database triggers bump on every write. That keeps a poll at a single row no
 * matter how many orders, stages or audit events the database holds - the old
 * version COUNT(*)ed eleven tables and its cost grew with the data. Anything a
 * per-row read would notice - a stage turning overdue at midnight - is handled
 * by the client re-checking the date it already has.
 */
export async function revisionToken(db: D1Database): Promise<string> {
  const row = await db.prepare('SELECT n FROM revision WHERE id = 1').first<{ n: number }>();
  return String(row?.n ?? 0);
}

// Light poll target for the live-sync client (see revisionToken above).
/**
 * Delta sync. A client sends the revision it is known to match plus the newest
 * activity id it has seen, and gets back only what moved - or a full snapshot
 * when the change cannot be described cheaply (`note: 'full'`). Clients that
 * omit `seq` get a full snapshot, so this is safe to call from anything.
 */
/**
 * The receipt a mutation returns instead of the workspace.
 *
 * Mutations used to answer with a full snapshot - 78 KB at 60 orders - which
 * made every edit cost more than the edit itself. The client now gets the new
 * revision plus the delta that describes the write, and merges it locally.
 */
export async function receipt(c: any) {
  const revision = await revisionValue(c.env.DB);
  // Tell every open tab now instead of waiting for someone's next poll to
  // notice. The person who saved sees it immediately; the other fourteen should
  // not be up to a poll interval behind.
  //
  // Awaited, not `waitUntil`: a task queued there to wake a Durable Object is
  // dropped before it runs in more than one runtime - the frame simply never
  // leaves and this reads as "live sync does not work". Bounded to a quarter of
  // a second, so a sick object can only ever cost a save that much.
  let ctx: ExecutionContext | undefined;
  try { ctx = c.executionCtx as unknown as ExecutionContext; } catch { ctx = undefined; }
  try {
    await Promise.race([
      nudgeLive(c.env, ctx, revision),
      new Promise((r) => setTimeout(r, 250)),
    ]);
  } catch { /* never fatal */ }
  return { revision };
}
