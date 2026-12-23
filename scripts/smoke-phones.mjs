/**
 * The app on a phone, which is how most of the shop will see it.
 *
 * Three failures a desktop never shows, and each one has a rule of its own:
 *
 *   1. iOS Safari zooms the page in when the field it focuses is under 16px, and
 *      it does not zoom back out. A 12.5px password field left the login screen
 *      at 1.3x for the rest of the session.
 *   2. A 34px icon and an 8px-padded button are comfortable under a pointer and
 *      a miss under a thumb.
 *   3. A dialog centred in a tall screen puts its buttons out of reach.
 *
 * This reads the stylesheet - the values and the breakpoints that carry them -
 * because there is no browser in this harness, and because the regression this
 * guards against is a rule quietly deleted, not a layout that shifts by a pixel.
 */
import { readFileSync } from 'node:fs';

const css = readFileSync('public/styles.css', 'utf8');
const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n += 1;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

/** Every block with this query, joined - the sheet has several at 900px. */
function block(query) {
  const bodies = [];
  let from = 0;
  for (;;) {
    const start = css.indexOf(`@media ${query}`, from);
    if (start < 0) break;
    let depth = 0;
    let i = css.indexOf('{', start);
    const bodyStart = i + 1;
    let end = css.length;
    for (; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) { end = i; break; }
      }
    }
    bodies.push(css.slice(bodyStart, end));
    from = end + 1;
  }
  return bodies.join('\n');
}

console.log('the page tells the phone how wide it is');
{
  ok(/<meta name="viewport" content="width=device-width, initial-scale=1(, viewport-fit=cover)?"/.test(html),
    'the viewport is the device, not a 980px desktop');
  ok(/-webkit-text-size-adjust|font-size: 16px/.test(css),
    'and text is not resized behind the sheet\'s back');
}

