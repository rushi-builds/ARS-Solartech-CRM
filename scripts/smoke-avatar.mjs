/**
 * Faces: the picture when there is one, initials when there is not.
 *
 * The risky half of an avatar feature is not the upload, it is the four places
 * the same person is drawn - the top bar, the account card, the directory and a
 * request row - plus the cache key that decides whether a browser ever notices
 * the picture changed. This drives the real app code and reads the request that
 * leaves the browser:
 *
 *   · no photo → initials, and no <img> anywhere to 404;
 *   · a photo → an <img> with `?v=<photo_at>` in the account card and the top
 *     bar, so a new picture is a new URL and an old one stays cached;
 *   · choosing a file opens the crop card; Use photo previews the crop, but
 *     nothing is sent until Save - Cancel must not upload the wrong photo;
 *   · Remove sends an explicit null, which is how the server is told to delete
 *     the bytes rather than keep them with the avatar hidden.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync('public/index.html', 'utf8');
const appJs = readFileSync('public/app.js', 'utf8');

const settings = {
  dur: { des: 5, apr: 3, pro: 10, qc: 2, dsp: 2 },
  cap: 12, tight: 3, off: [0], holidays: [],
  access: { owner: [], admin: [], manager: [], editor: [], viewer: [] },
  notify: {
    email: true, whatsapp: false, webhook: '', escalate: 2,
    digest: true, urgent: true, digestAt: '09:00', tz: 'Asia/Kolkata',
    fromName: 'ARS Solartech', fromEmail: 'alerts@arssolartech.in',
    replyTo: '', leadership: ['owner', 'admin'], mailMute: [],
  },
};

const base = {
  today: '2026-11-22',
  settings,
  users: [], roster: [],
  orders: [], stages: [], dispatches: [], notifications: [], alerts: [],
  meta: { channels: { email: true }, depts: ['Design', 'Production', 'Purchase'] },
  dashboard: { kpis: {}, attention: [], pipeline: [], capacity: [], byStage: [] },
  accessRequests: [],
  deptPeople: [],
  workload: { rows: [], unassigned: 0 },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fails.push(label);
};

const SHRUNK = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA'+
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

async function buildPage(bootstrap, opts = {}) {
  const sent = [];
  const dom = new JSDOM(html, { url: 'https://crm.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const { window } = dom;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.open = () => ({});
  window.URL.createObjectURL = () => 'blob:face';
  window.URL.revokeObjectURL = () => {};
  // jsdom has no image decoder and no canvas. The dialog is tested for what it
  // does with the crop result, so both are stubbed to behave: an image that
  // loads, and a canvas that answers with a data URL.
  window.Image = class {
    set src(v) {
      this.naturalWidth = 800; this.naturalHeight = 600; this.width = 800; this.height = 600;
      // blockBlob stands in for a page policy that refuses blob: images:
      // the picked file's object URL is dropped on sight, as it was when
      // every upload failed with "could not be read".
      if (opts.blockBlob && String(v).startsWith('blob:')) {
        setTimeout(() => this.onerror && this.onerror(), 0);
      } else {
        setTimeout(() => this.onload && this.onload(), 0);
      }
    }
  };
  window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, fillRect() {} });
  window.HTMLCanvasElement.prototype.toDataURL = () => SHRUNK;
  window.fetch = async (path, opts = {}) => {
    const url = String(path);
    const method = (opts.method || 'GET').toUpperCase();
    if (url.includes('/api/bootstrap')) return { ok: true, status: 200, json: async () => bootstrap };
    if (url.includes('/api/delta')) {
      return { ok: true, status: 200, json: async () => ({ note: 'delta', revision: '9', seq: 9, today: '2026-11-22', changes: {} }) };
    }
    if (method !== 'GET') {
      const body = opts.body ? JSON.parse(opts.body) : null;
      sent.push({ method, url, body });
      if (url.includes('/api/me')) {
        const patch = {};
        if (body && body.photo !== undefined) patch.photo_at = body.photo ? '2026-11-22T11:00:00Z' : null;
        return { ok: true, status: 200, json: async () => ({ ok: true, user: { ...bootstrap.me, ...patch }, revision: '10' }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: '10' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const script = window.document.createElement('script');
  script.textContent = appJs;
  window.document.body.appendChild(script);
  return { window, sent };
}

const go = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await wait(250);
};

const pick = (window, input, type = 'image/png', name = 'face.png') => {
  const file = new window.File([new Uint8Array([1, 2, 3])], name, { type });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
};

const VIEWER = { sub: 'u2', name: 'Ravi Kumar', role: 'editor', dept: 'Sales', email: 'ravi@ars.test', active: 1 };
const WITH_PHOTO = { ...VIEWER, photo_at: '2026-11-20T09:00:00Z' };
const NOTHING = { order: false, settings: false, users: false };

console.log('no photo: initials, and nothing to fetch');
{
  const { window } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  ok(/RK/.test(window.document.querySelector('#avatar').textContent), 'the top bar shows initials');
  ok(!window.document.querySelector('#avatar img'), 'and no image to fail loading');
  await go(window, '#/settings');
  ok(/RK/.test(window.document.querySelector('.me-card .avatar').textContent), 'so does the account card');
  ok(!window.document.querySelector('.me-card img'), 'with no image anywhere in it');
}

console.log('\na photo replaces them, with a version on the URL');
{
  const { window } = await buildPage({ ...base, me: WITH_PHOTO, capabilities: NOTHING, users: [WITH_PHOTO] });
  await wait(150);
  const img = window.document.querySelector('#avatar img');
  ok(!!img, 'the top bar draws the picture');
  ok(img && /\/avatar\/u2\?v=2026-11-20/.test(img.getAttribute('src')), 'from the avatar route, versioned by photo_at', img && img.getAttribute('src'));
  await go(window, '#/settings');
  const card = window.document.querySelector('.me-card img.ava-img');
  ok(!!card, 'the account card draws the same picture');
  ok(card && !card.textContent.trim(), 'instead of initials, not on top of them');
}

console.log('\npicking a file previews it, and Save is what sends it');
{
  const { window, sent } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  doc.querySelector('[data-act="edit-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);

  const form = doc.querySelector('#modalForm');
  ok(!!doc.querySelector('#photoInput'), 'the profile dialog has a file input');
  // One picker, not two. The camera input is gone from every screen: the phone
  // offers its own choice of camera or gallery, and a second button only ever
  // guessed which one somebody wanted.
  ok(!doc.querySelector('#photoCamera'), 'and no separate camera input');
  ok(!doc.querySelector('[data-act="camera-photo"]'), 'nor a button that opens the shutter');
  ok(!/capture=/.test(doc.querySelector('#modalForm').innerHTML), 'nothing in the dialog asks for the camera');
  ok(doc.querySelectorAll('[data-photo-input]').length === 1, 'so a photo has one way in');
  ok(!!doc.querySelector('[data-act="pick-photo"].ep-cam'), 'with the camera badge on the face opening the photo picker');
  ok(doc.querySelector('[data-act="clear-photo"]').hidden, 'and Remove is hidden while there is nothing to remove');

  pick(window, doc.querySelector('#photoInput'));
  await wait(200);
  // The picture does not land silently any more: a crop card opens first and
  // the preview is that crop, so what is saved is what was framed.
  ok(!!doc.querySelector('.photo-crop .pc-use'), 'choosing a file opens the crop card');
  ok(!doc.querySelector('#photoPreview img'), 'and nothing is previewed before Use photo');
  doc.querySelector('.photo-crop .pc-use').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  const prev = doc.querySelector('#photoPreview img');
  ok(!!prev, 'Use photo previews it at once');
  ok(prev && prev.getAttribute('src') === SHRUNK, 'as the cropped picture the browser made');
  ok(!doc.querySelector('[data-act="clear-photo"]').hidden, 'Remove appears');
  ok(!sent.some((r) => r.url.includes('/api/me')), 'and nothing has been uploaded yet');

  form.querySelector('[name="name"]').value = 'Ravi Kumar';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(300);
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.photo === SHRUNK, 'saving sends the picture', JSON.stringify(patch && String(patch.body.photo).slice(0, 40)));
  ok(patch && patch.body.name === 'Ravi Kumar', 'with the rest of the profile', JSON.stringify(patch && patch.body.name));

  const bar = doc.querySelector('#avatar img');
  ok(!!bar, 'the top bar switches to the picture immediately');
  ok(/photo saved/.test(doc.querySelector('#toasts').textContent || ''), 'and the toast mentions the photo');
}

console.log('\na policy that refuses blob: pictures still opens the crop');
{
  // The site's CSP once allowed data: images but not blob:, so the picked
  // file's object URL was refused on sight and every JPG/PNG/WebP failed
  // with "could not be read". blockBlob stands in for that policy: the blob
  // way in fails, and the file must still land through the data-URL way.
  const { window } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] }, { blockBlob: true });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  doc.querySelector('[data-act="edit-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  pick(window, doc.querySelector('#photoInput'));
  await wait(400);
  ok(!!doc.querySelector('.photo-crop .pc-use'), 'the crop card opens even though the blob: picture was refused');
  ok(!/could not be read/.test(doc.querySelector('#toasts').textContent || ''), 'and no failure is announced');
  doc.querySelector('.photo-crop .pc-cancel').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
}

console.log('\nRemoving one sends an explicit null');
{
  const { window, sent } = await buildPage({ ...base, me: WITH_PHOTO, capabilities: NOTHING, users: [WITH_PHOTO] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  doc.querySelector('[data-act="edit-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  ok(!!doc.querySelector('[data-act="pick-photo"].ep-cam'), 'and the camera badge is there to replace the picture');
  ok(!doc.querySelector('[data-act="clear-photo"]').hidden, 'and Remove is offered');
  doc.querySelector('[data-act="clear-photo"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  ok(!doc.querySelector('#photoPreview img'), 'pressing Remove takes the preview away at once');
  doc.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(300);
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && patch.body.photo === null, 'saving sends photo: null, which is how the server deletes it', JSON.stringify(patch && patch.body));
  ok(!doc.querySelector('#avatar img'), 'and the top bar goes back to initials');
  ok(/photo removed/.test(doc.querySelector('#toasts').textContent || ''), 'and the toast says what happened');
}

console.log('\na file that is not a picture never reaches the server');
{
  const { window, sent } = await buildPage({ ...base, me: VIEWER, capabilities: NOTHING, users: [VIEWER] });
  await wait(150);
  await go(window, '#/settings');
  const doc = window.document;
  doc.querySelector('[data-act="edit-profile"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  pick(window, doc.querySelector('#photoInput'), 'text/plain', 'notes.txt');
  await wait(200);
  ok(!doc.querySelector('#photoPreview img'), 'nothing is previewed');
  ok(/Pick a picture/.test(doc.querySelector('#toasts').textContent || ''), 'and the dialog says why');
  doc.querySelector('#modalForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(300);
  const patch = sent.find((r) => r.url.includes('/api/me'));
  ok(patch && !('photo' in patch.body), 'the save carries no photo at all', JSON.stringify(patch && Object.keys(patch.body)));
}

console.log('\na picture that cannot be fetched becomes initials again');
{
  const { window } = await buildPage({ ...base, me: WITH_PHOTO, capabilities: NOTHING, users: [WITH_PHOTO] });
  await wait(150);
  const doc = window.document;
  const img = doc.querySelector('#avatar img');
  ok(!!img, 'the top bar starts with the picture');
  img.dispatchEvent(new window.Event('error'));
  const spot = doc.querySelector('#avatar');
  ok(!spot.querySelector('img'), 'a failed load takes the image away');
  ok(/RK/.test(spot.textContent), 'and puts the initials back', spot.textContent);
  ok(spot.classList.contains('ava-img') === false, 'without keeping the image styling');
}

console.log('\nthe directory shows faces too');
{
  const owner = { sub: 'u1', name: 'Rushi', role: 'owner', dept: 'Admin', email: 'owner@ars.test', active: 1 };
  const { window } = await buildPage({
    ...base, me: owner, capabilities: { users: true, settings: true }, users: [owner, WITH_PHOTO],
  });
  await wait(150);
  await go(window, '#/users');
  const doc = window.document;
  const row = [...doc.querySelectorAll('tr')].find((tr) => /Ravi Kumar/.test(tr.textContent));
  ok(!!row, 'the colleague is listed');
  const img = row && row.querySelector('img.ava-img');
  ok(!!img, 'with their picture in the person column');
  ok(img && /\/avatar\/u2\?v=/.test(img.getAttribute('src')), 'versioned the same way', img && img.getAttribute('src'));
  const own = [...doc.querySelectorAll('tr')].find((tr) => /Rushi/.test(tr.textContent));
  ok(own && !own.querySelector('img.ava-img'), 'and somebody without a photo keeps initials');
}

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
process.exit(0);
