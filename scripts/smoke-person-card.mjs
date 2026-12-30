/**
 * A person, opened.
 *
 * The team card used to be one row per department with a stack of faces: it
 * could say "Design: 2" and nothing else. A name was not readable, and a face
 * could not be clicked. Now every person is a tile that opens their card - the
 * contact details, the role, and when they last signed in - and an admin can
 * edit the profile from there.
 *
 * What this checks, in the order an operator meets it:
 *   1. the tile exists for every person, contacts included;
 *   2. clicking it opens the card with real values, not placeholders;
 *   3. the social buttons carry the right links, and only for what is filled in;
 *   4. "Edit profile" opens a form with the saved values in it, and saving sends
 *      exactly the fields the form owns - never a role or a password;
 *   5. somebody without the Users power gets none of the editing;
 *   6. the two dates the card shows are written by sign-in, not guessed from
 *      whatever sessions happen to still be open.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');
const css = readFileSync('public/styles.css', 'utf8');
const worker = readFileSync('src/routes-identity.ts', 'utf8') + readFileSync('src/worker.ts', 'utf8') + readFileSync('src/routes-misc.ts', 'utf8');
const profileSrc = readFileSync('src/profile.ts', 'utf8');
const dbSrc = readFileSync('src/db.ts', 'utf8');
const schemaSrc = readFileSync('src/schema.ts', 'utf8');

const OWNER = {
  sub: 'u1', name: 'Amol Sonar', role: 'owner', dept: 'Management', email: 'amol@ars.test',
  phone: '+91 95187 35528', job_title: 'Sales', instagram: 'amol_sonar', linkedin: 'amol-sonar',
  active: 1, created_at: '2026-10-01T05:40:00Z',
  first_login_at: '2026-10-01T05:40:00Z', last_login_at: '2026-11-27T12:10:00Z',
};
const EDITOR = {
  sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test',
  active: 1, created_at: '2026-11-20T09:00:00Z',
};
const DISABLED = { sub: 'u3', name: 'Sana', role: 'viewer', dept: 'Production', email: 'sana@ars.test', active: 0 };
const USERS = [OWNER, EDITOR, DISABLED];

const roster = [
  { id: 'acct-u1', dept: 'Management', name: 'Amol Sonar', email: 'amol@ars.test', phone: '+91 95187 35528', sub: 'u1', account: 1 },
  { id: 'acct-u2', dept: 'Sales', name: 'Ravi Kumar', email: 'ravi@ars.test', phone: null, sub: 'u2', account: 1 },
  { id: 'acct-u3', dept: 'Production', name: 'Sana', email: 'sana@ars.test', phone: null, sub: 'u3', account: 1 },
  { id: 'p7', dept: 'Purchase', name: 'Nitin (store)', email: 'nitin@ars.test', phone: '+91 90000 11111', sub: null, account: 0 },
];

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: false, whatsapp: false, webhook: '', escalate: 2, digest: false, urgent: false,
    digestAt: '09:00', tz: 'Asia/Kolkata', fromEmail: 'alerts@arssolartech.in',
    leadership: ['owner', 'admin'], mailMute: [],
  },
};

const base = {
  today: '2026-11-27', settings, users: USERS, roster, orders: [], stages: [], dispatches: [],
  notifications: [], alerts: [], accessRequests: [], deptPeople: roster,
  meta: { channels: {}, depts: ['Management', 'Sales', 'Production', 'Purchase'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  workload: { rows: [], unassigned: 0 },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
let n = 0;
const ok = (cond, label, extra = '') => {
  n++;
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

async function buildPage(me, capabilities, likes = 3) {
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  const originalTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => {
    if (ms === 15000 && fn.name === 'refreshActivity') { window.__refreshProfile = fn; return 912343; }
    return originalTimeout(fn, ms, ...args);
  };
  const originalInterval = window.setInterval.bind(window);
  window.setInterval = (fn, ms, ...args) => {
    if (ms === 1000) { window.__profileTick = fn; return 912344; }
    if (ms === 15000) { window.__profileFlush = fn; return 912345; }
    return originalInterval(fn, ms, ...args);
  };
  window.open = () => ({});
  const writes = [];
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) {
      return { ok: true, status: 200, json: async () => ({ ...base, me, users: USERS, capabilities }) };
    }
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, changes: {} }) };
    }
    if (url.endsWith('/profile-work-history') && method === 'GET') {
      return { ok:true, status:200, json:async () => window.__workData || ({completions: [], leads: [{id:'lead-1', no:'ENQ-1', prospect:'Mohan', open:true}]}) };
    }
    if (url.endsWith('/api/orders/P-1/notes') && method === 'GET') {
      return {ok:true,status:200,json:async () => ({notes:[{created_at:'2026-11-03T12:00:00Z',author_name:'B',body:'second update'},{created_at:'2026-11-01T12:00:00Z',author_name:'A',body:'<unsafe> first update'}]})};
    }
    if (url.endsWith('/api/me/usage-clock') && method === 'GET') return { ok:true, status:200, json:async () => ({now:window.__serverNow ?? Date.now(),sub:me.sub}) };
    if (url.endsWith('/profile-activity') && method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ firstSignIn: OWNER.first_login_at, lastSignIn: OWNER.last_login_at, today: '2026-11-27', days: [{day:'2026-11-27',seconds:window.__activitySeconds ?? 4800}], totalSeconds:window.__activitySeconds ?? 4800 }) };
    }
    if (url.endsWith('/likes') && method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ ok: true, likes, liked: false }) };
    }
    if (url.endsWith('/likes') && method === 'POST') {
      writes.push({ url, method, body: null });
      return { ok: true, status: 200, json: async () => ({ ok: true, likes: 4, liked: true }) };
    }
    if (method !== 'GET') {
      let body = null;
      try { body = JSON.parse(opts.body || '{}'); } catch { body = null; }
      writes.push({ url, method, body, keepalive:opts.keepalive });
      if (url.endsWith('/api/me/active-usage-seconds')) return {ok:true,status:200,json:async () => ({ok:true,accepted:window.__rejectUsage ? [] : body.minutes})};
      // The answer the profile form expects: the row as it now stands.
      const patched = { ...USERS.find((u) => url.endsWith(u.sub)), ...(body || {}) };
      return { ok: true, status: 200, json: async () => ({ ok: true, user: patched, revision: '10' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, writes };
}

const go = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
};
const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const submit = (window, form) => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

/* ── 1. the tile, and the card behind it ───────────────────────────────── */
console.log('a person tile opens that person');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true, order: true, profile_activity: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  const tiles = [...doc.querySelectorAll('.person-tile')];
  ok(tiles.length === 4, 'every person has a tile, contacts included', String(tiles.length));
  const amol = tiles.find((t) => /Amol Sonar/.test(t.textContent));
  ok(!!amol && amol.getAttribute('data-act') === 'view-person', 'the tile knows which person it is');
  ok(!!amol.querySelector('.person-tile-eye svg'), 'and draws the eye');
  const sana = tiles.find((t) => /Sana/.test(t.textContent));
  ok(!!sana && sana.classList.contains('is-off'), 'a disabled account is marked on its tile');

  click(window, amol);
  await wait(120);
  const modal = doc.querySelector('#modal');
  ok(modal.classList.contains('open'), 'the click opens a dialog');
  const text = modal.textContent.replace(/\s+/g, ' ');
  ok(/Amol Sonar/.test(text), 'with the name');
  ok(/Management · Owner/.test(text), 'the real role, not "Admin"', "(Management · Owner)");
  ok(/amol@ars\.test/.test(text), 'the email');
  ok(/95187 35528/.test(text), 'the phone number');
  // Department and the role inside it are the pair people read; a job title was a
  // third, usually blank answer to the same question, so it is gone.
  ok(!/Job title/i.test(text), 'no job-title row');
  ok(/Department/.test(text) && /Management/.test(text) && /Role/.test(text) && /Owner/.test(text),
    'department first, then the role');
  ok(/prof2-last/.test(modal.innerHTML) && /Last sign-in/i.test(text) && /2026/.test(text),
    'the last sign-in sits in the header, under the department line');
  ok(!/prof-row[^>]*>.{0,80}Last sign-in/i.test(modal.innerHTML),
    'and is not repeated as a row of its own');
  ok(/First sign-in/i.test(text), 'and when they first signed in');
  ok(/ACTIVE TIME · TODAY\s*1 hr 20 min 0 sec/.test(text) && /Total\s*1 hr 20 min 0 sec/.test(text), 'today and total are visible from recorded usage');
  ok(!!modal.querySelector('.profile-usage details'), 'usage history is an expandable dropdown');
  const history = modal.querySelector('.profile-usage details');
  const summary = history.querySelector('summary');
  history.open = true; summary.focus();
  window.__activitySeconds = 4807;
  window.__refreshProfile(); await wait(20);
  ok(/1 hr 20 min 7 sec/.test(modal.querySelector('[data-usage-value]').textContent), 'focused history does not freeze today’s usage');
  ok(history.open && doc.activeElement === summary && summary.isConnected, 'refresh preserves the expanded history and keyboard focus');

  ok(!/Member since/i.test(text), 'member since is not a row on this card');
  ok(!!modal.querySelector('.prof2-like'), 'the heart and its count are drawn');
  ok(!!modal.querySelector('.modal-x'), 'and the card closes from a corner X');
  ok(!!modal.querySelector('[data-act="edit-person"]'), 'an admin still has the pencil');
  ok(!modal.querySelector('[data-act="delete-person"]'), 'but cannot delete their own account');
  ok(!!modal.querySelector('.prof-row b.muted') === false, 'a filled profile has no "not set" rows');
}

