'use strict';

// First statement in the file, before anything can throw: "the script arrived
// and is running". The boot card's watchdog reads this, so a stray error event
// from a *different* script can never be reported as "app.js did not load".
window.__arsAppLoaded = true;

/* ══════════════════════════════════════════════════════════════════
   ARS Solartech · Sales · Orders · Management - front end
   All authorisation is enforced by the Worker; this file only renders
   the capabilities the server hands it.
   ══════════════════════════════════════════════════════════════════ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const ESCMAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => (v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESCMAP[c]));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function fmt(d) {
  if (!d) return '-';
  const p = String(d).slice(0, 10).split('-');
  if (p.length !== 3) return esc(d);
  return `${p[2]} ${MON[+p[1] - 1]} ${p[0].slice(2)}`;
}

/**
 * The same date, shorter: `26 Dec`.
 *
 * The app writes `07 Nov 26` everywhere, and that is right in a table where a
 * column has room for the year. In a narrow column it falls over on the 20th to
 * the 31st of a month: `26 Dec 26` prints the same number twice and the reader
 * cannot tell the day from the year. A delivery date is read against today, so
 * the year is the part that can be dropped - and it is kept when it is not this
 * year, because then it is the part that matters.
 */
function fmtDay(d) {
  if (!d) return '-';
  const p = String(d).slice(0, 10).split('-');
  if (p.length !== 3) return esc(d);
  const year = p[0] === String(new Date().getFullYear()) ? '' : ` ${p[0]}`;
  return `${p[2]} ${MON[+p[1] - 1]}${year}`;
}
function daysBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
/**
 * N working days after a date, on the calendar Settings already describes.
 *
 * The plant's week is not Monday-to-Friday: Sunday is often a working day and a
 * festival is not, so the count uses the same off-days and holidays the plan
 * uses. Nothing is stored - a due date that is computed from a rule cannot go
 * stale when the rule changes.
 */
function addWorkingDays(from, n) {
  const off = ((S.d && S.d.settings && S.d.settings.off) || []).map(Number);
  const holidays = ((S.d && S.d.settings && S.d.settings.holidays) || []).map((h) => String(h).slice(0, 10));
  let t = Date.parse(String(from).slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(t)) return '';
  let left = Math.max(1, Math.round(n));
  for (let guard = 0; guard < 60 && left > 0; guard += 1) {
    t += 86400000;
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    if (off.includes(d.getUTCDay()) || holidays.includes(iso)) continue;
    left -= 1;
  }
  return new Date(t).toISOString().slice(0, 10);
}
/**
 * The password every account carries: first name, capital letter, @123.
 *
 * A copy of the Worker's rule for the one place the browser needs to say it out
 * loud - the confirm before a welcome is sent. The Worker derives and sets the
 * real one; nothing here is ever sent as a password.
 */
function standardPassword(name, email) {
  const source = String(name || '').trim() || String(email || '').split('@')[0] || '';
  const first = source.split(/[\s._-]+/).filter(Boolean)[0] || '';
  const letters = first.replace(/[^A-Za-z0-9]/g, '');
  const word = letters ? letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase() : 'User';
  return `${word}@123`;
}

function n1(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return '-';
  return String(Math.round(x * 10) / 10);
}
// An individual order can be entered in kilograms, so rounding it to one
// decimal tonne would hide or misstate the quantity on the order and its papers.
function orderMt(v) {
  const x = Number(v);
  return Number.isFinite(x) ? String(x) : '-';
}
// Weight the way the shop says it: under a tonne it reads in kilos ("250 kg"),
// at a tonne and over in tonnes ("1.2 MT"). Pair for the order book's Weight
// column, so the unit under the number always matches the number above it.
function weightValue(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return '-';
  return x > 0 && x < 1 ? String(Number((x * 1000).toFixed(1))) : String(x);
}
function weightUnit(v) {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 && x < 1 ? 'kg' : 'MT';
}
/** Millimetre-accurate: a cut length is written 1.600, not 1.6. */
function n3(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return '-';
  return String(Math.round(x * 1000) / 1000);
}
function initials(name, email) {
  const src = (name || email || '?').trim();
  const parts = src.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}
/**
 * A person's own colour for an initials face, picked from their name so the
 * same person is the same colour everywhere and on every device - the way
 * the note avatars already work. The hues are a short list of colours white
 * letters stay readable on; orange leads it because that is where it started.
 */
const AVA_HUES = [32, 152, 174, 207, 258, 320, 350, 45];
function avatarHue(name, email) {
  let h = 0;
  for (const ch of String(name || email || '?')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVA_HUES[h % AVA_HUES.length];
}
/** The hue a face actually wears: the one they chose, else the one their name picks. */
function avaHueOf(u) {
  const chosen = u ? u.ava_hue : null;
  return (chosen === null || chosen === undefined || chosen === '') ? avatarHue(u && u.name, u && u.email) : Number(chosen);
}
/** A full colour a person picked themselves (#rrggbb), or null when they did not. */
function avaColorOf(u) {
  const c = u ? u.ava_color : null;
  return (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim())) ? c.trim().toLowerCase() : null;
}
/** Dark letters on a colour too light for white ones - a pale pick needs the ink to flip. */
function inkForHex(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.35 ? '#241708' : '#fff';
}
/**
 * A face: the picture if there is one, initials if not.
 *
 * The two are the same element (`avatar`, `avatar lg`, `team-ava`, …) so every
 * layout that was written for one still works with the other - the difference is
 * an <img> instead of a letter. The `?v=` is `photo_at`: the browser is told to
 * keep a photograph for a week, and this is the only thing that makes it come
 * back after a new one is uploaded.
 */
function avatarFor(u, cls = 'avatar') {
  const sub = u && u.sub;
  const abbr = esc(initials(u && u.name, u && u.email));
  if (sub && u.photo_at) {
    // `data-init` is what the error handler falls back to: a picture deleted in
    // another tab is a 404 here, and a broken-image glyph in an avatar row
    // looks like the app is broken rather than like a missing photo.
    return `<img class="${cls} ava-img" data-init="${abbr}" src="/avatar/${encodeURIComponent(sub)}?v=${encodeURIComponent(String(u.photo_at))}" alt="" loading="lazy" decoding="async" />`;
  }
  return `<span class="${cls}">${abbr}</span>`;
}

/** The same, when only a sub and a name are at hand (a request, a note, a row). */
function avatarOf(sub, name, email, cls = 'avatar') {
  const u = sub ? ((S.d && S.d.users) || []).find((x) => String(x.sub) === String(sub)) : null;
  if (u && u.photo_at) return avatarFor(u, cls);
  return `<span class="${cls}">${esc(initials(name, email))}</span>`;
}

/** Fills one of the fixed avatar spots in the top bar (they keep their id). */
function paintAvatar(el, u) {
  if (!el) return;
  const has = !!(u && u.sub && u.photo_at);
  el.classList.toggle('ava-img', has);
  el.innerHTML = has
    ? `<img data-init="${esc(initials(u.name, u.email))}" src="/avatar/${encodeURIComponent(u.sub)}?v=${encodeURIComponent(String(u.photo_at))}" alt="" />`
    : esc(initials(u && u.name, u && u.email));
}

function clampPct(n) { return Math.max(0, Math.min(100, Math.round(n))); }

