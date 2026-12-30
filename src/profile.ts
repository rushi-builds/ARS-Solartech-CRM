/**
 * Person-card helpers: what a pasted profile link reduces to (the
 * bare handle, the Teams chat link), a user reference resolved to a
 * person, and how big a profile photo may be.
 *
 * Extracted verbatim from worker.ts (split slice 9).
 */
import { can, getUser, listUsers } from './db';
import type { User } from './db';

/**
 * How big a profile photo may be, in the characters a data URL takes.
 *
 * 120,000 characters is roughly 88 KB of image: a cropped 512-pixel square
 * JPEG from the profile card lands well under it, so this is the cap for
 * "somebody bypassed the browser-side crop", not for a good photo. D1 rows
 * max out at 1 MB, and forty people at this ceiling would be a third of it -
 * a number no avatar should reach.
 */
export const PHOTO_MAX_CHARS = 120_000;

/**
 * A social handle, reduced to the bare name.
 *
 * An admin will paste whichever form their phone gave them - `@ars_solartech`,
 * `instagram.com/ars_solartech/` or the full URL with tracking junk on the end.
 * All three mean the same account, so all three are stored the same way and the
 * card can build one link.
 */
const socialHandle = (v: string | null, hostPattern: RegExp): string | null => {
  const raw = String(v || '').trim();
  if (!raw) return null;
  const tail = raw.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '');
  const parts = tail.split(/[?#]/)[0].split('/').filter(Boolean);
  let handle = hostPattern.test(parts[0] || '') ? (parts[1] || '') : (parts[0] || '');
  // linkedin.com/in/name and linkedin.com/company/name: the segment after the
  // host is the kind of page, not the name.
  if (/^(in|pub|company|school|showcase)$/i.test(handle) && parts[2]) handle = parts[2];
  const clean = handle.replace(/^@+/, '').replace(/[^A-Za-z0-9._-]/g, '');
  return clean ? clean.slice(0, 60) : null;
};

export const instagramHandle = (v: string | null) => socialHandle(v, /instagram\.com$/i);

export const linkedinHandle = (v: string | null) => socialHandle(v, /linkedin\.com$/i);

/**
 * A free link a person owns.
 *
 * "example.com" and "https://example.com/page?x=1" are both what somebody
 * types, and only the second is a URL. A scheme-less value gets https, and
 * anything that does not look like a host is refused rather than stored as a
 * link that goes nowhere.
 */
export const customUrlValue = (v: string | null): string | null => {
  const raw = String(v ?? '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw.slice(0, 300);
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(raw)) return ('https://' + raw).slice(0, 300);
  return null;
};

export const teamsHandle = (v: string | null): string | null => {
  const raw = String(v || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw.slice(0, 300);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) return `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(raw)}`;
  // A bare handle is turned into a chat link with the people who should be in it.
  return `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(raw)}`;
};

/**
 * A person the assistant named, resolved to an account.
 *
 * A model writes "Rushikesh" or an email, not always a sub. Trusting it to send
 * the right opaque id is how a confident answer became "Pick an active account";
 * a unique match on the id, the email, the full name or one word of it is enough,
 * and anything ambiguous is refused instead of guessed.
 */
export async function resolveUserRef(db: D1Database, ref: unknown): Promise<User | null> {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const bySub = await getUser(db, raw);
  if (bySub) return bySub;
  const all = await listUsers(db);
  const key = raw.toLowerCase();
  const exact = all.filter((u) => String(u.email || '').toLowerCase() === key
    || String(u.name || '').toLowerCase() === key);
  const hits = exact.length
    ? exact
    : all.filter((u) => String(u.name || '').toLowerCase().split(/\s+/).includes(key));
  return hits.length === 1 ? hits[0] : null;
}