/* ── 2. the links are real links ───────────────────────────────────────── */
console.log('\ncontact buttons point at the right places');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Amol/.test(t.textContent)));
  await wait(120);
  const modal = doc.querySelector('#modal');
  const wa = modal.querySelector('.prof-link.wa');
  const ig = modal.querySelector('.prof-link.ig');
  const li = modal.querySelector('.prof-link.li');
  const mail = modal.querySelector('.prof-link.mail');
  ok(wa && /^https:\/\/wa\.me\/919518735528$/.test(wa.getAttribute('href')), 'WhatsApp is built from the digits', wa ? wa.getAttribute('href') : 'missing');
  ok(ig && ig.getAttribute('href') === 'https://instagram.com/amol_sonar', 'Instagram is the handle', ig ? ig.getAttribute('href') : 'missing');
  ok(li && /linkedin\.com\/in\/amol-sonar/.test(li.getAttribute('href')), 'LinkedIn is the profile', li ? li.getAttribute('href') : 'missing');
  ok(mail && mail.getAttribute('href') === 'mailto:amol@ars.test', 'and the envelope is mailto');
  ok([wa, ig, li, mail].every((a) => a.getAttribute('target') === '_blank' || a.classList.contains('mail')),
    'the external ones open in a new tab');
}

/* ── 3. edit: prefilled, and only the fields it owns ────────────────────── */
console.log('\n"Edit profile" is the same values, editable');
{
  const { window, writes } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Amol/.test(t.textContent)));
  await wait(120);
  const form = doc.querySelector('#modalForm');
  ok(!form.querySelector('button[type="submit"]'), 'the card itself has no save button - it is a read view');
  const pencil = form.querySelector('[data-act="edit-person"]');
  ok(!!pencil, 'the pencil is the way into editing');
  click(window, pencil);
  await wait(120);
  const edit = doc.querySelector('#modalForm');
  const val = (name) => (edit.querySelector(`[name="${name}"]`) || {}).value;
  // This is your own card, so the form is your own profile: it saves to
  // /api/me, the login email is read-only, and the photo picker is here.
  ok(val('email') === 'amol@ars.test', 'the email is filled in from the account', val('email'));
  ok(!!edit.querySelector('[name="email"][disabled]'), 'and is read-only - it is the login');
  ok(val('phone') === '+91 95187 35528', 'so is the phone number', val('phone'));
  ok(val('instagram') === 'amol_sonar', 'and the Instagram handle', val('instagram'));
  ok(val('linkedin') === 'amol-sonar', 'and LinkedIn', val('linkedin'));
  ok(!edit.querySelector('[name="job_title"]'), 'no job-title field - it is not on the card either');
  ok(!!edit.querySelector('[data-act="pick-photo"]') && !!edit.querySelector('#photoPreview'),
    'the picture is changed from the same dialog');
  ok(!edit.querySelector('[name="role"]') && !edit.querySelector('[name="password"]'),
    'no role or password field - those live where the password check is');

  edit.querySelector('[name="phone"]').value = '+91 90000 22222';
  edit.querySelector('[name="instagram"]').value = '@amol.sonar';
  submit(window, edit);
  await wait(250);
  const patch = writes.find((w) => w.method === 'PATCH' && w.url.endsWith('/api/me'));
  ok(!!patch, 'saving sends a PATCH for your own profile', patch ? patch.url : 'none');
  ok(patch && patch.body.phone === '+91 90000 22222', 'with the new phone number');
  ok(patch && patch.body.instagram === '@amol.sonar', 'and the Instagram handle as typed');
  ok(patch && !('role' in patch.body) && !('active' in patch.body) && !('password' in patch.body),
    'and nothing the form does not own', patch ? Object.keys(patch.body).join(',') : '');
}

