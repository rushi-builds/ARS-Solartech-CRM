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
  ok(/<meta name="viewport" content="width=device-width, initial-scale=1"/.test(html),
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
  ok(/"plan done"\s+"team team"\s+"who act"/.test(css), 'a step stacks: dates, team, then who and the button');
  ok(/\.stage-wrap \.stage-list \{ min-width: 0; \}/.test(css), 'and nothing keeps a desktop width');
  ok(/\.gate-card \{ grid-template-columns: 36% minmax\(0, 1fr\); border-radius: 16px; \}/.test(css), 'the phone sign-in card keeps the laptop two columns');
  ok(/\.gate-form input \{ font-size: 16px;/.test(css), 'and its fields stay 16px so iOS does not zoom');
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
  const fixed = [...css.matchAll(/[^-]min-width:\s*([4-9]\d{2}|1\d{3})px/g)].map((m) => m[0].trim());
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

console.log(`\n${fails.length ? `${fails.length} check(s) failed` : `all ${n} checks passed`}`);
process.exit(fails.length ? 1 : 0);
