/**
 * The screen says which floor, once.
 *
 * A person who works two departments used to be printed as "Production ·
 * Dispatch" everywhere a single department fit: on every team tile, on their
 * profile, in the middle of the Access card. On a page that is already grouped
 * by department it is a second answer to a question the page just answered, and
 * it makes one person look like two.
 *
 * The card now says the floor it is standing on. The screen that really is about
 * the person (their profile, the directory) names the primary department and puts
 * every extra floor in a chip beside it. And the Access card says, in one line,
 * what the ticks under it are about to change - one list per person, one rule per
 * floor - because that difference only ever shows up when somebody works two.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

let bad = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const dom = new JSDOM(html, { url: 'https://x.test/', runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
const script = window.document.createElement('script');
script.textContent = appJs;
window.document.body.appendChild(script);
await new Promise((r) => setTimeout(r, 250));

const SAURABH = { sub: 'u9', name: 'Saurabh', email: 'saurabh@ars.test', role: 'editor',
  dept: 'Production', depts: ['Production', 'Dispatch'], active: 1 };
const SOLO = { sub: 'u2', name: 'Meera', email: 'meera@ars.test', role: 'editor', dept: 'Design', active: 1 };

console.log('one person, two floors - on a card');
{
  const tags = window.eval(`deptTagsOf(${JSON.stringify(SAURABH)})`);
  ok(/Production/.test(tags), 'the primary department is in plain words');
  ok(/dept-chip/.test(tags) && /Dispatch/.test(tags), 'the second floor is a chip beside it');
  ok(!/Production[^<]*·[^<]*Dispatch/.test(tags.replace(/<[^>]+>/g, '')), 'and not two departments joined by a dot',
    tags);
  const only = window.eval(`deptTagsOf(${JSON.stringify(SAURABH)}, 'Dispatch')`);
  ok(only === 'Dispatch', 'asking for one floor prints that floor alone', only);
  const none = window.eval(`deptTagsOf({ sub: 'u3', dept: '' })`);
  ok(none === '', 'and no department prints nothing, not a stray chip');
  ok(/dept-chip/.test(window.eval(`deptTagsOf(${JSON.stringify(SOLO)})`)) === false,
    'a one-floor person gets no chip at all');
}

console.log('\nthe team list: each card names the floor it is drawn on');
{
  window.eval(`
    S.d = S.d || {};
    S.d.me = { sub: 'u1', name: 'Owner', role: 'owner' };
    S.d.users = ${JSON.stringify([SAURABH, SOLO])};
    S.d.meta = { depts: ['Production', 'Dispatch', 'Design'] };
    S.d.directory = [];
  `);
  const out = window.eval(`teamSummaryCard([])`);
  const doc = new JSDOM(`<body>${out}</body>`).window.document;
  const groups = [...doc.querySelectorAll('.team-group')];
  const prod = groups.find((g) => /Production/.test(g.querySelector('.team-group-name').textContent));
  const dispatch = groups.find((g) => /Dispatch/.test(g.querySelector('.team-group-name').textContent));
  ok(!!prod && !!dispatch, 'Saurabh is on both lists');
  const prodTile = prod && [...prod.querySelectorAll('.person-tile')].find((t) => /Saurabh/.test(t.textContent));
  const dispTile = dispatch && [...dispatch.querySelectorAll('.person-tile')].find((t) => /Saurabh/.test(t.textContent));
  ok(!!prodTile && /Editor · Production/.test(prodTile.textContent), 'in Production it says Production',
    prodTile ? prodTile.textContent.replace(/\s+/g, ' ').trim() : 'missing');
  ok(!!dispTile && /Editor · Dispatch/.test(dispTile.textContent), 'in Dispatch it says Dispatch',
    dispTile ? dispTile.textContent.replace(/\s+/g, ' ').trim() : 'missing');
  ok(!!dispTile && !/Production/.test(dispTile.textContent), 'and neither card repeats the other floor');
  const designTile = groups.find((g) => /Design/.test(g.querySelector('.team-group-name').textContent))
    .querySelector('.person-tile');
  ok(/Editor · Design/.test(designTile.textContent), 'a one-floor person reads the same way');
}

console.log('\nthe Access card says what the ticks will change');
{
  window.eval(`
    S.d.me = { sub: 'u1', name: 'Owner', role: 'owner', accessControl: true };
    S.d.users = ${JSON.stringify([SAURABH, SOLO])};
    S.d.meta = { depts: ['Production', 'Dispatch', 'Design'] };
    S.d.settings = { access: { editor: ['order', 'des'], owner: ['order'] }, accessPeople: {}, accessDept: {},
      accessCustom: [], company: {}, notify: {} };
    S.d.capabilities = { users: true };
    S.accessUI = { dept: 'Production', sub: 'u9', draft: null };
  `);
  const one = window.eval('accessCardHtml(true, true)');
  ok(/One list for this person/.test(one), 'selecting a person says it is their one list');
  ok(/apply in Production and Dispatch alike/.test(one), 'and names the floors it covers', '');
  ok(/access-scope/.test(one), 'in a line of its own, in the quiet style');
  ok(/dept-chip/.test(one), 'with the second floor chipped in the name line too');

  window.eval(`S.accessUI = { dept: 'Production', sub: '', draft: null };`);
  const all = window.eval('accessCardHtml(true, true)');
  ok(/One rule for this floor/.test(all), 'selecting All says it is one floor\'s rule');
  ok(/only Production is affected/.test(all), 'and which floor', '');
  ok(!/One list for this person/.test(all), 'and never the person wording');

  window.eval(`S.accessUI = { dept: 'Design', sub: 'u2', draft: null };`);
  window.eval(`S.d.users = ${JSON.stringify([SAURABH, SOLO])};`);
  ok(/apply wherever they work/.test(window.eval('accessCardHtml(true, true)')),
    'a one-floor person gets the short line, not an "alike"');
}

console.log('\nthe chip is a chip, not a sentence');
{
  ok(/\.dept-chip\s*\{[^}]*border-radius:\s*999px/.test(css), 'it is drawn as a pill');
  ok(/\.dept-chip\s*\{[^}]*font-size:\s*10px/.test(css), 'small enough to sit inside a tile line');
  ok(/\.dept-also \.dept-chip/.test(css), 'and it lines up in the directory\'s "also ..." line');
  ok(/\.access-scope/.test(css), 'the Access line has its own quiet style');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