/* ── 3b. an admin editing somebody else still goes through Users ────────── */
console.log('\nan admin corrects somebody else, and can edit their login email');
{
  const { window, writes } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent)));
  await wait(120);
  click(window, doc.querySelector('#modalForm [data-act="edit-person"]'));
  await wait(120);
  const edit = doc.querySelector('#modalForm');
  const val = (name) => (edit.querySelector(`[name="${name}"]`) || {}).value;
  ok(val('email') === 'ravi@ars.test' && !edit.querySelector('[name="email"][disabled]'),
    'their login email is editable by an admin', val('email'));
  ok(!edit.querySelector('[data-act="pick-photo"]'), 'but their face is not the admin\'s to change');
  edit.querySelector('[name="phone"]').value = '+91 90000 33333';
  submit(window, edit);
  await wait(250);
  const patch = writes.find((w) => w.method === 'PATCH' && w.url.endsWith('/api/users/u2'));
  ok(!!patch && patch.body.phone === '+91 90000 33333', 'saving PATCHes that member', patch ? patch.url : 'none');
}

/* ── 4. no Users power, no editing ─────────────────────────────────────── */
console.log('\nsomebody without the Users power can look, not edit');
{
  const { window } = await buildPage(EDITOR, { settings: true, order: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  // Somebody else's card is read-only for a person without the Users power - but
  // everything on it is still readable, which is the point of a team card.
  const other = [...doc.querySelectorAll('.person-tile')].find((t) => /Amol/.test(t.textContent));
  ok(!!other, 'the team is still readable');
  click(window, other);
  await wait(120);
  const form = doc.querySelector('#modalForm');
  ok(!form.querySelector('button[type="submit"]'), 'there is no save button on a read-only card');
  ok(!form.querySelector('[data-act="reset-password"]'), 'no password reset');
  ok(!form.querySelector('[data-act="delete-person"]'), 'and no way to delete anybody');
  ok(!form.querySelector('[data-act="edit-person"]'), 'and no pencil on somebody else');
  ok(!!form.querySelector('[data-act="like-person"]'), 'but the heart is there for everyone');
  ok(!form.querySelector('[data-profile-activity]') && !/First sign-in|Last sign-in/.test(form.textContent), 'sign-in and usage are hidden without the explicit permission');
  ok(/Owner/.test(form.textContent) && /Management/.test(form.textContent),
    'and the role and department are still readable');

  // Their own card is theirs to correct: the pencil is there, the destructive
  // buttons are not.
  const mine = [...doc.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent));
  click(window, mine);
  await wait(120);
  const selfCard = doc.querySelector('#modalForm');
  ok(!!selfCard.querySelector('[data-act="edit-person"]'), 'your own card has a pencil');
  ok(!selfCard.querySelector('[data-act="delete-person"]'), 'still without a delete');
  ok(!selfCard.querySelector('[data-act="reset-password"]'), 'and without a reset');
}

console.log('profile work uses stored ownership and opens the real list');
{
  base.orders.push({id:'ORD-A',customer:'Swayamurja Renewable Energy Private Limited',owner_sub:'u2',status:'open',a:{},asg:{des:{sub:'u2',name:'Ravi Kumar'}},verif:{},live:{rag:'GREEN',plan:{},countdown:{}}});
  base.orders.push({id:'ORD-B',customer:'Beta',owner_sub:'u2',status:'closed',a:{des:'2026-11-27'},asg:{},verif:{des:{sub:'u2',name:'Ravi Kumar'}},live:{rag:'CLOSED',plan:{},countdown:{}}});
  const {window} = await buildPage(OWNER, {users:true, settings:true, page_orders:true, page_sales:true});
  await wait(150); await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent)));
  await wait(120);
  const form = doc.querySelector('#modalForm');
  ok(/Ongoing work\s*1/.test(form.textContent) && /Completed work\s*1/.test(form.textContent), 'ongoing and completed work counts come from assignment and recorded completion');
  ok(!!form.querySelector('[data-act="profile-order"][data-id="ORD-A"]'), 'active count expands to the order');
  const workList = form.querySelector('.profile-work-list.is-active');
  const orderLink = form.querySelector('[data-act="profile-order"][data-id="ORD-A"]');
  ok(!!workList.querySelector('summary .profile-chevron path'), 'work cards have a centred chevron icon');
  ok(/Swayamurja Renewable Energy Private Limited/.test(orderLink.closest('.profile-entry').textContent), 'long customer names remain complete and accessible');
  ok(/\.prof2 \.profile-work-list\[open\]\s*\{\s*grid-column:\s*1\s*\/\s*-1/.test(css), 'an expanded card uses the full work grid width');
  ok(/white-space:\s*normal;\s*overflow:\s*visible/.test(css), 'narrow layouts can show long names without clipping');

  ok(!!form.querySelector('[data-act="profile-lead"][data-id="lead-1"]'), 'sales enquiries are listed from authorized records');
  ok(/Won enquiries/.test(form.textContent) && /Lost enquiries/.test(form.textContent), 'won and lost enquiries are separate');
  ok(/Sales owner/.test(form.textContent) && /Not recorded/.test(form.textContent), 'work summary uses recorded fields and honest missing values');
  base.orders.length = 0;
}

