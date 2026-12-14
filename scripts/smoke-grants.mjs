/**
 * Management people can cover several departments with one personal access list.
 * Legacy per-department grants remain readable until the admin edits that list;
 * assignment, alerts and other people's department rules remain independent.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

let bad = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { bad += 1; console.log(`  FAIL ${label}${extra ? '  ' + extra : ''}`); }
};

/* ── 1. the rule ─────────────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'ars-grants-'));
const root = process.cwd().replace(/\\/g, '/');
writeFileSync(join(dir, 'entry.ts'), `
  export { capabilities, grantsFor } from '${root}/src/db';
  export { DEFAULT_ACCESS } from '${root}/src/plan';
`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, platform: 'node', format: 'esm',
  outfile: join(dir, 'entry.mjs'), logLevel: 'error' });
const { capabilities, grantsFor, DEFAULT_ACCESS } = await import('file://' + join(dir, 'entry.mjs'));
rmSync(dir, { recursive: true, force: true });

const A = DEFAULT_ACCESS;
const saurabh = { sub: 'u9', email: null, name: 'Saurabh', role: 'editor', dept: 'Management',
  depts: '["Management","Production"]', active: 1 };
const control = { sub: 'u5', email: null, name: 'Priya', role: 'editor', dept: 'Production', active: 1 };
const GRANTS = { u9: { Production: ['ps', 'pf'] } };

console.log('a granted floor answers with its own ticks, for that one person');
{
  ok(capabilities({ ...saurabh, depts: '["Management"]' }, A, {}, [], {}, {}).ps === false,
    'Management on its own does no production work');
  ok(capabilities(saurabh, A, {}, [], {}, {}).ps === true,
    'and standing on a floor without a grant still follows that floor\'s rule, as it always did');
  const caps = capabilities(saurabh, A, {}, [], {}, GRANTS);
  ok(caps.ps === true && caps.pf === true, 'with a grant, exactly what was ticked');
  ok(caps.dsp === false && caps.mat === false, 'and nothing that was not');
  ok(capabilities(control, A, {}, [], {}, GRANTS).ps === true,
    'the floor\'s own people are unaffected by somebody else\'s grant');
  const rules = grantsFor(saurabh, { Production: ['ps', 'pf', 'dsp'] }, GRANTS);
  ok(JSON.stringify(rules.Production) === JSON.stringify(['ps', 'pf']),
    'the grant stands in for the floor rule, it does not add to it', JSON.stringify(rules.Production));
  ok(grantsFor(control, { Production: ['ps'] }, GRANTS).Production.join() === 'ps',
    'and a grant for a floor this person does not work says nothing');
  const stranger = { ...saurabh, depts: '["Management"]' };
  ok(capabilities(stranger, A, {}, [], {}, GRANTS).ps === false,
    'a grant alone does not put somebody on a floor: the account has to be on it');
}

/* ── 2. the screen ───────────────────────────────────────────── */
const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const page = async (state = '') => {
  const dom = new JSDOM(html, { url: 'https://x.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  const net = { puts: [], gets: 0 };
  // A small stand-in for the Worker: a settings save keeps what it was sent, and
  // writes the granted departments onto the account the way the server does, so
  // the screen after a save is the screen the server would answer with.
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (method === 'PUT' && url.includes('/api/settings')) {
      net.puts.push(body);
      const cur = window.eval('S.d.settings || {}');
      const next = { ...cur, ...body };
      if (body && body.accessGrants) {
        window.eval(`S.d.users = (S.d.users || []).map((u) => {
          let floors = [];
          try { floors = JSON.parse(u.depts || '[]'); } catch { floors = []; }
          if (!Array.isArray(floors)) floors = [];
          const mine = (${JSON.stringify(body.accessGrants)}[u.sub]) || {};
          for (const d of Object.keys(mine)) {
            if (!floors.some((x) => String(x).toLowerCase() === d.toLowerCase())) floors.push(d);
          }
          return { ...u, depts: JSON.stringify(floors) };
        })`);
      }
      window.eval(`S.d.settings = ${JSON.stringify(next)};`);
      return { ok: true, status: 200, json: async () => ({ revision: '2', seq: 2, changes: { settings: true }, settings: next }) };
    }
    if (method === 'GET' && url.includes('/api/bootstrap')) {
      net.gets += 1;
      return { ok: true, status: 200, json: async () => window.eval('S.d') };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  window.__net = net;
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  await new Promise((r) => setTimeout(r, 250));
  if (state) window.eval(state);
  return window;
};

console.log('\nthe team list: one card, under Management, with the other floors beneath it');
{
  const window = await page(`
    S.d = S.d || {};
    S.d.me = { sub: 'u1', name: 'Owner', role: 'owner' };
    S.d.users = [
      { sub: 'u9', name: 'Saurabh', email: 's@ars.test', role: 'editor', dept: 'Management',
        depts: '["Management","Production","Dispatch"]', active: 1 },
      { sub: 'u5', name: 'Priya', email: 'p@ars.test', role: 'editor', dept: 'Production', active: 1 },
    ];
    S.d.meta = { depts: ['Management', 'Production', 'Dispatch'] };
  `);
  const out = window.eval('teamSummaryCard([])');
  const d = new JSDOM(`<body>${out}</body>`).window.document;
  const groups = [...d.querySelectorAll('.team-group')];
  const tiles = [...d.querySelectorAll('.person-tile')];
  ok(tiles.length === 2, 'two people, two cards', String(tiles.length));
  const mgmt = groups.find((g) => /Management/.test(g.querySelector('.team-group-name').textContent));
  ok(!!mgmt && /Saurabh/.test(mgmt.textContent), 'Saurabh is drawn under Management');
  const cards = tiles.filter((t) => /Saurabh/.test(t.textContent));
  ok(cards.length === 1, 'once, not once per department', String(cards.length));
  ok(cards[0].querySelectorAll('.dept-chip').length === 2, 'with his other two departments chipped under his name');
  ok(/Production/.test(cards[0].textContent) && /Dispatch/.test(cards[0].textContent),
    'and both of them are named', cards[0].textContent.replace(/\s+/g, ' ').trim());
  ok(/2 people in 2 departments/.test(out), 'the title counts people and departments, not cards',
    (/<h3>([^<]+)</.exec(out) || [])[1]);
}

console.log('\nthe Access card: one list shared by every department');
{
  const window = await page(`
    S.d = S.d || {};
    S.d.me = { sub: 'u1', name: 'Owner', role: 'owner', accessControl: true };
    S.d.users = [
      { sub: 'u9', name: 'Saurabh', email: 's@ars.test', role: 'editor', dept: 'Management',
        depts: '["Management","Production","Dispatch"]', active: 1 },
    ];
    S.d.meta = { depts: ['Management', 'Production', 'Dispatch', 'Design'] };
    S.d.accessPersonCaps = { u9: ['ps', 'pf', 'page_dashboard', 'page_production'] };
    S.d.capabilities = { users: true, settings: true };
    S.d.settings = {
      access: { editor: ['order', 'ps', 'pf'], owner: ['order'] },
      accessPeople: {}, accessDept: { Production: ['ps'] }, accessGrants: { u9: { Production: ['ps', 'pf'] } },
      accessCustom: [], company: {}, notify: {},
    };
    S.accessUI = { dept: 'Management', sub: 'u9', scope: '', draft: null };
  `);
  const own = window.eval('accessCardHtml(true, true)');
  const d = new JSDOM(`<body>${own}</body>`).window.document;
  const pills = [...d.querySelector('.grant-row').querySelectorAll('.dept-pill')];
  ok(pills.map((c) => c.querySelector('.pill-name').textContent.trim()).join('|') === 'Management|Production|Dispatch',
    'one pill per department: his own first, then the floors given to him',
    pills.map((c) => c.textContent.trim()).join('|'));
  ok(pills[0].classList.contains('is-on'), 'his own department is open by default');
  ok(pills.every((c) => !!c.querySelector('.pill-dot')),
    'and every pill carries the little circle that decides the card');
  ok(!!d.querySelector('[data-grant-pick]'), 'and there is a way to give him another one');
  ok(/one access list for all departments/.test(d.querySelector('.access-scope').textContent),
    'the line explains the shared access list',
    d.querySelector('.access-scope').textContent);

  // Picking a granted floor switches the ticks to that floor's grant.
  window.eval(`S.accessUI.scope = 'Production';`);
  const prodHtml = window.eval('accessCardHtml(true, true)');
  const p2 = new JSDOM(`<body>${prodHtml}</body>`).window.document;
  const onPill = [...p2.querySelectorAll('.dept-pill')]
    .find((c) => /Production/.test(c.querySelector('.pill-name').textContent));
  ok(onPill && onPill.classList.contains('is-on'), 'the slipped-to floor is the one that is open');
  ok(/one access list for all departments/.test(p2.querySelector('.access-scope').textContent),
    'and the same list is shown on each chip', p2.querySelector('.access-scope').textContent);
  const ticked = (doc) => [...doc.querySelectorAll('[data-access-tick]')].filter((b) => b.checked)
    .map((b) => b.dataset.accessTick).sort().join(',');
  // Production's own ticks live on the Production floor's tab now, so the panel
  // has to be on that page before it can show them.
  const prodPage = (window.eval("S.accessUI.page = 'page_production'"), window.eval('accessCardHtml(true, true)'));
  const p3 = new JSDOM(`<body>${prodPage}</body>`).window.document;
  ok(ticked(p3) === 'pf,ps', 'the boxes show the server effective access on every chip', ticked(p3));
  ok(!!p2.querySelector('[data-act="access-grant-off"]'), 'and the floor can be taken back');
  ok(/\.dept-pill/.test(css) && /\.pill-dot\.is-on::after/.test(css),
    'the circle fills when it is picked, and animates there');

  // A floor that has been added but never ticked shows the floor's own rule as a
  // starting point, and saving nothing on it means nothing - "only Production".
  const empty = await page(`
    S.d = S.d || {};
    S.d.me = { sub: 'u1', name: 'Owner', role: 'owner', accessControl: true };
    S.d.users = [
      { sub: 'u9', name: 'Saurabh', email: 's@ars.test', role: 'editor', dept: 'Management',
        depts: '["Management","Production"]', active: 1 },
    ];
    S.d.meta = { depts: ['Management', 'Production'] };
    S.d.accessPersonCaps = { u9: ['ps', 'page_production'] };
    S.d.capabilities = { users: true, settings: true };
    S.d.settings = { access: { editor: ['order', 'ps'], owner: ['order'] }, accessPeople: {},
      accessDept: { Production: ['ps'] }, accessGrants: { u9: {} }, accessCustom: [], company: {}, notify: {} };
    // Production's own ticks live on its floor's tab.
    S.accessUI = { dept: 'Management', sub: 'u9', scope: 'Production', draft: null, page: 'page_production' };
  `);
  const fresh = new JSDOM(`<body>${empty.eval('accessCardHtml(true, true)')}</body>`).window.document;
  const freshTicked = [...fresh.querySelectorAll('[data-access-tick]')].filter((b) => b.checked)
    .map((b) => b.dataset.accessTick).sort().join(',');
  ok(freshTicked === 'ps', 'the shared list starts from the server effective access', freshTicked);
  empty.eval(`S.d.settings.accessPeople = { u9: [] };`);
  const none = new JSDOM(`<body>${empty.eval('accessCardHtml(true, true)')}</body>`).window.document;
  ok([...none.querySelectorAll('[data-access-tick]')].filter((b) => b.checked).length === 0,
    'and a saved empty list really is nothing, not "fall back to the rule"',
    none.querySelector('.acc-detail-h')?.textContent);
  const stillPill = [...none.querySelectorAll('.dept-pill')]
    .find((c) => /Production/.test(c.querySelector('.pill-name').textContent));
  ok(!!stillPill && stillPill.classList.contains('is-on'), 'while the floor itself is still on the card, open');

  // Two labelled rows, and the second one decides what the person's card shows.
  {
    const window = await page(`
      S.d = S.d || {};
      S.d.me = { sub: 'u1', name: 'Owner', role: 'owner', accessControl: true };
      S.d.users = [
        { sub: 'u9', name: 'Saurabh', email: 's@ars.test', role: 'editor', dept: 'Management',
          depts: '["Management","Production","Dispatch"]', active: 1 },
        { sub: 'u7', name: 'Meera', email: 'm@ars.test', role: 'editor', dept: 'Design',
          depts: '["Design"]', active: 1 },
      ];
      S.d.meta = { depts: ['Management', 'Production', 'Dispatch', 'Design', 'Store'] };
      S.d.accessPersonCaps = { u9: ['ps', 'dsp', 'page_dashboard'] };
      S.d.capabilities = { users: true, settings: true };
      S.d.settings = { access: { editor: ['order'], owner: ['order'] }, accessPeople: {},
        accessDept: {}, accessGrants: { u9: { Production: ['ps'], Dispatch: ['dsp'] } },
        profileDepts: { u9: ['Management', 'Production'] }, accessCustom: [], company: {}, notify: {} };
      S.accessUI = { dept: 'Management', sub: 'u9', scope: '', draft: null };
    `);
    const out = window.eval('accessCardHtml(true, true)');
    const d = new JSDOM(`<body>${out}</body>`).window.document;
    const rows = [...d.querySelectorAll('.grant-row')];
    ok(rows.length === 1, 'one row, not two lists of the same thing', String(rows.length));
    ok(/Departments/.test(rows[0].querySelector('.grant-label').textContent), 'labelled, beside the departments');
    ok(!/circles/i.test(d.querySelector('.access-person').textContent),
      'and no sentence explaining what a tick is');
    // The name above already says the role and where they sit - the departments
    // are the row below, so they are not chipped into the header as well.
    ok(!d.querySelector('.access-who .dept-tags') && !d.querySelector('.access-who .dept-chip'),
      'the header names the department once, not in chips');
    const dots = [...rows[0].querySelectorAll('.pill-dot')];
    ok(dots.map((c) => c.classList.contains('is-on')).join() === 'true,true,false',
      'the circles are filled for the ones the card shows', dots.map((c) => c.classList.contains('is-on')).join());
    ok(dots[2].getAttribute('aria-pressed') === 'false' && dots[0].getAttribute('aria-pressed') === 'true',
      'and each says its own state out loud');
    ok(/Show Dispatch on this person's card/.test(dots[2].getAttribute('aria-label')),
      'with a name a screen reader can read', dots[2].getAttribute('aria-label'));
    // Taking a department back is on the pill itself, for the granted ones.
    const xs = [...rows[0].querySelectorAll('.pill-x')];
    ok(xs.map((x) => x.dataset.dept).join('|') === 'Production|Dispatch',
      'the granted departments carry their own remove', xs.map((x) => x.dataset.dept).join('|'));
    ok(xs.every((x) => x.dataset.act === 'access-grant-off'), 'wired to the one removal path');
    ok(/\.pill-x/.test(css), 'and drawn small, on the pill');

    // The team card and the profile card both read that list, not the raw one.
    const team = new JSDOM(`<body>${window.eval('teamSummaryCard([])')}</body>`).window.document;
    const saurabhTile = [...team.querySelectorAll('.person-tile')]
      .find((t) => /Saurabh/.test(t.textContent));
    ok(/Management/.test(saurabhTile.textContent) && /Production/.test(saurabhTile.textContent),
      'the team card shows what was picked');
    ok(!/Dispatch/.test(saurabhTile.textContent), 'and not the one that was left off',
      saurabhTile.textContent.replace(/\s+/g, ' ').trim());
    window.eval(`S.d.settings.profileDepts = {};`);
    ok(/Dispatch/.test(window.eval('profileDeptTagsOf(S.d.users[0])')),
      'with no answer the card shows every department again');

    // "+ Department" is a real add, not a decoration: the grant is saved there
    // and then, the pill appears, and the name leaves the menu as "added".
    {
      window.eval('S.accessUI.scope = ""; S.accessUI.draft = null;');
      const before = window.__net.puts.length;
      window.eval(`
        const b = document.createElement('button');
        b.dataset.act = 'access-grant-add'; b.dataset.value = 'Store';
        document.body.appendChild(b); b.click(); b.remove();
      `);
      await wait(150);
      // The click is held on the card, like every other click on it: the record
      // moves when Save is pressed and not before.
      ok(window.__net.puts.length === before, 'adding a department waits for Save',
        `${before} -> ${window.__net.puts.length}`);
      ok(window.eval('accessUi().scope') === 'Store', 'and its ticks open underneath',
        window.eval('accessUi().scope'));
      ok(window.eval('!!accessStaged()'), 'the card is holding it, not the record');
      // This page has no dashboard to repaint, so Save is run with the repaint
      // held: the request is what this block is asking about.
      window.eval("window.__keepRender = render; render = () => {};");
      window.eval("ACTIONS['save-access']()");
      await wait(400);
      window.eval("render = window.__keepRender;");
      ok(window.__net.puts.length === before + 1, 'Save writes it once',
        `${before} -> ${window.__net.puts.length}`);
      const put = window.__net.puts[window.__net.puts.length - 1] || {};
      const grants = (put.accessGrants || {}).u9 || {};
      ok(Object.keys(grants).some((d) => d.toLowerCase() === 'store'),
        'the department is written as a grant', JSON.stringify(Object.keys(grants)));
      ok(JSON.stringify(grants.Store || grants.store) === '[]',
        'with nothing ticked in it yet - access is given, never assumed',
        JSON.stringify(grants.Store || grants.store));
      ok(/store/i.test(String(window.eval("(S.d.users.find((u) => u.sub === 'u9') || {}).depts"))),
        'the department is on the account too, which is what assignment and alerts read',
        String(window.eval("(S.d.users.find((u) => u.sub === 'u9') || {}).depts")));

      const picked = new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
      const storePill = [...picked.querySelectorAll('.dept-pill')]
        .find((p) => p.querySelector('.pill-name').textContent.trim() === 'Store');
      ok(!!storePill, 'the pill is in the row straight away');
      ok(!!storePill && storePill.classList.contains('is-on'), 'open, because its ticks are being set');
      ok(!!storePill && !!storePill.querySelector('.pill-x'), 'and removable, because it is now theirs');
      ok(!picked.querySelector('.is-new'), 'nothing is left looking half-added', 'is-new');
      const opts = [...picked.querySelectorAll('[data-grant-pick] .pick-opt')];
      const storeOpt = opts.find((o) => /Store/.test(o.textContent));
      ok(!!storeOpt && storeOpt.disabled, 'the menu keeps the name, disabled, so it cannot be added twice');
      ok(!!storeOpt && /- added/.test(storeOpt.textContent), 'and says why', storeOpt && storeOpt.textContent);
      const ownOpt = opts.find((o) => /Management/.test(o.textContent));
      ok(!!ownOpt && ownOpt.disabled, 'the department they already sit in is listed and disabled too');

      // Clicking an added name again does nothing except open it.
      const again = window.__net.puts.length;
      window.eval(`
        const b = document.createElement('button');
        b.dataset.act = 'access-grant-add'; b.dataset.value = 'Store';
        document.body.appendChild(b); b.click(); b.remove();
      `);
      await wait(100);
      ok(window.__net.puts.length === again, 'a second click on an added department writes nothing');
      ok(window.eval('accessUi().scope') === 'Store', 'it just opens it again');
    }

    // Nothing waits for the network: with every request left hanging, the pill is
    // still on the screen in the same click.
    {
      const frozen = await page(`
        S.d = S.d || {};
        S.d.me = { sub: 'u1', name: 'Owner', role: 'owner', accessControl: true };
        S.d.users = [
          { sub: 'u9', name: 'Saurabh', email: 's@ars.test', role: 'editor', dept: 'Management',
            depts: '["Management"]', active: 1 },
        ];
        S.d.meta = { depts: ['Management', 'Sales', 'Purchase'] };
        S.d.accessPersonCaps = { u9: ['page_dashboard'] };
        S.d.capabilities = { users: true, settings: true };
        S.d.settings = { access: { editor: ['order'], owner: ['order'] }, accessPeople: {},
          accessDept: {}, accessGrants: {}, profileDepts: {}, accessCustom: [], company: {}, notify: {} };
        S.accessUI = { dept: 'Management', sub: 'u9', scope: '', draft: null };
      `);
      frozen.eval('window.fetch = () => new Promise(() => {});');
      const out = frozen.eval(`
        const b = document.createElement('button');
        b.dataset.act = 'access-grant-add'; b.dataset.value = 'Purchase';
        document.body.appendChild(b); b.click(); b.remove();
        accessCardHtml(true, true);
      `);
      const frozenDoc = new JSDOM(`<body>${out}</body>`).window.document;
      const bought = [...frozenDoc.querySelectorAll('.dept-pill')]
        .find((p) => p.querySelector('.pill-name').textContent.trim() === 'Purchase');
      ok(!!bought, 'the pill is there before the server has answered');
      ok(frozen.eval('accessUi().scope') === 'Purchase', 'and its ticks are already open');
      ok(/purchase/i.test(String(frozen.eval("(S.d.users.find((u) => u.sub === 'u9') || {}).depts"))),
        'the account carries the department without waiting either',
        String(frozen.eval("(S.d.users.find((u) => u.sub === 'u9') || {}).depts")));
    }

    // One department is not a choice, so a single-department person gets no row.
    window.eval(`S.accessUI.sub = 'u7'; S.accessUI.scope = ''; S.accessUI.dept = 'Design';`);
    const single = new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
    ok(single.querySelectorAll('.grant-row').length === 1,
      'a one-department person gets the departments row only', String(single.querySelectorAll('.grant-row').length));
    ok(/\.grant-label/.test(css), 'and the rows carry their own label');
  }

  // The own-department view is the person's own list, as before.
  window.eval(`S.accessUI.scope = '';`);
  const ownAgain = new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
  ok(/one access list for all departments/.test(ownAgain.querySelector('.access-scope').textContent),
    'the person always has one shared list');
}

console.log('\na Management person has one list on every floor');
{
  const window = await page(`
    S.d = S.d || {};
    S.d.me = { sub: 'admin', name: 'Admin', role: 'admin', accessControl: true };
    S.d.users = [
      { sub: 'u9', name: 'Saurabh', role: 'editor', dept: 'Management',
        depts: '["Management","Production","Sales","Dispatch"]', active: 1 },
      { sub: 'u5', name: 'Priya', role: 'editor', dept: 'Production', active: 1 }
    ];
    S.d.meta = { depts: ['Management', 'Production', 'Sales', 'Dispatch'] };
    S.d.capabilities = { users: true, settings: true };
    S.d.settings = { access: { editor: [] }, accessPeople: {},
      accessDept: { Production: ['ps'] },
      accessGrants: { u9: { Production: ['ps'], Sales: ['lead'], Dispatch: ['dsp'] } },
      accessCustom: [], company: {}, notify: {} };
    S.d.accessPersonCaps = { u9: ['ps', 'lead', 'dsp', 'page_dashboard'] };
    S.accessUI = { dept: 'Management', sub: 'u9', scope: '', page: 'page_dashboard' };
  `);
  const snapshot = (dept, scope = '') => {
    window.eval(`S.accessUI.dept = ${JSON.stringify(dept)}; S.accessUI.scope = ${JSON.stringify(scope)};`);
    return new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
  };
  window.eval("accessStageBegin('another change'); S.d.settings.accessDept.Production = [];");
  let stale = snapshot('Management');
  ok(stale.querySelector('[data-access-page="page_dashboard"]').disabled &&
    /save or discard/i.test(stale.body.textContent), 'old server baseline cannot overwrite other unsaved permission changes', `${stale.querySelector('[data-access-page="page_dashboard"]')?.disabled} / ${stale.querySelector('.access-why')?.textContent}`);
  window.eval('accessDiscardStaged(true)');
  const mgmt = snapshot('Management');
  ok(mgmt.querySelector('[data-access-page="page_dashboard"]').checked, 'existing effective dashboard permission is ticked in Management');
  for (const dept of ['Production', 'Sales', 'Dispatch']) {
    const doc = snapshot(dept);
    const box = doc.querySelector('[data-access-page="page_dashboard"]');
    ok(box.checked && box.disabled, `${dept} shows the same tick, read-only`);
    ok(/edit under Management/i.test(doc.querySelector('.access-scope').textContent), `${dept} explains where to edit`);
  }
  snapshot('Management', 'Production');
  window.eval("applyPageTick('page_dashboard', false)");
  ok(!window.eval("S.d.settings.accessPeople.u9.includes('page_dashboard')"), 'unticking on a Management chip changes the shared list');
  for (const key of ['ps', 'lead', 'dsp']) {
    ok(window.eval(`S.d.settings.accessPeople.u9.includes(${JSON.stringify(key)})`), `unrelated legacy ${key} permission is preserved`);
  }
  for (const dept of ['Management', 'Production', 'Sales', 'Dispatch']) {
    const box = snapshot(dept).querySelector('[data-access-page="page_dashboard"]');
    ok(!box.checked, `untick is reflected in ${dept} before saving`);
  }
  window.eval("S.accessUI.dept='Management'; applyPageTick('page_dashboard', true)");
  window.eval("S.d.settings.accessDept.Management = [...S.d.settings.accessPeople.u9];");
  window.eval("window.__keepRender = render; render = () => {};");
  await window.eval("ACTIONS['save-access']()");
  window.eval("render = window.__keepRender;");
  const saved = window.__net.puts.at(-1);
  ok(saved?.accessPeople?.u9?.includes('page_dashboard'), 'save keeps the personal list even when it matches the Management rule');
  ok(JSON.stringify(saved?.accessDept?.Production) === JSON.stringify(['ps']), 'another person’s department rule is unchanged');
  for (const dept of ['Management', 'Production', 'Sales', 'Dispatch']) {
    ok(snapshot(dept).querySelector('[data-access-page="page_dashboard"]').checked, `saved tick is visible in ${dept}`);
  }
  window.eval(`
    S.d.users.push({ sub: 'u8', name: 'Other primary', role: 'editor', dept: 'Production',
      depts: '["Production","Management","Dispatch"]', active: 1 });
    S.d.settings.accessPeople.u8 = ['page_dashboard'];
    S.accessUI.dept = 'Production'; S.accessUI.sub = 'u8'; S.accessUI.scope = '';
  `);
  const otherPrimary = new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
  ok(otherPrimary.querySelector('[data-access-page="page_dashboard"]').checked &&
     otherPrimary.querySelector('[data-access-page="page_dashboard"]').disabled,
    'Management as a second department also uses the one Management list');
  window.eval("S.accessUI.dept = 'Management';");
  const secondMgmt = new JSDOM(`<body>${window.eval('accessCardHtml(true, true)')}</body>`).window.document;
  ok(!secondMgmt.querySelector('[data-access-page="page_dashboard"]').disabled,
    'that person’s list is edited under Management, not their primary floor');
  window.close();
}

console.log('\nall of it: one person, one new department, saved');
{
  const { spawn } = await import('node:child_process');
  const PORT = 8837;
  const BASE = `http://127.0.0.1:${PORT}`;
  const state = mkdtempSync(join(tmpdir(), 'ars-grants-worker-'));
  const cfg = JSON.parse(readFileSync('wrangler.dev.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'));
  cfg.main = join(process.cwd(), 'src/worker.ts');
  cfg.assets = { ...(cfg.assets || {}), directory: join(process.cwd(), 'public') };
  writeFileSync(join(state, 'w.jsonc'), JSON.stringify(cfg));
  const worker = spawn(process.execPath, [join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js'),
    'dev', '--config', join(state, 'w.jsonc'), '--persist-to', join(state, 's'),
    '--port', String(PORT), '--ip', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  worker.stdout.on('data', (x) => { log += x; });
  worker.stderr.on('data', (x) => { log += x; });
  process.on('exit', () => {
    try { worker.kill('SIGTERM'); } catch { /* gone */ }
    try { rmSync(state, { recursive: true, force: true }); } catch { /* gone */ }
  });
  let up = false;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) { up = true; break; } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  ok(up, 'a local Worker starts');
  if (!up) { console.log(log.slice(-600)); process.exit(1); }

  const H = { origin: BASE, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
  const oc = cookieOf(await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: H,
    body: JSON.stringify({ name: 'Owner', email: 'owner@ars.test', password: 'OwnerPass123!' }) }));
  const makeAdmin = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name: 'Rita Admin', email: 'rita@ars.test', password: 'AdminPass123!',
      role: 'admin', dept: 'Management', confirm: 'OwnerPass123!' }) });
  ok(makeAdmin.status === 200, 'an Admin is made, and holds Access control', String(makeAdmin.status));
  const ac = cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email: 'rita@ars.test', password: 'AdminPass123!' }) }));

  const mk = async (name, email, dept) => (await (await fetch(`${BASE}/api/users`, { method: 'POST',
    headers: { ...H, cookie: oc },
    body: JSON.stringify({ name, email, password: 'EditorPass123!', role: 'editor', dept }) })).json()).user;
  const saurabhUser = await mk('Saurabh', 'saurabh@ars.test', 'Management');
  const priya = await mk('Priya', 'priya@ars.test', 'Production');
  ok(!!saurabhUser && saurabhUser.dept === 'Management', 'Saurabh sits in Management');

  const login = async (email) => cookieOf(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H,
    body: JSON.stringify({ email, password: 'EditorPass123!' }) }));
  const sc = await login('saurabh@ars.test');
  const pc = await login('priya@ars.test');
  const boot = async (c) => (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: c } })).json();
  const readSettings = async () => (await boot(ac)).settings;
  const putSettings = async (patch) => {
    const cur = await readSettings();
    return fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: ac },
      body: JSON.stringify({ ...cur, ...patch }) });
  };

  ok((await boot(sc)).capabilities.ps === false, 'before anything, Management does no production work');
  const granted = await putSettings({ accessGrants: { [saurabhUser.sub]: { Production: ['ps', 'pf'] } } });
  ok(granted.status === 200, 'the Admin grants him Production', String(granted.status));

  const sb = await boot(sc);
  ok(sb.capabilities.ps === true && sb.capabilities.pf === true, 'now he may work production');
  ok(sb.capabilities.dsp === false, 'and still may not dispatch');
  // `depts` comes back as the stored text: a JSON list on new rows, an "A, B"
  // list on old ones. Both mean the same thing, so both are read the same way.
  const deptList = (raw) => {
    const t = String(raw || '').trim();
    if (!t) return [];
    if (t.startsWith('[')) { try { return JSON.parse(t).map(String); } catch { return []; } }
    return t.split(',').map((d) => d.trim()).filter(Boolean);
  };
  const row = (sb.users || []).find((x) => x.sub === saurabhUser.sub);
  ok(!!row && deptList(row.depts).some((d) => d.toLowerCase() === 'production'),
    'the department went onto his account, which is what assignment and alerts read',
    row ? String(row.depts) : 'no row');
  ok(!!row && String(row.dept) === 'Management', 'himself still in Management, where he manages from',
    row ? String(row.dept) : 'no row');
  ok((await boot(pc)).capabilities.ps === true, 'Production\'s own people are untouched');

  // The whole matrix, and only the Users power may write it.
  const lockedShare = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: sc },
    body: JSON.stringify({ ...(await readSettings()), accessGrants: { [saurabhUser.sub]: { Production: ['ps', 'pf', 'dsp', 'settings', 'users'] } } }) });
  ok(lockedShare.status === 403, 'a Sales/Management editor cannot hand himself more', String(lockedShare.status));

  // What his card shows is a display list, held to the departments he actually
  // works: a floor he does not have cannot be pinned onto his card.
  const cardSet = await putSettings({ profileDepts: { [saurabhUser.sub]: ['Production', 'Design'] } });
  ok(cardSet.status === 200, 'the card list is saved', String(cardSet.status));
  const shownNow = (await boot(sc)).settings.profileDepts || {};
  ok(JSON.stringify(shownNow[saurabhUser.sub]) === JSON.stringify(['Production']),
    'and a department he does not work is dropped', JSON.stringify(shownNow[saurabhUser.sub]));
  const forgot = await putSettings({ accessDept: {} });
  ok(JSON.stringify(((await boot(sc)).settings.profileDepts || {})[saurabhUser.sub]) === JSON.stringify(['Production']),
    'a save from a card that does not know the field keeps it');
  const viewerCard = await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { ...H, cookie: sc },
    body: JSON.stringify({ ...(await readSettings()), profileDepts: { [saurabhUser.sub]: [] } }) });
  ok(viewerCard.status === 403,
    'and an editor cannot take the list away either', String(viewerCard.status));
  ok(JSON.stringify(((await boot(sc)).settings.profileDepts || {})[saurabhUser.sub]) === JSON.stringify(['Production']),
    'the stored list survived that try');

  console.log('\nthe server keeps the same personal permissions across three departments');
  const managerRes = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { ...H, cookie: oc },
    body: JSON.stringify({ name: 'Manager', email: 'manager-multi@ars.test', password: 'EditorPass123!',
      role: 'manager', dept: 'Management', depts: ['Management', 'Sales'] }) });
  const manager = (await managerRes.json()).user;
  const managerBaseline = (await boot(ac)).accessPersonCaps[manager.sub] || [];
  ok(!managerBaseline.includes('users'), 'role presets do not silently grant access-matrix authority');
  const mc = await login('manager-multi@ars.test');
  ok(!(await boot(mc)).me.accessControl, 'that manager cannot edit the access matrix');
  const shared = await mk('Multi', 'multi@ars.test', 'Management');
  const sharedSub = shared.sub;
  const allFloors = ['Production', 'Sales', 'Dispatch'];
  const legacy = { ...((await readSettings()).accessGrants || {}),
    [sharedSub]: { Production: ['ps'], Sales: ['lead'], Dispatch: ['dsp'] } };
  const madeFloors = await putSettings({ accessGrants: legacy });
  ok(madeFloors.status === 200, 'three departments are added by the admin');
  const mb = await boot(ac);
  const mbCaps = (mb.accessPersonCaps || {})[sharedSub] || [];
  ok(['ps', 'lead', 'dsp'].every((key) => mbCaps.includes(key)),
    'the editor receives the server’s existing effective permissions');
  const multiCookie = await login('multi@ars.test');
  ok(!(await boot(multiCookie)).accessPersonCaps, 'other accounts cannot read the editor’s permission map');
  const chosen = [...new Set([...mbCaps, 'page_dashboard'])];
  const savedShared = await putSettings({ accessPeople: { [sharedSub]: chosen }, accessGrants: legacy });
  ok(savedShared.status === 200, 'one personal list saves for the account');
  const multiAfter = await boot(multiCookie);
  ok(multiAfter.capabilities.page_dashboard === true && allFloors.every((d) => deptList(
    (multiAfter.users || []).find((u) => u.sub === sharedSub)?.depts).includes(d)),
    'the account has the dashboard and keeps all three departments');
  ok(['ps', 'lead', 'dsp'].every((key) => multiAfter.capabilities[key]), 'previous work remains available');
  const beforeOther = (await boot(pc)).capabilities.ps;
  const untick = chosen.filter((k) => k !== 'page_dashboard');
  await putSettings({ accessPeople: { [sharedSub]: untick }, accessGrants: legacy });
  ok((await boot(multiCookie)).capabilities.page_dashboard === false, 'unticking the single list actually closes the dashboard');
  ok((await boot(pc)).capabilities.ps === beforeOther, 'another Production person is unaffected');

  const emptied = await putSettings({ accessGrants: {} });
  ok(emptied.status === 200, 'taking the department back is accepted', String(emptied.status));
  const after = await boot(sc);
  ok(after.capabilities.ps === false, 'the work stops with it');
  const backRow = (after.users || []).find((x) => x.sub === saurabhUser.sub);
  ok(!!backRow && String(backRow.dept) === 'Management' && deptList(backRow.depts).length === 0,
    'and so does the department on his account', backRow ? `${backRow.dept} ${backRow.depts}` : 'no row');
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
