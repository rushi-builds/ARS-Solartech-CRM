/**
 * The sidebar brand: a mark, and a name that can actually be read.
 *
 * The top-left lockup used to be one PNG with the mark and the words drawn into
 * it. On the dark sidebar the mark stayed legible and the words did not: they
 * were charcoal pixels on a near-black strip, and no CSS can recolour somebody
 * else's glyphs. The fix is not a second image for the dark theme - it is that
 * the name is text, so it takes its colour from the same tokens as every other
 * word on the page.
 *
 * So this checks three things that can be measured:
 *
 *   1. the sidebar is a decorative mark plus real text, and the full lockup is
 *      still used where it belongs (the sign-in gate, where the card is light);
 *   2. the text is coloured by the theme, not by the artwork;
 *   3. the actual contrast ratio of those two lines against the sidebar in
 *      *both* themes is at least 4.5:1 - the number that means "readable",
 *      worked out from the colours in styles.css, not from an opinion.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const app = readFileSync('public/app.js', 'utf8');

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously' });
const { window } = dom;
window.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) });
const script = window.document.createElement('script');
script.textContent = app;
window.document.body.appendChild(script);

const d = window.document;

console.log('the brand is a mark and a name, not a picture of a name');
{
  const brand = d.querySelector('.brand');
  ok(!!brand, 'the sidebar has a brand block');
  const mark = brand && brand.querySelector('img.brand-sun');
  ok(!!mark, 'with the mark as an image', mark && mark.getAttribute('src'));
  ok(mark && mark.getAttribute('src') === 'brand-mark.png', 'the mark alone, no words painted into it',
    mark && mark.getAttribute('src'));
  ok(mark && mark.getAttribute('alt') === '' && mark.getAttribute('aria-hidden') === 'true',
    'and it is decorative, because the name beside it is text');

  const words = brand && brand.querySelector('.brand-words');
  const name = words && words.querySelector('b');
  const tag = words && words.querySelector('small');
  ok(!!name && name.textContent.trim() === 'ARS Solartech', 'the name is real text', name && name.textContent.trim());
  ok(!!tag && tag.textContent.trim() === 'All Renewable Solutions', 'and so is the line under it',
    tag && tag.textContent.trim());
  ok(!/dashboard-brand\.png/.test(html), 'the baked-wordmark image is gone from the page');
  ok(d.querySelectorAll('.brand img').length === 1, 'no second image is swapped in for the other theme');
  // A light PNG and a dark PNG were in the tree together for a while, picked by
  // theme in the painter. Both are gone: one name, one colour source.
  ok(!/dashboard-brand(-dark)?\.png/.test(html + app + css),
    'no baked wordmark, light or dark, is referenced anywhere');
  ok(!/data-(light|dark)-src/.test(html + app), 'the page no longer carries a second src per theme');
  ok(!/\.brand-mark/.test(app) && !/sidebarLogo/.test(app),
    'the theme painter has no logo to swap when the theme changes');
  ok(d.querySelectorAll('.brand-words b, .brand-words small').length === 2,
    'exactly the two lines of the name, nothing hidden or duplicated');

  const gate = d.querySelector('.gate-logo');
  ok(!!gate && gate.getAttribute('src') === 'ars-logo-full.png', 'the sign-in gate still uses the full lockup');
  ok(gate && gate.getAttribute('alt') === 'ARS Solartech - All Renewable Solutions',
    'and keeps its full alt text, because there it is the only name');
  ok(!/\.brand-mark\s*\{/.test(css) && !/class="brand-mark"/.test(html), 'no leftover rule points at the old image');
  ok(/\.brand-sun\s*\{[^}]*height:\s*62px/s.test(css), 'the mark is sized in CSS, not in the artwork');
  ok(/@media\s*\(max-width:\s*900px\)/.test(css) && /@media\s*\(max-width:\s*640px\)/.test(css)
    && /@media\s*\(max-width:\s*520px\)/.test(css)
    && /@media\s*\(max-width:\s*380px\)/.test(css), 'the four phone/tablet breakpoints are still there');
  // The mark is as tall here as it was inside the old baked lockup, which drew it
  // at 68px image height * (222 - 4) / 239 rows. Going back to text had shrunk it
  // to 46px, which is what "the logo looks small now" was reporting.
  const oldLockupMark = Math.round((68 * (222 - 4)) / 239);
  ok(oldLockupMark === 62, 'the baked lockup really did show the mark at 62px', oldLockupMark + 'px');
  // One number for both headers now: the brand block and the topbar are the two
  // halves of the same line across the top of the app, so they share a height.
  // 76px: the 62px mark plus its padding, and no more. 88px was a strip that read
  // as a banner rather than a header ("strip size height zyada badi ho gayi").

  const head = css.match(/--head-h:\s*(\d+)px/);
  ok(head && Number(head[1]) === 76, 'the header height is one number, and it is 76px', head && head[1]);
  ok(/\.brand\s*\{[^}]*height:\s*var\(--head-h\)/s.test(css), 'so the desktop strip takes that height');
  ok(/\.topbar\s*\{[^}]*height:\s*var\(--head-h\)/s.test(css),
    'and the topbar takes the same one, so the two hairlines meet instead of stepping');
  const sunAt = [
    [/@media\s*\(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/, 44],
    [/@media\s*\(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/, 33],
    [/@media\s*\(max-width:\s*380px\)\s*\{([\s\S]*?)\n\}/, 31],
  ];
  for (const [re, want] of sunAt) {
    const hit = re.exec(css);
    const size = hit && new RegExp(`\\.brand-sun\\s*\\{[^}]*height:\\s*${want}px`).test(hit[1]);
    ok(!!size, `the mark stays ${want}px at that breakpoint`);
  }

  // Nothing further down the sheet may reset the brand's size. A later rule with
  // the same selector used to set height 52px for the phone strip and quietly won,
  // which is the "override" this check exists to stop coming back.
  // The responsive section is the part of the sheet that loads after the brand
  // section, so a rule in it wins on equal specificity. Only those are suspects.
  const lateStart = css.indexOf('@media (max-width: 1280px)');
  ok(lateStart > 0, 'the responsive section is still a separate part of the sheet');
  const brandRules = [...css.matchAll(/\.brand\s*\{([^}]*)\}/g)]
    .filter((m) => m.index > lateStart)
    .map((m) => m[1].trim());
  ok(brandRules.length > 0, 'the phone strip still has its own rules', brandRules.length + ' rules');
  const forbidden = /(?:^|;|\s)(height|width|max-width|min-width|font-size|gap)\s*:/;
  const offenders = brandRules.filter((body) => forbidden.test(body));
  ok(offenders.length === 0, 'and none of them overrides a size owned by the brand section',
    offenders.length ? offenders.join(' | ') : 'no later height/width/gap');
  const frames = brandRules.every((b) => /padding|border|background|overflow|flex/.test(b));
  ok(frames, 'they only redraw the strip frame (padding, border, background)');
  ok(/@media \(max-width: 900px\)[\s\S]{0,600}?\.brand \{ padding: 0 8px 0 0; border: 0;/.test(css),
    'the phone strip is still borderless with no sidebar background');
}

console.log('\nthe name takes its colour from the theme');
{
  ok(/\.brand-words b\s*\{[^}]*color:\s*var\(--text\)/s.test(css), 'the name is --text');
  ok(/\.brand-words small\s*\{[^}]*color:\s*var\(--text-2\)/s.test(css), 'the line under it is --text-2');
  ok(/--head-h:\s*76px/.test(css), 'the desktop strip is 76px - the mark plus 6px of air');
}

console.log('\nand it is readable on both sidebars, by the numbers');
{
  // The two palettes are explicit: `html[data-theme="dark"]` and
  // `html[data-theme="light"]`. Reading the tokens out of each block is the only
  // honest way to answer "is the name visible on that sidebar" without a browser.
  const palette = (theme) => {
    const at = css.indexOf(`html[data-theme="${theme}"] {`);
    if (at < 0) return '';
    return css.slice(at, css.indexOf('\n}', at));
  };
  const tokenIn = (block, prop) => {
    const hit = new RegExp(`${prop}\\s*:\\s*([^;]+);`).exec(block);
    return hit ? hit[1].trim() : '';
  };
  const hexes = (text) => (String(text).match(/#[0-9a-fA-F]{6}/g) || []);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lum = (c) => c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (fg, bg) => {
    const [a, b] = [lum(rgb(fg)), lum(rgb(bg))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  };

  for (const theme of ['dark', 'light']) {
    const block = palette(theme);
    const text = hexes(tokenIn(block, '--text'))[0];
    const text2 = hexes(tokenIn(block, '--text-2'))[0];
    const sidebar = hexes(tokenIn(block, '--sidebar-bg'));
    ok(!!text && !!text2 && sidebar.length > 0, `${theme}: the tokens exist`,
      `${text} / ${text2} on ${sidebar.join(' ')}`);
    if (!text || !text2 || !sidebar.length) continue;
    // The sidebar is a gradient, so the honest number is its worst end for this
    // text: the lightest stop under white words, the darkest under dark ones.
    const worst = sidebar.reduce((acc, stop) => Math.min(acc, ratio(text, stop)), Infinity);
    const worst2 = sidebar.reduce((acc, stop) => Math.min(acc, ratio(text2, stop)), Infinity);
    ok(worst >= 4.5, `${theme}: the name is ${worst.toFixed(1)}:1 against the sidebar`, 'needs 4.5:1');
    ok(worst2 >= 4.5, `${theme}: the line under it is ${worst2.toFixed(1)}:1`, 'needs 4.5:1');
  }
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