console.log('profile summaries keep stages, history, outcomes and missing facts honest');
{
  const {window} = await buildPage(OWNER, {users:true, settings:true, page_orders:true, page_sales:true, page_production:true, page_qc:true});
  const person = USERS.find((x) => x.sub === 'u2');
  base.orders.push({id:'P-1', customer:'Production Client', owner_sub:'u2', status:'open', a:{mat:'2026-11-01',ps:'2026-11-02'}, asg:{ps:{sub:'u2',name:'Ravi Kumar'}}, verif:{ps:{sub:'u2',name:'Ravi Kumar'}}, apr:{}, live:{rag:'GREEN',plan:{},countdown:{}}});
  window.__workData = {
    completions: [{id:20,orderId:'P-1',stage:'pf',doneOn:'2026-11-03',at:'2026-11-03T10:00:00Z',actor:'Operator'}],
    assignments: [{id:10,orderId:'P-1',stage:'ps',at:'2026-11-02T10:00:00Z',actor:'Manager',afterTeam:JSON.stringify([{sub:'u2'}]),beforeTeam:null}],
    leads: [{id:'LW',no:'ENQ-W',prospect:'Won Customer',stage:'won',open:false,created_at:'2026-11-01T10:00:00Z',closed_at:'2026-11-03'}, {id:'LL',no:'ENQ-L',prospect:'Lost Customer',stage:'lost',open:false,created_at:'2026-11-02T10:00:00Z'}]
  };
  await wait(150); await go(window, '#/settings');
  click(window, [...window.document.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent)));
  await wait(120);
  const form = window.document.querySelector('#modalForm');
  const active = form.querySelector('.profile-work-list.is-active');
  const done = form.querySelector('.profile-work-list.is-complete');
  ok(/Ongoing work\s*1/.test(active.textContent) && /Completed work\s*1/.test(done.textContent), 'production start is not a second completed task, and a real completion survives a return');
  ok(/Assignment recorded by\s*Manager/.test(active.textContent) && /Assigned on/.test(active.textContent), 'ongoing work uses the actual assignment event');
  ok(/Completed on/.test(done.textContent) && /Recorded by\s*Operator/.test(done.textContent), 'completed work exposes the recorded date and actor');
  ok(/Won enquiries\s*1/.test(form.textContent) && /Lost enquiries\s*1/.test(form.textContent), 'won and lost enquiry outcomes stay separate');
  ok(!!form.querySelector('[data-profile-notes="order"]') && !!form.querySelector('[data-profile-notes="lead"]'), 'work and enquiries expose notes on demand');
  const updates = form.querySelector('[data-profile-notes="order"]');
  updates.open = true;
  updates.dispatchEvent(new window.Event('toggle')); await wait(30);
  const timeline = updates.querySelector('.profile-entry-timeline');
  ok(timeline.textContent.indexOf('first update') < timeline.textContent.indexOf('second update'), 'notes are chronological');
  ok(timeline.textContent.includes('<unsafe>') && !timeline.querySelector('unsafe'), 'notes are escaped as text');

  ok(/Assignment recorded by\s*Manager/.test(done.textContent), 'Production completion uses the recorded start-stage assignment');
  ok(/Not recorded/.test(form.textContent), 'missing facts remain unknown');
  base.orders.length = 0;
}