console.log('a field is 16px on a phone, so iOS does not zoom the page in');
{
  const phone = block('(max-width: 900px)');
  ok(/input, select, textarea \{ font-size: 16px; \}/.test(phone),
    'every field is sixteen on a phone');
  ok(/\.modal-backdrop \{ padding: 12px; align-items: end; \}/.test(phone),
    'a dialog sits at the bottom of the screen, within a thumb');
  ok(/\.modal \{ width: 100%/.test(phone), 'and takes the width it has');
  ok(/\.btn \{ min-height: 40px/.test(phone), 'buttons get a thumb-sized height');
  ok(/\.icon-btn \{ width: 40px; height: 40px; \}/.test(phone), 'and so do the icon buttons');
  ok(/\.nav a \{ min-height: 40px; \}/.test(phone), 'the nav pills too');
}

console.log('the phone layouts that already existed are still there');
{
  ok(/\.nav \{ flex-direction: row; gap: 5px; overflow-x: auto/.test(block('(max-width: 900px)')),
    'the sidebar becomes a strip that scrolls sideways');
  ok(/\.topbar \{ height: auto; min-height: 64px; padding: 11px 16px; gap: 12px; flex-wrap: wrap; \}/.test(css),
    'and the topbar wraps instead of squeezing the title');
  ok(/\.cols-4, \.cols-2 \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(block('(max-width: 640px)')),
    'tiles go one per row on the narrowest screens');
  ok(/table\.rows-as-cards \{ display: block; \}/.test(css),
    'the order book turns rows into cards rather than a table to pan across');
  ok(/\.table-wrap \{/.test(css) && /\.table-wrap \{[^}]*overflow/.test(css),
    'and the tables that stay tables scroll inside their own box');
  ok(/\.stage-head \{ display: none; \}/.test(css), 'the stage header gives way to the card layout');
  // The number rail runs down the left of the card, the step on top, then its
  // state, the dates, and the names with the one button beside them. There is
  // no progress row: the table dropped that column, and the phone card never
  // invents a field the table does not have.
  ok(/"rail cell cell"\s+"rail state state"\s+"rail plan done"\s+"rail who act"/.test(css),
    'a step stacks: rail, then title, state, dates, names and the button');
  ok(!/stage-progress/.test(css), 'the phone card carries no progress row the table dropped');
  ok(/\.stage-wrap \.stage-list \{ min-width: 0; \}/.test(css), 'and nothing keeps a desktop width');
  ok(/\.gate \{[^}]*url\(gate-bg\.jpg\) center \/ cover/.test(block('(max-width: 640px)')),
    'the phone sign-in sits on the solar-farm photograph');
  ok(/\.gate-panel \{[^}]*border-radius: 29px/.test(block('(max-width: 640px)')), 'and the form is one frosted card');
  ok(/\.gate-ico \{[^}]*width: 27px/.test(block('(max-width: 640px)')), 'the fields carry their icon inside them');
  ok(/\.gate-fld input \{[^}]*font-size: 16px/.test(css), 'and the fields stay 16px so iOS does not zoom');
  ok(/\.gate-note-ico \{[^}]*width: 34px/.test(block('(max-width: 640px)')), 'the administrator note keeps its shield');
  // The shield and the sentence are one row at every width. The row used to
  // inherit flex-wrap from .note, and a sentence that asks for its whole width
  // on one line then simply dropped to the next line - the mark sat above the
  // words it belongs to.
  ok(/\.gate-form \.note \{[^}]*flex-wrap: nowrap/.test(css), 'and the shield stays beside the sentence, never above it');
  // The sentence takes its own width rather than every pixel the shield leaves:
  // a stretched span puts the mark a shield-width left of the words it belongs
  // to, so the pair looks pushed off centre inside the pill.
  ok(/\.gate-form \.note > span \{[^}]*flex: 0 1 auto/.test(css), 'and the two of them centre as one group');
}

console.log('a notch and a home bar do not sit on top of anything');
{
  const safe = css.slice(css.indexOf('@supports (padding: env(safe-area-inset-bottom))'));
  ok(!!safe, 'the safe areas are asked about');
  ok(/\.ai-widget \{ bottom: calc\(12px \+ env\(safe-area-inset-bottom\)\); \}/.test(safe),
    'the assistant clears the home bar');
  ok(/\.toasts \{ bottom: calc\(70px \+ env\(safe-area-inset-bottom\)\); \}/.test(safe),
    'and so do the toasts');
  ok(/\.view \{ padding-bottom: calc\(70px \+ env\(safe-area-inset-bottom\)\); \}/.test(safe),
    'and the last card does not end under it');
}

console.log('nothing is nailed to a desktop width');
{
  // A media QUERY condition (`@media (min-width: 901px)`) asks "when is this
  // layout allowed" - the opposite of nailing an element to a desktop width.
  // Only declarations inside a block count against the budget.
  const fixed = [...css.matchAll(/[^-]min-width:\s*([4-9]\d{2}|1\d{3})px/g)]
    .filter((m) => !/@media/.test(css.slice(Math.max(0, m.index - 10), m.index + 1)))
    .map((m) => m[0].trim());
  const live = fixed.filter((rule) => !/stage-head|stage-wrap|min-width: 0/.test(rule));
  ok(live.length <= 1, 'only the stage board keeps a desktop minimum', live.join(' | ') || 'none');
  ok(/\.drawer-panel \{[\s\S]{0,200}width: min\(1080px, 100%\)/.test(css),
    'the order drawer is the full width of a phone');
  ok(/\.modal-host|\.modal-backdrop/.test(css) && /overflow-y: auto/.test(css),
    'a tall dialog scrolls instead of running off the screen');
}

console.log('the two forms a phone meets first are both single-column');
{
  ok(/\.form-grid, \.kv, \.field-row \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(css),
    'the add-user and order forms stack');
  ok(/\$\{field\('Full name', 'name'/.test(appJs) && /name="password"/.test(appJs),
    'and the fields they ask for are the same ones a desktop asks for');
}

console.log('a control that only appears under a pointer does not exist on a phone');
{
  ok(/content="width=device-width, initial-scale=1, viewport-fit=cover"/.test(html),
    'the page asks for the whole screen, notch included');
  // env(safe-area-inset-*) is zero without viewport-fit=cover, which quietly
  // turned every notch rule below into dead code.
  ok(/viewport-fit=cover/.test(html) && /env\(safe-area-inset-bottom\)/.test(css),
    'so the safe-area rules are numbers, not zeros');

  const touch = block('(hover: none)');
  ok(!!touch, 'there is a block for devices without a hover');
  // Every class the sheet fades to nothing and then reveals under a pointer has
  // to be named in that block - otherwise it is invisible on glass.
  // Only a control: the last thing in the selector has to be a plain class, so a
  // hidden checkbox, a fade-in keyframe or the fill inside a dot is not counted.
  const faded = new Set();
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/opacity:\s*0\s*[;}]/.test(m[2])) continue;
    for (const part of m[1].split(',')) {
      const last = part.trim().split(/\s+|>/).pop() || '';
      if (/^\.[a-z0-9-]+$/i.test(last)) faded.add(last.slice(1));
    }
  }
  const revealed = [...faded].filter((c) => new RegExp(`\\.${c}[^{]*:hover`).test(css)
    || new RegExp(`:hover[^{]*\\.${c}\\b`).test(css));
  const unpaired = revealed.filter((c) => !new RegExp(`\\.${c}\\b`).test(touch));
  ok(unpaired.length === 0, 'and every hover-only control is shown there instead', unpaired.join(' ') || 'none');
  ok(/\.note-x, \.disp-row \.icon-btn \{ opacity: 1; \}/.test(touch),
    'the note cross and the shop row buttons are visible to a thumb');
  ok(/\.pill-x \{ width: 30px; height: 30px;/.test(touch),
    'and the cross that removes a department is a thumb-sized target');
  ok(/touch-action: manipulation/.test(touch),
    'a tap is answered at once, not after the browser has waited for a second one');
  ok(/input, select, textarea \{ font-size: 16px; \}/.test(touch),
    'and a tablet does not zoom on focus either');
  ok(/\.prof2-edit \{ width: 40px; height: 40px; \}/.test(touch),
    'the pencil on a person card is a thumb-sized target');
  ok(/\.note-x \{ width: 30px; height: 30px; \}/.test(touch), 'and so is the cross on a note');

  // In landscape the notch is on the side, so the edges that were only padded
  // for the home bar have to move in too.
  const sides = css.slice(css.indexOf('@supports (padding: env(safe-area-inset-left))'));
  ok(!!sides, 'the side notch is asked about');
  ok(/\.sidebar \{\s*padding-left: calc\(8px \+ env\(safe-area-inset-left\)\)/.test(sides),
    'the nav strip clears it');
  ok(/\.topbar \{\s*padding-left: calc\(16px \+ env\(safe-area-inset-left\)\)/.test(sides),
    'so does the title row');
  ok(/\.view \{\s*padding-left: calc\(16px \+ env\(safe-area-inset-left\)\)/.test(sides),
    'and the cards');

  // The picker is shifted back inside the glass instead of hanging off it.
  ok(/edge.right > glass - 8/.test(appJs) && /menu.style.transform = `translateX/.test(appJs),
    'a picker near the edge is moved inside the screen');
  ok(/\.pick-menu \{ max-width: min\(286px, calc\(100vw - 24px\)\); \}/.test(css),
    'and never asks for more width than a phone has');
}

console.log('no stage button leaves the phone');
{
  ok(/\.stage-wrap \.stage-list \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(css),
    'the stage list is as wide as its card, not as its longest note');
  ok(/\.stage-block \.stage-part \{ flex-wrap: wrap; \}/.test(css), 'and a part drops its button under a long state');
}

console.log('the phone measures itself in what is on the glass, not what could be');
{
  ok(/\.modal \{[^}]*max-height: 90vh; max-height: 90dvh/.test(css),
    'a tall dialog is capped by dvh, so the browser bars do not eat its buttons');
  ok(/\.modal \{ width: 100%; padding: 18px 16px; border-radius: 18px; max-height: 92vh; max-height: 92dvh; \}/.test(css),
    'and the phone sheet is too');
  ok(/\.ai-panel \{[^}]*height: min\(520px, calc\(100dvh - 130px\)\)/.test(css),
    'the assistant panel fits the visible screen');
  ok(/\.gate \{[^}]*min-height: 100dvh/.test(css), 'and the sign-in card fills it');
  ok(!/width: min\(420px, 100vw\)/.test(css) && !/\.doc-drawer \{ width: 100vw; \}/.test(css),
    'no panel is a full 100vw, which is wider than the screen once a scrollbar exists');
  ok(/\.acct-id small, \.toast-body, \.prof-row b \{ overflow-wrap: anywhere; \}/.test(css),
    'a long address breaks instead of pushing the page sideways');
}

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : `all ${n} checks passed`}`);
process.exit(fails.length ? 1 : 0);
