/**
 * Route plumbing every handler leans on: reading a JSON body without
 * throwing, and the two write guards - `guard` (one Access tick) and
 * `guardWrite` (a read-only account may not write at all).
 *
 * Extracted verbatim from worker.ts (split slice 8), ahead of the
 * sales helpers that call `guardWrite`.
 */
import { can } from './db';
import type { Action } from './db';
import { ACCESS_ACTIONS } from './plan';
import { HTTPException } from 'hono/http-exception';

// ---------------------------------------------------------------- helpers
/** JSON body that is always a plain object, so `body.x` can never throw. */
/**
 * Request body as a plain object. A body that is not valid JSON is a client
 * error, not an empty object: silently treating "{oops" as {} let a create
 * request "succeed" while throwing away everything the caller sent.
 * An empty body still means {} (logout and a few PATCHes rely on that).
 */
export async function jsonBody(c: any): Promise<Record<string, any>> {
  const raw = await c.req.text();
  if (!raw.trim()) return {};
  let v: any;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new HTTPException(400, { res: c.json({ error: 'bad_json', message: 'The request body is not valid JSON' }, 400) });
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new HTTPException(400, { res: c.json({ error: 'bad_json', message: 'The request body must be a JSON object' }, 400) });
  }
  return v;
}

export function guard(c: any, action: Action) {
  const caps: Record<string, boolean> = c.get('caps') || {};
  if (!caps[action]) {
    return c.json({ error: 'forbidden', message: `Your role/department cannot perform "${action}"` }, 403);
  }
  return null;
}

/**
 * A read-only account reads. It does not write into the order book.
 *
 * A note or a tag is somebody's work being claimed on a live job, and "Viewer"
 * is exactly the role that promises the person claims none - that is what the
 * role is for, and what an admin picks when they want a colleague to see the
 * book without touching it. The three routes that add those (notes, note
 * delete, tags) had no check at all, so a viewer's browser could post to them
 * even though every button that would do it was a mistake.
 *
 * The test is "does this account work here at all", not one particular
 * permission: the QC inspector holds `qc` and not `order` (order entry is
 * Sales'), and writing the verdict is their whole job. Any one of the built-in
 * powers is enough; a custom tick an admin invented is not, because those are
 * labels the server cannot reason about.
 */
export function guardWrite(c: any) {
  const caps: Record<string, boolean> = c.get('caps') || {};
  // A quotation-only or assignment-only grant is not permission to change the
  // order book's notes and tags.
  if (ACCESS_ACTIONS.some((a) => !['quote_read', 'quote_write', 'assign_purchase', 'assign_production', 'assign_qc', 'assign_dispatch', 'profile_activity'].includes(a) && caps[a])) return null;
  return c.json({ error: 'forbidden', message: 'Your account is read-only, so it cannot add notes or tags' }, 403);
}