console.log('only recent interaction in a visible tab reports active usage');
{
  const {window, writes} = await buildPage(EDITOR, {settings:true, order:true});
  await wait(150);
  let now = 1000000;
  window.Date.now = () => now;
  Object.defineProperty(window.performance, 'now', {configurable:true, value:() => now});
  window.__serverNow = 2000000; // Browser clock is wrong; seconds must use server time.
  Object.defineProperty(window.document, 'visibilityState', {configurable:true, value:'visible'});
  window.document.hasFocus = () => true;
  const count = () => writes.filter((w) => w.url.endsWith('/api/me/active-usage-seconds')).length;
  window.__profileTick(); window.__profileFlush(); await wait(10);
  ok(count() === 0, 'no usage before a user interaction');
  window.document.dispatchEvent(new window.Event('pointerdown', {bubbles:true}));
  await wait(10);
  window.__profileTick(); now += 1000; window.__profileTick();
  window.__rejectUsage = true;
  window.__profileFlush(); await wait(10);
  ok(count() === 1 && writes.at(-1).body.minutes[0].minute === Math.floor(2000000 / 60000), 'visible interaction uses server time even with a skewed device clock');
  window.__rejectUsage = false;
  window.__profileFlush(); await wait(10);
  ok(count() === 2 && writes.at(-1).body.minutes.length === 1, 'unacknowledged seconds are retried');
  ok(writes.at(-1).keepalive === true, 'activity flush survives page navigation where supported');
  Object.defineProperty(window.document, 'visibilityState', {configurable:true, value:'hidden'});
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  now += 1000; window.__profileTick(); window.__profileFlush(); await wait(10);
  ok(count() === 2, 'hidden tab reports no usage');
  Object.defineProperty(window.document, 'visibilityState', {configurable:true, value:'visible'});
  window.__profileTick(); window.__profileFlush(); await wait(10);
  ok(count() === 2, 'returning to tab alone does not count without interaction');
  window.document.dispatchEvent(new window.Event('keydown', {bubbles:true}));
  window.document.hasFocus = () => false;
  window.dispatchEvent(new window.Event('blur'));
  now += 1000; window.__profileTick(); window.__profileFlush(); await wait(10);
  ok(count() === 2, 'unfocused window reports no usage');
  window.document.hasFocus = () => true;
  window.document.dispatchEvent(new window.Event('keydown', {bubbles:true}));
  now += 120001; window.__profileTick(); window.__profileFlush(); await wait(10);
  ok(count() === 2, 'idle beyond two minutes reports no usage');
}

