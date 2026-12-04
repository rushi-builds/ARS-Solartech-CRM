/**
 * The first paint is never a white page.
 *
 * The gate and the shell both start hidden, so anything that stopped the app
 * from booting left an empty white room - which is exactly what "site is not
 * opening" looks like from the outside. index.html now carries a card that is
 * painted before any script, the app removes it as soon as it has something,
 * and a failure turns it into the reason plus a Reload.
 *
 * These checks execute the real page, because the point is what a browser does
 * with it, not what the string says.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
let bad = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

console.log('the page carries a card that is painted before any script');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/' });
  const d = dom.window.document;
  const card = d.getElementById('boot');
  ok(!!card, 'the boot card is in the HTML');
  ok(card && !card.hasAttribute('hidden'), 'and it is visible, not hidden');
  ok(/Opening your workspace/.test(card ? card.textContent : ''), 'with words on it, not a spinner alone');
  ok(!!d.getElementById('bootReload'), 'and a Reload of its own');
  const head = html.slice(0, html.indexOf('</head>'));
  ok((html.match(/<script src="app\.js/g) || []).length === 1, 'the app is one script tag');
  ok(html.indexOf('id="boot"') < html.indexOf('<script src="app.js"'),
    'and the card is on the page before that script is even fetched');
  ok(/media="print"[\s\S]{0,80}fonts\.googleapis\.com/.test(head),
    'the Google font sheet no longer blocks the first paint');
  ok(/__arsBootFail/.test(html), 'there is a watchdog that can report a failure');
}

console.log('\na signed-out visitor sees the gate, never a white room');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.fetch = async (path) => (String(path).includes('/api/bootstrap')
    ? { ok: false, status: 401, json: async () => ({ error: 'unauthorized', needsSetup: false }) }
    : { ok: true, status: 200, json: async () => ({}) });
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  await new Promise((r) => setTimeout(r, 600));
  const d = window.document;
  const gate = d.getElementById('gate');
  ok(!!gate && !gate.hidden, 'the gate is up');
  const card = d.getElementById('boot');
  ok(!card || card.classList.contains('gone'), 'and the boot card has stepped aside');
}

console.log('\nwhen the server answers badly, the card says why instead of going blank');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.fetch = async (path) => (String(path).includes('/api/bootstrap')
    ? { ok: false, status: 500, json: async () => ({ error: 'boom', message: 'Internal error' }) }
    : { ok: true, status: 200, json: async () => ({}) });
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  // Long enough for the grace the watchdog gives a failure before it paints it.
  await new Promise((r) => setTimeout(r, 1500));
  const d = window.document;
  const card = d.getElementById('boot');
  ok(!!card, 'the card is still on screen, so the page is not white');
  const why = d.getElementById('bootWhy');
  ok(!!why && !why.hidden, 'the reason is shown');
  ok(why && /500/.test(why.textContent), 'and it is the real one, with the status', why ? why.textContent : '');
  const reload = d.getElementById('bootReload');
  ok(!!reload && !reload.closest('#bootActs').hidden, 'Reload is offered');
  const gate = d.getElementById('gate');
  ok(!!gate && gate.hidden, 'and the app did not pretend to be signed out');
  const line = d.getElementById('bootLine');
  ok(line && /did not open/.test(line.textContent), 'the heading names what happened, not a code');
}

console.log('\nthe watchdog can be told, and says it once - after a beat');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  const d = window.document;
  ok(typeof window.__arsBootFail === 'function', 'the page exposes one way to fail');
  window.__arsBootFail('app.js did not load.');
  // A failure is announced after a short grace, not on the spot: the card used
  // to flash its alarm for a second on an ordinary reload, over a page that was
  // about to be fine.
  ok(!d.querySelector('#boot').classList.contains('failed'), 'the alarm does not fire in the same breath');
  ok(/Opening your workspace/.test(d.getElementById('bootLine').textContent), 'the card still says it is opening');
  await new Promise((r) => setTimeout(r, 1200));
  const why = d.getElementById('bootWhy');
  const line = d.getElementById('bootLine');
  ok(why && !why.hidden && /app\.js did not load/.test(why.textContent), 'and the real message survives intact',
    why ? why.textContent : '');
  ok(line && /did not open/.test(line.textContent), 'with a plain heading above it');
  const ring = d.querySelector('#boot .boot-ring');
  ok(ring && ring.style.display === 'none', 'and the spinner stops, because nothing is coming');
  // Once the app is up, a later error belongs to a toast, not the boot card.
  window.__arsBootDone = true;
  const before = why.textContent;
  window.__arsBootFail('something later');
  await new Promise((r) => setTimeout(r, 1200));
  ok(why.textContent === before, 'a failure after boot does not rewrite the card');
}

console.log('\na failure that clears itself never reaches the card');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  const d = window.document;
  // The shape of the bug the shop reported: something says "failed", the app
  // then paints within the second, and the card flashed an alarm at the person
  // on the way to the sign-in screen.
  window.__arsBootFail('app.js did not load. This is usually a deploy that is still finishing - press Reload in a moment.');
  await new Promise((r) => setTimeout(r, 300));
  window.__arsBootDone = true;
  window.document.getElementById('boot').classList.add('gone');
  await new Promise((r) => setTimeout(r, 1300));
  ok(!d.getElementById('bootWhy') || d.getElementById('bootWhy').hidden || d.getElementById('boot').classList.contains('gone'),
    'a boot that finishes inside the grace leaves no alarm behind');
  ok(!d.getElementById('boot').classList.contains('failed'), 'the card never turned into the failed state');
}

console.log('\nonly our own script is ever blamed');
{
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  const d = window.document;
  const blame = async (tag) => {
    tag.dispatchEvent(new window.Event('error', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 1150));
    const failed = d.getElementById('boot').classList.contains('failed');
    // Reset for the next case.
    d.getElementById('boot').classList.remove('failed');
    if (d.getElementById('bootWhy')) d.getElementById('bootWhy').hidden = true;
    return failed;
  };
  // A third party's script - the font sheet, an extension's - is not this app.
  const other = d.createElement('script');
  other.setAttribute('src', 'https://accounts.google.example/gsi/client');
  d.body.appendChild(other);
  ok(!(await blame(other)), 'a third-party script failing is not "app.js did not load"');

  // And a script that already ran cannot be described as "did not load".
  window.__arsAppLoaded = true;
  const mine = d.createElement('script');
  mine.setAttribute('src', 'app.js?v=abc123');
  d.body.appendChild(mine);
  ok(!(await blame(mine)), 'a script that already ran is never called missing');

  // The real case still reports, because nothing ran and nothing painted.
  window.__arsAppLoaded = false;
  const real = d.createElement('script');
  real.setAttribute('src', 'app.js?v=deadbeef');
  d.body.appendChild(real);
  ok(await blame(real), 'while our script never arriving still says so');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
