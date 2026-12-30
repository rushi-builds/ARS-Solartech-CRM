/**
 * Who was mentioned in a note.
 *
 * The browser's @ picker writes "@Name " (or "@address") into the note text.
 * There is no separate mention row: the note itself is the record, so the same
 * text that a person reads is what decides who is told. Matching is done here,
 * against real active accounts, so an "@" that merely starts a sentence
 * ("@please close this") never notifies anybody.
 */
export type MentionPerson = {
  sub: string;
  name?: string | null;
  email?: string | null;
  active?: number | boolean | null;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mentionedSubs(body: string, people: MentionPerson[], limit = 20): string[] {
  const text = String(body || '');
  if (!text.includes('@')) return [];

  // One needle per name and address. Longest first, so "@Vishal Patil" can
  // never be read as a shorter "@Vishal" when both people exist.
  const byNeedle = new Map<string, string[]>();
  for (const p of people || []) {
    if (!p || p.active === 0 || p.active === false) continue;
    const sub = String(p.sub || '').trim();
    if (!sub) continue;
    for (const raw of [p.name, p.email]) {
      const needle = String(raw || '').trim();
      if (!needle) continue;
      const key = needle.toLowerCase();
      const list = byNeedle.get(key) || [];
      if (!list.includes(sub)) list.push(sub);
      byNeedle.set(key, list);
    }
  }
  if (!byNeedle.size) return [];

  const needles = [...byNeedle.keys()].sort((a, b) => b.length - a.length);
  const re = new RegExp(
    `(^|[\\s(])@(${needles.map(escapeRe).join('|')})(?=$|[\\s.,;:!?)\\]}])`,
    'giu',
  );

  const out = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const subs = byNeedle.get(String(m[2] || '').toLowerCase()) || [];
    for (const sub of subs) {
      out.add(sub);
      if (out.size >= limit) return [...out];
    }
    if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
  }
  return [...out];
}
