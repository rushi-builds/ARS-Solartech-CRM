// ---------------------------------------------------------------- the ghostwriter
/**
 * What the assistant is allowed to do in an email, and what it is not.
 *
 * The rule this file exists to enforce: **the assistant writes words, never
 * facts**. Every number, date and name in a mail is put there by the code that
 * read it out of the database. The model is handed a line that is already true
 * and asked for a better-sounding version of the same line; its answer is then
 * checked against the facts it was given. An answer with a number that was not
 * in the input is thrown away, not printed - because a mail that says "due
 * Friday" when the order is due Thursday is worse than a mail that says it
 * plainly.
 *
 * Everything here fails soft. No key, a slow provider, a rate limit, a refusal,
 * a line that does not pass the check: the caller gets `null` and sends exactly
 * what it would have sent without any of this. A mail never waits on a model.
 */
export type AiEnv = {
  OPENAI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_FALLBACK_MODEL?: string;
  AI_MODEL1?: string;
};

/** Whether the workspace has a key at all. Used by the UI to hide the toggles. */
export function aiReady(env: AiEnv | undefined | null): boolean {
  return !!env && !!String(env.OPENAI_API_KEY || '').trim();
}

/** One short call. Returns null rather than throwing, always. */
export async function aiAsk(
  env: AiEnv,
  opts: { system: string; prompt: string; maxTokens?: number; timeoutMs?: number; temperature?: number },
): Promise<string | null> {
  const key = String(env?.OPENAI_API_KEY || '').trim();
  if (!key) return null;
  const base = String(env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = String(env.AI_MODEL || 'openai/gpt-oss-120b');
  // A mail is not allowed to wait: this deadline is the whole point of the
  // module. Eight seconds, one attempt, no retry - a second try would double the
  // worst case for a line nobody needs.
  const ms = Math.max(1500, Math.min(15000, opts.timeoutMs ?? 8000));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: opts.temperature ?? 0.4,
        max_tokens: Math.min(400, Math.max(40, opts.maxTokens ?? 120)),
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.prompt },
        ],
      }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Every run of digits in a string, so two strings can be compared factually. */
export function numbersIn(text: string): string[] {
  return String(text || '').match(/\d+/g) || [];
}

/**
 * The check every generated line must pass before anybody reads it.
 *
 *  · one line, no newlines and no markdown - this goes in a plain-text mail;
 *  · within the length the subject or footer can hold;
 *  · **no number that was not in the facts** - the single rule that stops the
 *    assistant inventing a date, an amount or a count;
 *  · no assistant throat-clearing ("as an AI", "sure, here is"), which is the
 *    usual shape of a refusal or a runaway prompt.
 */
export function checkLine(
  raw: string | null | undefined,
  opts: { facts: string[]; maxLen: number; minLen?: number },
): { ok: boolean; text: string; reason?: string } {
  const text = String(raw || '')
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const min = opts.minLen ?? 12;
  if (!text) return { ok: false, text: '', reason: 'empty' };
  if (/[\r\n]/.test(String(raw || ''))) return { ok: false, text, reason: 'more than one line' };
  if (text.length > opts.maxLen) return { ok: false, text, reason: `longer than ${opts.maxLen} characters` };
  if (text.length < min) return { ok: false, text, reason: 'too short to be useful' };
  if (/\b(as an ai|i cannot|i can't|sure[,!]|here is|here's|certainly)\b/i.test(text)) {
    return { ok: false, text, reason: 'the model talking about itself' };
  }
  if (/[*_#`]/.test(text)) return { ok: false, text, reason: 'markup' };
  const known = new Set(numbersIn((opts.facts || []).join(' ')));
  const invented = numbersIn(text).filter((n) => !known.has(n));
  if (invented.length) return { ok: false, text, reason: `invented ${invented.join(', ')}` };
  return { ok: true, text };
}

const SYSTEM_REWRITE =
  'You rewrite one line of a business email for an Indian solar EPC company. ' +
  'Use ONLY the facts given to you. Never add a number, date, name, amount or promise that is not in them. ' +
  'Never mention that you are an AI. Plain English, no markdown, no emoji, no exclamation marks. ' +
  'Output only the rewritten line, nothing else.';

/**
 * A one-line "start here" for the briefing.
 *
 * The fallback is the line the mail would have carried without any of this, so
 * the shape of the mail and the cost of failure are both known before the model
 * is asked. The facts handed over are exactly the ones the fallback uses.
 */
export async function aiFocus(
  env: AiEnv,
  opts: { facts: string[]; fallback: string; name?: string; maxLen?: number },
): Promise<{ text: string; by: 'ai' | 'rules' }> {
  const fallback = String(opts.fallback || '').trim();
  if (!aiReady(env) || !fallback) return { text: fallback, by: 'rules' };
  const wanted = opts.maxLen ?? 140;
  const out = await aiAsk(env, {
    system: SYSTEM_REWRITE,
    prompt:
      `Facts:\n${opts.facts.map((f) => '- ' + f).join('\n')}\n\n` +
      `The line to improve: ${fallback}\n\n` +
      `Rewrite it in at most ${wanted} characters as one sentence that tells ${opts.name || 'this person'} ` +
      `what to start with and why it matters. Keep every fact exactly as it is.`,
    maxTokens: 90,
    timeoutMs: 8000,
  });
  const checked = checkLine(out, { facts: opts.facts, maxLen: wanted });
  return checked.ok ? { text: checked.text, by: 'ai' } : { text: fallback, by: 'rules' };
}

/**
 * Three candidate lines for the notices box, from a theme the admin typed.
 *
 * Suggestions, never sends: the admin picks one, it is saved as a notice, and
 * the notice only ever rides inside the briefing. Anything the model returns is
 * filtered against the lines already saved, so pressing "suggest" twice cannot
 * give the same line twice.
 */
export async function aiNoticeIdeas(
  env: AiEnv,
  opts: { theme: string; existing: string[]; count?: number },
): Promise<string[]> {
  if (!aiReady(env)) return [];
  const want = Math.max(1, Math.min(3, opts.count ?? 3));
  const out = await aiAsk(env, {
    system: SYSTEM_REWRITE,
    prompt:
      `Theme: ${opts.theme}\n\n` +
      `Write ${want} different one-line notes a company owner could put at the foot of a morning staff email. ` +
      `Each at most 110 characters, plain English, kind but not cheesy, no numbers, no emoji, no exclamation marks. ` +
      `One per line, no numbering, no quotes.`,
    maxTokens: 220,
    timeoutMs: 9000,
    temperature: 0.8,
  });
  if (!out) return [];
  const existing = new Set((opts.existing || []).map((s) => s.trim().toLowerCase()));
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of out.split(/\r?\n/)) {
    const checked = checkLine(raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''), {
      facts: [opts.theme], maxLen: 140, minLen: 10,
    });
    if (!checked.ok) continue;
    const key = checked.text.toLowerCase();
    if (existing.has(key) || seen.has(key)) continue;
    seen.add(key);
    lines.push(checked.text);
    if (lines.length >= want) break;
  }
  return lines;
}