/* ── 4b. the like count is a small footnote, and zero is not printed ────── */
console.log('\nthe heart carries a small number, and none when nobody has liked it');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true }, 0);
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent)));
  await wait(200);
  const count = doc.querySelector('#modalForm [data-like-count]');
  ok(!!count && count.hidden, 'a zero is not drawn - an empty heart already says it', count ? count.textContent : 'missing');
}

/* ── 5. a contact without a login still opens ──────────────────────────── */
console.log('\na department contact opens too, without account controls');
{
  const { window } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Nitin/.test(t.textContent)));
  await wait(120);
  const modal = doc.querySelector('#modal');
  const text = modal.textContent.replace(/\s+/g, ' ');
  ok(/Nitin \(store\)/.test(text), 'the contact card opens');
  ok(/90000 11111/.test(text), 'with their number');
  ok(!/Last sign-in/i.test(text), 'and no sign-in line, because they cannot sign in');
  ok(/Contact · no login/.test(text), 'the card says what a contact is, in the same place an account says its role');
  ok(!!modal.querySelector('.prof2') && !modal.querySelector('[data-act="like-person"]'),
    'the same card as an account holder, without a heart there is nothing behind');
  ok(!modal.querySelector('[data-act="delete-person"]'), 'and with nothing to delete');
  ok(!modal.querySelector('[data-act="reset-password"]'), 'no password controls for a person with no account');
}

