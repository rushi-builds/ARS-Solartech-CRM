/**
 * The screen a tab opens, painted twice.
 *
 * `patchHtml` decides whether a repaint writes clean or patches. It counted the
 * two sides differently - `host.children.length` (elements) compared against
 * `next.children.length` (elements), then wrote every *childNode*, whitespace
 * text included. A template that begins with a newline therefore left the host
 * holding one more node than the thing it was compared against, so the counts
 * never matched: the first paint wrote the markup and remembered it, and every
 * later paint of the same screen took the "nothing in common" branch. That
 * branch wrote nodes without importing them, which *moved* them out of the
 * detached template - so the next call found an empty template, `children
 * .length` was 0, and the host was replaced with nothing.
 *
 * What the shop saw: Sales & CRM -> Enquiries drew the tab bar and an empty
 * body, and the repaint after the list arrived drew the bar alone. The page had
 * one row in it the whole time. This file paints a real host twice and asserts
 * the screen survives the second paint - the failure that a markup-reading
 * smoke cannot see, because the markup was always right.
 */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const app = readFileSync('public/app.js', 'utf8');

/**
 * The three paint functions, lifted out of app.js exactly as they ship.
 *
 * Sliced by their own definitions rather than re-implemented here: a copy would
 * pass this smoke for years while the file it copies drifted, which is the
 * failure mode these tests exist to prevent.
 */
function lift(name) {
  const start = app.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} is not in app.js`);
  // Walk the braces from the body so the slice ends at the function's own `}`.
  let depth = 0;
  let i = app.indexOf('{', start);
  const from = i;
  for (; i < app.length; i += 1) {
    if (app[i] === '{') depth += 1;
    else if (app[i] === '}') {
      depth -= 1;
      if (depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error(`${name} has no closing brace`);
}

const dom = new JSDOM('<!doctype html><html><body><div id="view"></div></body></html>', {
  runScripts: 'outside-only',
});
const { window } = dom;
const { document } = window;

const script = `${lift('openingTag')}\n${lift('isControl')}\n${lift('patchNode')}\n${lift('patchChildren')}\n${lift('patchHtml')}
window.__paint = function (html) { patchHtml(document.getElementById('view'), html); };`;

window.eval(script);

/** A page shaped like the ones the app builds: newlines before and after. */
const page = (rows) => `
  <div class="dash-bar">
    <div class="dash-tabs"><button class="dash-tab">Overview</button><button class="dash-tab on">Enquiries</button></div>
  </div>
  <div class="dash-body">
    ${rows.map((r) => `<div class="sales-row" data-act="lead-open">${r}</div>`).join('') || '<div class="empty">Loading enquiries…</div>'}
  </div>
`;

console.log('\na page paints, then paints again');
{
  // The empty state first, exactly as the tab opens: the list is a request.
  window.__paint(page([]));
  const host = document.getElementById('view');
  const afterFirst = host.innerHTML.length;
  ok(afterFirst > 0, 'the first paint writes the screen', `${afterFirst} B`);
  ok(host.querySelectorAll('.dash-tab').length === 2, 'and the tab bar is in it');
  ok(document.querySelectorAll('[data-act="lead-open"]').length === 0,
    'with the loading sentence, because the list has not arrived');

  // The list arrives and the next render patches the same screen in place.
  window.__paint(page(['Ramesh Patil', 'Sneha Kulkarni']));
  ok(document.querySelectorAll('[data-act="lead-open"]').length === 2,
    'the row that arrived is on screen', `${document.querySelectorAll('[data-act="lead-open"]').length} rows`);
  ok(host.textContent.includes('Ramesh Patil'), 'and it is the row the server sent');
  ok(host.querySelectorAll('.dash-tab').length === 2, 'and the tab bar survived the patch');

  // The poll repaints with the same markup: this is the third paint, and it is
  // the one that used to blank the page.
  window.__paint(page(['Ramesh Patil', 'Sneha Kulkarni']));
  ok(document.querySelectorAll('[data-act="lead-open"]').length === 2,
    'a repaint of the same screen keeps it', `${document.querySelectorAll('[data-act="lead-open"]').length} rows`);
  ok(host.querySelectorAll('.dash-tab').length === 2, 'and keeps the bar with it');
  ok(host.innerHTML.length > 0, 'the host is not blanked', `${host.innerHTML.length} B`);
}

console.log('\nthe counting rule is one rule');
{
  // The two sides are counted in the same nodes. If somebody writes the
  // comparison back as `children.length`, this catches it before a screen does.
  const body = app.slice(app.indexOf('function patchHtml('), app.indexOf('function refreshBlocks('));
  ok(/host\.childNodes\.length !== next\.childNodes\.length/.test(body),
    'patchHtml counts childNodes on both sides, the same way it writes them');
  // The prose above patchHtml names the old comparison on purpose, so the check
  // reads the code, not the comments: the broken form is only broken as code.
  const code = body.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  ok(!/host\.children\.length !== next\.children\.length/.test(code),
    'and never compares elements on one side against nodes on the other');
  // Written nodes go through importNode: the detached template is a source, not
  // a donor. Writing them directly emptied it and the next call saw a blank.
  ok(/Array\.from\(next\.childNodes\)\.map\(\(n\) => document\.importNode\(n, true\)\)/.test(body),
    'and what it writes is imported, not moved out of the template');
}

console.log(`\n${fails.length ? fails.length + ' failed' : 'all checks passed'}`);
process.exit(fails.length ? 1 : 0);
