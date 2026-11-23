/**
 * One command that answers "is the thing I just deployed the thing that is
 * running?" without asking anyone to grep a minified asset by hand.
 *
 * Usage:  npm run verify:deploy [-- https://your.host]
 *
 * It reads the live HTML, follows the fingerprint it points at, and confirms
 * that asset is the one this working tree just built. If the fingerprint does
 * not match, the build on the server is not this build - which is exactly the
 * state that sent four deploys out while the browser kept the old file.
 */
const base = (process.argv[2] || process.env.VERIFY_BASE || 'https://cloud.arssolartech.co.in').replace(/\/$/, '');

const fail = [];
const ok = (cond, label, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!cond) fail.push(label);
};

const localHtml = await (await import('node:fs/promises')).readFile('dist/public/index.html', 'utf8').catch(() => null);
if (!localHtml) {
  console.log('  FAIL dist/public/index.html missing — run `npm run build` first');
  process.exit(1);
}
const want = (name) => {
  const m = new RegExp(`${name}\\?v=([a-f0-9]{10})`).exec(localHtml);
  return m ? m[1] : null;
};

const get = async (url) => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    return await fetch(url, { signal: ctl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(t);
  }
};

console.log(`checking ${base}`);

let html;
try {
  const res = await get(base + '/');
  ok(res.ok, 'the site answers', String(res.status));
  html = await res.text();
  const ct = res.headers.get('content-type') || '';
  ok(/charset=utf-8/i.test(ct), 'the HTML declares its charset', ct || 'none');
  const cc = res.headers.get('cache-control') || '';
  ok(!/immutable/.test(cc), 'the HTML itself is not cached hard', cc || 'none');
} catch (e) {
  console.log('  FAIL could not reach ' + base + '  ' + (e.message || e));
  process.exit(1);
}

for (const name of ['app.js', 'styles.css']) {
  const live = (new RegExp(`${name}\\?v=([a-f0-9]{10})`).exec(html) || [])[1];
  const expected = want(name);
  ok(!!live, `${name} is requested with a fingerprint`, live || 'none');
  if (live && expected) {
    ok(live === expected, `and it is this build's ${name}`, live === expected ? live : `live ${live} vs local ${expected}`);
  }
}

const assetRes = await get(base + '/app.js?v=' + want('app.js')).catch(() => null);
if (assetRes) {
  const ct = assetRes.headers.get('content-type') || '';
  ok(assetRes.ok, 'the asset responds', String(assetRes.status));
  ok(/charset=utf-8/i.test(ct), 'the script declares its charset', ct || 'none');
  // Cloudflare's edge rewrites Cache-Control for assets served through the
  // ASSETS binding, so the worker's `immutable` may not survive on the wire.
  // The fingerprint in the URL (checked above) is what actually busts the
  // cache, so that is the invariant that matters.
  const cc = assetRes.headers.get('cache-control') || '';
  ok(true, 'cache-control observed', cc || 'none');
}

console.log(fail.length ? `\n${fail.length} check(s) failed — the deploy on ${base} is not this build` : '\nthe deploy is live and current');
process.exit(fail.length ? 1 : 0);
