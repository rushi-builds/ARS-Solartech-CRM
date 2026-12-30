/**
 * Who gets mail, and who is silenced.
 *
 * `mailSilent` is the one answer every channel asks - the briefing, the
 * alert sweep and the per-person delivery log all read through it - and
 * `muteInSettings`/`unmuteInSettings` are the two ways back from an
 * admin's mute list. `queueUserChannels` writes the outbox rows for one
 * person on every channel Settings enables.
 *
 * Extracted verbatim from worker.ts (split slice 3). Delivery itself
 * (`deliverOne`, `notifyUser`) stays in the entry file for now: it
 * still hangs off `receipt()`, which hangs off `snapshot()`.
 */
import { getSettings, queueNotification, saveSettings } from './db';
import type { User } from './db';
import type { Settings } from './plan';

/**
 * Whether this person should get mail at all.
 *
 * Two people can silence somebody and both answers have to count: an admin
 * switching them off in Settings, and the person switching themselves off from
 * their own screen. Read through one function so the briefing, the alert sweep
 * and the per-person delivery log cannot disagree about who is on.
 */
export function mailSilent(settings: Settings, u: User, when: 'instant' | 'daily' = 'daily'): boolean {
  if (u.mail_off) return true;
  // 'Daily morning mail' is a real choice, not a decoration: the person still
  // gets the briefing and the slip alerts (kind 'daily'), and no copy of every
  // event as it happens (kind 'instant'). Somebody who wants one mail a morning
  // should not have to switch mail off completely to get it.
  if (when === 'instant' && String(u.mail_mode || '') === 'digest') return true;
  return (settings.notify.mailMute || []).some((x) => String(x) === String(u.sub));
}

/**
 * Takes one person off the admin's mute list in Settings.
 *
 * There are two ways to silence somebody and both had a switch: an admin can
 * untick them in Settings, and the person can switch themselves off. Only the
 * second one had a way back that did not involve asking a human - which is why
 * this exists: when a person asks for their mail back, the answer may be in the
 * settings JSON and not on their account row.
 *
 * Returns true when the list actually changed, so the caller can log a real
 * event rather than a hopeful one.
 */
export async function unmuteInSettings(db: D1Database, sub: string, by: string): Promise<boolean> {
  const s = await getSettings(db);
  const list = (s.notify.mailMute || []).map(String);
  if (!list.some((x) => x === String(sub))) return false;
  await saveSettings(
    db,
    { ...s, notify: { ...s.notify, mailMute: list.filter((x) => x !== String(sub)) } },
    by,
  );
  return true;
}

/**
 * The other direction, from the same place: an admin switching a person's mail
 * off in the directory instead of hunting for the row in Settings.
 *
 * It writes the same list `unmuteInSettings` reads - the admin's mute list in
 * the settings JSON, not the person's own `mail_off` column. Those are two
 * decisions with two owners, and the directory has to respect that split the
 * same way the rest of the app does.
 */
export async function muteInSettings(db: D1Database, sub: string, by: string): Promise<boolean> {
  const s = await getSettings(db);
  const list = (s.notify.mailMute || []).map(String);
  if (list.some((x) => x === String(sub))) return false;
  await saveSettings(
    db,
    { ...s, notify: { ...s.notify, mailMute: [...list, String(sub)].slice(0, 500) } },
    by,
  );
  return true;
}

export type QueuedChannel = { id: string; channel: string; target: string | null; title: string; body: string };

/**
 * Writes the outbox rows for one person and returns what has to be delivered.
 *
 * Kept separate from delivery so a note mention can save the bell row and the
 * outbox row before the request answers, while the mail provider's round trip
 * happens beside the response instead of holding the save open.
 */
export async function queueUserChannels(
  db: D1Database,
  settings: Settings,
  target: User,
  title: string,
  body: string,
  orderId: string | null,
): Promise<QueuedChannel[]> {
  // A person switched off in Settings gets nothing on any channel. The check is
  // here rather than at each call site because there are several - the sweep,
  // the escalation path, manual nudge - and missing one is how somebody who
  // asked for silence keeps getting mail.
  const muted = mailSilent(settings, target);
  const quietInstant = mailSilent(settings, target, 'instant');
  const channels: { channel: string; target: string | null }[] = [];
  if (!muted && !quietInstant && settings.notify.email && target.email) channels.push({ channel: 'email', target: target.email });
  if (settings.notify.whatsapp && target.phone) channels.push({ channel: 'whatsapp', target: target.phone });
  if (settings.notify.webhook) channels.push({ channel: 'webhook', target: target.phone || target.email || null });
  const rows: QueuedChannel[] = [];
  for (const ch of channels) {
    const id = crypto.randomUUID();
    await queueNotification(db, {
      id,
      channel: ch.channel,
      target: ch.target,
      title,
      body,
      sub: target.sub,
      orderId,
    });
    rows.push({ id, channel: ch.channel, target: ch.target, title, body });
  }
  return rows;
}