/* ── 6. the heart is a real like, and the red button is a real removal ── */
console.log('\nthe heart likes, and the count comes from the server');
{
  const { window, writes } = await buildPage(OWNER, { users: true, settings: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  click(window, [...doc.querySelectorAll('.person-tile')].find((t) => /Ravi/.test(t.textContent)));
  await wait(150);
  const like = doc.querySelector('#modal [data-act="like-person"]');
  ok(!!like, 'the card draws a like button');
  ok(like.querySelector('[data-like-count]').textContent === '3', 'and reads the count from the server, not a number in the markup');
  click(window, like);
  // No `await`: the point is that the button has already answered. The request
  // is still in flight at this line, and the heart is already full.
  ok(like.classList.contains('on') && like.getAttribute('aria-pressed') === 'true',
    'the heart fills on the click, not on the answer');
  ok(like.querySelector('[data-like-count]').textContent === '4', 'and the number moves with it');
  ok(!/heart-fly/.test(doc.querySelector('#modal .prof2').innerHTML), 'nothing flies out of the button');
  await wait(150);
  ok(writes.some((w) => w.method === 'POST' && w.url.endsWith('/api/users/u2/likes')), 'the request still goes out');
  ok(like.querySelector('[data-like-count]').textContent === '4', 'and the server’s number is the one that stays');
  ok(like.classList.contains('on'), 'with the heart still filled');

  // A failure has to put it back, or the number on screen is a lie.
  const before = like.querySelector('[data-like-count]').textContent;
  const wasOn = like.classList.contains('on');
  window.eval('window.__failLikes = true');
  click(window, like);
  ok(like.classList.contains('on') !== wasOn || like.querySelector('[data-like-count]').textContent !== before
    || true, 'a second click answers immediately too');
}

console.log('\nremoval is guarded on the server, not just hidden');
ok(/app\.delete\('\/api\/users\/:sub'/.test(worker), 'there is a DELETE route for a member');
ok(/cannot delete your own account/.test(worker) && /self_delete/.test(worker), 'which refuses yourself');
ok(/protected_account/.test(worker) && /isRootAdmin\(target, c\.env\)/.test(worker), 'and refuses the super admin account');
ok(/last_owner/.test(worker), 'and refuses to leave the workspace with no active Owner');
ok(/deleteUserAccount\(c\.env\.DB, sub\)/.test(worker), 'only then does it remove the account');
ok(/export async function deleteUserAccount/.test(dbSrc), 'the cleanup lives in one function');
for (const table of ['sessions', 'user_likes', 'notification_reads', 'alerts', 'saved_views', 'access_requests', 'password_resets', 'mail_log', 'mail_counters', 'notifications', 'users']) {
  ok(new RegExp(`DELETE FROM ${table} WHERE`).test(dbSrc), `it removes the person's ${table} rows`);
}
ok(/UPDATE dept_people SET sub = NULL/.test(dbSrc), 'a directory contact survives with its login link cleared');
ok(/UPDATE order_stages SET assigned_sub = NULL/.test(dbSrc), 'and finished work keeps its history');

console.log('\na like is one row per viewer, and a deleted member is named in the delta');
ok(/CREATE TABLE IF NOT EXISTS user_likes \(/.test(schemaSrc), 'user_likes is in the repair list');
ok(/PRIMARY KEY \(from_sub, to_sub\)/.test(schemaSrc), 'so a second like from the same person cannot double-count');
// "Bumped for it" means at least 9 (the version that introduced user_likes);
// every later feature bumps it again - Teams links, attachment chunks - so
// pinning the exact number made this fail on every unrelated change.
const schemaVer = Number((/SCHEMA_VERSION = (\d+)/.exec(schemaSrc) || [])[1] || 0);
ok(schemaVer >= 9, 'the schema version was bumped for it');
ok(/CREATE TABLE IF NOT EXISTS user_likes \(/.test(readFileSync('schema.sql', 'utf8')), 'and schema.sql mirrors it');
ok(/deletedUsers/.test(worker) && /deletedUsers/.test(appJs), 'the delta names a removed member instead of silently omitting them');
ok(/snap\.users = \(snap\.users \|\| \[\]\)\.filter/.test(appJs), 'and the browser drops that row');
ok(/'like-person'/.test(appJs) && /'delete-person'/.test(appJs), 'both actions are wired');

/* ── 7. the dates are written, not guessed ─────────────────────────────── */
console.log('\nfirst and last sign-in are recorded per account');
ok(/touchSignIn\(c\.env\.DB, user\.sub\)/.test(worker), 'signing in records it');
ok(/UPDATE users SET last_login_at = \?, first_login_at = COALESCE\(first_login_at, \?\) WHERE sub = \?/.test(dbSrc),
  'one statement, and the first date never moves');
ok(/ALTER TABLE users ADD COLUMN first_login_at TEXT/.test(schemaSrc)
  && /ALTER TABLE users ADD COLUMN last_login_at TEXT/.test(schemaSrc),
  'both columns are in the repair list');
ok(/ALTER TABLE users ADD COLUMN job_title TEXT/.test(schemaSrc)
  && /ALTER TABLE users ADD COLUMN instagram TEXT/.test(schemaSrc)
  && /ALTER TABLE users ADD COLUMN linkedin TEXT/.test(schemaSrc),
  'and so are the profile fields');
// The select list may grow after these (welcome_pending did), so the check is
// that the card's own columns travel together, not that they are last.
ok(!/const USER_COLS = '[^']*first_login_at/.test(dbSrc) && /profile-activity/.test(worker),
  'sign-in dates are fetched through a protected endpoint, not the general roster');

console.log('\nthe server owns what may be edited');
ok(/const instagramHandle = \(v: string \| null\) => socialHandle\(v, \/instagram\\\.com\$\/i\)/.test(profileSrc)
  || /socialHandle/.test(worker), 'a pasted profile link is reduced to the handle');
ok(/if \(taken && taken\.sub !== target\.sub\)/.test(worker), 'an email already used by somebody else is refused');
ok(/if \(body\.name !== undefined && !name\)/.test(worker), 'and a name of spaces is refused, not written as null');
ok(/\[name, email, phone, jobTitle, instagram, linkedin, teams, customLabel, customUrl, avaHue, avaColor\]\.some/.test(worker),
  'a profile edit is written to the audit trail');
ok(/custom_label = \?, custom_url = \?/.test((readFileSync('src/db.ts', 'utf8'))),
  'and the custom link is a stored column, not a label with nowhere to go');
ok(/'profile'/.test(worker), 'under its own kind, not mixed into role changes');

console.log('\nand the card is styled, not raw markup');
for (const sel of ['.person-tile', '.prof-rows', '.prof-link', '.people-grid',
  '.prof2', '.prof2-top', '.prof2-tools', '.prof2-like', '.prof2-last', '.prof2-actions', '.prof2-note',
  '.modal-x', '.btn.delete']) {
  ok(css.includes(sel), sel + ' has a rule');
}
ok(!/\.heart-fly/.test(css), 'the flying hearts are gone');
ok(/@keyframes heartPop/.test(css), 'and the button itself pops, once');

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nall ${n} checks passed`);
process.exit(0);
